/**
 * Where merging a roster needs more than `mergeSaves` (safeStore.ts), because a roster with a timeline is its dated events, not its list of players (domain/rosterTimeline.ts), and what an open tab of a
 * version from before the timeline is given to know of it (`legacyRoster`).
 * Found in the review of 2026-12-29; docs/PROJECT_SOURCE_OF_TRUTH.md §E "Saved-data safety". Both work on saves as JSON, before the merge.
 */
import { easternToday } from '../domain/dates.ts';
import { entriesOn, loadEvents, statusOn } from '../domain/rosterTimeline.ts';
import { replayRequest, type PlayerOp } from '../domain/rosterTransactions.ts';
import { loadTxLog } from '../domain/txLog.ts';
import type { DayOverride } from '../domain/optimizer.ts';
import type { RosterEntry } from '../domain/types.ts';
import { same } from './safeStore.ts';

type Json = Record<string, unknown>;
type Manual = Record<string, DayOverride>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const entries = (v: unknown): RosterEntry[] => (Array.isArray(v) ? v.filter((e): e is RosterEntry => isObj(e) && typeof e.playerId === 'string') : []);

/**
 * A version from before the timeline knows only the list of players. What the user changed there (`before` → `after`: drops, additions, IR moves) is made in `stored` the way this version makes it, as a
 * transaction dated today, so it takes effect and is in the history; copied into the list it would do nothing, or leave events of a player who is not in it. Those versions keep no time of a change: it
 * counts from when this version sees it (at once in an open tab), so it follows what is stored and comes before what the user does next. Returns `before` and `stored` with these changes in both.
 */
export function takeOverRoster(before: unknown, after: unknown, stored: unknown, without: (manual: Manual, id: string) => Manual): [before: unknown, stored: unknown] {
  if (!isObj(before) || !isObj(after) || !isObj(stored)) return [before, stored];
  let events = loadEvents(stored.rosterEvents);
  const today = easternToday();
  const [was, now] = [entries(before.roster), entries(after.roster)];
  // Those versions add at the end and never reorder: a player who stands behind one they stood before was dropped and added again. (Dropped here in the meantime, they are back; else nothing changed.)
  const place = new Map(was.map((e, i) => [e.playerId, i]));
  let last = -1;
  const again = new Set(now.filter((e) => { const i = place.get(e.playerId) ?? Infinity; if (i < last) return true; last = i; return false; }).map((e) => e.playerId));
  const added = now.filter((e) => !place.has(e.playerId) || again.has(e.playerId));
  const dropped = was.filter((e) => !now.some((n) => n.playerId === e.playerId)).map((e) => e.playerId);
  let book = entries(stored.roster);
  if (events.length === 0) {
    // Added there while already on the roster here: they keep the status they have here, unless it was set there too.
    const known = added.filter((e) => book.some((b) => b.playerId === e.playerId)).map((e) => ({ playerId: e.playerId, onIr: false }));
    return [added.length ? { ...before, roster: [...was.filter((e) => !again.has(e.playerId) || book.some((b) => b.playerId === e.playerId)), ...known.filter((e) => !again.has(e.playerId))] } : before, stored];
  }
  let log = loadTxLog(stored.txLog);
  const status = (id: string) => statusOn(events, book.find((e) => e.playerId === id), id, today);
  const apply = (ops: PlayerOp[]) => {
    if (ops.length === 0) return;
    const r = replayRequest({ book, events, log }, undefined, { type: 'apply', ops });
    if (r.errors.length) return;
    [events, log] = [r.events, r.log];
    book = r.book.map((e) => (ops.some((o) => o.playerId === e.playerId) ? { ...e, onIr: status(e.playerId) === 'ir' } : e));
  };
  const op = (kind: PlayerOp['kind']) => (playerId: string): PlayerOp => ({ kind, playerId, date: today });
  apply([...dropped.filter((id) => status(id) !== 'out').map(op('drop')), ...added.filter((e) => status(e.playerId) === 'out').map((e) => op('add')(e.playerId))]);
  // An IR move of a player who was dropped here does not bring them back.
  const moved = now.filter((e) => e.onIr !== (was.find((w) => w.playerId === e.playerId)?.onIr ?? false) && status(e.playerId) === (e.onIr ? 'active' : 'ir'));
  apply(moved.map((e) => op(e.onIr ? 'toIr' : 'activate')(e.playerId)));

  // Those versions also take a dropped player out of every lineup; here the days already played keep theirs.
  const take = (manual: unknown, from: string): unknown => {
    if (!isObj(manual)) return manual;
    const days = Object.entries(manual) as [string, DayOverride][];
    return { ...Object.fromEntries(days.filter(([d]) => d < from)), ...dropped.reduce(without, Object.fromEntries(days.filter(([d]) => d >= from))) };
  };
  return [
    { ...before, roster: now.map((e) => ({ ...(was.find((w) => w.playerId === e.playerId) ?? { playerId: e.playerId }), onIr: e.onIr })), manual: take(before.manual, '') },
    { ...stored, roster: book, rosterEvents: events, txLog: log, manual: take(stored.manual, today) },
  ];
}

