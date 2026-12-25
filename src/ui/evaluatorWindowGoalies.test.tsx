// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, GameLogRow, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { GAMELOG_GOALIE_VALUES } from '../data/format.ts';
import type { GoalieCategory } from '../domain/scoring.ts';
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
// date, opp, home, team, status, gs,w,l,otl,sv,sa,ga,toi,so
const ggame = (date: string, v: [number, number, number, number, number, number, number, number, number]): GameLogRow => [date, 'BBB', 1, 'GKA', 'p', ...v];
const slog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-11-30', nhlId, kind: 'S', games });
const glog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-11-30', nhlId, kind: 'G', games });
const LOGS: Record<number, GameLogFile> = {
  1: slog(1, [game('2026-10-20', 1, 0), game('2026-11-20', 1, 0), game('2026-11-25', 0, 1), game('2026-11-29', 2, 0)]),
  2: slog(2, [game('2026-11-30', 0, 2)]),
  // Gus Keeper (rostered). In the 30 days to 11-30: GP 3, GS 2, W 1, L 1, OTL 0, SO 1, SV 48, SA 55, GA 7, TOI 8400 s. GAA 7 x 3600 / 8400 = 3.00, SV% 48 / 55 = .873.
  // (An average of the three per-game GAAs, 5.00 / 0.00 / 6.00, would be 3.67, and of the three SV%, .800 / 1.000 / .833, .878: the window must not use those.) The 10-20 game is outside the window.
  21: glog(21, [
    ggame('2026-10-20', [1, 1, 0, 0, 30, 31, 1, 3600, 0]),
    ggame('2026-11-20', [1, 0, 1, 0, 20, 25, 5, 3600, 0]),
    ggame('2026-11-25', [1, 1, 0, 0, 18, 18, 0, 3600, 1]),
    ggame('2026-11-29', [0, 0, 0, 0, 10, 12, 2, 1200, 0]),
  ]),
  // Gil Xeno (not rostered): one game on the anchor night, an overtime loss. GAA 3 x 3600 / 3900 = 2.77, SV% 20 / 23 = .870.
  22: glog(22, [ggame('2026-11-30', [1, 0, 0, 1, 20, 23, 3, 3900, 0])]),
};
const combined = (over: Partial<SeasonGamesFile> = {}): SeasonGamesFile => {
  const dates = [...new Set(Object.values(LOGS).flatMap((l) => l.games.map((g) => g[0])))].sort();
  return {
    version: 1, season: '20262027', snapshotId: 'S1', statsFetchedAt: file.fetchedAt, gamesThrough: '2026-11-30',
    source: { releaseSnapshotId: 'S1', releaseSha256: 'x', digest: 'y', files: 4 },
    columns: { S: ['g', 'a', 'ppp', 'ppg', 'shg', 'shp', 'sog', 'hit', 'blk', 'pim', 'pm', 'gwg', 'fow', 'fol', 'toi'], G: GAMELOG_GOALIE_VALUES },
    dates, teams: ['AAA'],
    players: Object.fromEntries(Object.values(LOGS).map((l) => [String(l.nhlId), { k: l.kind, r: l.games.map((g) => [dates.indexOf(g[0]), 0, ...(g.slice(5) as number[])]) }])),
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

const ALL_GOALIE: GoalieCategory[] = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'];
const withGoalieCategories = (goalie: GoalieCategory[]) => seeded((s) => ({ ...s, scoring: { ...s.scoring, goalie } }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  resetFilterSession();
  resetGameLogCache();
  resetSeasonGamesCache();
  loadGameLog.mockClear();
  loadGameLog.mockImplementation(async (id: number) => (LOGS[id] ? { status: 'ok' as const, file: LOGS[id] } : { status: 'error' as const, message: 'x' }));
  fetchSeason.mockClear();
  fetchSeason.mockImplementation(async () => new Response(JSON.stringify(combined()), { status: 200 }));
  vi.stubGlobal('fetch', fetchSeason);
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = (page: EvaluatorPage, state = withGoalieCategories(ALL_GOALIE)) => render(<Host initial={state} box={{}}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>);
const pickSeason = (v: string) => fireEvent.change(screen.getByLabelText('Season'), { target: { value: v } });
/** Position is in the Filters panel (2026-12-17): open it if it is closed. */
const openFilters = () => {
  const t = screen.getByRole('button', { name: /^Filters/ });
  if (t.getAttribute('aria-expanded') !== 'true') fireEvent.click(t);
};
const goPosition = (label: string) => {
  openFilters();
  const btn = screen.getByRole('group', { name: 'Position' }).querySelector(`button:nth-child(${['All', 'C', 'LW', 'RW', 'D', 'G'].indexOf(label) + 1})`)!;
  // Position is a multi-select since 2026-12-22 (a second click on a pressed button un-selects it): this helper means "show this position", so it leaves an already pressed one alone.
  if (btn.getAttribute('aria-pressed') !== 'true') fireEvent.click(btn);
};
/** A player's row as { header: cell text }, found by the table's own header row (the first columns differ between tables). */
const rowOf = (name: string): Record<string, string> => {
  const row = within(shownTable()).getByText(name).closest('tr') as HTMLElement;
  const heads = Array.from((row.closest('table') as HTMLElement).querySelectorAll('thead th')).map((h) => h.textContent?.trim() ?? '');
  const cells = Array.from(row.querySelectorAll('th,td')).map((c) => c.textContent?.trim() ?? '');
  return Object.fromEntries(heads.map((h, i) => [h, cells[i] ?? '']));
};
const goalieNamesInOrder = () => Array.from(document.querySelectorAll('tbody tr')).map((r) => r.textContent ?? '').filter((t) => /Gus Keeper|Gil Xeno/.test(t)).map((t) => (t.includes('Gus Keeper') ? 'Gus' : 'Gil')).filter((n, i, a) => a[i - 1] !== n);
const waitWindow = async () => {
  await screen.findByLabelText('Season');
  pickSeason('window:days');
  await screen.findByLabelText('Last X Days: number of days');
};

describe.each<EvaluatorPage>(['roster', 'rankings'])('goalies in Last X days and Custom range, page %s (2026-12-10)', (page) => {
  it('shows each goalie’s own played games in the window: counts summed, GAA and SV% from the summed components', async () => {
    mount(page);
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    expect(rowOf('Gus Keeper')).toMatchObject({ GP: '3', GS: '2', W: '1', L: '1', OTL: '0', SO: '1', SV: '48', GA: '7', GAA: '3.00', 'SV%': '.873' });
    if (page === 'rankings') expect(rowOf('Gil Xeno')).toMatchObject({ GP: '1', GS: '1', W: '0', L: '0', OTL: '1', SO: '0', SV: '20', GA: '3', GAA: '2.77', 'SV%': '.870' });
    else expect(screen.queryByText('Gil Xeno')).toBeNull(); // My Players lists only your goalies
  });

  it('has no Player Rater columns or ratings for goalies in a window', async () => {
    mount(page);
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    expect(Object.keys(rowOf('Gus Keeper')).some((h) => /^(PR|PR7|PR15|PR30|%ROST)$/.test(h))).toBe(false);
    expect(screen.queryByText(/Player Rater data isn’t available|Loading Player Rater/)).toBeNull();
  });

  it('follows the window: a one-day window ending on the anchor night has only the goalie who played it', async () => {
    mount(page);
    await waitWindow();
    fireEvent.change(screen.getByLabelText('Last X Days: number of days'), { target: { value: '1' } });
    goPosition('G');
    if (page === 'rankings') {
      await waitFor(() => expect(rowOf('Gil Xeno')['GP']).toBe('1'));
      expect(screen.queryByText('Gus Keeper')).toBeNull(); // no game on 11-30
    } else await waitFor(() => expect(screen.getByText('Gus Keeper').closest('tr')?.textContent).toMatch(/No games played in/));
  });

  it('Custom range is exact and inclusive for goalies', async () => {
    mount(page);
    await screen.findByLabelText('Season');
    pickSeason('window:range');
    const from = (await screen.findByLabelText('Custom Range: from date')) as HTMLInputElement;
    const to = screen.getByLabelText('Custom Range: to date') as HTMLInputElement;
    fireEvent.change(from, { target: { value: '2026-11-25' } });
    fireEvent.change(to, { target: { value: '2026-11-29' } });
    goPosition('G');
    // 11-25 (SV 18 / SA 18, GA 0, SO) and 11-29 (SV 10 / SA 12, GA 2): GP 2, GAA 2 x 3600 / 4800 = 1.50, SV% 28 / 30 = .933
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('2'));
    expect(rowOf('Gus Keeper')).toMatchObject({ GS: '1', W: '1', L: '0', SO: '1', SV: '28', GA: '2', GAA: '1.50', 'SV%': '.933' });
  });

  it('All shows the goalie columns for goalies beside the skaters', async () => {
    mount(page);
    await waitWindow();
    await waitFor(() => expect(screen.getByText('Gus Keeper')).toBeTruthy());
    expect(rowOf('Gus Keeper')).toMatchObject({ GS: '2', W: '1', SV: '48', GAA: '3.00', 'SV%': '.873' });
    expect(rowOf('Aaron Able')['GS']).toBe('—'); // a skater has no goalie numbers
  });

  it('returning to the season restores the season’s own goalie view, with nothing from the window', async () => {
    mount(page);
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    pickSeason(file.season);
    await waitFor(() => expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(file.season));
    goPosition('G'); // (My Players starts again on All)
    await waitFor(() => expect(screen.getByText(/Player Rater data isn’t available/)).toBeTruthy());
    expect(screen.queryByText('Gus Keeper')?.closest('tr')?.textContent ?? '').not.toMatch(/3\.00|\.873/);
  });

  it('saves nothing about goalies and leaves the season’s settings alone', async () => {
    mount(page);
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    expect(loadEvaluatorPrefs()).toMatchObject({ window: 'days', windowDays: 30 });
  });
});

describe('goalies on Player Rankings in a window: GP condition, sorting, pinning, default order', () => {
  it('a GP ≥ condition (Min GP before 2026-12-17) leaves out goalies with fewer games', async () => {
    mount('rankings');
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gil Xeno')['GP']).toBe('1'));
    fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
    fireEvent.change(screen.getByLabelText('Condition 1: statistic'), { target: { value: 'gp' } }); // chosen explicitly: a new condition starts with nothing selected
    fireEvent.change(screen.getByLabelText('Condition 1: value'), { target: { value: '2' } });
    await waitFor(() => expect(screen.queryByText('Gil Xeno')).toBeNull());
    expect(rowOf('Gus Keeper')['GP']).toBe('3');
  });

  it('default order is the first goalie category selected in League Settings (GS here)', async () => {
    mount('rankings', withGoalieCategories(ALL_GOALIE));
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(goalieNamesInOrder()).toEqual(['Gus', 'Gil'])); // GS 2 before 1
  });

  it('default order with only GAA selected is GAA, lowest first', async () => {
    mount('rankings', withGoalieCategories(['gaa']));
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(screen.getByText('Gil Xeno')).toBeTruthy());
    // GAA is a column only under Stats = All, which is the default group
    expect(goalieNamesInOrder()).toEqual(['Gil', 'Gus']); // 2.77 before 3.00
  });

  it('default order with no goalie category selected is W', async () => {
    mount('rankings', withGoalieCategories([]));
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(screen.getByText('Gil Xeno')).toBeTruthy());
    expect(goalieNamesInOrder()).toEqual(['Gus', 'Gil']); // W 1 before 0
  });

  it('a clicked header sorts: GAA lowest first, then highest', async () => {
    mount('rankings', withGoalieCategories(ALL_GOALIE));
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(screen.getByText('Gil Xeno')).toBeTruthy());
    const gaa = Array.from(document.querySelectorAll('thead th')).find((h) => h.textContent?.trim() === 'GAA') as HTMLElement;
    fireEvent.click(gaa);
    expect(goalieNamesInOrder()).toEqual(['Gil', 'Gus']);
    fireEvent.click(gaa);
    expect(goalieNamesInOrder()).toEqual(['Gus', 'Gil']);
  });

  it('a pinned goalie stays on top of the list', async () => {
    saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' }, pinned: [22] });
    mount('rankings', withGoalieCategories(ALL_GOALIE));
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(screen.getByText('Gus Keeper')).toBeTruthy());
    expect(goalieNamesInOrder()).toEqual(['Gil', 'Gus']); // Gil is pinned although Gus ranks first on GS
  });

  it('a goalie can be found and pinned from the compare search', async () => {
    mount('rankings');
    await waitWindow();
    fireEvent.change(screen.getByLabelText('Add a comparison player'), { target: { value: 'Xeno' } });
    const hit = (await screen.findAllByText('Gil Xeno')).find((e) => e.closest('li'));
    fireEvent.mouseDown(hit!.closest('li') as HTMLElement);
    await waitFor(() => expect(loadEvaluatorPrefs().pinned).toContain(22));
  });

  // 2026-12-19: the close-on-blur timer (150 ms) of an earlier blur closed the list of a search that was focused and typed into again inside those 150 ms (the smoke test's team-move step: card closed and compare search refilled within ~100 ms).
  it('a blur followed at once by focus and typing keeps the suggestions open', async () => {
    mount('rankings');
    await waitWindow();
    const box = screen.getByLabelText('Add a comparison player');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Xeno' } });
    expect(await screen.findAllByText('Gil Xeno')).toBeTruthy();
    fireEvent.blur(box); // starts the 150 ms close
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'Gil X' } });
    await new Promise((r) => setTimeout(r, 300)); // well past the first blur's timer
    expect((await screen.findAllByText('Gil Xeno')).find((e) => e.closest('li'))).toBeTruthy();
    // A real blur still closes the list.
    fireEvent.blur(box);
    await waitFor(() => expect(document.querySelector('.suggest')).toBeNull());
  });
});

