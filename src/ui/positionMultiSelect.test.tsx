// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterPositionCode, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import type { Player, Position } from '../domain/types.ts';
import { loadEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { EvaluatorView } from './Evaluator.tsx';
import { resetFilterSession } from './FiltersPanel.tsx';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';

/**
 * Stats Normalizer, Position as a multi-select (2026-12-22, Confirmed) and the filters surviving a browser refresh. Skaters keep their own table and goalies theirs: RW + G shows right wings in
 * the skater table and goalies in the goalie table at once; All clears the selection. A "browser refresh" here is a full unmount and a fresh mount that only has localStorage to go on
 * (the in-memory session state is wiped too); the real-browser refresh is exercised in Chromium by the smoke test.
 */
const NHL: Record<string, SkaterPositionCode> = { C: 'C', LW: 'L', RW: 'R', D: 'D' };
const mk = (id: number, name: string, pos: 'C' | 'LW' | 'RW' | 'D', gp: number, goals: number): [SkaterStatLine, Player] => [
  { nhlId: id, name, teams: ['AAA'], position: NHL[pos]!, gamesPlayed: gp, goals, assists: 5, points: goals + 5, plusMinus: 0, penaltyMinutes: 4, ppPoints: 2, shPoints: 0, shots: gp * 2, hits: 10, blockedShots: 5, faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000 },
  { id: `p${id}`, name, team: 'AAA', positions: [pos as Position], eligibilitySource: 'nhl', nhlId: id },
];
const SK = [mk(101, 'Cora Center', 'C', 20, 10), mk(102, 'Walt Winger', 'LW', 20, 8), mk(103, 'Ray Right', 'RW', 20, 6), mk(104, 'Rita Rightson', 'RW', 20, 4), mk(105, 'Dan Defense', 'D', 20, 2)];
const file: SkaterStatsFile = { version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), dataThrough: '2026-11-30', snapshotId: 'S1', source: 'test', skaters: SK.map(([l]) => l) };
const grow = (gp: number) => ({ s: [gp, gp, 5, 400, 440, 40, 100000, 1, 3, 2] });
vi.mock('../data/evaluatorData.ts', async (orig) => ({ ...(await orig<typeof import('../data/evaluatorData.ts')>()), loadSkaterStats: async () => file }));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: { 'nhl-21': grow(28), 'nhl-22': grow(9) }, goalieNames: {} } }),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  resetFilterSession();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () => render(<Host initial={seeded()} box={{} as Partial<HarnessBox>} extra={SK.map(([, p]) => p)} teams={[{ id: 'AAA', name: 'Alpha Aces' }]}><EvaluatorView page="rankings" onGoRoster={() => {}} /></Host>);
/** A full browser refresh: nothing survives but localStorage. */
const refresh = (r: { unmount: () => void }) => {
  r.unmount();
  cleanup();
  resetFilterSession();
  return mount();
};
const ready = () => screen.findByLabelText('Fantasy Team');
const openFilters = () => {
  const t = screen.getByRole('button', { name: /^Filters/ });
  if (t.getAttribute('aria-expanded') !== 'true') fireEvent.click(t);
};
const posGroup = () => within(screen.getByRole('group', { name: 'Position' }));
const press = (label: string) => {
  openFilters();
  fireEvent.click(posGroup().getByRole('button', { name: label, hidden: true }));
};
const pressed = () => posGroup().getAllByRole('button', { hidden: true }).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
/** Every row name on screen, in whichever table it is. */
const names = () => [...document.querySelectorAll<HTMLElement>('.sh-scroll table > tbody:not(.pinned-rows) tr .ev-name')].map((e) => e.textContent!).sort();
const tablesWith = (name: string) => [...document.querySelectorAll('.sh-scroll table')].filter((t) => [...t.querySelectorAll('.ev-name')].some((e) => e.textContent === name)).length;
const chips = () => [...document.querySelectorAll('.filters-chips li span')].map((e) => e.textContent);
const SKATERS = SK.map(([l]) => l.name).sort();
const GOALIES = ['Gil Xeno', 'Gus Keeper'];

