// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { expandSeats, type DayOverride } from '../domain/optimizer.ts';
import { teamDays } from '../domain/matchupLineup.ts';
import { toLineupPlayers } from '../domain/roster.ts';
import { sched, slots } from '../domain/testUtils.ts';
import type { Player } from '../domain/types.ts';
import { initialState, reducer, type Action, type AppState } from '../state/appState.ts';
import { Ctx, type AppCtx } from './context.ts';
import { DayLineup, FillSheet, PlayerSheet } from './Lineup.tsx';
import { PlayerCardProvider } from './PlayerCard.tsx';
import { buildTeamModel, makeTeamOverride, opponentRosterCtx, teamEditorCtx } from './matchupScope.ts';

afterEach(cleanup);

const D = '2027-03-01';
const league = { ...DEFAULT_LEAGUE, slots: slots({ C: [2, ['C']] }) };
const seats = expandSeats(league.slots);
const schedule = sched([[D, 'AAA', 'ZZZ'], [D, 'BBB', 'YYY'], [D, 'CCC', 'XXX']]);
const P = (id: string, team: string, nhlId?: number): Player => ({ id, name: id, team, positions: ['C'], eligibilitySource: 'nhl', ...(nhlId ? { nhlId } : {}) });
const dir = new Map([P('a', 'AAA', 1), P('b', 'BBB', 2), P('c', 'CCC', 3), P('x', 'AAA', 4), P('y', 'BBB', 5), P('z', 'CCC', 6)].map((p) => [p.id, p]));

