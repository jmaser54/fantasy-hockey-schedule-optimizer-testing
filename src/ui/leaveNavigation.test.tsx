// @vitest-environment jsdom
// Leaving a page with unsaved changes, through the real app shell and its real tabs (2026-12-29; docs/PROJECT_SOURCE_OF_TRUTH.md §G 37): a click on a tab either goes there or asks, and the answer finishes the
// navigation that was asked for. The browser's own confirm() answers "no" without showing anything here, as a browser that suppresses a page's pop-ups does.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { STORAGE_KEY, deserialize, reducer, serialize, type Action } from '../state/appState.ts';
import { App } from './App.tsx';
import { answer, D1, D2, players, schedule, seeded } from './simHarness.tsx';

const row = (g: number): [number, ...number[]] => [10, g, 5, g + 5, 0, 0, 30, 0, 0, 0, 0, 0, 12000, 0, 0, 0, 0, 0];
const FILE = { gamesThrough: '2027-02-28', skaters: { 'nhl-1': { pos: 'F', s: row(10) }, 'nhl-11': { pos: 'F', s: row(20) } }, goalies: {} } as unknown as PlayerRaterFile;
vi.mock('../data/load.ts', async (orig) => ({
  ...(await orig<typeof import('../data/load.ts')>()),
  loadDataset: async () => ({ schedule, players, teams: [], season: '20262027', scheduleFetchedAt: '2027-02-28T12:00:00Z', playersFetchedAt: '2027-02-28T12:00:00Z', eligibilityDetail: '', warnings: [] }),
}));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: FILE }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => '20252026', useRateSources: () => ({ ready: true, lastSeason: '20252026', sources: { current: FILE, last: FILE } }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const period = { mode: 'custom' as const, name: 'Custom', start: D1, end: D2 };
const world = () =>
  seeded((s0) => {
    const s = { ...s0, scoring: { ...s0.scoring, skater: ['g', 'a'] as typeof s0.scoring.skater, confirmed: true }, scenario: { adds: ['x'], drops: ['a'] } };
    const lineup = (id: string) => ({ entries: [{ playerId: id }], days: { [D1]: { 'C-0': id }, [D2]: { 'C-0': id } } });
    return ([
      { type: 'tradeSimulate', sim: { roster: s.roster, adds: ['x'], drops: ['a'], period: null } },
      { type: 'matchupCopyMyTeam' },
      { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } },
      { type: 'matchupSimulate', sim: { period, me: lineup('a'), opponent: lineup('x') } },
    ] as Action[]).reduce(reducer, s);
  });

const saved = () => deserialize(localStorage.getItem(STORAGE_KEY)).state;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const area = (name: string) => fireEvent.click([...document.querySelectorAll<HTMLElement>('.areas .area')].find((b) => b.textContent!.startsWith(name))!);
const at = () => [location.hash, document.querySelector('.areas [aria-current]')!.textContent!.replace(/!$/, '')];
const question = () => screen.queryByRole('alertdialog');
const rate = () => screen.getByLabelText<HTMLSelectElement>('Production Timeframe for Aaron Able');
const goals = () => document.querySelector<HTMLInputElement>('.mpj-tile.editing input')!;

