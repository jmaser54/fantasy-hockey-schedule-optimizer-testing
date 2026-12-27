/**
 * Freshness monitor, 2026-12-27: a failed data refresh, a failed deployment and a failed smoke test are told apart by the run's jobs, and the public site is compared
 * with the published snapshots by identity. The job lists marked "real" are those of the runs named.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assessRun, evaluateFreshness, evaluateSite, parsePublications, pickDecidingRun, type FreshnessInput, type Publication, type RunAssessment, type RunJob } from './freshness.ts';

const at = (iso: string) => Date.parse(iso);
const job = (name: string, conclusion: string | null, failedStep?: string): RunJob => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion, steps: failedStep ? [{ name: failedStep, conclusion: 'failure' }] : [] });
const FAILED = { status: 'completed', conclusion: 'failure' };
const good = [job('fetch', 'success'), job('publish', 'success'), job('escalate', 'skipped')];
const JOBS = {
  allGood: [...good, job('deploy / build', 'success'), job('deploy / deploy', 'success'), job('deploy / smoke-test', 'success')],
  /** real: 52043297394, 2026-12-27 02:17 (caused four false alerts) */
  smokeOnly: [...good, job('deploy / build', 'success'), job('deploy / deploy', 'success'), job('deploy / smoke-test', 'failure', 'Test the live site')],
  /** real: 51753914193, 2026-12-25 08:17 */
  fetchFailed: [job('fetch', 'failure', 'Run npm test -- --exclude src/data/gamelogsCoverage.test.ts'), job('publish', 'skipped'), job('deploy', 'skipped'), job('escalate', 'skipped')],
  /** real: 47602511938, 2026-12-06 03:17 */
  publishFailed: [job('fetch', 'success'), job('publish', 'failure', 'Build the Player Rater from this snapshot (a required step; insights-inputs.json is not)'), job('escalate', 'skipped'), job('deploy', 'skipped')],
  /** real: 49158605127, 2026-12-13 20:17 */
  deployFailed: [...good, job('deploy / build', 'success'), job('deploy / deploy', 'failure', 'Run actions/deploy-pages@v4'), job('deploy / smoke-test', 'skipped')],
  buildFailed: [...good, job('deploy / build', 'failure', 'Build'), job('deploy / deploy', 'skipped'), job('deploy / smoke-test', 'skipped')],
  gateFailed: [job('fetch', 'success'), job('publish', 'failure', 'Reconciliation gate (season totals against game records)'), job('escalate', 'skipped'), job('deploy', 'skipped')],
  /** Published with a loud failure: the escalate job is red while the deployment and the smoke test may be fine, or fail too. */
  escalated: [job('fetch', 'success'), job('publish', 'success'), job('escalate', 'failure', 'Run echo'), job('deploy / build', 'success'), job('deploy / deploy', 'success'), job('deploy / smoke-test', 'failure', 'Test the live site')],
};
const assess = (jobs: RunJob[] | undefined, run: { status: string; conclusion: string | null } = FAILED) => assessRun(run, jobs);

const P = (id: string, iso: string): Publication => ({ snapshotId: id, publishedMs: at(iso) });
const OLD = '20261226T234459Z-98c9846c', S1 = '20261227T021919Z-2c84f977', S2 = '20261227T081858Z-250bc426', S3 = '20261227T085755Z-81501281';
const published = [P(S3, '2026-12-27T08:59:01Z'), P(S2, '2026-12-27T08:21:12Z'), P(S1, '2026-12-27T02:20:39Z'), P(OLD, '2026-12-26T23:46:06Z')];
const since = (i: number) => published.slice(i);

