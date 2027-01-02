/**
 * The roster transaction planner (Matchup Planner 2.0, Batch 2; docs/PROJECT_SOURCE_OF_TRUTH.md "Roster timeline"). Pure: no UI, no storage, no clock (`today` is an input).
 *
 * `planRosterTransaction(inputs, env, request)` turns one request (add / drop / move to IR / activate, several players at once, or the edit or deletion of an earlier operation) into a
 * confirmation PLAN: whether it is allowed, what it changes now and later, every lineup seat it touches and the exact state it would write (`effects`). Nothing is written by planning.
 * The reducer commits a plan atomically through one `rosterTransaction` action (see `commitPlan`/`replayRequest` and appState.ts), which re-checks the part that needs no schedule data
 * (events, limits) and rejects a plan whose basis (`basisOf`) no longer matches the state.
 *
 * Rules (all confirmed product decisions):
 *  - the roster on a date is a function of (book, events, date); a transaction is a dated event, never a deletion, and one dated in the future simply starts to apply on its date;
 *  - an operation governs [its date, the player's next event): lineup edits are confined to that span, so a later scheduled re-add is never overwritten by an earlier drop;
 *  - only exact lineups are edited. Today and future dates: seats held by a player who stops being active are emptied; on Games Optimizer's own roster (side 'me') they are then refilled
 *    deterministically (★ first, then book order, fewest-accepting seats first, maximum matching) from the members who have a game and are not seated, and the Matchup Planner's teams leave them empty. Past dates are never refilled: the seat is emptied and flagged for review, and an automatic past day is first
 *    saved as an exact lineup so the correction does not rewrite it; a historical addition never inserts the player into a past lineup;
 *  - seats the user chose (`TxLog.userSet`) are never overwritten while reconstructing an edit or deletion; generated seats nobody touched are released and recomputed;
 *  - limits (active ≤ rosterSize, IR ≤ irSlots) are checked on the date and on every later event date, and block only a change that makes an over-limit date worse (a roster an import left
 *    over the limit may still swap or drop). `enforceLimits: false` (the legacy single-player actions) reports the same findings as warnings.
 */
import { eachDate, addDays, formatShort } from './dates.ts';
import { HEALTHY, injuryKeysOf, isIrEligibleStatus, overrideOf } from './injury.ts';
import { repairVacancies } from './matchupLineup.ts';
import { maxBipartiteMatching } from './matching.ts';
import { canPlaySeat, expandSeats, freezeOverride, isEmptyOverride, optimizeDay, priorityOrder, type DayOverride, type LineupPlayer, type Seat } from './optimizer.ts';
import { toLineupPlayers } from './roster.ts';
import { entriesOn, statusOn, type RosterEvent, type RosterStatus } from './rosterTimeline.ts';
import { playerGameOn, type ScheduleIndex } from './schedule.ts';
import type { ISODate, LineupSlot, Player, RosterEntry } from './types.ts';
import type { VacatedSeat } from '../state/matchupState.ts';
import { TX_KINDS, emptyTxLog, type GeneratedSeat, type OpRecord, type ReviewItem, type TxKind, type TxLog } from './txLog.ts';

/** 'mine': the user's hypothetical working roster inside the Matchup Planner (`matchup.me.roster`), a scenario pool like the opponent's. 'team': a persistent Opponent Team's plain roster (`teamRoster.ts`); such a plan is never committed by the `rosterTransaction` action. */
export type Side = 'me' | 'opponent' | 'team' | 'mine';

export interface PlayerOp {
  kind: TxKind;
  playerId: string;
  /** The effective date (inclusive). */
  date: ISODate;
  /**
   * Team-wide Add or Drop (the Matchup Planner's Rosters tab, 2027-01-02): the player is on, or off, that working roster on EVERY date. It records no dated event: the player's own events and
   * logged operations are removed with it (other players' are untouched). `date` is only the day it was made: the status check and the first date the limits are checked on.
   */
  allDates?: boolean;
  /** A Lineups tab Add or Drop: the lineup shown on `date` is kept as it was (also one that is automatic or inherited). A dropped player's seat stays empty and an added player takes none. */
  holdDay?: boolean;
}

export type TransactionRequest =
  | { type: 'apply'; ops: PlayerOp[]; /** Default true. false: limit findings are warnings, not blocks (the legacy single-player actions). */ enforceLimits?: boolean }
  | { type: 'edit'; txId: string; opId: string; patch: { date?: ISODate; kind?: TxKind } }
  | { type: 'delete'; txId: string; /** Omitted: the whole transaction. */ opId?: string };

/** The state one team's transactions read: pure data, no schedule. */
export interface PlanInputs {
  side: Side;
  book: readonly RosterEntry[];
  events: readonly RosterEvent[];
  /** The team's exact lineups: `manual` for the user, `matchup.opponent.overrides` for the opponent. */
  lineups: Readonly<Record<ISODate, DayOverride>>;
  /** Matchup Planner My Team: the Games Optimizer lineups, in force on a date without a matchup lineup, and the vacancy records their repair uses. */
  inherited?: Readonly<Record<ISODate, DayOverride>>;
  vacated?: readonly VacatedSeat[];
  log: TxLog;
  limits: { roster: number; ir: number };
  today: ISODate;
}

/** The data the lineup effects need (not part of the saved state). */
export interface PlanEnv {
  schedule: ScheduleIndex;
  slots: readonly LineupSlot[];
  resolve: (id: string) => Player | undefined;
}

