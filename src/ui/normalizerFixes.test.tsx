import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { positionRanks } from '../domain/positionRank.ts';
import { GOALIE_CATEGORIES, type GoalieCategory } from '../domain/scoring.ts';
import { GamesPlayedHeader, noGameGoalies } from './Evaluator.tsx';
import { matchesRowFilters, newCondition, type StatCondition } from '../domain/statFilters.ts';
import { GOALIE_COLS, goalieStatCols, posRankBasis, researchValue, STAT_GROUPS, type StatGroupId } from './evaluatorFormat.ts';

const allGoalie = GOALIE_CATEGORIES.map((c) => c.id);
const POSITIONS = ['all', 'C', 'LW', 'RW', 'D', 'G'] as const;
const GROUPS = STAT_GROUPS.map((g) => g.id);

describe('goalie statistics are their own set, shown only under Stats = All (owner decision 2026-12-06)', () => {
  it('Position All and Goalies with Stats = All show every selected goalie category, never GP (GP is a shared column)', () => {
    for (const pos of ['all', 'G']) {
      const cols = goalieStatCols(pos, 'all', allGoalie);
      expect(cols.map((c) => c.cat).sort()).toEqual([...allGoalie].sort());
      expect(cols.some((c) => (c.key as string) === 'gp')).toBe(false);
    }
  });
  it('only the selected goalie categories show, in the table\'s column order', () => {
    expect(goalieStatCols('all', 'all', ['svpct', 'w']).map((c) => c.cat)).toEqual(GOALIE_COLS.map((c) => c.cat).filter((c) => c === 'w' || c === 'svpct'));
    expect(goalieStatCols('G', 'all', [])).toEqual([]);
  });
  it('Scoring, Peripherals, Rates and Research never carry a goalie category, for any position', () => {
    for (const pos of POSITIONS) for (const g of GROUPS as StatGroupId[]) if (g !== 'all') expect(goalieStatCols(pos, g, allGoalie)).toEqual([]);
  });
  it('the skater positions never show goalie statistics, in any group', () => {
    for (const pos of ['C', 'LW', 'RW', 'D']) for (const g of GROUPS) expect(goalieStatCols(pos, g, allGoalie)).toEqual([]);
  });
  it('every goalie category appears in exactly one place: Stats = All', () => {
    for (const cat of allGoalie as GoalieCategory[]) {
      const where = POSITIONS.flatMap((pos) => GROUPS.filter((g) => goalieStatCols(pos, g, allGoalie).some((c) => c.cat === cat)).map((g) => `${pos}/${g}`));
      expect(where.sort()).toEqual(['G/all', 'all/all']);
    }
  });
});

describe('POS RK sorts by the rank the Sort by menu names, whatever the Display menu shows (2026-12-06)', () => {
  const inputs = (v: Record<string, number>) => Object.entries(v).map(([id, value]) => ({ id, kind: 'skater' as const, positions: ['C'] as const, value }));
  const reg = positionRanks(inputs({ a: 9, b: 8, c: 7 })); // regular order a, b, c
  const norm = positionRanks(inputs({ a: 9, b: 5, c: 7 })); // normalized order a, c, b
  const rater = { posRank: (id: number | undefined, p?: 'pr' | 'norm') => (id === 1 ? (p === 'norm' ? norm : reg).get('a') : id === 2 ? (p === 'norm' ? norm : reg).get('b') : id === 3 ? (p === 'norm' ? norm : reg).get('c') : undefined), of: () => undefined, rostered: () => null } as unknown as Parameters<typeof researchValue>[0];

  it('posRankBasis: Normalized only for Sort by = Normalized outside Totals', () => {
    expect(posRankBasis(false, 'normalized')).toBe('normalized');
    expect(posRankBasis(false, 'actual')).toBe('regular');
    expect(posRankBasis(true, 'normalized')).toBe('regular');
    expect(posRankBasis(true, 'actual')).toBe('regular');
  });
  it('with Sort by = Normalized the order is the normalized rank (1, 2, 3 for a, c, b), not the regular one', () => {
    const order = (basis: 'regular' | 'normalized') => [1, 2, 3].map((id) => ({ id, v: researchValue(rater, id, 'posrk', basis === 'normalized', ['C'], 'C', basis) })).sort((x, y) => x.v! - y.v!).map((x) => x.id);
    expect(order(posRankBasis(false, 'normalized'))).toEqual([1, 3, 2]);
    expect(order(posRankBasis(false, 'actual'))).toEqual([1, 2, 3]);
  });
});