/** The mark an old version's save carries: the number of the roster it was last given. A custom player, because those versions keep every one and show
 * them only in search and import, where this name matches nothing a user would type (a blank one is suggested for a one-letter name). */
const MARK = 'sent:';
const MARK_NAME = '0'.repeat(16);
const isMark = (p: unknown): p is { id: string } => isObj(p) && typeof p.id === 'string' && p.id.startsWith(MARK);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const plain = (e: RosterEntry) => ({ playerId: e.playerId, onIr: e.onIr === true, ...(e.positionsOverride?.length ? { positionsOverride: e.positionsOverride } : {}), ...(e.preferred ? { preferred: true } : {}) });

/**
 * An open tab of an old version shows its save again whenever that is written, and does not write it back. So the roster of this version is written there (only the roster and its custom players): the
 * user sees the same roster in both, and a player dropped here and added there is an addition, which the old list alone could not tell from no change. The mark tells which roster a tab started from: one
 * that missed an update is compared with the roster it had, so what it did not know is not taken for a change.
 */
export const legacyRoster = {
  /** The number of the roster this old save started from; 0: it was never given one. */
  mark: (old: unknown): number => Math.max(0, ...list(isObj(old) ? old.customPlayers : undefined).filter(isMark).map((p) => Number(p.id.slice(MARK.length)) || 0)),
  /** What to remember of an old save, to compare a later one with. */
  keep: (old: unknown): unknown => entries(isObj(old) ? old.roster : undefined).map(plain),
  /** Two old saves as read, without the marks: `before` with the roster this one started from. Custom players are only ever added there. */
  compare: (before: unknown, after: unknown, kept: unknown): [before: unknown, after: unknown] => {
    if (!isObj(before) || !isObj(after)) return [before, after];
    const custom = list(before.customPlayers).filter((p) => !isMark(p));
    const now = list(after.customPlayers).filter((p) => !isMark(p));
    const id = (p: unknown) => (isObj(p) ? p.id : undefined);
    return [
      { ...before, ...(Array.isArray(kept) ? { roster: kept } : {}), customPlayers: custom },
      { ...after, customPlayers: [...now, ...custom.filter((p) => !now.some((n) => id(n) === id(p)))] },
    ];
  },
  /** The old save with the roster of `stored`, marked `next`; null: it has that roster already (`always`: written all the same). */
  give: (old: unknown, stored: unknown, next: number, always = false): unknown => {
    if (!isObj(old) || !isObj(stored)) return null;
    const roster = entriesOn(entries(stored.roster), loadEvents(stored.rosterEvents), easternToday()).map(plain);
    const had = entries(old.roster).map(plain);
    const of = (l: RosterEntry[], id: string) => l.find((e) => e.playerId === id);
    if (!always && roster.length === had.length && roster.every((e) => same(e, of(had, e.playerId)))) return null;
    const mine = list(stored.customPlayers).filter((p) => !isMark(p));
    const custom = list(old.customPlayers).filter((p) => !isMark(p) && !mine.some((s) => isObj(s) && isObj(p) && s.id === p.id));
    return {
      ...old,
      roster: [...had.flatMap((e) => of(roster, e.playerId) ?? []), ...roster.filter((e) => !of(had, e.playerId))],
      customPlayers: [...custom, ...mine, { id: `${MARK}${next}`, name: MARK_NAME, team: '', positions: [] }],
    };
  },
};

