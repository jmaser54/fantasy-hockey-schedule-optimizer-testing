/**
 * Freshness monitor (2026-12-06): is the newest completed NHL night in the published snapshot? Read-only: publishes nothing, writes only the job summary.
 * Run by .github/workflows/freshness-monitor.yml (every 30 minutes) and by hand. Exit 1 only for an alert (see src/data/pipeline/freshness.ts for the states).
 *
 *   node --experimental-strip-types --no-warnings scripts/check-freshness.ts
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { addDays } from '../src/domain/dates.ts';
import { nightReadiness, pacedGetJson } from '../src/data/pipeline/cutoffFetch.ts';
import { evaluateNights } from '../src/data/pipeline/cutoff.ts';
import { httpError, HttpError, isRetryableStatus } from '../src/data/pipeline/http.ts';
import { evaluateFreshness, parseScheduleWeek, pickLastRun, type FreshnessInput } from '../src/data/pipeline/freshness.ts';

const SEASON = process.env.SEASON ?? '20262027';
const REPO = process.env.GITHUB_REPOSITORY ?? 'jmaser54/fantasy-hockey-schedule-optimizer-testing';
const SITE = process.env.SITE_URL ?? `https://${REPO.split('/')[0]}.github.io/${REPO.split('/')[1]}`;

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer freshness monitor', ...headers }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw await httpError(res, url);
      return await res.json();
    } catch (e) {
      last = e;
      if (e instanceof HttpError && !isRetryableStatus(e.status)) break;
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
  const input: FreshnessInput = { nowMs, todayEt, games, publishedThrough: published.dataThrough, ...(published.snapshotId ? { publishedSnapshotId: published.snapshotId } : {}) };
  const states = Object.fromEntries(games.map((g) => [g.id, g.state]));
  const latest = evaluateNights(games, states, todayEt).find((n) => n.open.length === 0);
  if (latest && published.dataThrough !== undefined && latest.date > published.dataThrough) {
    input.readiness = await nightReadiness(pacedGetJson(getJson), SEASON, latest);
  }
  try {
    const runs = (await getJson(`https://api.github.com/repos/${REPO}/actions/workflows/refresh-data.yml/runs?per_page=10`, process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {})) as { workflow_runs?: { conclusion: string | null; status: string; created_at: string; html_url: string; display_title?: string }[] };
    const r = pickLastRun((runs.workflow_runs ?? []).map((x) => ({ conclusion: x.conclusion, status: x.status, createdAt: x.created_at, url: x.html_url, title: x.display_title ?? '' })));
    if (r) input.lastRun = { conclusion: r.conclusion, status: r.status, createdAt: r.createdAt, url: r.url };
  } catch (e) {
    console.log(`warning: could not read the latest refresh run: ${(e as Error).message}`);
  }
  try {
    const site = (await getJson(`${SITE}/data/skater-stats.json?monitor=${nowMs}`)) as { snapshotId?: string };
    if (site.snapshotId) input.deployedSnapshotId = site.snapshotId;
  } catch (e) {
    console.log(`warning: could not read the deployed site: ${(e as Error).message}`);
  }
  const rep = evaluateFreshness(input);
  const head = `Freshness: ${rep.state} (${rep.severity}); newest completed night ${rep.latestCompletedNight ?? '-'}, published through ${rep.publishedThrough ?? '-'}, snapshot ${published.snapshotId ?? '-'} fetched ${published.fetchedAt ?? '-'}`;
  console.log(head);
  for (const l of rep.lines) console.log(`  ${l}`);
  if (rep.severity === 'warn') console.log(`::warning title=NHL data freshness (${rep.state})::${rep.lines[0]!.slice(0, 250)}`);
  if (rep.severity === 'alert') console.log(`::error title=NHL data freshness (${rep.state})::${rep.lines[0]!.slice(0, 250)}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${head}\n\n${rep.lines.map((l) => `- ${l}`).join('\n')}\n`);
  if (rep.severity === 'alert') process.exitCode = 1;
}
main().catch((e) => {
  console.log(`::error title=Freshness monitor failed::${(e as Error).message.slice(0, 250)}`);
  process.exitCode = 1;
});
