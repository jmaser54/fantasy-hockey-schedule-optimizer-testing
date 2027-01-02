/**
 * Roster timeline (Matchup Planner 2.0, Batch 1; docs/PROJECT_SOURCE_OF_TRUTH.md "Roster timeline"). Pure: no UI, no storage, no clock.
 *
 * `state.roster` is the roster BOOK: the entries (stars, position overrides, the legacy IR flag) of every player the user has had, has or has scheduled. Who is on the roster on a
 * given date is not read from it directly but resolved here from the dated events (`state.rosterEvents`):
 *  - a player's status on date D is their latest event dated on or before D (a `null` date is the legacy baseline, earlier than every date); on the same date the later array position wins;
 *  - `active` = on the active roster, `ir` = on IR, `out` = not rostered;
 *  - a player with events and none that applies on D is `out` on D (before they were added);
 *  - a player with NO events keeps the legacy behavior: active on every date, on IR on every date if the entry's `onIr` is set.
 * With no events at all the book is the roster, unchanged. Because the roster on a date is a function of (book, events, date), a transaction dated tomorrow simply starts to apply when
 * tomorrow arrives: nothing is promoted, scheduled or written.
 */
import type { LineupPlayer } from './optimizer.ts';
import { toLineupPlayers } from './roster.ts';
import type { ISODate, Player, RosterEntry } from './types.ts';

export type RosterStatus = 'active' | 'ir' | 'out';
export const ROSTER_STATUSES: readonly RosterStatus[] = ['active', 'ir', 'out'];

export interface RosterEvent {
  playerId: string;
  /** The first date (inclusive) the status applies; null = the legacy baseline, before every date. */
  date: ISODate | null;
  status: RosterStatus;
  /** Stable id (Batch 2): events the transaction planner creates carry one, with the id of their transaction. Events from before Batch 2 have neither and cannot be edited by the planner. */
  id?: string;
  txId?: string;
  /** Made on a Matchup Planner Lineups tab (2027-01-02): see `lineupMovesOn`. */
  fromLineup?: true;
}

/** Whether the save has a timeline at all. Without events the roster book is the roster and nothing here changes it. */
export const hasEvents = (events: readonly RosterEvent[]): boolean => events.length > 0;

/** One player's events, in array order. */
export const eventsOf = (events: readonly RosterEvent[], playerId: string): RosterEvent[] => events.filter((e) => e.playerId === playerId);

/**
 * A player's status on a date. `entry` is the player's roster-book entry (its `onIr` is the status of a player with no events; undefined = not in the book, treated as not rostered).
 */
export function statusOn(events: readonly RosterEvent[], entry: Pick<RosterEntry, 'onIr'> | undefined, playerId: string, date: ISODate): RosterStatus {
  let best: RosterEvent | undefined;
  let any = false;
  for (const e of events) {
    if (e.playerId !== playerId) continue;
    any = true;
    if (e.date !== null && e.date > date) continue;
    // Later wins: on the same date by array position, and a dated event over the baseline.
    if (!best || (e.date ?? '') >= (best.date ?? '')) best = e;
  }
  if (best) return best.status;
  if (any) return 'out'; // events exist but none applies yet: the player has not been added
  return entry ? (entry.onIr ? 'ir' : 'active') : 'out';
}

/**
 * The roster on a date: the book's entries whose status that day is not `out`, in book order, with `onIr` set from the status. An entry that needs no change is returned as the same
 * object, and with no events the book itself is returned, so callers that memoize on identity see no difference.
 */
export function entriesOn(book: readonly RosterEntry[], events: readonly RosterEvent[], date: ISODate): readonly RosterEntry[] {
  if (!hasEvents(events)) return book;
  const timed = new Set(events.map((e) => e.playerId));
  const out: RosterEntry[] = [];
  for (const entry of book) {
    if (!timed.has(entry.playerId)) {
      out.push(entry);
      continue;
    }
    const s = statusOn(events, entry, entry.playerId, date);
    if (s === 'out') continue;
    const onIr = s === 'ir';
    out.push(entry.onIr === onIr ? entry : { ...entry, onIr });
  }
  return out;
}

/**
 * What the Lineups tab's Add and Drop mean for the lineup of `date`, read from the events in force. `held`: players dropped there on exactly this date, whose seat stays empty that day.
 * `added`: players on the roster through a Lineups Add, who take an open seat where the saved lineup has one and never push anyone out of theirs.
 */