const itemKey = (x: unknown) => (isObj(x) ? x.id : undefined);
const numberOf = (id: unknown) => (typeof id === 'string' ? Number(/^t(\d+)(?:\.|$)/.exec(id)?.[1] ?? 0) : 0);

/**
 * Transactions are numbered per roster (`t<n>`), so two pages that each make one without having seen the other's use the same number for different ones, and a merge by id would keep one of the two. This
 * page's (`mine`) get the next free numbers instead, and follow the ones already stored. The same `mine` when nothing collides.
 */
export function renumber(base: unknown, mine: unknown, stored: unknown): unknown {
  if (base === mine || base === stored) return mine;
  if (Array.isArray(mine)) {
    if (!Array.isArray(stored) || !mine.some((x) => typeof itemKey(x) === 'string')) return mine;
    const at = (list: unknown, x: unknown) => (Array.isArray(list) && itemKey(x) !== undefined ? list.find((y) => itemKey(y) === itemKey(x)) : undefined);
    const next = mine.map((x) => renumber(at(base, x), x, at(stored, x)));
    return next.some((x, i) => x !== mine[i]) ? next : mine;
  }
  if (!isObj(mine) || !isObj(stored)) return mine;
  const from: Json = isObj(base) ? base : {};
  let next = mine;
  for (const [k, v] of Object.entries(mine)) {
    const r = renumber(from[k], v, stored[k]);
    if (r !== v) next = { ...next, [k]: r };
  }
  if (!isObj(mine.txLog) || !isObj(stored.txLog)) return next;
  const [b, m, s] = [loadTxLog(from.txLog), loadTxLog(mine.txLog), loadTxLog(stored.txLog)];
  const clash = m.txs.filter((t) => numberOf(t.txId) > b.seq && s.txs.some((o) => o.txId === t.txId && !same(o, t))).map((t) => numberOf(t.txId));
  if (clash.length === 0) return next;
  const [first, by] = [Math.min(...clash), s.seq - Math.min(...clash) + 1];
  const fix = (id: unknown) => (numberOf(id) >= first ? (id as string).replace(/^t\d+/, `t${numberOf(id) + by}`) : id);
  const all = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (k, x: unknown) => (k === 'id' || k === 'txId' || k === 'opId' ? fix(x) : k === 'eventIds' && Array.isArray(x) ? x.map(fix) : x));
  const key = 'rosterEvents' in mine ? 'rosterEvents' : 'events';
  const has = (l: unknown[], e: unknown) => l.some((x) => same(x, e));
  const old = list(from[key]);
  const own = all(list(mine[key]).filter((e) => !has(old, e))) as unknown[];
  const known = (t: { txId: string }) => numberOf(t.txId) < first;
  return {
    ...next,
    txLog: { ...(all(mine.txLog) as Json), seq: m.seq + by, txs: [...m.txs.filter(known), ...s.txs.filter((t) => !known(t)), ...(all(m.txs.filter((t) => !known(t))) as unknown[])] },
    // On one date the later event counts: stored ones first, then this page's.
    [key]: [...list(mine[key]).filter((e) => has(old, e)), ...list(stored[key]).filter((e) => !has(old, e)), ...own],
  };
}
