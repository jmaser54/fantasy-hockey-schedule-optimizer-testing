// @vitest-environment jsdom
/**
 * Games Optimizer's warning for a saved lineup choice that can't be used (2027-01-02 wording): the count is of days, the saved lineup is kept, and the message says what to do.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEY, deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { App } from './App.tsx';
import { D1, D2, players, schedule, seeded } from './simHarness.tsx';

vi.mock('../data/load.ts', async (orig) => ({
  ...(await orig<typeof import('../data/load.ts')>()),
  loadDataset: async () => ({ schedule, players, teams: [], season: '20262027', scheduleFetchedAt: '2027-02-28T12:00:00Z', playersFetchedAt: '2027-02-28T12:00:00Z', eligibilityDetail: '', warnings: [] }),
}));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const CUSTOM = { 'C#0': 'c', 'C#1': 'b', 'G#0': 'gk' };
const saved = () => deserialize(localStorage.getItem(STORAGE_KEY)).state;
const world = (...changes: ((s: AppState) => AppState)[]) =>
  seeded((s0) => changes.reduce((s, f) => f(s), [D1, D2].reduce((s, date) => reducer(s, { type: 'setManual', date, override: { start: Object.values(CUSTOM), sit: [], lineup: { ...CUSTOM } } }), s0)));
const onIr = (id: string) => (s: AppState) => reducer(s, { type: 'updateEntry', id, patch: { onIr: true } });

async function open(state: AppState) {
  localStorage.setItem(STORAGE_KEY, serialize(state));
  history.replaceState(null, '', '#lineup');
  render(<App />);
  await waitFor(() => expect(screen.getByRole('button', { name: /^This Week/ })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: /^This Week/ }));
  fireEvent.click(screen.getByText('Set Lineup'));
  expect(document.querySelector('.lu')).toBeTruthy();
}
const badge = () => document.querySelector<HTMLButtonElement>('.lu-manual-bar .badge.warn');
const notice = () => [...document.querySelectorAll('.notice')].map((n) => n.textContent!.trim()).find((t) => t.includes('saved'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${D1}T17:00:00Z`) });
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the saved-lineup warning', () => {
  it('is not shown while every saved choice can be used', async () => {
    await open(world());
    expect(badge()).toBeNull();
    expect(notice()).toBeUndefined();
  });

  it('counts days, not choices, names them, and keeps the saved lineup', async () => {
    const state = world(onIr('b'), onIr('c'));
    await open(state);
    expect(badge()!.textContent).toBe('Part of your saved lineup can’t be used on 2 days: Mar 1, Mar 2');
    fireEvent.click(badge()!);
    expect(notice()).toBe(
      'Some of your saved choices for this day can’t be used: Carl Cole is on IR, so they can’t be in the lineup. Bruno Baker is on IR, so they can’t be in the lineup. The app is ignoring them and has not deleted your saved lineup. To clear this message, choose Reset Day to Optimal.',
    );
    expect(saved().manual).toEqual(state.manual);
  });

  it('goes away when the player can be used again, with the saved lineup honored', async () => {
    await open(world(onIr('b'), (s) => reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: false } })));
    expect(badge()).toBeNull();
  });

  it('Reset Day to Optimal replaces that day’s saved lineup only', async () => {
    await open(world(onIr('b')));
    fireEvent.click(badge()!);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Day to Optimal' }));
    await waitFor(() => expect(badge()!.textContent).toBe('Part of your saved lineup can’t be used on 1 day: Mar 2'));
    expect(Object.keys(saved().manual)).toEqual([D2]);
  });

  it('a changed league slot list: the automatic lineup is shown, and the saved one is kept', async () => {
    const state = world((s) => ({ ...s, league: { ...s.league, slots: s.league.slots.map((x) => (x.count === 2 ? { ...x, count: 3 } : x)) } }));
    await open(state);
    expect(notice()).toContain('Your league’s lineup slots changed since this day was saved, so the automatic lineup is shown.');
    expect(saved().manual).toEqual(state.manual);
  });
});
