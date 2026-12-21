import { describe, expect, it } from 'vitest';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor, type RouteEnv } from '../state/rosterRouting.ts';
import { guidedRequest, guidedSummary, irBlocked, refusedOnlyForFullRoster } from './guidedAdd.ts';
import { applyInjuries } from './injury.ts';
import { planTeamRoster, rosterAfterPlan } from './teamRoster.ts';
import { player, sched, slots } from './testUtils.ts';
import type { Player, Position, RosterEntry } from './types.ts';

// The guided Add's request with `activate` as the incoming operation: the same planner, one atomic transaction (activation + the user's drops / IR moves), judged on the FINAL roster.
const TODAY = '2027-03-03';
const SLOTS = slots({ C: [2, ['C']], U: ['C', 'LW', 'RW', 'D'] });
const IDS = ['a', 'b', 'c', 'd'];
const schedule = sched(['2027-03-03', '2027-03-04'].flatMap((d) => IDS.map((id, i) => [d, `T${id}`, `OPP${i}`] as [string, string, string])));
const reported: Record<string, string> = { a: 'OUT', b: 'OUT', c: 'DAY_TO_DAY', d: 'OUT' };
const dir = new Map(applyInjuries(IDS.map((id) => ({ ...player(id, `T${id}`, ['C' as Position]), ...(reported[id] ? { injuryStatus: reported[id] } : {}) }) as unknown as Player), {}).map((p) => [p.id, p]));
const resolve = (id: string) => dir.get(id);
const env: RouteEnv = { today: TODAY, schedule, slots: SLOTS, resolve };
const E = (playerId: string, onIr = false): RosterEntry => ({ playerId, onIr });
const league = (rosterSize: number, irSlots: number) => ({ rosterSize, irSlots });
/** Active a, c, d (full at 3), b on IR (the one IR slot is full). */
const roster = [E('a'), E('c'), E('d'), E('b', true)];
const act = (picks: Record<string, 'drop' | 'ir'>) => guidedRequest('b', picks, TODAY, 'activate');
const codes = (p: { errors: { code: string }[] }) => p.errors.map((e) => e.code);

describe('the activation request (planner, persistent Opponent Team roster)', () => {
  const plan = (picks: Record<string, 'drop' | 'ir'>, l = league(3, 1)) => planTeamRoster(roster, l, TODAY, resolve, act(picks));
  it('is refused only for the full active roster until the user chooses, and nothing is chosen for them', () => {
    const p = plan({});
    expect(refusedOnlyForFullRoster(p)).toBe(true);
    expect(rosterAfterPlan(roster, league(3, 1), TODAY, p)).toBeNull();
  });
  it('a Drop makes room: activation and drop are one transaction', () => {
    const p = plan({ d: 'drop' });
    expect(p.valid).toBe(true);
    expect(p.ops.map((o) => o.kind).sort()).toEqual(['activate', 'drop']);
    const after = rosterAfterPlan(roster, league(3, 1), TODAY, p)!;
    expect(after.map((e) => [e.playerId, e.onIr])).toEqual(expect.arrayContaining([['b', false], ['a', false]]));
    expect(after.find((e) => e.playerId === 'd')).toBeUndefined();
  });
  it('a Move to IR is allowed by the slot the activation frees (IR limit 1, full), and the final IR count respects the limit', () => {
    const p = plan({ a: 'ir' });
    expect(p.valid).toBe(true);
    const after = rosterAfterPlan(roster, league(3, 1), TODAY, p)!;
    expect(after.filter((e) => e.onIr).map((e) => e.playerId)).toEqual(['a']);
    expect(after.filter((e) => !e.onIr)).toHaveLength(3);
    expect(irBlocked((r) => planTeamRoster(roster, league(3, 1), TODAY, resolve, r), {}, 'a', TODAY, { kind: 'activate', playerId: 'b' })).toBe(false);
    expect(irBlocked((r) => planTeamRoster(roster, league(3, 1), TODAY, resolve, r), {}, 'a', TODAY)).toBe(true); // without the activation the slot would be taken
  });
  it('two Move to IR picks need two slots: the second is over the IR limit and the whole transaction is refused', () => {
    expect(codes(plan({ a: 'ir', d: 'ir' }))).toContain('over-ir');
  });
  it('an ineligible player cannot be moved to IR, whatever else is chosen', () => {
    expect(codes(plan({ c: 'ir' }))).toEqual(['not-ir-eligible']);
  });
  it('a combination that does not fit refuses everything (no partial update): the roster is unchanged', () => {
    const p = plan({ a: 'drop', d: 'drop', c: 'drop' }, league(3, 1)); // fits: three drops free three spots
    expect(p.valid).toBe(true);
    const bad = plan({ a: 'ir', d: 'ir' });
    expect(bad.valid).toBe(false);
    expect(rosterAfterPlan(roster, league(3, 1), TODAY, bad)).toBeNull();
  });
  it('a plan goes stale when the roster changed after it was made', () => {
    const p = plan({ d: 'drop' });
    const moved = roster.filter((e) => e.playerId !== 'a');
    expect(rosterAfterPlan(moved, league(3, 1), TODAY, p)).toBeNull();
  });
  it('with room, a plain Activate is valid with no choices (existing behaviour)', () => {
    expect(planTeamRoster(roster, league(4, 1), TODAY, resolve, act({})).valid).toBe(true);
  });
  it('the confirmation lists the activation first', () => {
    expect(guidedSummary('Bruno', { d: 'drop' }, (id) => id, 'Alpha', 'activate').lines).toEqual(['Activate Bruno', 'Drop d']);
  });
});

