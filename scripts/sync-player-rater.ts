/**
 * SUPERSEDED (2026-12-05): the release manifest (data/release.json, docs §K "Release manifest and Live consumption") carries the complete snapshot for Live. Kept, unused,
 * until the cleanup phase, then removed. Do not add it to any workflow.
 *
 * Copies the Player Rater data that the Testing repository publishes (player-rater.json, ownership.json) into
 * this checkout's public/data, after validating it. For the Live repository once the Player Rater is promoted
 * there (docs/PROJECT_SOURCE_OF_TRUTH.md §K); Testing generates these files itself and never runs this.
 *
 *   node --experimental-strip-types --no-warnings scripts/sync-player-rater.ts
 *
 * Environment (all optional):
 *   PLAYER_RATER_SOURCE_URL  where player-rater.json comes from (default: Testing's published file)
 *   OWNERSHIP_SOURCE_URL     where ownership.json comes from (default: Testing's published file)
 *   SYNC_OUT_DIR             destination directory (default public/data)
 *   SEASON                   expected season (default: the destination's schedule.json season)
 *   RATER_MAX_LAG_DAYS       how many days the source may lag the latest game night (default 2)
 *
 * Never fails the job: a bad, stale or unreachable source keeps the existing files and raises a workflow warning.
 */
import { readFile } from 'node:fs/promises';
import type { ScheduleFile } from '../src/data/format.ts';
import { DEFAULT_MAX_LAG_DAYS, DEFAULT_OWNERSHIP_URL, DEFAULT_RATER_URL, httpGetJson, latestPastNight, syncPlayerRaterFiles } from '../src/data/pipeline/syncPlayerRater.ts';

const log = (s: string) => console.log(s);
const warn = (s: string) => {
  log(`warning: ${s}`);
  console.log(`::warning title=Player Rater sync::${s.replace(/\s+/g, ' ').slice(0, 300)}`);
};

const easternDay = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

async function main() {
  const outDir = process.env.SYNC_OUT_DIR || 'public/data';
  const schedule = JSON.parse(await readFile(`${outDir}/schedule.json`, 'utf8')) as ScheduleFile;
  const season = process.env.SEASON || schedule.season;
  const lag = Number(process.env.RATER_MAX_LAG_DAYS ?? DEFAULT_MAX_LAG_DAYS);
  const outcomes = await syncPlayerRaterFiles({
    raterUrl: process.env.PLAYER_RATER_SOURCE_URL || DEFAULT_RATER_URL,
    ownershipUrl: process.env.OWNERSHIP_SOURCE_URL || DEFAULT_OWNERSHIP_URL,
    outDir,
    season,
    latestPastNight: latestPastNight(schedule.games, easternDay()),
    maxLagDays: Number.isFinite(lag) && lag >= 0 ? lag : DEFAULT_MAX_LAG_DAYS,
    getJson: httpGetJson(),
  });
  for (const o of outcomes) (o.failed ? warn : log)(`${o.file}: ${o.message}`);
}

main().catch((err) => {
  // Unexpected (e.g. no schedule.json): nothing was written; do not fail the refresh.
  warn(`Player Rater sync did not run: ${(err as Error).message}`);
});
