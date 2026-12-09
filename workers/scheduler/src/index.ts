/**
 * Cloudflare Worker (Free plan): an independent clock for the Testing data refresh. GitHub's own scheduler starts only some of its
 * cron slots, so this Worker asks GitHub to run refresh-data.yml at the same four UTC times, and 30 minutes later checks whether a
 * run exists. It collects, reconciles, validates and publishes nothing itself.
 *
 *   17 2,8,14,20 * * *  dispatch: POST workflow_dispatch (accepted is NOT completed)
 *   47 2,8,14,20 * * *  verify:   look for a run since the dispatch; none -> dispatch once more (recovery); a failed run -> error
 *   7 * * * *           monitor:  POST workflow_dispatch for freshness-monitor.yml (read-only check; GitHub's own schedule for it skips most slots)
 *
 * Failures throw, so Cloudflare records the cron invocation as an error; every outcome is also logged as one JSON line.
 * No state is kept: duplicates are harmless because the workflow serializes in its concurrency group and publishes only a snapshot that
 * passes its own gates.
 */
import { assessRuns, dispatchWorkflow, listRunsSince, type Fetcher, type Target } from './github.ts';

export const DISPATCH_CRON = '17 2,8,14,20 * * *';
export const VERIFY_CRON = '47 2,8,14,20 * * *';
/** Hourly trigger for the freshness monitor (2026-12-09). Keep in step with wrangler.toml (a test checks). */
export const FRESHNESS_CRON = '7 * * * *';
/** The ONLY workflow the freshness cron may dispatch. A constant on purpose, not an env var: this path can never reach refresh-data.yml. */
export const MONITOR_WORKFLOW = 'freshness-monitor.yml';
/** Runs created in the last 45 minutes count: the dispatch was 30 minutes before the check, with margin for a late start. */
export const VERIFY_WINDOW_MS = 45 * 60 * 1000;

export interface Env {
  /** Secret (wrangler secret put GITHUB_TOKEN): fine-grained token, Actions read/write on the Testing repository only. */
  GITHUB_TOKEN: string;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  WORKFLOW_FILE: string;
  GIT_REF: string;
}

export interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

export interface Deps {
  fetcher?: Fetcher;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
}

const targetOf = (env: Env): Target => ({ owner: env.GITHUB_OWNER, repo: env.GITHUB_REPO, workflow: env.WORKFLOW_FILE, ref: env.GIT_REF });

export async function runScheduled(controller: ScheduledController, env: Env, deps: Deps = {}): Promise<void> {
  const fetcher: Fetcher = deps.fetcher ?? ((url, init) => fetch(url, init));
  const log = deps.log ?? ((line: string) => console.log(line));
  const now = deps.now ?? Date.now;
  const callOpts = { ...(deps.sleep ? { sleep: deps.sleep } : {}), now };
  const t = targetOf(env);
  const emit = (event: string, detail: Record<string, unknown> = {}) => log(JSON.stringify({ event, workflow: t.workflow, repo: `${t.owner}/${t.repo}`, cron: controller.cron, ...detail }));

  if (!env.GITHUB_TOKEN) {
    emit('misconfigured', { problem: 'GITHUB_TOKEN secret is not set' });
    throw new Error('GITHUB_TOKEN secret is not set');
  }

  const dispatch = async (reason: string): Promise<void> => {
    const r = await dispatchWorkflow(fetcher, env.GITHUB_TOKEN, t, callOpts);
    if (r.ok) {
      // Accepted only. Completion is judged by the verify run below and by the workflow's own result.
      emit('dispatch_accepted', { reason, attempts: r.attempts, note: 'accepted by GitHub; not a completed refresh' });
      return;
    }
    emit('dispatch_failed', { reason, kind: r.kind, status: r.status, attempts: r.attempts, message: r.message });
    throw new Error(`dispatch failed (${r.kind}): ${r.message}`);
  };

  if (controller.cron === DISPATCH_CRON) return dispatch('scheduled');

  if (controller.cron === VERIFY_CRON) {
    const runs = await listRunsSince(fetcher, env.GITHUB_TOKEN, t, now() - VERIFY_WINDOW_MS, callOpts);
    if (!runs.ok) {
      emit('verify_unavailable', { kind: runs.kind, status: runs.status, message: runs.message });
      throw new Error(`could not check the runs (${runs.kind}): ${runs.message}`);
    }
    const state = assessRuns(runs.value);
    const summary = runs.value.slice(0, 5).map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion, url: r.url }));
    if (state === 'ok') return emit('verify_ok', { runs: summary });
    if (state === 'pending') return emit('verify_pending', { runs: summary, note: 'a run is still queued or running' });
    if (state === 'failed') {
      emit('verify_failed', { runs: summary, note: 'the run finished without success; the last published snapshot is kept' });
      throw new Error('the latest refresh run did not succeed');
    }
    emit('verify_missing', { note: 'no run since the dispatch; dispatching once more' });
    await dispatch('recovery');
    return;
  }

  if (controller.cron === FRESHNESS_CRON) {
    // Same GitHub call, different workflow. Duplicates are harmless: freshness-monitor.yml is read-only and has its own concurrency group.
    const m = { ...t, workflow: MONITOR_WORKFLOW };
    const r = await dispatchWorkflow(fetcher, env.GITHUB_TOKEN, m, callOpts);
    const base = { event: '', workflow: MONITOR_WORKFLOW, repo: `${m.owner}/${m.repo}`, cron: controller.cron };
    if (r.ok) return log(JSON.stringify({ ...base, event: 'monitor_dispatch_accepted', attempts: r.attempts, note: 'accepted by GitHub; the check result is in the freshness-monitor run' }));
    log(JSON.stringify({ ...base, event: 'monitor_dispatch_failed', kind: r.kind, status: r.status, attempts: r.attempts, message: r.message }));
    throw new Error(`freshness monitor dispatch failed (${r.kind}): ${r.message}`);
  }

  emit('unknown_cron', {});
  throw new Error(`unexpected cron expression: ${controller.cron}`);
}

export default {
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await runScheduled(controller, env);
  },
};