describe('the three contexts stay independent', () => {
  const base = (): AppState => {
    const s = initialState();
    return { ...s, league: { rosterSize: 3, irSlots: 1, slots: SLOTS }, roster: [...roster], matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: [...roster], overrides: {} } } };
  };
  it('My Team: the combined plan commits atomically; the Matchup roster and Opponent Teams are untouched', () => {
    let s = base();
    s = { ...s, opponents: [{ id: 't1', name: 'Alpha', roster: [...roster] }] };
    const plan = planFor(s, 'me', env, act({ d: 'drop' }));
    expect(plan.valid).toBe(true);
    const next = reducer(s, { type: 'rosterTransaction', plan, today: TODAY });
    expect(next.roster.find((e) => e.playerId === 'b')!.onIr).toBe(false);
    expect(next.matchup).toBe(s.matchup);
    expect(next.opponents).toBe(s.opponents);
  });
  it('Matchup hypothetical roster: the same request commits to it alone, and a stale plan is refused', () => {
    const s = base();
    const plan = planFor(s, 'opponent', env, act({ a: 'ir' }));
    expect(plan.valid).toBe(true); // the league's limits apply to its working roster (2026-12-22): the activation plus a Move to IR fits
    expect(refusedOnlyForFullRoster(planFor(s, 'opponent', env, act({})))).toBe(true); // a plain activation on a full roster is refused until the user chooses
    const plain = planFor(s, 'opponent', env, act({ d: 'drop' }));
    expect(plain.valid).toBe(true);
    const next = reducer(s, { type: 'rosterTransaction', plan: plain, today: TODAY });
    expect(next.matchup.opponent.roster.find((e) => e.playerId === 'b')!.onIr).toBe(false);
    expect(next.roster).toBe(s.roster);
    expect(reducer(next, { type: 'rosterTransaction', plan: plain, today: TODAY })).toBe(next); // already applied: stale
  });
  it('persistent Opponent Team: opponentTransaction commits it to that team alone', () => {
    let s = base();
    s = { ...s, opponents: [{ id: 't1', name: 'Alpha', roster: [...roster] }] };
    const team = s.opponents[0]!;
    const plan = planTeamRoster(team.roster, s.league, TODAY, resolve, act({ a: 'ir' }));
    expect(plan.valid).toBe(true);
    const next = reducer(s, { type: 'opponentTransaction', id: 't1', plan, today: TODAY });
    expect(next.opponents[0]!.roster.filter((e) => e.onIr).map((e) => e.playerId)).toEqual(['a']);
    expect(next.roster).toBe(s.roster);
    expect(next.matchup).toBe(s.matchup);
  });
});