const night = (date: string, startUtc: string) => ({ id: date, date, home: 'AAA', away: 'BBB', state: 'OFF', startUtc });
/** Dec 26 is final and its statistics are ready; last start 03:00 UTC on Dec 27. */
const due = { nowMs: at('2026-12-27T07:07:00Z'), todayEt: '2026-12-27', games: [night('2026-12-26', '2026-12-27T03:00:00Z')], publishedThrough: '2026-12-22', readiness: { ok: true as const } };
const current: FreshnessInput = { ...due, publishedThrough: '2026-12-26' };
const lastRun = (assessment: RunAssessment, conclusion = 'failure') => ({ conclusion, status: 'completed', createdAt: '2026-12-27T02:17:25Z', url: 'https://run/1', assessment });
const ok = evaluateSite(due.nowMs, { snapshotId: S1 }, since(2));

describe('which stage of a refresh run failed', () => {
  it('reads the stages from the jobs', () => {
    expect(assess(JOBS.allGood, { status: 'completed', conclusion: 'success' }).outcome).toBe('ok');
    expect(assess(JOBS.smokeOnly)).toEqual({ outcome: 'verification-failure', detail: 'smoke test failure at "Test the live site"' });
    expect(assess(JOBS.fetchFailed)).toMatchObject({ outcome: 'data-failure', detail: expect.stringContaining('fetch failed') });
    expect(assess(JOBS.publishFailed)).toMatchObject({ outcome: 'data-failure', detail: expect.stringContaining('publication failed') });
    expect(assess(JOBS.gateFailed)).toMatchObject({ outcome: 'data-failure', detail: expect.stringContaining('reconciliation failed') });
    expect(assess(JOBS.deployFailed)).toMatchObject({ outcome: 'deploy-failure', detail: expect.stringContaining('deploy-pages') });
    expect(assess(JOBS.buildFailed).outcome).toBe('deploy-failure');
  });
  it('a reconciliation escalation is a data failure even when the smoke test failed too', () => {
    expect(assess(JOBS.escalated)).toMatchObject({ outcome: 'data-failure', detail: expect.stringContaining('reconciliation') });
  });
  it('a failure it cannot place is never read as a published snapshot', () => {
    expect(assess(undefined).outcome).toBe('unknown');
    expect(assess([]).outcome).toBe('unknown');
    expect(assess([...good, job('some new job', 'failure')]).outcome).toBe('unknown');
    expect(assess([job('fetch', 'cancelled'), job('publish', 'cancelled')], { status: 'completed', conclusion: 'cancelled' }).outcome).toBe('data-failure');
  });
  it('a run still going has published only once its publish job succeeded', () => {
    const going = { status: 'in_progress', conclusion: null };
    expect(assess([job('fetch', null)], going).outcome).toBe('running');
    expect(assess([...good, job('deploy / build', null)], going).outcome).toBe('ok');
  });
  it('the job names are those of the workflows', () => {
    const refresh = readFileSync('.github/workflows/refresh-data.yml', 'utf8'), pages = readFileSync('.github/workflows/deploy-pages.yml', 'utf8');
    for (const name of ['fetch', 'publish', 'escalate', 'deploy']) expect(refresh).toMatch(new RegExp(`^  ${name}:$`, 'm'));
    for (const name of ['build', 'deploy', 'smoke-test']) expect(pages).toMatch(new RegExp(`^  ${name}:$`, 'm'));
    expect(refresh).toContain('- name: Reconciliation gate');
    expect(refresh).toContain('git commit -m "data: refresh snapshot $SNAPSHOT_ID ');
  });
});

