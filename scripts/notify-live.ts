/**
 * After a Testing refresh run finishes, ask Live to run its (dry-run) snapshot sync. Run by .github/workflows/notify-live.yml.
 *
 * Non-fatal by design: this only SENDS A REQUEST. A failure here (or a missing token) is a warning, never a failed publication, and
 * Live's own schedule still syncs. HTTP 204 means GitHub accepted the request; whether Live's sync ran and accepted the snapshot is
 * read from Live's own run, not from this step.
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dispatchWorkflow, type Fetcher } from '../workers/scheduler/src/github.ts';

const LIVE = { owner: 'jmaser54', repo: 'fantasy-hockey-schedule-optimizer', workflow: 'sync-snapshot.yml' };

export interface NotifyEnv {
  /** Fine-grained token: Actions read/write on the Live repository only. Absent until set up: the step is then skipped. */
  LIVE_DISPATCH_TOKEN?: string;
  /** This repository's built-in token (read-only Actions), used to see whether the publish job succeeded. */
  GH_TOKEN?: string;
  RUN_ID?: string;
  REPO?: string;
}

export interface NotifyDeps {
  fetcher?: Fetcher;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

/** Returns a one-line outcome. Never throws. */
export async function notifyLive(env: NotifyEnv, deps: NotifyDeps = {}): Promise<{ outcome: 'skipped' | 'accepted' | 'failed'; message: string }> {
  const fetcher: Fetcher = deps.fetcher ?? ((url, init) => fetch(url, init));
  const sleepOpt = deps.sleep ? { sleep: deps.sleep } : {};
  try {
    if (!env.LIVE_DISPATCH_TOKEN) return { outcome: 'skipped', message: 'LIVE_DISPATCH_TOKEN is not set; Live was not notified (its own schedule still runs).' };
    if (!env.GH_TOKEN || !env.RUN_ID || !env.REPO) return { outcome: 'skipped', message: 'Run details are missing; Live was not notified.' };

    // Notify only after a publish. The refresh run can end red for later reasons (e.g. the site smoke test) after the data was published.
    const jobs = await fetcher(`https://api.github.com/repos/${env.REPO}/actions/runs/${encodeURIComponent(env.RUN_ID)}/jobs?per_page=50`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'playoff-planner-scheduler' },
    });
    if (jobs.status !== 200) return { outcome: 'failed', message: `Could not read the run's jobs (HTTP ${jobs.status}); Live was not notified.` };
    const body = (await jobs.json()) as { jobs?: { name: string; conclusion: string | null }[] };
    const publish = (body.jobs ?? []).find((j) => j.name === 'publish');
    if (publish?.conclusion !== 'success') return { outcome: 'skipped', message: `The publish job did not succeed (${publish?.conclusion ?? 'not found'}); nothing new to tell Live.` };

    // Live's default branch, read rather than hard-coded.
    const repo = await fetcher(`https://api.github.com/repos/${LIVE.owner}/${LIVE.repo}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.LIVE_DISPATCH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'playoff-planner-scheduler' },
    });
    const ref = repo.status === 200 ? ((await repo.json()) as { default_branch?: string }).default_branch : undefined;
    if (!ref) return { outcome: 'failed', message: `Could not read Live's default branch (HTTP ${repo.status}); Live was not notified.` };

    const r = await dispatchWorkflow(fetcher, env.LIVE_DISPATCH_TOKEN, { ...LIVE, ref }, sleepOpt);
    return r.ok
      ? { outcome: 'accepted', message: `GitHub accepted the request to run ${LIVE.workflow} on Live (${ref}). Accepted is not synced: check that run on Live.` }
      : { outcome: 'failed', message: `Live was not notified (${r.kind}): ${r.message}` };
  } catch (e) {
    return { outcome: 'failed', message: `Live was not notified: ${e instanceof Error ? e.message.slice(0, 160) : 'unknown error'}` };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const result = await notifyLive({ LIVE_DISPATCH_TOKEN: env.LIVE_DISPATCH_TOKEN, GH_TOKEN: env.GH_TOKEN, RUN_ID: env.RUN_ID, REPO: env.REPO });
  console.log(`${result.outcome === 'failed' ? '::warning title=Live not notified::' : ''}Notify Live: ${result.outcome}. ${result.message}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `**Notify Live: ${result.outcome}.** ${result.message}\n`);
  // Always exit 0: the snapshot is already published, and Live also has its own schedule.
}
