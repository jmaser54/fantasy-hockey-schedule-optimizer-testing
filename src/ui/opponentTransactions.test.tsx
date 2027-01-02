// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { sched, slots } from '../domain/testUtils.ts';
import type { Player } from '../domain/types.ts';
import { planFor } from '../state/rosterRouting.ts';
import { initialState, reducer, type Action, type AppState } from '../state/appState.ts';
import type { AppCtx } from './context.ts';
import { buildTeamModel, opponentRosterCtx } from './matchupScope.ts';
import { easternToday } from '../domain/dates.ts';

const league = { ...DEFAULT_LEAGUE, slots: slots({ C: [2, ['C']] }) };
const D = '2027-03-01';
const today = easternToday();
const schedule = sched([[D, 'AAA', 'ZZZ'], [D, 'BBB', 'YYY'], [today, 'AAA', 'ZZZ'], [today, 'BBB', 'YYY']]);
const P = (id: string, team: string): Player => ({ id, name: id, team, positions: ['C'], eligibilitySource: 'nhl' });
const dir = new Map([P('a', 'AAA'), P('b', 'BBB'), P('x', 'AAA'), P('y', 'BBB')].map((p) => [p.id, p]));
const env = { today, schedule, slots: league.slots, resolve: (id: string) => dir.get(id) };

function root(extra?: (s: AppState) => AppState) {
  let s = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  if (extra) s = extra(s);
  const box = { state: s };
  const dispatched: Action[] = [];
  const ctx = (): AppCtx =>
    ({
      state: box.state, dispatch: (a: Action) => { dispatched.push(a); box.state = reducer(box.state, a); }, data: { schedule, players: [...dir.values()], teams: [] }, teams: new Map(), toast: vi.fn(),
      resolve: env.resolve, lineupPlayers: [], days: new Map(), windows: [], playoffWindows: [], weekWindow: { id: 'week', name: 'w', start: D, end: D, dates: [D] },
      selected: { id: 's', name: 's', start: D, end: D, dates: [D] }, summarizeWindow: vi.fn(), openSettings: vi.fn(),
      transactOpponent: (req: never) => planFor(box.state, 'opponent', env, req),
    }) as unknown as AppCtx;
  return { box, ctx, dispatched };
}

describe('the opponent’s transactions', () => {
  it('the opponent’s scoped context plans for the opponent and commits only opponent plans', () => {
    const r = root();
    const c = opponentRosterCtx(r.ctx());
    const mine = planFor(r.box.state, 'me', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'a', date: today }] });
    c.dispatch({ type: 'rosterTransaction', plan: mine });
    expect(r.dispatched).toEqual([]); // a user plan can never pass through the opponent's context
    const theirs = c.transact({ type: 'apply', ops: [{ kind: 'drop', playerId: 'x', date: today }] });
    expect(theirs.side).toBe('opponent');
    c.dispatch({ type: 'rosterTransaction', plan: theirs });
    expect(r.box.state.matchup.opponent.events!.some((e) => e.playerId === 'x' && e.status === 'out')).toBe(true);
    expect(r.box.state.rosterEvents).toEqual([]);
    expect(r.box.state.roster.map((e) => e.playerId)).toEqual(['a', 'b']);
  });
  it('once the opponent has events its removals and IR changes are transactions; before, they are the roster edits they always were', () => {
    const r = root();
    opponentRosterCtx(r.ctx()).dispatch({ type: 'removePlayer', id: 'x' });
    expect(r.dispatched.at(-1)).toMatchObject({ type: 'matchupOpponentRoster' });
    expect(r.box.state.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['y']); // no timeline: deleted, as before
    const r2 = root((s) => reducer(s, { type: 'rosterTransaction', plan: planFor(s, 'opponent', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'y', date: today }] }), today }));
    const c = opponentRosterCtx(r2.ctx());
    expect(c.state.roster.map((e) => e.playerId)).toEqual(['x']); // y is dropped today: not on the roster the entry shows
    c.dispatch({ type: 'removePlayer', id: 'x' });
    expect(r2.dispatched.at(-1)).toMatchObject({ type: 'rosterTransaction' });
    // The Rosters tab's Remove is team-wide (2027-01-02): x leaves every date; y's dated Drop and its record are untouched.
    expect(r2.box.state.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['y']);
    expect(r2.box.state.matchup.opponent.events!.every((e) => e.playerId === 'y')).toBe(true);
    expect(r2.box.state.matchup.opponent.txLog!.txs).toHaveLength(1);
  });
  it('the opponent’s membership by date follows its own events and nothing else', () => {
    const r = root((s) => reducer(s, { type: 'rosterTransaction', plan: planFor(s, 'opponent', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'x', date: today }] }), today }));
    const model = buildTeamModel(r.ctx(), 'opponent');
    expect(model.input.roster.playersOn!('2020-01-01').map((p) => p.id).sort()).toEqual(['x', 'y']);
    expect(model.input.roster.playersOn!(today).map((p) => p.id)).toEqual(['y']);
    expect(buildTeamModel(root().ctx(), 'opponent').input.roster.playersOn).toBeUndefined(); // no events: the pool is the roster on every date, as before
    expect(expandSeats(league.slots).length).toBe(2);
  });
});
