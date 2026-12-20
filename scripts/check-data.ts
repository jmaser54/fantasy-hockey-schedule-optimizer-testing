/** Validate the committed dataset (public/data) the same way the app does at load time. */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { buildDataset } from '../src/data/load.ts';
import { HISTORICAL_SEASONS, historicalRaterPath, skaterStatsPath } from '../src/data/format.ts';
import { GOALIE_STATS_REQUIRED, pairProblems, SNAPSHOT_IDS_REQUIRED } from '../src/data/snapshot.ts';
import { sharedStatProblems } from '../src/data/pipeline/sharedStats.ts';
import { historicalRaterProblems } from '../src/data/pipeline/historicalRater.ts';
import { RELEASE_FIXED_FILES, RELEASE_PATH, RELEASE_REQUIRED, verifyRelease } from '../src/data/pipeline/releaseManifest.ts';
import { validateGoalieStats, validateGameLogs, validateInsightsInputs, validateOwnership, validatePlayerRater, validateSkaterStats } from '../src/data/validate.ts';

const schedule = JSON.parse(await readFile('public/data/schedule.json', 'utf8'));
const players = JSON.parse(await readFile('public/data/players.json', 'utf8'));
const data = buildDataset(schedule, players);
console.log(`OK: ${data.schedule.games.length} games, ${data.teams.length} teams, ${data.players.length} players (fetched ${data.scheduleFetchedAt})`);
for (const w of data.warnings.slice(0, 10)) console.log(`warning: ${w}`);
{
  const timed = data.schedule.games.filter((g) => g.start !== undefined).length;
  console.log(timed === 0 ? 'note: no game carries a start time yet (the first-game reminder stays hidden until a refresh publishes them)' : `OK: ${timed} of ${data.schedule.games.length} games carry a start time (validated: UTC instant on the game's Eastern date)`);
}

