import { isValidISODate } from './dates.ts';
import { POSITIONS, type LeagueConfig, type LineupSlot, type Period, type Position } from './types.ts';

export const DEFAULT_SLOTS: LineupSlot[] = [
  { id: 'C', label: 'C', count: 2, accepts: ['C'] },
  { id: 'LW', label: 'LW', count: 2, accepts: ['LW'] },
  { id: 'RW', label: 'RW', count: 2, accepts: ['RW'] },
  { id: 'D', label: 'D', count: 4, accepts: ['D'] },
  { id: 'UTIL', label: 'UTIL', count: 1, accepts: ['C', 'LW', 'RW', 'D'] },
  { id: 'G', label: 'G', count: 2, accepts: ['G'] },
];

export const DEFAULT_LEAGUE: LeagueConfig = {
  rosterSize: 22,
  irSlots: 2,
  slots: DEFAULT_SLOTS,
};

/**
 * A genuinely new user's league (2026-11-26): the same slots, but roster size, IR slots and every
 * slot count left blank (NaN, shown as an empty field) for the user to fill in. "Restore Defaults"
 * in League Settings still fills DEFAULT_LEAGUE. Saved data is never replaced by this.
 */
export const NEW_USER_LEAGUE: LeagueConfig = {
  rosterSize: NaN,
  irSlots: NaN,
  slots: DEFAULT_SLOTS.map((s) => ({ ...s, count: NaN })),
};

export const DEFAULT_PERIODS: Period[] = [
  { id: 'r1', name: 'Round 1', start: '2027-02-22', end: '2027-03-07' },
  { id: 'r2', name: 'Round 2', start: '2027-03-08', end: '2027-03-21' },
  { id: 'r3', name: 'Round 3', start: '2027-03-22', end: '2027-04-04' },
];

/** Active lineup seats. A blank (NaN) count is zero (2026-12-10): users enter counts only for the positions their league uses. */
export function activeSlotCount(league: LeagueConfig): number {
  return league.slots.reduce((n, s) => n + (Number.isNaN(s.count) ? 0 : s.count), 0);
}

/** A slot for one position only (C, LW, RW, D or G); UTIL and other multi-position slots are flex and stand on their own. */
export const isPositionSlot = (s: Pick<LineupSlot, 'accepts'>): boolean => s.accepts.length === 1;

/** True when no position-specific slot has a seat (blank or 0): a flex-only league, or a setup that left the whole section blank. */
export const hasNoPositionSlots = (league: LeagueConfig): boolean => league.slots.every((s) => !isPositionSlot(s) || !(s.count > 0));

/**
 * Problems that make a league config unusable. Empty array = valid.
 * With `allowBlank`, blank numbers (NaN) are not errors: League Settings and saved data may hold an
 * incomplete league; only a complete one (`isLeagueComplete`) is used for lineups.
 */
export function validateLeague(league: LeagueConfig, opts: { allowBlank?: boolean } = {}): string[] {
  const errors: string[] = [];
  const blank = (n: number) => !!opts.allowBlank && Number.isNaN(n);
  const blankCount = (n: number) => Number.isNaN(n); // a blank slot count is zero, in a complete league too
  if (!blank(league.rosterSize) && (!Number.isInteger(league.rosterSize) || league.rosterSize < 1)) errors.push('Roster size must be at least 1.');
  if (!blank(league.irSlots) && (!Number.isInteger(league.irSlots) || league.irSlots < 0)) errors.push('IR slots cannot be negative.');
  const ids = new Set<string>();
  for (const s of league.slots) {
    if (!s.label.trim()) errors.push('Every lineup slot needs a name.');
    if (ids.has(s.id)) errors.push(`Duplicate slot id ${s.id}.`);
    ids.add(s.id);
    if (!blankCount(s.count) && (!Number.isInteger(s.count) || s.count < 0)) errors.push(`${s.label}: count must be 0 or more.`);
    if (s.count > 0 && s.accepts.length === 0) errors.push(`${s.label}: accepts no positions.`);
    if (s.accepts.some((p) => !POSITIONS.includes(p))) errors.push(`${s.label}: unknown position.`);
  }
  if (activeSlotCount(league) > league.rosterSize) {
    errors.push('Active lineup slots exceed roster size.');
  }
  // A usable league has at least one active seat (a flex slot is enough). While blanks are allowed (a draft being set up) this is not an error: `leagueGaps` reports it instead.
  if (!opts.allowBlank && activeSlotCount(league) === 0) errors.push('Add at least one active lineup slot.');
  return errors;
}

/** Every required league field is filled with a valid value: roster size, IR slots and at least one active lineup seat (blank slot counts are zero). */
export function isLeagueComplete(league: LeagueConfig): boolean {
  return validateLeague(league).length === 0;
}

export function validatePeriod(p: Period): string | null {
  if (!isValidISODate(p.start) || !isValidISODate(p.end)) return 'Enter valid dates.';
  if (p.end < p.start) return 'End date is before start date.';
  return null;
}

export function slotAccepts(slot: LineupSlot, positions: readonly Position[]): boolean {
  return positions.some((p) => slot.accepts.includes(p));
}
