/**
 * Matchup Planner state (2026-12-09; docs/PROJECT_SOURCE_OF_TRUTH.md "Matchup Planner"). One slice of the saved app state, separate from the user's roster and lineup:
 *
 *  - `intervals`: when each player belonged to a team, as any number of inclusive date intervals per player (acquired, dropped, reacquired). `from` / `to` null = no boundary
 *    recorded (open). A current roster member with no interval counts for the whole period (the page says so); a former player counts only through the intervals recorded.
 *  - `overrides`: matchup-only lineups by date (always exact lineups), for either team and for any date, past included. They never touch Games Optimizer's `manual`.
 *  - `me.vacated`: vacancy provenance. When Games Optimizer's reducer erases a removed player from an exact lineup (the seat becomes null), the exact (date, seat, player) is recorded
 *    here in the same transition, so a seat vacated by a departure can be told from one the user left empty on purpose. Seat-level rule: a record lives only while its seat is
 *    null in the exact lineup both before and after an action.
 *  - `opponent`: the opponent's roster entries (same RosterEntry shape as the user's roster) plus the same intervals and overrides.
 *
 * Pure: no storage, no React. The reducer wiring is in appState.ts; the derivation (restore, else empty) is in src/domain/matchup*.ts.
 */
import { addDays, easternToday, isValidISODate } from '../domain/dates.ts';
import { isEmptyOverride, type DayOverride } from '../domain/optimizer.ts';
import type { ISODate, RosterEntry } from '../domain/types.ts';
import { entriesOn, loadEvents, renameEventPlayer, type RosterEvent } from '../domain/rosterTimeline.ts';
import { emptyTxLog, loadTxLog, renameLogPlayer, type TxLog } from '../domain/txLog.ts';
import { loadProjectionEdits, renameProjectionPlayer, type ProjectionEdits } from './projectionEdits.ts';
import { loadSavedRate, type SavedRate } from './matchupScenarios.ts';
import { loadPlayerRates, ratePlayerIds, renameRatePlayer, type PlayerRates } from './playerRates.ts';
import { loadMatchupSim, loadSavedPeriod, type MatchupSim, type SavedPeriod, type SimTeam } from './simSnapshot.ts';

export type TeamKey = 'me' | 'opponent';

/** One stretch of membership, inclusive. null = no boundary recorded on that side. `estimated`: the user was not sure of a date and entered a best guess. */
export interface MembershipInterval {
  playerId: string;
  from: ISODate | null;
  to: ISODate | null;
  estimated?: true;
}

/** A seat Games Optimizer emptied by removing the player who held it (an exact lineup), recorded at that moment. */
export interface VacatedSeat {
  date: ISODate;
  seat: string;
  playerId: string;
}

export interface MatchupTeamState {
  intervals: MembershipInterval[];
  overrides: Record<ISODate, DayOverride>;
  /** An import left this working roster over the league's roster size or IR slots (2026-12-22): the user must resolve it with Drop / Move to IR before leaving it. Saved, so a reload keeps the lock. */
  resolveImport?: true;
}
export interface MatchupMe extends MatchupTeamState {
  vacated: VacatedSeat[];
  /**
   * The user's HYPOTHETICAL working roster for this matchup (2026-12-21): a copy of the saved My Team roster (with its dated events and transaction log) made when the planner is first opened, then edited
   * independently of it. Absent until copied (the planner copies it on opening, and an older save has none): the planner then reads the saved roster. Never written back to My Team; "New Matchup" clears it.
   */
  roster?: RosterEntry[];
  events?: RosterEvent[];
  txLog?: TxLog;
  /** `rosterStamp` of the saved My Team roster when this copy was made, so the page can tell My Team changed since. */
  stamp?: string;
  /** This copy was made while My Team had no players and nothing here has been edited since (2026-12-28): the only copy that is refilled without asking (`awaitsMyTeam`). Any edit removes it; a saved scenario never has it. */
  untouchedEmpty?: true;
}
export interface MatchupOpponent extends MatchupTeamState {
  name?: string;
  roster: RosterEntry[];
  /** The opponent's own dated roster changes (Matchup Planner 2.0, Batch 2) and transaction log: absent until the opponent has used a transaction. Never shared with the user's, and reset by a new matchup. */
  events?: RosterEvent[];
  txLog?: TxLog;
  /** The saved Opponent Team this scenario was started from (2026-12-18), if any. The pool is a copy: nothing here ever writes the saved team. Cleared by a new matchup. */
  source?: OpponentSource;
}
/**
 * Where a scenario's opponent came from: a saved Opponent Team (`AppState.opponents`). `teamId` finds the team again (a rename keeps it), `name` is its name when copied (shown if the team is
 * later deleted) and `stamp` is `rosterStamp` of the roster as copied, so the page can tell the saved team or the scenario's pool has changed since.
 */
