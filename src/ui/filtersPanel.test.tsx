// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { HISTORICAL_SEASONS } from '../data/format.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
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
  fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
  const n = screen.getAllByLabelText(/^Condition \d+: value$/).length;
  fireEvent.change(screen.getByLabelText(`Condition ${n}: statistic`), { target: { value: metric } });
  fireEvent.change(screen.getByLabelText(`Condition ${n}: comparison`), { target: { value: op } });
  fireEvent.change(screen.getByLabelText(`Condition ${n}: value`), { target: { value } });
};
/** Picks an item from a compact menu (Stat display, Sort and Filter by). */
const pick = (menu: RegExp, item: string) => {
  fireEvent.click(screen.getByRole('button', { name: menu }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`${item.replace(/[+]/g, '\\+')}$`) }));
};
const ready = async () => waitFor(() => expect(names().length).toBeGreaterThan(0));

describe('Filters panel state (2026-12-17)', () => {
  it('starts collapsed in a fresh session; each screen remembers its own open state while the app session lasts, never in storage (the filters themselves are saved, 2026-12-22)', async () => {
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
    expect(JSON.stringify(localStorage)).not.toMatch(/filters-open/);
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
    expect(screen.getByRole('button', { name: /^Sort and Filter by/ }).closest('[hidden]')).toBeNull();
    // Season / Last X days / Custom range is a primary control beside Benchmark, never inside Filters (owner decision 2026-12-17).
    expect(screen.getByLabelText('Season').closest('#filters-rankings')).toBeNull();
    expect(screen.getByLabelText('Season').closest('[hidden]')).toBeNull();
    expect(screen.getByLabelText('Fantasy Team').closest('#filters-rankings')).not.toBeNull();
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
  it('the statistic list: Games Played alone at the top with no heading, Skater categories in the app\'s order with Average Time on Ice in its normal place, Goalie categories unchanged, no General heading (2026-12-22)', async () => {
    mount(page);
    await ready();
    open();
    fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
    const select = screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement;
    const kids = [...select.children].map((c) => (c.tagName === 'OPTGROUP' ? `group:${(c as HTMLOptGroupElement).label}` : `option:${(c as HTMLOptionElement).textContent}`));
    expect(kids[0]).toBe('option:Choose a Statistic');
    expect(kids[1]).toBe('option:Games Played'); // top level, under no heading
    expect(kids.slice(2)).toEqual(['group:Skater categories', 'group:Goalie categories']);
    expect(select.querySelector('optgroup[label="Games"]')).toBeNull();
    const labels = (g: string) => [...select.querySelector(`optgroup[label="${g}"]`)!.children].map((o) => o.textContent);
    // The Stats Normalizer's All order for the default categories; Average Time on Ice (its last rate) follows them, never first.
    expect(labels('Skater categories')).toEqual(['Goals', 'Assists', 'Power-Play Points', 'Short-Handed Points', 'Shots on Goal', 'Hits', 'Blocked Shots', 'Average Time on Ice']);
    expect(labels('Goalie categories')[0]).toBe('Wins');
    expect(select.value).toBe(''); // still nothing selected
    fireEvent.change(select, { target: { value: 'toiPerGame' } });
    expect(select.value).toBe('toiPerGame');
  });
  it('+ Add Condition opens the statistic list at once and preselects nothing (2026-12-22)', async () => {
    {
      mount(page);
      await ready();
      const before = names();
      open();
      fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
      const select = screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement;
      expect(select.value).toBe(''); // not Games Played, not anything
      // The list is shown open (a listbox, which no browser needs permission to open); "Choose a Statistic" is only its disabled prompt row, never a value.
      expect(select.size).toBeGreaterThan(1);
      const prompt = [...select.options].find((o) => o.textContent === 'Choose a Statistic')!;
      expect(prompt.disabled).toBe(true);
      expect(prompt.value).toBe('');
      expect(document.activeElement).toBe(select);
      expect(names()).toEqual(before); // nothing is filtered until a statistic and a number are chosen
      expect(chips()).toEqual([]);
      // Choosing explicitly works as before, and a second Add Condition opens its own list.
      fireEvent.change(select, { target: { value: 'gp' } });
      fireEvent.change(screen.getByLabelText('Condition 1: value'), { target: { value: '10' } });
      expect(chips()).toEqual(['GP ≥ 10']);
      fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
      expect((screen.getByLabelText('Condition 2: statistic') as HTMLSelectElement).value).toBe('');
      expect(document.activeElement).toBe(screen.getByLabelText('Condition 2: statistic'));
      expect((screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement).size).toBe(0); // a chosen statistic is an ordinary closed select again
      expect(chips()).toEqual(['GP ≥ 10']); // the empty second condition applies nothing
    }
  });
  it('one Goals statistic, measured as Sort by measures it: totals under Regular, per game under Normalized (Per game benchmark)', async () => {
    const box: { toast?: ReturnType<typeof vi.fn> } = {};
    render(<Host initial={seeded()} box={box} teams={TEAMS}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>);
    await ready();
    // Visits start on Sort by Regular: totals.
    addCondition('goals', 'gte', '8');
    expect(names()).toEqual(['Aaron Able', 'Carl Cole']);
    expect(chips()).toEqual(['G ≥ 8']);
    // The explanatory sentence about what the conditions compare against was removed (2026-12-22); the behaviour it described is what these assertions check.
    expect(document.querySelector('.cond-basis')).toBeNull();
    expect(screen.queryByText(/Every condition must match|Counting stats filter on/)).toBeNull();
    // Regular Stats Only keeps Sort by on Regular (already there), and Both leaves it alone: the condition is untouched.
    pick(/^Stat display/, 'Regular Stats Only');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(chips()).toEqual(['G ≥ 8']);
    // Sort by Normalized: the threshold of 8 goals would now be read as 8 goals per game, so the condition is removed, and the user is told.
    addCondition('gp', 'gte', '1');
    pick(/^Sort and Filter by/, 'Normalized Stats');
    await waitFor(() => expect(chips()).toEqual(['GP ≥ 1']));
    expect(box.toast).toHaveBeenCalledWith(expect.stringMatching(/^Filter removed: G ≥ 8\./));
    expect(names()).toEqual(['Aaron Able', 'Bruno Baker', 'Carl Cole', ...(page === 'rankings' ? ['Dmitri Dale'] : [])]);
    expect(screen.queryByText(/Every condition must match|Counting stats filter on/)).toBeNull();
    // The same Goals statistic now filters per game: 0.50, 0.25, 1.00, 0.10.
    addCondition('goals', 'gt', '0.4');
    expect(names()).toEqual(['Aaron Able', 'Carl Cole']);
    expect(chips()).toEqual(['GP ≥ 1', 'G/GP > 0.4']);
    const unit = screen.getByLabelText('Condition 2: value').parentElement!.textContent;
    expect(unit).toContain('/GP');
    // Normalized + Regular Stats leaves Sort by (and the condition) alone.
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(chips()).toEqual(['GP ≥ 1', 'G/GP > 0.4']);
    expect(names()).toEqual(['Aaron Able', 'Carl Cole']);
    // A typed value that is not a number is shown but not applied.
    fireEvent.change(screen.getByLabelText('Condition 2: value'), { target: { value: '0.6.' } });
    expect(names().length).toBe(page === 'rankings' ? 4 : 3);
    expect(screen.getByLabelText('Condition 2: value').getAttribute('aria-invalid')).toBe('true');
  });
  it('a benchmark change under Sort by Normalized clears per-game conditions only; GP and team stay', async () => {
    mount(page);
    await ready();
    pick(/^Sort and Filter by/, 'Normalized Stats');
    open();
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    addCondition('gp', 'gte', '1');
    addCondition('goals', 'gte', '0.4');
    expect(chips()).toEqual(['Alpha Aces', 'GP ≥ 1', 'G/GP ≥ 0.4']);
    fireEvent.change(screen.getByLabelText('Benchmark'), { target: { value: 'league-max' } });
    await waitFor(() => expect(chips()).toEqual(['Alpha Aces', 'GP ≥ 1']));
    // League max is 30 GP here: the same statistic now reads normalized to 30 GP. Aaron 10 G in 20 GP = 15.
    addCondition('goals', 'gte', '15');
    expect(chips()).toEqual(['Alpha Aces', 'GP ≥ 1', 'G ≥ 15 (30 GP)']);
    expect(names()).toEqual(['Aaron Able']);
    // Back to Sort by Regular: normalized-to-30 conditions go; GP and the team stay.
    pick(/^Sort and Filter by/, 'Regular Stats');
    await waitFor(() => expect(chips()).toEqual(['Alpha Aces', 'GP ≥ 1']));
  });
  it('the statistic menu offers each statistic once, from League Settings, plus GP and TOI', async () => {
    mount(page);
    await ready();
    addCondition('gp', 'gte', '');
    const opts = Array.from((screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement).options).map((o) => o.value);
    expect(opts[0]).toBe('gp');
    // The app's default categories: G, A, PPP, SHP, SOG, HIT, BLK (Average Time on Ice after them); W, SV%, GAA, SO.
    expect(opts.slice(1)).toEqual(['goals', 'assists', 'ppPoints', 'shPoints', 'shots', 'hits', 'blockedShots', 'toiPerGame', 'g:w', 'g:svpct', 'g:gaa', 'g:so']);
    expect(opts.some((o) => o.includes('/'))).toBe(false);
  });
  it('League Settings decide the categories: a newly selected one is offered, a deselected one drops its condition (skaters and goalies), GP stays', async () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded((st) => ({ ...st, scoring: { skater: ['g', 'hit', 'fol'], goalie: ['w', 'so'], confirmed: true } }))} box={box} teams={TEAMS}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>);
    await ready();
    addCondition('gp', 'gte', '1');
    addCondition('hits', 'gte', '1');
    addCondition('g:so', 'gte', '0');
    const opts = Array.from((screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement).options).map((o) => o.value);
    expect(opts).toEqual(['gp', 'goals', 'hits', 'faceoffLosses', 'toiPerGame', 'g:w', 'g:so']);
    act(() => box.dispatch!({ type: 'setScoring', scoring: { skater: ['g'], goalie: ['w'], confirmed: true } }));
    await waitFor(() => expect(chips()).toEqual(['GP ≥ 1']));
    expect(box.toast).toHaveBeenCalledWith('Filter removed: HIT ≥ 1, SO ≥ 0. Hits and Shutouts are no longer enabled in League Settings.');
    expect(box.toast).not.toHaveBeenCalledWith(expect.stringContaining('measures stats differently'));
    const after = Array.from((screen.getByLabelText('Condition 1: statistic') as HTMLSelectElement).options).map((o) => o.value);
    expect(after).toEqual(['gp', 'goals', 'toiPerGame', 'g:w']);
  });
  it('filters never change the benchmark, Sort by, Display or the table order', async () => {
    mount(page);
    await ready();
    pick(/^Sort and Filter by/, 'Normalized Stats');
    const order = () => [...document.querySelectorAll<HTMLElement>('.sh-scroll table > tbody:not(.pinned-rows) tr .ev-name')].map((e) => e.textContent!);
    const before = order();
    const settings = () => [(screen.getByLabelText('Benchmark') as HTMLSelectElement).value, screen.getByRole('button', { name: /^Sort and Filter by/ }).getAttribute('aria-label'), screen.getByRole('button', { name: /^Stat display/ }).getAttribute('aria-label')];
    const was = settings();
    addCondition('gp', 'gte', '0');
    addCondition('goals', 'gte', '0');
    expect(order()).toEqual(before);
    expect(settings()).toEqual(was);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(order()).toEqual(before);
    expect(settings()).toEqual(was);
  });
  it('team filter from the app’s team list, combined with a condition; Reset clears everything in the panel', async () => {
    mount(page);
    await ready();
    open();
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    expect(names()).toEqual(page === 'rankings' ? ['Aaron Able', 'Dmitri Dale'] : ['Aaron Able']);
    expect(Array.from((screen.getByLabelText('NHL Team') as HTMLSelectElement).options).map((o) => o.text)).toEqual(['All Teams', 'Alpha Aces', 'Bravo Bears', 'Charlie Cats']);
    addCondition('toiPerGame', 'gt', '23');
    expect(names()).toEqual(page === 'rankings' ? ['Dmitri Dale'] : []);
    fireEvent.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }));
    expect(chips()).toEqual(['C', 'Alpha Aces', 'TOI > 23 min']);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(chips()).toEqual([]);
    expect((screen.getByLabelText('NHL Team') as HTMLSelectElement).value).toBe('');
    expect(screen.queryAllByLabelText(/^Condition \d+: value$/)).toHaveLength(0);
    expect(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(names().length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: 'Reset Filters' }).hasAttribute('disabled')).toBe(true);
  });
  it('conditions, team, position and stat group are kept when the season changes; Reset leaves the season alone', async () => {
    mount(page);
    await ready();
    addCondition('gp', 'gte', '10');
    // A counting stat under Sort by Regular is a total in both seasons: re-evaluated, not cleared.
    addCondition('goals', 'gte', '3');
    fireEvent.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }));
    const past = HISTORICAL_SEASONS[0]!.season;
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: past } });
    await waitFor(() => expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(past));
    await ready();
    expect(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: 'C' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }).getAttribute('aria-pressed')).toBe('true');
    expect(chips()).toContain('GP ≥ 10');
    expect(chips()).toContain('G ≥ 3');
    expect(names()).not.toContain('Carl Cole');
    expect(chips()).not.toContain(past.slice(0, 4));
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(chips()).toEqual([]);
    expect((screen.getByLabelText('Season') as HTMLSelectElement).value).toBe(past);
    expect(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }).getAttribute('aria-pressed')).toBe('true'); // not a filter: Reset leaves it
  });
});

