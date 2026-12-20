/**
 * Statistical windows (2026-12-10): the one place that turns "Last X days" or "Custom range" into dates, for the Stats Normalizer, Trade Lab and the Matchup Planner. Pure.
 *
 *   Last X days   whole calendar days (1 to 365) ending on, and including, the anchor: the latest complete game night (the snapshot's `gamesThrough`, the same anchor as PR7 / PR15 /
 *                 PR30), never the device's date. X = 1 is that night alone.
 *   Custom range  exact From and To dates, both included. To cannot be after the anchor (a night that has not completed has no games to count) and From cannot be after To.
 *
 * Nothing here knows about a screen or a statistic: `sampleFromGameLog` (productionRate.ts) and the Stats Normalizer's line builder read the dates this returns. The schedule period
 * selector (This Week, Next Week, Playoffs, Custom) is a planning period, not a statistical window, and does not use this.
 */
import { addDays, formatShort, isValidISODate } from './dates.ts';
import type { ISODate } from './types.ts';

export const WINDOW_DAYS_DEFAULT = 30;
export const WINDOW_DAYS_MIN = 1;
export const WINDOW_DAYS_MAX = 365;

/** A whole number of days from 1 to 365, from what was typed; null for anything else (empty, decimals, text, out of range). */
export function parseWindowDays(text: string | number): number | null {
  const s = String(text).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= WINDOW_DAYS_MIN && n <= WINDOW_DAYS_MAX ? n : null;
}

/** The calendar days of a Last X days window: the last `days` days ending on, and including, the anchor (the latest complete game night). */
export const lastDaysWindow = (anchor: ISODate, days: number): { from: ISODate; to: ISODate } => ({ from: addDays(anchor, -(days - 1)), to: anchor });

export type StatWindowSpec = { kind: 'days'; days: number } | { kind: 'range'; from: string; to: string };
/** Why a window cannot be used: no completed game night yet, a bad day count, a missing or invalid date, From after To, To after the latest complete night, or From before the season's first night. */
export type WindowIssue = 'no-data' | 'bad-days' | 'bad-date' | 'order' | 'future' | 'before-season';
export type ResolvedWindow = { ok: true; from: ISODate; to: ISODate } | { ok: false; issue: WindowIssue };

/** The dates of a window, or why there are none. `earliest` (the season's first night) is optional; without it only the other rules apply. */
export function resolveStatWindow(spec: StatWindowSpec, anchor: ISODate | null | undefined, opts: { earliest?: ISODate } = {}): ResolvedWindow {
  if (!anchor) return { ok: false, issue: 'no-data' };
  if (spec.kind === 'days') {
    const days = parseWindowDays(spec.days);
    return days === null ? { ok: false, issue: 'bad-days' } : { ok: true, ...lastDaysWindow(anchor, days) };
  }
  if (!isValidISODate(spec.from) || !isValidISODate(spec.to)) return { ok: false, issue: 'bad-date' };
  if (spec.from > spec.to) return { ok: false, issue: 'order' };
  if (spec.to > anchor) return { ok: false, issue: 'future' };
  if (opts.earliest && spec.to < opts.earliest) return { ok: false, issue: 'before-season' };
  return { ok: true, from: spec.from, to: spec.to };
}

/** A short plain-language reason for the window's issue, for the field's own note. */
export function windowIssueText(issue: WindowIssue, anchor: ISODate | null | undefined): string {
  switch (issue) {
    case 'no-data': return 'No completed games yet this season.';
    case 'bad-days': return `Enter a whole number of days, ${WINDOW_DAYS_MIN} to ${WINDOW_DAYS_MAX}.`;
    case 'bad-date': return 'Enter both dates.';
    case 'order': return 'From is after To.';
    case 'future': return anchor ? `Stats run through ${formatShort(anchor)}; choose an end date on or before it.` : 'That date has no completed games.';
    case 'before-season': return 'That range ends before the season’s first game.';
  }
}