export interface OpponentSource {
  teamId: string;
  name: string;
  stamp: string;
}
export interface MatchupState {
  me: MatchupMe;
  opponent: MatchupOpponent;
  /** The period this matchup is planned for (2026-12-10): saved so returning to the Matchup Planner shows it again. Null until the planner has been opened. */
  period?: SavedPeriod;
  /** The last simulated matchup: a snapshot of both teams' lineups, shown on Results until the user simulates again or starts a new matchup. */
  sim?: MatchupSim;
  /** The saved Matchup scenario (`AppState.matchupScenarios`) this working matchup was opened from or last saved as (2026-12-23). Absent: not saved. Cleared by New Matchup. */
  scenarioId?: string;
  /** The production-rate choice while a saved scenario is open (2026-12-26), so a refresh keeps it. The scenario's own copy is `MatchupScenario.rate`; an unsaved matchup has none here. */
  rate?: SavedRate;
  /** Manual projected-stat edits (PP-001), belonging to this scenario instance only. Absent: none. */
  projections?: ProjectionEdits;
  /** Players' own production timeframes (PP-002), belonging to this scenario instance only. A player without one inherits the matchup's. */
  playerRates?: PlayerRates;
  /** An unsaved matchup's own identity, set when its projections are first opened (projectionEdits.ts `matchupOwner`). Never part of a saved scenario; replaced by `scenarioId` on saving. */
  draftId?: string;
}

export const emptyMatchup = (): MatchupState => ({
  me: { intervals: [], overrides: {}, vacated: [] },
  opponent: { intervals: [], overrides: {}, roster: [] },
});

// ---------------------------------------------------------------------------
// Membership intervals

const lo = (d: ISODate | null) => d ?? '';
const validInterval = (i: MembershipInterval) => (i.from === null || isValidISODate(i.from)) && (i.to === null || isValidISODate(i.to)) && !(i.from !== null && i.to !== null && i.to < i.from);

/**
 * One player's intervals, normalized: invalid ones dropped, sorted, and overlapping or adjacent ones merged (Mon-Tue and Wed-Thu are one stretch; Mon-Tue and Fri-Sun stay two).
 * An open start sorts first; an open end absorbs everything after it. A merged interval is estimated if any part of it was.
 */
export function normalizePlayerIntervals(list: readonly MembershipInterval[]): MembershipInterval[] {
  const sorted = list.filter(validInterval).map((i) => ({ ...i })).sort((a, b) => (lo(a.from) < lo(b.from) ? -1 : lo(a.from) > lo(b.from) ? 1 : 0));
  const out: MembershipInterval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && (last.to === null || i.from === null || addDays(last.to, 1) >= i.from)) {
      if (last.to !== null && (i.to === null || i.to > last.to)) last.to = i.to;
      if (i.estimated) last.estimated = true;
    } else out.push(i);
  }
  return out.map((i) => {
    const { estimated, ...rest } = i;
    return estimated ? { ...rest, estimated: true as const } : rest;
  });
}

