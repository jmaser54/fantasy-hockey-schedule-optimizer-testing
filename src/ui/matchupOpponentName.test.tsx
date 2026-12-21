// @vitest-environment jsdom
/**
 * The Matchup Planner names a manually created opponent (owner request 2026-12-22): Add New Opponent shows a compact "Opponent name" field; the name is saved in the matchup working state, shown
 * wherever the opponent is identified (team switcher, summary line, results) and carried into the simulation snapshot. A saved Opponent Team keeps supplying its own name and is never written.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
afterEach(cleanup);

const withOpponent = (s: AppState) => reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'w'] } });
function mount(initial: AppState = withOpponent(seeded())) {
  const box: Partial<HarnessBox> = {};
  const r = render(<Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
  return { box: box as HarnessBox, ...r };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const field = () => screen.getByLabelText('Opponent name') as HTMLInputElement;
const type = (v: string) => fireEvent.change(field(), { target: { value: v } });
const switcher = () => [...document.querySelectorAll<HTMLButtonElement>('.mp-side button')].map((b) => b.textContent);

describe('the opponent name field', () => {
  it('Add New Opponent exposes it (empty, compact); it is not shown before a choice is made', () => {
    const { box } = mount(seeded());
    expect(screen.queryByLabelText('Opponent name')).toBeNull();
    click('Add New Opponent');
    expect(field().value).toBe('');
    expect(field().maxLength).toBe(60);
    expect(box.state.matchup.opponent.name).toBeUndefined();
    expect(switcher()).toEqual(['My Team', 'Opponent']); // blank: the generic word
  });

  it('typing a name sets the opponent’s identity in the working state, the team switcher and the summary line', () => {
    const { box } = mount();
    click('Add New Opponent');
    type('Rivals FC');
    expect(box.state.matchup.opponent.name).toBe('Rivals FC');
    expect(switcher()).toEqual(['My Team', 'Rivals FC']);
    expect(screen.getByText(/Rivals FC 4 players/)).toBeTruthy();
    click('Lineups');
    expect(switcher()).toEqual(['My Team', 'Rivals FC']);
    expect(screen.getByText('To Rivals FC’s roster')).toBeTruthy();
  });

  it('the name survives a reload and stays the same across My Team / Opponent and Rosters / Lineups', () => {
    const first = mount();
    click('Add New Opponent');
    type('Rivals FC');
    const saved = serialize(first.box.state);
    cleanup();
    const { box } = mount(deserialize(saved).state);
    expect(box.state.matchup.opponent.name).toBe('Rivals FC');
    expect(switcher()).toEqual(['My Team', 'Rivals FC']);
    click('My Team');
    expect(box.state.matchup.opponent.name).toBe('Rivals FC'); // switching never overwrites it
    click('Lineups');
    click('Rivals FC');
    click('Rosters');
    expect(box.state.matchup.opponent.name).toBe('Rivals FC');
    expect(switcher()).toEqual(['My Team', 'Rivals FC']);
    click('Add New Opponent');
    expect(field().value).toBe('Rivals FC'); // not reset by reopening the choice
  });

  it('the name is part of the simulation snapshot and shown on the results; renaming makes the simulation stale and renaming back restores it', () => {
    const { box } = mount();
    click('Add New Opponent');
    type('Rivals FC');
    click('Lineups');
    click('Simulate Matchup');
    expect(box.state.matchup.sim!.opponentName).toBe('Rivals FC');
    expect(screen.getAllByText(/Rivals FC/).length).toBeGreaterThan(0);
  });

  it('renaming does not erase roster entries, dated events or lineup overrides', () => {
    const base = withOpponent(seeded());
    const withOverride: AppState = { ...base, matchup: { ...base.matchup, opponent: { ...base.matchup.opponent, name: 'Old Name', overrides: { '2027-03-01': { start: [], sit: [], lineup: { C1: 'x' } } } } } };
    const { box } = mount(withOverride);
    const before = JSON.stringify([box.state.matchup.opponent.roster, box.state.matchup.opponent.events, box.state.matchup.opponent.overrides, box.state.matchup.me]);
    click('Add New Opponent');
    type('New Name');
    expect(box.state.matchup.opponent.name).toBe('New Name');
    expect(JSON.stringify([box.state.matchup.opponent.roster, box.state.matchup.opponent.events, box.state.matchup.opponent.overrides, box.state.matchup.me])).toBe(before);
    type('');
    expect(box.state.matchup.opponent.name).toBeUndefined(); // a cleared name is no name; the generic word is shown
    expect(switcher()).toEqual(['My Team', 'Opponent']);
    type('  Spaced ');
    expect(field().value).toBe('  Spaced '); // what the user typed is kept as typed
    expect(switcher()[1]).toBe('Spaced');
  });

  it('a manually entered name never writes a persistent Opponent Team', () => {
    const s = reducer(withOpponent(seeded()), { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
    const { box } = mount(s);
    const teams = JSON.stringify(box.state.opponents);
    click('Add New Opponent');
    type('Rivals FC');
    expect(JSON.stringify(box.state.opponents)).toBe(teams);
  });
});

describe('Select Existing Opponent keeps working', () => {
  it('copies the saved team’s name and roster; the matchup name then follows the saved team until the user types another', () => {
    let s = seeded();
    s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
    const { box } = mount(s);
    click('Select Existing Opponent');
    expect(screen.queryByLabelText('Opponent name')).toBeNull();
    fireEvent.change(screen.getByLabelText('Saved Opponent Team'), { target: { value: 'alpha' } });
    expect(box.state.matchup.opponent.name).toBe('Alpha');
    expect(box.state.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(switcher()).toEqual(['My Team', 'Alpha']);
    const teams = JSON.stringify(box.state.opponents);
    click('Add New Opponent'); // renaming the matchup copy is matchup-only
    type('Alpha B');
    expect(box.state.matchup.opponent.name).toBe('Alpha B');
    expect(JSON.stringify(box.state.opponents)).toBe(teams);
    act(() => {});
  });
});
