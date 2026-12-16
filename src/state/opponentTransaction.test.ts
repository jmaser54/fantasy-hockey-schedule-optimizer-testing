import { describe, expect, it } from 'vitest';
import { guidedRequest } from '../domain/guidedAdd.ts';
import { planRosterTransaction } from '../domain/rosterTransactions.ts';
import { planTeamRoster } from '../domain/teamRoster.ts';
import { ScheduleIndex } from '../domain/schedule.ts';
import type { Player } from '../domain/types.ts';
import { deserialize, initialState, reducer, serialize, type AppState } from './appState.ts';

const TODAY = '2027-03-01';
const P = (id: string): Player => ({ id, name: `Player ${id}`, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', injuryStatus: 'OUT' }); // an explicit designation: fantasy IR needs one
const dir = new Map(['a', 'b', 'c', 'x', 'y', 'z', 'u', 'v', 'w', 'q'].map((id) => [id, P(id)] as const));
const resolve = (id: string) => dir.get(id);

/** My Team a, b; Alpha x, y, z (3 active: full under a limit of 3); Beta u. League: 3 active, 1 IR. */
function world(): AppState {
  let s: AppState = { ...initialState(), league: { ...initialState().league, rosterSize: 3, irSlots: 1 } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
  s = reducer(s, { type: 'opponentCreate', id: 'beta', name: 'Beta' });
  s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
  s = reducer(s, { type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['u'] } });
  return s;
}
const planFor = (s: AppState, id: string, request: Parameters<typeof planTeamRoster>[4]) => planTeamRoster(s.opponents.find((t) => t.id === id)!.roster, s.league, TODAY, resolve, request);
const commit = (s: AppState, id: string, plan: ReturnType<typeof planFor>): AppState => reducer(s, { type: 'opponentTransaction', id, plan, today: TODAY });
const rosterOf = (s: AppState, id: string) => s.opponents.find((t) => t.id === id)!.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);

describe('opponentTransaction: the reducer commits an Opponent Team’s plan', () => {
  it('adds to a team with room, touching nothing else', () => {
    const s = world();
    const out = commit(s, 'beta', planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'v', date: TODAY }] }));
    expect(rosterOf(out, 'beta')).toEqual(['u', 'v']);
    expect(out.roster).toBe(s.roster);
    expect(out.rosterEvents).toBe(s.rosterEvents);
    expect(out.manual).toBe(s.manual);
    expect(out.txLog).toBe(s.txLog);
    expect(out.matchup).toBe(s.matchup);
    expect(out.opponents[0]).toBe(s.opponents[0]); // the other team is the same object
  });
  it('a full team refuses the add (nothing changes); a drop or an IR move in the same transaction makes room', () => {
    const s = world();
    const add = planFor(s, 'alpha', { type: 'apply', ops: [{ kind: 'add', playerId: 'w', date: TODAY }] });
    expect(add.valid).toBe(false);
    expect(commit(s, 'alpha', add)).toBe(s);
    const viaDrop = commit(s, 'alpha', planFor(s, 'alpha', guidedRequest('w', { y: 'drop' }, TODAY)));
    expect(rosterOf(viaDrop, 'alpha')).toEqual(['x', 'z', 'w']);
    const viaIr = commit(s, 'alpha', planFor(s, 'alpha', guidedRequest('w', { y: 'ir' }, TODAY)));
    expect(rosterOf(viaIr, 'alpha')).toEqual(['x', 'y*', 'z', 'w']);
  });
  it('the IR limit holds: with the slot taken, moving another player to IR is refused and nothing is written', () => {
    let s = world();
    s = commit(s, 'alpha', planFor(s, 'alpha', { type: 'apply', ops: [{ kind: 'toIr', playerId: 'x', date: TODAY }] }));
    const second = planFor(s, 'alpha', guidedRequest('w', { y: 'ir' }, TODAY));
    expect(second.valid).toBe(false);
    expect(commit(s, 'alpha', second)).toBe(s);
  });
  it('several incoming players: the final roster is validated as a whole', () => {
    const s = world();
    const two = planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'v', date: TODAY }, { kind: 'add', playerId: 'w', date: TODAY }] });
    expect(commit(s, 'beta', two).opponents[1]!.roster).toHaveLength(3);
    const three = planFor(s, 'beta', { type: 'apply', ops: ['v', 'w', 'q'].map((playerId) => ({ kind: 'add' as const, playerId, date: TODAY })) });
    expect(three.valid).toBe(false); // 1 + 3 > 3
    expect(commit(s, 'beta', three)).toBe(s);
  });
  it('outgoing players free active room: a drop and two adds fit exactly', () => {
    const s = world();
    const p = planFor(s, 'alpha', { type: 'apply', ops: [{ kind: 'drop', playerId: 'x', date: TODAY }, { kind: 'drop', playerId: 'y', date: TODAY }, { kind: 'add', playerId: 'w', date: TODAY }, { kind: 'add', playerId: 'q', date: TODAY }] });
    expect(rosterOf(commit(s, 'alpha', p), 'alpha')).toEqual(['z', 'w', 'q']);
  });
  it('entry data is kept: stars and position overrides survive a transaction on the team', () => {
    let s = world();
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'updateEntry', id: 'x', patch: { preferred: true, positionsOverride: ['C', 'LW'] } } });
    const out = commit(s, 'alpha', planFor(s, 'alpha', guidedRequest('w', { y: 'drop' }, TODAY)));
    expect(out.opponents[0]!.roster[0]).toEqual({ playerId: 'x', onIr: false, preferred: true, positionsOverride: ['C', 'LW'] });
  });
  it('a stale plan (the team changed, the league limits changed, the day changed) is not committed', () => {
    const s = world();
    const p = planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'v', date: TODAY }] });
    const moved = reducer(s, { type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['q'] } });
    expect(commit(moved, 'beta', p)).toBe(moved);
    const tighter = { ...s, league: { ...s.league, rosterSize: 1 } };
    expect(commit(tighter, 'beta', p)).toBe(tighter);
    expect(reducer(s, { type: 'opponentTransaction', id: 'beta', plan: p, today: '2027-03-02' })).toBe(s);
  });
  it('a plan can only be committed on the team it was made for', () => {
    const s = world();
    const forBeta = planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'v', date: TODAY }] });
    expect(commit(s, 'alpha', forBeta)).toBe(s); // another team's roster: the basis no longer matches
    expect(commit(s, 'nope', forBeta)).toBe(s);
  });
  it('a player another persistent team has cannot be added, even by a valid plan', () => {
    const s = world();
    const takeX = planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'x', date: TODAY }] });
    expect(takeX.valid).toBe(true); // the planner knows nothing of other teams
    expect(commit(s, 'beta', takeX)).toBe(s);
    const takeA = planFor(s, 'beta', { type: 'apply', ops: [{ kind: 'add', playerId: 'a', date: TODAY }] });
    expect(commit(s, 'beta', takeA)).toBe(s); // on My Team
  });
});