describe('Position multi-select', () => {
  it('starts on All (nothing selected) with every skater and goalie listed', async () => {
    mount();
    await ready();
    openFilters();
    expect(pressed()).toEqual(['All']);
    expect(names()).toEqual(expect.arrayContaining([...SKATERS, ...GOALIES]));
  });

  it('several skater positions show all matching skaters, and only them', async () => {
    mount();
    await ready();
    press('RW');
    press('D');
    expect(pressed()).toEqual(['RW', 'D']);
    expect(names()).toEqual(['Dan Defense', 'Ray Right', 'Rita Rightson']);
    expect(chips()).toEqual(['RW, D']);
  });

  it('G alone shows the goalies (every matching goalie) and no skaters', async () => {
    mount();
    await ready();
    press('G');
    expect(pressed()).toEqual(['G']);
    expect(names()).toEqual(GOALIES);
  });

  it('RW + G: right wings in the skater table and goalies in the goalie table at the same time', async () => {
    mount();
    await ready();
    press('RW');
    press('G');
    expect(pressed()).toEqual(['RW', 'G']);
    expect(names()).toEqual(['Gil Xeno', 'Gus Keeper', 'Ray Right', 'Rita Rightson']);
    expect(document.querySelectorAll('.sh-scroll table').length).toBeGreaterThanOrEqual(2);
    // Two tables, not one merged table: each name is in exactly one table, and the skaters' table is not the goalies' one.
    const skaterTable = [...document.querySelectorAll('.sh-scroll table')].find((t) => t.textContent!.includes('Ray Right'))!;
    const goalieTable = [...document.querySelectorAll('.sh-scroll table')].find((t) => t.textContent!.includes('Gus Keeper'))!;
    expect(skaterTable).not.toBe(goalieTable);
    expect(tablesWith('Ray Right')).toBe(1);
    expect(tablesWith('Gus Keeper')).toBe(1);
  });

  it('pressing a selected position un-selects it; un-selecting the last one is the same as All', async () => {
    mount();
    await ready();
    press('RW');
    press('G');
    press('G');
    expect(pressed()).toEqual(['RW']);
    expect(names()).toEqual(['Ray Right', 'Rita Rightson']);
    press('RW');
    expect(pressed()).toEqual(['All']);
    expect(names()).toEqual(expect.arrayContaining([...SKATERS, ...GOALIES]));
  });

  it('All clears every individual selection and restores all positions', async () => {
    mount();
    await ready();
    press('LW');
    press('D');
    press('G');
    expect(pressed()).toEqual(['LW', 'D', 'G']);
    press('All');
    expect(pressed()).toEqual(['All']);
    expect(chips()).toEqual([]);
    expect(names()).toEqual(expect.arrayContaining([...SKATERS, ...GOALIES]));
    expect(loadEvaluatorPrefs().positions).toEqual([]);
  });

  it('the Position row uses the spaced, button-like style (2026-12-22) and stays a single labelled group of toggles', async () => {
    mount();
    await ready();
    openFilters();
    const group = screen.getByRole('group', { name: 'Position' });
    expect(group.classList.contains('pos-seg')).toBe(true);
    expect([...group.querySelectorAll('button')].every((b) => b.hasAttribute('aria-pressed'))).toBe(true);
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\.segmented\.pos-seg \{[^}]*gap: 6px/);
    expect(css).toMatch(/\.segmented\.pos-seg button \{[^}]*min-height: 36px[^}]*border: 1px solid/);
  });

  const count = () => document.querySelector('.filters-count')?.textContent;

  it('the selected positions share one bubble, in the order of the buttons, counted as one filter', async () => {
    mount();
    await ready();
    press('D');
    expect(chips()).toEqual(['D']);
    expect(count()).toBe('1');
    press('RW');
    press('C');
    press('LW');
    expect(chips()).toEqual(['C, LW, RW, D']);
    expect(count()).toBe('1');
    press('LW'); // a single position is taken out with its own button
    expect(chips()).toEqual(['C, RW, D']);
    expect(pressed()).toEqual(['C', 'RW', 'D']);
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    expect(chips()).toHaveLength(2);
    expect(count()).toBe('2');
  });

  it('the bubble’s × clears every selected position and leaves the other filters', async () => {
    mount();
    await ready();
    press('RW');
    press('D');
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: RW, D' }));
    expect(pressed()).toEqual(['All']);
    expect(chips()).toHaveLength(1);
    expect(count()).toBe('1');
    expect(loadEvaluatorPrefs().positions).toEqual([]);
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: '' } });
    expect(chips()).toEqual([]);
    expect(count()).toBeUndefined();
    expect(names()).toEqual(expect.arrayContaining([...SKATERS, ...GOALIES]));
  });
});

