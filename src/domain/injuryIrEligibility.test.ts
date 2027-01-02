import { describe, expect, it } from 'vitest';
import { initialState, planRefusal, reducer, type Action, type AppState } from '../state/appState.ts';
import { commitOrTell, planFor, refusesIr, type RouteEnv } from '../state/rosterRouting.ts';
import { HEALTHY, applyInjuries, irEligible, isIrEligibleStatus, setInjuryOverride, type InjuryOverrides } from './injury.ts';
import { checkPlan, type TransactionPlan, type TransactionRequest } from './rosterTransactions.ts';
import { statusOn } from './rosterTimeline.ts';
import { planTeamRoster, rosterAfterPlan, teamPlanInputs } from './teamRoster.ts';
import { player, sched, slots } from './testUtils.ts';
import type { Player, Position, RosterEntry } from './types.ts';

// Fantasy IR needs an EXPLICIT injury designation on the effective status (ESPN's, or the user's manual one). The rule lives in the shared planner; the reducer re-checks it on commit.
const TODAY = '2027-03-03';
const DAYS = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04'];
const SLOTS = slots({ C: [2, ['C']], U: ['C', 'LW', 'RW', 'D'] });
const IDS = ['a', 'b', 'c', 'd', 'e'];
const schedule = sched(DAYS.flatMap((d) => IDS.map((id, i) => [d, `T${id}`, `OPP${i}`] as [string, string, string])));
const base = (id: string, reported?: string): Player => ({ ...player(id, `T${id}`, ['C' as Position]), ...(reported ? { injuryStatus: reported } : {}) }) as unknown as Player;
/** The directory as the app presents it: ESPN's reported statuses with the user's manual ones applied on top. */
const directory = (reported: Record<string, string> = {}, overrides: InjuryOverrides = {}) => {
  const all = applyInjuries(IDS.map((id) => base(id, reported[id])), overrides);
  return new Map(all.map((p) => [p.id, p]));
};
const envOf = (dir: Map<string, Player>): RouteEnv => ({ today: TODAY, schedule, slots: SLOTS, resolve: (id) => dir.get(id) });
const toIr = (id: string, kind: 'toIr' | 'activate' = 'toIr'): TransactionRequest => ({ type: 'apply', ops: [{ kind, playerId: id, date: TODAY }] });
const entries = (ids: string[], ir: string[] = []): RosterEntry[] => ids.map((playerId) => ({ playerId, onIr: ir.includes(playerId) }));
const league = (irSlots: number) => ({ rosterSize: 5, irSlots });
const mine = (over: Partial<AppState> = {}): AppState => ({ ...initialState(), league: { rosterSize: 5, irSlots: 1, slots: SLOTS }, roster: entries(['a', 'b', 'c']), ...over });
const opp = (s: AppState): AppState => ({ ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: entries(['a', 'b', 'c']), overrides: {} } } });
const code = (p: TransactionPlan) => p.errors.map((e) => e.code);

const QUALIFYING = ['OUT', 'INJURY_RESERVE'];
// SUSPENSION is not eligible (owner correction): a suspended player is not injured, so he cannot be placed on fantasy IR.
const NOT_QUALIFYING = [HEALTHY, 'DAY_TO_DAY', 'QUESTIONABLE', 'DOUBTFUL', 'PROBABLE', 'SOMETHING_NEW', 'TEN_DAY_DL', 'SUSPENSION', ''];

describe('the eligibility mapping', () => {
  it.each(QUALIFYING)('%s qualifies', (s) => {
    expect(isIrEligibleStatus(s)).toBe(true);
    expect(irEligible({ injuryStatus: s })).toBe(true);
  });
  it.each(NOT_QUALIFYING)('"%s" does not qualify (healthy, day-to-day and any unrecognized value)', (s) => expect(isIrEligibleStatus(s)).toBe(false));
  it('no designation at all does not qualify, and neither does a missing player', () => {
    expect(isIrEligibleStatus(undefined)).toBe(false);
    expect(irEligible({})).toBe(false);
    expect(irEligible(undefined)).toBe(false);
  });
});