export type IssueCode =
  | 'empty' | 'bad-date' | 'unknown-player' | 'already-rostered' | 'not-rostered' | 'not-active' | 'not-ir-eligible' | 'not-on-ir' | 'duplicate-op'
  | 'no-such-transaction' | 'not-editable' | 'over-roster' | 'over-ir' | 'effect-removed';
export interface PlanIssue {
  code: IssueCode;
  message: string;
  playerId?: string;
  date?: ISODate;
}

export interface CapacityRow {
  date: ISODate;
  before: { active: number; ir: number };
  after: { active: number; ir: number };
  limits: { roster: number; ir: number };
  /** The change makes this date's count worse than before AND over the limit. */
  blockedRoster: boolean;
  blockedIr: boolean;
}

export type OpStatus = 'historical' | 'now' | 'scheduled';

export interface OpPreview {
  txId: string;
  opId: string;
  kind: TxKind;
  playerId: string;
  date: ISODate;
  status: OpStatus;
  span: { from: ISODate; to: ISODate | null };
}

export type LineupChangeKind = 'remove' | 'fill' | 'review' | 'freeze' | 'restore' | 'keep';
export interface LineupChange {
  date: ISODate;
  seat: string;
  kind: LineupChangeKind;
  opId: string;
  playerId?: string;
  replacement?: string;
  note?: string;
}

export interface PlanEffects {
  events: RosterEvent[];
  /** Entries to append to the roster book (players the team never had). */
  bookAdds: RosterEntry[];
  /** Entries to remove from the roster book (see `Replay.bookRemoves`). */
  bookRemoves: string[];
  /** The entry `onIr` flag of each player the request touched, set to the status in force today so readers of the stored book (not the events) stay in step. */
  entryFlags: Record<string, boolean>;
  /** Changed dates only: the exact override to store, or null to remove the date's override. */
  lineups: Record<ISODate, DayOverride | null>;
  log: TxLog;
}

export interface TransactionPlan {
  side: Side;
  request: TransactionRequest;
  today: ISODate;
  /** Fingerprint of the state the plan was computed from; the reducer rejects the plan when it no longer matches. */
  basis: string;
  valid: boolean;
  errors: PlanIssue[];
  warnings: PlanIssue[];
  advisories: string[];
  ops: OpPreview[];
  /** 'historical' | 'now' | 'scheduled' of the earliest operation (the plan's headline). */
  status: OpStatus;
  counts: CapacityRow[];
  /** When an add exceeds a limit: who could be dropped or moved to IR on the first blocked date (ids, book order). */
  alternatives: { drop: string[]; ir: string[] };
  lineupChanges: LineupChange[];
  /** Historical seats left empty for the user to review. */
  review: ReviewItem[];
  usable: { before: number; after: number; dates: number };
  whatChanges: { now: string[]; later: string[] };
  rescoring: string | null;
  effects: PlanEffects;
  /** The effective injury status each player newly moved to IR had when the plan was made (`manual`: the user's own override), so the reducer can re-check eligibility without player data. */
  irEligibility?: Record<string, { status: string; manual: boolean; keys: string[] }>;
}

const statusOfKind = (k: TxKind): RosterStatus => (k === 'drop' ? 'out' : k === 'toIr' ? 'ir' : 'active');
const opStatus = (date: ISODate, today: ISODate): OpStatus => (date < today ? 'historical' : date === today ? 'now' : 'scheduled');
const issue = (code: IssueCode, message: string, extra: Partial<PlanIssue> = {}): PlanIssue => ({ code, message, ...extra });

// ---------------------------------------------------------------------------
// Basis (stale-plan detection)

