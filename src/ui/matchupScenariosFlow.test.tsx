// @vitest-environment jsdom
/**
 * Saved Matchup scenarios through the actual Matchup Planner page (owner request 2026-12-23): save, open, edit, Save As, rename, delete, reload, storage failure, simulation after reopening and the
 * roster limits when a scenario is opened. The working rosters of both teams, the opponent's name and both teams' lineups travel with a scenario; My Team and the Opponent Teams are never written.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { scenarioSnapshot } from '../state/matchupScenarios.ts';
import { D1, Host, league as harnessLeague, seeded, type HarnessBox } from './simHarness.tsx';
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

/** My Team (a, b, c, gk) and its planner copy, an opponent pool named "Rivals FC" (x, y, z, w), one saved Opponent Team, a lineup decision for each side. */
function world(): AppState {
  let s = seeded();
  s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
  s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'w'] } });
  s = reducer(s, { type: 'matchupOpponentName', name: 'Rivals FC' });
  s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: D1, override: { start: [], sit: [], lineup: { C1: 'y' } } });
  s = reducer(s, { type: 'matchupSetOverride', team: 'me', date: D1, override: { start: [], sit: [], lineup: { C1: 'b' } } });
  return s;
}
function mount(initial: AppState = world(), box: Partial<HarnessBox> = {}) {
  const r = render(<Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
  return { box: box as HarnessBox, ...r };
}
const bar = () => screen.getByRole('region', { name: 'Saved scenarios' });
const click = (name: string | RegExp) => fireEvent.click(within(bar()).getByRole('button', { name }));
const nameField = () => within(bar()).getByLabelText('Scenario name') as HTMLInputElement;
const now = () => bar().querySelector('.mp-sc-now')?.textContent ?? '';
const formSave = () => fireEvent.click(within(nameField().closest('form') as HTMLElement).getByRole('button', { name: 'Save' }));
const saveAs = (name: string) => {
  click(within(bar()).queryByRole('button', { name: 'Save As' }) ? 'Save As' : 'Save');
  fireEvent.change(nameField(), { target: { value: name } });
  formSave();
};
const outside = (s: AppState) => JSON.stringify({ roster: s.roster, rosterEvents: s.rosterEvents, manual: s.manual, opponents: s.opponents, league: s.league, txLog: s.txLog });
const reload = (box: HarnessBox) => {
  const saved = serialize(box.state);
  cleanup();
  return mount(deserialize(saved).state);
};

describe('Saved scenarios on the Matchup Planner page', () => {
  it('the Saved Scenarios control is on the planner itself, on every stage, and names the open scenario', () => {
    mount();
    expect(now()).toBe('ScenarioUnsaved matchup');
    saveAs('Week 1');
    expect(now()).toBe('ScenarioWeek 1Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    expect(now()).toBe('ScenarioWeek 1Saved');
    click('Saved Scenarios (1)');
    expect(within(bar()).getByText('Open')).toBeTruthy(); // the open scenario is marked in the list
  });

  it('saves both teams’ working rosters, dated events, lineup decisions and the typed opponent name; reopening restores all of it', () => {
    const { box } = mount();
    // Both teams make decisions the saved My Team does not have: My Team drops a player (a dated event), the opponent drops one.
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'w' } }));
    act(() => box.dispatch({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'c' } }));
    saveAs('Version A');
    const saved = box.state.matchupScenarios[0]!;
    expect(saved.matchup.opponent.name).toBe('Rivals FC');
    expect(saved.matchup.opponent.roster.map((e) => e.playerId)).not.toContain('w');
    expect(saved.matchup.me.roster?.map((e) => e.playerId)).not.toContain('c');
    expect(saved.matchup.opponent.overrides[D1]!.lineup).toEqual({ C1: 'y' });
    expect(saved.matchup.me.overrides[D1]!.lineup).toEqual({ C1: 'b' });
    const before = JSON.stringify(scenarioSnapshot(box.state.matchup));
    // The working matchup is then started over (New Matchup keeps the saved scenario) and the scenario reopened.
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    expect(box.state.matchup.opponent.roster).toEqual([]);
    expect(box.state.matchupScenarios).toHaveLength(1); // New Matchup does not delete saved scenarios
    expect(now()).toBe('ScenarioUnsaved matchup');
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Open Version A' }));
    expect(JSON.stringify(scenarioSnapshot(box.state.matchup))).toBe(before);
    expect(box.state.matchup.scenarioId).toBe(saved.id);
    expect(now()).toBe('ScenarioVersion ASaved');
    expect(document.querySelector('.mp-side-opp')!.textContent).toBe('Rivals FC');
  });

  it('opening, saving and deleting scenarios never changes the saved My Team or the Opponent Teams', () => {
    const { box } = mount();
    const before = outside(box.state);
    saveAs('A');
    saveAs('B');
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    click('Save');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Saved Scenarios (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    click('Saved Scenarios (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Delete A' }));
    expect(outside(box.state)).toBe(before);
  });

  it('saving changes to an opened scenario updates it in place (no duplicate); Save As makes an independent copy', () => {
    const { box } = mount();
    saveAs('A');
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    expect(now()).toBe('ScenarioAUnsaved changes');
    const original = JSON.stringify(box.state.matchupScenarios[0]!.matchup);
    click('Save As'); // a second version, not a replacement
    fireEvent.change(nameField(), { target: { value: 'A v2' } });
    formSave();
    expect(box.state.matchupScenarios.map((s) => s.name)).toEqual(['A', 'A v2']);
    expect(JSON.stringify(box.state.matchupScenarios[0]!.matchup)).toBe(original); // A itself was not touched
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'y' } }));
    click('Save');
    expect(box.state.matchupScenarios).toHaveLength(2); // saving updated A v2 in place
    expect(box.state.matchupScenarios[1]!.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['z', 'w']);
    expect(JSON.stringify(box.state.matchupScenarios[0]!.matchup)).toBe(original);
  });

  it('editing an opened scenario does not change its saved copy until Save; opening one scenario leaves the others alone', () => {
    const { box } = mount();
    saveAs('A');
    saveAs('B');
    const copies = JSON.stringify(box.state.matchupScenarios);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('Saved Scenarios (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'z' } }));
    expect(now()).toBe('ScenarioAUnsaved changes');
    expect(JSON.stringify(box.state.matchupScenarios)).toBe(copies);
  });

  it('survives a reload: the collection, the open link and an unsaved edit', () => {
    const { box } = mount();
    saveAs('A');
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    const again = reload(box);
    expect(again.box.state.matchupScenarios).toEqual(box.state.matchupScenarios);
    expect(now()).toBe('ScenarioAUnsaved changes');
    click('Saved Scenarios (1)');
    expect(screen.getByRole('button', { name: 'Open A' })).toBeTruthy();
  });

  it('names: empty and duplicate names are refused inline and nothing is saved; a rename keeps the content', () => {
    const { box } = mount();
    click('Save');
    fireEvent.change(nameField(), { target: { value: '   ' } });
    formSave();
    expect(within(bar()).getByRole('alert').textContent).toBe('Enter a scenario name.');
    expect(box.state.matchupScenarios).toEqual([]);
    fireEvent.change(nameField(), { target: { value: 'First' } });
    formSave();
    click('Save As');
    fireEvent.change(nameField(), { target: { value: 'first' } });
    formSave();
    expect(within(bar()).getByRole('alert').textContent).toBe('A scenario named “first” already exists.');
    expect(box.state.matchupScenarios).toHaveLength(1);
    fireEvent.click(within(bar()).getByRole('button', { name: 'Cancel' }));
    click('Saved Scenarios (1)');
    const content = JSON.stringify(box.state.matchupScenarios[0]!.matchup);
    fireEvent.click(screen.getByRole('button', { name: 'Rename First' }));
    fireEvent.change(nameField(), { target: { value: 'Renamed' } });
    formSave();
    expect(box.state.matchupScenarios[0]!.name).toBe('Renamed');
    expect(JSON.stringify(box.state.matchupScenarios[0]!.matchup)).toBe(content);
  });

  it('deleting asks first; cancelling keeps it', () => {
    const { box } = mount();
    saveAs('A');
    click('Saved Scenarios (1)');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete A' }));
    expect(ask).toHaveBeenCalled();
    expect(box.state.matchupScenarios).toHaveLength(1);
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Delete A' }));
    expect(box.state.matchupScenarios).toEqual([]);
  });

  it('a storage failure is shown and a scenario is never reported as saved', () => {
    const box: Partial<HarnessBox> = { storageFailed: true };
    mount(world(), box);
    saveAs('A');
    expect(now()).toBe('ScenarioANot saved: browser storage unavailable');
    expect(now()).not.toMatch(/Saved$/);
    expect(within(bar()).getByRole('alert').textContent).toMatch(/storage is blocked or full/);
  });

  it('the working matchup is usable without saving: nothing is created until the user saves', () => {
    const { box } = mount();
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    expect(box.state.matchupScenarios).toEqual([]);
    expect(now()).toBe('ScenarioUnsaved matchup');
  });
});

