// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { HISTORICAL_SEASONS } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { Host, seeded } from './simHarness.tsx';
import { EvaluatorView, type EvaluatorPage } from './Evaluator.tsx';
import { resetFilterSession } from './FiltersPanel.tsx';

const line = (nhlId: number, name: string, team: string, gp: number, goals: number, toi = 1000): SkaterStatLine => ({
  nhlId, name, teams: [team], position: 'C', gamesPlayed: gp, goals, assists: 5, points: goals + 5, plusMinus: 0, penaltyMinutes: 4, ppPoints: 2, shPoints: 0, shots: gp * 2, hits: 10, blockedShots: 5,
  faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: toi,
});
// Aaron 10 G in 20 GP (0.50/GP), Bruno 3 in 12 (0.25), Carl 8 in 8 (1.00), Dmitri 3 in 30 (0.10, 23:30 TOI).
const file: SkaterStatsFile = {
  version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), dataThrough: '2026-11-30', snapshotId: 'S1', source: 'test',
  skaters: [line(1, 'Aaron Able', 'AAA', 20, 10), line(2, 'Bruno Baker', 'BBB', 12, 3), line(3, 'Carl Cole', 'CCC', 8, 8), line(4, 'Dmitri Dale', 'AAA', 30, 3, 1410)],
};
vi.mock('../data/evaluatorData.ts', async (orig) => ({
  ...(await orig<typeof import('../data/evaluatorData.ts')>()),
  loadSkaterStats: async (_u: unknown, o?: { season?: string }) => (o?.season && o.season !== file.season ? { ...file, season: o.season } : file),
}));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));

const TEAMS = [{ id: 'AAA', name: 'Alpha Aces' }, { id: 'BBB', name: 'Bravo Bears' }, { id: 'CCC', name: 'Charlie Cats' }];

