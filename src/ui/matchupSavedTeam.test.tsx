// @vitest-environment jsdom
// Matchup Planner: start the scenario opponent from a saved Opponent Team (2026-12-18; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Saved Opponent Team as the starting roster").
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { rosterStamp } from '../state/matchupState.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The user's team plus two saved Opponent Teams (Rivals: x, y with y starred and z on IR; Sharks: w) and an empty one (Empty). */
function withTeams(extra?: (s: AppState) => AppState): AppState {
  return seeded((s0) => {
    let s = s0;
    s = reducer(s, { type: 'opponentCreate', id: 'r', name: 'Rivals' });
    s = reducer(s, { type: 'opponentCreate', id: 's', name: 'Sharks' });
    s = reducer(s, { type: 'opponentCreate', id: 'e', name: 'Empty' });
    s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
    s = { ...s, opponents: s.opponents.map((t) => (t.id === 'r' ? { ...t, roster: t.roster.map((e) => (e.playerId === 'y' ? { ...e, preferred: true } : e.playerId === 'z' ? { ...e, onIr: true } : e)) } : t)) };
    s = reducer(s, { type: 'opponentRoster', id: 's', action: { type: 'addPlayers', source: 'import', ids: ['w'] } });
    return extra ? extra(s) : s;
  });
}
const view = <MatchupView onGoSettings={vi.fn()} />;
function mount(initial: AppState = withTeams()) {
  const box: Partial<HarnessBox> = {};
  const r = render(<Host initial={initial} box={box}>{view}</Host>);
  return { box, ...r };
}
// Before an opponent is selected the picker is behind "Select Existing Opponent"; afterwards it is on the roster page.
const picker = () => {
  if (!screen.queryByLabelText('Saved Opponent Team')) fireEvent.click(screen.getByRole('button', { name: 'Select Existing Opponent' }));
  return screen.getByLabelText('Saved Opponent Team') as HTMLSelectElement;
};
const choose = (id: string) => fireEvent.change(picker(), { target: { value: id } });
const status = () => screen.queryByRole('status')?.textContent ?? '';
const ids = (s: AppState) => s.matchup.opponent.roster.map((e) => e.playerId);
const team = (s: AppState, id: string) => s.opponents.find((t) => t.id === id)!;