/** A short deterministic hash of the plan's inputs (not cryptographic: it only detects that the state moved). */
function hash(s: string): string {
  let a = 5381;
  let b = 52711;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = ((a << 5) + a + c) | 0;
    b = (Math.imul(b, 33) ^ c) | 0;
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}.${s.length}`;
}

/** What a plan depends on in the saved state: the book, the events, the lineups, the log, the limits and today. */
export const basisOf = (i: PlanInputs): string => hash(JSON.stringify([i.side, i.book, i.events, i.lineups, i.log, i.limits, i.today, i.inherited, i.vacated]));

// ---------------------------------------------------------------------------
// Events (needs no schedule data: the reducer replays this part itself)

interface OpWork {
  /** The request's `holdDay`. */
  holdDay?: boolean;
  op: OpRecord;
  before: RosterEvent[];
  after: RosterEvent[];
  book: RosterEntry[];
}

interface Replay {
  events: RosterEvent[];
  book: RosterEntry[];
  bookAdds: RosterEntry[];
  /** Entries removed again (a deleted operation had created them and no other event refers to the player). */
  bookRemoves: string[];
  log: TxLog;
  errors: PlanIssue[];
  notes: string[];
  /** Operations whose lineup effects are computed (the new ones; an edit's edited one). */
  apply: OpWork[];
  /** Operations whose generated seats are released first (an edit's or deletion's targets), as recorded. */
  release: OpRecord[];
  /** Earliest date the request touches, and the dates the limits are checked on. */
  from: ISODate | null;
  /** Team-wide operations: they change the roster but record no operation. */
  wide: number;
}

const entryOf = (book: readonly RosterEntry[], id: string) => book.find((e) => e.playerId === id);

/** The exclusive end of the span an event governs: the date of the player's next event (a later one on the same date leaves nothing), or null. */
export function spanEndOf(events: readonly RosterEvent[], idx: number): ISODate | null {
  const ev = events[idx]!;
  if (ev.date === null) return null;
  let end: ISODate | null = null;
  events.forEach((o, j) => {
    if (j === idx || o.playerId !== ev.playerId || o.date === null) return;
    if (o.date > ev.date! || (o.date === ev.date && j > idx)) if (end === null || o.date < end) end = o.date;
  });
  return end;
}

const spanOfIndex = (events: readonly RosterEvent[], idx: number): { from: ISODate; to: ISODate | null } => ({ from: events[idx]!.date!, to: spanEndOf(events, idx) });

/** Replays a request onto the events and the log. Pure and schedule-free; the reducer calls it again to verify a plan's event part. */
export function replayRequest(inputs: Pick<PlanInputs, 'book' | 'events' | 'log'>, resolve: ((id: string) => Player | undefined) | undefined, req: TransactionRequest): Replay {
  const errors: PlanIssue[] = [];
  const notes: string[] = [];
  let events = [...inputs.events];
  let book = [...inputs.book];
  const bookAdds: RosterEntry[] = [];
  const bookRemoves: string[] = [];
  let log: TxLog = { ...inputs.log, txs: [...inputs.log.txs] };
  const out = (extra: Partial<Replay> = {}): Replay => ({ events, book, bookAdds, bookRemoves, log, errors, notes, apply: [], release: [], from: null, wide: 0, ...extra });

  if (req.type === 'apply') {
    if (req.ops.length === 0) return out({ errors: [issue('empty', 'Nothing to change.')] });
    const seq = log.seq + 1;
    const txId = `t${seq}`;
    const seen = new Set<string>();
    const ops: OpRecord[] = [];
    const apply: OpWork[] = [];
    const wide: ISODate[] = [];
    req.ops.forEach((p, i) => {
      if (!TX_KINDS.includes(p.kind) || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) {
        errors.push(issue('bad-date', 'The date is not valid.', { playerId: p.playerId, date: p.date }));
        return;
      }
      // A drop needs no player data: a rostered player who left the data must stay removable (an add or IR move of one is refused).
      if (p.kind !== 'drop' && resolve && !resolve(p.playerId)) {
        errors.push(issue('unknown-player', 'That player is not in the player data.', { playerId: p.playerId }));
        return;
      }
      if (seen.has(p.playerId)) {
        errors.push(issue('duplicate-op', 'A player can have only one operation in a transaction.', { playerId: p.playerId }));
        return;
      }
      seen.add(p.playerId);
      const entry = entryOf(book, p.playerId);
      const status = statusOn(events, entry, p.playerId, p.date);
      if (p.allDates) {
        if (p.kind === 'drop' ? !entry : p.kind !== 'add' || status !== 'out') {
          errors.push(p.kind === 'drop' ? issue('not-rostered', 'That player is not on the roster.', { playerId: p.playerId }) : issue('already-rostered', 'That player is already on the roster.', { playerId: p.playerId }));
          return;
        }
        events = events.filter((e) => e.playerId !== p.playerId);
        book = book.filter((e) => e.playerId !== p.playerId);
        if (entry) bookRemoves.push(p.playerId);
        if (p.kind === 'add') {
          const fresh: RosterEntry = { ...(entry ?? { playerId: p.playerId }), onIr: false };
          book = [...book, fresh];
          bookAdds.push(fresh);
        }
        log = { ...log, review: log.review.filter((r) => r.playerId !== p.playerId), txs: log.txs.map((t) => ({ ...t, ops: t.ops.filter((o) => o.playerId !== p.playerId) })).filter((t) => t.ops.length) };
        wide.push(p.date);
        return;
      }
      const bad: Record<TxKind, [RosterStatus, IssueCode, string] | undefined> = {
        add: ['out', 'already-rostered', 'That player is already on the roster on that date.'],
        drop: undefined,
        toIr: ['active', 'not-active', 'Only an active player can move to IR.'],
        activate: ['ir', 'not-on-ir', 'Only a player on IR can be activated.'],
      };
      if (p.kind === 'drop' ? status === 'out' : status !== bad[p.kind]![0]) {
        errors.push(p.kind === 'drop' ? issue('not-rostered', 'That player is not on the roster on that date.', { playerId: p.playerId, date: p.date }) : issue(bad[p.kind]![1], bad[p.kind]![2], { playerId: p.playerId, date: p.date }));
        return;
      }
      const before = events;
      const opId = `${txId}.${i}`;
      const next: RosterEvent[] = [...events];
      let created = false;
      if (!entry) {
        const fresh: RosterEntry = { playerId: p.playerId, onIr: false };
        book = [...book, fresh];
        bookAdds.push(fresh);
        created = true;
      } else if (!events.some((e) => e.playerId === p.playerId)) {
        // A legacy member's first event first records the status they had on every date until now, so their past never changes.
        next.push({ playerId: p.playerId, date: null, status: entry.onIr ? 'ir' : 'active', id: `${opId}.b`, txId });
      }
      const ev: RosterEvent = { playerId: p.playerId, date: p.date, status: statusOfKind(p.kind), id: `${opId}.e`, txId };
      next.push(ev);
      events = next;
      const idx = events.length - 1;
      const rec: OpRecord = { opId, kind: p.kind, playerId: p.playerId, date: p.date, eventIds: [ev.id!], span: spanOfIndex(events, idx), generated: [], ...(created ? { createdEntry: true as const } : {}), frozen: [] };
      ops.push(rec);
      apply.push({ op: rec, before, after: events, book, ...(p.holdDay ? { holdDay: true } : {}) });
    });
    if (errors.length) return out({ errors });
    // Earlier operations' spans end where a later operation of the same transaction starts: recompute on the final events.
    for (const w of apply) {
      const idx = events.findIndex((e) => e.id === w.op.eventIds[0]);
      w.op.span = spanOfIndex(events, idx);
    }
    log = { ...log, seq, txs: ops.length ? [...log.txs, { txId, ops }] : log.txs };
    return out({ log, apply, wide: wide.length, from: [...ops.map((o) => o.date), ...wide].sort()[0] ?? null });
  }

  const tx = log.txs.find((t) => t.txId === req.txId);
  if (!tx) return out({ errors: [issue('no-such-transaction', 'That transaction no longer exists.')] });
  const targets = req.opId ? tx.ops.filter((o) => o.opId === req.opId) : tx.ops;
  if (targets.length === 0) return out({ errors: [issue('no-such-transaction', 'That operation no longer exists.')] });
  for (const o of targets) {
    if (!o.eventIds.every((id) => events.some((e) => e.id === id))) return out({ errors: [issue('not-editable', 'That change has no stored event and cannot be edited.', { playerId: o.playerId })] });
  }
  const touched = new Set(targets.flatMap((o) => o.eventIds));
  const earliest = targets.map((o) => o.date).sort()[0]!;

  if (req.type === 'delete') {
    events = events.filter((e) => !touched.has(e.id ?? ''));
    const ops = req.opId ? tx.ops.filter((o) => o.opId !== req.opId) : [];
    log = { ...log, txs: ops.length ? log.txs.map((t) => (t.txId === tx.txId ? { ...t, ops } : t)) : log.txs.filter((t) => t.txId !== tx.txId) };
    for (const o of targets) {
      if (o.createdEntry && !events.some((e) => e.playerId === o.playerId)) {
        book = book.filter((e) => e.playerId !== o.playerId);
        bookRemoves.push(o.playerId);
      }
    }
    noteDeadEvents(inputs.log, events, targets, notes);
    return out({ events, book, log, release: targets, from: earliest });
  }

  // edit
  const target = targets[0]!;
  const newDate = req.patch.date ?? target.date;
  const newKind = req.patch.kind ?? target.kind;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return out({ errors: [issue('bad-date', 'The date is not valid.', { date: newDate })] });
  if (newDate === target.date && newKind === target.kind) return out({ errors: [issue('empty', 'Nothing to change.')] });
  const before = events.filter((e) => !touched.has(e.id ?? ''));
  const entry = entryOf(book, target.playerId);
  const status = statusOn(before, entry, target.playerId, newDate);
  const wantsStatus = statusOfKind(newKind);
  if (status === wantsStatus) return out({ errors: [issue(newKind === 'add' || newKind === 'activate' ? 'already-rostered' : 'not-rostered', 'The player already has that status on that date.', { playerId: target.playerId, date: newDate })] });
  events = events.map((e) => (e.id === target.eventIds[0] ? { ...e, date: newDate, status: wantsStatus } : e));
  const idx = events.findIndex((e) => e.id === target.eventIds[0]);
  const rec: OpRecord = { ...target, kind: newKind, date: newDate, span: spanOfIndex(events, idx), generated: [], frozen: [] };
  log = { ...log, txs: log.txs.map((t) => (t.txId === tx.txId ? { ...t, ops: t.ops.map((o) => (o.opId === target.opId ? rec : o)) } : t)) };
  noteDeadEvents(inputs.log, events, [target], notes);
  return out({ events, log, apply: [{ op: rec, before, after: events, book }], release: [target], from: [earliest, newDate].sort()[0]! });
}

/** An operation of another transaction whose event now repeats the status already in force (e.g. a later re-add after its drop was deleted): kept, and reported. */
function noteDeadEvents(log: TxLog, events: readonly RosterEvent[], changed: readonly OpRecord[], notes: string[]): void {
  const players = new Set(changed.map((o) => o.playerId));
  for (const t of log.txs) {
    for (const o of t.ops) {
      if (!players.has(o.playerId) || changed.some((c) => c.opId === o.opId)) continue;
      const idx = events.findIndex((e) => e.id === o.eventIds[0]);
      if (idx === -1 || events[idx]!.date === null) continue;
      const without = events.filter((_, j) => j !== idx);
      if (statusOn(without, undefined, o.playerId, events[idx]!.date!) === events[idx]!.status) notes.push(`${o.kind} on ${o.date} (${o.opId}) no longer changes anything; it was kept.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Limits (schedule-free)

