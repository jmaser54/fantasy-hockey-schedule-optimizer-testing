import { afterEach, describe, expect, it } from 'vitest';
import { deserialize, initialState, planInputsOf, reducer, serialize, type AppState } from '../state/appState.ts';
import { planFor, routeRosterAction, type RouteEnv } from '../state/rosterRouting.ts';
import { expandSeats, type DayOverride, type LineupPlayer, optimizeDay } from './optimizer.ts';
import { checkPlan, fillVacantSeats, planRosterTransaction, type PlanEnv, type TransactionPlan, type TransactionRequest } from './rosterTransactions.ts';
import { entriesOn, statusOn } from './rosterTimeline.ts';
import { loadTxLog } from './txLog.ts';
import { player, sched, slots } from './testUtils.ts';
import type { Player, Position } from './types.ts';

const TODAY = '2027-03-03';
const DAYS = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05', '2027-03-06', '2027-03-07'];
const SLOTS = slots({ C: [2, ['C']], U: ['C', 'LW', 'RW', 'D'] });
const seats = expandSeats(SLOTS);
const [C0, C1, U0] = seats.map((s) => s.key) as [string, string, string];
const TEAMS: Record<string, string> = { a: 'AAA', b: 'BBB', c: 'CCC', d: 'DDD', e: 'EEE', f: 'FFF' };
const schedule = sched(DAYS.flatMap((d) => Object.values(TEAMS).map((t, i) => [d, t, `OPP${i}`] as [string, string, string])));
const dir = new Map<string, Player>(Object.entries(TEAMS).map(([id, team]) => [id, { ...player(id, team, ['C' as Position]) } as unknown as Player]));
const healthy = new Map(dir);
/** Fantasy IR needs an explicit injury designation (injuryIrEligibility.test.ts covers the rule): these tests are about IR limits, lineups and timelines, so their players are marked OUT where they move to IR. */
const injure = (...ids: string[]) => ids.forEach((id) => dir.set(id, { ...dir.get(id)!, injuryStatus: 'OUT' }));
afterEach(() => healthy.forEach((p, id) => dir.set(id, p)));
const env: RouteEnv = { today: TODAY, schedule, slots: SLOTS, resolve: (id) => dir.get(id) };
const planEnv: PlanEnv = env;
const lineup = (o: Record<string, string | null>): DayOverride => ({ start: [], sit: [], lineup: o });
const BASE_LINEUP = { [C0]: 'a', [C1]: 'b', [U0]: 'c' };

/** Roster a, b, c, d (rosterSize 4, 1 IR slot) with an exact lineup a/b/c on every day: d is the only bench player. */
function mk(over: Partial<AppState> = {}, lineups = true): AppState {
  const s = initialState();
  return {
    ...s,
    league: { rosterSize: 4, irSlots: 1, slots: SLOTS },
    roster: ['a', 'b', 'c', 'd'].map((playerId) => ({ playerId, onIr: false })),
    manual: lineups ? Object.fromEntries(DAYS.map((d) => [d, lineup(BASE_LINEUP)])) : {},
    ...over,
  };
}
const plan = (s: AppState, req: TransactionRequest, side: 'me' | 'opponent' = 'me', e: RouteEnv = env) => planFor(s, side, e, req);
const commit = (s: AppState, p: TransactionPlan, today = TODAY) => reducer(s, { type: 'rosterTransaction', plan: p, today });
const run = (s: AppState, req: TransactionRequest, e: RouteEnv = env) => {
  const p = plan(s, req, 'me', e);
  expect(p.errors).toEqual([]);
  const next = commit(s, p, e.today);
  expect(next).not.toBe(s);
  return { p, next };
};
const op = (kind: 'add' | 'drop' | 'toIr' | 'activate', playerId: string, date: string) => ({ kind, playerId, date });
const apply = (...ops: ReturnType<typeof op>[]): TransactionRequest => ({ type: 'apply', ops });
const seat = (s: AppState, date: string, key: string) => s.manual[date]?.lineup?.[key];

