// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, GameLogRow, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { HISTORICAL_SEASONS } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { Host, seeded, shownTable } from './simHarness.tsx';
import { EvaluatorView, type EvaluatorPage } from './Evaluator.tsx';
import { resetGameLogCache } from './gameLogs.ts';
import { resetFilterSession } from './FiltersPanel.tsx';
import { resetSeasonGamesCache } from './seasonGamesData.ts';
import type { SeasonGamesFile } from '../build/seasonGamesFormat.ts';

const line = (nhlId: number, name: string, gp: number): SkaterStatLine => ({
  nhlId, name, teams: ['AAA'], position: 'C', gamesPlayed: gp, goals: 50, assists: 50, points: 100, plusMinus: 0, penaltyMinutes: 20, ppPoints: 20, shPoints: 0, shots: 300, hits: 100, blockedShots: 50,
  faceoffWins: 500, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000,
});
const file: SkaterStatsFile = { version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), dataThrough: '2026-11-30', snapshotId: 'S1', source: 'test', skaters: [line(1, 'Aaron Able', 20), line(2, 'Bruno Baker', 12), line(3, 'Carl Cole', 8)] };
// date, opp, home, team, status, g,a,ppp,ppg,shg,shp,sog,hit,blk,pim,pm,gwg,fow,fol,toi
const game = (date: string, g: number, a: number): GameLogRow => [date, 'BBB', 1, 'AAA', 'p', g, a, 0, 0, 0, 0, 3, 1, 1, 0, 0, 0, 0, 0, 1200];
const log = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-11-30', nhlId, kind: 'S', games });
const LOGS: Record<number, GameLogFile> = {
  1: log(1, [game('2026-10-20', 1, 0), game('2026-11-20', 1, 0), game('2026-11-25', 0, 1), game('2026-11-29', 2, 0)]),
  2: log(2, [game('2026-11-30', 0, 2)]),
  // 3: no log (it cannot be loaded)
};
/** The combined season file for the same players (what the build derives from the logs), as the page would fetch it. */
const combined = (over: Partial<SeasonGamesFile> = {}): SeasonGamesFile => {
  const dates = [...new Set(Object.values(LOGS).flatMap((l) => l.games.map((g) => g[0])))].sort();
  return {
    version: 1, season: '20262027', snapshotId: 'S1', statsFetchedAt: file.fetchedAt, gamesThrough: '2026-11-30',
    source: { releaseSnapshotId: 'S1', releaseSha256: 'x', digest: 'y', files: 2 },
    columns: { S: ['g', 'a', 'ppp', 'ppg', 'shg', 'shp', 'sog', 'hit', 'blk', 'pim', 'pm', 'gwg', 'fow', 'fol', 'toi'], G: [] },
    dates, teams: ['AAA'],
    players: Object.fromEntries(Object.values(LOGS).map((l) => [String(l.nhlId), { k: 'S' as const, r: l.games.map((g) => [dates.indexOf(g[0]), 0, ...(g.slice(5) as number[])]) }])),
    ...over,
  };
};
const fetchSeason = vi.fn(async (_u: unknown) => new Response(JSON.stringify(combined()), { status: 200 }));
const loadGameLog = vi.fn(async (id: number) => (LOGS[id] ? { status: 'ok' as const, file: LOGS[id] } : { status: 'error' as const, message: 'x' }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: (id: number) => loadGameLog(id) }));
vi.mock('../data/evaluatorData.ts', async (orig) => ({
  ...(await orig<typeof import('../data/evaluatorData.ts')>()),
  loadSkaterStats: async (_u: unknown, o?: { season?: string }) => (o?.season && o.season !== file.season ? { ...file, season: o.season } : file),
}));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));