const counts = (entries: readonly RosterEntry[]) => ({ active: entries.filter((e) => !e.onIr).length, ir: entries.filter((e) => e.onIr).length });

/** The dates the limits are checked on: the request's earliest date and every later event date of any player, before or after. */
function checkDates(from: ISODate, a: readonly RosterEvent[], b: readonly RosterEvent[]): ISODate[] {
  const ds = new Set<ISODate>([from]);
  for (const e of [...a, ...b]) if (e.date !== null && e.date >= from) ds.add(e.date);
  return [...ds].sort();
}

export function capacityRows(bookBefore: readonly RosterEntry[], before: readonly RosterEvent[], bookAfter: readonly RosterEntry[], after: readonly RosterEvent[], limits: { roster: number; ir: number }, from: ISODate): CapacityRow[] {
  return checkDates(from, before, after).map((date) => {
    const b = counts(entriesOn(bookBefore, before, date));
    const a = counts(entriesOn(bookAfter, after, date));
    return { date, before: b, after: a, limits, blockedRoster: a.active > limits.roster && a.active > b.active, blockedIr: a.ir > limits.ir && a.ir > b.ir };
  });
}

/** Limit findings for a request, schedule-free (the reducer reuses it). */
export function limitIssues(rows: readonly CapacityRow[]): PlanIssue[] {
  const out: PlanIssue[] = [];
  for (const r of rows) {
    if (r.blockedRoster) out.push(issue('over-roster', `The active roster would have ${r.after.active} players on ${formatShort(r.date)}; the limit is ${r.limits.roster}.`, { date: r.date }));
    if (r.blockedIr) out.push(issue('over-ir', `IR would have ${r.after.ir} players on ${formatShort(r.date)}; the limit is ${r.limits.ir}.`, { date: r.date }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lineup effects

type Lineups = Record<ISODate, DayOverride>;

interface Work {
  lineups: Lineups;
  userSet: Record<ISODate, string[]>;
  review: ReviewItem[];
  changes: LineupChange[];
  newReview: ReviewItem[];
  txId: string;
}

const seatsOfLineup = (o: DayOverride | undefined) => o?.lineup;
const sig = (day: { seats: readonly { seat: Seat; playerId?: string | undefined }[] }) => day.seats.map((s) => `${s.seat.key}=${s.playerId ?? ''}`).join('|');

function lineupPlayers(book: readonly RosterEntry[], events: readonly RosterEvent[], date: ISODate, env: PlanEnv): LineupPlayer[] {
  const entries = entriesOn(book, events, date);
  const map = new Map<string, Player>();
  for (const e of entries) {
    const p = env.resolve(e.playerId);
    if (p) map.set(e.playerId, p);
  }
  return toLineupPlayers(entries, map);
}

const setUserSet = (w: Work, date: ISODate, seats: string[]) => {
  if (seats.length) w.userSet[date] = seats;
  else delete w.userSet[date];
};
const isUserSet = (w: Work, date: ISODate, seat: string) => (w.userSet[date] ?? []).includes(seat);

/** Fills the vacant seats of a date: the members with a game who are not seated, ★ first then book order, by a maximum matching (fewest-accepting seats first). Deterministic. */
export function fillVacantSeats(date: ISODate, lineup: Readonly<Record<string, string | null>>, vacant: readonly string[], members: readonly LineupPlayer[], seats: readonly Seat[], schedule: ScheduleIndex): Record<string, string> {
  const seated = new Set(Object.values(lineup).filter((x): x is string => !!x));
  const vacantSeats = seats.filter((s) => vacant.includes(s.key));
  const candidates = priorityOrder(members.filter((p) => !p.onIr && !seated.has(p.id) && playerGameOn(schedule, p, date)));
  const adjacency = candidates.map((p) => vacantSeats.flatMap((s, i) => (canPlaySeat(p, s) ? [i] : [])).sort((a, b) => vacantSeats[a]!.accepts.length - vacantSeats[b]!.accepts.length || a - b));
  const { leftToRight } = maxBipartiteMatching(candidates.length, vacantSeats.length, adjacency);
  const out: Record<string, string> = {};
  candidates.forEach((p, i) => {
    const s = leftToRight[i]!;
    if (s !== -1) out[vacantSeats[s]!.key] = p.id;
  });
  return out;
}

function setSeat(w: Work, date: ISODate, seat: string, id: string | null): void {
  const o = w.lineups[date]!;
  w.lineups[date] = { ...o, lineup: { ...o.lineup!, [seat]: id } };
}

/**
 * A past day, and the date of a Lineups Add or Drop, keep the lineup they showed: a matchup lineup, else the inherited Games Optimizer lineup, else the automatic one. It is saved as an exact
 * lineup only when the operation would otherwise change who sits where, so neither a drop nor an add rewrites it. An added player takes no seat.
 */
function keepShownLineup(w: Work, inputs: PlanInputs, env: PlanEnv, seats: readonly Seat[], work: OpWork, date: ISODate, adding: boolean): void {
  const { op, before, after, book } = work;
  const own = w.lineups[date];
  if (own?.lineup) {
    // A seat can still name a player removed team-wide; a Lineups Add does not put them back in it.
    if (work.holdDay && adding) for (const s of seats) if (own.lineup[s.key] === op.playerId) setSeat(w, date, s.key, null);
    return;
  }
  const inherited = own ? undefined : inputs.inherited?.[date];
  const shown = (members: readonly LineupPlayer[]): DayOverride | undefined => {
    if (inherited?.lineup) {
      const { lineup } = repairVacancies(date, inherited.lineup, members, seats, inputs.vacated);
      return { ...inherited, start: Object.values(lineup).filter((x): x is string => !!x), lineup };
    }
    const chosen = own ?? inherited;
    return chosen && !isEmptyOverride(chosen) ? chosen : undefined;
  };
  const was = lineupPlayers(op.createdEntry ? book.filter((e) => e.playerId !== op.playerId) : book, before, date, env);
  const will = lineupPlayers(book, after, date, env);
  if (sig(optimizeDay(date, was, seats, env.schedule, shown(was))) === sig(optimizeDay(date, will, seats, env.schedule, shown(will)))) return;
  w.lineups[date] = freezeOverride(date, was, seats, env.schedule, shown(was) ?? { start: [], sit: [] });
  op.frozen.push(date);
  w.changes.push({ date, seat: '', kind: 'freeze', opId: op.opId, note: 'Saved the lineup this day had so the correction does not rewrite it.' });
}

/** The lineup effects of one operation, onto the working lineups. */
function applyOp(w: Work, inputs: PlanInputs, env: PlanEnv, seats: readonly Seat[], work: OpWork, final: { events: readonly RosterEvent[]; book: readonly RosterEntry[] }, lastDate: ISODate | undefined): void {
  const { op, before, after, book } = work;
  if (!lastDate) return;
  const entry = entryOf(book, op.playerId);
  const end = op.span.to ? addDays(op.span.to, -1) : lastDate;
  const stop = end < lastDate ? end : lastDate;
  if (op.span.from > stop) return;
  for (const date of eachDate(op.span.from, stop)) {
    // A player this operation puts on the roster was not on it before (without events, their new book entry would read as rostered on every date).
    const was = op.createdEntry ? 'out' : statusOn(before, entry, op.playerId, date);
    const now = statusOn(after, entry, op.playerId, date);
    if (was === now) continue;
    const past = date < inputs.today;
    const holds = !!work.holdDay && date === op.date;
    if (past || holds) keepShownLineup(w, inputs, env, seats, work, date, now === 'active');
    const lineup = seatsOfLineup(w.lineups[date]);
    if (!lineup || now === 'active') continue;
    const held = seats.filter((s) => lineup[s.key] === op.playerId).map((s) => s.key);
    if (held.length === 0) continue;
    const vacant: string[] = [];
    for (const seat of held) {
      const wasUserSet = isUserSet(w, date, seat);
      if (wasUserSet) setUserSet(w, date, (w.userSet[date] ?? []).filter((s) => s !== seat));
      setSeat(w, date, seat, null);
      const g: GeneratedSeat = { date, seat, removed: op.playerId, filled: null, ...(wasUserSet ? { userSet: true as const } : {}) };
      op.generated.push(g);
      w.changes.push({ date, seat, kind: 'remove', opId: op.opId, playerId: op.playerId });
      if (past) {
        const item: ReviewItem = { date, seat, playerId: op.playerId, txId: w.txId, opId: op.opId };
        w.newReview.push(item);
        w.changes.push({ date, seat, kind: 'review', opId: op.opId, playerId: op.playerId, note: 'Past date: left empty for you to review.' });
      } else vacant.push(seat);
    }
    // Games Optimizer's roster refills the seat; the Matchup Planner's teams leave it empty (owner request 2026-12-22).
    if (vacant.length && inputs.side === 'me') {
      const members = lineupPlayers(final.book, final.events, date, env);
      const filled = fillVacantSeats(date, w.lineups[date]!.lineup!, vacant, members, seats, env.schedule);
      for (const [seat, id] of Object.entries(filled)) {
        setSeat(w, date, seat, id);
        op.generated.find((g) => g.date === date && g.seat === seat)!.filled = id;
        w.changes.push({ date, seat, kind: 'fill', opId: op.opId, playerId: op.playerId, replacement: id });
      }
    }
  }
}

/** Releases what an operation generated: a seat nobody has touched since returns to the player it came from (when that player can hold it again); a seat the user chose, or another operation changed, stays. */
function releaseOp(w: Work, op: OpRecord, finalEvents: readonly RosterEvent[], book: readonly RosterEntry[]): GeneratedSeat[] {
  const carry: GeneratedSeat[] = [];
  for (const g of [...op.generated].reverse()) {
    const lineup = seatsOfLineup(w.lineups[g.date]);
    if (!lineup) continue;
    const cur = lineup[g.seat] ?? null;
    if (isUserSet(w, g.date, g.seat)) {
      w.changes.push({ date: g.date, seat: g.seat, kind: 'keep', opId: op.opId, playerId: cur ?? undefined, note: 'You chose this seat; it was kept.' });
      continue;
    }
    if (cur !== g.filled) {
      w.changes.push({ date: g.date, seat: g.seat, kind: 'keep', opId: op.opId, playerId: cur ?? undefined, note: 'Changed since; it was kept.' });
      continue;
    }
    const back = statusOn(finalEvents, entryOf(book, g.removed), g.removed, g.date) === 'active' && !Object.values(lineup).includes(g.removed);
    if (!back) {
      w.changes.push({ date: g.date, seat: g.seat, kind: 'keep', opId: op.opId, playerId: cur ?? undefined, note: 'The original player cannot return to this seat; it was kept.' });
      carry.push(g); // still this operation's doing (an edit keeps the attribution)
      continue;
    }
    setSeat(w, g.date, g.seat, g.removed);
    if (g.userSet) setUserSet(w, g.date, [...(w.userSet[g.date] ?? []), g.seat]);
    w.changes.push({ date: g.date, seat: g.seat, kind: 'restore', opId: op.opId, playerId: g.removed, replacement: cur ?? undefined });
  }
  w.review = w.review.filter((r) => r.opId !== op.opId);
  return carry;
}

// ---------------------------------------------------------------------------
// The plan

const dayUsable = (date: ISODate, book: readonly RosterEntry[], events: readonly RosterEvent[], lineups: Lineups, seats: readonly Seat[], env: PlanEnv) =>
  optimizeDay(date, lineupPlayers(book, events, date, env), seats, env.schedule, lineups[date]).usable;

/** The players a request newly moves to IR (an added toIr operation, or an edit that turns an operation into one). Eligibility is judged only for these. */
export function newIrPlayers(inputs: Pick<PlanInputs, 'log'>, req: TransactionRequest): string[] {
  if (req.type === 'apply') return [...new Set(req.ops.filter((o) => o.kind === 'toIr').map((o) => o.playerId))];
  if (req.type === 'delete') return [];
  const tx = inputs.log.txs.find((t) => t.txId === req.txId);
  const target = (req.opId ? tx?.ops.filter((o) => o.opId === req.opId) : tx?.ops)?.[0];
  return target && (req.patch.kind ?? target.kind) === 'toIr' && target.kind !== 'toIr' ? [target.playerId] : [];
}
const irEligibilityMessage = (name: string) => `${name} can’t move to IR: only a player with an Out or IR designation can.`;

export function planRosterTransaction(inputs: PlanInputs, env: PlanEnv, request: TransactionRequest): TransactionPlan {
  const basis = basisOf(inputs);
  const rep = replayRequest(inputs, env.resolve, request);
  const seats = expandSeats(env.slots);
  const lastDate = env.schedule.lastDate;
  const empty = (errors: PlanIssue[]): TransactionPlan => ({
    side: inputs.side, request, today: inputs.today, basis, valid: false, errors, warnings: [], advisories: [], ops: [], status: 'now', counts: [], alternatives: { drop: [], ir: [] },
    lineupChanges: [], review: [], usable: { before: 0, after: 0, dates: 0 }, whatChanges: { now: [], later: [] }, rescoring: null,
    effects: { events: [...inputs.events], bookAdds: [], bookRemoves: [], entryFlags: {}, lineups: {}, log: inputs.log },
  });
  if (rep.errors.length) return empty(rep.errors);
  if (request.type === 'apply' && inputs.side !== 'mine' && inputs.side !== 'opponent' && request.ops.some((o) => o.allDates)) return empty([issue('not-editable', 'Only a Matchup Planner roster has team-wide changes.')]);
  // Fantasy IR needs an explicit injury designation (the effective status: ESPN's or the user's manual one). Judged here, where player data exists; the plan records what it saw for `checkPlan`.
  const irEligibility: NonNullable<TransactionPlan['irEligibility']> = {};
  const ineligible: PlanIssue[] = [];
  for (const id of newIrPlayers(inputs, request)) {
    const p = env.resolve(id);
    const status = p?.injuryStatus;
    if (p && isIrEligibleStatus(status)) irEligibility[id] = { status: status!, manual: p.injurySource === 'manual', keys: injuryKeysOf(p) };
    else ineligible.push(issue('not-ir-eligible', irEligibilityMessage(p?.name ?? id), { playerId: id }));
  }
  if (ineligible.length) return empty(ineligible);

  const enforce = request.type !== 'apply' || request.enforceLimits !== false;
  const rows = rep.from ? capacityRows(inputs.book, inputs.events, rep.book, rep.events, inputs.limits, rep.from) : [];
  const limit = limitIssues(rows);
  const errors: PlanIssue[] = enforce ? limit : [];
  const warnings: PlanIssue[] = enforce ? [] : limit;

  // Lineup effects: release what an edited or deleted operation generated, then compute the new operations' effects, in order.
  const txId = request.type === 'apply' ? `t${rep.log.seq}` : request.txId;
  const w: Work = { lineups: { ...inputs.lineups }, userSet: { ...inputs.log.userSet }, review: [...inputs.log.review], changes: [], newReview: [], txId };
  const carried: GeneratedSeat[] = [];
  for (const op of [...rep.release].reverse()) carried.push(...releaseOp(w, op, rep.events, rep.book));
  const final = { events: rep.events, book: rep.book };
  for (const work of rep.apply) {
    if (request.type === 'edit') work.op.generated.push(...carried);
    applyOp(w, inputs, env, seats, work, final, lastDate);
  }
  w.review = [...w.review, ...w.newReview];

  // The changed dates only.
  const lineups: Record<ISODate, DayOverride | null> = {};
  for (const d of new Set([...Object.keys(inputs.lineups), ...Object.keys(w.lineups)])) {
    const a = inputs.lineups[d];
    const b = w.lineups[d];
    if (JSON.stringify(a) !== JSON.stringify(b)) lineups[d] = b ?? null;
  }

  const opRecords = rep.log.txs.flatMap((t) => t.ops.map((o) => ({ txId: t.txId, o })));
  const touchedIds = new Set(rep.apply.map((a) => a.op.opId));
  const ops: OpPreview[] = opRecords.filter((x) => touchedIds.has(x.o.opId)).map(({ txId, o }) => ({ txId, opId: o.opId, kind: o.kind, playerId: o.playerId, date: o.date, status: opStatus(o.date, inputs.today), span: o.span }));
  const headline = ops.length ? ops.map((o) => o.date).sort()[0]! : inputs.today;

  // Alternatives when an add pushes a date over a limit.
  const alternatives = { drop: [] as string[], ir: [] as string[] };
  const blocked = rows.find((r) => r.blockedRoster || r.blockedIr);
  if (blocked) {
    const added = new Set(rep.apply.filter((a) => a.op.kind === 'add').map((a) => a.op.playerId));
    const roster = entriesOn(rep.book, rep.events, blocked.date).filter((e) => !added.has(e.playerId));
    if (blocked.blockedRoster) {
      alternatives.drop = roster.filter((e) => !e.onIr).map((e) => e.playerId);
      if (blocked.after.ir < blocked.limits.ir) alternatives.ir = [...alternatives.drop];
    }
  }

  // Impact on usable games over the affected, not-yet-played dates (today and later).
  let ub = 0;
  let ua = 0;
  let nd = 0;
  if (lastDate && rep.from) {
    const start = rep.from > inputs.today ? rep.from : inputs.today;
    const horizon = addDays(start, 120);
    const stop = horizon < lastDate ? horizon : lastDate;
    if (start <= stop) {
      for (const d of eachDate(start, stop)) {
        ub += dayUsable(d, inputs.book, inputs.events, inputs.lineups, seats, env);
        ua += dayUsable(d, rep.book, rep.events, w.lineups, seats, env);
        nd++;
      }
    }
  }

  const advisories: string[] = [];
  for (const o of ops) {
    // (No advisory for Move to IR: whether to move a player is the user's decision, 2026-12-14.)
    if (o.status === 'historical' && o.kind === 'add') advisories.push(`${env.resolve(o.playerId)?.name ?? o.playerId} will not be added to lineups already played; only today's and later lineups can use them.`);
  }
  advisories.push(...rep.notes);

  const nowChanges: string[] = [];
  const laterChanges: string[] = [];
  for (const o of ops) {
    const name = env.resolve(o.playerId)?.name ?? o.playerId;
    const text = `${name}: ${o.kind} effective ${o.date}`;
    if (o.status === 'scheduled') laterChanges.push(text);
    else nowChanges.push(text);
  }
  const first = ops.length ? opStatus(headline, inputs.today) : 'now';
  const histDates = w.changes.some((c) => c.date < inputs.today);
  return {
    side: inputs.side,
    request,
    today: inputs.today,
    basis,
    valid: errors.length === 0 && ops.length + rep.release.length + rep.wide > 0,
    errors,
    warnings,
    advisories,
    ops,
    status: first,
    counts: rows,
    alternatives,
    lineupChanges: w.changes,
    review: w.newReview,
    usable: { before: ub, after: ua, dates: nd },
    whatChanges: { now: nowChanges, later: laterChanges },
    rescoring: histDates || ops.some((o) => o.status === 'historical') ? 'Past lineups are scored from the roster as corrected. Real game-log production is never rewritten; only who held a seat can change.' : null,
    effects: { events: rep.events, bookAdds: rep.bookAdds, bookRemoves: rep.bookRemoves, entryFlags: entryFlagsOf(rep.book, rep.events, touchedPlayers(rep), inputs.today), lineups, log: { ...rep.log, userSet: w.userSet, review: w.review } },
    ...(Object.keys(irEligibility).length ? { irEligibility } : {}),
  };
}

// ---------------------------------------------------------------------------
// Commit (used by the reducer)

/**
 * Whether a plan may be committed to this state, and why not. Everything that needs no schedule is recomputed here and must equal the plan: the basis, today, the events the plan would
 * write, and the limits. The lineup part is taken from the plan, which is safe because the basis proves the state it was computed from is the state it is applied to.
 */
/** The stored entry flags after a request: each touched player's IR status today. */
export function entryFlagsOf(book: readonly RosterEntry[], events: readonly RosterEvent[], ids: Iterable<string>, today: ISODate): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const id of ids) {
    const e = entryOf(book, id);
    if (e && events.some((x) => x.playerId === id)) out[id] = statusOn(events, e, id, today) === 'ir';
  }
  return out;
}
const touchedPlayers = (rep: Replay): string[] => [...new Set([...rep.apply.map((a) => a.op.playerId), ...rep.release.map((o) => o.playerId)])];

export function checkPlan(inputs: PlanInputs, plan: TransactionPlan, injuryOverrides?: Readonly<Record<string, string>>): { ok: true } | { ok: false; reason: string } {
  if (!plan.valid) return { ok: false, reason: 'The plan is not valid.' };
  if (plan.side !== inputs.side) return { ok: false, reason: 'The plan is for the other team.' };
  if (plan.today !== inputs.today) return { ok: false, reason: 'The date changed since the plan was made.' };
  if (plan.basis !== basisOf(inputs)) return { ok: false, reason: 'The roster or lineups changed since the plan was made.' };
  const rep = replayRequest(inputs, undefined, plan.request);
  if (rep.errors.length) return { ok: false, reason: rep.errors[0]!.message };
  // IR eligibility without player data: the plan must record a qualifying status for every player it newly moves to IR. A manual override in force now (when the caller knows the overrides) beats the
  // recorded status, and a plan that relied on a manual status that has since been cleared is stale: it is refused rather than guessed. The override is looked up by the player's recorded keys, never by
  // the roster entry's id alone: a player rostered as `espn-<id>` who has an NHL id keeps his manual status under `nhl-<id>`.
  for (const id of newIrPlayers(inputs, plan.request)) {
    const seen = plan.irEligibility?.[id];
    const now = seen && injuryOverrides ? overrideOf(seen.keys, injuryOverrides) : undefined;
    const status = now !== undefined ? (now === HEALTHY ? undefined : now) : seen?.status;
    if (!seen || !isIrEligibleStatus(status) || (injuryOverrides && now === undefined && seen.manual)) return { ok: false, reason: 'A player in this plan is not eligible for IR.' };
  }
  if (JSON.stringify(rep.events) !== JSON.stringify(plan.effects.events)) return { ok: false, reason: 'The plan does not match its request.' };
  if (JSON.stringify([rep.bookAdds, rep.bookRemoves]) !== JSON.stringify([plan.effects.bookAdds, plan.effects.bookRemoves])) return { ok: false, reason: 'The plan does not match its request.' };
  if (JSON.stringify(entryFlagsOf(rep.book, rep.events, touchedPlayers(rep), inputs.today)) !== JSON.stringify(plan.effects.entryFlags)) return { ok: false, reason: 'The plan does not match its request.' };
  const enforce = plan.request.type !== 'apply' || plan.request.enforceLimits !== false;
  if (enforce && rep.from && limitIssues(capacityRows(inputs.book, inputs.events, rep.book, rep.events, inputs.limits, rep.from)).length) return { ok: false, reason: 'A roster or IR limit would be exceeded.' };
  return { ok: true };
}

export { emptyTxLog };