describe('the planner (Opponent Team roster: side "team")', () => {
  const run = (reported: Record<string, string>, overrides: InjuryOverrides = {}, id = 'a', irSlots = 1) => {
    const dir = directory(reported, overrides);
    return planTeamRoster(entries(['a', 'b', 'c']), league(irSlots), TODAY, (x) => dir.get(x), toIr(id));
  };
  it.each(QUALIFYING)('moves a player reported %s to IR', (s) => {
    const p = run({ a: s });
    expect(p.valid).toBe(true);
    expect(p.irEligibility).toEqual({ a: { status: s, manual: false, keys: ['a', 'a'] } });
  });
  it.each([...NOT_QUALIFYING.filter((s) => s), 'none'])('refuses a player reported "%s", naming the rule, and plans nothing', (s) => {
    const p = run(s === 'none' ? {} : { a: s });
    expect(p.valid).toBe(false);
    expect(code(p)).toEqual(['not-ir-eligible']);
    expect(p.errors[0]!.message).toMatch(/can’t move to IR: only a player with an Out or IR designation can\.$/);
    expect(p.effects.events).toEqual([]);
  });
  it('a manual qualifying status counts exactly like ESPN’s, even over a healthy report', () => {
    const p = run({}, { 'nhl-a': 'OUT' }); // the fixture players have no nhlId: the key is the player id
    expect(code(p)).toEqual(['not-ir-eligible']); // (wrong key: no override applies)
    const q = run({}, { a: 'OUT' });
    expect(q.valid).toBe(true);
    expect(q.irEligibility).toEqual({ a: { status: 'OUT', manual: true, keys: ['a', 'a'] } });
  });
  it('a manual Healthy beats ESPN’s qualifying status; clearing the override restores ESPN’s status and its eligibility', () => {
    const reported = { a: 'INJURY_RESERVE' };
    const player = base('a', 'INJURY_RESERVE');
    const healthyOverride = setInjuryOverride({}, player, HEALTHY);
    expect(healthyOverride).toEqual({ a: HEALTHY });
    expect(code(run(reported, healthyOverride))).toEqual(['not-ir-eligible']);
    const cleared = setInjuryOverride(healthyOverride, player, null);
    expect(cleared).toEqual({});
    expect(run(reported, cleared).valid).toBe(true);
  });
  it('a manual Day-to-day over ESPN’s Out is not eligible; clearing returns to eligible', () => {
    const player = base('a', 'OUT');
    const o = setInjuryOverride({}, player, 'DAY_TO_DAY');
    expect(code(run({ a: 'OUT' }, o))).toEqual(['not-ir-eligible']);
    expect(run({ a: 'OUT' }, setInjuryOverride(o, player, null)).valid).toBe(true);
  });
  it('an unknown player is refused, not guessed', () => {
    const dir = directory({});
    expect(code(planTeamRoster(entries(['a']), league(1), TODAY, (x) => dir.get(x), toIr('zz')))).toEqual(['unknown-player']);
  });
  it('IR-slot capacity still applies to an eligible player', () => {
    const dir = directory({ a: 'OUT', b: 'OUT' });
    const full = planTeamRoster(entries(['a', 'b', 'c'], ['b']), league(1), TODAY, (x) => dir.get(x), toIr('a'));
    expect(code(full)).toEqual(['over-ir']);
    expect(planTeamRoster(entries(['a', 'b', 'c']), league(0), TODAY, (x) => dir.get(x), toIr('a')).valid).toBe(false);
  });
  it('a player already on IR is never offered or forced out when his status changes, and can be activated whatever it is', () => {
    for (const reported of [{}, { a: 'DAY_TO_DAY' }, { a: 'OUT' }] as Record<string, string>[]) {
      const dir = directory(reported);
      const roster = entries(['a', 'b', 'c'], ['a']);
      const p = planTeamRoster(roster, league(1), TODAY, (x) => dir.get(x), toIr('a', 'activate'));
      expect(p.valid).toBe(true);
      expect(rosterAfterPlan(roster, league(1), TODAY, p)!.find((e) => e.playerId === 'a')!.onIr).toBe(false);
      expect(code(planTeamRoster(roster, league(1), TODAY, (x) => dir.get(x), toIr('a')))).toEqual(['not-active']); // not offered again
    }
  });
  it('a multi-operation transaction is refused as a whole when one move to IR does not qualify', () => {
    const dir = directory({ a: 'OUT' });
    const p = planTeamRoster(entries(['a', 'b', 'c']), league(2), TODAY, (x) => dir.get(x), { type: 'apply', ops: [{ kind: 'toIr', playerId: 'a', date: TODAY }, { kind: 'toIr', playerId: 'b', date: TODAY }], enforceLimits: true });
    expect(p.valid).toBe(false);
    expect(p.errors.map((e) => e.playerId)).toEqual(['b']);
  });
});