describe('planner: transaction types and effective dates', () => {
  it('a rostered player who is no longer in the player data can be dropped, also through the routed X, but not moved to IR (2027-01-01)', () => {
    const s = mk({ roster: [...mk().roster.slice(0, 3), { playerId: 'zzz', onIr: false }] });
    const dated = run(s, apply(op('drop', 'a', TODAY))).next;
    expect(plan(dated, apply(op('toIr', 'zzz', TODAY))).errors[0]!.code).toBe('unknown-player');
    const routed = routeRosterAction(dated, { type: 'removePlayer', id: 'zzz' }, env)!;
    expect(routed).toHaveLength(1);
    const next = reducer(dated, { ...routed[0]!, today: TODAY } as never);
    expect(entriesOn(next.roster, next.rosterEvents, TODAY).map((e) => e.playerId)).toEqual(['b', 'c']);
  });
  it('a drop effective today empties the seat from today on and fills it with the bench player; earlier days are untouched', () => {
    const { p, next } = run(mk(), apply(op('drop', 'a', TODAY)));
    expect(p.status).toBe('now');
    expect(p.valid).toBe(true);
    for (const d of DAYS.filter((x) => x >= TODAY)) expect(seat(next, d, C0)).toBe('d');
    for (const d of DAYS.filter((x) => x < TODAY)) expect(seat(next, d, C0)).toBe('a');
    expect(p.lineupChanges.filter((c) => c.kind === 'fill').map((c) => c.date)).toEqual(DAYS.filter((x) => x >= TODAY));
    expect(statusOn(next.rosterEvents, next.roster[0], 'a', '2027-03-02')).toBe('active');
    expect(statusOn(next.rosterEvents, next.roster[0], 'a', TODAY)).toBe('out');
    expect(next.roster.some((e) => e.playerId === 'a')).toBe(true); // a drop is an event, never a deletion
  });
  it('a future-dated drop is scheduled: it applies on its date and today is untouched', () => {
    const { p, next } = run(mk(), apply(op('drop', 'a', '2027-03-05')));
    expect(p.status).toBe('scheduled');
    expect(p.whatChanges.later.length).toBe(1);
    expect(seat(next, TODAY, C0)).toBe('a');
    expect(seat(next, '2027-03-04', C0)).toBe('a');
    expect(seat(next, '2027-03-05', C0)).toBe('d');
    // On the effective date it is simply the roster: no job ran, the roster on each date is a function of the events.
    expect(entriesOn(next.roster, next.rosterEvents, '2027-03-04').some((e) => e.playerId === 'a')).toBe(true);
    expect(entriesOn(next.roster, next.rosterEvents, '2027-03-05').some((e) => e.playerId === 'a')).toBe(false);
  });
  it('a historical drop empties the past seat WITHOUT replacement and flags it; today and later are filled', () => {
    const { p, next } = run(mk(), apply(op('drop', 'a', '2027-03-02')));
    expect(p.status).toBe('historical');
    expect(seat(next, '2027-03-01', C0)).toBe('a');
    expect(seat(next, '2027-03-02', C0)).toBeNull(); // never auto-filled
    expect(seat(next, TODAY, C0)).toBe('d');
    expect(p.review).toEqual([{ date: '2027-03-02', seat: C0, playerId: 'a', txId: 't1', opId: 't1.0' }]);
    expect(next.txLog.review).toEqual(p.review);
    expect(p.rescoring).toMatch(/never rewritten/);
  });
  it('a historical add does not insert the player into a past lineup (an automatic past day is saved as it was)', () => {
    const e = { playerId: 'e', onIr: false, preferred: true };
    const s = mk({ league: { rosterSize: 5, irSlots: 1, slots: SLOTS }, roster: [...mk().roster, e], rosterEvents: [{ playerId: 'e', date: '2027-03-06', status: 'active' }] }, false);
    const { p, next } = run(s, apply(op('add', 'e', '2027-03-01')));
    expect(p.status).toBe('historical');
    expect(p.advisories.join(' ')).toMatch(/lineups already played/);
    const frozen = next.txLog.txs[0]!.ops[0]!.frozen;
    expect(frozen).toEqual(['2027-03-01', '2027-03-02']);
    for (const d of frozen) expect(Object.values(next.manual[d]!.lineup!)).not.toContain('e');
    // Today onward the automatic day uses him (a current addition applies).
    const day = optimizeDay(TODAY, entriesOn(next.roster, next.rosterEvents, TODAY).map((x) => ({ ...dir.get(x.playerId)!, onIr: x.onIr, ...(x.preferred ? { preferred: true } : {}) }) as never), seats, schedule, undefined);
    expect(day.seats.some((x) => x.playerId === 'e')).toBe(true);
  });
  it('moves to IR and activates from IR: an IR player leaves the lineup; activating applies from its date', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const { next: ir } = run(mk(), apply(op('toIr', 'a', TODAY)));
    expect(statusOn(ir.rosterEvents, ir.roster[0], 'a', TODAY)).toBe('ir');
    expect(seat(ir, TODAY, C0)).toBe('d');
    const back = run(ir, apply(op('activate', 'a', '2027-03-05')));
    expect(statusOn(back.next.rosterEvents, back.next.roster[0], 'a', '2027-03-04')).toBe('ir');
    expect(statusOn(back.next.rosterEvents, back.next.roster[0], 'a', '2027-03-05')).toBe('active');
    expect(seat(back.next, '2027-03-05', C0)).toBe('d'); // activation does not displace anyone
  });
  it('rejects operations that do not fit the status on the date, naming why', () => {
    const s = mk();
    expect(plan(s, apply(op('add', 'a', TODAY))).errors[0]!.code).toBe('already-rostered');
    expect(plan(s, apply(op('activate', 'a', TODAY))).errors[0]!.code).toBe('not-on-ir');
    expect(plan(s, apply(op('toIr', 'zzz', TODAY))).errors[0]!.code).toBe('unknown-player');
    const dropped = run(s, apply(op('drop', 'a', TODAY))).next;
    expect(plan(dropped, apply(op('drop', 'a', TODAY))).errors[0]!.code).toBe('not-rostered');
    expect(plan(s, apply(op('add', 'zzz', TODAY))).errors[0]!.code).toBe('unknown-player');
    expect(plan(s, apply(op('drop', 'zzz', TODAY))).errors[0]!.code).toBe('not-rostered'); // not on the roster, so nothing to drop
    expect(plan(dropped, apply(op('toIr', 'a', TODAY))).errors[0]!.code).toBe('not-active');
    expect(plan(s, apply(op('drop', 'a', TODAY), op('toIr', 'a', TODAY))).errors[0]!.code).toBe('duplicate-op');
    expect(plan(s, { type: 'apply', ops: [] }).errors[0]!.code).toBe('empty');
    expect(plan(s, apply(op('drop', 'a', 'soon'))).errors[0]!.code).toBe('bad-date');
  });
  it('same-day event order: a drop and a re-add on one date end with the later one in force', () => {
    const dropped = run(mk(), apply(op('drop', 'a', '2027-03-04'))).next;
    const re = run(dropped, apply(op('add', 'a', '2027-03-04'))).next;
    expect(statusOn(re.rosterEvents, re.roster[0], 'a', '2027-03-04')).toBe('active');
    expect(statusOn(re.rosterEvents, re.roster[0], 'a', '2027-03-03')).toBe('active');
  });
});