describe('the report for each kind of failure', () => {
  it('2026-12-27 replayed: published, only the smoke test failed: no refresh alert, a verification warning', () => {
    const r = evaluateFreshness({ ...due, site: ok, lastRun: lastRun(assess(JOBS.smokeOnly)) });
    expect(r).toMatchObject({ state: 'not-published', severity: 'warn' });
    expect(r.problems.map((p) => p.title)).toEqual(['verification failed']);
    expect(r.lines.join()).toContain('not a failed data refresh');
    // Lateness still alerts by itself: the smoke test excuses nothing.
    expect(evaluateFreshness({ ...due, nowMs: at('2026-12-27T14:00:00Z'), site: ok, lastRun: lastRun(assess(JOBS.smokeOnly)) })).toMatchObject({ state: 'not-published', severity: 'alert' });
  });
  it('fetch, publication and reconciliation failures alert at once, with a night due or not', () => {
    for (const jobs of [JOBS.fetchFailed, JOBS.publishFailed, JOBS.gateFailed, JOBS.escalated]) {
      const a = assess(jobs);
      for (const input of [due, current, { ...current, games: [] }]) {
        const r = evaluateFreshness({ ...input, site: ok, lastRun: lastRun(a) });
        expect(r).toMatchObject({ state: 'refresh-failing', severity: 'alert' });
        expect(r.lines[0]).toContain(a.detail);
        expect(r.problems.filter((p) => p.severity === 'alert')).toHaveLength(1);
      }
    }
  });
  it('a failed run whose stages are unknown alerts when a night is due and warns otherwise', () => {
    expect(evaluateFreshness({ ...due, lastRun: lastRun(assess(undefined)) })).toMatchObject({ state: 'refresh-failing', severity: 'alert' });
    expect(evaluateFreshness({ ...current, lastRun: lastRun(assess(undefined)) })).toMatchObject({ state: 'fresh', severity: 'warn' });
  });
  it('everything worked: fresh, nothing to report', () => {
    expect(evaluateFreshness({ ...current, site: ok, lastRun: lastRun({ outcome: 'ok' }, 'success') })).toMatchObject({ state: 'fresh', severity: 'ok', problems: [] });
  });
  it('a failed deployment stays visible, alerts once the site is an hour behind, and clears when a later deployment catches up', () => {
    const run = lastRun(assess(JOBS.deployFailed));
    const go = (iso: string, id: string) => evaluateFreshness({ ...current, nowMs: at(iso), lastRun: run, site: evaluateSite(at(iso), { snapshotId: id }, since(1)) });
    expect(go('2026-12-27T08:40:00Z', S1)).toMatchObject({ state: 'fresh', severity: 'warn' });
    expect(go('2026-12-27T08:40:00Z', S1).problems.map((p) => p.title)).toEqual(['deployment failed', 'site-behind']);
    const late = go('2026-12-27T09:37:00Z', S1);
    expect(late).toMatchObject({ state: 'site-behind', severity: 'alert' });
    expect(late.lines[0]).toContain(S2);
    const after = go('2026-12-27T10:07:00Z', S2);
    expect(after).toMatchObject({ state: 'fresh', severity: 'ok', problems: [] });
    expect(after.lines.join()).toContain('caught up');
  });
  it('one kind of problem never hides another', () => {
    const r = evaluateFreshness({ ...current, nowMs: at('2026-12-27T12:00:00Z'), lastRun: lastRun(assess(JOBS.fetchFailed)), site: evaluateSite(at('2026-12-27T12:00:00Z'), { snapshotId: S1 }, published) });
    expect(r.problems.map((p) => [p.title, p.severity])).toEqual([['refresh failed', 'alert'], ['site-behind', 'alert']]);
  });
});

