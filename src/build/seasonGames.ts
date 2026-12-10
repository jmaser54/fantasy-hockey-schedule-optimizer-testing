/**
 * Derives the combined current-season game file at site build time (2026-12-10). Node only (it hashes files); the browser-safe format and checks are in seasonGamesFormat.ts.
 *
 * Everything is derived from the COMMITTED per-player game logs, and only after those logs (with the rest of the snapshot set) have been proved to be exactly what data/release.json
 * says they are: the release is verified against the actual files (`verifyRelease`: every hash and size, one snapshot id, the stats / Player Rater pair, the declared reconciliation
 * state), the logs are validated as the pipeline validates them (`validateGameLogs`), and only then is the file derived. The derived file is then checked three ways before it is
 * returned: re-expanding it reproduces the source records exactly; the totals rebuilt from it equal the canonical season statistics except the differences the manifest declares
 * (`findMismatches` / `findGoalieMismatches`, the pipeline's own comparison); and its structure is well formed (dates, indices, widths, values, order). Any failure throws: the
 * production build then fails and nothing is deployed. No pipeline, snapshot or release code is changed; this only reads their public functions.
 *
 * Deterministic: the same files give the same bytes (no clock, sorted keys).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GameLogFile, GameLogManifest, GoalieStatsFile, SkaterStatsFile } from '../data/format.ts';
import { GAMELOG_GOALIE_VALUES, GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { GAMELOG_PATH, RELEASE_FIXED_FILES, RELEASE_PATH, verifyRelease } from '../data/pipeline/releaseManifest.ts';
import { findGoalieMismatches, findMismatches, pendingKey } from '../data/pipeline/totalsReconcile.ts';
import { validateGameLogs } from '../data/validate.ts';
import { playerGameLog, SEASON_GAMES_VERSION, seasonGamesProblems, type SeasonGamesFile, type SeasonGamesPlayer } from './seasonGamesFormat.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const fail = (problems: string[]): never => {
  throw new Error(`season games: ${problems.slice(0, 6).join(' | ')}${problems.length > 6 ? ` (+${problems.length - 6} more)` : ''}`);
};

/** The skaters with stats but no game log that the pipeline's own coverage test tolerates (a share, since a skater whose games are not stored has no log). */
export const MAX_SKATERS_WITHOUT_LOG = 0.01;

export interface SeasonGamesInput {
  /** The text of data/release.json. */
  release: string;
  /** Snapshot-set files by path relative to public/data (schedule.json … gamelogs/manifest.json, gamelogs/<id>.json). */
  files: Record<string, string>;
}