describe('the reducer re-checks (stale, tampered and direct transactions)', () => {
  const dirOut = directory({ a: 'OUT' });
  const roster = entries(['a', 'b', 'c']);
  it('a plan made while a player qualified is refused if a manual Healthy override is set before it commits (opponentTransaction)', () => {
    const plan = planTeamRoster(roster, league(1), TODAY, (x) => dirOut.get(x), toIr('a'));
    expect(plan.valid).toBe(true);
    expect(rosterAfterPlan(roster, league(1), TODAY, plan)).not.toBeNull();
    expect(rosterAfterPlan(roster, league(1), TODAY, plan, { a: HEALTHY })).toBeNull();
    expect(rosterAfterPlan(roster, league(1), TODAY, plan, { a: 'DAY_TO_DAY' })).toBeNull();
    expect(rosterAfterPlan(roster, league(1), TODAY, plan, { a: 'INJURY_RESERVE' })).not.toBeNull();
  });
  it('a plan that relied on a manual status is stale once that override is cleared', () => {
    const dir = directory({}, { a: 'OUT' });
    const plan = planTeamRoster(roster, league(1), TODAY, (x) => dir.get(x), toIr('a'));
    expect(plan.irEligibility!.a!.manual).toBe(true);
    expect(rosterAfterPlan(roster, league(1), TODAY, plan, { a: 'OUT' })).not.toBeNull();
    expect(rosterAfterPlan(roster, league(1), TODAY, plan, {})).toBeNull();
  });
  it('a plan with its eligibility record removed or for another player is refused', () => {
    const plan = planTeamRoster(roster, league(1), TODAY, (x) => dirOut.get(x), toIr('a'));
    const { irEligibility: _gone, ...bare } = plan;
    expect(checkPlan(teamPlanInputs(roster, league(1), TODAY), bare as TransactionPlan).ok).toBe(false);
    expect(checkPlan(teamPlanInputs(roster, league(1), TODAY), { ...plan, irEligibility: { b: { status: 'OUT', manual: false, keys: ['b'] } } }).ok).toBe(false);
    expect(checkPlan(teamPlanInputs(roster, league(1), TODAY), { ...plan, irEligibility: { a: { status: 'DAY_TO_DAY', manual: false, keys: ['a'] } } }).ok).toBe(false);
  });
  it('a plan whose request was swapped to move an ineligible player is refused', () => {
    const plan = planTeamRoster(roster, league(1), TODAY, (x) => dirOut.get(x), toIr('a'));
    const swapped = { ...plan, request: toIr('b') };
    expect(checkPlan(teamPlanInputs(roster, league(1), TODAY), swapped).ok).toBe(false);
  });
});