/** A root context over the real reducer: dispatch updates `box.state`, so tests can assert what an action did to the whole app state. */
function root(extra?: (s: AppState) => AppState) {
  let s = initialState();
  s = reducer({ ...s, league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] });
  s = reducer(s, { type: 'setManual', date: D, override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': 'b' } } });
  s = reducer(s, { type: 'scenario', scenario: { drops: ['c'], adds: [] } });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  if (extra) s = extra(s);
  const box = { state: s };
  const ctx = (): AppCtx =>
    ({
      state: box.state, dispatch: (a: Action) => void (box.state = reducer(box.state, a)), data: { schedule, players: [...dir.values()], teams: [] }, teams: new Map(), toast: vi.fn(),
      resolve: (id: string) => dir.get(id), lineupPlayers: [], days: new Map(), windows: [], playoffWindows: [], weekWindow: { id: 'week', name: 'w', start: D, end: D, dates: [D] },
      selected: { id: 's', name: 's', start: D, end: D, dates: [D] }, summarizeWindow: vi.fn(), openSettings: vi.fn(),
    }) as unknown as AppCtx;
  return { box, ctx };
}
const mine = (s: AppState) => JSON.stringify({ roster: s.roster, manual: s.manual, scenario: s.scenario, league: s.league, selection: s.selection, periods: s.periods, customPlayers: s.customPlayers, eligibility: s.eligibility });

const EVERY_ACTION: Action[] = [
  { type: 'updateEntry', id: 'a', patch: { preferred: true } },
  { type: 'setManual', date: D, override: null },
  { type: 'clearManual' },
  { type: 'scenario', scenario: { drops: ['a'], adds: [] } },
  { type: 'scenarioApply' },
  { type: 'applyIrChange', id: 'a', onIr: true, manual: {} },
  { type: 'select', selection: 'week' },
  { type: 'matchupSetOverride', team: 'me', date: D, override: null },
];

describe('opponent roster entry scope', () => {
  it('whitelisted actions change only the opponent roster; every other action is ignored; the user\'s own state never moves', () => {
    const { box, ctx } = root();
    const scoped = opponentRosterCtx(ctx());
    const before = mine(box.state);
    expect(scoped.state.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(scoped.state.manual).toEqual({});
    scoped.dispatch({ type: 'addPlayers', source: 'import', ids: ['z'] });
    scoped.dispatch({ type: 'updateEntry', id: 'x', patch: { preferred: true } });
    scoped.dispatch({ type: 'removePlayer', id: 'y' });
    scoped.dispatch({ type: 'replacePlayer', from: 'x', to: 'x2' });
    expect(box.state.matchup.opponent.roster.map((e) => e.playerId).sort()).toEqual(['x2', 'z']);
    expect(mine(box.state)).toBe(before);
    for (const a of EVERY_ACTION) scoped.dispatch(a);
    scoped.dispatch({ type: 'clearRoster' });
    expect(box.state.matchup.opponent.roster).toEqual([]);
    expect(mine(box.state)).toBe(before);
    expect(box.state.matchup.me.overrides).toEqual({}); // not even a matchup lineup of mine was touched by the ignored actions
  });
});

describe('day editor scope', () => {
  it('a team editor writes only matchup lineups: every control clicked, roster and Games Optimizer lineups unchanged', () => {
    const { box, ctx } = root((s) => reducer(s, { type: 'matchupSetIntervals', team: 'me', playerId: 'z', intervals: [{ from: D, to: D }] }));
    const model = buildTeamModel(ctx(), 'me');
    const days = teamDays([D], model.input, seats, schedule);
    const scoped = () => teamEditorCtx(ctx(), model, days, seats);
    const before = mine(box.state);
    const view = (node: React.ReactNode) => render(<PlayerCardProvider><Ctx.Provider value={scoped()}>{node}</Ctx.Provider></PlayerCardProvider>);
    view(<DayLineup date={D} onPlayer={() => {}} onFill={() => {}} />);
    expect(screen.queryAllByLabelText(/^Preferred:/).length).toBeGreaterThan(0); // the working team has its own stars (2026-12-21); they never reach the saved roster
    for (const b of screen.getAllByRole('button')) fireEvent.click(b); // includes Reset to Games Optimizer
    expect(mine(box.state)).toBe(before);
    cleanup();
    view(<PlayerSheet playerId="a" date={D} onClose={() => {}} />);
    expect(screen.queryByText(/Move to IR|Move off IR/)).toBeNull();
    for (const b of screen.getAllByRole('button')) fireEvent.click(b);
    expect(mine(box.state)).toBe(before);
    cleanup();
    view(<FillSheet date={D} seatKey="C#1" onClose={() => {}} />);
    for (const b of screen.getAllByRole('button')) fireEvent.click(b);
    expect(mine(box.state)).toBe(before);
  });

  it('a lineup edit becomes a matchup-only lineup; choosing the lineup the day already has stores nothing', () => {
    const { box, ctx } = root();
    const model = buildTeamModel(ctx(), 'me');
    const schedule2 = ctx().data.schedule;
    const inherited = { 'C#0': 'a', 'C#1': 'b' };
    expect(makeTeamOverride(model, seats, schedule2, D, inherited)).toBeNull(); // equals the Games Optimizer lineup
    const edited = makeTeamOverride(model, seats, schedule2, D, { 'C#0': 'a', 'C#1': 'c' }) as DayOverride;
    expect(edited.lineup).toEqual({ 'C#0': 'a', 'C#1': 'c' });
    const scoped = teamEditorCtx(ctx(), model, teamDays([D], model.input, seats, schedule2), seats);
    scoped.dispatch({ type: 'setManual', date: D, override: edited });
    expect(box.state.matchup.me.overrides[D]?.lineup).toEqual({ 'C#0': 'a', 'C#1': 'c' });
    expect(box.state.manual[D]?.lineup).toEqual(inherited); // Games Optimizer's lineup is untouched
    scoped.dispatch({ type: 'clearManual', dates: [D] });
    expect(box.state.matchup.me.overrides).toEqual({});
    expect(box.state.manual[D]?.lineup).toEqual(inherited);
  });

  it('the opponent editor edits the opponent only', () => {
    const { box, ctx } = root();
    const model = buildTeamModel(ctx(), 'opponent');
    const scoped = teamEditorCtx(ctx(), model, teamDays([D], model.input, seats, schedule), seats);
    const before = mine(box.state);
    scoped.dispatch({ type: 'setManual', date: D, override: { start: [], sit: [], lineup: { 'C#0': 'y', 'C#1': null } } });
    expect(box.state.matchup.opponent.overrides[D]?.lineup).toEqual({ 'C#0': 'y', 'C#1': null });
    expect(box.state.matchup.me.overrides).toEqual({});
    expect(mine(box.state)).toBe(before);
  });
});

describe('starring opponent players (2026-12-10)', () => {
  const withZ = (st: AppState) => reducer(st, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['z'] } });
  const seatedOf = (ctx: () => AppCtx) => {
    const model = buildTeamModel(ctx(), 'opponent');
    return teamDays([D], model.input, seats, schedule)[0]!.result.seats.flatMap((x) => (x.playerId ? [x.playerId] : []));
  };
  const view = (c: AppCtx, node: React.ReactNode) => render(<PlayerCardProvider><Ctx.Provider value={c}>{node}</Ctx.Provider></PlayerCardProvider>);

  it('the opponent day editor offers the ★ and it writes the opponent roster only; my team still has none', () => {
    const { box, ctx } = root(withZ);
    const model = buildTeamModel(ctx(), 'opponent');
    const days = teamDays([D], model.input, seats, schedule);
    view(teamEditorCtx(ctx(), model, days, seats), <DayLineup date={D} onPlayer={() => {}} onFill={() => {}} />);
    const stars = screen.getAllByLabelText(/^Preferred:/);
    expect(stars.length).toBeGreaterThanOrEqual(3);
    const before = mine(box.state);
    fireEvent.click(screen.getByLabelText(/^Preferred: .*x/));
    expect(box.state.matchup.opponent.roster.find((e) => e.playerId === 'x')?.preferred).toBe(true);
    expect(box.state.matchup.opponent.roster.filter((e) => e.preferred).map((e) => e.playerId)).toEqual(['x']);
    expect(mine(box.state)).toBe(before); // my roster, lineups, trade, league untouched
    cleanup();
    // My team's working copy has stars too (2026-12-21): the flag goes to matchup.me.roster, never to the saved roster.
    box.state = reducer(box.state, { type: 'matchupCopyMyTeam' });
    const mineModel = buildTeamModel(ctx(), 'me');
    view(teamEditorCtx(ctx(), mineModel, teamDays([D], mineModel.input, seats, schedule), seats), <DayLineup date={D} onPlayer={() => {}} onFill={() => {}} />);
    expect(screen.queryAllByLabelText(/^Preferred:/).length).toBeGreaterThan(0);
    const saved = JSON.stringify(box.state.roster);
    fireEvent.click(screen.getAllByLabelText(/^Preferred:/)[0]!);
    expect(box.state.matchup.me.roster!.some((e) => e.preferred)).toBe(true);
    expect(JSON.stringify(box.state.roster)).toBe(saved);
  });

  it('only the preferred toggle is routed from the opponent editor; other roster edits stay blocked', () => {
    const { box, ctx } = root(withZ);
    const model = buildTeamModel(ctx(), 'opponent');
    const scoped = teamEditorCtx(ctx(), model, teamDays([D], model.input, seats, schedule), seats);
    const before = JSON.stringify(box.state.matchup.opponent.roster);
    scoped.dispatch({ type: 'updateEntry', id: 'x', patch: { onIr: true } });
    scoped.dispatch({ type: 'updateEntry', id: 'x', patch: { onIr: true, preferred: true } });
    scoped.dispatch({ type: 'removePlayer', id: 'x' } as Action);
    expect(JSON.stringify(box.state.matchup.opponent.roster)).toBe(before);
    scoped.dispatch({ type: 'updateEntry', id: 'x', patch: { preferred: true } });
    expect(box.state.matchup.opponent.roster.find((e) => e.playerId === 'x')).toMatchObject({ preferred: true, onIr: false });
  });

  it('auto-fill keeps a starred opponent in the lineup; a manual lineup beats the star', () => {
    const { box, ctx } = root(withZ);
    const first = seatedOf(ctx);
    expect(first).toHaveLength(2);
    const left = ['x', 'y', 'z'].find((id) => !first.includes(id))!; // three candidates, two seats: one sits
    const model = buildTeamModel(ctx(), 'opponent');
    teamEditorCtx(ctx(), model, teamDays([D], model.input, seats, schedule), seats).dispatch({ type: 'updateEntry', id: left, patch: { preferred: true } });
    expect(seatedOf(ctx)).toContain(left); // the starred player is now kept
    // A manual lineup that leaves him out wins over the star.
    const others = ['x', 'y', 'z'].filter((id) => id !== left);
    const m2 = buildTeamModel(ctx(), 'opponent');
    teamEditorCtx(ctx(), m2, teamDays([D], m2.input, seats, schedule), seats).dispatch({ type: 'setManual', date: D, override: { start: [], sit: [], lineup: { 'C#0': others[0]!, 'C#1': others[1]! } } });
    const after = seatedOf(ctx);
    expect(after.sort()).toEqual(others.sort());
    expect(after).not.toContain(left);
    expect(box.state.matchup.opponent.roster.find((e) => e.playerId === left)?.preferred).toBe(true); // the star is still set
  });
});


