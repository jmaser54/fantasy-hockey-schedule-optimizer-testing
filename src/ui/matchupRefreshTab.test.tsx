// @vitest-environment jsdom
/**
 * A browser refresh keeps the Matchup Planner tab the user was on (owner request 2026-12-23): it used to open Matchup Projections whenever a simulation was saved, else Rosters. The tab is remembered for
 * this browser tab only (sessionStorage) and forgotten when the user leaves the planner inside the app, so every other way of opening the planner keeps its default.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { MatchupView } from './Matchup.tsx';
import { D1, Host, seeded, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const view = <MatchupView onGoSettings={() => {}} />;
/** Both working rosters filled, a lineup set by hand on each side. */
function world(): AppState {
  let s = reducer(seeded(), { type: 'matchupCopyMyTeam' });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
  s = reducer(s, { type: 'matchupOpponentName', name: 'Rivals FC' });
  s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: D1, override: { start: [], sit: [], lineup: { 'C#0': 'y' } } });
  return reducer(s, { type: 'matchupSetOverride', team: 'me', date: D1, override: { start: [], sit: [], lineup: { 'C#0': 'b' } } });
}
function open(initial: AppState): HarnessBox {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box}>{view}</Host>);
  return box as HarnessBox;
}
/** A real refresh: the page is discarded without React unmounting anything, then the app starts again from what was stored. */
function refresh(box: HarnessBox): HarnessBox {
  const stored = serialize(box.state);
  document.body.innerHTML = '';
  return open(deserialize(stored).state);
}
const tab = () => [...document.querySelectorAll('.mp-stages button[aria-pressed="true"]')].map((b) => b.textContent).join('|');
const go = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Matchup stage' })).getByRole('button', { name }));
const [ROSTERS, LINEUPS, RESULTS] = ['Rosters', 'Lineups', 'Matchup Projections'] as const;
/** A matchup with a saved simulation (the case that used to pull every refresh to Matchup Projections). */
function simulated(): HarnessBox {
  const box = open(world());
  go(LINEUPS);
  fireEvent.click(screen.getByRole('button', { name: 'Simulate Matchup' }));
  expect(tab()).toBe(RESULTS);
  return box;
}

describe('Matchup Planner tab after a browser refresh', () => {
  it.each([ROSTERS, LINEUPS, RESULTS])('a refresh on %s returns to it, also a second time', (name) => {
    let box = simulated();
    go(name);
    box = refresh(box);
    expect(tab()).toBe(name);
    refresh(box);
    expect(tab()).toBe(name);
  });

  it('the last tab chosen is the one restored, and switching keeps working after a refresh', () => {
    let box = simulated();
    go(ROSTERS);
    go(LINEUPS);
    box = refresh(box);
    expect(tab()).toBe(LINEUPS);
    expect(screen.getByLabelText(/^Lineup for/)).toBeTruthy(); // the page itself, not only the pressed button
    go(RESULTS);
    expect(tab()).toBe(RESULTS);
    box = refresh(box);
    expect(tab()).toBe(RESULTS);
    for (const name of [ROSTERS, LINEUPS, RESULTS]) {
      go(name);
      expect(tab()).toBe(name);
    }
  });

  it('without a simulation Lineups is restored too', () => {
    const box = open(world());
    go(LINEUPS);
    refresh(box);
    expect(tab()).toBe(LINEUPS);
  });

  it('with nothing remembered the default is unchanged: Matchup Projections with a simulation, else Rosters', () => {
    const box = open(world());
    expect(tab()).toBe(ROSTERS);
    cleanup();
    const withSim = simulated();
    expect(box.state.matchup.sim).toBeUndefined();
    const stored = serialize(withSim.state);
    cleanup();
    sessionStorage.clear();
    open(deserialize(stored).state);
    expect(tab()).toBe(RESULTS);
  });

  it('leaving the planner inside the app forgets the tab: coming back opens the default, as before', () => {
    const initial = simulated().state;
    cleanup();
    const box: Partial<HarnessBox> = {};
    const page = (show: boolean) => <Host initial={initial} box={box} show={show}>{view}</Host>;
    const r = render(page(true));
    go(ROSTERS);
    r.rerender(page(false));
    r.rerender(page(true));
    expect(tab()).toBe(RESULTS);
  });

  it('a remembered value that cannot be shown falls back: unknown text, and Matchup Projections without a simulation', () => {
    const box = simulated();
    const key = Object.keys(sessionStorage)[0]!;
    const { sim: _sim, ...matchup } = box.state.matchup;
    refresh({ ...box, state: { ...box.state, matchup } });
    expect(tab()).toBe(ROSTERS);
    cleanup();
    sessionStorage.setItem(key, 'nonsense');
    open(world());
    expect(tab()).toBe(ROSTERS);
  });

  it('works when the browser refuses session storage (the default tab opens)', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('denied'); });
    open(world());
    go(LINEUPS);
    expect(tab()).toBe(LINEUPS);
    cleanup();
  });

  it.each([ROSTERS, LINEUPS])('an open saved scenario: a refresh on %s keeps the tab, the scenario, both rosters, the opponent and the lineups', (name) => {
    let box = simulated();
    const bar = () => within(screen.getByRole('region', { name: 'Saved scenarios' }));
    fireEvent.click(bar().getByRole('button', { name: 'Save' }));
    fireEvent.change(bar().getByLabelText('Scenario name'), { target: { value: 'Plan A' } });
    fireEvent.click(within(bar().getByLabelText('Scenario name').closest('form') as HTMLElement).getByRole('button', { name: 'Save' }));
    fireEvent.click(bar().getByRole('button', { name: /^Saved Scenarios \(/ }));
    fireEvent.click(bar().getByRole('button', { name: 'Open Plan A' }));
    expect(tab()).toBe(RESULTS); // opening a simulated scenario still shows its projections
    go(name);
    const before = serialize(box.state);
    expect(JSON.parse(before).matchupScenarios.items).toHaveLength(1);
    box = refresh(box);
    expect(tab()).toBe(name);
    expect(JSON.parse(serialize(box.state))).toEqual(JSON.parse(before)); // the whole save: scenarios, rosters, copies, opponent, lineups
    expect(box.state.matchup.scenarioId).toBe(box.state.matchupScenarios![0]!.id);
    expect(bar().getByText('Plan A')).toBeTruthy();
    expect(box.state.matchup.opponent.overrides[D1]!.lineup).toEqual({ 'C#0': 'y' });
    expect(box.state.matchup.me.overrides[D1]!.lineup).toEqual({ 'C#0': 'b' });
  });
});

