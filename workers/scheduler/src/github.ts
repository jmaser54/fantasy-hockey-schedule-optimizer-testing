/**
 * Minimal GitHub Actions client shared by the scheduler Worker and scripts/notify-live.ts: dispatch a workflow and list its recent
 * runs, with bounded retries. Plain TypeScript, no Workers types, so it runs under Node, vitest and Cloudflare alike.
 *
 * A 204 from the dispatch endpoint only means GitHub ACCEPTED the request. It says nothing about whether a run started or finished;
 * callers must not report it as a completed refresh or sync (see assessRuns for the later check).
 */

export interface Target {
  owner: string;
  repo: string;
  /** Workflow file name, e.g. refresh-data.yml. */
  workflow: string;
  /** Branch the dispatched workflow runs from. */
  ref: string;
}

export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;

export interface CallOptions {
  /** Total tries per call, including the first. Default 3. */
  attempts?: number;
  /** Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Longest wait this call will honour for a rate limit before giving up. Default 20 s. */
  maxWaitMs?: number;
  /** Now, in ms; replaceable in tests. */
  now?: () => number;
}

export type FailureKind = 'auth' | 'not_found' | 'invalid' | 'rate_limited' | 'server' | 'network';

export type CallResult<T> = { ok: true; attempts: number; value: T } | { ok: false; kind: FailureKind; status?: number; attempts: number; message: string };

const API = 'https://api.github.com';
const BACKOFF_MS = [1000, 3000];

const headers = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'playoff-planner-scheduler',
  'Content-Type': 'application/json',
});

/** GitHub's own error text, never anything we sent (the token is only ever in a header). */
async function errorText(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown };
    return typeof body.message === 'string' ? body.message.slice(0, 200) : '';
  } catch {
    return '';
  }
}

/** Seconds GitHub asks us to wait, or null when this is not a rate limit. */
function rateLimitWaitMs(res: Response, text: string, now: number): number | null {
  const retryAfter = res.headers.get('retry-after');
  const remaining = res.headers.get('x-ratelimit-remaining');
  const limited = res.status === 429 || (res.status === 403 && (retryAfter !== null || remaining === '0' || /rate limit/i.test(text)));
  if (!limited) return null;
  if (retryAfter !== null && Number.isFinite(Number(retryAfter))) return Math.max(0, Number(retryAfter)) * 1000;
  const reset = Number(res.headers.get('x-ratelimit-reset'));
  if (remaining === '0' && Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now);
  return 60_000; // limited, but no hint: longer than any wait we accept, so we stop rather than hammer
}

async function call<T>(
  fetcher: Fetcher,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  okStatus: number,
  parse: (res: Response) => Promise<T>,
  opts: CallOptions,
): Promise<CallResult<T>> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxWait = opts.maxWaitMs ?? 20_000;
  const now = opts.now ?? Date.now;
  let last: CallResult<T> = { ok: false, kind: 'network', attempts: 0, message: 'not tried' };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let wait = BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)]!;
    try {
      const res = await fetcher(`${API}${path}`, { method, headers: headers(token), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (res.status === okStatus) return { ok: true, attempts: attempt, value: await parse(res) };
      const text = await errorText(res);
      const limit = rateLimitWaitMs(res, text, now());
      if (limit !== null) {
        last = { ok: false, kind: 'rate_limited', status: res.status, attempts: attempt, message: `rate limited (HTTP ${res.status})${text ? `: ${text}` : ''}` };
        if (limit > maxWait) return last; // a long wait cannot be spent inside one scheduled run
        wait = limit;
      } else if (res.status === 401 || res.status === 403) {
        return { ok: false, kind: 'auth', status: res.status, attempts: attempt, message: `HTTP ${res.status}: the token is missing, expired or lacks Actions write on this repository${text ? ` (${text})` : ''}` };
      } else if (res.status === 404) {
        return { ok: false, kind: 'not_found', status: 404, attempts: attempt, message: `HTTP 404: repository or workflow not found, or the token cannot see it${text ? ` (${text})` : ''}` };
      } else if (res.status >= 400 && res.status < 500) {
        return { ok: false, kind: 'invalid', status: res.status, attempts: attempt, message: `HTTP ${res.status}: GitHub rejected the request${text ? ` (${text})` : ''}` };
      } else {
        last = { ok: false, kind: 'server', status: res.status, attempts: attempt, message: `HTTP ${res.status} from GitHub${text ? ` (${text})` : ''}` };
      }
    } catch (e) {
      last = { ok: false, kind: 'network', attempts: attempt, message: `network error: ${e instanceof Error ? e.message.slice(0, 120) : 'unknown'}` };
    }
    if (attempt < attempts) await sleep(wait);
  }
  return last;
}

/** Ask GitHub to start the workflow. Success means accepted (HTTP 204), nothing more. A duplicate is harmless: the workflows serialize in their concurrency group. */
export function dispatchWorkflow(fetcher: Fetcher, token: string, t: Target, opts: CallOptions = {}): Promise<CallResult<null>> {
  const path = `/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}/actions/workflows/${encodeURIComponent(t.workflow)}/dispatches`;
  return call(fetcher, token, 'POST', path, { ref: t.ref }, 204, async () => null, opts);
}

export interface RunInfo {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  url: string;
}

/** Runs of the workflow created since the given instant (any trigger: dispatch, GitHub's cron or a push). */
export function listRunsSince(fetcher: Fetcher, token: string, t: Target, sinceMs: number, opts: CallOptions = {}): Promise<CallResult<RunInfo[]>> {
  const since = new Date(sinceMs).toISOString().replace(/\.\d+Z$/, 'Z');
  const path = `/repos/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.repo)}/actions/workflows/${encodeURIComponent(t.workflow)}/runs?created=${encodeURIComponent(`>=${since}`)}&per_page=30`;
  return call(fetcher, token, 'GET', path, undefined, 200, async (res) => {
    const body = (await res.json()) as { workflow_runs?: { id: number; event: string; status: string; conclusion: string | null; created_at: string; html_url: string }[] };
    return (body.workflow_runs ?? []).map((r) => ({ id: r.id, event: r.event, status: r.status, conclusion: r.conclusion, createdAt: r.created_at, url: r.html_url }));
  }, opts);
}

export type RunState = 'ok' | 'pending' | 'failed' | 'missing';

/** What the recent runs say. 'ok' = a run completed successfully; 'pending' = one is queued or running; 'failed' = runs finished but none succeeded; 'missing' = no run exists. */
export function assessRuns(runs: RunInfo[]): RunState {
  if (runs.length === 0) return 'missing';
  if (runs.some((r) => r.status !== 'completed')) return 'pending';
  if (runs.some((r) => r.conclusion === 'success')) return 'ok';
  return 'failed';
}
