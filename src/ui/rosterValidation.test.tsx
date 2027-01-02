// @vitest-environment jsdom
// Roster limits judged live against the current League Settings, for every team (owner request 2026-12-22): rosters made before the settings, settings changed in both directions, the exact warnings
// directly above the player list, and no planning or simulation with a roster that does not fit. Nothing on a roster or lineup is changed by any of it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NEW_USER_LEAGUE } from '../domain/league.ts';
import { irEligible } from '../domain/injury.ts';
import type { Player, RosterEntry } from '../domain/types.ts';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { LineupView } from './Lineup.tsx';
import { MatchupView } from './Matchup.tsx';
import { D1, Host, league as harnessLeague, type HarnessBox } from './simHarness.tsx';
import { TeamsView } from './Teams.tsx';
import { TradesView } from './Trades.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const OVER = 'Roster is over the limit. Drop or move a player to IR.';
const overBy = (n: number) => `Roster is over the limit. Drop or move ${n} players to IR.`;
const IR = 'Too many players are on IR. Activate a player from IR.';
const squad = (prefix: string, base: number): Player[] => Array.from({ length: 8 }, (_, i) => ({ id: `${prefix}${i + 1}`, name: `${prefix.toUpperCase()} Player${'ABCDEFGH'[i]}`, team: 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: base + i }));
const EXTRA = [...squad('m', 100), ...squad('o', 200), ...squad('q', 300)];
/** The IR players' designations (and one healthy, one Day-to-day player): eligibility is separate from placement. */
const STATUS: Record<string, string> = { m1: 'OUT', m2: 'INJURY_RESERVE', m3: 'SUSPENSION', o1: 'OUT', o2: 'OUT', m4: 'DAY_TO_DAY' };
const limits = (rosterSize: number, irSlots: number) => ({ ...harnessLeague, rosterSize, irSlots });
const entries = (prefix: string, active: number, ir = 0): RosterEntry[] => Array.from({ length: active + ir }, (_, i) => ({ playerId: `${prefix}${i + 1}`, onIr: i < ir }));

