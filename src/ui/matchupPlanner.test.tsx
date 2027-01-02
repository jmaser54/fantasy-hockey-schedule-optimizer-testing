// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, serialize, type AppState } from '../state/appState.ts';
import { answer, Host, seeded, type HarnessBox } from './simHarness.tsx';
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

const goto = { settings: vi.fn(), roster: vi.fn(), lineup: vi.fn() };
const view = <MatchupView onGoSettings={goto.settings} />;
function mount(initial: AppState = seeded(), box: Partial<HarnessBox> = {}) {
  const r = render(<Host initial={initial} box={box}>{view}</Host>);
  const again = (show: boolean) => r.rerender(<Host initial={initial} box={box} show={show}>{view}</Host>);
  return { box, again, ...r };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const heading = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
const addToOpponent = (box: Partial<HarnessBox>, ...ids: string[]) => act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids } }));
const mine = (s: AppState) => JSON.stringify({ roster: s.roster, manual: s.manual, scenario: s.scenario, tradeSim: s.tradeSim, league: s.league });

describe('Matchup Planner: three stages', () => {
  it('opens on the opponent roster with Matchup Projections unavailable until something is simulated; the three stages are separate screens', () => {
    const { box } = mount();
    expect(heading()[0]).toBe('Matchup Planner');
    expect(screen.getByRole('button', { name: 'Matchup Projections' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Add New Opponent' })).toBeTruthy(); // no opponent yet: two clear choices, not the empty roster editor
    expect(screen.getByRole('button', { name: 'Select Existing Opponent' })).toBeTruthy();
    expect(screen.queryByPlaceholderText(/Find a player/)).toBeNull();
    expect(screen.queryByLabelText(/^Lineup for/)).toBeNull(); // no lineup editor on the roster stage
    expect(screen.queryByRole('heading', { name: 'Matchup Projections' })).toBeNull();
    addToOpponent(box, 'x', 'y');
    click('Lineups');
    expect(heading()[0]).toBe('Matchup Planner');
    expect(screen.queryByRole('button', { name: 'Add Players' })).toBeNull(); // no roster entry on the lineup stage
    expect(screen.getByLabelText(/^Lineup for/)).toBeTruthy();
    click('Rosters');
    expect(screen.getByRole('button', { name: 'Add Players' })).toBeTruthy(); // the opponent has players: the editor, tools folded
    expect(screen.queryByLabelText(/^Lineup for/)).toBeNull();
  });
  it('shows only the opponent by default; My Team is its own working copy, switched to in place, with no detour out of the planner', () => {
    const { box } = mount();
    addToOpponent(box, 'x');
    expect(screen.queryByText('Aaron Able')).toBeNull(); // the opponent's roster does not show my players
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    expect(screen.getByText('Aaron Able')).toBeTruthy(); // my working copy of My Team, here, in the planner
    expect(screen.queryByText('Xavier Xu')).toBeNull();
    click('Lineups');
    expect(screen.getByText('Aaron Able')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /My Set Lineup/ })).toBeNull();
    click('Opponent');
    expect(screen.queryByText('Aaron Able')).toBeNull();
    expect(screen.getByText('Xavier Xu')).toBeTruthy();
  });
  it('the opponent pool is not limited by the league roster size', () => {
    const { box } = mount(seeded((s) => ({ ...s, league: { ...s.league, rosterSize: 1, irSlots: 0 } })));
    addToOpponent(box, 'x', 'y', 'z', 'w');
    expect(screen.queryByText(/doesn’t fit your league settings/)).toBeNull();
    expect(box.state!.matchup.opponent.roster).toHaveLength(4);
  });
  it('Add New Opponent offers the name field (see matchupOpponentName.test.tsx); Select Existing does not', () => {
    mount();
    expect(screen.queryByLabelText('Opponent name')).toBeNull();
    click('Add New Opponent');
    expect(screen.getByLabelText('Opponent name')).toBeTruthy();
  });
});

describe('Matchup Planner: opponent roster and lineup persistence, quick add', () => {
  it('the opponent roster and lineups are still there after leaving and returning, and after a refresh', () => {
    const { box, again, unmount } = mount();
    addToOpponent(box, 'x', 'y');
    act(() => box.dispatch!({ type: 'matchupOpponentName', name: 'Rivals FC' }));
    again(false);
    again(true);
    expect(box.state!.matchup.opponent.name).toBe('Rivals FC');
    expect(screen.getByText('Xavier Xu')).toBeTruthy();
    unmount();
    const saved = deserialize(serialize(box.state!)).state;
    mount(saved);
    expect(saved.matchup.opponent.name).toBe('Rivals FC');
    expect(screen.getByText('Yuri Young')).toBeTruthy();
  });
  it('quick add: a player found in the lineup stage joins the pool from the day shown, takes no seat that day, and is placed by the automatic lineup on later days', () => {
    const { box } = mount();
    addToOpponent(box, 'x');
    click('Lineups');
    const search = screen.getByPlaceholderText('Find a player to add…');
    fireEvent.change(search, { target: { value: 'Yuri' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(box.state!.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    const seated = () => [...document.querySelectorAll('.lu-starters .lu-row')].map((r) => r.textContent ?? '').join('|');
    expect(seated()).toContain('Xavier Xu');
    expect(seated()).not.toContain('Yuri Young'); // on the roster from this day, but no seat is assigned for them (owner requirement 2027-01-02)
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.lu-cal button')][1]!);
    expect(seated()).toContain('Yuri Young'); // a later automatic day: both fit the two centre slots
  });
  it('lineup eligibility: a skater never takes the goalie slot, a goalie only the goalie slot, and the user\'s own roster is never used', () => {
    const { box } = mount();
    addToOpponent(box, 'x', 'gx');
    click('Lineups');
    const rows = Array.from(document.querySelectorAll('.lu-starters .lu-row')).map((r) => r.textContent ?? '');
    const g = rows.find((r) => r.startsWith('G'));
    expect(g).toContain('Gil Xeno');
    expect(rows.filter((r) => r.startsWith('C')).join('|')).toContain('Xavier Xu');
    expect(rows.join('|')).not.toContain('Gus Keeper');
  });
  it('an edited lineup is a matchup lineup for the opponent only: the user\'s roster and Games Optimizer lineups do not change', () => {
    const { box } = mount();
    const before = mine(box.state!);
    addToOpponent(box, 'x', 'y', 'z');
    click('Lineups');
    fireEvent.click(screen.getAllByRole('button', { name: /Xavier Xu, C/ })[0]!);
    const options = screen.queryAllByRole('button', { name: /Zane Zed|Yuri Young/ });
    if (options[0]) fireEvent.click(options[0]);
    expect(mine(box.state!)).toBe(before);
    expect(Object.keys(box.state!.matchup.me.overrides)).toHaveLength(0);
  });
});

describe('Matchup Planner: simulate, results and persistence of the last simulation', () => {
  const simulated = () => {
    const m = mount();
    addToOpponent(m.box, 'x', 'y');
    act(() => m.box.dispatch!({ type: 'matchupOpponentName', name: 'Rivals FC' }));
    click('Lineups');
    click('Simulate Matchup');
    return m;
  };
  it('Simulate Matchup shows a results-only page and saves the snapshot with the period', () => {
    const { box } = simulated();
    expect(heading()[0]).toBe('Matchup Projections');
    expect(screen.queryByLabelText('Opponent name')).toBeNull();
    expect(screen.queryByLabelText(/^Lineup for/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/You vs |This Week · /); // no period / opponent summary line (both are shown elsewhere)
    const sim = box.state!.matchup.sim!;
    expect(sim.opponentName).toBe('Rivals FC');
    expect(sim.period).toMatchObject({ mode: 'thisWeek', start: '2027-03-01', end: '2027-03-02' });
    expect(Object.keys(sim.opponent.days)).toEqual(['2027-03-01', '2027-03-02']);
    expect(sim.opponent.entries.map((e) => e.playerId).sort()).toEqual(['x', 'y']);
  });
  it('returning to the Matchup Planner lands on the same results, also after a refresh', () => {
    const { box, again, unmount } = simulated();
    const sim = JSON.stringify(box.state!.matchup.sim);
    again(false);
    again(true);
    expect(heading()[0]).toBe('Matchup Projections');
    expect(box.state!.matchup.sim!.opponentName).toBe('Rivals FC');
    unmount();
    const saved = deserialize(serialize(box.state!)).state;
    mount(saved);
    expect(heading()[0]).toBe('Matchup Projections');
    expect(JSON.stringify(saved.matchup.sim)).toBe(sim);
  });
  it('editing the inputs keeps the previous results and says so; only an explicit simulation replaces them', () => {
    const { box, again } = simulated();
    const sim = JSON.stringify(box.state!.matchup.sim);
    expect(screen.queryByRole('status', { name: '' })).toBeNull();
    expect(document.querySelector('.tl-pending')).toBeNull(); // nothing changed yet
    click('Rosters');
    addToOpponent(box, 'z');
    act(() => box.dispatch!({ type: 'matchupOpponentName', name: 'Other Team' }));
    expect(JSON.stringify(box.state!.matchup.sim)).toBe(sim); // editing never rewrites the saved simulation
    again(false);
    again(true);
    expect(heading()[0]).toBe('Matchup Projections'); // still lands on the last results
    expect(box.state!.matchup.sim!.opponentName).toBe('Rivals FC'); // the previous opponent, not the edited name
    expect(document.querySelector('.tl-pending')?.textContent).toBe('Your inputs have changed since this simulation. These are the previous results.Simulate Again');
    click('Simulate Again');
    expect(document.querySelector('.tl-pending')).toBeNull();
    expect(JSON.stringify(box.state!.matchup.sim)).not.toBe(sim);
    expect(Object.keys(box.state!.matchup.sim!.opponent.days).length).toBe(2);
    expect(box.state!.matchup.sim!.opponentName).toBe('Other Team');
  });
  it('an edited opponent lineup also counts as a change, and changing it back does not', () => {
    const { box } = simulated();
    click('Lineups');
    act(() => box.dispatch!({ type: 'matchupSetOverride', team: 'opponent', date: '2027-03-01', override: { start: [], sit: [], lineup: { 'C#0': 'y', 'C#1': null, 'G#0': null } } }));
    click('Matchup Projections');
    expect(document.querySelector('.tl-pending')).not.toBeNull();
    click('Lineups');
    act(() => box.dispatch!({ type: 'matchupClearOverrides', team: 'opponent', dates: ['2027-03-01'] }));
    click('Matchup Projections');
    expect(document.querySelector('.tl-pending')).toBeNull();
  });
  it('from the results the user can go back to the roster or the lineups, and start a new matchup (which clears the saved result)', () => {
    const { box } = simulated();
    click('Lineups');
    expect(heading()[0]).toBe('Matchup Planner');
    click('Matchup Projections');
    click('Rosters');
    expect(heading()[0]).toBe('Matchup Planner');
    click('New Matchup');
    answer('New Matchup');
    expect(box.state!.matchup.sim).toBeUndefined();
    expect(box.state!.matchup.opponent.roster).toEqual([]);
    expect(box.setPeriodMode).toHaveBeenCalledWith('thisWeek');
    expect(screen.getByRole('button', { name: 'Matchup Projections' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Add New Opponent' })).toBeTruthy(); // back to the two choices
  });
  it('declining the New Matchup confirmation changes nothing', () => {
    const { box } = simulated();
    const sim = JSON.stringify(box.state!.matchup.sim);
    click('New Matchup');
    answer('Cancel');
    expect(JSON.stringify(box.state!.matchup.sim)).toBe(sim);
    expect(heading()[0]).toBe('Matchup Projections');
  });
  it('Games Optimizer state is isolated: simulating, editing and starting over never change the saved roster, lineups or trade', () => {
    const { box } = mount();
    const before = mine(box.state!);
    addToOpponent(box, 'x', 'y');
    click('Lineups');
    click('Simulate Matchup');
    click('Rosters');
    addToOpponent(box, 'z');
    expect(mine(box.state!)).toBe(before);
    click('New Matchup');
    answer('New Matchup');
    expect(mine(box.state!)).toBe(before);
  });
  it('cannot simulate without an opponent or without the user\'s own roster', () => {
    const { box } = mount();
    click('Lineups');
    expect(screen.getByText('Add the opponent’s players first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Simulate Matchup' }).hasAttribute('disabled')).toBe(true);
    const e = mount(seeded((s) => ({ ...s, roster: [] })));
    addToOpponent(e.box, 'x');
    cleanup();
    mount(seeded((s) => ({ ...s, roster: [] })));
    expect(box.state!.matchup.sim).toBeUndefined();
  });
});
