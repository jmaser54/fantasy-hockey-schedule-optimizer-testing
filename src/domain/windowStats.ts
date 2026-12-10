/**
 * Stats Normalizer windows (2026-12-10): the one builder that turns a skater's game log and a statistical window (Last X days / Custom range, see statWindow.ts) into the
 * `SkaterStatLine` the Stats Normalizer already evaluates and displays, so a window runs through the same calculation and table path as a season. Pure.
 *
 * Every number is the sum of the player's PLAYED games ('p') dated inside the window, both ends included. Nothing is estimated: if any played game in the window lacks a
 * component a statistic needs (a null in the log), the player has no line for the window (counted as incomplete), never a partial sum. A player with no played game in the window has no line
 * (the season file's rule: a line always has at least one game). Hat tricks are games with three or more goals, counted from the same log.
 */
import type { GameLogFile, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { withCategoryStat } from './categoryStats.ts';

const IDX = Object.fromEntries(GAMELOG_SKATER_VALUES.map((k, i) => [k, 5 + i])) as Record<(typeof GAMELOG_SKATER_VALUES)[number], number>;

/** The sum of one component over rows, or null when any row lacks it. */
function sum(rows: GameLogFile['games'], k: (typeof GAMELOG_SKATER_VALUES)[number]): number | null {
  let t = 0;
  for (const r of rows) {
    const v = r[IDX[k]];
    if (typeof v !== 'number') return null;
    t += v;
  }
  return t;
}

/**
 * One skater's line for the window. `undefined`: no log, a goalie's log, or no played game in the window (no line, like a season file). `null`: the window has played games but
 * a component is missing from one of them, so no line can be built without guessing (the caller counts the player as incomplete). `base` supplies the name and position (the
 * season file's row); the window changes only the numbers. The category columns (PPA, STP, DEF ...) are filled in as for a season, with hat tricks from this log.
 */
export function windowedSkaterLine(base: SkaterStatLine, log: GameLogFile | undefined, from: string, to: string): SkaterStatLine | undefined | null {
  if (!log || log.kind !== 'S') return undefined;
  const played = log.games.filter((r) => r[4] === 'p' && r[0] >= from && r[0] <= to);
  if (played.length === 0) return undefined;
  const t = Object.fromEntries(GAMELOG_SKATER_VALUES.map((k) => [k, sum(played, k)])) as Record<(typeof GAMELOG_SKATER_VALUES)[number], number | null>;
  if (GAMELOG_SKATER_VALUES.some((k) => t[k] === null)) return null;
  const v = t as Record<(typeof GAMELOG_SKATER_VALUES)[number], number>;
  const hat = played.filter((r) => (r[IDX.g] as number) >= 3).length;
  const line: SkaterStatLine = {
    ...base,
    teams: [...new Set(played.map((r) => r[3]))],
    gamesPlayed: played.length,
    goals: v.g,
    assists: v.a,
    points: v.g + v.a,
    plusMinus: v.pm,
    penaltyMinutes: v.pim,
    ppPoints: v.ppp,
    shPoints: v.shp,
    shots: v.sog,
    hits: v.hit,
    blockedShots: v.blk,
    faceoffWins: v.fow,
    shootingPct: v.sog === 0 ? null : v.g / v.sog,
    faceoffWinPct: v.fow + v.fol === 0 ? null : v.fow / (v.fow + v.fol),
    toiPerGame: v.toi / played.length,
    ppGoals: v.ppg,
    shGoals: v.shg,
    gameWinningGoals: v.gwg,
    faceoffLosses: v.fol,
  };
  return withCategoryStat(line, () => hat);
}

export interface WindowedStats {
  file: SkaterStatsFile;
  /** Players asked for whose log was not available (failed or missing) or incomplete for the window: they are left out, and the view says so. */
  missing: number[];
}

/**
 * The season file with its skaters replaced by the window's lines, for the players in `ids` (everyone with a played game in the window; players with none have no line).
 * `logOf` gives a loaded log or undefined; ids whose log is undefined are reported in `missing`.
 */
export function buildWindowedStatsFile(season: SkaterStatsFile, ids: readonly number[], logOf: (nhlId: number) => GameLogFile | undefined, from: string, to: string): WindowedStats {
  const byId = new Map(season.skaters.map((s) => [s.nhlId, s]));
  const skaters: SkaterStatLine[] = [];
  const missing: number[] = [];
  for (const id of ids) {
    const base = byId.get(id);
    if (!base) continue;
    const log = logOf(id);
    if (!log) {
      missing.push(id);
      continue;
    }
    const line = windowedSkaterLine(base, log, from, to);
    if (line === null) missing.push(id);
    else if (line) skaters.push(line);
  }
  return { file: { ...season, skaters }, missing };
}