describe('goalies without the combined file (per-player fallback)', () => {
  beforeEach(() => fetchSeason.mockImplementation(async () => new Response('nope', { status: 404 })));

  it('Player Rankings loads every goalie log and shows the same numbers, with the visible notice', async () => {
    mount('rankings');
    await waitWindow();
    expect(await screen.findByText(/combined season game file isn’t available/)).toBeTruthy();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    expect(rowOf('Gus Keeper')).toMatchObject({ GAA: '3.00', 'SV%': '.873', SO: '1' });
    expect(rowOf('Gil Xeno')).toMatchObject({ GP: '1', OTL: '1' });
    const asked = new Set(loadGameLog.mock.calls.map((c) => c[0]));
    expect(asked.has(21) && asked.has(22)).toBe(true);
  });

  it('My Players loads only your rostered goalie (and pinned ones)', async () => {
    mount('roster');
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    const asked = new Set(loadGameLog.mock.calls.map((c) => c[0]));
    expect(asked.has(21)).toBe(true);
    expect(asked.has(22)).toBe(false);
  });

  it('a combined file from another snapshot is not used for goalies either', async () => {
    fetchSeason.mockImplementation(async () => new Response(JSON.stringify(combined({ snapshotId: 'OTHER' })), { status: 200 }));
    mount('rankings');
    await waitWindow();
    expect(await screen.findByText(/is snapshot OTHER; the stats are S1/)).toBeTruthy();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
  });

  it('a goalie whose log cannot be read is reported, never left out silently', async () => {
    loadGameLog.mockImplementation(async (id: number) => (id === 22 || !LOGS[id] ? { status: 'error' as const, message: 'x' } : { status: 'ok' as const, file: LOGS[id] }));
    mount('rankings');
    await waitWindow();
    goPosition('G');
    await waitFor(() => expect(rowOf('Gus Keeper')['GP']).toBe('3'));
    expect(await screen.findByText(/no complete game log, so/)).toBeTruthy();
    expect(screen.queryByText('Gil Xeno')).toBeNull();
  });
});
