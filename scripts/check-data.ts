/** Validate the committed dataset (public/data) the same way the app does at load time. */
import { readdir, readFile } from 'node:fs/promises';
import { buildDataset } from '../src/data/load.ts';
import { HISTORICAL_SEASONS, historicalRaterPath, skaterStatsPath } from '../src/data/format.ts';
import { pairProblems, SNAPSHOT_IDS_REQUIRED } from '../src/data/snapshot.ts';
import { historicalRaterProblems } from '../src/data/pipeline/historicalRater.ts';
import { validateGameLogs, validateInsightsInputs, validateOwnership, validatePlayerRater, validateSkaterStats } from '../src/data/validate.ts';

const schedule = JSON.parse(await readFile('public/data/schedule.json', 'utf8'));
const players = JSON.parse(await readFile('public/data/players.json', 'utf8'));
const data = buildDataset(schedule, players);
console.log(`OK: ${data.schedule.games.length} games, ${data.teams.length} teams, ${data.players.length} players (fetched ${data.scheduleFetchedAt})`);
for (const w of data.warnings.slice(0, 10)) console.log(`warning: ${w}`);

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
  const problems = [...v.errors, ...(v.errors.length ? [] : historicalRaterProblems(hr))];
  if (problems.length) {
    console.error(`${h.season} Player Rater inputs failed validation:\n${problems.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: ${h.season} player rater inputs for ${Object.keys(hr.skaters).length} skaters, ${Object.keys(hr.goalies).length} goalies`);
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
  const v = validateGameLogs(gameLogManifest, files, { season: data.season, snapshotId: st.snapshotId, statsFetchedAt: st.fetchedAt, seasonGp });
  for (const w of v.warnings.slice(0, 5)) console.log(`warning (game logs): ${w}`);
  if (v.errors.length) {
    console.error(`Game logs failed validation:\n${v.errors.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: game logs for ${files.size} players, through ${(gameLogManifest as { gamesThrough: string | null }).gamesThrough ?? '-'}; one snapshot with the stats (${st.snapshotId ?? 'no id yet'}); played games match season GP for ${v.playedMatchesSeasonGp} skaters, differ for ${v.playedDiffersFromSeasonGp}`);
}
