// @vitest-environment jsdom
// The actions that ask first, with the browser's own pop-ups blocked (confirm() answers "no" without showing anything; docs/PROJECT_SOURCE_OF_TRUTH.md §G 37). Each asks in the page: Cancel, Escape
// and the backdrop change nothing; the action runs once, however often it is clicked. Saved-data recovery is in saveProtection.test.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { reducer, type Action, type AppState } from '../state/appState.ts';
import { PeriodOverview } from './Lineup.tsx';
import { MatchupView } from './Matchup.tsx';
import { LeagueSettingsPage } from './Settings.tsx';
import { TradesView } from './Trades.tsx';
import { answer, D1, D2, Host, seeded, window2, type HarnessBox } from './simHarness.tsx';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-28T15:00:00Z') });
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(window, 'confirm').mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const start = (...actions: Action[]) => seeded((s) => actions.reduce(reducer, s));
const ids = (r: { playerId: string }[] | undefined) => (r ?? []).map((e) => e.playerId).sort();
const addTo = (team: 'me' | 'opponent', ...pids: string[]): Action => ({ type: 'matchupOpponentRoster', ...(team === 'me' ? { team } : {}), action: { type: 'addPlayers', source: 'import', ids: pids } });
const planner = <MatchupView onGoSettings={vi.fn()} />;
const settings = <LeagueSettingsPage leaveGuard={{ current: null }} />;
const rivals: Action[] = [{ type: 'opponentCreate', id: 'r', name: 'Rivals' }, { type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } }];

interface Case {
  name: string;
  view: JSX.Element;
  initial: () => AppState;
  before?: (box: HarnessBox) => void;
  press: () => void;
  title: string;
  message: string | null;
  go: string;
  /** The parts of the state the action is meant to change, and what they become. Everything else must stay the same objects. */
  changes: (keyof AppState)[];
  done: (s: AppState) => void;
}
const CASES: Case[] = [
  {
    name: 'Trade Lab: Update Roster', view: <TradesView onGoRoster={() => {}} />, initial: () => ({ ...start(), scenario: { adds: ['x'], drops: ['a'] } }), press: () => fireEvent.click(screen.getAllByRole('button', { name: 'Update Roster' })[0]!),
    title: 'Update your saved roster?', message: 'Add: Xavier Xu\n\nDrop: Aaron Able', go: 'Update Roster', changes: ['roster', 'rosterEvents', 'txLog', 'scenario', 'tradeSim', 'manual'],
    done: (s) => expect([ids(s.roster.filter((e) => e.playerId !== 'a')), s.scenario]).toEqual([['b', 'c', 'gk', 'x'], { adds: [], drops: [] }]),
  },
  {
    name: 'Delete a saved scenario', view: planner, initial: () => start({ type: 'matchupCopyMyTeam' }, addTo('opponent', 'x'), { type: 'matchupScenarioSaveNew', id: 'a', name: 'One', savedAt: '2027-02-01T00:00:00Z' }, { type: 'matchupScenarioSaveNew', id: 'b', name: 'Two', savedAt: '2027-02-02T00:00:00Z' }),
    before: () => fireEvent.click(button('Saved Scenarios (2)')), press: () => fireEvent.click(button('Delete One')),
    title: 'Delete the saved scenario “One”?', message: 'This cannot be undone.', go: 'Delete', changes: ['matchupScenarios'], done: (s) => expect(s.matchupScenarios.map((x) => x.name)).toEqual(['Two']),
  },
  {
    name: 'Matchup Planner: Sync from My Team', view: planner, initial: () => start({ type: 'matchupCopyMyTeam' }, addTo('me', 'y'), addTo('opponent', 'x')),
    before: (box) => { fireEvent.click(button('My Team')); act(() => box.dispatch({ type: 'addPlayers', source: 'import', ids: ['z'] })); }, press: () => fireEvent.click(button('Sync from My Team')),
    title: 'Sync from My Team?', message: 'This replaces this matchup’s roster, edits and lineups with your current saved My Team. Your saved My Team is not changed.', go: 'Sync', changes: ['matchup'],
    done: (s) => expect([ids(s.matchup.me.roster), ids(s.matchup.opponent.roster)]).toEqual([['a', 'b', 'c', 'gk', 'z'], ['x']]),
  },
  {
    name: 'Matchup Planner: Start from a saved team', view: planner, initial: () => start({ type: 'matchupCopyMyTeam' }, ...rivals, addTo('opponent', 'z')),
    before: () => fireEvent.click(button('Select Existing Opponent')), press: () => fireEvent.change(screen.getByLabelText('Saved Opponent Team'), { target: { value: 'r' } }),
    title: 'Start from Rivals?', message: 'This replaces the opponent’s players and lineups in this matchup. Rivals itself is not changed.', go: 'Start', changes: ['matchup'],
    done: (s) => expect([ids(s.matchup.opponent.roster), ids(s.matchup.me.roster)]).toEqual([['x', 'y'], ['a', 'b', 'c', 'gk']]),
  },
  {
    name: 'Games Optimizer: Revert lineup changes', view: <PeriodOverview window={window2} date={D1} onDate={() => {}} part="summary" />,
    initial: () => start({ type: 'setManual', date: D1, override: { start: [], sit: ['a'] } } as Action, { type: 'setManual', date: '2027-03-09', override: { start: [], sit: ['b'] } } as Action), press: () => fireEvent.click(button('Reset This Week to Optimal')),
    title: 'Revert lineup changes?', message: null, go: 'Revert', changes: ['manual', 'txLog'], done: (s) => expect([s.manual[D1], s.manual[D2], Object.keys(s.manual)]).toEqual([undefined, undefined, ['2027-03-09']]),
  },
  {
    name: 'Reset custom health statuses', view: settings, initial: () => start({ type: 'setInjuryOverrides', overrides: { a: 'OUT', b: 'DAY_TO_DAY' } }),
    before: () => fireEvent.click(button(/Reset Custom Player Health Statuses/)), press: () => fireEvent.click(button('Reset All Custom Health Statuses')),
    title: 'Reset all 2 custom statuses?', message: 'Players return to their NHL/ESPN-reported status. Rosters, IR assignments, lineups, and league settings stay unchanged.', go: 'Reset', changes: ['injuryOverrides'], done: (s) => expect(s.injuryOverrides).toEqual({}),
  },
];