const open = async (hash: string) => {
  history.replaceState(null, '', hash);
  const r = render(<App />);
  await waitFor(() => expect(document.querySelector('.tl-top, .settings-page, #tabpanel')).toBeTruthy());
  return r;
};
const openRates = () => click('Set Player Production Rates');
const openPencil = () => {
  click('Edit Projections for Aaron Able');
  fireEvent.click(document.querySelector('.mpj-game.open .mpj-open')!);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-28T15:00:00Z') });
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(STORAGE_KEY, serialize(world()));
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.spyOn(window, 'confirm').mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Each page that holds unsaved changes: how to get there, change something, see the change, and read what was saved. */
const PAGES = [
  { name: 'Trade Lab production rates', hash: '#trades', home: 'Trade Lab', enter: openRates, change: () => fireEvent.change(rate(), { target: { value: 'last-season' } }), kept: () => rate().value === 'last-season', stored: () => saved().tradeSim!.playerRates?.a?.basis, want: 'last-season', text: 'Your player production rate adjustments have not been saved.' },
  { name: 'Trade Lab stat corrections', hash: '#trades', home: 'Trade Lab', enter: openPencil, change: () => fireEvent.change(goals(), { target: { value: '4' } }), kept: () => !!document.querySelector('.mpj') && !button('Save').hasAttribute('disabled'), stored: () => Object.values(Object.values(saved().tradeSim!.projections?.a ?? {})[0] ?? {})[0], want: 4, text: 'Your manual stat adjustments have not been saved.' },
  { name: 'Matchup Planner production rates', hash: '#matchup', home: 'Matchup Planner', enter: openRates, change: () => fireEvent.change(rate(), { target: { value: 'last-season' } }), kept: () => rate().value === 'last-season', stored: () => saved().matchup.playerRates?.me?.a?.basis, want: 'last-season', text: 'Your player production rate adjustments have not been saved.' },
  { name: 'Matchup Planner stat corrections', hash: '#matchup', home: 'Matchup Planner', enter: openPencil, change: () => fireEvent.change(goals(), { target: { value: '4' } }), kept: () => !!document.querySelector('.mpj') && !button('Save').hasAttribute('disabled'), stored: () => Object.values(Object.values(saved().matchup.projections?.a ?? {})[0] ?? {})[0], want: 4, text: 'Your manual stat adjustments have not been saved.' },
  { name: 'League Settings', hash: '#league-settings', home: 'Settings', enter: () => {}, change: () => fireEvent.change(screen.getByLabelText(/Roster Size/), { target: { value: '19' } }), kept: () => screen.getByLabelText<HTMLInputElement>(/Roster Size/).value === '19', stored: () => (saved().league.rosterSize === 19 ? 19 : undefined), want: 19, text: 'Your league settings changes have not been saved.' },
];

describe.each(PAGES)('leaving $name', ({ hash, home, enter, change, kept, stored, want, text }) => {
  const dirty = async () => {
    await open(hash);
    enter();
    change();
  };

  it('goes at once while nothing is unsaved', async () => {
    await open(hash);
    enter();
    area('Teams');
    expect([question(), ...at()]).toEqual([null, '#roster', 'Teams']);
  });

  it('with unsaved changes every attempt asks; Cancel, Escape and the backdrop stay, with the changes', async () => {
    await dirty();
    for (const stay of [() => answer('Cancel'), () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }), () => fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!)]) {
      area('Teams');
      expect([...question()!.querySelectorAll('h2, p')].map((e) => e.textContent)).toEqual(['Save Changes?', text]);
      expect(at()).toEqual([hash, home]);
      stay();
      expect([question(), kept(), ...at()]).toEqual([null, true, hash, home]);
    }
    expect(stored()).toBeUndefined();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('Save saves and goes to the tab that was clicked; the change is there on returning, and nothing asks again', async () => {
    await dirty();
    area('Teams');
    answer('Save');
    expect([question(), ...at()]).toEqual([null, '#roster', 'Teams']);
    expect(stored()).toBe(want);
    area(home);
    area('Teams');
    expect([question(), ...at()]).toEqual([null, '#roster', 'Teams']);
  });

  it('Discard goes there without the changes and leaves everything saved as it was', async () => {
    await dirty();
    const before = localStorage.getItem(STORAGE_KEY);
    area('Teams');
    answer('Discard');
    expect([question(), ...at(), localStorage.getItem(STORAGE_KEY)]).toEqual([null, '#roster', 'Teams', before]);
  });

  it('a link or the browser’s Back asks too, keeps this page’s address meanwhile, and then goes where it was going', async () => {
    await dirty();
    const go = (to: string) => act(() => {
      history.replaceState(null, '', to);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    go('#about');
    expect([!!question(), ...at()]).toEqual([true, hash, home]);
    answer('Cancel');
    expect([kept(), location.hash]).toEqual([true, hash]);
    go('#about');
    answer('Discard');
    expect([location.hash, !!screen.queryByText(/How Our Data Is Updated/)]).toEqual(['#about', true]);
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(true); // nothing is unsaved any more
  });
});

it('one kind of adjustment is saved or discarded without touching the other', async () => {
  await open('#trades');
  openPencil();
  fireEvent.change(goals(), { target: { value: '4' } });
  area('Teams');
  answer('Save');
  const corrections = JSON.stringify(saved().tradeSim!.projections);
  area('Trade Lab');
  openRates();
  fireEvent.change(rate(), { target: { value: 'last-season' } });
  area('Matchup Planner');
  answer('Discard');
  expect([JSON.stringify(saved().tradeSim!.projections), saved().tradeSim!.playerRates, saved().matchup.projections]).toEqual([corrections, undefined, undefined]);
});

it('a correction that cannot be saved keeps the user on it, marked, instead of leaving', async () => {
  await open('#trades');
  openPencil();
  fireEvent.change(goals(), { target: { value: 'abc' } });
  area('Teams');
  answer('Save');
  expect([question(), location.hash, document.querySelectorAll('.mpj-errors li').length]).toEqual([null, '#trades', 1]);
});

it('League Settings with an error offers no Save, and says why', async () => {
  await open('#league-settings');
  fireEvent.change(screen.getByLabelText(/Roster Size/), { target: { value: '0' } });
  area('Teams');
  expect([...question()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Discard']);
  expect(question()!.textContent).toContain('They can’t be saved until the errors on this page are fixed.');
  answer('Discard');
  expect(location.hash).toBe('#roster');
});

it('from About, the tab the user came from opens again', async () => {
  await open('#trades');
  act(() => {
    history.replaceState(null, '', '#about');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(document.querySelector('.tl-top')).toBeNull();
  area('Trade Lab');
  expect([location.hash, !!document.querySelector('.tl-top')]).toEqual(['#trades', true]);
});

it('no unsaved-changes question uses the browser’s confirm()', () => {
  const { readFileSync } = require('node:fs') as typeof import('node:fs');
  for (const f of ['App', 'PlayerAdjustments', 'MatchupProjections']) expect(readFileSync(`src/ui/${f}.tsx`, 'utf8')).not.toMatch(/\bconfirm\(/);
  expect(readFileSync('src/ui/useLeaveGuard.ts', 'utf8')).not.toMatch(/(globalThis|window)\.confirm\(/);
});
