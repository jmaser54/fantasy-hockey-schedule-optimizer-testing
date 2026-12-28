// @vitest-environment jsdom
/**
 * Player Rankings keeps its view (sort column and direction, stat group, Show More) when the stats and the Player Rater carry different snapshot ids and both are fetched
 * again, and lists 50 rows at a time ("Show 50 More", second half of this file). (2026-12-27; smoke runs 49700183297 and 52126414788 lost the sort). The mismatch check, the one refetch and the "still different" rule are unchanged and checked here too.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { HISTORICAL_SEASONS } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { EvaluatorView } from './Evaluator.tsx';
import { resetFilterSession } from './FiltersPanel.tsx';
import { Host, seeded, shownTable, type HarnessBox } from './simHarness.tsx';
import { resetPlayerRaterCache } from './usePlayerRater.ts';

const CURRENT = '20262027';
const LAST = HISTORICAL_SEASONS[0]!.season;
const N = 130;
/** Goals and rating order differ, and differ between the two fetches (`shift`), so a wrong sort or an old file shows in the rows. */
const goalsOf = (i: number, shift: number) => ((i * 37 + shift) % N) + 1;
const line = (i: number, shift: number): SkaterStatLine => ({
  nhlId: 1000 + i, name: `Skater ${String(i).padStart(3, '0')}`, teams: ['AAA'], position: posOf(i), gamesPlayed: 20, goals: goalsOf(i, shift), assists: i, points: goalsOf(i, shift) + i, plusMinus: 0, penaltyMinutes: 20,
  ppPoints: 5, shPoints: 0, shots: 100, hits: 40, blockedShots: 20, faceoffWins: 100, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000,
});
const posOf = (i: number) => (i < 60 ? 'D' : 'C') as SkaterStatLine['position'];
const stats = (season: string, id: string | undefined, shift: number): SkaterStatsFile => ({ version: 1, season, gameType: 2, fetchedAt: new Date().toISOString(), dataThrough: '2026-12-26', ...(id ? { snapshotId: id } : {}), source: 'test', skaters: Array.from({ length: N }, (_, i) => line(i, shift)) });
const rater = (season: string, id: string | undefined, shift: number) => ({
  version: 2, season, generatedAt: 'x', gamesThrough: id ? '2026-12-26' : null, statsFetchedAt: 'x', ...(id ? { snapshotId: id } : {}), periods: { d7: null, d15: null, d30: null, seasonFetchedAt: 'x' },
  // [gp, g, a, pts, ppp, shp, sog, hit, blk, pim, pm, fow, toi, ...]
  skaters: Object.fromEntries(Array.from({ length: N }, (_, i) => [`nhl-${1000 + i}`, { pos: 'C', s: [20, goalsOf(i, shift), i, goalsOf(i, shift) + i, 5, 0, 100, 40, 20, 20, 0, 100, 20000, 0, 0, 0, 0, 0] }])),
  goalies: Object.fromEntries([0, 1, 2].map((i) => [`nhl-${2000 + i}`, { s: [20, 20, 5 + i, 500 + i, 550, 50 - i, 72000, i] }])),
}) as unknown as PlayerRaterFile;

