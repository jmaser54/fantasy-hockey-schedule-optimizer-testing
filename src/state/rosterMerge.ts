/**
 * The two places where merging a roster needs more than `mergeSaves` (safeStore.ts), because a roster with a timeline is its dated events, not its list of players (domain/rosterTimeline.ts).
 * Found in the review of 2026-12-29; docs/PROJECT_SOURCE_OF_TRUTH.md §E "Saved-data safety". Both work on saves as JSON, before the merge.
 */
import { easternToday } from '../domain/dates.ts';
import { loadEvents, statusOn } from '../domain/rosterTimeline.ts';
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
  const added = now.filter((e) => !was.some((w) => w.playerId === e.playerId));
  const dropped = was.filter((e) => !now.some((n) => n.playerId === e.playerId)).map((e) => e.playerId);
  let book = entries(stored.roster);
  if (events.length === 0) {
    // Added there while already on the roster here: they keep the status they have here, unless it was set there too.
    const known = added.filter((e) => book.some((b) => b.playerId === e.playerId)).map((e) => ({ playerId: e.playerId, onIr: false }));
    return [known.length ? { ...before, roster: [...was, ...known] } : before, stored];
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
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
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