export function buildSeasonGames({ release: releaseText, files }: SeasonGamesInput): { file: SeasonGamesFile; text: string; stats: { players: number; skaters: number; goalies: number; rows: number; bytes: number } } {
  let release: unknown;
  try {
    release = JSON.parse(releaseText);
  } catch {
    return fail([`${RELEASE_PATH} is not valid JSON.`]);
  }
  // 1. The actual source files against the release manifest (hashes and sizes, one snapshot id, the pair, the declared reconciliation state).
  const rel = verifyRelease(release, files);
  if (rel.length) fail(rel.map((p) => `release: ${p}`));
  const listed = (release as { files: Record<string, { sha256: string; bytes: number }>; snapshotId: string }).files;
  const logPaths = Object.keys(files).filter((p) => GAMELOG_PATH.test(p)).sort();
  // verifyRelease proves the files equal the release; this states the same for the files this derivation reads, so it never depends on that implementation alone.
  for (const p of ['gamelogs/manifest.json', ...logPaths]) {
    const want = listed[p];
    const text = files[p];
    if (!want || text === undefined || sha(text) !== want.sha256 || Buffer.byteLength(text) !== want.bytes) fail([`${p} does not match data/release.json.`]);
  }
  const manifest = JSON.parse(files['gamelogs/manifest.json']!) as GameLogManifest;
  const stats = JSON.parse(files['skater-stats.json']!) as SkaterStatsFile;
  const goalieStats = JSON.parse(files['goalie-stats.json']!) as GoalieStatsFile;
  const snapshotId = (release as { snapshotId: string }).snapshotId;
  if (manifest.snapshotId !== snapshotId || stats.snapshotId !== snapshotId || goalieStats.snapshotId !== snapshotId) fail(['the release, the game log manifest and the season statistics are not one snapshot.']);
  // 2. The logs as the pipeline validates them.
  const logs = new Map<number, GameLogFile>(logPaths.map((p) => [Number(p.slice('gamelogs/'.length, -'.json'.length)), JSON.parse(files[p]!) as GameLogFile]));
  const v = validateGameLogs(manifest, logs, { season: stats.season, snapshotId: stats.snapshotId, statsFetchedAt: stats.fetchedAt, seasonGp: new Map(stats.skaters.map((s) => [s.nhlId, s.gamesPlayed] as const)), ...(typeof stats.dataThrough === 'string' ? { dataThrough: stats.dataThrough } : {}) });
  if (v.errors.length) fail(v.errors.map((e) => `game logs: ${e}`));

  // 3. Derive: played games only, sorted ids, shared date and team tables.
  const ids = [...logs.keys()].sort((a, b) => a - b);
  const dates = [...new Set(ids.flatMap((id) => logs.get(id)!.games.filter((r) => r[4] === 'p').map((r) => r[0])))].sort();
  const teams = [...new Set(ids.flatMap((id) => logs.get(id)!.games.filter((r) => r[4] === 'p').map((r) => r[3])))].sort();
  const di = new Map(dates.map((d, i) => [d, i]));
  const ti = new Map(teams.map((t, i) => [t, i]));
  const players: Record<string, SeasonGamesPlayer> = {};
  let rows = 0;
  for (const id of ids) {
    const f = logs.get(id)!;
    const r = f.games.filter((g) => g[4] === 'p').map((g) => [di.get(g[0])!, ti.get(g[3])!, ...(g.slice(5) as (number | null)[])]);
    rows += r.length;
    players[String(id)] = { k: f.kind, ...(f.d ? { d: 1 as const } : {}), r };
  }
  const sourcePaths = ['gamelogs/manifest.json', ...logPaths];
  const file: SeasonGamesFile = {
    version: SEASON_GAMES_VERSION,
    season: manifest.season,
    snapshotId,
    statsFetchedAt: manifest.statsFetchedAt,
    gamesThrough: manifest.gamesThrough,
    source: { releaseSnapshotId: snapshotId, releaseSha256: sha(releaseText), digest: sha(sourcePaths.map((p) => `${p}\t${listed[p]!.sha256}`).join('\n')), files: sourcePaths.length },
    columns: { S: GAMELOG_SKATER_VALUES, G: GAMELOG_GOALIE_VALUES },
    dates,
    teams,
    players,
    ...(manifest.pending ? { pending: manifest.pending.map((p) => ({ ...p })) } : {}),
  } as SeasonGamesFile;

  // 4. Structure, then reconstruction against the source records, then the canonical totals.
  const bad = seasonGamesProblems(file);
  if (bad.length) fail(bad);
  const back = new Map<number, GameLogFile>();
  for (const id of ids) {
    const re = playerGameLog(file, id)!;
    const src = logs.get(id)!;
    const want = src.games.filter((g) => g[4] === 'p').map((g) => [g[0], g[3], ...g.slice(5)]);
    const got = re.games.map((g) => [g[0], g[3], ...g.slice(5)]);
    if (re.kind !== src.kind || (re.d ?? false) !== (src.d ?? false) || JSON.stringify(got) !== JSON.stringify(want)) fail([`player ${id} does not reproduce its game log.`]);
    back.set(id, re);
  }
  if (back.size !== logs.size) fail(['the player set differs from the game logs.']);
  const found = [...findMismatches(stats.skaters, back), ...findGoalieMismatches(goalieStats.goalies, back)];
  const declared = (manifest.pending ?? []).map((d) => pendingKey(d.nhlId, d.stat)).sort().join('|');
  if (found.map((m) => pendingKey(m.nhlId, m.stat)).sort().join('|') !== declared) fail([`the totals rebuilt from the combined file differ from the season statistics in ${found.length} places that are not the declared pending corrections (e.g. ${found.slice(0, 3).map((m) => `${m.name} ${m.stat} ${m.total} vs ${m.logSum}`).join('; ')}).`]);
  // Coverage: every log is in the file (checked above); skaters with season games but no log are tolerated only as the pipeline's own coverage test tolerates them.
  const noLog = stats.skaters.filter((s) => s.gamesPlayed > 0 && !back.has(s.nhlId));
  if (noLog.length > Math.floor(stats.skaters.length * MAX_SKATERS_WITHOUT_LOG)) fail([`${noLog.length} skaters with games have no game log (limit ${Math.floor(stats.skaters.length * MAX_SKATERS_WITHOUT_LOG)}).`]);
  const text = JSON.stringify(file);
  return { file, text, stats: { players: ids.length, skaters: [...back.values()].filter((f) => f.kind === 'S').length, goalies: [...back.values()].filter((f) => f.kind === 'G').length, rows, bytes: Buffer.byteLength(text) } };
}

/** Whether this checkout has game logs, so the combined file is expected (a checkout with none, such as a fresh fork before its first snapshot, simply has no windows to serve). */
export const seasonGamesExpected = (root: string): boolean => existsSync(join(root, 'public/data/gamelogs/manifest.json'));

/** Reads the snapshot set and data/release.json from a checkout and derives the file. Throws (fail closed) when it is expected and cannot be derived. */
export function buildSeasonGamesFromDisk(root: string): ReturnType<typeof buildSeasonGames> {
  const dir = join(root, 'public/data');
  const releaseFile = join(root, RELEASE_PATH);
  if (!existsSync(releaseFile)) fail([`${RELEASE_PATH} does not exist: every snapshot is published with its release manifest.`]);
  const files: Record<string, string> = {};
  for (const p of RELEASE_FIXED_FILES) if (existsSync(join(dir, p))) files[p] = readFileSync(join(dir, p), 'utf8');
  for (const f of readdirSync(join(dir, 'gamelogs'))) if (f !== 'manifest.json') files[`gamelogs/${f}`] = readFileSync(join(dir, 'gamelogs', f), 'utf8');
  return buildSeasonGames({ release: readFileSync(releaseFile, 'utf8'), files });
}