describe('isolation of plan sides', () => {
  it('an Opponent Team’s plan is never committed by rosterTransaction (My Team, even with an identical empty roster, or the Matchup Planner opponent)', () => {
    let s: AppState = { ...initialState(), league: { ...initialState().league, rosterSize: 3, irSlots: 1 } };
    s = reducer(s, { type: 'opponentCreate', id: 'e', name: 'Empty' });
    const plan = planFor(s, 'e', { type: 'apply', ops: [{ kind: 'add', playerId: 'a', date: TODAY }] });
    expect(plan.valid && plan.side === 'team').toBe(true);
    expect(reducer(s, { type: 'rosterTransaction', plan, today: TODAY })).toBe(s);
    expect(s.roster).toEqual([]); // My Team stays empty
  });
  it('My Team’s and the Matchup opponent’s plans are never committed on an Opponent Team', () => {
    const s = world();
    const env = { schedule: new ScheduleIndex([]), slots: [], resolve };
    const inputs = (side: 'me' | 'opponent') => ({ side, book: s.opponents[1]!.roster, events: [], lineups: {}, log: s.txLog, limits: { roster: 3, ir: 1 }, today: TODAY });
    for (const side of ['me', 'opponent'] as const) {
      const plan = planRosterTransaction(inputs(side), env, { type: 'apply', ops: [{ kind: 'add', playerId: 'v', date: TODAY }] });
      expect(reducer(s, { type: 'opponentTransaction', id: 'beta', plan, today: TODAY })).toBe(s);
    }
  });
  it('transactions on one Opponent Team leave My Team, the other teams and the Matchup Planner’s hypothetical opponent untouched, and the hypothetical pool stays unlimited', () => {
    let s = world();
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'u', 'v', 'w', 'q'] } });
    const before = { roster: s.roster, matchup: s.matchup, beta: s.opponents[1], scenario: s.scenario, manual: s.manual };
    const out = commit(s, 'alpha', planFor(s, 'alpha', guidedRequest('w', { y: 'drop' }, TODAY)));
    expect(out.roster).toBe(before.roster);
    expect(out.matchup).toBe(before.matchup);
    expect(out.matchup.opponent.roster).toHaveLength(7); // more than the league's 3: the scenario pool is not limited
    expect(out.opponents[1]).toBe(before.beta);
    expect(out.scenario).toBe(before.scenario);
    expect(out.manual).toBe(before.manual);
  });
  it('the Matchup pool still accepts players beyond the league limit through its own actions (unchanged)', () => {
    const s = reducer(world(), { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'u', 'v'] } });
    expect(s.matchup.opponent.roster).toHaveLength(5);
  });
});

describe('storage compatibility', () => {
  it('a team left by a transaction saves and loads in the unchanged shape, with no events or log added', () => {
    const s = world();
    const out = commit(s, 'alpha', planFor(s, 'alpha', guidedRequest('w', { y: 'ir' }, TODAY)));
    const raw = JSON.parse(serialize(out));
    expect(Object.keys(raw.opponents[0]).sort()).toEqual(['id', 'name', 'roster']);
    expect(raw.opponents[0].roster).toEqual([{ playerId: 'x', onIr: false }, { playerId: 'y', onIr: true }, { playerId: 'z', onIr: false }, { playerId: 'w', onIr: false }]);
    expect(deserialize(serialize(out)).state.opponents).toEqual(out.opponents);
  });
  it('a saved roster left over the limit by the old unlimited behavior loads unchanged', () => {
    let s = world();
    s = reducer(s, { type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['v', 'w', 'q'] } }); // 4 active, limit 3 (the reducer itself is not the gate; the screens plan first)
    expect(deserialize(serialize(s)).state.opponents[1]!.roster).toHaveLength(4);
  });
});

