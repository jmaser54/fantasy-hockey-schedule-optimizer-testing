// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { Host, league, seeded } from './simHarness.tsx';
import { EvaluatorView, type EvaluatorPage } from './Evaluator.tsx';

const line = (nhlId: number, name: string, gp: number): SkaterStatLine => ({
  nhlId, name, teams: ['AAA'], position: 'C', gamesPlayed: gp, goals: 5, assists: 5, points: 10, plusMinus: 0, penaltyMinutes: 2, ppPoints: 2, shPoints: 0, shots: 30, hits: 10, blockedShots: 5,
  faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000,
});
const file: SkaterStatsFile = { version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), source: 'test', skaters: [line(1, 'Aaron Able', 20), line(2, 'Bruno Baker', 12), line(3, 'Carl Cole', 8)] };
vi.mock('../data/evaluatorData.ts', async (orig) => ({ ...(await orig<typeof import('../data/evaluatorData.ts')>()), loadSkaterStats: async () => file }));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'roster-max' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = (page: EvaluatorPage, state: AppState, goRoster = vi.fn()) => {
  render(<Host initial={state} box={{}}><EvaluatorView page={page} onGoRoster={goRoster} /></Host>);
  return goRoster;
};
const emptyRoster = () => ({ ...initialState(), league, roster: [] });
const goalieOnly = () => reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['gk'] });
const PANEL = 'Add your roster to use Roster Max benchmark';

describe.each<EvaluatorPage>(['roster', 'rankings'])('Roster max with no roster, page %s (2026-12-10)', (page) => {
  it('shows the Trade Lab / Lineup panel in place of the page, with Add Players wired to the roster, and keeps the controls', async () => {
    const go = mount(page, emptyRoster());
    expect(await screen.findByText(PANEL)).toBeTruthy();
    expect(screen.getByText(PANEL).closest('.panel.empty')).not.toBeNull();
    expect(screen.queryByText(/Roster max unavailable/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    expect(go).toHaveBeenCalledTimes(1);
    const bench = screen.getByLabelText('Benchmark') as HTMLSelectElement;
    expect(bench.value).toBe('roster-max');
    expect(screen.getByLabelText('Season')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
  it('another benchmark stays usable and brings the page back', async () => {
    mount(page, emptyRoster());
    await screen.findByText(PANEL);
    fireEvent.change(screen.getByLabelText('Benchmark'), { target: { value: 'league-max' } });
    await waitFor(() => expect(screen.queryByText(PANEL)).toBeNull());
    expect(screen.queryByText(/Roster max unavailable/)).toBeNull();
  });
  it('with a roster that has skater stats Roster max works normally', async () => {
    mount(page, seeded());
    await screen.findByText(/Normalized to/);
    expect(screen.queryByText(PANEL)).toBeNull();
    expect(screen.queryByText(/Roster max unavailable/)).toBeNull();
  });
  it('a goalie-only roster keeps the fallback explanation, not the add-your-roster message', async () => {
    mount(page, goalieOnly());
    expect(await screen.findByText('Roster max unavailable, using league max')).toBeTruthy();
    expect(screen.queryByText(PANEL)).toBeNull();
  });
});
