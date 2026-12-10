/**
 * Production rates (2026-12-07): the per-game rate a projection multiplies by games remaining, from one of four production bases. Pure and shared (Trade Lab today, the planned
 * Matchup Planner later): the view only loads files and formats; nothing here knows about a screen, a side of a trade or a category.
 *
 *   Season       the current season's totals divided by its games played (the Player Rater file's `s` row).
 *   Last season  the previous completed season's totals divided by its games played (that season's Player Rater file, `s` row).
 *   Last X days  the player's totals over the most recent N CALENDAR days divided by the games he played in them, from his game log. The window ends on the snapshot's latest
 *                complete game night (`gamesThrough`, the same anchor as PR7 / PR15 / PR30), never the device's date, and includes that date: N = 1 is that night alone.
 *   Custom range the same, over exact inclusive From and To dates. Both windows come from `resolveStatWindow` (statWindow.ts), shared with the Stats Normalizer.
 *
 * A player with no game in the basis has no rate (`undefined`): unavailable, never zero and never another basis's rate. Nothing falls back by itself, and sample size never
 * changes the basis. The projection (`projectedImpact`, tradeImpact.ts) multiplies a rate by the player's own remaining scheduled games, so historical games that built a
 * rate are never counted as future games.
 */
import type { GameLogFile, PlayerRaterFile } from '../data/format.ts';
import { GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { goalieFromRow } from './playerRater.ts';
import { WINDOW_DAYS_DEFAULT, WINDOW_DAYS_MAX, WINDOW_DAYS_MIN, lastDaysWindow, parseWindowDays, resolveStatWindow } from './statWindow.ts';
import { rateSample, type Comps, type Sample } from './tradeImpact.ts';
import type { ISODate } from './types.ts';
import { windowedGoalieLine } from './windowStats.ts';

/** Season, Last season, and the two date windows (2026-12-10): Last X days (the former Custom) and Custom range. */
export type RateBasis = 'season' | 'last-season' | 'days' | 'range';
export const RATE_BASES: { id: RateBasis; label: string }[] = [
  { id: 'season', label: 'Season' },
  { id: 'last-season', label: 'Last season' },
  { id: 'days', label: 'Last X days' },
  { id: 'range', label: 'Custom range' },
];
// The window rules live in statWindow.ts (shared with the Stats Normalizer); these are the names the production controls have always used.
export const CUSTOM_DAYS_DEFAULT = WINDOW_DAYS_DEFAULT;
export const CUSTOM_DAYS_MIN = WINDOW_DAYS_MIN;
export const CUSTOM_DAYS_MAX = WINDOW_DAYS_MAX;
export const parseCustomDays = parseWindowDays;

/** Whether the current season has any completed game in the data (the snapshot's `gamesThrough`); before that only Last Season can be used. */
export const seasonAvailable = (file: Pick<PlayerRaterFile, 'gamesThrough'> | undefined): boolean => !!file?.gamesThrough;

/** The bases offered: all three during the season; only Last Season before current-season data exists. */
export const availableBases = (seasonData: boolean): RateBasis[] => (seasonData ? ['season', 'last-season', 'days', 'range'] : ['last-season']);
/** The default basis: Season during the season, Last Season before it. */
export const defaultBasis = (seasonData: boolean): RateBasis => (seasonData ? 'season' : 'last-season');
/** The basis in use: the user's choice when it is offered, otherwise the default. The choice itself is kept (never rewritten by availability). */
export const effectiveBasis = (chosen: RateBasis | null, seasonData: boolean): RateBasis => (chosen && availableBases(seasonData).includes(chosen) ? chosen : defaultBasis(seasonData));

/** The calendar days of a Custom window: the last `days` days ending on, and including, the anchor (the latest complete game night). */
export const customWindow = lastDaysWindow;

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
  /** Last X days only: the number of calendar days (1–365). */
  customDays: number;
  /** Custom range only: the inclusive From and To dates as typed (validated by `resolveStatWindow`). */
  from?: string;
  to?: string;
}

/**
 * The selection a basis reads: Custom range starts as the default 30-day window ending on the anchor until the user types dates (a typed value, even an empty one, is kept as typed).
 */
export function rateSelectionOf(choice: { customDays: number; from?: string; to?: string }, basis: RateBasis, anchor: ISODate | null | undefined): RateSelection {
  const dflt = anchor ? lastDaysWindow(anchor, WINDOW_DAYS_DEFAULT) : undefined;
  return { basis, customDays: choice.customDays, from: choice.from ?? dflt?.from ?? '', to: choice.to ?? dflt?.to ?? '' };
}

/** One player's production sample under the selected basis: the single place a rate is read, for incoming and outgoing players and every category alike. */
export function rateSampleFor(sel: RateSelection, src: RateSources, nhlId: number | undefined): Sample | undefined {
  if (nhlId === undefined) return undefined;
  if (sel.basis === 'season') return rateSample(src.current, nhlId, 's');
  if (sel.basis === 'last-season') return rateSample(src.last, nhlId, 's');
  // Last X days and Custom range: the window from the one shared resolver; an unusable window has no rate (never a guess).
  const w = resolveStatWindow(sel.basis === 'days' ? { kind: 'days', days: sel.customDays } : { kind: 'range', from: sel.from ?? '', to: sel.to ?? '' }, src.current?.gamesThrough);
  if (!w.ok) return undefined;
  return sampleFromGameLog(src.gameLog?.(nhlId), w.from, w.to);
}

/** A goalie's totals under the selected basis (the canonical goalie row / window line): games played and the components, each null when the data lacks it. */
export interface GoalieSample {
  gp: number;
  gs: number | null;
  w: number | null;
  l: number | null;
  otl: number | null;
  sv: number | null;
  sa: number | null;
  ga: number | null;
  /** Seconds on ice. */
  toi: number | null;
  so: number | null;
}

/**
 * One goalie's totals under the selected basis (2026-12-10): Season and Last season read the Player Rater file's goalie `s` row, Last X days and Custom range sum his played games in the
 * shared window (`windowedGoalieLine`, the Stats Normalizer's own function). Undefined with no game in the basis: unavailable, never zero and never another basis.
 */
export function goalieSampleFor(sel: RateSelection, src: RateSources, nhlId: number | undefined): GoalieSample | undefined {
  if (nhlId === undefined) return undefined;
  const fromFile = (file: PlayerRaterFile | undefined): GoalieSample | undefined => {
    const row = file?.goalies[`nhl-${nhlId}`]?.s;
    if (!row || !(row[0] >= 1)) return undefined;
    const t = goalieFromRow(row);
    return { gp: t.gp, gs: t.gs ?? null, w: t.w ?? null, l: t.l ?? null, otl: t.otl ?? null, sv: t.sv ?? null, sa: t.sa ?? null, ga: t.ga ?? null, toi: t.toi ?? null, so: t.so ?? null };
  };
  if (sel.basis === 'season') return fromFile(src.current);
  if (sel.basis === 'last-season') return fromFile(src.last);
  const w = resolveStatWindow(sel.basis === 'days' ? { kind: 'days', days: sel.customDays } : { kind: 'range', from: sel.from ?? '', to: sel.to ?? '' }, src.current?.gamesThrough);
  if (!w.ok) return undefined;
  const line = windowedGoalieLine(src.gameLog?.(nhlId), w.from, w.to);
  return line && { gp: line.gp, gs: line.gs, w: line.w, l: line.l, otl: line.otl, sv: line.sv, sa: line.sa, ga: line.ga, toi: line.toi, so: line.so };
}