/** All players' intervals, each player's normalized, in a stable order (first appearance of the player, then by start). */
export function normalizeIntervals(list: readonly MembershipInterval[]): MembershipInterval[] {
  const order: string[] = [];
  const by = new Map<string, MembershipInterval[]>();
  for (const i of list) {
    if (typeof i.playerId !== 'string' || !i.playerId) continue;
    if (!by.has(i.playerId)) {
      by.set(i.playerId, []);
      order.push(i.playerId);
    }
    by.get(i.playerId)!.push(i);
  }
  return order.flatMap((id) => normalizePlayerIntervals(by.get(id)!));
}

/** Replace one player's intervals (an empty list removes the player's entries). */
export function setPlayerIntervals(list: readonly MembershipInterval[], playerId: string, next: readonly Omit<MembershipInterval, 'playerId'>[]): MembershipInterval[] {
  const kept = list.filter((i) => i.playerId !== playerId);
  return normalizeIntervals([...kept, ...next.map((i) => ({ ...i, playerId }))]);
}

/** Whether a player's intervals contain a date (inclusive). */
export const intervalsContain = (intervals: readonly MembershipInterval[], date: ISODate): boolean =>
  intervals.some((i) => (i.from === null || date >= i.from) && (i.to === null || date <= i.to));

// ---------------------------------------------------------------------------
// Id migration (a player id that now resolves under a different id)

const mapIds = (ids: string[], from: string, to: string) => [...new Set(ids.map((x) => (x === from ? to : x)))];

function migrateOverride(o: DayOverride, from: string, to: string): DayOverride {
  const next: DayOverride = { start: mapIds(o.start, from, to), sit: mapIds(o.sit, from, to) };
  if (o.lineup) {
    const seen = new Set<string>();
    next.lineup = Object.fromEntries(
      Object.entries(o.lineup).map(([seat, id]) => {
        const v = id === from ? to : id;
        if (v && seen.has(v)) return [seat, null]; // the same player twice (both ids were seated): the second seat empties
        if (v) seen.add(v);
        return [seat, v];
      }),
    );
  }
  if (o.notes) next.notes = o.notes;
  return next;
}
const migrateOverrides = (m: Record<ISODate, DayOverride>, from: string, to: string) => Object.fromEntries(Object.entries(m).map(([d, o]) => [d, migrateOverride(o, from, to)]));

/** A roster's entries with one player id rewritten (a repeat of the new id is dropped). */
function dedupeEntries(list: readonly RosterEntry[], from: string, to: string): RosterEntry[] {
  const roster: RosterEntry[] = [];
  for (const e of list) {
    const id = e.playerId === from ? to : e.playerId;
    if (!roster.some((r) => r.playerId === id)) roster.push(id === e.playerId ? e : { ...e, playerId: id });
  }
  return roster;
}