describe('reducer: matchupUseSavedTeam', () => {
  it('copies the saved roster exactly (IR, stars) and its name, and touches nothing outside the matchup opponent', () => {
    const s = withTeams();
    const next = reducer(s, { type: 'matchupUseSavedTeam', teamId: 'r' });
    expect(next.matchup.opponent.roster).toEqual(team(s, 'r').roster);
    expect(next.matchup.opponent.roster).not.toBe(team(s, 'r').roster);
    expect(next.matchup.opponent.name).toBe('Rivals');
    expect(next.matchup.opponent.source).toEqual({ teamId: 'r', name: 'Rivals', stamp: rosterStamp(team(s, 'r').roster) });
    for (const k of ['roster', 'rosterEvents', 'manual', 'scenario', 'tradeSim', 'league', 'opponents', 'txLog'] as const) expect(next[k]).toBe(s[k]);
    expect(next.matchup.me).toBe(s.matchup.me);
  });
  it('a missing or empty team changes nothing', () => {
    const s = withTeams();
    expect(reducer(s, { type: 'matchupUseSavedTeam', teamId: 'nope' })).toBe(s);
    expect(reducer(s, { type: 'matchupUseSavedTeam', teamId: 'e' })).toBe(s);
  });
  it('reloading the same saved team also resets the "treat as available" choices', () => {
    let s = reducer(withTeams(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    s = reducer(s, { type: 'matchupSetAvailable', team: 'opponent', playerId: 'z', available: true });
    expect(reducer(s, { type: 'matchupUseSavedTeam', teamId: 'r' }).matchup.opponent.available).toBeUndefined();
    expect(reducer(s, { type: 'matchupUseSavedTeam', teamId: 'r' }).matchup.me).toBe(s.matchup.me);
  });
  it('switching teams replaces the pool and clears the previous pool’s lineups, events, log and availability, but keeps the period and saved simulation', () => {
    let s = reducer(withTeams(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: '2027-03-01', override: { start: [], sit: [], lineup: { C1: 'x' } } });
    s = reducer(s, { type: 'matchupSetAvailable', team: 'opponent', playerId: 'z', available: true });
    s = { ...s, matchup: { ...s.matchup, period: { mode: 'thisWeek' } as never, sim: { marker: 1 } as never } };
    const next = reducer(s, { type: 'matchupUseSavedTeam', teamId: 's' });
    expect(ids(next)).toEqual(['w']);
    expect(next.matchup.opponent.name).toBe('Sharks');
    expect(next.matchup.opponent.overrides).toEqual({});
    expect(next.matchup.opponent.available).toBeUndefined();
    expect(next.matchup.opponent.events).toBeUndefined();
    expect(next.matchup.opponent.txLog).toBeUndefined();
    expect(next.matchup.period).toBe(s.matchup.period);
    expect(next.matchup.sim).toBe(s.matchup.sim);
  });
  it('scenario edits never reach the saved team, and saved-team edits never reach the scenario', () => {
    let s = reducer(withTeams(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    const saved = team(s, 'r');
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 'y', patch: { preferred: false } } });
    s = reducer(s, { type: 'matchupOpponentName', name: 'Rivals (what if)' });
    s = reducer(s, { type: 'matchupSetAvailable', team: 'opponent', playerId: 'z', available: true }); // "treat as available" is this matchup's assumption only
    expect(s.matchup.opponent.available).toEqual(['z']);
    expect(team(s, 'r')).toBe(saved);
    expect(team(s, 'r').roster.find((e) => e.playerId === 'z')).toEqual({ playerId: 'z', onIr: true });
    expect(ids(s)).toEqual(['y', 'z', 'gx']);
    const pool = s.matchup.opponent;
    s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'removePlayer', id: 'y' } });
    s = reducer(s, { type: 'opponentRename', id: 'r', name: 'Rivals II' });
    expect(s.matchup.opponent).toBe(pool);
  });
  it('a new matchup clears the source; it is saved and loaded with the matchup, and a malformed source is ignored', () => {
    const s = reducer(withTeams(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    expect(deserialize(serialize(s)).state.matchup.opponent.source).toEqual(s.matchup.opponent.source);
    expect(reducer(s, { type: 'matchupNew' }).matchup.opponent.source).toBeUndefined();
    const raw = JSON.parse(serialize(s));
    raw.matchup.opponent.source = { teamId: 7 };
    expect(deserialize(JSON.stringify(raw)).state.matchup.opponent.source).toBeUndefined();
    expect(ids(deserialize(JSON.stringify(raw)).state)).toEqual(['x', 'y', 'z']);
  });
});