/** Every response takes a moment, as on a network: an instant one would be back before the page has rebuilt. */
const net = () => new Promise<void>((r) => setTimeout(r, 15));
const calls = { stats: [] as boolean[], rater: [] as boolean[] };
let raterIds: string[] = [];
/** Holds the next current-season rater response until released, as a slow request would. */
let gate: Promise<void> | undefined;
vi.mock('../data/evaluatorData.ts', async (orig) => ({
  ...(await orig<typeof import('../data/evaluatorData.ts')>()),
  loadSkaterStats: async (_u: unknown, o?: { season?: string; cacheBust?: boolean }) => {
    if (o?.season && o.season !== CURRENT) return net().then(() => stats(o.season!, undefined, 11));
    calls.stats.push(!!o?.cacheBust);
    const first = calls.stats.length === 1;
    await net();
    return stats(CURRENT, first ? 'S1' : 'S2', first ? 0 : 5);
  },
}));
vi.mock('../data/load.ts', async (orig) => ({
  ...(await orig<typeof import('../data/load.ts')>()),
  loadOwnership: async () => undefined,
  loadPlayerRater: async (season: string, _b: unknown, o?: { historical?: boolean; cacheBust?: boolean }) => {
    if (o?.historical) return net().then(() => rater(season, undefined, 11));
    const id = raterIds[Math.min(calls.rater.length, raterIds.length - 1)]!;
    calls.rater.push(!!o?.cacheBust);
    await net();
    if (gate) await gate;
    return rater(CURRENT, id, id === 'S1' ? 0 : 5);
  },
}));

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
beforeEach(() => {
  resetFilterSession();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('scrollTo', () => {});
  localStorage.clear();
  calls.stats = [];
  calls.rater = [];
  gate = undefined;
  warn.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A fresh page load on `season`: the module caches of the stats and the rater are per page load. */
async function open(season: string) {
  vi.resetModules();
  resetPlayerRaterCache();
  saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'per-game' }, season: season === CURRENT ? null : season });
  const { EvaluatorView: View } = (await import('./Evaluator.tsx')) as { EvaluatorView: typeof EvaluatorView };
  const { Host: H } = (await import('./simHarness.tsx')) as { Host: typeof Host };
  const box: Partial<HarnessBox> = {};
  const ui = (show: boolean) => <H initial={seeded((s) => ({ ...s, scoring: { ...s.scoring, skater: ['g', 'a', 'pts'], goalie: ['w'] } }))} box={box} show={show}><View page="rankings" onGoRoster={() => {}} /></H>;
  const r = render(ui(true));
  await waitFor(() => expect(bodyRows().length).toBeGreaterThan(0));
  return {
    box,
    leave: () => { r.rerender(ui(false)); expect(document.querySelector('table')).toBeNull(); },
    comeBack: async () => { r.rerender(ui(true)); await waitFor(() => expect(bodyRows().length).toBeGreaterThan(0)); },
  };
}
const bodyRows = () => Array.from(shownTable().querySelectorAll('tbody:not(.pinned-rows) tr'));
const names = () => bodyRows().map((r) => /Skater \d{3}/.exec(r.textContent ?? '')?.[0]).filter((x): x is string => !!x);
const header = (label: string) => Array.from(shownTable().querySelectorAll<HTMLElement>('thead th.sortable')).find((t) => t.textContent?.replace(/[↓↑\s]/g, '') === label);
const sorted = () => Array.from(shownTable().querySelectorAll('thead th[aria-sort]')).map((t) => `${t.textContent?.replace(/[↓↑\s]/g, '')}:${t.getAttribute('aria-sort')}`).join('|');
const group = () => within(screen.getByRole('group', { name: 'Stat group' })).getAllByRole('button').find((b) => b.getAttribute('aria-pressed') === 'true')?.textContent;
const pick = (season: string) => fireEvent.change(screen.getByLabelText('Season'), { target: { value: season } });
const pickGroup = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name }));
const byGoals = (shift: number, dir: 'asc' | 'desc') => Array.from({ length: N }, (_, i) => i).sort((a, b) => (dir === 'desc' ? -1 : 1) * (goalsOf(a, shift) - goalsOf(b, shift))).map((i) => `Skater ${String(i).padStart(3, '0')}`);
const refetched = () => waitFor(() => { expect(calls).toEqual({ stats: [false, true], rater: [false, true] }); expect(bodyRows().length).toBeGreaterThan(0); });