/** Rewrite one player id everywhere in the matchup (intervals, overrides, vacated records, the opponent's roster). Returns the same object when the id is not used. */
export function migrateMatchupId(m: MatchupState, from: string, to: string): MatchupState {
  if (from === to) return m;
  const uses =
    m.me.intervals.some((i) => i.playerId === from) || m.opponent.intervals.some((i) => i.playerId === from) || m.me.vacated.some((v) => v.playerId === from) ||
    m.opponent.roster.some((e) => e.playerId === from) || (m.me.roster ?? []).some((e) => e.playerId === from) || (m.me.events ?? []).some((e) => e.playerId === from) || (!!m.me.txLog && JSON.stringify(m.me.txLog).includes(JSON.stringify(from))) || (m.opponent.events ?? []).some((e) => e.playerId === from) || (!!m.opponent.txLog && JSON.stringify(m.opponent.txLog).includes(JSON.stringify(from))) || Object.values({ ...m.me.overrides, ...m.opponent.overrides }).some((o) => JSON.stringify(o).includes(JSON.stringify(from))) ||
    (!!m.sim && JSON.stringify([m.sim.me, m.sim.opponent]).includes(JSON.stringify(from))) || (!!m.projections && Object.hasOwn(m.projections, from)) || ratePlayerIds(m.playerRates).includes(from);
  if (!uses) return m;
  const mapIntervals = (l: MembershipInterval[]) => normalizeIntervals(l.map((i) => (i.playerId === from ? { ...i, playerId: to } : i)));
  const roster = dedupeEntries(m.opponent.roster, from, to);
  const simTeam = (t: SimTeam): SimTeam => {
    const seen = new Set<string>();
    const entries = t.entries.flatMap((e) => {
      const id = e.playerId === from ? to : e.playerId;
      if (seen.has(id)) return [];
      seen.add(id);
      return [id === e.playerId ? e : { ...e, playerId: id }];
    });
    return { entries, days: Object.fromEntries(Object.entries(t.days).map(([d, l]) => [d, Object.fromEntries(Object.entries(l).map(([seat, id]) => [seat, id === from ? to : id]))])) };
  };
  return {
    ...m,
    ...(m.projections ? { projections: renameProjectionPlayer(m.projections, from, to) } : {}),
    ...(m.playerRates ? { playerRates: renameRatePlayer(m.playerRates, from, to) } : {}),
    ...(m.sim ? { sim: { ...m.sim, me: simTeam(m.sim.me), opponent: simTeam(m.sim.opponent) } } : {}),
    me: {
      ...m.me,
      intervals: mapIntervals(m.me.intervals),
      overrides: migrateOverrides(m.me.overrides, from, to),
      vacated: dedupeVacated(m.me.vacated.map((v) => (v.playerId === from ? { ...v, playerId: to } : v))),
      ...(m.me.roster ? { roster: dedupeEntries(m.me.roster, from, to) } : {}),
      ...(m.me.events ? { events: renameEventPlayer(m.me.events, from, to) } : {}),
      ...(m.me.txLog ? { txLog: renameLogPlayer(m.me.txLog, from, to) } : {}),
    },
    opponent: {
      ...m.opponent,
      roster,
      intervals: mapIntervals(m.opponent.intervals),
      overrides: migrateOverrides(m.opponent.overrides, from, to),
      ...(m.opponent.events ? { events: renameEventPlayer(m.opponent.events, from, to) } : {}),
      ...(m.opponent.txLog ? { txLog: renameLogPlayer(m.opponent.txLog, from, to) } : {}),
    },
  };
}