describe('the user\'s team model with roster events (Matchup Planner 2.0)', () => {
  it('with no roster events it is exactly what it was: today\'s roster, no per-date hook', () => {
    const { ctx } = root();
    const m = buildTeamModel(ctx(), 'me');
    expect(m.players.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(m.input.roster.playersOn).toBeUndefined();
  });

  it('with events the user\'s team resolves membership per date from the book; the opponent\'s pool is untouched', () => {
    const { ctx } = root();
    const book = ctx().state.roster;
    const rosterOn = (date: string) => toLineupPlayers(book.filter((e) => (date < '2027-03-02' ? e.playerId !== 'c' : e.playerId !== 'b')), dir);
    const c0 = { ...ctx(), state: { ...ctx().state, roster: book.filter((e) => e.playerId !== 'b') }, rosterBook: book, rosterOn };
    const me = buildTeamModel(c0, 'me');
    expect(me.players.map((p) => p.id)).toEqual(['a', 'b', 'c']); // the book: a dropped player's past seats still resolve
    const days = teamDays(['2027-03-01', '2027-03-02'], me.input, seats, sched([['2027-03-01', 'AAA', 'ZZZ'], ['2027-03-01', 'BBB', 'YYY'], ['2027-03-02', 'AAA', 'ZZZ'], ['2027-03-02', 'CCC', 'XXX']]));
    expect(days[0]!.members.map((p) => p.id)).toEqual(['a', 'b']);
    expect(days[1]!.members.map((p) => p.id)).toEqual(['a', 'c']);
    const opp = buildTeamModel(c0, 'opponent');
    expect(opp.input.roster.playersOn).toBeUndefined();
    expect(opp.players.map((p) => p.id)).toEqual(['x', 'y']);
  });
});