describe('Player Rankings view through a snapshot mismatch reload', () => {
  it.each(['desc', 'asc'] as const)('sort (%s), stat group and Show More survive it, and the rows are the reloaded data in that order', async (dir) => {
    raterIds = ['S0', 'S2'];
    let release = () => {};
    gate = new Promise((r) => (release = r));
    await open(LAST);
    pickGroup('Scoring');
    fireEvent.click(header('G')!);
    if (dir === 'asc') fireEvent.click(header('G')!);
    const want = `G:${dir === 'desc' ? 'descending' : 'ascending'}`;
    expect([sorted(), group()]).toEqual([want, 'Scoring']);
    expect(names()).toEqual(byGoals(11, dir).slice(0, 50));

    // Prior to current: the rater is still on its way, then arrives from another snapshot.
    pick(CURRENT);
    await waitFor(() => expect(names()).toEqual(byGoals(0, dir).slice(0, 50)));
    fireEvent.click(screen.getByRole('button', { name: /^Show .*More/i }));
    expect(names()).toEqual(byGoals(0, dir).slice(0, 100));
    expect(calls).toEqual({ stats: [false], rater: [false] });
    await act(async () => release());
    await refetched();
    expect(warn).toHaveBeenCalledTimes(1);
    expect([sorted(), group(), bodyRows().length]).toEqual([want, 'Scoring', 100]);
    expect(names()).toEqual(byGoals(5, dir).slice(0, 100));

    // Current back to prior.
    pick(LAST);
    await waitFor(() => expect(names()).toEqual(byGoals(11, dir).slice(0, 50))); // a new season starts over at 50
    expect([sorted(), group()]).toEqual([want, 'Scoring']);
  });

  it('a sort on a Player Rater or goalie column survives too: the rater is only out of view until the refetch', async () => {
    for (const col of ['PR', 'W']) {
      calls.stats = [];
      calls.rater = [];
      raterIds = ['S0', 'S2'];
      await open(LAST);
      fireEvent.click(header(col)!);
      const want = sorted();
      expect(want).toMatch(new RegExp(`^${col}:`));
      if (col === 'PR') expect(want).toBe('PR:ascending'); // not the default order
      pick(CURRENT);
      await refetched();
      await waitFor(() => expect(header('W')).toBeDefined());
      expect(sorted()).toBe(want);
      cleanup();
    }
  });

  it('never shows the two snapshots together, and drops the Player Rater when the ids still differ: a sort on its columns falls back, any other stays', async () => {
    for (const [col, after] of [['PR', /^(?!PR)/], ['A', /^A:descending$/]] as const) {
      calls.stats = [];
      calls.rater = [];
      raterIds = ['S0'];
      await open(LAST);
      fireEvent.click(header(col)!);
      pick(CURRENT);
      await refetched();
      await waitFor(() => expect(header('PR')).toBeUndefined());
      expect(sorted()).toMatch(after);
      expect(header('G')).toBeDefined();
      expect(calls.stats).toHaveLength(2); // once, not a loop
      cleanup();
    }
  });

  it('a sort the season does not have still uses the default order there and returns with its column', async () => {
    raterIds = ['S1'];
    await open(CURRENT);
    await waitFor(() => expect(header('PR7')).toBeDefined());
    fireEvent.click(header('PR7')!);
    expect(sorted()).toBe('PR7:descending');
    pick(LAST);
    await waitFor(() => expect(header('PR7')).toBeUndefined());
    expect(sorted()).toBe('PR:descending');
    pick(CURRENT);
    await waitFor(() => expect(sorted()).toBe('PR7:descending'));
    expect(calls).toEqual({ stats: [false], rater: [false] }); // equal ids: no refetch
  });
});

