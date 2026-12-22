import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { notifyLive } from '../../../scripts/notify-live.ts';
import { assessRuns, dispatchWorkflow, listRunsSince, type Fetcher, type RunInfo } from './github.ts';
import { DISPATCH_CRON, MONITOR_CRON, MONITOR_WORKFLOW, runScheduled, VERIFY_CRON, type Env } from './index.ts';

const TOKEN = 'ghp_SECRET_TOKEN_VALUE_123';
const env: Env = { GITHUB_TOKEN: TOKEN, GITHUB_OWNER: 'o', GITHUB_REPO: 'r', WORKFLOW_FILE: 'refresh-data.yml', GIT_REF: 'main' };
const T = { owner: 'o', repo: 'r', workflow: 'refresh-data.yml', ref: 'main' };
const noSleep = async () => {};

interface Call { url: string; method: string; body?: string; auth: string }
/** A fetcher that answers from a script, one response per call (the last repeats), and records every call. */
function scripted(...responses: (Response | Error)[]): { fetcher: Fetcher; calls: Call[]; sleeps: number[] } {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let i = 0;
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, method: init.method, ...(init.body ? { body: init.body } : {}), auth: init.headers.Authorization ?? '' });
    const r = responses[Math.min(i++, responses.length - 1)]!;
    if (r instanceof Error) throw r;
    return r.clone();
  };
  return { fetcher, calls, sleeps };
}
const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
const run = (over: Partial<RunInfo> = {}): RunInfo => ({ id: 1, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', createdAt: '2026-12-06T02:17:30Z', url: 'https://github.com/o/r/actions/runs/1', ...over });
const runsBody = (runs: RunInfo[]) => ({ workflow_runs: runs.map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion, created_at: r.createdAt, html_url: r.url })) });