describe('Games Played header is a sortable column', () => {
  const html = (sort: { key: string; dir: 'desc' | 'asc' } | null) => renderToStaticMarkup(createElement('table', null, createElement('thead', null, createElement('tr', null, createElement(GamesPlayedHeader, { sort, onSort: () => {} })))));
  it('is sortable, focusable and labelled for assistive technology when not active', () => {
    const h = html(null);
    expect(h).toContain('sortable');
    expect(h).toContain('tabindex="0"');
    expect(h).not.toContain('aria-sort');
    expect(h).not.toContain('active');
  });
  it('shows the active indicator and aria-sort for each direction', () => {
    expect(html({ key: 'gamesPlayed', dir: 'desc' })).toMatch(/active.*aria-sort="descending"|aria-sort="descending".*active/);
    expect(html({ key: 'gamesPlayed', dir: 'asc' })).toContain('aria-sort="ascending"');
    expect(html({ key: 'pts', dir: 'asc' })).not.toContain('aria-sort');
  });
});

describe('rostered goalies without games in the selected season stay on My Players (2026-12-08)', () => {
  const have = [{ nhlId: 1, name: 'Played', team: 'AAA', gp: 20, gs: 18, w: 10, l: 5, otl: 3, so: 1, sv: 500, ga: 50, gaa: 2.5, svpct: 0.91 }];
  const info = (id: number) => (id === 2 ? { name: 'Rookie', team: 'BBB' } : undefined);
  it('adds a placeholder (no statistics, never zeros) for each rostered goalie the season has no row for, keeping name, team and G handling inputs', () => {
    const out = noGameGoalies(have, new Set([1, 2, 3]), info);
    expect(out.map((g) => g.nhlId)).toEqual([2, 3]);
    expect(out[0]).toMatchObject({ name: 'Rookie', team: 'BBB', gp: 0, noGames: true, gs: null, w: null, l: null, otl: null, so: null, sv: null, ga: null, gaa: null, svpct: null });
    expect(out[1]!.name).toBe('Goalie not in player data');
  });
  it('a goalie with a season row is never duplicated or flagged; another season (another row set) restores normal presentation', () => {
    expect(noGameGoalies(have, new Set([1]), info)).toEqual([]);
    expect(noGameGoalies([], new Set([1]), info).map((g) => g.nhlId)).toEqual([1]);
  });
  it('a GP condition that 0 games fails (GP ≥ 1) leaves a goalie without games out, as it does a skater without games; GP ≥ 0 keeps it', () => {
    const keep = (conditions: StatCondition[]) => (g: { gp: number; team: string; noGames?: boolean }) => matchesRowFilters({ gamesPlayed: g.gp, teams: [g.team] }, { team: null, conditions }, { measure: { kind: 'actual', benchmark: 'regular' }, skaterStats: [], goalieCategories: ['w'] });
    expect(noGameGoalies(have, new Set([2]), info, keep([newCondition('gp', 'gte', '1')]))).toEqual([]);
    expect(noGameGoalies(have, new Set([2]), info, keep([newCondition('gp', 'gte', '0')])).map((g) => g.nhlId)).toEqual([2]);
    expect(noGameGoalies(have, new Set([2]), info, keep([newCondition('g:w', 'gte', '0')]))).toEqual([]);
  });
  it('the goalie category columns come from League Settings alone (no roster input): selected categories show under Position All, none when none are selected', () => {
    expect(goalieStatCols('all', 'all', ['w', 'svpct']).map((c) => c.cat)).toEqual(['w', 'svpct']);
    expect(goalieStatCols('all', 'all', [])).toEqual([]);
  });
});
