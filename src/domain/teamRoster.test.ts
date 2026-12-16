import { describe, expect, it } from 'vitest';
import { guidedRequest, otherErrors, refusedOnlyForFullRoster } from './guidedAdd.ts';
import { planRosterTransaction } from './rosterTransactions.ts';
import { ScheduleIndex } from './schedule.ts';
import { planTeamAdds, planTeamRoster, rosterAfterPlan, teamCounts, teamPlanInputs } from './teamRoster.ts';
import type { Player, RosterEntry } from './types.ts';

const TODAY = '2027-03-01';
const P = (id: string): Player => ({ id, name: `Player ${id}`, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', injuryStatus: 'OUT' }); // an explicit designation: IR needs one
const dir = new Map(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => [id, P(id)] as const));
const resolve = (id: string) => dir.get(id);
const league = (rosterSize: number, irSlots: number) => ({ rosterSize, irSlots });
const E = (playerId: string, onIr = false, extra: Partial<RosterEntry> = {}): RosterEntry => ({ playerId, onIr, ...extra });
const plan = (roster: RosterEntry[], l: ReturnType<typeof league>, ops: { kind: 'add' | 'drop' | 'toIr' | 'activate'; playerId: string }[]) =>
  planTeamRoster(roster, l, TODAY, resolve, { type: 'apply', ops: ops.map((o) => ({ ...o, date: TODAY })), enforceLimits: true });
const after = (roster: RosterEntry[], l: ReturnType<typeof league>, p: ReturnType<typeof plan>) => rosterAfterPlan(roster, l, TODAY, p);
const ids = (r: RosterEntry[] | null) => r?.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);

