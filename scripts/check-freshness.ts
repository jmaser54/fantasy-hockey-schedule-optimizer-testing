/**
 * Freshness monitor (2026-12-06): is the newest completed NHL night in the published snapshot, and is that snapshot on the public site (2026-12-27)? Read-only: publishes nothing, writes only the job summary.
 * Run by .github/workflows/freshness-monitor.yml (every 30 minutes) and by hand. Exit 1 only for an alert (see src/data/pipeline/freshness.ts for the states).
 *
 *   node --experimental-strip-types --no-warnings scripts/check-freshness.ts
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { addDays } from '../src/domain/dates.ts';
import { nightReadiness, pacedGetJson } from '../src/data/pipeline/cutoffFetch.ts';
import { evaluateNights } from '../src/data/pipeline/cutoff.ts';
import { httpError, HttpError, isRetryableStatus } from '../src/data/pipeline/http.ts';
import { assessRun, evaluateFreshness, evaluateSite, isDryRun, parsePublications, parseScheduleWeek, pickDecidingRun, type FreshnessInput, type RunAssessment, type RunJob, type RunSummary } from '../src/data/pipeline/freshness.ts';

const SEASON = process.env.SEASON ?? '20262027';
const REPO = process.env.GITHUB_REPOSITORY ?? 'jmaser54/fantasy-hockey-schedule-optimizer-testing';
/** First retry wait is twice this (a test shortens it). */
const RETRY_MS = Number(process.env.MONITOR_RETRY_MS ?? 1000);
const BRANCH = process.env.GITHUB_REF_NAME ?? 'main';
const SITE = process.env.SITE_URL ?? `https://${REPO.split('/')[0]}.github.io/${REPO.split('/')[1]}`;

async function getJson(url: string, headers: Record<string, string> = {}, { tries = 3, retryAll = false } = {}): Promise<unknown> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, RETRY_MS * 2 ** i));
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer freshness monitor', ...headers }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw await httpError(res, url);
      return await res.json();
    } catch (e) {
      last = e;
      if (!retryAll && e instanceof HttpError && !isRetryableStatus(e.status)) break;
    }
  }
  throw last;
}
const easternDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

async function main() {
  const nowMs = Date.now();
  const todayEt = easternDay(nowMs);
  const published = JSON.parse(readFileSync('public/data/skater-stats.json', 'utf8')) as { dataThrough?: string; snapshotId?: string; fetchedAt?: string };
  // One request returns a week: from three days back it covers every night that can still be open, through the next days.
  const games = parseScheduleWeek(await getJson(`https://api-web.nhle.com/v1/schedule/${addDays(todayEt, -3)}`));
  const input: FreshnessInput = { nowMs, todayEt, games, publishedThrough: published.dataThrough };
  const states = Object.fromEntries(games.map((g) => [g.id, g.state]));
  const latest = evaluateNights(games, states, todayEt).find((n) => n.open.length === 0);
  if (latest && published.dataThrough !== undefined && latest.date > published.dataThrough) {
    input.readiness = await nightReadiness(pacedGetJson(getJson), SEASON, latest);
  }
  const api = `https://api.github.com/repos/${REPO}`;
  const auth: Record<string, string> = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
  try {
    // Only runs of the published branch: a run elsewhere publishes nothing.
    const list = (await getJson(`${api}/actions/workflows/refresh-data.yml/runs?branch=${BRANCH}&per_page=10`, auth)) as { workflow_runs?: { id: number; conclusion: string | null; status: string; created_at: string; html_url: string; display_title?: string }[] };
    const runs: (RunSummary & { assessment: RunAssessment })[] = [];
    for (const x of list.workflow_runs ?? []) {
      const run: RunSummary = { conclusion: x.conclusion, status: x.status, createdAt: x.created_at, url: x.html_url, title: x.display_title ?? '' };
      if (isDryRun(run)) continue;
      let jobs: RunJob[] | undefined;
      if (assessRun(run, undefined).outcome !== 'ok') {
        try {
          jobs = ((await getJson(`${api}/actions/runs/${x.id}/jobs?per_page=100`, auth)) as { jobs?: RunJob[] }).jobs;
        } catch (e) {
          console.log(`warning: could not read the jobs of run ${x.id}: ${(e as Error).message}`);
        }
      }
      const assessment = assessRun(run, jobs);
      runs.push({ ...run, assessment });
      if (assessment.outcome !== 'running') break;
    }
    const r = pickDecidingRun(runs);
    if (r) input.lastRun = r;
  } catch (e) {
    console.log(`warning: could not read the latest refresh run: ${(e as Error).message}`);
  }
  // The site is read before the list of publications, so a snapshot published in between is never mistaken for one the site has had time to serve.
  let served: { snapshotId?: unknown; error?: string };
  try {
    served = { snapshotId: ((await getJson(`${SITE}/data/skater-stats.json?monitor=${nowMs}`, {}, { tries: 5, retryAll: true })) as { snapshotId?: unknown } | null)?.snapshotId };
  } catch (e) {
    served = { error: (e as Error).message };
  }
  let commits: unknown;
  try {
    commits = await getJson(`${api}/commits?path=data/release.json&sha=${BRANCH}&per_page=30`, auth);
  } catch (e) {
    console.log(`warning: could not list the published snapshots, using the checked-out one: ${(e as Error).message}`);
  }
  let checkedOut;
  try {
    const release = JSON.parse(readFileSync('data/release.json', 'utf8')) as { snapshotId: string; createdAt: string };
    checkedOut = { snapshotId: release.snapshotId, publishedMs: Date.parse(release.createdAt) };
  } catch (e) {
    console.log(`warning: could not read data/release.json: ${(e as Error).message}`);
  }
  input.site = evaluateSite(Date.now(), served, parsePublications(commits, checkedOut));
  const rep = evaluateFreshness(input);
  const head = `Freshness: ${rep.state} (${rep.severity}); newest completed night ${rep.latestCompletedNight ?? '-'}, published through ${rep.publishedThrough ?? '-'}, snapshot ${published.snapshotId ?? '-'} fetched ${published.fetchedAt ?? '-'}; public site ${input.site.state}; latest refresh run ${input.lastRun?.assessment?.outcome ?? 'not read'}`;
  console.log(head);
  for (const l of rep.lines) console.log(`  ${l}`);
  for (const p of rep.problems) console.log(`::${p.severity === 'alert' ? 'error' : 'warning'} title=NHL data freshness (${p.title})::${p.text.slice(0, 400)}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${head}\n\n${rep.lines.map((l) => `- ${l}`).join('\n')}\n`);
  if (rep.severity === 'alert') process.exitCode = 1;
}
main().catch((e) => {
  console.log(`::error title=Freshness monitor failed::${(e as Error).message.slice(0, 250)}`);
  process.exitCode = 1;
});
