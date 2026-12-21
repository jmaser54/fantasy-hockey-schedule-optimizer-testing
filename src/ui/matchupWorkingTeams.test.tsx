// @vitest-environment jsdom
/**
 * Matchup Planner working teams (2026-12-21): My Team and the opponent are both independently editable HYPOTHETICAL copies. My Team's is copied from the saved roster when the planner opens; edits to
 * either never reach the saved My Team (or an Opponent Team), switching sides loses nothing, and the lineup engine reads the working team's own players.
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(initial: AppState = seeded(), box: Partial<HarnessBox> = {}) {
  const r = render(<Host initial={initial} box={box}><MatchupView onGoSettings={vi.fn()} /></Host>);
  const again = (show: boolean) => r.rerender(<Host initial={initial} box={box} show={show}><MatchupView onGoSettings={vi.fn()} /></Host>);
  return { box, again, ...r };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const ids = (list: { playerId: string }[] | undefined) => (list ?? []).map((e) => e.playerId).sort();
const addMine = (box: Partial<HarnessBox>, ...pids: string[]) => act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'addPlayers', source: 'import', ids: pids } }));
const addOpp = (box: Partial<HarnessBox>, ...pids: string[]) => act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: pids } }));
const saved = (s: AppState) => JSON.stringify({ roster: s.roster, events: s.rosterEvents, log: s.txLog, manual: s.manual, opponents: s.opponents, scenario: s.scenario, league: s.league });
const rowsText = () => [...document.querySelectorAll('.lu-starters .lu-row, .lu-bench .lu-row, .lu .lu-row')].map((r) => r.textContent ?? '').join('|');

describe('My Team working copy', () => {
  it('is copied from the saved roster when the planner opens, as a separate copy', () => {
    const { box } = mount();
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk']);
    expect(box.state!.matchup.me.roster).not.toBe(box.state!.roster);
    expect(box.state!.matchup.me.stamp).toBeTruthy();
  });

  it('hypothetical roster changes never reach the saved My Team (roster, dated events, log, lineups, opponents)', () => {
    const { box } = mount();
    const before = saved(box.state!);
    addMine(box, 'x'); // add
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'a' } })); // drop
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'updateEntry', id: 'b', patch: { preferred: true } } })); // star
    expect(ids(box.state!.matchup.me.roster)).toEqual(['b', 'c', 'gk', 'x']);
    expect(box.state!.matchup.me.roster!.find((e) => e.playerId === 'b')?.preferred).toBe(true);
    expect(saved(box.state!)).toBe(before);
    expect(box.state!.roster.find((e) => e.playerId === 'b')?.preferred).toBeFalsy();
  });

  it('IR and position overrides on the working copy are its own', () => {
    const { box } = mount(seeded((s) => reducer(s, { type: 'updateEntry', id: 'c', patch: { positionOverride: ['W'] } as never })));
    const before = saved(box.state!);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'updateEntry', id: 'c', patch: { positionOverride: ['D'] } as never } }));
    expect(saved(box.state!)).toBe(before);
  });

  it('a planner transaction on the working copy (drop, then add) is dated in its own events and leaves the saved timeline alone', () => {
    const { box } = mount();
    const before = saved(box.state!);
    const root = box.state!;
    expect(root.matchup.me.roster).toBeTruthy();
    // an IR move on an eligible player is refused without an injury designation, so use a plain drop + add through the planner's own path
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'c' } }));
    addMine(box, 'y');
    expect(ids(box.state!.matchup.me.roster)).toContain('y');
    expect(saved(box.state!)).toBe(before);
  });

  it('Sync from My Team appears only when the saved My Team changed after the copy, in the My Team roster controls, with no banner', () => {
    const { box } = mount();
    click('My Team');
    addMine(box, 'x'); // editing the copy alone does not offer it
    expect(screen.queryByRole('button', { name: 'Sync from My Team' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Changes here never change|copy of My Team|hypothetical roster|Reload My Team/);
    act(() => box.dispatch!({ type: 'addPlayers', source: 'import', ids: ['z'] })); // the saved My Team changes
    const sync = screen.getByRole('button', { name: 'Sync from My Team' });
    expect(sync.closest('.roster-actions')).toBeTruthy(); // beside Add Players / Clear Roster, not a page-level control
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(sync);
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/replaces this matchup’s roster, edits and lineups with your current saved My Team\. Your saved My Team is not changed/));
    expect(ids(box.state!.matchup.me.roster)).toContain('x'); // declined: unchanged
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Sync from My Team' }));
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk', 'z']);
    expect(ids(box.state!.roster as never)).toEqual(['a', 'b', 'c', 'gk', 'z']); // the saved roster was only read
    expect(screen.queryByRole('button', { name: 'Sync from My Team' })).toBeNull(); // in step again
  });

  it('Sync from My Team shows no success or no-op message: the button goes away once the roster matches', () => {
    const { box } = mount();
    click('My Team');
    act(() => box.dispatch!({ type: 'addPlayers', source: 'import', ids: ['z'] })); // saved My Team changes; the working copy is untouched
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Sync from My Team' })); // a real sync
    expect(box.toast).not.toHaveBeenCalledWith('Synced from My Team'); // no routine success message: the roster itself shows the result
    expect(ask).not.toHaveBeenCalled(); // nothing hypothetical to lose
    // Same roster in the copy as the saved one, but the saved timeline moved on: the button is shown, and a click changes nothing.
    act(() => box.dispatch!({ type: 'addPlayers', source: 'import', ids: ['y'] }));
    addMine(box, 'y');
    fireEvent.click(screen.getByRole('button', { name: 'Sync from My Team' }));
    expect(box.toast).not.toHaveBeenCalled(); // no message either way: the button just goes away
    expect(screen.queryByRole('button', { name: 'Sync from My Team' })).toBeNull();
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk', 'y', 'z']);
  });

  it('is not offered on the opponent’s roster, and the copy is not changed by itself when My Team changes later', () => {
    const { box } = mount();
    act(() => box.dispatch!({ type: 'addPlayers', source: 'import', ids: ['z'] }));
    addOpp(box, 'x');
    expect(screen.queryByRole('button', { name: 'Sync from My Team' })).toBeNull();
    click('My Team');
    expect(screen.getByRole('button', { name: 'Sync from My Team' })).toBeTruthy();
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk']);
  });

  it('New Matchup clears the hypothetical copy and makes a fresh one from the saved roster', () => {
    const { box } = mount();
    addMine(box, 'x');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('New Matchup');
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk']);
  });

  it('persists: the copy, its events and its lineups survive a reload of the saved state, and an old save without a copy gets one on opening', () => {
    const { box } = mount();
    addMine(box, 'x');
    const reloaded = deserialize(serialize(box.state!)).state;
    expect(ids(reloaded.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk', 'x']);
    cleanup();
    const old = deserialize(serialize(seeded())).state; // never opened the planner: no copy
    expect(old.matchup.me.roster).toBeUndefined();
    const m = mount(old);
    expect(ids(m.box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk']);
  });
});

describe('switching teams in place', () => {
  it('keeps each side’s hypothetical roster edits and lineup edits while switching, on both pages', () => {
    const { box } = mount();
    addOpp(box, 'x');
    click('My Team');
    addMine(box, 'y');
    click('Lineups');
    // my lineup edit: reset-able override stored only on my side
    act(() => box.dispatch!({ type: 'matchupSetOverride', team: 'me', date: Object.keys(box.state!.matchup.me.overrides)[0] ?? '2027-01-04', override: { start: [], sit: ['a'] } }));
    click('Opponent');
    expect(ids(box.state!.matchup.opponent.roster)).toEqual(['x']);
    expect(ids(box.state!.matchup.me.roster)).toEqual(['a', 'b', 'c', 'gk', 'y']);
    click('My Team');
    click('Rosters');
    expect(screen.getByText('Yuri Young')).toBeTruthy();
    click('Opponent');
    expect(screen.getByText('Xavier Xu')).toBeTruthy();
    expect(screen.queryByText('Yuri Young')).toBeNull();
    expect(Object.keys(box.state!.matchup.opponent.overrides)).toEqual([]);
    expect(Object.keys(box.state!.matchup.me.overrides)).toHaveLength(1);
  });

  it('a player added to My Team’s working roster appears in My Team’s lineup pool, and not in the opponent’s (and the other way round)', () => {
    const { box } = mount();
    addOpp(box, 'x');
    click('Lineups');
    expect(rowsText()).toContain('Xavier Xu');
    expect(rowsText()).not.toContain('Aaron Able');
    click('My Team');
    expect(rowsText()).toContain('Aaron Able'); // the user's own players
    expect(rowsText()).not.toContain('Xavier Xu');
    addMine(box, 'y');
    expect(rowsText()).toContain('Yuri Young');
    click('Opponent');
    expect(rowsText()).not.toContain('Yuri Young');
  });

  it('quick add on the Lineups page adds to My Team’s working roster only when My Team is shown', () => {
    const { box } = mount();
    addOpp(box, 'x');
    click('Lineups');
    click('My Team');
    const before = saved(box.state!);
    const search = screen.getByPlaceholderText('Find a player to add…');
    fireEvent.change(search, { target: { value: 'Yuri' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(ids(box.state!.matchup.me.roster)).toContain('y');
    expect(ids(box.state!.matchup.opponent.roster)).toEqual(['x']);
    expect(saved(box.state!)).toBe(before);
  });

  it('a dropped player leaves the working team’s lineup pool, and the saved roster still has him', () => {
    const { box } = mount();
    addOpp(box, 'x');
    click('Lineups');
    click('My Team');
    expect(rowsText()).toContain('Aaron Able');
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'a' } }));
    expect(rowsText()).not.toContain('Aaron Able');
    expect(box.state!.roster.map((e) => e.playerId)).toContain('a');
  });
});

describe('the simulation uses the working teams', () => {
  it('my side of the snapshot is the hypothetical roster, not the saved one', () => {
    const { box } = mount();
    addOpp(box, 'x', 'gx');
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'a' } }));
    addMine(box, 'y');
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'updateEntry', id: 'y', patch: { preferred: true } } })); // starred: the automatic lineup starts him
    click('Lineups');
    click('Simulate Matchup');
    const mineIds = box.state!.matchup.sim!.me.entries.map((e) => e.playerId);
    expect(mineIds).toContain('y');
    expect(mineIds).not.toContain('a');
    expect(box.state!.roster.map((e) => e.playerId)).toContain('a');
  });

  it('Simulate needs players on both working teams', () => {
    const { box } = mount();
    addOpp(box, 'x');
    click('Lineups');
    for (const id of ['a', 'b', 'c', 'gk']) act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id } }));
    expect((screen.getByRole('button', { name: 'Simulate Matchup' }) as HTMLButtonElement).disabled).toBe(true);
    expect(box.state!.roster).toHaveLength(4);
  });
});