export function lineupMovesOn(events: readonly RosterEvent[], date: ISODate): { held: string[]; added: Set<string> } {
  const inForce = new Map<string, RosterEvent>();
  for (const e of events) {
    if (e.date !== null && e.date > date) continue;
    const best = inForce.get(e.playerId);
    if (!best || (e.date ?? '') >= (best.date ?? '')) inForce.set(e.playerId, e);
  }
  const held: string[] = [];
  const added = new Set<string>();
  for (const e of inForce.values()) {
    if (!e.fromLineup) continue;
    if (e.status === 'out' && e.date === date) held.push(e.playerId);
    if (e.status === 'active') added.add(e.playerId);
  }
  return { held, added };
}

/** Whether a player is on the roster (active or IR) on a date. */
export const isRosteredOn = (book: readonly RosterEntry[], events: readonly RosterEvent[], playerId: string, date: ISODate): boolean =>
  statusOn(events, book.find((e) => e.playerId === playerId), playerId, date) !== 'out';

// ---------------------------------------------------------------------------
// Edits (pure; used by the reducer)

/**
 * The events after one more. A player with no events gets a baseline first when `baseline` is given (the status they had on every date until now), so appending the first event to a legacy
 * roster member never changes their past. A new event that repeats the status already in force on its date adds nothing.
 */
export function appendEvent(events: readonly RosterEvent[], event: RosterEvent, baseline?: Exclude<RosterStatus, 'out'>): RosterEvent[] {
  const own = events.some((e) => e.playerId === event.playerId);
  const next = !own && baseline ? [...events, { playerId: event.playerId, date: null, status: baseline }] : [...events];
  const timed = next.some((e) => e.playerId === event.playerId);
  if (timed && event.date !== null && statusOn(next, undefined, event.playerId, event.date) === event.status) return next;
  return [...next, event];
}

/** Rewrite one player id in the events (an id that now resolves under a different one). Events of both ids are kept, the replaced player's first, so the target's win on a tie. */
export function renameEventPlayer(events: readonly RosterEvent[], from: string, to: string): RosterEvent[] {
  if (from === to || !events.some((e) => e.playerId === from)) return [...events];
  const moved = events.filter((e) => e.playerId === from).map((e) => ({ ...e, playerId: to }));
  const rest = events.filter((e) => e.playerId !== from);
  const firstTo = rest.findIndex((e) => e.playerId === to);
  if (firstTo === -1) return events.map((e) => (e.playerId === from ? { ...e, playerId: to } : e));
  return [...rest.slice(0, firstTo), ...moved, ...rest.slice(firstTo)];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is ISODate => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Tolerant load: anything that is not a well-formed event is skipped, the rest keep their order (and so their same-date precedence). A missing or malformed list is no events. */
export function loadEvents(v: unknown): RosterEvent[] {
  if (!Array.isArray(v)) return [];
  const out: RosterEvent[] = [];
  for (const e of v) {
    if (!isObj(e) || typeof e.playerId !== 'string' || e.playerId === '') continue;
    const date = e.date === undefined ? null : e.date;
    if (date !== null && !isDate(date)) continue;
    if (!ROSTER_STATUSES.includes(e.status as RosterStatus)) continue;
    out.push({ playerId: e.playerId, date, status: e.status as RosterStatus, ...(typeof e.id === 'string' && e.id ? { id: e.id } : {}), ...(typeof e.txId === 'string' && e.txId ? { txId: e.txId } : {}), ...(e.fromLineup === true ? { fromLineup: true as const } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The rosters the app calculates with

export interface TimelineRosters {
  /** The players rostered today (`effective` is the entries rostered today, from `entriesOn`). */
  lineupPlayers: LineupPlayer[];
  /** The roster of each date (members and IR by date). Only with events; absent, `lineupPlayers` is the roster of every date. */
  rosterOn?: (date: ISODate) => LineupPlayer[];
  /** Every player in the book, with today's IR flag for those rostered today, for window totals. Only with events. */
  bookPlayers?: LineupPlayer[];
}

/** What the app's date calculations read: today's roster, and (with events) the roster of any date and the book's players. */
export function timelineRosters(book: readonly RosterEntry[], events: readonly RosterEvent[], effective: readonly RosterEntry[], players: ReadonlyMap<string, Player>): TimelineRosters {
  const lineupPlayers = toLineupPlayers(effective, players);
  if (!hasEvents(events)) return { lineupPlayers };
  const cache = new Map<ISODate, LineupPlayer[]>();
  const rosterOn = (date: ISODate) => cache.get(date) ?? cache.set(date, toLineupPlayers(entriesOn(book, events, date), players)).get(date)!;
  const irToday = new Map(effective.map((e) => [e.playerId, e.onIr]));
  const bookPlayers = toLineupPlayers(book.map((e) => (irToday.has(e.playerId) && irToday.get(e.playerId) !== e.onIr ? { ...e, onIr: irToday.get(e.playerId)! } : e)), players);
  return { lineupPlayers, rosterOn, bookPlayers };
}