describe('Player Rankings rows shown (Show 50 More; owner decision 2026-12-27)', { timeout: 15_000 }, () => {
  const more = () => screen.queryByRole('button', { name: /^Show \d+ More$/ });
  const showMore = () => fireEvent.click(more()!);
  /**
   * The current season with its ratings in, ranked by goals: 130 skaters, then the 3 goalies (they have no goals). The PR7 header shows while the ratings still load; goalie rows
   * come only from the loaded file, so one in the list is the proof. Without that wait the row count depended on the machine's speed (refresh 52377296603, 2026-12-28).
   */
  const openByGoals = async () => {
    raterIds = ['S1'];
    const page = await open(CURRENT);
    await waitFor(() => expect(header('PR7')).toBeDefined());
    await waitFor(() => expect(bodyRows().some((row) => row.textContent!.includes('Goalie not in player data'))).toBe(true), { timeout: 10_000 });
    fireEvent.click(header('G')!);
    return page;
  };
  const position = (name: string) => {
    const t = screen.getByRole('button', { name: /^Filters/ });
    if (t.getAttribute('aria-expanded') !== 'true') fireEvent.click(t);
    fireEvent.click(within(document.querySelector<HTMLElement>('.filters-body [aria-label="Position"]')!).getByRole('button', { name }));
  };

  it('starts at 50, appends 50, then the 33 left, and the button goes', async () => {
    await openByGoals();
    const all = byGoals(0, 'desc');
    expect(names()).toEqual(all.slice(0, 50));
    expect(more()!.textContent).toBe('Show 50 More');
    showMore();
    expect(names()).toEqual(all.slice(0, 100));
    expect(more()!.textContent).toBe('Show 33 More');
    showMore();
    expect(names()).toEqual(all);
    expect(bodyRows()).toHaveLength(133);
    expect(new Set(bodyRows().map((r) => r.textContent)).size).toBe(133);
    expect(more()).toBeNull();
  });

  it('counts only the rows under the pinned ones, so the last click always adds rows', async () => {
    // 33 pinned players leave exactly 100 to list: no "Show 33 More" that adds nothing.
    saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), pinned: Array.from({ length: 33 }, (_, i) => 1000 + i) });
    await openByGoals();
    expect([bodyRows().length, more()!.textContent]).toEqual([50, 'Show 50 More']);
    showMore();
    expect(bodyRows()).toHaveLength(100);
    expect(more()).toBeNull();
  });

  it('leaving the page and coming back keeps the rows shown, sort and stat group; a browser refresh starts over at 50', async () => {
    const page = await openByGoals();
    pickGroup('Scoring');
    fireEvent.click(header('G')!);
    showMore();
    const before = names();
    expect(before).toEqual(byGoals(0, 'asc').slice(0, 100));
    page.leave();
    await page.comeBack();
    expect([sorted(), group(), bodyRows().length]).toEqual(['G:ascending', 'Scoring', 100]);
    expect(names()).toEqual(before);
    cleanup();
    calls.stats = [];
    calls.rater = [];
    await open(CURRENT); // new modules, same saved data: a page load
    expect([bodyRows().length, more()!.textContent]).toEqual([50, 'Show 50 More']);
  });

  it('a season change starts over at 50 both ways, whether or not the season was loaded before', async () => {
    await openByGoals();
    for (const [season, shift] of [[LAST, 11], [CURRENT, 0], [LAST, 11]] as const) {
      showMore();
      expect(bodyRows()).toHaveLength(100);
      pick(season);
      await waitFor(() => expect(names().slice(0, 50)).toEqual(byGoals(shift, 'desc').slice(0, 50)));
      expect(bodyRows()).toHaveLength(50);
    }
  }, 15_000);

  it('sorting and filtering keep the rows shown; a shorter list has no button and the longer one is back as it was', async () => {
    await openByGoals();
    showMore();
    fireEvent.click(header('A')!);
    expect([sorted(), bodyRows().length]).toEqual(['A:descending', 100]);
    fireEvent.click(header('A')!);
    expect([sorted(), bodyRows().length]).toEqual(['A:ascending', 100]);
    position('D');
    expect([bodyRows().length, more()]).toEqual([60, null]);
    position('All'); // also back to the default order, as always, which lists the goalies too
    await waitFor(() => expect([sorted(), bodyRows().length, more()!.textContent]).toEqual(['PR:descending', 100, 'Show 33 More']));
  });

  it('a sort on a statistic removed from League Settings while away uses the default order', async () => {
    const page = await openByGoals();
    page.leave();
    act(() => page.box.dispatch!({ type: 'setScoring', scoring: { ...page.box.state!.scoring, skater: ['a', 'pts'] } } as never));
    await page.comeBack();
    expect(header('G')).toBeUndefined();
    await waitFor(() => expect(sorted()).toBe('PR:descending'));
  });
});