describe('planner: roster and IR limits', () => {
  it('blocks an add over the roster limit and offers drop and IR alternatives; add + drop in one transaction is valid', () => {
    const s = mk();
    const p = plan(s, apply(op('add', 'e', TODAY)));
    expect(p.valid).toBe(false);
    expect(p.errors[0]!.code).toBe('over-roster');
    expect(p.alternatives.drop).toEqual(['a', 'b', 'c', 'd']);
    expect(p.alternatives.ir).toEqual(['a', 'b', 'c', 'd']); // one IR slot is free
    expect(commit(s, p)).toBe(s);
    const swap = plan(s, apply(op('add', 'e', TODAY), op('drop', 'd', TODAY)));
    expect(swap.valid).toBe(true);
    expect(swap.counts.find((r) => r.date === TODAY)!.after).toEqual({ active: 4, ir: 0 });
  });
  it('a move to IR frees a roster spot; IR slots are enforced', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const s = mk();
    expect(plan(s, apply(op('toIr', 'a', TODAY), op('add', 'e', TODAY))).valid).toBe(true);
    const two = plan(s, apply(op('toIr', 'a', TODAY), op('toIr', 'b', TODAY)));
    expect(two.errors.map((e) => e.code)).toEqual(['over-ir']);
    const soft = plan(s, { type: 'apply', ops: [op('toIr', 'a', TODAY), op('toIr', 'b', TODAY)], enforceLimits: false });
    expect(soft.valid).toBe(true);
    expect(soft.warnings.map((e) => e.code)).toEqual(['over-ir']);
  });
  it('limits are checked on every later scheduled event date too', () => {
    const s = mk({
      league: { rosterSize: 4, irSlots: 1, slots: SLOTS },
      roster: ['a', 'b', 'c', 'd'].map((playerId) => ({ playerId, onIr: false })),
      rosterEvents: [{ playerId: 'd', date: '2027-03-06', status: 'active' }],
    });
    // d is not on the roster until 03-06: three active today, so an add today fits today but not on 03-06.
    const p = plan(s, apply(op('add', 'f', TODAY)));
    expect(p.counts.find((r) => r.date === TODAY)!.after.active).toBe(4);
    expect(p.errors[0]).toMatchObject({ code: 'over-roster', date: '2027-03-06' });
  });
  it('a roster an import left over the limit may still drop or swap, never add', () => {
    const s = mk({ league: { rosterSize: 3, irSlots: 1, slots: SLOTS } }); // 4 active, limit 3
    expect(plan(s, apply(op('drop', 'd', TODAY))).valid).toBe(true);
    expect(plan(s, apply(op('add', 'e', TODAY), op('drop', 'd', TODAY))).valid).toBe(true); // not worse
    expect(plan(s, apply(op('add', 'e', TODAY))).errors[0]!.code).toBe('over-roster');
  });
  it('a blank league (no limits set) never blocks', () => {
    const s = mk({ league: { rosterSize: NaN, irSlots: NaN, slots: SLOTS } });
    expect(plan(s, apply(op('add', 'e', TODAY))).valid).toBe(true);
  });
});

describe('planner: deterministic vacancy repair', () => {
  const members: LineupPlayer[] = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ ...player(id, TEAMS[id]!, ['C']) }));
  it('fills by ★ first, then book order, and is identical on every run', () => {
    const lu = { [C0]: null, [C1]: 'b', [U0]: 'c' };
    const plain = fillVacantSeats(TODAY, lu, [C0], members, seats, schedule);
    expect(plain).toEqual({ [C0]: 'a' });
    const starred = members.map((m) => (m.id === 'e' ? { ...m, preferred: true } : m));
    expect(fillVacantSeats(TODAY, lu, [C0], starred, seats, schedule)).toEqual({ [C0]: 'e' });
    for (let i = 0; i < 20; i++) expect(fillVacantSeats(TODAY, lu, [C0], starred, seats, schedule)).toEqual({ [C0]: 'e' });
  });
  it('fills only with members who have a game, are not seated, and fit the seat; two vacancies take two players by maximum matching', () => {
    const noGame: LineupPlayer[] = [...members.slice(0, 3), { ...members[3]!, team: 'NOGAME' }];
    expect(fillVacantSeats(TODAY, { [C0]: null, [C1]: 'b', [U0]: 'c' }, [C0], noGame, seats, schedule)).toEqual({ [C0]: 'a' });
    const two = fillVacantSeats(TODAY, { [C0]: null, [C1]: null, [U0]: 'c' }, [C0, C1], members, seats, schedule);
    expect(Object.values(two).sort()).toEqual(['a', 'b']);
    expect(fillVacantSeats(TODAY, { [C0]: null, [C1]: null, [U0]: 'c' }, [C0, C1], members, seats, schedule)).toEqual(two);
    expect(fillVacantSeats(TODAY, { [C0]: null, [C1]: 'b', [U0]: 'c' }, [C0], [], seats, schedule)).toEqual({});
  });
  it('a plan that fills nothing leaves the seat empty (no eligible bench player)', () => {
    const s = mk({ roster: ['a', 'b', 'c'].map((playerId) => ({ playerId, onIr: false })) });
    const { next } = run(s, apply(op('drop', 'a', TODAY)));
    expect(seat(next, TODAY, C0)).toBeNull();
  });
});