describe('the public site against the published snapshots', () => {
  it('current: it serves the latest published snapshot, however old, so a day without new games is not a stale site', () => {
    expect(evaluateSite(at('2026-12-27T08:30:00Z'), { snapshotId: S1 }, since(2))).toMatchObject({ state: 'current', severity: 'ok' });
  });
  it('behind: a warning up to one hour after the publication, an alert after it', () => {
    const go = (iso: string) => evaluateSite(at(iso), { snapshotId: S1 }, since(1));
    expect(go('2026-12-27T08:22:00Z')).toMatchObject({ state: 'behind', severity: 'warn' });
    expect(go('2026-12-27T09:21:12Z')).toMatchObject({ state: 'behind', severity: 'warn' });
    expect(go('2026-12-27T09:21:13Z')).toMatchObject({ state: 'behind', severity: 'alert' });
  });
  it('the hour runs from the first missed publication: a newer one does not restart it, and an old deployment that finishes late is caught', () => {
    // S3 is 38 minutes old, S2 (never served) 76.
    expect(evaluateSite(at('2026-12-27T09:37:00Z'), { snapshotId: S1 }, published)).toMatchObject({ state: 'behind', severity: 'alert' });
    // S2 was served and only S3 is missing: still inside its hour.
    expect(evaluateSite(at('2026-12-27T09:37:00Z'), { snapshotId: S2 }, published)).toMatchObject({ state: 'behind', severity: 'warn' });
    // A site older than the whole list.
    expect(evaluateSite(at('2026-12-27T09:37:00Z'), { snapshotId: '20261201T000000Z-abcd1234' }, published)).toMatchObject({ state: 'behind', severity: 'alert' });
  });
  it('unverified: a missing, malformed or unreadable identity is never current; it warns, then alerts', () => {
    for (const served of [{}, { snapshotId: null }, { snapshotId: '' }, { snapshotId: 42 }, { snapshotId: 'latest' }, { error: 'HTTP 503' }]) {
      expect(evaluateSite(at('2026-12-27T09:10:00Z'), served, published)).toMatchObject({ state: 'unverified', severity: 'warn' });
      expect(evaluateSite(at('2026-12-27T10:10:00Z'), served, published)).toMatchObject({ state: 'unverified', severity: 'alert' });
    }
    expect(evaluateSite(at('2026-12-27T10:10:00Z'), { snapshotId: S1 }, [])).toMatchObject({ state: 'unverified', severity: 'warn' });
    expect(evaluateSite(at('2026-12-27T10:10:00Z'), { snapshotId: '20261228T000000Z-abcd1234' }, published)).toMatchObject({ state: 'unverified', severity: 'warn' });
  });
  it('the published snapshots come from the refresh commits on the branch, newest first, whatever the order or other commits', () => {
    const c = (message: unknown, date: string) => ({ commit: { message, committer: { date } } });
    const list = parsePublications([c(`data: refresh snapshot ${S1} (NHL)`, '2026-12-27T02:20:39Z'), c('Revert something', '2026-12-27T09:30:00Z'), c('data: refresh snapshot broken', '2026-12-27T09:40:00Z'), c(`data: refresh snapshot ${S2} (NHL)`, '2026-12-27T08:21:12Z'), {}], P(S3, '2026-12-27T08:59:00Z'));
    expect(list.map((p) => p.snapshotId)).toEqual([S3, S2, S1]);
    expect(parsePublications(undefined, P(S3, '2026-12-27T08:59:00Z'))).toHaveLength(1);
    expect(parsePublications({ message: 'rate limited' }, P('bad', 'x'))).toEqual([]);
  });
});

describe('several runs', () => {
  const run = (createdAt: string, assessment: RunAssessment, status = 'completed') => ({ title: 'Refresh NHL data', status, conclusion: status === 'completed' ? 'failure' : null, createdAt, url: createdAt, assessment });
  const broken = assess(JOBS.fetchFailed);
  it('a newer published run settles an older failure', () => {
    expect(pickDecidingRun([run('b', assess(JOBS.smokeOnly)), run('a', broken)])).toMatchObject({ url: 'b', assessment: { outcome: 'verification-failure' } });
  });
  it('a newer run still going does not hide the failure before it, but softens it to a warning', () => {
    const r = pickDecidingRun([run('b', { outcome: 'running' }, 'in_progress'), run('a', broken)]);
    expect(r).toMatchObject({ url: 'a', newerRunning: true });
    expect(evaluateFreshness({ ...due, lastRun: r! })).toMatchObject({ state: 'not-published', severity: 'warn' });
  });
  it('a failed newer run leaves the latest published snapshot what it was', () => {
    const r = evaluateFreshness({ ...current, lastRun: pickDecidingRun([run('b', broken), run('a', { outcome: 'ok' })])!, site: evaluateSite(at('2026-12-27T09:10:00Z'), { snapshotId: S3 }, published) });
    expect(r.problems.map((p) => p.title)).toEqual(['refresh failed']);
  });
  it('no runs', () => expect(pickDecidingRun([])).toBeUndefined());
});