describe.each(CASES)('$name, with browser pop-ups blocked', ({ view, initial, before, press, title, message, go, changes, done }) => {
  const mount = () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={initial()} box={box}>{view}</Host>);
    before?.(box as HarnessBox);
    return box as HarnessBox;
  };
  const dialog = () => screen.queryByRole('alertdialog');

  it('asks in the page; Cancel, Escape and the backdrop leave everything as it was', () => {
    const box = mount();
    const was = box.state;
    for (const no of [() => answer('Cancel'), () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }), () => fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!)]) {
      press();
      expect([dialog()!.querySelector('h2')!.textContent, dialog()!.querySelector('p')?.textContent ?? null]).toEqual([title, message]);
      expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', go]);
      expect(document.activeElement!.textContent).toBe('Cancel');
      no();
      expect(dialog()).toBeNull();
      expect(box.state).toBe(was);
    }
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('the action runs exactly once, changes only what it should, and repeated clicks do nothing more', () => {
    const box = mount();
    const was = box.state;
    press();
    press(); // a double click opens one question
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
    const yes = [...dialog()!.querySelectorAll('button')].at(-1)!;
    fireEvent.click(yes);
    const after = box.state;
    expect(dialog()).toBeNull();
    done(after);
    for (const k of Object.keys(was) as (keyof AppState)[]) if (!changes.includes(k)) expect(after[k], k).toBe(was[k]);
    fireEvent.click(yes);
    expect(box.state).toBe(after);
    expect(window.confirm).not.toHaveBeenCalled();
  });
});

it('nothing in the app calls the browser’s confirm(), alert() or prompt()', () => {
  const files = ['src/ui', 'src/state', 'src/domain'].flatMap((d) => readdirSync(d).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => `${d}/${f}`));
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  expect(files.filter((f) => /(?<![\w.])(?:(?:window|globalThis)\.)?(?:confirm|alert|prompt)\(/.test(code(f)))).toEqual([]);
});
