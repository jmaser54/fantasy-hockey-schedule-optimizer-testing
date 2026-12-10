/**
 * The combined current-season game file (2026-12-10; docs/PROJECT_SOURCE_OF_TRUTH.md): `data/season-games.json`, derived at SITE BUILD time (src/build/seasonGames.ts, the Vite plugin in
 * vite.config.ts) from the committed, hash-verified per-player game logs. It is not part of the data pipeline or the release manifest and is never committed: it exists only in the built
 * site. One request gives the Stats Normalizer every player's played games, so Last X days and Custom range need no per-player requests.
 *
 * This module is browser-safe (no Node imports): the build derives and checks the file with it, and the app reads and re-checks it at runtime. Played games only; both skaters and goalies.
 */
import type { GameLogFile, GameLogRow } from '../data/format.ts';

export const SEASON_GAMES_VERSION = 1;
export const SEASON_GAMES_PATH = 'data/season-games.json';

/** A declared (pending NHL correction) difference between a season total and its game records, copied unchanged from the game log manifest. */
export type DeclaredDifference = { nhlId: number; name: string; stat: string; kind?: 'G'; total: number; logSum: number; firstSeenDayEt: string };

export interface SeasonGamesPlayer {
  /** S: skater, G: goalie. */
  k: 'S' | 'G';
  /** Skaters only: a defenseman. */
  d?: 1;
  /** One row per played game, oldest first: [date index, team index, ...values in `columns[k]` order]. A value the source game lacks is null (never guessed). */
  r: (number | null)[][];
}

export interface SeasonGamesFile {
  version: typeof SEASON_GAMES_VERSION;
  season: string;
  /** The stats snapshot this file belongs to (the same id as skater-stats.json, player-rater.json and every game log). */
  snapshotId: string;
  statsFetchedAt: string;
  gamesThrough: string | null;
  /** Provenance: the release this was derived from and a digest of the exact source files (their SHA-256 as recorded in, and verified against, data/release.json). */
  source: { releaseSnapshotId: string; releaseSha256: string; digest: string; files: number };
  columns: { S: readonly string[]; G: readonly string[] };
  /** Every date with a played game, ascending; a row's first element indexes this. */
  dates: string[];
  /** Every team code that appears, sorted; a row's second element indexes this. */
  teams: string[];
  players: Record<string, SeasonGamesPlayer>;
  /** The game log manifest's declared pending corrections, unchanged. */
  pending?: DeclaredDifference[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Structural problems of a season games file (empty = well formed): dates, indices, row widths, values and ordering. */
export function seasonGamesProblems(raw: unknown): string[] {
  const out: string[] = [];
  if (!isObj(raw)) return ['the season games file is not an object.'];
  if (raw.version !== SEASON_GAMES_VERSION) return [`unsupported season games version ${String(raw.version)}.`];
  for (const k of ['season', 'snapshotId', 'statsFetchedAt'] as const) if (typeof raw[k] !== 'string' || !raw[k]) out.push(`${k} is missing.`);
  if (raw.gamesThrough !== null && (typeof raw.gamesThrough !== 'string' || !ISO_DAY.test(raw.gamesThrough))) out.push('gamesThrough is not a date.');
  const src = raw.source;
  if (!isObj(src) || typeof src.digest !== 'string' || typeof src.releaseSnapshotId !== 'string' || typeof src.releaseSha256 !== 'string') out.push('the source provenance is missing.');
  const cols = raw.columns;
  if (!isObj(cols) || !Array.isArray(cols.S) || !Array.isArray(cols.G)) return [...out, 'the column lists are missing.'];
  const { dates, teams, players } = raw as { dates?: unknown; teams?: unknown; players?: unknown };
  if (!Array.isArray(dates) || !Array.isArray(teams) || !isObj(players)) return [...out, 'dates, teams or players are missing.'];
  for (let i = 0; i < dates.length; i++) {
    if (typeof dates[i] !== 'string' || !ISO_DAY.test(dates[i] as string)) { out.push(`date ${i} is not a date.`); break; }
    if (i > 0 && !((dates[i - 1] as string) < (dates[i] as string))) { out.push('dates are not strictly ascending.'); break; }
  }
  if (teams.some((t) => typeof t !== 'string' || !t) || teams.some((t, i) => i > 0 && !((teams[i - 1] as string) < (t as string)))) out.push('teams are not sorted unique codes.');
  if (raw.gamesThrough !== null && dates.length && (dates[dates.length - 1] as string) > (raw.gamesThrough as string)) out.push('a date is after gamesThrough.');
  for (const [id, p] of Object.entries(players)) {
    if (!/^\d+$/.test(id) || !isObj(p) || (p.k !== 'S' && p.k !== 'G') || !Array.isArray(p.r)) { out.push(`player ${id} is malformed.`); continue; }
    const width = 2 + (p.k === 'S' ? cols.S : cols.G).length;
    let prev = -1;
    for (const row of p.r as unknown[]) {
      if (!Array.isArray(row) || row.length !== width) { out.push(`player ${id} has a row of the wrong width.`); break; }
      const [d, t, ...v] = row as unknown[];
      if (!Number.isInteger(d) || (d as number) < 0 || (d as number) >= dates.length || (d as number) < prev) { out.push(`player ${id} has a bad or unordered date index.`); break; }
      prev = d as number;
      if (!Number.isInteger(t) || (t as number) < 0 || (t as number) >= teams.length) { out.push(`player ${id} has a bad team index.`); break; }
      if (v.some((x) => x !== null && (typeof x !== 'number' || !Number.isFinite(x)))) { out.push(`player ${id} has a value that is not a number.`); break; }
    }
  }
  return out;
}

/** One player's games as the game-log rows the Stats Normalizer already reads: opponent and home are not kept (empty, 0); every row is a played game ('p'). */
export function playerGameLog(file: SeasonGamesFile, nhlId: number): GameLogFile | undefined {
  const p = file.players[String(nhlId)];
  if (!p) return undefined;
  const games = p.r.map((row) => [file.dates[row[0] as number]!, '', 0, file.teams[row[1] as number]!, 'p', ...row.slice(2)] as GameLogRow);
  return { version: 1, season: file.season, snapshotId: file.snapshotId, statsFetchedAt: file.statsFetchedAt, gamesThrough: file.gamesThrough, nhlId, kind: p.k, ...(p.d ? { d: true as const } : {}), games };
}

/** The runtime's own check that the file belongs to the stats it is shown with (it never trusts the build): problems, or an empty list. */
export function seasonGamesMismatch(file: SeasonGamesFile, expected: { snapshotId?: string; fetchedAt: string; gamesThrough?: string | null; season?: string }): string[] {
  const out: string[] = [];
  if (expected.snapshotId === undefined || file.snapshotId !== expected.snapshotId) out.push(`the combined game file is snapshot ${file.snapshotId}; the stats are ${String(expected.snapshotId)}`);
  if (file.statsFetchedAt !== expected.fetchedAt) out.push(`the combined game file was built from stats fetched ${file.statsFetchedAt}; the stats were fetched ${expected.fetchedAt}`);
  if (expected.season !== undefined && file.season !== expected.season) out.push(`the combined game file is season ${file.season}; expected ${expected.season}`);
  if (expected.gamesThrough !== undefined && expected.gamesThrough !== null && file.gamesThrough !== expected.gamesThrough) out.push(`the combined game file ends ${String(file.gamesThrough)}; the latest complete night is ${expected.gamesThrough}`);
  return out;
}
