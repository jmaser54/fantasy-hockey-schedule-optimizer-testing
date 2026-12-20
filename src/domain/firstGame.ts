import { addDays } from './dates.ts';
import type { Game, ISODate } from './types.ts';

/**
 * The first-game reminder in the header (2026-12-22). It uses ONLY the scheduled start instants the NHL feed published (`Game.start`, UTC), converted to the viewer's own time zone; a start time is
 * never inferred from a game's date.
 *
 * Rule (owner): before today's first game starts, show it ("today"); once it has started, show tomorrow's first game ("tomorrow"), even if more games follow later today; with no game today, show
 * tomorrow's; with neither, show nothing. "Today" and "tomorrow" are the viewer's LOCAL calendar days (a game's local day can differ from its Eastern date), so the days are decided from the start
 * instants, not from `Game.date`.
 *
 * Reliability: a game without a start time cannot be placed on a local day. Its Eastern date can fall on the viewer's local today or tomorrow, so when any such game is dated within a day of that
 * window the reminder is withheld (nothing is shown) rather than possibly naming the wrong game.
 */
export interface FirstGameReminder {
  day: 'today' | 'tomorrow';
  /** The first game's start (ms since the epoch). */
  startMs: number;
}

/** A calendar date (YYYY-MM-DD) in a time zone; the viewer's own when `timeZone` is undefined. */
export function localDate(ms: number, timeZone?: string): ISODate {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

export function firstGameReminder(games: readonly Pick<Game, 'date' | 'start'>[], now: number, timeZone?: string): FirstGameReminder | null {
  const today = localDate(now, timeZone);
  const tomorrow = addDays(today, 1);
  const lo = addDays(today, -1);
  const hi = addDays(today, 2);
  let firstToday: number | undefined;
  let firstTomorrow: number | undefined;
  for (const g of games) {
    if (g.start === undefined) {
      if (g.date >= lo && g.date <= hi) return null; // a game that could fall on either day has no start time: do not guess
      continue;
    }
    const ms = Date.parse(g.start);
    if (Number.isNaN(ms)) {
      if (g.date >= lo && g.date <= hi) return null;
      continue;
    }
    const day = localDate(ms, timeZone);
    if (day === today) firstToday = firstToday === undefined ? ms : Math.min(firstToday, ms);
    else if (day === tomorrow) firstTomorrow = firstTomorrow === undefined ? ms : Math.min(firstTomorrow, ms);
  }
  if (firstToday !== undefined && firstToday > now) return { day: 'today', startMs: firstToday };
  if (firstTomorrow !== undefined) return { day: 'tomorrow', startMs: firstTomorrow };
  return null;
}

/** "10:00 AM", in the viewer's time zone (or the one given). */
export function formatStartTime(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms));
}

/** The reminder's whole text: "First game today · 10:00 AM". */
export function reminderText(r: FirstGameReminder, timeZone?: string): string {
  return `First game ${r.day} · ${formatStartTime(r.startMs, timeZone)}`;
}

/** Milliseconds until the reminder next needs recomputing: when today's first game starts, else a minute (covers the local-midnight change and a slept tab). */
export function nextCheckDelay(r: FirstGameReminder | null, now: number, maxMs = 60_000): number {
  if (r && r.day === 'today') return Math.max(250, Math.min(maxMs, r.startMs - now + 250));
  return maxMs;
}