describe('Matchup Planner: choosing a saved Opponent Team', () => {
  it('lists the saved teams with their counts; an empty team cannot be chosen', () => {
    mount();
    const opts = [...picker().options].map((o) => [o.textContent, o.disabled]);
    expect(opts).toEqual([['Start from a saved team…', true], ['Rivals (3 players)', false], ['Sharks (1 player)', false], ['Empty (no players)', true]]);
  });
  it('choosing a team fills the pool from it and names it, with no notification and no standing explanation', () => {
    const { box } = mount();
    choose('r');
    expect(ids(box.state!)).toEqual(['x', 'y', 'z']);
    expect(box.state!.matchup.opponent.name).toBe('Rivals');
    expect(picker().value).toBe('r');
    expect(status()).toBe(''); // nothing to say until it is edited or the saved team changes
    expect(document.body.textContent).not.toMatch(/Using saved team|Changes here never change/);
    expect(screen.queryByRole('button', { name: 'Reload saved roster' })).toBeNull();
    expect(box.toast).not.toHaveBeenCalledWith('Using Rivals');
    expect(screen.getByText('Xavier Xu')).toBeTruthy();
  });
  it('an edit in the matchup is marked and leaves the saved team alone; Reload copies the saved roster again', () => {
    const { box } = mount();
    choose('r');
    const saved = team(box.state!, 'r');
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    expect(screen.getByRole('button', { name: 'Reload saved roster' })).toBeTruthy(); // edited: Reload is offered
    expect(team(box.state!, 'r')).toBe(saved);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reload saved roster' }));
    expect(ids(box.state!)).toEqual(['x', 'y', 'z']);
    expect(screen.queryByRole('button', { name: 'Reload saved roster' })).toBeNull();
  });
  it('a change to the saved team after loading is reported, and the scenario keeps its copy until Reload', () => {
    const { box } = mount();
    choose('r');
    act(() => box.dispatch!({ type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } }));
    expect(ids(box.state!)).toEqual(['x', 'y', 'z']);
    expect(status()).toContain('Rivals has changed on Opponent Teams since it was loaded.');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reload saved roster' }));
    expect(ids(box.state!)).toEqual(['x', 'y', 'z', 'gx']);
    expect(status()).not.toContain('has changed');
  });
  it('switching to another saved team asks first when the pool has players; declining changes nothing', () => {
    const { box } = mount();
    choose('r');
    const before = box.state!.matchup;
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    choose('s');
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('Start from Sharks? This replaces the opponent’s players and lineups in this matchup. Sharks itself is not changed.'));
    expect(box.state!.matchup).toBe(before);
    ask.mockReturnValue(true);
    choose('s');
    expect(ids(box.state!)).toEqual(['w']);
    expect(picker().value).toBe('s');
  });
  it('a renamed saved team is shown by its new name; a deleted one is named as no longer saved and the scenario keeps its players', () => {
    const { box } = mount();
    choose('r');
    act(() => box.dispatch!({ type: 'opponentRename', id: 'r', name: 'Rivals II' }));
    expect([...picker().options].map((o) => o.textContent)).toContain('Rivals II (3 players)');
    act(() => box.dispatch!({ type: 'opponentDelete', id: 'r' }));
    expect(status()).toContain('Started from Rivals, which is no longer a saved team.');
    expect(picker().value).toBe('');
    expect(ids(box.state!)).toEqual(['x', 'y', 'z']);
  });
  it('with no saved teams there is no picker, only a pointer to Opponent Teams; the hand-entered pool works as before', () => {
    mount(seeded());
    fireEvent.click(screen.getByRole('button', { name: 'Select Existing Opponent' }));
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull();
    expect(screen.getByText(/Save your league’s teams in Teams › Opponent Teams/)).toBeTruthy();
  });
  it('a hand-entered pool is not tied to a saved team', () => {
    const { box } = mount();
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } }));
    expect(picker().value).toBe('');
    expect(screen.queryByRole('status')).toBeNull();
    expect(box.state!.matchup.opponent.source).toBeUndefined();
  });
});

describe('Matchup Planner: the two opponent paths (2026-12-21)', () => {
  it('Add New Opponent and Select Existing Opponent are two equal, neutral buttons on one row', () => {
    mount();
    const a = screen.getByRole('button', { name: 'Add New Opponent' });
    const b = screen.getByRole('button', { name: 'Select Existing Opponent' });
    expect(a.parentElement).toBe(b.parentElement);
    expect(a.className).toBe(b.className);
    expect(a.className).not.toMatch(/primary/);
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull(); // neither path is open yet
  });
  it('Add New Opponent opens the hand-entered roster editor without the saved-team picker', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add New Opponent' }));
    expect(screen.getByRole('button', { name: 'Add Players' })).toBeTruthy();
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull();
    expect(screen.queryByText(/Start from a saved team/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull(); // still none once players are added by hand
  });
  it('Select Existing Opponent shows the saved-team picker and keeps its behaviour', () => {
    const { box } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Select Existing Opponent' }));
    expect(screen.getByLabelText('Saved Opponent Team')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add Players' })).toBeNull(); // not the editor yet
    choose('r');
    expect(ids(box.state!)).toEqual(['x', 'y', 'z']);
    expect(screen.getByLabelText('Saved Opponent Team')).toBeTruthy(); // kept on the editor to reload or switch
    expect(screen.getByRole('button', { name: 'Add Players' })).toBeTruthy();
  });
  it('both buttons stay visible and switch the same area in either direction', () => {
    mount();
    const both = () => { expect(screen.getByRole('button', { name: 'Add New Opponent' })).toBeTruthy(); expect(screen.getByRole('button', { name: 'Select Existing Opponent' })).toBeTruthy(); };
    fireEvent.click(screen.getByRole('button', { name: 'Add New Opponent' }));
    both();
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select Existing Opponent' }));
    both();
    expect(screen.getByLabelText('Saved Opponent Team')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Select Existing Opponent' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Add New Opponent' }));
    both();
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Players' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Select Existing Opponent' }));
    choose('r');
    both(); // still both once a saved team is chosen
    fireEvent.click(screen.getByRole('button', { name: 'Add New Opponent' }));
    both();
    expect(screen.queryByLabelText('Saved Opponent Team')).toBeNull();
  });
});
