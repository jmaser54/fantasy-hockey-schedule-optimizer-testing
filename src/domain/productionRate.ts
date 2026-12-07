/**
 * Production rates (2026-12-07): the per-game rate a projection multiplies by games remaining, from one of three production bases. Pure and shared (Trade Lab today, the planned
 * Matchup Planner later): the view only loads files and formats; nothing here knows about a screen, a side of a trade or a category.
 *
 *   Season       the current season's totals divided by its games played (the Player Rater file's `s` row).
 *   Last Season  the previous completed season's totals divided by its games played (that season's Player Rater file, `s` row).
 *   Custom       the player's totals over the most recent N CALENDAR days divided by the games he played in them, from his game log. The window ends on the snapshot's latest
 *                complete game night (`gamesThrough`, the same anchor as PR7 / PR15 / PR30), never the device's date, and includes that date: N = 1 is that night alone.
 *
 * A player with no game in the basis has no rate (`undefined`): unavailable, never zero and never another basis's rate. Nothing falls back by itself, and sample size never
 * changes the basis. The projection (`projectedImpact`, tradeImpact.ts) multiplies a rate by the player's own remaining scheduled games, so historical games that built a
 * rate are never counted as future games.
 */
import type { GameLogFile, PlayerRaterFile } from '../data/format.ts';
import { GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { addDays } from './dates.ts';
import { rateSample, type Comps, type Sample } from './tradeImpact.ts';
import type { ISODate } from './types.ts';

export type RateBasis = 'season' | 'last-season' | 'custom';
export const RATE_BASES: { id: RateBasis; label: string }[] = [
  { id: 'season', label: 'Season' },
  { id: 'last-season', label: 'Last Season' },
  { id: 'custom', label: 'Custom' },
];
export const CUSTOM_DAYS_DEFAULT = 30;
export const CUSTOM_DAYS_MIN = 1;
export const CUSTOM_DAYS_MAX = 365;

/** A whole number of days from 1 to 365, from what was typed; null for anything else (empty, decimals, text, out of range). */
export function parseCustomDays(text: string | number): number | null {
  const s = String(text).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= CUSTOM_DAYS_MIN && n <= CUSTOM_DAYS_MAX ? n : null;
}

/** Whether the current season has any completed game in the data (the snapshot's `gamesThrough`); before that only Last Season can be used. */
export const seasonAvailable = (file: Pick<PlayerRaterFile, 'gamesThrough'> | undefined): boolean => !!file?.gamesThrough;

/** The bases offered: all three during the season; only Last Season before current-season data exists. */
export const availableBases = (seasonData: boolean): RateBasis[] => (seasonData ? ['season', 'last-season', 'custom'] : ['last-season']);
/** The default basis: Season during the season, Last Season before it. */
export const defaultBasis = (seasonData: boolean): RateBasis => (seasonData ? 'season' : 'last-season');
/** The basis in use: the user's choice when it is offered, otherwise the default. The choice itself is kept (never rewritten by availability). */
export const effectiveBasis = (chosen: RateBasis | null, seasonData: boolean): RateBasis => (chosen && availableBases(seasonData).includes(chosen) ? chosen : defaultBasis(seasonData));

/** The calendar days of a Custom window: the last `days` days ending on, and including, the anchor (the latest complete game night). */
export const customWindow = (anchor: ISODate, days: number): { from: ISODate; to: ISODate } => ({ from: addDays(anchor, -(days - 1)), to: anchor });

/**
 * A skater's production over [from, to] from his game log: only games he played (status `p`) count, in both the totals and the games. Hat tricks are the games with three or
 * more goals. A component with a missing value in any counted game is null (never a guess). Undefined when he played no game in the window.
 */
export function sampleFromGameLog(log: GameLogFile | undefined, from: ISODate, to: ISODate): Sample | undefined {
  if (!log || log.kind !== 'S') return undefined;
  const played = log.games.filter((r) => r[4] === 'p' && r[0] >= from && r[0] <= to);
  if (played.length === 0) return undefined;
  const c: Comps = {};
  GAMELOG_SKATER_VALUES.forEach((k, i) => {
    let sum: number | null = 0;
    for (const r of played) {
      const v = r[5 + i] as number | null | undefined;
      sum = sum === null || v === null || v === undefined ? null : sum + v;
    }
    c[k] = sum;
  });
  const goals = GAMELOG_SKATER_VALUES.indexOf('g');
  c.hat = played.filter((r) => ((r[5 + goals] as number | null) ?? 0) >= 3).length;
  return { games: played.length, c };
}

/** What the rate of a basis is read from. */
export interface RateSources {
  /** The current season's Player Rater file. */
  current?: PlayerRaterFile;
  /** The previous completed season's Player Rater file. */
  last?: PlayerRaterFile;
  /** A player's game log (current season), for Custom. */
  gameLog?: (nhlId: number) => GameLogFile | undefined;
}
export interface RateSelection {
  basis: RateBasis;
  /** Custom only: the number of calendar days (1–365). */
  customDays: number;
}

/** One player's production sample under the selected basis: the single place a rate is read, for incoming and outgoing players and every category alike. */
export function rateSampleFor(sel: RateSelection, src: RateSources, nhlId: number | undefined): Sample | undefined {
  if (nhlId === undefined) return undefined;
  if (sel.basis === 'season') return rateSample(src.current, nhlId, 's');
  if (sel.basis === 'last-season') return rateSample(src.last, nhlId, 's');
  const anchor = src.current?.gamesThrough;
  if (!anchor) return undefined;
  const w = customWindow(anchor, sel.customDays);
  return sampleFromGameLog(src.gameLog?.(nhlId), w.from, w.to);
}