describe('My Team (side "me") end to end', () => {
  it('commits a qualifying move; refuses a healthy player at planning and at the reducer; a stale plan changes nothing', () => {
    const s = mine();
    const good = planFor(s, 'me', envOf(directory({ a: 'OUT' })), toIr('a'));
    expect(good.valid).toBe(true);
    const next = reducer(s, { type: 'rosterTransaction', plan: good, today: TODAY });
    expect(next.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    expect(statusOn(next.rosterEvents, next.roster.find((e) => e.playerId === 'a'), 'a', TODAY)).toBe('ir');
    const bad = planFor(s, 'me', envOf(directory({})), toIr('a'));
    expect(code(bad)).toEqual(['not-ir-eligible']);
    expect(reducer(s, { type: 'rosterTransaction', plan: bad, today: TODAY })).toBe(s);
    // The user clears the status in between: the committed plan is refused.
    const stale = reducer({ ...s, injuryOverrides: { a: HEALTHY } }, { type: 'rosterTransaction', plan: good, today: TODAY });
    expect(stale.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
    expect(stale.rosterEvents).toEqual([]);
  });
  it('a status change never moves a player already on IR, and the player can be activated (even healthy)', () => {
    const s = mine({ roster: entries(['a', 'b', 'c'], ['a']) });
    const dir = directory({}); // a is healthy now
    expect(s.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    const act = planFor(s, 'me', envOf(dir), toIr('a', 'activate'));
    expect(act.valid).toBe(true);
    expect(reducer(s, { type: 'rosterTransaction', plan: act, today: TODAY }).roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
  });
  it('the guided Add’s Move to IR pick follows the same rule, in one atomic transaction', () => {
    const s = mine({ roster: entries(['a', 'b', 'c', 'd', 'e']) });
    const req = (id: string): TransactionRequest => ({ type: 'apply', enforceLimits: true, ops: [{ kind: 'toIr', playerId: id, date: TODAY }, { kind: 'drop', playerId: 'c', date: TODAY }] });
    expect(code(planFor(s, 'me', envOf(directory({})), req('a')))).toEqual(['not-ir-eligible']);
    const suspended = planFor(s, 'me', envOf(directory({ a: 'SUSPENSION' })), req('a'));
    expect(code(suspended)).toEqual(['not-ir-eligible']); // a suspended player is refused the whole transaction
    expect(planFor(s, 'me', envOf(directory({ a: 'OUT' })), req('a')).valid).toBe(true);
  });
  it('IR-slot capacity applies to My Team', () => {
    const s = mine({ roster: entries(['a', 'b', 'c'], ['b']) });
    expect(code(planFor(s, 'me', envOf(directory({ a: 'OUT', b: 'OUT' })), toIr('a')))).toEqual(['over-ir']);
  });
});

describe('Matchup Planner hypothetical rosters (side "opponent")', () => {
  it('apply the same rule, and commit only to the hypothetical roster', () => {
    const s = opp(mine());
    const ok = planFor(s, 'opponent', envOf(directory({ a: 'INJURY_RESERVE' })), toIr('a'));
    expect(ok.valid).toBe(true);
    const next = reducer(s, { type: 'rosterTransaction', plan: ok, today: TODAY });
    expect(next.matchup.opponent.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    expect(next.roster).toBe(s.roster); // My Team untouched
    expect(next.opponents).toBe(s.opponents);
    const bad = planFor(s, 'opponent', envOf(directory({ a: 'DAY_TO_DAY' })), toIr('a'));
    expect(code(bad)).toEqual(['not-ir-eligible']);
    expect(reducer(s, { type: 'rosterTransaction', plan: bad, today: TODAY })).toBe(s);
  });
  it('a stale hypothetical plan is refused when the status changed meanwhile; My Team’s IR placement is independent', () => {
    const s = opp(mine({ roster: entries(['a', 'b', 'c'], ['b']) }));
    const plan = planFor(s, 'opponent', envOf(directory({ a: 'OUT' })), toIr('a'));
    expect(reducer({ ...s, injuryOverrides: { a: HEALTHY } }, { type: 'rosterTransaction', plan, today: TODAY }).matchup.opponent.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
    const next = reducer(s, { type: 'rosterTransaction', plan, today: TODAY });
    expect(next.matchup.opponent.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    expect(next.roster.find((e) => e.playerId === 'b')!.onIr).toBe(true); // My Team's own IR is as it was
  });
});

describe('persistent Opponent Teams (reducer)', () => {
  it('opponentTransaction commits an eligible move and refuses an ineligible or overridden one', () => {
    let s: AppState = { ...initialState(), league: { rosterSize: 5, irSlots: 1, slots: SLOTS } };
    s = reducer(s, { type: 'opponentCreate', id: 't1', name: 'Alpha' });
    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] } });
    const roster = s.opponents[0]!.roster;
    const good = planTeamRoster(roster, s.league, TODAY, (x) => directory({ a: 'OUT' }).get(x), toIr('a'));
    expect(good.valid).toBe(true);
    const done = reducer(s, { type: 'opponentTransaction', id: 't1', plan: good, today: TODAY });
    expect(done.opponents[0]!.roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    expect(reducer({ ...s, injuryOverrides: { a: HEALTHY } }, { type: 'opponentTransaction', id: 't1', plan: good, today: TODAY }).opponents[0]!.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
    const bad = planTeamRoster(roster, s.league, TODAY, (x) => directory({}).get(x), toIr('a'));
    expect(bad.valid).toBe(false);
    expect(reducer(s, { type: 'opponentTransaction', id: 't1', plan: bad, today: TODAY })).toBe(s);
  });
});

describe('fantasy IR placement stays separate from the NHL designation', () => {
  it('moving a player to IR does not change his injury status, and activating does not clear it', () => {
    const dir = directory({ a: 'OUT' });
    const s = mine();
    const next = reducer(s, { type: 'rosterTransaction', plan: planFor(s, 'me', envOf(dir), toIr('a')), today: TODAY });
    expect(next.injuryOverrides).toEqual({});
    expect(dir.get('a')!.injuryStatus).toBe('OUT');
    const back = reducer(next, { type: 'rosterTransaction', plan: planFor(next, 'me', envOf(dir), toIr('a', 'activate')), today: TODAY });
    expect(back.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
    expect(back.injuryOverrides).toEqual({});
  });
});

describe('legacy unplanned IR actions (saves with no timeline) are gated where player data exists', () => {
  const dir = directory({ a: 'OUT', b: 'DAY_TO_DAY' });
  const resolve = (id: string) => dir.get(id);
  it('refuses updateEntry / applyIrChange to IR for a player without a qualifying status, allows a qualifying one, never gates activation or other patches', () => {
    expect(refusesIr({ type: 'updateEntry', id: 'b', patch: { onIr: true } }, resolve)).toBe(true);
    expect(refusesIr({ type: 'updateEntry', id: 'c', patch: { onIr: true } }, resolve)).toBe(true);
    expect(refusesIr({ type: 'applyIrChange', id: 'b', onIr: true, manual: {} }, resolve)).toBe(true);
    expect(refusesIr({ type: 'updateEntry', id: 'a', patch: { onIr: true } }, resolve)).toBe(false);
    expect(refusesIr({ type: 'applyIrChange', id: 'a', onIr: true, manual: {} }, resolve)).toBe(false);
    expect(refusesIr({ type: 'updateEntry', id: 'b', patch: { onIr: false } }, resolve)).toBe(false);
    expect(refusesIr({ type: 'applyIrChange', id: 'b', onIr: false, manual: {} }, resolve)).toBe(false);
    expect(refusesIr({ type: 'updateEntry', id: 'b', patch: { starred: true } as never }, resolve)).toBe(false);
  });
});

// A player the directory lists under an ESPN id who also has an NHL id: the manual status is saved under `nhl-<id>`, the roster entry is `espn-<id>` (regression 2027-01-02: the final check looked the
// override up by the roster entry's id, took it for cleared and refused the move without a word).
describe('a player with an NHL id and an ESPN id', () => {
  const TWO = 'espn-77';
  const KEY = 'nhl-900';
  const two = (reported?: string) => ({ ...base(TWO, reported), nhlId: 900, espnId: 77 }) as Player;
  const env = (reported: string | undefined, overrides: InjuryOverrides): RouteEnv => {
    const p = applyInjuries([two(reported)], overrides)[0]!;
    return { today: TODAY, schedule, slots: SLOTS, resolve: (id) => (id === TWO ? p : undefined) };
  };
  const only = (overrides: InjuryOverrides, onIr = false): AppState => {
    const roster = [{ playerId: TWO, onIr }];
    const s = initialState();
    return { ...s, league: { ...s.league, rosterSize: 5, irSlots: 1, slots: SLOTS }, injuryOverrides: overrides, roster, opponents: [{ id: 't', name: 'T', roster }], matchup: { ...s.matchup, me: { ...s.matchup.me, roster }, opponent: { ...s.matchup.opponent, roster } } };
  };
  const SIDES = ['me', 'mine', 'opponent', 'team'] as const;
  type AnySide = (typeof SIDES)[number];
  const plan = (s: AppState, side: AnySide, e: RouteEnv) => (side === 'team' ? planTeamRoster(s.opponents[0]!.roster, s.league, TODAY, e.resolve, toIr(TWO)) : planFor(s, side, e, toIr(TWO)));
  const commit = (side: AnySide, p: TransactionPlan): Action => (side === 'team' ? { type: 'opponentTransaction', id: 't', plan: p, today: TODAY } : { type: 'rosterTransaction', plan: p, today: TODAY });
  const statusOf = (s: AppState, side: AnySide) => {
    const t = side === 'me' ? { roster: s.roster, events: s.rosterEvents } : side === 'team' ? { roster: s.opponents[0]!.roster, events: [] } : s.matchup[side === 'mine' ? 'me' : 'opponent'];
    return statusOn(t.events ?? [], t.roster!.find((x) => x.playerId === TWO), TWO, TODAY);
  };

  it('the override is saved under the NHL id', () => expect(setInjuryOverride({}, two('SUSPENSION'), 'OUT')).toEqual({ [KEY]: 'OUT' }));

  it.each(SIDES)('%s: a manual Out over Suspended moves to IR', (side) => {
    const s = only({ [KEY]: 'OUT' });
    const p = plan(s, side, env('SUSPENSION', s.injuryOverrides));
    expect(p.valid).toBe(true);
    expect(planRefusal(s, commit(side, p))).toBeNull();
    expect(statusOf(reducer(s, commit(side, p)), side)).toBe('ir');
  });
  it.each(SIDES)('%s: Suspended alone is refused when planned and at the final check', (side) => {
    const s = only({});
    const p = plan(s, side, env('SUSPENSION', {}));
    expect(code(p)).toEqual(['not-ir-eligible']);
    expect(reducer(s, commit(side, { ...p, valid: true }))).toBe(s);
  });
  it.each(SIDES)('%s: NHL injured reserve, reported or manual, moves to IR', (side) => {
    for (const [reported, overrides] of [['INJURY_RESERVE', {}], ['SUSPENSION', { [KEY]: 'INJURY_RESERVE' }]] as const) {
      const s = only(overrides);
      expect(statusOf(reducer(s, commit(side, plan(s, side, env(reported, overrides)))), side)).toBe('ir');
    }
  });
  it.each(SIDES)('%s: a plan is refused once the manual Out is cleared, or changed to an ineligible status, whichever key it is under', (side) => {
    const s = only({ [KEY]: 'OUT' });
    const p = plan(s, side, env('SUSPENSION', s.injuryOverrides));
    for (const now of [{}, { [KEY]: HEALTHY }, { [KEY]: 'SUSPENSION' }, { [TWO]: 'DAY_TO_DAY' }]) {
      const later = { ...s, injuryOverrides: now as InjuryOverrides };
      expect(reducer(later, commit(side, p))).toBe(later);
    }
    const reported = only({});
    const q = plan(reported, side, env('OUT', {}));
    const healthy = { ...reported, injuryOverrides: { [KEY]: HEALTHY } };
    expect(reducer(healthy, commit(side, q))).toBe(healthy); // a manual Healthy set after the plan also counts
  });
  it('a status change never moves anyone into or out of fantasy IR', () => {
    for (const onIr of [true, false]) {
      const s = only({ [KEY]: 'OUT' }, onIr);
      for (const overrides of [{}, { [KEY]: HEALTHY }, { [KEY]: 'SUSPENSION' }, { [KEY]: 'INJURY_RESERVE' }] as InjuryOverrides[]) {
        const next = reducer(s, { type: 'setInjuryOverrides', overrides });
        for (const side of SIDES) expect(statusOf(next, side)).toBe(onIr ? 'ir' : 'active');
      }
    }
  });
  it('a refused transaction tells the user why and changes nothing; an accepted one says nothing', () => {
    const s = only({ [KEY]: 'OUT' });
    for (const side of SIDES) {
      const a = commit(side, plan(s, side, env('SUSPENSION', s.injuryOverrides)));
      const sent: Action[] = [];
      const said: string[] = [];
      const send = (state: AppState) => commitOrTell(state, a, (x) => sent.push(x), (t) => said.push(t));
      send({ ...s, injuryOverrides: {} });
      expect([sent, said]).toEqual([[], ['Roster not changed. A player in this plan is not eligible for IR.']]);
      send(s);
      expect([sent, said.length]).toEqual([[a], 1]);
    }
  });
});