/** The team shown (owner request 2026-12-23): remembered with the tab. Matchup Projections shows both teams and has no switch, so there it is the team Rosters and Lineups open on afterwards. */
describe('Matchup Planner team after a browser refresh', () => {
  const [MINE, OPP] = ['My Team', 'Rivals FC'] as const;
  const teamGroup = () => within(screen.getByRole('group', { name: 'Team' }));
  const pickTeam = (name: string) => fireEvent.click(teamGroup().getByRole('button', { name }));
  const team = () => [...document.querySelectorAll('.mp-side button[aria-pressed="true"]')].map((b) => b.textContent).join('|');
  const combos = [MINE, OPP].flatMap((t) => [ROSTERS, LINEUPS].map((p) => [t, p] as const));
  /** The page itself shows that team's players, not only the pressed button. */
  const expectShown = (t: string, page: string) => {
    expect([team(), tab()]).toEqual([t, page]);
    const text = document.querySelector(page === LINEUPS ? '.lu-starters' : '.mp')!.textContent!;
    expect(text).toContain(t === MINE ? 'Bruno Baker' : 'Yuri Young');
    expect(text).not.toContain(t === MINE ? 'Yuri Young' : 'Bruno Baker');
  };

  it.each(combos)('%s on %s returns to the same team and tab, also a second time', (t, page) => {
    let box = simulated();
    go(page);
    pickTeam(t);
    box = refresh(box);
    expectShown(t, page);
    refresh(box);
    expectShown(t, page);
  });

  it.each([MINE, OPP])('%s, then Matchup Projections: a refresh returns to the projections, and Rosters and Lineups open on that team', (t) => {
    let box = simulated();
    go(LINEUPS);
    pickTeam(t);
    go(RESULTS);
    box = refresh(box);
    expect(tab()).toBe(RESULTS);
    go(LINEUPS);
    expectShown(t, LINEUPS);
    go(ROSTERS);
    expectShown(t, ROSTERS);
  });

  it('switching teams and tabs keeps working after a refresh, and the last choice is the one restored', () => {
    let box = simulated();
    go(LINEUPS);
    pickTeam(MINE);
    box = refresh(box);
    pickTeam(OPP);
    expectShown(OPP, LINEUPS);
    go(ROSTERS);
    pickTeam(MINE);
    expectShown(MINE, ROSTERS);
    go(LINEUPS);
    expectShown(MINE, LINEUPS);
    pickTeam(OPP);
    refresh(box);
    expectShown(OPP, LINEUPS);
  });

  it('with nothing remembered, after leaving the planner inside the app, and after New Matchup, the default team is the opponent', () => {
    const box: Partial<HarnessBox> = {};
    const initial = world();
    const page = (show: boolean) => <Host initial={initial} box={box} show={show}>{view}</Host>;
    const r = render(page(true));
    expect(team()).toBe(OPP);
    pickTeam(MINE);
    r.rerender(page(false));
    r.rerender(page(true));
    expect(team()).toBe(OPP);
    pickTeam(MINE);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    refresh(box as HarnessBox);
    expect(team()).not.toBe(MINE);
    expect(tab()).toBe(ROSTERS);
  });

  it('an unknown remembered team opens the default', () => {
    open(world());
    pickTeam(MINE);
    const key = Object.keys(sessionStorage).find((k) => sessionStorage.getItem(k) === 'me')!;
    cleanup();
    sessionStorage.setItem(key, 'nonsense');
    open(world());
    expect(team()).toBe(OPP);
  });

  it.each(combos)('an open saved scenario: %s on %s comes back with the whole save unchanged', (t, page) => {
    let box = simulated();
    const bar = () => within(screen.getByRole('region', { name: 'Saved scenarios' }));
    fireEvent.click(bar().getByRole('button', { name: 'Save' }));
    fireEvent.change(bar().getByLabelText('Scenario name'), { target: { value: 'Plan A' } });
    fireEvent.click(within(bar().getByLabelText('Scenario name').closest('form') as HTMLElement).getByRole('button', { name: 'Save' }));
    const saved = serialize(box.state);
    go(page);
    pickTeam(t);
    expect(serialize(box.state)).toBe(saved); // choosing a team or tab writes nothing to the save
    box = refresh(box);
    expectShown(t, page);
    expect(JSON.parse(serialize(box.state))).toEqual(JSON.parse(saved)); // scenarios, saved teams, working copies, opponent and lineups
    expect(bar().queryByText('Unsaved changes')).toBeNull();
  });
});