describe('an Opponent Team’s roster limits (the shared planner over a plain roster)', () => {
  const three = [E('a'), E('b'), E('c')];

  it('adds to a team that has room', () => {
    const p = plan([E('a'), E('b')], league(3, 1), [{ kind: 'add', playerId: 'c' }]);
    expect(p.valid).toBe(true);
    expect(ids(after([E('a'), E('b')], league(3, 1), p))).toEqual(['a', 'b', 'c']);
  });

  it('refuses an add to a full team, and only for the full roster (the one refusal the guided Add resolves)', () => {
    const p = plan(three, league(3, 1), [{ kind: 'add', playerId: 'd' }]);
    expect(p.valid).toBe(false);
    expect(p.errors.map((e) => e.code)).toEqual(['over-roster']);
    expect(refusedOnlyForFullRoster(p)).toBe(true);
    expect(p.alternatives.drop).toEqual(['a', 'b', 'c']); // who could make room
    expect(p.alternatives.ir).toEqual(['a', 'b', 'c']); // an IR slot is open
    expect(after(three, league(3, 1), p)).toBeNull(); // an invalid plan commits nothing
  });

  it('resolves a full roster by dropping a player: one transaction, the outgoing player frees the room', () => {
    const p = planTeamRoster(three, league(3, 1), TODAY, resolve, guidedRequest('d', { b: 'drop' }, TODAY));
    expect(p.valid).toBe(true);
    expect(ids(after(three, league(3, 1), p))).toEqual(['a', 'c', 'd']);
  });

  it('resolves a full roster by moving a player to IR when a slot is open', () => {
    const p = planTeamRoster(three, league(3, 1), TODAY, resolve, guidedRequest('d', { c: 'ir' }, TODAY));
    expect(p.valid).toBe(true);
    const r = after(three, league(3, 1), p)!;
    expect(ids(r)).toEqual(['a', 'b', 'c*', 'd']);
    expect(teamCounts(r)).toEqual({ active: 3, ir: 1 });
  });

  it('an IR slot never bypasses the active limit: a full active roster with an open IR slot still refuses the add, and the IR players do not count as active', () => {
    const withIr = [E('a'), E('b'), E('c'), E('d', true)];
    const p = plan(withIr, league(3, 2), [{ kind: 'add', playerId: 'e' }]);
    expect(refusedOnlyForFullRoster(p)).toBe(true);
    // IR players are outside the active limit: a team of 2 active + 1 IR has room for one more active player.
    const roomy = [E('a'), E('b'), E('d', true)];
    expect(plan(roomy, league(3, 1), [{ kind: 'add', playerId: 'e' }]).valid).toBe(true);
  });

  it('refuses a move to IR when no IR slot is available, naming the IR limit; an add cannot be resolved that way', () => {
    const full = [E('a'), E('b'), E('c'), E('d', true)];
    const toIr = plan(full, league(3, 1), [{ kind: 'toIr', playerId: 'a' }]);
    expect(toIr.valid).toBe(false);
    expect(toIr.errors.map((e) => e.code)).toEqual(['over-ir']);
    expect(toIr.errors[0]!.message).toMatch(/IR would have 2 players.*limit is 1/);
    const guided = planTeamRoster(full, league(3, 1), TODAY, resolve, guidedRequest('e', { a: 'ir' }, TODAY));
    expect(guided.valid).toBe(false);
    expect(guided.errors.some((e) => e.code === 'over-ir')).toBe(true);
    expect(planTeamRoster(three, league(3, 0), TODAY, resolve, guidedRequest('e', { a: 'ir' }, TODAY)).errors.some((e) => e.code === 'over-ir')).toBe(true); // a league with no IR slots
  });

  it('a player who cannot go to IR is refused with the reason: one already on IR, or one not on the team (the app has no injury-based IR eligibility)', () => {
    const roster = [E('a'), E('b', true)];
    const already = plan(roster, league(3, 2), [{ kind: 'toIr', playerId: 'b' }]);
    expect(already.errors.map((e) => e.code)).toEqual(['not-active']);
    const stranger = plan(roster, league(3, 2), [{ kind: 'toIr', playerId: 'f' }]);
    expect(stranger.valid).toBe(false);
    expect(stranger.errors[0]!.message).toBeTruthy();
    expect(plan(roster, league(3, 2), [{ kind: 'activate', playerId: 'a' }]).errors.map((e) => e.code)).toEqual(['not-on-ir']);
    expect(otherErrors(already)).toEqual(['Only an active player can move to IR.']);
  });

  it('several incoming players are validated together against the final roster', () => {
    const two = [E('a'), E('b')];
    expect(plan(two, league(3, 1), [{ kind: 'add', playerId: 'c' }, { kind: 'add', playerId: 'd' }]).valid).toBe(false); // 2 + 2 > 3
    expect(plan(two, league(4, 1), [{ kind: 'add', playerId: 'c' }, { kind: 'add', playerId: 'd' }]).valid).toBe(true);
    // Two incoming into a full roster need two outgoing: one drop is not enough, a drop and an IR move are.
    const oneDrop = plan(three, league(3, 1), [{ kind: 'drop', playerId: 'a' }, { kind: 'add', playerId: 'd' }, { kind: 'add', playerId: 'e' }]);
    expect(oneDrop.errors.map((e) => e.code)).toEqual(['over-roster']);
    const both = plan(three, league(3, 1), [{ kind: 'drop', playerId: 'a' }, { kind: 'toIr', playerId: 'b' }, { kind: 'add', playerId: 'd' }, { kind: 'add', playerId: 'e' }]);
    expect(both.valid).toBe(true);
    expect(ids(after(three, league(3, 1), both))).toEqual(['b*', 'c', 'd', 'e']);
  });

  it('outgoing players free active room, in either order of the operations, and the result is checked as a whole', () => {
    const a = plan(three, league(3, 1), [{ kind: 'add', playerId: 'd' }, { kind: 'drop', playerId: 'a' }]);
    const b = plan(three, league(3, 1), [{ kind: 'drop', playerId: 'a' }, { kind: 'add', playerId: 'd' }]);
    expect(a.valid && b.valid).toBe(true);
    expect(ids(after(three, league(3, 1), a))!.sort()).toEqual(ids(after(three, league(3, 1), b))!.sort());
    expect(plan(three, league(3, 1), [{ kind: 'drop', playerId: 'a' }, { kind: 'add', playerId: 'a' }]).errors[0]?.code).toBe('duplicate-op'); // one operation per player
  });

  it('a roster an earlier import left over the limit may still drop or swap, but never grow; its data is kept', () => {
    const over = [E('a', false, { preferred: true }), E('b'), E('c'), E('d')]; // 4 active, limit 3
    expect(plan(over, league(3, 1), [{ kind: 'add', playerId: 'e' }]).valid).toBe(false);
    const drop = plan(over, league(3, 1), [{ kind: 'drop', playerId: 'b' }]);
    expect(drop.valid).toBe(true);
    expect(after(over, league(3, 1), drop)![0]).toEqual(over[0]); // the star and every other entry field are untouched
    expect(plan(over, league(3, 1), [{ kind: 'drop', playerId: 'b' }, { kind: 'add', playerId: 'e' }]).valid).toBe(true); // a swap
  });

  it('a blank league limit (NaN) is no limit, as for My Team', () => {
    expect(plan(three, league(NaN, NaN), [{ kind: 'add', playerId: 'd' }]).valid).toBe(true);
  });

  it('the same limits and findings as My Team’s planner for the same roster', () => {
    const mine = planRosterTransaction({ ...teamPlanInputs(three, league(3, 1), TODAY), side: 'me' }, { schedule: new ScheduleIndex([]), slots: [], resolve }, { type: 'apply', ops: [{ kind: 'add', playerId: 'd', date: TODAY }] }).errors.map((e) => [e.code, e.message]);
    const team = plan(three, league(3, 1), [{ kind: 'add', playerId: 'd' }]).errors.map((e) => [e.code, e.message]);
    expect(team).toEqual(mine);
  });
});