describe('simulation and roster limits after reopening', () => {
  it('a reopened scenario with a simulation shows the results of its saved inputs, not marked as changed; one without simulates normally', () => {
    const { box } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Matchup' }));
    expect(box.state.matchup.sim!.opponentName).toBe('Rivals FC');
    saveAs('Simulated');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Open Simulated' }));
    expect(screen.getByRole('heading', { name: 'Matchup Projections' })).toBeTruthy(); // lands on the results of the saved inputs
    expect(screen.queryByText(/Your inputs have changed since this simulation/)).toBeNull(); // not stale: the saved lineups are the live ones
    expect(screen.getAllByText(/Rivals FC/).length).toBeGreaterThan(0);
    // An edit after reopening makes the results previous ones, never silently current.
    act(() => box.dispatch({ type: 'matchupOpponentName', name: 'Rivals FC 2' }));
    expect(screen.getByText(/Your inputs have changed since this simulation/)).toBeTruthy();
  });

  it('a scenario saved over the league’s limit is locked when opened: warning, no Lineups, until Drop / Move to IR fit it', () => {
    // A 3 / 0 league; the scenario's opponent holds 5 active players (saved by an older build or under other league settings).
    const lg = { ...harnessLeague, rosterSize: 3, irSlots: 0 };
    let s: AppState = { ...initialState(), league: lg };
    s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] });
    s = reducer(s, { type: 'matchupCopyMyTeam' });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'w', 'gx'] } });
    s = reducer({ ...s, matchup: { ...s.matchup } }, { type: 'matchupScenarioSaveNew', id: 'a', name: 'Too big', savedAt: 't' });
    s = reducer(s, { type: 'matchupNew' });
    const { box } = mount(s);
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Open Too big' }));
    expect(box.state.matchup.opponent.resolveImport).toBe(true);
    expect(screen.getByText('Roster is over the limit. Drop or move a player to IR.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Lineups' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(bar()).getByRole('button', { name: 'Save As' }) as HTMLButtonElement).disabled).toBe(true);
    for (const n of ['x', 'y']) fireEvent.click(within(screen.getByText(({ w: 'Walt West', x: 'Xavier Xu', y: 'Yuri Young', z: 'Zane Zed' })[n as 'x']).closest('.rrow') as HTMLElement).getByRole('button', { name: 'Drop' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'Lineups' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('older saves', () => {
  it('a save with no scenario collection loads with none; an unversioned array and a versioned collection both load', () => {
    const s = reducer(world(), { type: 'matchupScenarioSaveNew', id: 'a', name: 'A', savedAt: 't' });
    const raw = JSON.parse(serialize(s));
    expect(raw.matchupScenarios).toMatchObject({ v: 1, items: [{ id: 'a', name: 'A' }] });
    const bare = { ...raw, matchupScenarios: raw.matchupScenarios.items };
    expect(deserialize(JSON.stringify(bare)).state.matchupScenarios.map((x) => x.id)).toEqual(['a']);
    delete raw.matchupScenarios;
    delete raw.matchup.scenarioId;
    const old = deserialize(JSON.stringify(raw)).state;
    expect(old.matchupScenarios).toEqual([]);
    expect(old.matchup.opponent.name).toBe('Rivals FC');
  });
  it('scenario records hold ids and choices only: no player, schedule or projection datasets', () => {
    const s = reducer(world(), { type: 'matchupScenarioSaveNew', id: 'a', name: 'A', savedAt: 't' });
    const text = JSON.stringify(s.matchupScenarios);
    expect(text).not.toMatch(/Aaron Able|nhlId|"team":"AAA"|schedule/);
    expect(text.length).toBeLessThan(6000);
  });

  it('Save until the matchup is a saved scenario, Save As from then on, whatever its name or edits say; the count is the real one, on the left', () => {
    let { box } = mount();
    const buttons = () => [...bar().querySelectorAll('.mp-sc-actions button')].map((b) => b.textContent);
    const edit = (id: string) => act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id } }));
    const openIt = (name: string) => { click(/^Saved Scenarios/); fireEvent.click(screen.getByRole('button', { name: `Open ${name}` })); };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    expect(buttons()).toEqual(['Saved Scenarios (0)', 'Save']); // it has an opponent name and lineups, and was never saved
    edit('w');
    expect(buttons()).toEqual(['Saved Scenarios (0)', 'Save']);
    saveAs('A');
    expect(buttons()).toEqual(['Saved Scenarios (1)', 'Save As']);
    edit('x');
    expect(buttons()).toEqual(['Saved Scenarios (1)', 'Save', 'Save As']); // Save updates A, Save As leaves it
    ({ box } = reload(box));
    expect(buttons()).toEqual(['Saved Scenarios (1)', 'Save', 'Save As']);
    const a = JSON.stringify(box.state.matchupScenarios[0]);
    saveAs('B');
    expect(buttons()).toEqual(['Saved Scenarios (2)', 'Save As']);
    edit('y');
    click('Save');
    expect(JSON.stringify(box.state.matchupScenarios[0])).toBe(a);
    openIt('A');
    expect(buttons()).toEqual(['Saved Scenarios (2)', 'Save As']);
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    expect(buttons()).toEqual(['Saved Scenarios (2)', 'Save']);
    openIt('B');
    click('Saved Scenarios (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Delete B' }));
    expect(buttons()).toEqual(['Saved Scenarios (1)', 'Save']); // the matchup stays on screen; no saved scenario holds it
  });
});