describe('transaction edits and deletions, provenance and user-set seats', () => {
  /** Drop a on 03-03 (today), re-add a on 03-06 (scheduled). Generated: d in C0 on 03-03..03-07 by t1.0. */
  function dropThenReadd() {
    const first = run(mk(), apply(op('drop', 'a', TODAY))).next;
    return run(first, apply(op('add', 'a', '2027-03-06'))).next;
  }
  it('records one operation per player with its own span and the seats it changed', () => {
    const s = dropThenReadd();
    const [t1, t2] = s.txLog.txs;
    expect(t1!.ops[0]).toMatchObject({ opId: 't1.0', kind: 'drop', playerId: 'a', date: TODAY });
    expect(t1!.ops[0]!.generated.map((g) => g.date)).toEqual(DAYS.filter((d) => d >= TODAY)); // generated before the re-add existed
    expect(t1!.ops[0]!.generated.every((g) => g.removed === 'a' && g.filled === 'd')).toBe(true);
    expect(t2!.ops[0]).toMatchObject({ opId: 't2.0', kind: 'add', date: '2027-03-06', generated: [] });
    expect(s.rosterEvents.every((e) => e.date === null || (e.id && e.txId))).toBe(true); // stable event ids
  });
  it('deleting the drop restores untouched generated seats, keeps a seat the user chose, and leaves the later re-add independent', () => {
    let s = dropThenReadd();
    // The user puts a back into 03-06 by hand (C0) after the re-add: that seat is theirs.
    s = reducer(s, { type: 'setManual', date: '2027-03-06', override: lineup({ [C0]: 'a', [C1]: 'b', [U0]: 'c' }), seats: [C0] });
    expect(s.txLog.userSet['2027-03-06']).toContain(C0);
    const p = plan(s, { type: 'delete', txId: 't1' });
    expect(p.valid).toBe(true);
    const next = commit(s, p);
    for (const d of ['2027-03-03', '2027-03-04', '2027-03-05', '2027-03-07']) expect(seat(next, d, C0)).toBe('a'); // restored
    expect(seat(next, '2027-03-06', C0)).toBe('a');
    expect(p.lineupChanges.find((c) => c.date === '2027-03-06' && c.kind === 'keep')!.note).toMatch(/You chose/);
    expect(next.txLog.txs.map((t) => t.txId)).toEqual(['t2']); // the re-add's record is untouched
    expect(next.txLog.txs[0]).toEqual(s.txLog.txs[1]);
    expect(p.advisories.join(' ')).toMatch(/no longer changes anything/); // the now-redundant re-add is kept and reported
    expect(next.rosterEvents.some((e) => e.txId === 't2')).toBe(true);
  });
  it('a seat the user set to a DIFFERENT player than the generated one is kept', () => {
    let s = run(mk(), apply(op('drop', 'a', TODAY))).next;
    s = reducer(s, { type: 'setManual', date: '2027-03-04', override: lineup({ [C0]: 'c', [C1]: 'b', [U0]: 'd' }) });
    const next = commit(s, plan(s, { type: 'delete', txId: 't1' }));
    expect(seat(next, '2027-03-04', C0)).toBe('c');
    expect(seat(next, '2027-03-04', U0)).toBe('d');
    expect(seat(next, '2027-03-05', C0)).toBe('a'); // untouched generated seat restored
  });
  it('a seat the user chose that EQUALS the generated replacement stays protected; an identical untouched generated seat is released', () => {
    let s = run(mk(), apply(op('drop', 'a', TODAY))).next;
    s = reducer(s, { type: 'setManual', date: '2027-03-04', override: lineup({ [C0]: 'd', [C1]: 'b', [U0]: 'c' }), seats: [C0] });
    const p = plan(s, { type: 'delete', txId: 't1' });
    const next = commit(s, p);
    expect(seat(next, '2027-03-04', C0)).toBe('d'); // the user chose d there: kept even though the planner also put d there
    expect(seat(next, '2027-03-05', C0)).toBe('a'); // never touched: released
    expect(p.lineupChanges.some((c) => c.date === '2027-03-04' && c.kind === 'keep')).toBe(true);
    // Without the explicit mark an identical re-save is not a choice (nothing changed in that seat).
    let t = run(mk(), apply(op('drop', 'a', TODAY))).next;
    t = reducer(t, { type: 'setManual', date: '2027-03-04', override: lineup({ [C0]: 'd', [C1]: 'b', [U0]: 'c' }) });
    expect(t.txLog.userSet['2027-03-04']).toBeUndefined();
  });
  it('user-set markers change only through lineup operations: resetting a day clears them, clearing lineups clears them, planner reconstruction does not', () => {
    let s = mk();
    s = reducer(s, { type: 'setManual', date: '2027-03-04', override: lineup({ [C0]: 'b', [C1]: 'a', [U0]: 'c' }) });
    expect(s.txLog.userSet['2027-03-04']).toEqual([C0, C1]);
    s = commit(s, plan(s, apply(op('drop', 'd', TODAY)))); // d is on the bench everywhere: only events and the log change
    expect(s.txLog.userSet['2027-03-04']).toEqual([C0, C1]);
    expect(reducer(s, { type: 'setManual', date: '2027-03-04', override: null }).txLog.userSet['2027-03-04']).toBeUndefined();
    expect(reducer(s, { type: 'clearManual', dates: ['2027-03-04'] }).txLog.userSet['2027-03-04']).toBeUndefined();
    expect(reducer(s, { type: 'clearManual' }).txLog.userSet).toEqual({});
  });
  it('a drop overrides the seat a user chose, and deleting the drop gives the user-set mark back', () => {
    let s = mk();
    s = reducer(s, { type: 'setManual', date: '2027-03-04', override: lineup(BASE_LINEUP), seats: [C0] });
    s = commit(s, plan(s, apply(op('drop', 'a', TODAY))));
    expect(seat(s, '2027-03-04', C0)).toBe('d');
    expect(s.txLog.userSet['2027-03-04'] ?? []).not.toContain(C0);
    s = commit(s, plan(s, { type: 'delete', txId: 't1' }));
    expect(seat(s, '2027-03-04', C0)).toBe('a');
    expect(s.txLog.userSet['2027-03-04']).toContain(C0);
  });
  it('editing the date moves what is generated: earlier seats are restored, the new span is refilled, and a user-set seat stays', () => {
    let s = run(mk(), apply(op('drop', 'a', TODAY))).next;
    s = reducer(s, { type: 'setManual', date: '2027-03-05', override: lineup({ [C0]: 'c', [C1]: 'b', [U0]: 'd' }) });
    const p = plan(s, { type: 'edit', txId: 't1', opId: 't1.0', patch: { date: '2027-03-04' } });
    const next = commit(s, p);
    expect(seat(next, TODAY, C0)).toBe('a'); // no longer dropped yet
    expect(seat(next, '2027-03-04', C0)).toBe('d'); // dropped from the 4th
    expect(seat(next, '2027-03-05', C0)).toBe('c'); // the user's seat
    expect(seat(next, '2027-03-06', C0)).toBe('d');
    expect(next.txLog.txs[0]!.ops[0]).toMatchObject({ opId: 't1.0', date: '2027-03-04' });
    expect(next.txLog.txs[0]!.ops[0]!.generated.every((g) => g.date >= '2027-03-04')).toBe(true);
    expect(statusOn(next.rosterEvents, next.roster[0], 'a', TODAY)).toBe('active');
  });
  it('edits a drop into an IR move (kind change) and rejects an edit that changes nothing', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const s = run(mk(), apply(op('drop', 'a', TODAY))).next;
    const next = commit(s, plan(s, { type: 'edit', txId: 't1', opId: 't1.0', patch: { kind: 'toIr' } }));
    expect(statusOn(next.rosterEvents, next.roster[0], 'a', TODAY)).toBe('ir');
    expect(seat(next, TODAY, C0)).toBe('d');
    expect(plan(s, { type: 'edit', txId: 't1', opId: 't1.0', patch: { kind: 'drop' } }).valid).toBe(false);
    expect(plan(s, { type: 'edit', txId: 'nope', opId: 'x', patch: { date: TODAY } }).errors[0]!.code).toBe('no-such-transaction');
  });
  it('an event from before Batch 2 has no id and cannot be edited, but still counts', () => {
    const s = mk({ rosterEvents: [{ playerId: 'a', date: null, status: 'active' }, { playerId: 'a', date: TODAY, status: 'out' }] });
    expect(statusOn(s.rosterEvents, s.roster[0], 'a', TODAY)).toBe('out');
    expect(plan(s, { type: 'delete', txId: 't1' }).errors[0]!.code).toBe('no-such-transaction');
  });
  it('without lineup provenance an exact lineup is never modified by deleting or editing a transaction', () => {
    let s = run(mk({}, false), apply(op('drop', 'a', TODAY))).next; // no exact lineups at all
    s = reducer(s, { type: 'setManual', date: '2027-03-05', override: lineup({ [C0]: 'b', [C1]: 'c', [U0]: 'd' }) });
    const next = commit(s, plan(s, { type: 'delete', txId: 't1' }));
    expect(next.manual).toEqual(s.manual);
  });
});