/** My Team m*, Opponent Teams Alpha (o*) and Beta (q*), under the given settings (blank = a new user's, not configured yet). */
const world = (league: AppState['league'], mine: RosterEntry[], alpha: RosterEntry[] = [], beta: RosterEntry[] = []): AppState => ({
  ...initialState(), league, roster: mine, opponents: [{ id: 'alpha', name: 'Alpha', roster: alpha }, { id: 'beta', name: 'Beta', roster: beta }],
});
const show = (initial: AppState, view: JSX.Element) => {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box} extra={EXTRA} espn={STATUS} current>{view}</Host>);
  return box as HarnessBox;
};
const teams = (s: AppState) => show(s, <TeamsView />);
const pick = (id: string) => fireEvent.change(screen.getByRole('combobox', { name: 'Team' }), { target: { value: id } });
const settings = (box: HarnessBox, rosterSize: number, irSlots: number) => act(() => box.dispatch({ type: 'setLeague', league: limits(rosterSize, irSlots) }));
const warnings = () => [...document.querySelectorAll('.roster-limit')].map((n) => n.textContent);
/** The warnings sit directly above the player list, with nothing in between. */
const aboveList = () => {
  const all = [...document.querySelectorAll('.roster-limit')];
  return all.length > 0 && all.at(-1)!.nextElementSibling!.classList.contains('roster-list');
};
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string | RegExp) => fireEvent.click(button(name));
const drop = (name: string) => {
  const row = [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!;
  fireEvent.click(row.querySelector<HTMLElement>('.r-act-drop')!);
  const ok = screen.queryByRole('button', { name: 'Confirm' });
  if (ok) fireEvent.click(ok);
};
const activate = (name: string) => {
  const row = [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!;
  fireEvent.click(row.querySelector<HTMLElement>('.r-act-activate')!);
  const ok = screen.queryByRole('button', { name: 'Confirm' });
  if (ok) fireEvent.click(ok);
};

beforeEach(() => {
  window.scrollTo = vi.fn() as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the warnings follow the current League Settings, the same on every team', () => {
  for (const [label, id, prefix] of [['My Team', 'me', 'm'], ['Opponent Team', 'alpha', 'o']] as const) {
    const start = (league: AppState['league'], roster: RosterEntry[]) => {
      const box = teams(id === 'me' ? world(league, roster) : world(league, entries('m', 2), roster));
      pick(id);
      return box;
    };

    it(`${label}: imported before the settings were configured, judged as soon as they are`, () => {
      const box = teams(world({ ...structuredClone(NEW_USER_LEAGUE) }, id === 'me' ? [] : entries('m', 1)));
      pick(id);
      const names = EXTRA.filter((p) => p.id.startsWith(prefix)).slice(0, 5).map((p) => p.name).join('\n');
      const more = screen.queryByRole('button', { name: 'Add Players' });
      if (more) fireEvent.click(more);
      fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
      fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: names } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
      expect(document.querySelectorAll('.rrow').length).toBeGreaterThanOrEqual(5);
      expect(warnings()).toEqual([]); // no limit configured yet
      settings(box, 4, 1);
      expect(warnings()).toEqual([OVER]);
      expect(aboveList()).toBe(true);
    });

    it(`${label}: lowering and raising the roster size; exactly at the limit is valid`, () => {
      const box = start(limits(5, 1), entries(prefix, 5));
      expect(warnings()).toEqual([]);
      settings(box, 4, 1);
      expect(warnings()).toEqual([OVER]);
      settings(box, 5, 1);
      expect(warnings()).toEqual([]);
    });

    it(`${label}: lowering and raising the IR slots; IR players are counted only there`, () => {
      const box = start(limits(3, 2), entries(prefix, 3, 2)); // 3 active + 2 IR: exactly at both limits
      expect(warnings()).toEqual([]);
      settings(box, 3, 1);
      expect(warnings()).toEqual([IR]);
      expect(aboveList()).toBe(true);
      settings(box, 3, 2);
      expect(warnings()).toEqual([]);
    });

    it(`${label}: both exceeded show both warnings; each clears when its own problem is corrected`, () => {
      start(limits(3, 1), entries(prefix, 4, 2));
      expect(warnings()).toEqual([OVER, IR]);
      expect(aboveList()).toBe(true);
      const P = prefix.toUpperCase();
      drop(`${P} PlayerC`);
      expect(warnings()).toEqual([IR]); // 3 active
      drop(`${P} PlayerD`); // room for the activation
      activate(`${P} PlayerA`);
      expect(warnings()).toEqual([]);
    });
  }

  it('several existing Opponent Teams are all judged again after one settings change', () => {
    const box = teams(world(limits(5, 1), entries('m', 3), entries('o', 5), entries('q', 4)));
    settings(box, 3, 1);
    expect(warnings()).toEqual([]);
    pick('alpha');
    expect(warnings()).toEqual([overBy(2)]);
    pick('beta'); // not locked in: every team stays reachable and editable
    expect(warnings()).toEqual([OVER]);
    settings(box, 4, 1);
    expect(warnings()).toEqual([]);
    pick('alpha');
    expect(warnings()).toEqual([OVER]);
  });

  it('a saved over-limit roster (no import flag) is judged when it is restored', () => {
    const saved = serialize(world(limits(3, 1), entries('m', 4), entries('o', 2, 2)));
    const state = deserialize(saved).state;
    expect(state.resolveImport).toBeUndefined();
    teams(state);
    expect(warnings()).toEqual([OVER]);
    pick('alpha');
    expect(warnings()).toEqual([IR]);
  });
});

describe('a roster that does not fit is not planned or simulated with', () => {
  const NOTE = 'My Team’s roster doesn’t fit your league settings. Correct it before continuing.';

  it('Games Optimizer: names the roster and shows no games or lineup; correcting the settings brings them back', () => {
    const box = show(world(limits(4, 1), entries('m', 5)), <LineupView onGoRoster={() => {}} />);
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(document.querySelector('.sg-panel, .lu-summary, .plan-views')).toBeNull();
    settings(box, 5, 1);
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(document.querySelector('.sg-panel')).toBeTruthy();
  });

  it('Trade Lab: Simulate Trade is off until My Team fits; an earlier result worked out from a roster now over the limit is not shown', () => {
    const s = { ...world(limits(5, 1), entries('m', 5)), scenario: { adds: ['o1'], drops: ['m5'] } };
    const box = show(s, <TradesView onGoRoster={() => {}} />);
    click('Simulate Trade');
    expect(document.querySelector('.tl-results')).toBeTruthy();
    settings(box, 4, 1);
    expect(document.querySelector('.tl-results')).toBeNull();
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(button('Simulate Trade').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Last Results' })).toBeNull();
    settings(box, 5, 1);
    expect(document.querySelector('.tl-results')).toBeTruthy(); // nothing was lost
  });

  const matchup = (mine: RosterEntry[], opponent: RosterEntry[], rosterSize = 4, irSlots = 1): AppState => {
    let s = world(limits(rosterSize, irSlots), mine, opponent);
    s = reducer(s, { type: 'matchupUseSavedTeam', teamId: 'alpha' });
    return reducer(s, { type: 'matchupCopyMyTeam' });
  };
  it('Matchup Planner: a saved Opponent Team over the limit is named, warned above its list, and cannot be simulated until it fits', () => {
    const box = show(matchup(entries('m', 3), entries('o', 5)), <MatchupView onGoSettings={() => {}} />);
    expect(warnings()).toEqual([OVER]);
    expect(aboveList()).toBe(true);
    const note = 'Alpha’s roster doesn’t fit your league settings. Correct it before continuing.';
    expect(screen.getByText(note)).toBeTruthy();
    click('Lineups');
    expect(document.querySelector('.lu-starters')).toBeNull();
    expect(button('Simulate Matchup').disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Rosters' })[0]!);
    drop('O PlayerE');
    expect(warnings()).toEqual([]);
    expect(screen.queryByText(note)).toBeNull();
    click('Lineups');
    expect(button('Simulate Matchup').disabled).toBe(false);
    click('Simulate Matchup');
    expect(box.state.matchup.sim).toBeTruthy();
  });

  it('Matchup Planner: both teams over are both named; the saved results say so and cannot be simulated again', () => {
    const box = show(matchup(entries('m', 4), entries('o', 4)), <MatchupView onGoSettings={() => {}} />);
    click('Lineups');
    click('Simulate Matchup');
    const sim = box.state.matchup.sim;
    settings(box, 3, 1);
    expect(screen.getByText('The rosters of My Team and Alpha don’t fit your league settings. Correct them before continuing. These are the previous results.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Simulate Again' })?.hasAttribute('disabled') ?? true).toBe(true);
    expect(box.state.matchup.sim).toBe(sim);
  });
});

describe('nothing is corrected for the user', () => {
  it('rosters, IR placements, saved lineups and results are the same objects after settings changes and visiting every page', () => {
    const manual = { [D1]: { start: [], sit: [], lineup: { 'C#0': 'm1', 'C#1': 'm2', 'G#0': null } } };
    const s = { ...world(limits(8, 3), entries('m', 5, 2), entries('o', 5, 2), entries('q', 6)), manual };
    const box = teams(s);
    const before = { roster: box.state.roster, opponents: box.state.opponents, manual: box.state.manual, events: box.state.rosterEvents };
    settings(box, 2, 0);
    for (const id of ['me', 'alpha', 'beta']) {
      pick(id);
      expect(warnings()).toEqual(id === 'beta' ? [overBy(4)] : [overBy(3), IR]);
    }
    const after = box.state;
    cleanup();
    show(after, <><LineupView onGoRoster={() => {}} /><TradesView onGoRoster={() => {}} /></>);
    expect(after.roster).toBe(before.roster);
    expect(after.opponents).toBe(before.opponents);
    expect(after.manual).toBe(before.manual);
    expect(after.rosterEvents).toBe(before.events);
  });

  it('IR placement and health status stay separate: only Out and IR players are offered Move to IR, over the limit or not', () => {
    const box = teams(world(limits(3, 1), entries('m', 5)));
    expect(warnings()).toEqual([overBy(2)]);
    const offered = [...document.querySelectorAll('.rrow')].filter((r) => r.querySelector('.r-act-ir')).map((r) => r.textContent!.match(/M Player[A-H]/)![0]);
    expect(offered.sort()).toEqual(['M PlayerA', 'M PlayerB']); // not the Day-to-day, Suspended (M PlayerC) or healthy player
    // A healthy player already on IR stays there, is counted against the slots, and keeps his status.
    act(() => box.dispatch({ type: 'load', state: world(limits(4, 0), [...entries('m', 3).slice(1), { playerId: 'm5', onIr: true }]) }));
    expect(warnings()).toEqual([IR]);
    expect(irEligible(EXTRA.find((p) => p.id === 'm5'))).toBe(false);
    expect(box.state.roster.find((e) => e.playerId === 'm5')!.onIr).toBe(true);
    expect(box.state.injuryOverrides).toEqual({});
  });
});