/** Every player id the matchup refers to (for the app's id-migration pass). */
export function matchupPlayerIds(m: MatchupState): string[] {
  const ids = new Set<string>();
  for (const i of [...m.me.intervals, ...m.opponent.intervals]) ids.add(i.playerId);
  for (const v of m.me.vacated) ids.add(v.playerId);
  for (const e of m.opponent.roster) ids.add(e.playerId);
  for (const e of m.opponent.events ?? []) ids.add(e.playerId);
  for (const e of m.me.roster ?? []) ids.add(e.playerId);
  for (const e of m.me.events ?? []) ids.add(e.playerId);
  for (const id of [...Object.keys(m.projections ?? {}), ...ratePlayerIds(m.playerRates)]) ids.add(id);
  for (const t of m.sim ? [m.sim.me, m.sim.opponent] : []) {
    for (const e of t.entries) ids.add(e.playerId);
    for (const l of Object.values(t.days)) for (const id of Object.values(l)) if (id) ids.add(id);
  }
  for (const o of [...Object.values(m.me.overrides), ...Object.values(m.opponent.overrides)]) {
    for (const id of [...o.start, ...o.sit, ...Object.values(o.lineup ?? {})]) if (id) ids.add(id);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// Vacancy provenance

type Lineups = Record<ISODate, DayOverride>;
const seatNull = (manual: Lineups, date: ISODate, seat: string) => manual[date]?.lineup?.[seat] === null;
const vkey = (v: VacatedSeat) => `${v.date}|${v.seat}|${v.playerId}`;

export function dedupeVacated(list: readonly VacatedSeat[]): VacatedSeat[] {
  const seen = new Set<string>();
  return list.filter((v) => !seen.has(vkey(v)) && (seen.add(vkey(v)), true));
}

/** A record is kept only while its seat is null in the exact lineup (loading, other tabs): a stale or out-of-sync record is dropped. */
export const pruneVacated = (vacated: readonly VacatedSeat[], manual: Lineups): VacatedSeat[] => vacated.filter((v) => seatNull(manual, v.date, v.seat));

/** The minimal view of the app state the observer needs (kept structural so this file does not import appState.ts). */
export interface ObservedState {
  roster: readonly RosterEntry[];
  manual: Lineups;
  matchup: MatchupState;
}

/** Actions that remove a player from the roster and so erase their seat (Games Optimizer's own behavior, unchanged). */
const REMOVAL_ACTIONS = new Set(['removePlayer', 'scenarioApply']);

const sameVacated = (a: readonly VacatedSeat[], b: readonly VacatedSeat[]) => a.length === b.length && a.every((v, i) => vkey(v) === vkey(b[i]!));

/**
 * The vacancy records after one transition, by the seat-level rule:
 *  - an existing record is kept only if its seat is null in the exact lineup both before and after (a seat that was filled, a day that was reset, replaced, cleared or reverted to automatic, or
 *    a seat that no longer exists drops it; an edit to a different seat leaves it alone);
 *  - a removal (removePlayer, scenarioApply) adds a record for every seat that held a player who left the roster and is now null.
 * An intentional bench move (the player stays on the roster) records nothing. replacePlayer (the same player under a new id), clearRoster (every day becomes automatic) and everything
 * else add nothing.
 */
export function nextVacated(prev: ObservedState, next: ObservedState, actionType: string): VacatedSeat[] {
  const carried = next.matchup.me.vacated; // the records as the action left them (an id migration rewrites them), not the previous ones
  const kept = carried.filter((v) => seatNull(prev.manual, v.date, v.seat) && seatNull(next.manual, v.date, v.seat));
  const added: VacatedSeat[] = [];
  if (REMOVAL_ACTIONS.has(actionType)) {
    const before = new Set(prev.roster.map((e) => e.playerId));
    const after = new Set(next.roster.map((e) => e.playerId));
    for (const [date, o] of Object.entries(prev.manual)) {
      const now = next.manual[date]?.lineup;
      if (!o.lineup || !now) continue;
      for (const [seat, id] of Object.entries(o.lineup)) if (id && now[seat] === null && before.has(id) && !after.has(id)) added.push({ date, seat, playerId: id });
    }
  }
  const all = dedupeVacated([...kept, ...added]);
  return sameVacated(all, carried) ? carried : all;
}

/** Apply the observer's result to the next state's matchup slice; the same object when nothing changed. */
export function withVacated(next: MatchupState, vacated: VacatedSeat[]): MatchupState {
  return vacated === next.me.vacated ? next : { ...next, me: { ...next.me, vacated } };
}

// ---------------------------------------------------------------------------
// Tolerant loading (each field validated on its own; a malformed piece falls back to empty)

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDateOrNull = (v: unknown): v is ISODate | null => v === null || isValidISODate(v);

function loadIntervals(v: unknown): MembershipInterval[] {
  if (!Array.isArray(v)) return [];
  const out: MembershipInterval[] = [];
  for (const i of v) {
    if (!isObj(i) || typeof i.playerId !== 'string' || !i.playerId) continue;
    const from = i.from === undefined ? null : i.from;
    const to = i.to === undefined ? null : i.to;
    if (!isDateOrNull(from) || !isDateOrNull(to)) continue;
    out.push({ playerId: i.playerId, from, to, ...(i.estimated === true ? { estimated: true as const } : {}) });
  }
  return normalizeIntervals(out);
}

function loadVacated(v: unknown): VacatedSeat[] {
  if (!Array.isArray(v)) return [];
  return dedupeVacated(v.filter(isObj).filter((x) => isValidISODate(x.date) && typeof x.seat === 'string' && x.seat !== '' && typeof x.playerId === 'string' && x.playerId !== '').map((x) => ({ date: x.date as string, seat: x.seat as string, playerId: x.playerId as string })));
}

/** The loaders of the app state's own roster and daily-choices fields, passed in so the matchup uses exactly the same validation. */
export interface MatchupLoaders {
  roster: (v: unknown) => RosterEntry[] | undefined;
  manual: (v: unknown) => Lineups;
}

/** Load the saved matchup. `manual` is the loaded Games Optimizer lineups: vacancy records whose seat is not null there are dropped. */
export function loadMatchup(v: unknown, loaders: MatchupLoaders, manual: Lineups): MatchupState {
  const base = emptyMatchup();
  if (!isObj(v)) return base;
  const me = isObj(v.me) ? v.me : {};
  const opp = isObj(v.opponent) ? v.opponent : {};
  const name = typeof opp.name === 'string' && opp.name.trim() ? opp.name.trim().slice(0, 60) : undefined;
  const period = loadSavedPeriod(v.period);
  const sim = loadMatchupSim(v.sim, loaders.roster);
  const projections = loadProjectionEdits(v.projections);
  const playerRates = loadPlayerRates(v.playerRates, loadSavedRate);
  const rate = loadSavedRate(v.rate);
  return {
    ...(period ? { period } : {}),
    ...(sim ? { sim } : {}),
    ...(typeof v.scenarioId === 'string' && v.scenarioId ? { scenarioId: v.scenarioId } : {}),
    ...(typeof v.draftId === 'string' && v.draftId ? { draftId: v.draftId } : {}),
    ...(projections ? { projections } : {}),
    ...(playerRates ? { playerRates } : {}),
    ...(rate ? { rate } : {}),
    me: {
      intervals: loadIntervals(me.intervals),
      overrides: loaders.manual(me.overrides),
      vacated: pruneVacated(loadVacated(me.vacated), manual),
      ...(Array.isArray(me.roster) ? { roster: loaders.roster(me.roster) ?? [] } : {}),
      ...(Array.isArray(me.roster) && loadEvents(me.events).length ? { events: loadEvents(me.events) } : {}),
      ...(Array.isArray(me.roster) && isObj(me.txLog) && JSON.stringify(loadTxLog(me.txLog)) !== JSON.stringify(emptyTxLog()) ? { txLog: loadTxLog(me.txLog) } : {}),
      ...(Array.isArray(me.roster) && typeof me.stamp === 'string' ? { stamp: me.stamp } : {}),
      ...(Array.isArray(me.roster) && me.resolveImport === true ? { resolveImport: true as const } : {}),
      ...(Array.isArray(me.roster) && me.untouchedEmpty === true ? { untouchedEmpty: true as const } : {}),
    },
    opponent: {
      ...(name ? { name } : {}),
      roster: loaders.roster(opp.roster) ?? [],
      intervals: loadIntervals(opp.intervals),
      overrides: loaders.manual(opp.overrides),
      ...(loadEvents(opp.events).length ? { events: loadEvents(opp.events) } : {}),
      ...(isObj(opp.txLog) && JSON.stringify(loadTxLog(opp.txLog)) !== JSON.stringify(emptyTxLog()) ? { txLog: loadTxLog(opp.txLog) } : {}),
      ...loadSource(opp.source),
      ...(opp.resolveImport === true ? { resolveImport: true as const } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Starting a scenario from a saved Opponent Team (2026-12-18)

/** A short fingerprint of a roster's entries (ids, IR, stars, position overrides, in order): equal stamps mean the same roster. Not security, only change detection. */
export function rosterStamp(roster: readonly RosterEntry[]): string {
  const text = JSON.stringify(roster);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${roster.length}:${h.toString(36)}`;
}

/**
 * The scenario opponent started from a saved team: a deep copy of its roster, its name, and no lineups, dated changes, transaction log or availability assumptions (those belonged to the
 * previous pool). Membership intervals are unused (no UI) and start empty. The saved team itself is not touched; later edits on either side never reach the other.
 */
export function opponentFromSavedTeam(team: { id: string; name: string; roster: readonly RosterEntry[] }): MatchupOpponent {
  const roster = JSON.parse(JSON.stringify(team.roster)) as RosterEntry[];
  return { name: team.name, roster, intervals: [], overrides: {}, source: { teamId: team.id, name: team.name, stamp: rosterStamp(roster) } };
}

/**
 * The user's hypothetical working roster, copied from the saved My Team (2026-12-21): a deep copy of the roster, its dated events and its transaction log, and `stamp` so a later change to My Team
 * is detectable. Lineups, availability assumptions and membership intervals of the previous copy are cleared by the caller (they belonged to it). Nothing here ever writes the saved roster.
 */
export function myWorkingCopy(saved: { roster: readonly RosterEntry[]; events: readonly RosterEvent[]; txLog: TxLog }): Pick<MatchupMe, 'roster' | 'events' | 'txLog' | 'stamp' | 'untouchedEmpty'> {
  const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  const events = copy(saved.events) as RosterEvent[];
  const log = copy(saved.txLog) as TxLog;
  const now = entriesOn(saved.roster, saved.events, easternToday()); // today's roster, the one the page compares the copy with (the book still holds dropped players)
  return { roster: copy(saved.roster) as RosterEntry[], ...(events.length ? { events } : {}), ...(JSON.stringify(log) !== JSON.stringify(emptyTxLog()) ? { txLog: log } : {}), stamp: rosterStamp(now), ...(now.length === 0 ? { untouchedEmpty: true as const } : {}) };
}

/**
 * Whether the working roster is still the untouched copy of an empty My Team and My Team has players now (2026-12-28, owner request R1): the planner then copies My Team again by itself. Never for a
 * roster the user edited or cleared (the marker is gone), nor while a saved scenario is open. `saved` is My Team's roster today.
 */
export function awaitsMyTeam(m: MatchupState, saved: readonly RosterEntry[]): boolean {
  const { me } = m;
  return !!me.untouchedEmpty && !m.scenarioId && !!me.roster && saved.length > 0 && entriesOn(me.roster, me.events ?? [], easternToday()).length === 0;
}

/** `me` after the user edited it: no longer an untouched copy. */
export function touched(me: MatchupMe): MatchupMe {
  if (!me.untouchedEmpty) return me;
  const { untouchedEmpty: _gone, ...rest } = me;
  return rest;
}

function loadSource(v: unknown): { source?: OpponentSource } {
  if (!isObj(v) || typeof v.teamId !== 'string' || !v.teamId || typeof v.name !== 'string' || typeof v.stamp !== 'string') return {};
  return { source: { teamId: v.teamId, name: v.name.slice(0, 60), stamp: v.stamp } };
}

// ---------------------------------------------------------------------------
// Edits (pure)

/** Set or clear one team's matchup-only lineup for a date. An empty override clears it. */
export function setOverride(team: MatchupTeamState, date: ISODate, override: DayOverride | null): Lineups {
  const overrides = { ...team.overrides };
  if (override && !isEmptyOverride(override)) overrides[date] = override;
  else delete overrides[date];
  return overrides;
}

/** Clear one team's matchup-only lineups for the given dates (all dates when none are given). */
export function clearOverrides(team: MatchupTeamState, dates?: readonly ISODate[]): Lineups {
  if (!dates) return {};
  const overrides = { ...team.overrides };
  for (const d of dates) delete overrides[d];
  return overrides;
}

/** The id rewrites the app's migration pass should dispatch: every matchup id that now resolves to a player under a different id. */
export function matchupIdMigrations(m: MatchupState, resolve: (id: string) => { id: string } | undefined): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const from of matchupPlayerIds(m)) {
    const p = resolve(from);
    if (p && p.id !== from) out.push({ from, to: p.id });
  }
  return out;
}