describe('multi-operation transactions', () => {
  /** A trade: drop a and b, add e, one transaction. d is the bench; e a new player. */
  const trade = apply(op('drop', 'a', TODAY), op('drop', 'b', TODAY), op('add', 'e', TODAY));
  it('attributes every seat change to the operation that made it', () => {
    const { p, next } = run(mk({ league: { rosterSize: 4, irSlots: 1, slots: SLOTS } }), trade);
    expect(p.ops.map((o) => o.opId)).toEqual(['t1.0', 't1.1', 't1.2']);
    const [o0, o1, o2] = next.txLog.txs[0]!.ops;
    expect(o0!.generated.every((g) => g.removed === 'a')).toBe(true);
    expect(o1!.generated.every((g) => g.removed === 'b')).toBe(true);
    expect(o2!.generated).toEqual([]);
    expect([seat(next, TODAY, C0), seat(next, TODAY, C1)].sort()).toEqual(['d', 'e']); // the bench player and the new one fill both
    expect(next.rosterEvents.filter((e) => e.txId === 't1' && e.date !== null).map((e) => e.id)).toEqual(['t1.0.e', 't1.1.e', 't1.2.e']);
  });
  it('deleting ONE operation reverses only its seats and leaves the others in place', () => {
    const { next } = run(mk(), trade);
    const only = commit(next, plan(next, { type: 'delete', txId: 't1', opId: 't1.1' })); // un-drop b
    expect(statusOn(only.rosterEvents, only.roster[1], 'b', TODAY)).toBe('active');
    expect(seat(only, TODAY, C1)).toBe('b');
    expect(seat(only, TODAY, C0)).toBe(seat(next, TODAY, C0)); // a's replacement untouched
    expect(only.txLog.txs[0]!.ops.map((o) => o.opId)).toEqual(['t1.0', 't1.2']);
  });
  it('deleting the whole transaction reverses all of it atomically', () => {
    const { next } = run(mk(), trade);
    const p = plan(next, { type: 'delete', txId: 't1' });
    const back = commit(next, p);
    for (const d of DAYS) expect(back.manual[d]!.lineup).toEqual(BASE_LINEUP);
    expect(back.txLog.txs).toEqual([]);
    expect(back.rosterEvents.filter((e) => e.date !== null)).toEqual([]);
  });
  it('editing one operation of a transaction leaves the others unchanged', () => {
    const { next } = run(mk(), trade);
    const p = plan(next, { type: 'edit', txId: 't1', opId: 't1.0', patch: { date: '2027-03-05' } });
    const after = commit(next, p);
    expect(seat(after, TODAY, C0)).toBe('a');
    expect(seat(after, '2027-03-05', C0)).not.toBe('a');
    expect(seat(after, TODAY, C1)).toBe(seat(next, TODAY, C1)); // b's replacement is untouched
    expect(after.txLog.txs[0]!.ops.find((o) => o.opId === 't1.1')).toEqual(next.txLog.txs[0]!.ops.find((o) => o.opId === 't1.1'));
  });
});