// Stat Display and Sort by (owner decision 2026-12-17): Regular Only sets Sort by Regular, Normalized Only sets Sort by Normalized, Both leaves Sort by alone;
// Sort by stays user-controlled; conditions are reconciled only when the effective measurement changes (Per game benchmark here: Regular = totals, Normalized = per game).
describe.each<EvaluatorPage>(['rankings', 'roster'])('Stat Display and Sort by on %s', (page) => {
  const sortBy = () => screen.getByRole('button', { name: /^Sort and Filter by/ }).getAttribute('aria-label');
  const display = () => screen.getByRole('button', { name: /^Stat display/ }).getAttribute('aria-label');
  const REGULAR = 'Sort and Filter by: Regular Stats';
  const NORMALIZED = 'Sort and Filter by: Normalized Stats';
  const position = (p: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: p }));
  const pressed = (p: string) => within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: p }).getAttribute('aria-pressed');
  const setup = async () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box} teams={TEAMS}><EvaluatorView page={page} onGoRoster={() => {}} /></Host>);
    await ready();
    return box;
  };

  it('each display option sets (or keeps) the matching basis; Both preserves whatever Sort by is', async () => {
    await setup();
    expect(sortBy()).toBe(REGULAR);
    pick(/^Stat display/, 'Normalized Stats Only');
    expect(sortBy()).toBe(NORMALIZED);
    pick(/^Stat display/, 'Regular Stats Only');
    expect(sortBy()).toBe(REGULAR);
    pick(/^Stat display/, 'Normalized Stats Only');
    expect(sortBy()).toBe(NORMALIZED);
    // Back to Both: Sort by stays Normalized (no revert to Regular).
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(sortBy()).toBe(NORMALIZED);
    expect(display()).toBe('Stat display: Normalized + Regular Stats');
    // Both from Regular stays Regular.
    pick(/^Sort and Filter by/, 'Regular Stats');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(sortBy()).toBe(REGULAR);
  });

  it('names the menus, and explains bold and unbolded beside Display only while both values show', async () => {
    await setup();
    const key = () => document.querySelector('.ev-display .ev-key')?.textContent ?? null;
    expect([...document.querySelectorAll('.ev-menus .sort-basis-label')].map((e) => e.textContent)).toEqual(['Display:', 'Sort and Filter by:']);
    expect(key()).toBe('Bold = Normalized · Unbolded = Actual');
    expect(document.querySelectorAll('.eval-table .ev-cell b + .ev-actual').length).toBeGreaterThan(0); // what it describes
    for (const one of ['Regular Stats Only', 'Normalized Stats Only']) {
      pick(/^Stat display/, one);
      expect(key()).toBeNull();
      expect(document.querySelector('.eval-table .ev-actual')).toBeNull();
      pick(/^Stat display/, 'Normalized + Regular Stats');
      expect(key()).toBe('Bold = Normalized · Unbolded = Actual');
    }
  });

  it('Sort by can be overridden by hand afterwards, even to a basis that is not displayed, and Both keeps the override', async () => {
    await setup();
    pick(/^Stat display/, 'Regular Stats Only');
    pick(/^Sort and Filter by/, 'Normalized Stats');
    expect(sortBy()).toBe(NORMALIZED);
    expect(display()).toBe('Stat display: Regular Stats Only');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(sortBy()).toBe(NORMALIZED);
    pick(/^Stat display/, 'Normalized Stats Only');
    pick(/^Sort and Filter by/, 'Regular Stats');
    expect(sortBy()).toBe(REGULAR);
    expect(display()).toBe('Stat display: Normalized Stats Only');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(sortBy()).toBe(REGULAR);
  });

  it('choosing the display that matches the current basis disturbs no condition; Both never does', async () => {
    const box = await setup();
    open();
    if (page === 'rankings') position('C');
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    addCondition('gp', 'gte', '1');
    addCondition('goals', 'gte', '3');
    const kept = ['Alpha Aces', 'GP ≥ 1', 'G ≥ 3'];
    const withPos = (c: string[]) => (page === 'rankings' ? ['C', ...c] : c);
    expect(chips()).toEqual(withPos(kept));
    pick(/^Stat display/, 'Regular Stats Only');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    pick(/^Stat display/, 'Regular Stats Only');
    expect(chips()).toEqual(withPos(kept));
    expect(names()).toEqual(['Aaron Able', 'Dmitri Dale'].filter((n) => page === 'rankings' || n !== 'Dmitri Dale'));
    // Under Normalized, Normalized Only and Both change nothing either.
    pick(/^Sort and Filter by/, 'Normalized Stats');
    await waitFor(() => expect(chips()).toEqual(withPos(['Alpha Aces', 'GP ≥ 1'])));
    (box.toast as ReturnType<typeof vi.fn>).mockClear();
    addCondition('goals', 'gte', '0.2');
    pick(/^Stat display/, 'Normalized Stats Only');
    pick(/^Stat display/, 'Normalized + Regular Stats');
    expect(chips()).toEqual(withPos(['Alpha Aces', 'GP ≥ 1', 'G/GP ≥ 0.2']));
    expect(box.toast).not.toHaveBeenCalled();
  });

  it('an automatic basis change removes only the incompatible condition, says why, and keeps GP, TOI, team and position', async () => {
    const box = await setup();
    open();
    if (page === 'rankings') position('C');
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    addCondition('gp', 'gte', '1');
    addCondition('toiPerGame', 'gt', '10');
    addCondition('goals', 'gte', '3');
    pick(/^Stat display/, 'Normalized Stats Only');
    const rest = ['Alpha Aces', 'GP ≥ 1', 'TOI > 10 min'];
    await waitFor(() => expect(chips()).toEqual(page === 'rankings' ? ['C', ...rest] : rest));
    expect(sortBy()).toBe(NORMALIZED);
    expect(box.toast).toHaveBeenCalledWith('Filter removed: G ≥ 3. The table now measures stats differently.');
    if (page === 'rankings') expect(pressed('C')).toBe('true');
    // And back: Regular Only switches to totals, removing the per-game condition only.
    addCondition('goals', 'gte', '0.3');
    pick(/^Stat display/, 'Regular Stats Only');
    await waitFor(() => expect(chips()).toEqual(page === 'rankings' ? ['C', ...rest] : rest));
    expect(sortBy()).toBe(REGULAR);
    expect(box.toast).toHaveBeenLastCalledWith('Filter removed: G/GP ≥ 0.3. The table now measures stats differently.');
  });
});