/** The real script, in its own process, with every request answered from a table: what a monitor run prints and whether it goes red. */
describe('scripts/check-freshness.ts end to end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'freshness-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const now = Date.now(), H = 3_600_000;
  const id = (h: number, tail: string) => `${new Date(now - h * H).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z-${tail}`;
  const day = (h: number) => new Date(now - h * H).toISOString().slice(0, 10);
  const older = id(12, 'aaaa0001'), newer = id(2, 'aaaa0002');
  mkdirSync(join(dir, 'public/data'), { recursive: true });
  mkdirSync(join(dir, 'data'));
  writeFileSync(join(dir, 'public/data/skater-stats.json'), JSON.stringify({ dataThrough: day(48), snapshotId: newer, fetchedAt: 'f' }));
  writeFileSync(join(dir, 'data/release.json'), JSON.stringify({ snapshotId: newer, createdAt: new Date(now - 2 * H).toISOString() }));
  writeFileSync(join(dir, 'stub.mjs'), `const t = JSON.parse(process.env.STUB); globalThis.fetch = async (u) => { const k = Object.keys(t).find((x) => String(u).includes(x)); return k && t[k] !== null ? new Response(JSON.stringify(t[k]), { status: 200 }) : new Response('no', { status: 503 }); };`);
  const run = (jobs: RunJob[], conclusion: string, site: unknown) => new Promise<{ code: number; out: string }>((done) => {
    const commit = (sid: string, h: number) => ({ commit: { message: `data: refresh snapshot ${sid} (NHL)`, committer: { date: new Date(now - h * H).toISOString() } } });
    const STUB = JSON.stringify({
      'api-web.nhle.com': { gameWeek: [{ date: day(48), games: [{ id: 1, gameType: 2, gameState: 'OFF', startTimeUTC: new Date(now - 40 * H).toISOString(), homeTeam: { abbrev: 'AAA' }, awayTeam: { abbrev: 'BBB' } }] }] },
      '/jobs?': { jobs },
      '/runs?branch=main': { workflow_runs: [{ id: 7, conclusion, status: 'completed', created_at: 'c', html_url: 'https://run/7', display_title: 'Refresh NHL data' }] },
      '/commits?path=data/release.json': [commit(newer, 2), commit(older, 12)],
      '/data/skater-stats.json': site,
    });
    execFile(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', join(dir, 'stub.mjs'), resolve('scripts/check-freshness.ts')], { cwd: dir, env: { PATH: process.env.PATH, STUB, GITHUB_REF_NAME: 'main', MONITOR_RETRY_MS: '1' } }, (e, out) => done({ code: e ? 1 : 0, out }));
  });
  it('green for a smoke-test-only failure and red for a failed fetch, a site left behind and a site it cannot read', async () => {
    const [fine, smoke, fetchFailed, behind, unreadable, noId] = await Promise.all([
      run(JOBS.allGood, 'success', { snapshotId: newer }),
      run(JOBS.smokeOnly, 'failure', { snapshotId: newer }),
      run(JOBS.fetchFailed, 'failure', { snapshotId: newer }),
      run(JOBS.deployFailed, 'failure', { snapshotId: older }),
      run(JOBS.allGood, 'success', null),
      run(JOBS.allGood, 'success', {}),
    ]);
    expect(fine.code).toBe(0);
    expect(fine.out).toContain('Freshness: fresh (ok)');
    expect(fine.out).not.toContain('::');
    expect(smoke.code).toBe(0);
    expect(smoke.out).toContain('::warning title=NHL data freshness (verification failed)');
    expect(smoke.out).not.toContain('::error');
    expect(fetchFailed.code).toBe(1);
    expect(fetchFailed.out).toContain('::error title=NHL data freshness (refresh failed)');
    expect(behind.code).toBe(1);
    expect(behind.out).toContain('::error title=NHL data freshness (site-behind)');
    expect(behind.out).toContain('::warning title=NHL data freshness (deployment failed)');
    for (const r of [unreadable, noId]) {
      expect(r.code).toBe(1);
      expect(r.out).toContain('::error title=NHL data freshness (site-unverified)');
    }
  }, 60_000);
});