describe('opponent isolation and New Matchup', () => {
  const opp = (s: AppState): AppState => ({ ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: ['a', 'b', 'c', 'd'].map((playerId) => ({ playerId, onIr: false })), overrides: Object.fromEntries(DAYS.map((d) => [d, lineup(BASE_LINEUP)])) } } });
  it('the opponent has its own events, lineups and log; the user is untouched and no roster limit applies', () => {
    const s = opp(mk());
    const p = plan(s, apply(op('add', 'e', TODAY), op('drop', 'a', TODAY)), 'opponent');
    expect(p.side).toBe('opponent');
    const next = commit(s, p);
    expect(next.rosterEvents).toEqual([]);
    expect(next.manual).toBe(s.manual);
    expect(next.txLog).toEqual(s.txLog);
    expect(next.roster).toBe(s.roster);
    expect(next.matchup.opponent.events!.length).toBeGreaterThan(0);
    expect(next.matchup.opponent.overrides[TODAY]!.lineup![C0]).not.toBe('a');
    expect(next.matchup.opponent.txLog!.txs).toHaveLength(1);
    const big = plan(s, apply(...['e', 'f'].map((id) => op('add', id, TODAY))), 'opponent');
    expect(big.valid).toBe(false); // the league's roster size applies to the opponent's working roster too (2026-12-22)
    expect(big.errors.map((e) => e.code)).toContain('over-roster');
    expect(plan(s, { type: 'apply', ops: ['e', 'f'].map((id) => op('add', id, TODAY)), enforceLimits: false }, 'opponent').valid).toBe(true); // an import is warning-only
  });
  it('the planner\'s teams leave a departed player\'s seat empty from the date on; Games Optimizer\'s roster still refills it (owner request 2026-12-22)', () => {
    const s = opp(mk());
    for (const kind of ['drop', 'toIr'] as const) {
      injure('a');
      const p = plan(s, apply(op(kind, 'a', TODAY)), 'opponent');
      expect(p.errors).toEqual([]);
      const next = commit(s, p);
      for (const d of DAYS.filter((x) => x >= TODAY)) expect(next.matchup.opponent.overrides[d]!.lineup).toEqual({ ...BASE_LINEUP, [C0]: null });
      expect(p.lineupChanges.filter((c) => c.kind === 'fill')).toEqual([]);
      expect(seat(commit(s, plan(s, apply(op(kind, 'a', TODAY)))), TODAY, C0)).toBe('d');
    }
  });
  it('a user transaction never changes the opponent, and plans for one team are rejected on the other', () => {
    const s = opp(mk());
    const mine = plan(s, apply(op('drop', 'a', TODAY)));
    const next = commit(s, mine);
    expect(next.matchup.opponent).toBe(s.matchup.opponent);
    const theirs = plan(s, apply(op('drop', 'a', TODAY)), 'opponent');
    expect(checkPlan(planInputsOf(s, 'me', TODAY), theirs).ok).toBe(false);
  });
  it('New Matchup resets the opponent (roster, events, log) and keeps the user’s roster, events, lineups and log', () => {
    let s = opp(mk());
    s = commit(s, plan(s, apply(op('drop', 'a', TODAY)), 'opponent'));
    s = commit(s, plan(s, apply(op('drop', 'b', TODAY))));
    const fresh = reducer(s, { type: 'matchupNew' });
    expect(fresh.matchup.opponent).toEqual({ intervals: [], overrides: {}, roster: [] });
    expect(fresh.rosterEvents).toEqual(s.rosterEvents);
    expect(fresh.manual).toEqual(s.manual);
    expect(fresh.txLog).toEqual(s.txLog);
  });
  it('opponent seats the user chose are protected in the opponent’s own log', () => {
    let s = commit(opp(mk()), plan(opp(mk()), apply(op('drop', 'a', TODAY)), 'opponent'));
    s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: '2027-03-04', override: lineup({ [C0]: 'd', [C1]: 'b', [U0]: 'c' }), seats: [C0] });
    expect(s.matchup.opponent.txLog!.userSet['2027-03-04']).toContain(C0);
    expect(s.txLog.userSet).toEqual({});
    const back = commit(s, plan(s, { type: 'delete', txId: 't1' }, 'opponent'));
    expect(back.matchup.opponent.overrides['2027-03-04']!.lineup![C0]).toBe('d');
    expect(back.matchup.opponent.overrides['2027-03-05']!.lineup![C0]).toBe('a');
  });
});