beforeEach(() => {
  resetFilterSession();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = (page: EvaluatorPage) => <Host initial={seeded()} box={{}} teams={TEAMS}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>;
const mount = (page: EvaluatorPage) => render(view(page));
const toggle = () => screen.getByRole('button', { name: /^Filters/ });
const isOpen = () => toggle().getAttribute('aria-expanded') === 'true';
const open = () => {
  if (!isOpen()) fireEvent.click(toggle());
};
const names = () => [...document.querySelectorAll<HTMLElement>('.sh-scroll table > tbody:not(.pinned-rows) tr .ev-name')].map((e) => e.textContent!).sort();
const chips = () => [...document.querySelectorAll('.filters-chips li span')].map((e) => e.textContent);
const addCondition = (metric: string, op: string, value: string) => {
  open();
  fireEvent.click(screen.getByRole('button', { name: '+ Add condition' }));
  const n = screen.getAllByLabelText(/^Condition \d+: value$/).length;
  fireEvent.change(screen.getByLabelText(`Condition ${n}: statistic`), { target: { value: metric } });
  fireEvent.change(screen.getByLabelText(`Condition ${n}: comparison`), { target: { value: op } });
  fireEvent.change(screen.getByLabelText(`Condition ${n}: value`), { target: { value } });
};
const ready = async () => waitFor(() => expect(names().length).toBeGreaterThan(0));

describe('Filters panel state (2026-12-17)', () => {
  it('starts collapsed in a fresh session; each screen remembers its own open state while the app session lasts, never in storage', async () => {
    const r = mount('rankings');
    await ready();
    expect(isOpen()).toBe(false);
    expect(document.getElementById('filters-rankings')!.hidden).toBe(true);
    const keys = Object.keys(localStorage).sort();
    open();
    expect(document.getElementById('filters-rankings')!.hidden).toBe(false);
    // My Players has its own state, collapsed.
    r.rerender(view('roster'));
    await ready();
    expect(isOpen()).toBe(false);
    // Back on Player Rankings: still open.
    r.rerender(view('rankings'));
    await ready();
    expect(isOpen()).toBe(true);
    // Leaving the Stats Normalizer and coming back in the same session keeps it.
    r.unmount();
    mount('rankings');
    await ready();
    expect(isOpen()).toBe(true);
    expect(Object.keys(localStorage).sort()).toEqual(keys);
    expect(JSON.stringify(localStorage)).not.toMatch(/filters-open|conditions/);
    // A new session (page load) starts collapsed.
    cleanup();
    resetFilterSession();
    mount('rankings');
    await ready();
    expect(isOpen()).toBe(false);
  });
  it('Benchmark, Display and Sort by stay outside the panel and visible while it is collapsed', async () => {
    mount('rankings');
    await ready();
    expect(screen.getByLabelText('Benchmark').closest('[hidden]')).toBeNull();
    expect(screen.getByRole('button', { name: /^Stat display/ }).closest('[hidden]')).toBeNull();
    expect(screen.getByRole('button', { name: /^Sort columns by/ }).closest('[hidden]')).toBeNull();
    // Season / Last X days / Custom range is a primary control beside Benchmark, never inside Filters (owner decision 2026-12-17).
    expect(screen.getByLabelText('Season').closest('#filters-rankings')).toBeNull();
    expect(screen.getByLabelText('Season').closest('[hidden]')).toBeNull();
    expect(screen.getByLabelText('Player pool').closest('#filters-rankings')).not.toBeNull();
  });
});

describe.each<EvaluatorPage>(['rankings', 'roster'])('statistical conditions and team on %s', (page) => {
  it('GP minimum and maximum, several conditions at once (AND), adding and removing conditions', async () => {
    mount(page);
    await ready();
    const all = page === 'rankings' ? ['Aaron Able', 'Bruno Baker', 'Carl Cole', 'Dmitri Dale'] : ['Aaron Able', 'Bruno Baker', 'Carl Cole'];
    expect(names()).toEqual(all);
    addCondition('gp', 'gt', '10');
    expect(names()).toEqual(all.filter((n) => n !== 'Carl Cole'));
    addCondition('gp', 'lt', '25');
    expect(names()).toEqual(['Aaron Able', 'Bruno Baker']);
    expect(chips()).toEqual(['GP > 10', 'GP < 25']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove condition 1' }));
    expect(names()).toEqual(['Aaron Able', 'Bruno Baker', 'Carl Cole']);
    // A chip removes its own filter.
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: GP < 25' }));
    expect(names()).toEqual(all);
    expect(chips()).toEqual([]);
  });
  it('per-game rates and season totals are different statistics', async () => {
    mount(page);
    await ready();
    addCondition('goals', 'gte', '8');
    expect(names()).toEqual(['Aaron Able', 'Carl Cole']);
    addCondition('goals/gp', 'gt', '0.6');
    expect(names()).toEqual(['Carl Cole']);
    expect(chips()).toEqual(['G ≥ 8', 'G/GP > 0.6']);
    // A typed value that is not a number is shown but not applied.
    fireEvent.change(screen.getByLabelText('Condition 2: value'), { target: { value: '0.6.' } });
    expect(names()).toEqual(['Aaron Able', 'Carl Cole']);
    expect(screen.getByLabelText('Condition 2: value').getAttribute('aria-invalid')).toBe('true');
  });
  it('team filter from the app’s team list, combined with a condition; Reset clears everything in the panel', async () => {
    mount(page);
    await ready();
    open();
    fireEvent.change(screen.getByLabelText('NHL team'), { target: { value: 'AAA' } });
    expect(names()).toEqual(page === 'rankings' ? ['Aaron Able', 'Dmitri Dale'] : ['Aaron Able']);
    expect(Array.from((screen.getByLabelText('NHL team') as HTMLSelectElement).options).map((o) => o.text)).toEqual(['All teams', 'Alpha Aces', 'Bravo Bears', 'Charlie Cats']);
    addCondition('toiPerGame', 'gt', '23');
    expect(names()).toEqual(page === 'rankings' ? ['Dmitri Dale'] : []);
    fireEvent.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }));
    expect(chips()).toEqual(['C', 'Alpha Aces', 'TOI > 23 min']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(chips()).toEqual([]);
    expect((screen.getByLabelText('NHL team') as HTMLSelectElement).value).toBe('');
    expect(screen.queryAllByLabelText(/^Condition \d+: value$/)).toHaveLength(0);
    expect(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(names().length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: 'Reset filters' }).hasAttribute('disabled')).toBe(true);
  });
  it('conditions, team, position and stat group are kept when the season changes; Reset leaves the season alone', async () => {
    mount(page);
    await ready();
    addCondition('gp', 'gte', '10');
    fireEvent.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }));
    const past = HISTORICAL_SEASONS[0]!.season;
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: past } });
    await waitFor(() => expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(past));
    await ready();
    expect(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }).getAttribute('aria-pressed')).toBe('true');
    expect(chips()).toContain('GP ≥ 10');
    expect(names()).not.toContain('Carl Cole');
    expect(chips()).not.toContain(past.slice(0, 4));
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    expect(chips()).toEqual([]);
    expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(past);
    expect(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }).getAttribute('aria-pressed')).toBe('true'); // not a filter: Reset leaves it
  });
});