describe('several players added at once (paste and import review)', () => {
  it('adds the players that fit, in order, as one validated transaction; the rest are never added', () => {
    const roster = [E('a'), E('b')];
    const request = (r: Parameters<typeof planTeamRoster>[4]) => planTeamRoster(roster, league(4, 1), TODAY, resolve, r);
    const r = planTeamAdds(roster, TODAY, request, ['c', 'd', 'e', 'a', 'c']);
    expect(r.added).toEqual(['c', 'd']);
    expect(r.refused).toEqual(['e']);
    expect(r.skipped).toEqual(['a']); // already on the team
    expect(ids(rosterAfterPlan(roster, league(4, 1), TODAY, r.plan!))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('a full team takes none, and a roomy one takes all', () => {
    const full = [E('a'), E('b')];
    expect(planTeamAdds(full, TODAY, (q) => planTeamRoster(full, league(2, 1), TODAY, resolve, q), ['c', 'd'])).toMatchObject({ plan: null, added: [], refused: ['c', 'd'] });
    expect(planTeamAdds([], TODAY, (q) => planTeamRoster([], league(5, 1), TODAY, resolve, q), ['a', 'b', 'c']).added).toEqual(['a', 'b', 'c']);
  });
});

describe('committing a plan', () => {
  const three = [E('a'), E('b'), E('c')];
  it('a plan made for another roster, another limit or another day is not committed', () => {
    const p = planTeamRoster([E('a')], league(3, 1), TODAY, resolve, { type: 'apply', ops: [{ kind: 'add', playerId: 'b', date: TODAY }] });
    expect(rosterAfterPlan([E('a')], league(3, 1), TODAY, p)).not.toBeNull();
    expect(rosterAfterPlan([E('a'), E('c')], league(3, 1), TODAY, p)).toBeNull(); // the roster moved
    expect(rosterAfterPlan([E('a')], league(2, 1), TODAY, p)).toBeNull(); // the limit changed
    expect(rosterAfterPlan([E('a')], league(3, 1), '2027-03-02', p)).toBeNull(); // another day
    const tampered = { ...p, effects: { ...p.effects, bookAdds: [E('z')] } };
    expect(rosterAfterPlan([E('a')], league(3, 1), TODAY, tampered)).toBeNull();
    expect(rosterAfterPlan(three, league(3, 1), TODAY, { ...p, valid: false })).toBeNull();
  });
  it('the plan is for a plain team, never for My Team or the Matchup Planner’s opponent', () => {
    expect(plan(three, league(3, 1), [{ kind: 'drop', playerId: 'a' }]).side).toBe('team');
  });
});