describe('stale and invalid plans', () => {
  it('rejects a plan after the state moved (another transaction, a lineup edit), a new day, tampering, and an invalid plan', () => {
    const s = mk();
    const p = plan(s, apply(op('drop', 'a', TODAY)));
    const other = commit(s, plan(s, apply(op('drop', 'd', TODAY))));
    expect(commit(other, p)).toBe(other);
    const edited = reducer(s, { type: 'setManual', date: '2027-03-01', override: lineup({ [C0]: 'b', [C1]: 'a', [U0]: 'c' }) });
    expect(commit(edited, p)).toBe(edited);
    expect(commit(s, p, '2027-03-04')).toBe(s);
    expect(commit(s, { ...p, effects: { ...p.effects, events: [] } })).toBe(s);
    expect(commit(s, { ...p, request: apply(op('drop', 'b', TODAY)) })).toBe(s);
    expect(commit(s, { ...p, valid: false })).toBe(s);
    expect(commit(s, p)).not.toBe(s);
    const over = plan(s, apply(op('add', 'e', TODAY)));
    expect(commit(s, { ...over, valid: true })).toBe(s); // limits are re-checked at commit
  });
  it('a plan cannot be committed twice', () => {
    const s = mk();
    const p = plan(s, apply(op('drop', 'a', TODAY)));
    const once = commit(s, p);
    expect(commit(once, p)).toBe(once);
  });
});

describe('legacy compatibility and routing', () => {
  it('a save with no events is untouched by routing and by the planner’s absence', () => {
    const s = mk();
    expect(routeRosterAction(s, { type: 'removePlayer', id: 'a' }, env)).toBeNull();
    expect(routeRosterAction(s, { type: 'scenarioApply' }, env)).toBeNull();
    const legacy = reducer(s, { type: 'removePlayer', id: 'a' });
    expect(legacy.roster.map((e) => e.playerId)).toEqual(['b', 'c', 'd']); // legacy removal still deletes
  });
  const withTimeline = () => run(mk(), apply(op('drop', 'd', TODAY))).next;
  it('on a save with a timeline, Roster ✕, the IR select, the IR plan and Trade Lab apply become planner transactions', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const s = withTimeline();
    const rm = routeRosterAction(s, { type: 'removePlayer', id: 'a' }, env)!;
    expect(rm).toHaveLength(1);
    expect(rm[0]).toMatchObject({ type: 'rosterTransaction' });
    const after = rm.reduce((x, a) => reducer(x, { ...a, today: TODAY } as never), s);
    expect(seat(after, TODAY, C0)).toBeNull(); // d was dropped: nobody to fill
    expect(after.txLog.txs).toHaveLength(2);
    const ir = routeRosterAction(s, { type: 'updateEntry', id: 'a', patch: { onIr: true, preferred: true } }, env)!;
    expect(ir.map((a) => a.type)).toEqual(['rosterTransaction', 'updateEntry']); // the star edit still goes through, without the IR flag
    expect((ir[1] as { patch: object }).patch).toEqual({ preferred: true });
    expect(routeRosterAction(s, { type: 'applyIrChange', id: 'a', onIr: true, manual: {} }, env)![0]).toMatchObject({ type: 'rosterTransaction' });
    expect(routeRosterAction(s, { type: 'removePlayer', id: 'd' }, env)).toEqual([]); // already dropped: refused, nothing to do
    const withTrade = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: ['e'] } });
    const trade = routeRosterAction(withTrade, { type: 'scenarioApply' }, env)!;
    expect(trade).toHaveLength(1);
    const applied = reducer(withTrade, { ...(trade[0] as object), today: TODAY } as never);
    expect(applied.scenario).toEqual({ drops: [], adds: [] });
    expect(applied.tradeSim).toBeNull();
    expect(applied.txLog.txs.at(-1)!.ops.map((o) => o.kind)).toEqual(['drop', 'add']);
    expect(routeRosterAction(s, { type: 'addPlayers', source: 'import', ids: ['e'] }, env)).toBeNull(); // imports are never routed
    expect(routeRosterAction(s, { type: 'clearRoster' }, env)).toBeNull(); // a deliberate reset is not routed
    expect(routeRosterAction(s, { type: 'updateEntry', id: 'a', patch: { preferred: true } }, env)).toBeNull();
  });
  it('imports are warning-only: an import over the limit is accepted, a search addition of the same player is refused', () => {
    const s = mk();
    const imported = reducer(s, { type: 'addPlayers', source: 'import', ids: ['e', 'f'] });
    expect(imported.roster).toHaveLength(6);
    expect(plan(s, apply(op('add', 'e', TODAY))).valid).toBe(false);
  });
  it('the reducer fallback for legacy timeline actions keeps the history (no deletions) without lineup edits', () => {
    const s = withTimeline();
    const r = reducer(s, { type: 'removePlayer', id: 'a', date: TODAY });
    expect(r.roster).toHaveLength(4);
    expect(r.manual).toBe(s.manual);
  });
  it('loads old saves (no log) and tolerates a malformed log', () => {
    expect(loadTxLog(undefined)).toEqual({ seq: 0, txs: [], userSet: {}, review: [] });
    expect(loadTxLog({ seq: 'x', txs: [{ txId: 't3', ops: [{ nope: 1 }] }, 4], userSet: { '2027-03-01': [C0, 3], bad: [C0] }, review: [{ date: 'x' }] })).toEqual({ seq: 0, txs: [], userSet: { '2027-03-01': [C0] }, review: [] });
    const s = run(mk(), apply(op('drop', 'a', TODAY))).next;
    const round = JSON.parse(JSON.stringify(s));
    expect(loadTxLog(round.txLog)).toEqual(s.txLog);
  });
});

