/**
 * Transaction log (Matchup Planner 2.0, Batch 2; docs/PROJECT_SOURCE_OF_TRUTH.md "Roster timeline"). Pure data and tolerant loading; no UI, no clock.
 *
 * One log per team (the user's lives in `AppState.txLog`, the opponent's in `matchup.opponent.txLog`; they never share a record). It is what lets the planner reverse or recompute what it
 * generated:
 *  - a TRANSACTION (`txId`) is one atomic commit and holds one or more OPERATIONS (`opId`, one player each: a Trade Lab trade is one transaction with several);
 *  - each operation keeps its own player, effective date, event ids, affected span and the seats it changed (`generated`), so every seat change is attributable to the operation that caused it;
 *  - `userSet` marks the seats (by date) the user chose through `setManual`; the planner never overwrites them while reconstructing;
 *  - `review` lists historical seats the planner emptied without replacing and the user should look at.
 */
import { isValidISODate } from './dates.ts';
import type { ISODate } from './types.ts';

export type TxKind = 'add' | 'drop' | 'toIr' | 'activate';
export const TX_KINDS: readonly TxKind[] = ['add', 'drop', 'toIr', 'activate'];

/** One seat an operation changed on one date: `removed` held it before; `filled` holds it now (null: left empty). `userSet`: the seat carried the user's own choice that the operation overrode. */
export interface GeneratedSeat {
  date: ISODate;
  seat: string;
  removed: string;
  filled: string | null;
  userSet?: true;
}

export interface OpRecord {
  opId: string;
  kind: TxKind;
  playerId: string;
  date: ISODate;
  /** The ids of the roster event(s) the operation created (a baseline event it had to seed is not listed). */
  eventIds: string[];
  /** The dates the operation governs: from its effective date up to (not including) the player's next event; null = open ended. */
  span: { from: ISODate; to: ISODate | null };
  generated: GeneratedSeat[];
  /** The operation created the player's roster-book entry (a player the team never had): deleting it removes the entry again unless other events remain. */
  createdEntry?: true;
  /** Past dates whose automatic lineup was saved as an exact lineup so the correction did not rewrite it. */
  frozen: ISODate[];
}

export interface TxRecord {
  txId: string;
  ops: OpRecord[];
}

export interface ReviewItem {
  date: ISODate;
  seat: string;
  playerId: string;
  txId: string;
  opId: string;
}

export interface TxLog {
  /** The last transaction number issued (ids are `t<seq>`, operations `t<seq>.<index>`). */
  seq: number;
  txs: TxRecord[];
  userSet: Record<ISODate, string[]>;
  review: ReviewItem[];
}

export const emptyTxLog = (): TxLog => ({ seq: 0, txs: [], userSet: {}, review: [] });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v !== '';
const dateOk = (v: unknown): v is ISODate => isValidISODate(v);

function loadOp(v: unknown): OpRecord | undefined {
  if (!isObj(v) || !str(v.opId) || !str(v.playerId) || !TX_KINDS.includes(v.kind as TxKind) || !dateOk(v.date)) return undefined;
  const span = isObj(v.span) && dateOk(v.span.from) ? { from: v.span.from, to: dateOk(v.span.to) ? v.span.to : null } : { from: v.date, to: null };
  const generated: GeneratedSeat[] = [];
  for (const g of Array.isArray(v.generated) ? v.generated : []) {
    if (!isObj(g) || !dateOk(g.date) || !str(g.seat) || !str(g.removed)) continue;
    generated.push({ date: g.date, seat: g.seat, removed: g.removed, filled: str(g.filled) ? g.filled : null, ...(g.userSet === true ? { userSet: true as const } : {}) });
  }
  return {
    opId: v.opId,
    kind: v.kind as TxKind,
    playerId: v.playerId,
    date: v.date,
    eventIds: (Array.isArray(v.eventIds) ? v.eventIds : []).filter(str),
    span,
    generated,
    ...(v.createdEntry === true ? { createdEntry: true as const } : {}),
    frozen: (Array.isArray(v.frozen) ? v.frozen : []).filter(dateOk),
  };
}

/** Tolerant load: a malformed piece is skipped, the rest is kept; anything unreadable is an empty log. */
export function loadTxLog(v: unknown): TxLog {
  if (!isObj(v)) return emptyTxLog();
  const txs: TxRecord[] = [];
  for (const t of Array.isArray(v.txs) ? v.txs : []) {
    if (!isObj(t) || !str(t.txId)) continue;
    const ops = (Array.isArray(t.ops) ? t.ops : []).map(loadOp).filter((o): o is OpRecord => !!o);
    if (ops.length) txs.push({ txId: t.txId, ops });
  }
  const userSet: Record<ISODate, string[]> = {};
  if (isObj(v.userSet)) for (const [d, seats] of Object.entries(v.userSet)) if (dateOk(d) && Array.isArray(seats)) userSet[d] = [...new Set(seats.filter(str))];
  const review: ReviewItem[] = [];
  for (const r of Array.isArray(v.review) ? v.review : []) {
    if (isObj(r) && dateOk(r.date) && str(r.seat) && str(r.playerId) && str(r.txId) && str(r.opId)) review.push({ date: r.date, seat: r.seat, playerId: r.playerId, txId: r.txId, opId: r.opId });
  }
  const seqs = txs.map((t) => Number(/^t(\d+)$/.exec(t.txId)?.[1] ?? 0));
  const seq = typeof v.seq === 'number' && Number.isInteger(v.seq) && v.seq >= 0 ? v.seq : 0;
  return { seq: Math.max(seq, ...seqs, 0), txs, userSet, review };
}

/** The seats of a date the user chose. Setting a date's seats replaces its marker list; an empty list removes it. Pure. */
export function withUserSet(log: TxLog, date: ISODate, seats: readonly string[]): TxLog {
  const userSet = { ...log.userSet };
  if (seats.length) userSet[date] = [...new Set(seats)];
  else delete userSet[date];
  return { ...log, userSet };
}

/** Forget the user-set markers (and the review flags) of the given dates (all dates when none given): a deliberate reset of those lineups. */
export function clearUserSet(log: TxLog, dates?: readonly ISODate[]): TxLog {
  if (!dates) return { ...log, userSet: {}, review: [] };
  const drop = new Set(dates);
  const userSet = Object.fromEntries(Object.entries(log.userSet).filter(([d]) => !drop.has(d)));
  return { ...log, userSet, review: log.review.filter((r) => !drop.has(r.date)) };
}

/** Rewrite one player id everywhere in the log (an id that now resolves under another). */
export function renameLogPlayer(log: TxLog, from: string, to: string): TxLog {
  if (from === to) return log;
  const m = (id: string) => (id === from ? to : id);
  const uses = JSON.stringify(log).includes(JSON.stringify(from));
  if (!uses) return log;
  return {
    ...log,
    txs: log.txs.map((t) => ({
      ...t,
      ops: t.ops.map((o) => ({ ...o, playerId: m(o.playerId), generated: o.generated.map((g) => ({ ...g, removed: m(g.removed), filled: g.filled === null ? null : m(g.filled) })) })),
    })),
    review: log.review.map((r) => ({ ...r, playerId: m(r.playerId) })),
  };
}