beforeEach(() => {
  resetFilterSession();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  resetGameLogCache();
  resetSeasonGamesCache();
  loadGameLog.mockClear();
  fetchSeason.mockClear();
  fetchSeason.mockImplementation(async () => new Response(JSON.stringify(combined()), { status: 200 }));
  vi.stubGlobal('fetch', fetchSeason);
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = (page: EvaluatorPage) => render(<Host initial={seeded()} box={{}}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>);
const pickSeason = (v: string) => fireEvent.change(screen.getByLabelText('Season'), { target: { value: v } });
/** The GP cell of a player's row, found by the GP header's position (the two tables lay their first columns out differently). */
const gpOf = (name: string): string => {
  const row = within(shownTable()).getByText(name).closest('tr') as HTMLElement;
  const heads = Array.from((row.closest('table') as HTMLElement).querySelectorAll('thead th'));
  const at = heads.findIndex((h) => h.textContent?.trim().startsWith('GP'));
  return (row.querySelectorAll('th,td')[at] as HTMLElement).textContent ?? '';
};
const HISTORICAL = HISTORICAL_SEASONS.map((h) => h.season) as [string, ...string[]];
const optionTexts = () => Array.from((screen.getByLabelText('Season') as HTMLSelectElement).options).map((o) => o.text);

describe.each<EvaluatorPage>(['roster', 'rankings'])('Stats Normalizer windows, page %s (2026-12-10)', (page) => {
  it('adds Last X days and Custom range, in that order, at the bottom of the Season selector while the current season is selected', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    const t = optionTexts();
    expect(t.slice(-2)).toEqual(['Last X Days', 'Custom Range']);
    expect(t.length).toBe(1 + HISTORICAL_SEASONS.length + 2);
  });

  it('hides them for a completed season without switching the season, and brings them back for the current one', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason(HISTORICAL[0]);
    await waitFor(() => expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(HISTORICAL[0]));
    expect(optionTexts().some((x) => /Last X days|Custom range/.test(x))).toBe(false);
    expect(loadGameLog).not.toHaveBeenCalled();
    pickSeason(file.season);
    await waitFor(() => expect(optionTexts().slice(-2)).toEqual(['Last X Days', 'Custom Range']));
  });

  it('Last X days defaults to 30, ends on the latest complete night (inclusive), and shows the window’s games', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    const days = (await screen.findByLabelText('Last X Days: number of days')) as HTMLInputElement;
    expect(days.value).toBe('30');
    // 2026-11-01..2026-11-30: Aaron played 3 (the 10-20 game is outside), Bruno 1 on the anchor night itself.
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    expect(gpOf('Bruno Baker')).toBe('1');
    fireEvent.change(days, { target: { value: '1' } });
    // no game on 11-30: Player Rankings leaves him out, My Players keeps his row and says why
    if (page === 'rankings') await waitFor(() => expect(screen.queryByText('Aaron Able')).toBeNull());
    else await waitFor(() => expect(screen.getByText('Aaron Able').closest('tr')?.textContent).toMatch(/No games played in/));
    fireEvent.change(days, { target: { value: '2' } });
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('1')); // 11-29 and 11-30
    expect(loadEvaluatorPrefs()).toMatchObject({ window: 'days', windowDays: 2 });
  });

  it('Custom range is exact and inclusive, and refuses an upside-down or future range', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason('window:range');
    const from = (await screen.findByLabelText('Custom Range: from date')) as HTMLInputElement;
    const to = screen.getByLabelText('Custom Range: to date') as HTMLInputElement;
    expect([from.value, to.value]).toEqual(['2026-11-01', '2026-11-30']); // the default 30 days until dates are typed
    expect(to.max).toBe('2026-11-30');
    fireEvent.change(from, { target: { value: '2026-11-25' } });
    fireEvent.change(to, { target: { value: '2026-11-29' } });
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('2')); // 11-25 and 11-29, both ends included
    fireEvent.change(to, { target: { value: '2026-11-24' } });
    expect(await screen.findByText(/From is after To/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.change(to, { target: { value: '2026-12-02' } });
    expect(await screen.findByText(/Stats run through Nov 30/)).toBeTruthy();
    fireEvent.change(to, { target: { value: '2026-11-25' } });
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('1'));
  });

  it('leaves out the Player Rater columns, and says a player without a game log is missing rather than showing a guess', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    expect(screen.queryByText(/PR7|PR15|PR30|%ROST/)).toBeNull();
    // Carl has no game log: the page says so, and My Players shows his row as having none, not as "no games" or with his season numbers.
    expect(await screen.findByText(/no complete game log, so/)).toBeTruthy();
    if (page === 'roster') expect(screen.getByText('No complete game log for this player, so no stats for this window')).toBeTruthy();
    expect(loadGameLog).not.toHaveBeenCalled(); // the combined file served it: no per-player requests
    expect(screen.queryByText(/Carl Cole/)?.closest('tr')?.textContent ?? '').not.toMatch(/\b8\b/); // never the season GP
  });

  it('returns to the whole season, and keeps the saved window settings', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    pickSeason(file.season);
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('20'));
    expect(loadEvaluatorPrefs()).toMatchObject({ window: null, windowDays: 30 });
  });

  it('restores a saved window on the next visit', async () => {
    saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), window: 'days', windowDays: 2 });
    mount(page);
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('1'));
    expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe('window:days');
  });
});