describe('planner outputs for the confirmation preview', () => {
  it('reports before/after counts, limits, what changes now and later, usable games and per-date changes', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const s = mk();
    const p = planRosterTransaction(planInputsOf(s, 'me', TODAY), planEnv, apply(op('drop', 'a', '2027-03-05'), op('toIr', 'b', TODAY)));
    expect(p.counts.map((r) => r.date)).toEqual([TODAY, '2027-03-05']);
    expect(p.counts[0]).toMatchObject({ before: { active: 4, ir: 0 }, after: { active: 3, ir: 1 }, limits: { roster: 4, ir: 1 } });
    expect(p.whatChanges.now).toHaveLength(1);
    expect(p.whatChanges.later).toHaveLength(1);
    expect(p.usable.dates).toBeGreaterThan(0);
    expect(p.lineupChanges.filter((c) => c.kind === 'remove').length).toBeGreaterThan(0);
    expect(p.basis).toBe(planRosterTransaction(planInputsOf(s, 'me', TODAY), planEnv, apply(op('drop', 'c', TODAY))).basis);
    expect(p.advisories.join(' ')).not.toMatch(/your decision/); // no advisory second-guessing a Move to IR (owner 2026-12-14)
  });
});

describe('stored entry flags', () => {
  it('keep the IR flag in step with the status today for readers of the stored book, and follow an undo', () => {
    injure('a', 'b', 'c', 'd', 'e', 'f');
    const { next } = run(mk(), apply(op('toIr', 'a', TODAY)));
    expect(next.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    const later = run(mk(), apply(op('toIr', 'a', '2027-03-05'))).next;
    expect(later.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false); // not on IR yet
    const back = commit(next, plan(next, { type: 'delete', txId: 't1' }));
    expect(back.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
  });
});

describe('later scheduled events stay independent', () => {
  it('an earlier drop is confined to its span: a seat the user set after a scheduled re-add is not overwritten', () => {
    // a is already scheduled out on 03-05 and back on 03-07; the user put a in the 03-07 lineup. A new drop on 03-03 governs 03-03 and 03-04 only.
    const s = mk({
      rosterEvents: [
        { playerId: 'a', date: null, status: 'active' },
        { playerId: 'a', date: '2027-03-05', status: 'out' },
        { playerId: 'a', date: '2027-03-07', status: 'active' },
      ],
    });
    const { p, next } = run(s, apply(op('drop', 'a', TODAY)));
    expect(p.ops[0]!.span).toEqual({ from: TODAY, to: '2027-03-05' });
    expect(seat(next, TODAY, C0)).toBe('d');
    expect(seat(next, '2027-03-04', C0)).toBe('d');
    for (const d of ['2027-03-05', '2027-03-06', '2027-03-07']) expect(next.manual[d]).toBe(s.manual[d]); // not touched at all
    expect(next.txLog.txs[0]!.ops[0]!.generated.map((g) => g.date)).toEqual([TODAY, '2027-03-04']);
  });
  it('correcting a flagged historical seat by hand clears its review flag and protects the seat', () => {
    let s = run(mk(), apply(op('drop', 'a', '2027-03-02'))).next;
    expect(s.txLog.review).toHaveLength(1);
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: lineup({ [C0]: 'd', [C1]: 'b', [U0]: 'c' }) });
    expect(s.txLog.review).toEqual([]);
    expect(s.txLog.userSet['2027-03-02']).toContain(C0);
    // Deleting the drop later leaves the user's correction alone.
    const back = commit(s, plan(s, { type: 'delete', txId: 't1' }));
    expect(seat(back, '2027-03-02', C0)).toBe('d');
    expect(seat(back, TODAY, C0)).toBe('a');
  });
  it('restoring a deleted historical drop returns the emptied past seat to its player', () => {
    const s = run(mk(), apply(op('drop', 'a', '2027-03-02'))).next;
    const back = commit(s, plan(s, { type: 'delete', txId: 't1' }));
    expect(seat(back, '2027-03-02', C0)).toBe('a');
    expect(back.txLog.review).toEqual([]);
  });
});

describe('persistence', () => {
  it('a save from before Batch 2 loads with an empty log and no opponent events', () => {
    const old = JSON.parse(serialize(mk()));
    delete old.txLog;
    const loaded = deserialize(JSON.stringify(old)).state;
    expect(loaded.txLog).toEqual({ seq: 0, txs: [], userSet: {}, review: [] });
    expect(loaded.matchup.opponent.events).toBeUndefined();
  });
  it('events, the log and the opponent’s own events and log survive a save and reload', () => {
    let s = mk();
    s = { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: [{ playerId: 'x', onIr: false }] } } };
    s = commit(s, plan(s, apply(op('drop', 'a', TODAY))));
    s = commit(s, plan(s, apply(op('drop', 'x', TODAY)), 'opponent'));
    s = reducer(s, { type: 'setManual', date: '2027-03-04', override: lineup({ [C0]: 'b', [C1]: 'd', [U0]: 'c' }), seats: [C0] });
    const back = deserialize(serialize(s)).state;
    expect(back.rosterEvents).toEqual(s.rosterEvents);
    expect(back.txLog).toEqual(s.txLog);
    expect(back.matchup.opponent.events).toEqual(s.matchup.opponent.events);
    expect(back.matchup.opponent.txLog).toEqual(s.matchup.opponent.txLog);
  });
});