describe('Stats Normalizer filters survive a browser refresh (2026-12-22)', () => {
  const addGoals = (op: string, value: string) => {
    openFilters();
    fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
    fireEvent.change(screen.getByLabelText('Condition 1: statistic'), { target: { value: 'goals' } });
    fireEvent.change(screen.getByLabelText('Condition 1: comparison'), { target: { value: op } });
    fireEvent.change(screen.getByLabelText('Condition 1: value'), { target: { value } });
  };

  it('positions, NHL team and a stat condition are all still applied after a refresh', async () => {
    const r = mount();
    await ready();
    press('RW');
    press('G');
    openFilters();
    fireEvent.change(screen.getByLabelText('NHL Team'), { target: { value: 'AAA' } });
    addGoals('gte', '5');
    expect(names()).toEqual(['Ray Right']); // goals ≥ 5 leaves Rita (4); the goalies have no goals, so they fail the condition
    const before = names();
    const chipsBefore = chips();
    const again = refresh(r);
    await ready();
    expect(chips()).toEqual(chipsBefore);
    expect(names()).toEqual(before);
    openFilters();
    expect(pressed()).toEqual(['RW', 'G']);
    expect((screen.getByLabelText('NHL Team') as HTMLSelectElement).value).toBe('AAA');
    expect((screen.getByLabelText('Condition 1: value') as HTMLInputElement).value).toBe('5');
    again.unmount();
  });

  it('the mode the conditions were written under comes back with them: Normalized stays Normalized, so the condition is not discarded', async () => {
    const r = mount();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /^Sort and Filter by/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Normalized Stats$/ }));
    await waitFor(() => expect(loadEvaluatorPrefs().sortBasis).toBe('normalized'));
    const again = refresh(r);
    await ready();
    expect(loadEvaluatorPrefs().sortBasis).toBe('normalized');
    expect(screen.getByRole('button', { name: /^Sort and Filter by/ }).textContent).toMatch(/Normalized/);
    again.unmount();
  });

  it('Reset Filters clears the positions, team and conditions, and the cleared state is what a refresh restores', async () => {
    const r = mount();
    await ready();
    press('D');
    addGoals('gte', '1');
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(pressed()).toEqual(['All']);
    expect(chips()).toEqual([]);
    expect(loadEvaluatorPrefs().filters).toEqual({ team: null, conditions: [] });
    expect(loadEvaluatorPrefs().positions).toEqual([]);
    const again = refresh(r);
    await ready();
    expect(chips()).toEqual([]);
    expect(names()).toEqual(expect.arrayContaining([...SKATERS, ...GOALIES]));
    again.unmount();
  });

  it('removing one condition chip clears only that condition, and is saved', async () => {
    mount();
    await ready();
    press('D');
    addGoals('gte', '1');
    const chip = chips().find((c) => /G ≥ 1/.test(c ?? ''))!;
    fireEvent.click(screen.getByRole('button', { name: `Remove filter: ${chip}` }));
    expect(loadEvaluatorPrefs().filters.conditions).toEqual([]);
    expect(loadEvaluatorPrefs().positions).toEqual(['D']);
  });

  it('a corrupt saved filter block loads as no filters rather than breaking the page', async () => {
    localStorage.setItem('playoff-evaluator:v1', JSON.stringify({ version: 3, positions: ['Z', 'D', 7], filters: { team: 5, conditions: [{ id: 1 }, { id: 'ok', metric: 'goals', op: 'gte', value: '2' }, { id: 'bad', metric: 'goals', op: '??', value: '2' }] }, sortBasis: 'sideways', statDisplay: 'both' }));
    const prefs = loadEvaluatorPrefs();
    expect(prefs.positions).toEqual(['D']);
    expect(prefs.filters).toEqual({ team: null, conditions: [{ id: 'ok', metric: 'goals', op: 'gte', value: '2' }] });
    expect(prefs.sortBasis).toBe('actual');
  });
});