// Player Evaluator stats: validated when present. The file is created by the
// first successful refresh after the stats step was added.
let statsRaw: string | undefined;
try {
  statsRaw = await readFile('public/data/skater-stats.json', 'utf8');
} catch {
  console.log('warning: public/data/skater-stats.json not present yet');
}
if (statsRaw !== undefined) {
  const stats = JSON.parse(statsRaw);
  const v = validateSkaterStats(stats, { season: data.season, teamIds: new Set(data.teams.map((t) => t.id)) });
  for (const w of v.warnings.slice(0, 10)) console.log(`warning: ${w}`);
  if (v.errors.length) {
    console.error(`Skater stats failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${stats.skaters.length} skaters with stats (fetched ${stats.fetchedAt})`);
}

// Completed seasons' static snapshots: validated (incl. completeness) when present.
for (const { season, teamGames } of HISTORICAL_SEASONS) {
  let raw: string;
  try {
    raw = await readFile(`public/${skaterStatsPath(season)}`, 'utf8');
  } catch {
    console.log(`warning: public/${skaterStatsPath(season)} not present yet`);
    continue;
  }
  const stats = JSON.parse(raw);
  const v = validateSkaterStats(stats, { season, teamIds: new Set(data.teams.map((t) => t.id)), completeSeasonGames: teamGames });
  for (const w of v.warnings.slice(0, 10)) console.log(`warning (${season}): ${w}`);
  if (v.errors.length) {
    console.error(`Skater stats ${season} failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${season}: ${stats.skaters.length} skaters with stats (fetched ${stats.fetchedAt})`);
}

// ESPN ownership (future Insights): validated when present. The file is created by the first
// successful refresh after the ownership step was added; age is reported, not enforced here.
let ownershipRaw: string | undefined;
try {
  ownershipRaw = await readFile('public/data/ownership.json', 'utf8');
} catch {
  console.log('warning: public/data/ownership.json not present yet');
}
if (ownershipRaw !== undefined) {
  const own = JSON.parse(ownershipRaw);
  const v = validateOwnership(own, { season: data.season, playerIds: new Set(data.players.map((p) => p.id)) });
  for (const w of v.warnings.slice(0, 10)) console.log(`warning (ownership): ${w}`);
  if (v.errors.length) {
    console.error(`Ownership failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  const hours = Math.round((Date.now() - Date.parse(own.fetchedAt)) / 3_600_000);
  console.log(`OK: ownership for ${Object.keys(own.players).length} NHL players (ESPN read ${own.fetchedAt}, ${hours} h ago)`);
}

// Insights inputs (committed in the repository at data/derived/, not published on the site): validated when present
// (created by the first insights refresh with the private data repository). Derived windows only, never raw game lines.
let insightsRaw: string | undefined;
try {
  insightsRaw = await readFile('data/derived/insights-inputs.json', 'utf8');
} catch {
  console.log('warning: data/derived/insights-inputs.json not present yet');
}
if (insightsRaw !== undefined) {
  const ins = JSON.parse(insightsRaw);
  const v = validateInsightsInputs(ins, { season: data.season, playerIds: new Set(data.players.map((p) => p.id)) });
  for (const w of v.warnings.slice(0, 10)) console.log(`warning (insights): ${w}`);
  if (v.errors.length) {
    console.error(`Insights inputs failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  if (Object.values(ins.players ?? {}).some((p) => (p as { games?: unknown; lines?: unknown }).games || (p as { lines?: unknown }).lines)) {
    console.error('Insights inputs contain raw game lines (must be derived windows only).');
    process.exit(1);
  }
  console.log(`OK: insights inputs for ${Object.keys(ins.players).length} skaters, ${Object.keys(ins.goalies).length} goalies; nights ${ins.windowNights}/${ins.windowTarget}${ins.complete ? '' : ' (incomplete)'}; games through ${ins.gamesThrough ?? '-'}`);
  // Not a gate (the insights inputs are derived, unpublished and non-blocking), but a run that left them on an older night must say so.
  const cut = statsRaw === undefined ? undefined : (JSON.parse(statsRaw) as { dataThrough?: string }).dataThrough;
  if (cut !== undefined && ins.gamesThrough !== cut) console.log(`warning (insights): the insights inputs end at ${String(ins.gamesThrough)}, not at the cutoff ${cut}`);
}
// Player Rater inputs: validated when present (created by the insights refresh, 2026-11-29).
let raterRaw: string | undefined;
try {
  raterRaw = await readFile('public/data/player-rater.json', 'utf8');
} catch {
  console.log('warning: public/data/player-rater.json not present yet');
}
if (raterRaw !== undefined) {
  const pr = JSON.parse(raterRaw);
  const v = validatePlayerRater(pr, { season: data.season });
  for (const w of v.warnings.slice(0, 10)) console.log(`warning (player rater): ${w}`);
  if (v.errors.length) {
    console.error(`Player Rater inputs failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: player rater inputs for ${Object.keys(pr.skaters).length} skaters, ${Object.keys(pr.goalies).length} goalies; periods through ${pr.gamesThrough ?? '-'}`);
}

// Completed seasons' Player Rater inputs (2026-12-02): validated when present; they are created by the Historical stats workflow, so a missing file is a warning, not a failure.
for (const h of HISTORICAL_SEASONS) {
  let raw: string;
  try {
    raw = await readFile(`public/${historicalRaterPath(h.season)}`, 'utf8');
  } catch {
    console.log(`warning: public/${historicalRaterPath(h.season)} not present yet (run the Historical stats workflow)`);
    continue;
  }
  const hr = JSON.parse(raw);
  const v = validatePlayerRater(hr, { season: h.season });
  // The rater is built from this season's skater snapshot in the same run, so it must say exactly what that snapshot says (GP set and every shared season value).
  let hs: unknown;
  try {
    hs = JSON.parse(await readFile(`public/${skaterStatsPath(h.season)}`, 'utf8'));
  } catch {
    hs = undefined;
  }
  const problems = [...v.errors, ...(v.errors.length ? [] : historicalRaterProblems(hr)), ...(hs ? pairProblems(hs as never, hr, { requireIds: false }) : [`public/${skaterStatsPath(h.season)} is missing`]), ...(hs ? sharedStatProblems(hs as never, undefined, hr) : [])];
  if (problems.length) {
    console.error(`${h.season} Player Rater inputs failed validation:\n${problems.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${h.season} player rater inputs for ${Object.keys(hr.skaters).length} skaters, ${Object.keys(hr.goalies).length} goalies`);
}

// Goalie season totals (2026-12-03): the canonical goalie source, one snapshot with the skater stats; the Player Rater's season rows (skaters and goalies) must equal the stats files'.
let goalieRaw: string | undefined;
try {
  goalieRaw = await readFile('public/data/goalie-stats.json', 'utf8');
} catch {
  console.log('warning: public/data/goalie-stats.json not present yet');
}
if (goalieRaw !== undefined) {
  const gs = JSON.parse(goalieRaw);
  const gv = validateGoalieStats(gs, { season: data.season });
  for (const w of gv.warnings.slice(0, 10)) console.log(`warning (goalie stats): ${w}`);
  if (gv.errors.length) {
    console.error(`Goalie stats failed validation:\n${gv.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: goalie stats for ${gs.goalies.length} goalies (snapshot ${gs.snapshotId ?? 'no id'}, fetched ${gs.fetchedAt})`);
  if (statsRaw !== undefined && JSON.parse(statsRaw).snapshotId !== gs.snapshotId) {
    console.error(`goalie-stats.json (${String(gs.snapshotId)}) and skater-stats.json (${String(JSON.parse(statsRaw).snapshotId)}) are not one snapshot.`);
    process.exit(1);
  }
} else if (GOALIE_STATS_REQUIRED) {
  console.error('goalie-stats.json must be present.');
  process.exit(1);
}
if (statsRaw !== undefined && raterRaw !== undefined) {
  const problems = sharedStatProblems(JSON.parse(statsRaw), goalieRaw === undefined ? undefined : JSON.parse(goalieRaw), JSON.parse(raterRaw), { requireGoalies: GOALIE_STATS_REQUIRED });
  if (problems.length) {
    console.error(`player-rater.json does not match the stats files it was built from:\n${problems.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: the Player Rater season rows equal ${goalieRaw === undefined ? 'skater-stats.json (every shared value; goalie-stats.json not published yet)' : 'the skater and goalie stats files (every shared value, skaters and goalies)'}`);
}

// The stats / Player Rater pair (2026-12-01): one snapshot, proven by the snapshot ids (primary) and by every skater's season GP (independent). A hard gate
// here, which CI and the deploy build both run, so a mismatched pair can neither be merged green nor published.
if (statsRaw !== undefined && raterRaw !== undefined) {
  const problems = pairProblems(JSON.parse(statsRaw), JSON.parse(raterRaw), { requireIds: SNAPSHOT_IDS_REQUIRED });
  if (problems.length) {
    console.error(`skater-stats.json and player-rater.json are not one snapshot:\n${problems.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  const st = JSON.parse(statsRaw);
  const pr = JSON.parse(raterRaw);
  console.log(`OK: stats and Player Rater are one snapshot (stats ${st.snapshotId ?? 'no id yet'} fetched ${st.fetchedAt}; rater ${pr.snapshotId ?? 'no id yet'} from stats fetched ${pr.statsFetchedAt ?? 'n/a'}); season GP agrees for ${Object.keys(pr.skaters).length} skaters`);
} else if (SNAPSHOT_IDS_REQUIRED) {
  console.error('skater-stats.json and player-rater.json must both be present.');
  process.exit(1);
}

// Player Cards game logs (2026-12-02): validated when present; with the stats and the Player Rater they are one snapshot (the manifest and every file carry the stats' snapshot id).
let gameLogManifest: unknown;
try {
  gameLogManifest = JSON.parse(await readFile('public/data/gamelogs/manifest.json', 'utf8'));
} catch {
  console.log('warning: public/data/gamelogs/manifest.json not present yet');
}
if (gameLogManifest !== undefined && statsRaw !== undefined) {
  const st = JSON.parse(statsRaw);
  const files = new Map<number, unknown>();
  for (const f of await readdir('public/data/gamelogs')) {
    if (f === 'manifest.json') continue;
    if (!/^\d+\.json$/.test(f)) { console.error(`Unexpected file in public/data/gamelogs: ${f}`); process.exit(1); }
    files.set(Number(f.replace('.json', '')), JSON.parse(await readFile(`public/data/gamelogs/${f}`, 'utf8')));
  }
  const seasonGp = new Map<number, number>((st.skaters as { nhlId: number; gamesPlayed: number }[]).map((s) => [s.nhlId, s.gamesPlayed]));
  const v = validateGameLogs(gameLogManifest, files, { season: data.season, snapshotId: st.snapshotId, statsFetchedAt: st.fetchedAt, seasonGp, ...(typeof st.dataThrough === 'string' ? { dataThrough: st.dataThrough } : {}) });
  for (const w of v.warnings.slice(0, 5)) console.log(`warning (game logs): ${w}`);
  if (v.errors.length) {
    console.error(`Game logs failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: game logs for ${files.size} players, through ${(gameLogManifest as { gamesThrough: string | null }).gamesThrough ?? '-'}; one snapshot with the stats (${st.snapshotId ?? 'no id yet'}); played games match season GP for ${v.playedMatchesSeasonGp} skaters, differ for ${v.playedDiffersFromSeasonGp}`);
}

// Release manifest (2026-12-05): data/release.json describes the complete snapshot set (hashes, one snapshot id, honest reconciliation state). Its integrity and coherence
// are checked here against the files; the pipeline revision is not (it describes the code that produced the data, which a later code-only commit legitimately changes).
// The publish job's first run of this check sets RELEASE_PENDING=1: the release is built after it, then checked again before the commit and after any rebase.
if (existsSync(RELEASE_PATH)) {
  const files: Record<string, string> = {};
  for (const p of RELEASE_FIXED_FILES) if (existsSync(`public/data/${p}`)) files[p] = await readFile(`public/data/${p}`, 'utf8');
  for (const f of await readdir('public/data/gamelogs')) if (f !== 'manifest.json') files[`gamelogs/${f}`] = await readFile(`public/data/gamelogs/${f}`, 'utf8');
  const problems = verifyRelease(JSON.parse(await readFile(RELEASE_PATH, 'utf8')), files);
  if (problems.length) {
    console.error(`${RELEASE_PATH} does not match the published files:\n${problems.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${RELEASE_PATH} describes ${Object.keys(files).length} files, one snapshot`);
} else if (RELEASE_REQUIRED && process.env.RELEASE_PENDING !== '1') {
  console.error(`${RELEASE_PATH} must exist: every snapshot is published with its release manifest.`);
  process.exit(1);
} else {
  console.log(`warning: ${RELEASE_PATH} not present${process.env.RELEASE_PENDING === '1' ? ' (the publish job builds it next)' : ' yet'}`);
}