describe('dispatchWorkflow', () => {
  it('posts the ref to the workflow dispatch endpoint with the token only in the header', async () => {
    const { fetcher, calls } = scripted(res(204));
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    expect(r).toEqual({ ok: true, attempts: 1, value: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://api.github.com/repos/o/r/actions/workflows/refresh-data.yml/dispatches', method: 'POST', body: '{"ref":"main"}', auth: `Bearer ${TOKEN}` });
    expect(calls[0]!.url + calls[0]!.body).not.toContain(TOKEN);
  });

  it('retries a transient 5xx and a network error, then succeeds', async () => {
    const { fetcher, calls } = scripted(res(502), new Error('connection reset'), res(204));
    const waits: number[] = [];
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: async (ms) => void waits.push(ms) });
    expect(r).toMatchObject({ ok: true, attempts: 3 });
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([1000, 3000]);
  });

  it('gives up after a bounded number of tries on a persistent 5xx', async () => {
    const { fetcher, calls } = scripted(res(503));
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    expect(r).toMatchObject({ ok: false, kind: 'server', status: 503, attempts: 3 });
    expect(calls).toHaveLength(3);
  });

  it.each([[401, 'auth'], [403, 'auth'], [404, 'not_found'], [422, 'invalid']] as const)('does not retry HTTP %i (%s)', async (status, kind) => {
    const { fetcher, calls } = scripted(res(status, { message: 'nope' }));
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    expect(r).toMatchObject({ ok: false, kind, status, attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it('waits out a short rate limit (Retry-After) and retries', async () => {
    const { fetcher } = scripted(res(429, { message: 'slow down' }, { 'retry-after': '5' }), res(204));
    const waits: number[] = [];
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: async (ms) => void waits.push(ms) });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(waits).toEqual([5000]);
  });

  it('treats a 403 with an exhausted limit as a rate limit, using the reset time', async () => {
    const now = 1_000_000_000_000;
    const { fetcher } = scripted(res(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 8) }), res(204));
    const waits: number[] = [];
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: async (ms) => void waits.push(ms), now: () => now });
    expect(r).toMatchObject({ ok: true, attempts: 2 });
    expect(waits).toEqual([8000]);
  });

  it('stops at once when the rate limit wait is too long for one scheduled run', async () => {
    const { fetcher, calls } = scripted(res(429, {}, { 'retry-after': '600' }));
    const r = await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    expect(r).toMatchObject({ ok: false, kind: 'rate_limited', attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it('a duplicate dispatch is just another accepted request (idempotence lives in the workflow concurrency group)', async () => {
    const { fetcher, calls } = scripted(res(204));
    await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    await dispatchWorkflow(fetcher, TOKEN, T, { sleep: noSleep });
    expect(calls).toHaveLength(2);
    const wf = readFileSync('.github/workflows/refresh-data.yml', 'utf8');
    expect(wf).toMatch(/concurrency:\s*\n\s*group: refresh-data-\$\{\{ github\.ref \}\}\s*\n\s*cancel-in-progress: false/);
  });
});

describe('listRunsSince and assessRuns', () => {
  it('lists runs created since an instant', async () => {
    const { fetcher, calls } = scripted(res(200, runsBody([run()])));
    const r = await listRunsSince(fetcher, TOKEN, T, Date.UTC(2026, 11, 6, 2, 0, 0), { sleep: noSleep });
    expect(r).toMatchObject({ ok: true });
    expect(calls[0]!.url).toContain('/actions/workflows/refresh-data.yml/runs?created=%3E%3D2026-12-06T02%3A00%3A00Z');
  });
  it('classifies the runs', () => {
    expect(assessRuns([])).toBe('missing');
    expect(assessRuns([run()])).toBe('ok');
    expect(assessRuns([run({ status: 'in_progress', conclusion: null })])).toBe('pending');
    expect(assessRuns([run({ conclusion: 'failure' })])).toBe('failed');
    expect(assessRuns([run({ conclusion: 'failure' }), run({ id: 2 })])).toBe('ok');
    expect(assessRuns([run({ conclusion: 'cancelled' })])).toBe('failed');
  });
});

describe('scheduled handler', () => {
  const at = (cron: string) => ({ cron, scheduledTime: Date.UTC(2026, 11, 6, 2, 17) });
  const lines = () => {
    const out: string[] = [];
    return { out, log: (l: string) => void out.push(l) };
  };

  it('the dispatch cron dispatches and logs accepted, not completed', async () => {
    const { fetcher, calls } = scripted(res(204));
    const { out, log } = lines();
    await runScheduled(at(DISPATCH_CRON), env, { fetcher, sleep: noSleep, log });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    const e = JSON.parse(out[0]!);
    expect(e.event).toBe('dispatch_accepted');
    expect(e.note).toMatch(/not a completed refresh/);
    expect(out.join('\n')).not.toContain(TOKEN);
  });

  it('a failed dispatch is logged and thrown, so Cloudflare records an error', async () => {
    const { fetcher } = scripted(res(401, { message: 'Bad credentials' }));
    const { out, log } = lines();
    await expect(runScheduled(at(DISPATCH_CRON), env, { fetcher, sleep: noSleep, log })).rejects.toThrow(/dispatch failed \(auth\)/);
    expect(JSON.parse(out[0]!).event).toBe('dispatch_failed');
    expect(out.join('\n')).not.toContain(TOKEN);
  });

  it('a missing token fails loudly without calling GitHub', async () => {
    const { fetcher, calls } = scripted(res(204));
    const { log } = lines();
    await expect(runScheduled(at(DISPATCH_CRON), { ...env, GITHUB_TOKEN: '' }, { fetcher, sleep: noSleep, log })).rejects.toThrow(/GITHUB_TOKEN/);
    expect(calls).toHaveLength(0);
  });

  it('verify: a successful run is ok and nothing is dispatched', async () => {
    const { fetcher, calls } = scripted(res(200, runsBody([run()])));
    const { out, log } = lines();
    await runScheduled(at(VERIFY_CRON), env, { fetcher, sleep: noSleep, log });
    expect(JSON.parse(out[0]!).event).toBe('verify_ok');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('verify: a run still in progress is pending, not an error', async () => {
    const { fetcher } = scripted(res(200, runsBody([run({ status: 'in_progress', conclusion: null })])));
    const { out, log } = lines();
    await runScheduled(at(VERIFY_CRON), env, { fetcher, sleep: noSleep, log });
    expect(JSON.parse(out[0]!).event).toBe('verify_pending');
  });

  it('verify: a finished but unsuccessful run is an error and is not re-dispatched', async () => {
    const { fetcher, calls } = scripted(res(200, runsBody([run({ conclusion: 'failure' })])));
    const { out, log } = lines();
    await expect(runScheduled(at(VERIFY_CRON), env, { fetcher, sleep: noSleep, log })).rejects.toThrow(/did not succeed/);
    expect(JSON.parse(out[0]!).event).toBe('verify_failed');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('verify: no run at all triggers exactly one recovery dispatch', async () => {
    const { fetcher, calls } = scripted(res(200, runsBody([])), res(204));
    const { out, log } = lines();
    await runScheduled(at(VERIFY_CRON), env, { fetcher, sleep: noSleep, log });
    expect(out.map((l) => JSON.parse(l).event)).toEqual(['verify_missing', 'dispatch_accepted']);
    expect(JSON.parse(out[1]!).reason).toBe('recovery');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('verify: if the run list cannot be read it errors rather than guessing', async () => {
    const { fetcher } = scripted(res(500));
    const { out, log } = lines();
    await expect(runScheduled(at(VERIFY_CRON), env, { fetcher, sleep: noSleep, log })).rejects.toThrow(/could not check the runs/);
    expect(JSON.parse(out[0]!).event).toBe('verify_unavailable');
  });

  it('the monitor cron starts the freshness monitor on main and nothing else, never the refresh', async () => {
    const { fetcher, calls } = scripted(res(204));
    const { out, log } = lines();
    await runScheduled(at(MONITOR_CRON), env, { fetcher, sleep: noSleep, log });
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([['POST', 'https://api.github.com/repos/o/r/actions/workflows/freshness-monitor.yml/dispatches', '{"ref":"main"}']]);
    expect(JSON.parse(out[0]!)).toMatchObject({ event: 'dispatch_accepted', workflow: MONITOR_WORKFLOW, cron: MONITOR_CRON });
    expect(out.join('\n')).not.toContain('refresh');
  });

  it('a failed monitor dispatch is an error, retries only the monitor and never falls back to a refresh', async () => {
    for (const [status, tries] of [[503, 3], [401, 1]] as const) {
      const { fetcher, calls } = scripted(res(status));
      await expect(runScheduled(at(MONITOR_CRON), env, { fetcher, sleep: noSleep, log: () => {} })).rejects.toThrow(/dispatch failed/);
      expect(calls).toHaveLength(tries);
      expect(calls.every((c) => c.url.includes('/freshness-monitor.yml/'))).toBe(true);
    }
  });

  it('the refresh crons still address only the refresh workflow', async () => {
    for (const cron of [DISPATCH_CRON, VERIFY_CRON]) {
      const { fetcher, calls } = cron === DISPATCH_CRON ? scripted(res(204)) : scripted(res(200, runsBody([])), res(204));
      await runScheduled(at(cron), env, { fetcher, sleep: noSleep, log: () => {} });
      expect(calls.every((c) => c.url.includes('/refresh-data.yml/'))).toBe(true);
    }
  });

  it('an unknown cron expression is an error', async () => {
    const { fetcher } = scripted(res(204));
    await expect(runScheduled(at('* * * * *'), env, { fetcher, sleep: noSleep, log: () => {} })).rejects.toThrow(/unexpected cron/);
  });
});

describe('configuration', () => {
  const toml = readFileSync('workers/scheduler/wrangler.toml', 'utf8');
  it('wrangler.toml crons match the handler and the refresh workflow slots (UTC)', () => {
    const crons = [...(/crons\s*=\s*\[([^\]]*)\]/.exec(toml)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(crons).toEqual([DISPATCH_CRON, VERIFY_CRON, MONITOR_CRON]);
    expect(new Set(crons).size).toBe(3); // the handler tells its jobs apart by the cron text
    const wf = readFileSync('.github/workflows/refresh-data.yml', 'utf8');
    expect(wf).toContain(`cron: '${DISPATCH_CRON}'`);
  });
  it('the freshness monitor has one clock, the Worker, and cannot start a refresh', () => {
    const wf = readFileSync(`.github/workflows/${MONITOR_WORKFLOW}`, 'utf8');
    const code = wf.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    const on = code.slice(code.indexOf('on:'), code.indexOf('permissions:'));
    expect(on.trim().split(/\s*\n\s*/)).toEqual(['on:', 'workflow_dispatch:']); // no cron of its own
    expect(code).toMatch(/permissions:\s*\n\s*contents: read\s*\n\s*actions: read\s*\n/); // read-only: it can neither dispatch nor commit
    expect(code).not.toMatch(/: write|secrets\.|uses: \.\/|gh workflow/);
    // No workflow is chained to it.
    for (const f of readdirSync('.github/workflows')) expect(readFileSync(`.github/workflows/${f}`, 'utf8'), f).not.toMatch(/^\s*workflow_run:/m);
  });
  it('targets the Testing refresh workflow on main, with no secret in the file', () => {
    expect(toml).toContain('WORKFLOW_FILE = "refresh-data.yml"');
    expect(toml).toContain('GIT_REF = "main"');
    expect(toml).toContain('GITHUB_REPO = "fantasy-hockey-schedule-optimizer-testing"');
    expect(toml).not.toMatch(/GITHUB_TOKEN\s*=|ghp_|github_pat_/);
    expect(toml).toMatch(/workers_dev\s*=\s*false/);
  });
  it('the dispatched workflow accepts a dispatch with no inputs and defaults to a real (not dry) run', () => {
    const wf = readFileSync('.github/workflows/refresh-data.yml', 'utf8');
    expect(wf).toMatch(/dry_run:[\s\S]*?default: false/);
    expect(wf).toMatch(/simulate:[\s\S]*?default: none/);
  });
});

describe('notifyLive (Testing → Live, non-fatal)', () => {
  const base = { LIVE_DISPATCH_TOKEN: 'live_TOKEN_VALUE', GH_TOKEN: 'gh_TOKEN_VALUE', RUN_ID: '42', REPO: 'jmaser54/fantasy-hockey-schedule-optimizer-testing' };
  const jobs = (publish: string | null) => res(200, { jobs: [{ name: 'fetch', conclusion: 'success' }, ...(publish === null ? [] : [{ name: 'publish', conclusion: publish }])] });
  const liveRepo = res(200, { default_branch: 'claude/practical-faraday-ti8p02' });

  it('is skipped (not failed) while the token is not set', async () => {
    const { fetcher, calls } = scripted(res(200));
    expect((await notifyLive({ ...base, LIVE_DISPATCH_TOKEN: '' }, { fetcher })).outcome).toBe('skipped');
    expect(calls).toHaveLength(0);
  });

  it('dispatches Live sync-snapshot.yml on its default branch after a successful publish, and says accepted is not synced', async () => {
    const { fetcher, calls } = scripted(jobs('success'), liveRepo, res(204));
    const r = await notifyLive(base, { fetcher, sleep: noSleep });
    expect(r.outcome).toBe('accepted');
    expect(r.message).toMatch(/Accepted is not synced/);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('https://api.github.com/repos/jmaser54/fantasy-hockey-schedule-optimizer/actions/workflows/sync-snapshot.yml/dispatches');
    expect(post.body).toBe('{"ref":"claude/practical-faraday-ti8p02"}');
    expect(post.auth).toBe('Bearer live_TOKEN_VALUE');
    expect(JSON.stringify(r)).not.toContain('TOKEN_VALUE');
  });

  it.each([['failure'], ['skipped'], [null]])('does not notify when the publish job is %s', async (state) => {
    const { fetcher, calls } = scripted(jobs(state));
    const r = await notifyLive(base, { fetcher, sleep: noSleep });
    expect(r.outcome).toBe('skipped');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('a failed notification is a failed outcome that never throws', async () => {
    const { fetcher } = scripted(jobs('success'), liveRepo, res(404, { message: 'Not Found' }));
    const r = await notifyLive(base, { fetcher, sleep: noSleep });
    expect(r.outcome).toBe('failed');
    expect(r.message).toMatch(/not_found/);
    const { fetcher: boom } = scripted(new Error('network down'));
    expect((await notifyLive(base, { fetcher: boom, sleep: noSleep })).outcome).toBe('failed');
  });

  it('the workflow is separate, non-fatal and manual only: no automatic trigger can dispatch Live (2026-12-16)', () => {
    const wf = readFileSync('.github/workflows/notify-live.yml', 'utf8');
    const code = wf.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    const on = code.slice(code.indexOf('on:'), code.indexOf('permissions:'));
    expect(on).toContain('workflow_dispatch:');
    for (const auto of ['workflow_run', 'push:', 'schedule:', 'pull_request', 'workflow_call', 'repository_dispatch', 'release:']) expect(on, auto).not.toContain(auto);
    expect(code).toContain("if: inputs.confirm == 'NOTIFY LIVE'");
    expect(code).toContain('RUN_ID: ${{ inputs.run_id }}');
    expect(wf).toContain('continue-on-error: true');
    expect(wf).toMatch(/permissions:\s*\n\s*actions: read/);
    expect(wf).toContain('secrets.LIVE_DISPATCH_TOKEN');
    // No other Testing workflow names Live's repository or its sync workflow.
    for (const f of readdirSync('.github/workflows').filter((n) => n !== 'notify-live.yml')) {
      expect(readFileSync(`.github/workflows/${f}`, 'utf8'), f).not.toMatch(/sync-snapshot|LIVE_DISPATCH_TOKEN|fantasy-hockey-schedule-optimizer\/actions/);
    }
  });
});