describe('statistical conditions follow the selected season or window (2026-12-17; they replace Min GP)', () => {
  it('a saved Min GP no longer hides anyone; a GP condition tests the GP of the season or window shown', async () => {
    saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), minGamesPlayed: 10 });
    mount('rankings');
    await screen.findByLabelText('Season');
    await waitFor(() => expect(gpOf('Carl Cole')).toBe('8'));
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
    fireEvent.change(screen.getByLabelText('Condition 1: statistic'), { target: { value: 'gp' } }); // chosen explicitly: a new condition starts with nothing selected
    fireEvent.change(screen.getByLabelText('Condition 1: value'), { target: { value: '10' } });
    await waitFor(() => expect(screen.queryByText('Carl Cole')).toBeNull());
    expect(gpOf('Bruno Baker')).toBe('12');
    // In the 30-day window Aaron has 3 GP and Bruno 1: GP ≥ 10 leaves nobody; GP ≥ 2 keeps Aaron alone.
    pickSeason('window:days');
    await waitFor(() => expect(screen.getByText('No players match these filters.')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Condition 1: value'), { target: { value: '2' } });
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    expect(screen.queryByText('Bruno Baker')).toBeNull();
    expect(loadEvaluatorPrefs().minGamesPlayed).toBe(10); // the old saved setting is left alone, only no longer read
  });

  it('the hidden column-width copy of Player Rankings repeats names; a row is still read from the shown table', async () => {
    mount('rankings');
    await screen.findByLabelText('Season');
    await waitFor(() => expect(document.querySelector('.sh-cap')).not.toBeNull());
    const copy = document.querySelector('.sh-cap')!;
    expect(copy.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getAllByText('Bruno Baker')).toHaveLength(2);
    expect(within(shownTable()).getAllByText('Bruno Baker')).toHaveLength(1);
    expect(gpOf('Bruno Baker')).toBe('12');
  });
});

describe('without the combined file (per-player fallback)', () => {
  beforeEach(() => fetchSeason.mockImplementation(async () => new Response('nope', { status: 404 })));
  it('says so visibly, still gives the same window, and offers to try again', async () => {
    mount('rankings');
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    expect(await screen.findByText(/combined season game file isn’t available/)).toBeTruthy();
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0);
    expect(loadGameLog).toHaveBeenCalled();
  });
  it('a combined file from another snapshot is never used: same notice, with the reason', async () => {
    fetchSeason.mockImplementation(async () => new Response(JSON.stringify(combined({ snapshotId: 'OTHER' })), { status: 200 }));
    mount('rankings');
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    expect(await screen.findByText(/is snapshot OTHER; the stats are S1/)).toBeTruthy();
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3')); // from the per-player logs, not the mismatched file
  });
  it('a combined file with the wrong fetch time is refused too', async () => {
    fetchSeason.mockImplementation(async () => new Response(JSON.stringify(combined({ statsFetchedAt: '2020-01-01T00:00:00.000Z' })), { status: 200 }));
    mount('rankings');
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    expect(await screen.findByText(/built from stats fetched 2020/)).toBeTruthy();
  });
});

describe('which logs a window loads', () => {
  beforeEach(() => fetchSeason.mockImplementation(async () => new Response('nope', { status: 404 })));
  it('without the combined file, My Players with Per game loads only the roster, not every skater', async () => {
    mount('roster');
    await screen.findByLabelText('Season');
    pickSeason('window:days');
    await waitFor(() => expect(gpOf('Aaron Able')).toBe('3'));
    // the seeded roster is a, b, c and a goalie (21): the roster's skaters and goalie are read, not every skater and not the other goalie (22)
    expect(new Set(loadGameLog.mock.calls.map((c) => c[0]))).toEqual(new Set([1, 2, 3, 21]));
  });
});
