import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import { CATEGORY_STATS, RANKING_STATS, SCALED_STATS, UNCHANGED_STATS } from '../domain/evaluator.ts';
import { positionRanks } from '../domain/positionRank.ts';
import { formatRating, formatRostered } from './usePlayerRater.ts';
import { compareSearchExclude, eligibleAt, adjustedDecimals, availableGroups, rankMixed, researchValue, visibleStats, formatAdjusted, formatStat, mergeComparisons, goalieLookup, searchPlayers, searchSkaters, sortRows, STAT_GROUPS, STAT_SHORT } from './evaluatorFormat.ts';

const s = (nhlId: number, name: string, gamesPlayed: number) => ({ nhlId, name, gamesPlayed }) as SkaterStatLine;

describe('Player Evaluator formatting', () => {
  it('stat groups cover every stat except GP exactly once, and every ranking stat has a short label', () => {
    const all = STAT_GROUPS.find((g) => g.id === 'all')!.stats;
    expect([...all].sort()).toEqual([...SCALED_STATS, ...CATEGORY_STATS, ...UNCHANGED_STATS].filter((k) => k !== 'gamesPlayed').sort());
    expect(new Set(all).size).toBe(all.length);
    for (const k of RANKING_STATS) expect(STAT_SHORT[k]).toBeTruthy();
  });

  it('drops only the meaningless trailing zeros of normalized counts and never rounds further (owner request 2026-12-03)', () => {
    expect(formatAdjusted(64)).toBe('64');
    expect(formatAdjusted(64.0)).toBe('64');
    expect(formatAdjusted(42.5)).toBe('42.5');
    expect(formatAdjusted(12.25)).toBe('12.25');
    // the same two decimals as before, not fewer: 12.254 is still shown as 12.25, 12.256 as 12.26, never 12.3
    expect(formatAdjusted(12.254)).toBe('12.25');
    expect(formatAdjusted(12.256)).toBe('12.26');
    expect(formatAdjusted(100)).toBe('100');
    expect(formatAdjusted(30.1)).toBe('30.1');
    expect(formatAdjusted(-3.5)).toBe('-3.5');
    expect(formatAdjusted(-0.001)).toBe('0');
    expect(formatAdjusted(0.5, 3)).toBe('0.5');
    // other formats are untouched: rates and Player Rater values keep their fixed decimals, %ROST always has one decimal
    expect(formatStat('toiPerGame', 1200)).toBe('20:00');
    expect(formatStat('shootingPct', 0.1)).toBe('10.0%');
    expect(formatRating(1.2)).toBe('1.20');
    expect(formatRating(-0.5)).toBe('-0.50');
    expect(formatRostered(95)).toBe('95.0');
    expect(formatRostered(0.1)).toBe('0.1');
    expect(formatRostered(100)).toBe('100.0');
  });

  it('formats values by kind', () => {
    expect(formatAdjusted(12.3456)).toBe('12.35');
    // Per Game shows up to three decimals, every other benchmark up to two; trailing zeros are dropped (2026-12-03).
    expect([adjustedDecimals('per-game'), adjustedDecimals('league-max'), adjustedDecimals('roster-max'), adjustedDecimals('custom'), adjustedDecimals('player'), adjustedDecimals(undefined)]).toEqual([3, 2, 2, 2, 2, 2]);
    expect(formatAdjusted(8.8, 2)).toBe('8.8');
    expect(formatAdjusted(0, 2)).toBe('0');
    expect(formatAdjusted(22.4166, 2)).toBe('22.42');
    expect(formatAdjusted(0.875, 3)).toBe('0.875');
    expect(formatAdjusted(0.9, 3)).toBe('0.9');
    expect(formatAdjusted(0, 3)).toBe('0');
    expect(formatAdjusted(1.23456, 3)).toBe('1.235');
    expect(formatStat('shootingPct', 0.1534)).toBe('15.3%');
    expect(formatStat('faceoffWinPct', null)).toBe('—');
    expect(formatStat('toiPerGame', 1411.6)).toBe('23:32');
    expect(formatStat('toiPerGame', 605)).toBe('10:05');
    expect(formatStat('plusMinus', 4)).toBe('+4');
    expect(formatStat('plusMinus', -3)).toBe('−3');
    expect(formatStat('plusMinus', 0)).toBe('0');
    expect(formatStat('goals', 7)).toBe('7');
  });
});

describe('searchSkaters', () => {
  const pool = [s(1, 'Elias Pettersson', 20), s(2, 'Elias Pettersson', 22), s(3, 'Connor McDavid', 24), s(4, 'Connor Bedard', 15), s(5, 'Tim Stützle', 23)];
  it('matches word prefixes, accent-insensitively, most games first', () => {
    expect(searchSkaters('connor', pool, new Set()).map((x) => x.nhlId)).toEqual([3, 4]);
    expect(searchSkaters('mcd', pool, new Set()).map((x) => x.nhlId)).toEqual([3]);
    expect(searchSkaters('stutzle', pool, new Set()).map((x) => x.nhlId)).toEqual([5]);
    expect(searchSkaters('elias pet', pool, new Set()).map((x) => x.nhlId)).toEqual([2, 1]);
  });
  it('skips excluded ids and too-short queries', () => {
    expect(searchSkaters('connor', pool, new Set([3])).map((x) => x.nhlId)).toEqual([4]);
    expect(searchSkaters('c', pool, new Set())).toEqual([]);
    expect(searchSkaters('  ', pool, new Set())).toEqual([]);
  });
});

describe('My Players (Roster Evaluation) row order', () => {
  const r = (id: number, position: SkaterStatLine['position'], source: 'roster' | 'comparison', goals = 1, status = 'ok') =>
    ({ id, source, status, stats: status === 'ok' ? ({ nhlId: id, position, goals, plusMinus: goals } as SkaterStatLine) : undefined, adjusted: status === 'ok' ? { goals } : null }) as const;
  const roster = [r(1, 'C', 'roster', 5), r(2, 'L', 'roster', 9), r(3, 'D', 'roster', 2), r(4, 'C', 'roster', 0, 'unmatched'), r(5, 'D', 'roster', 7)];

  it('inserts comparison players by position: same position, else forward/defense group, else the end', () => {
    const cmps = [r(10, 'D', 'comparison', 3), r(11, 'R', 'comparison', 4), r(12, 'C', 'comparison', 8), r(13, 'C', 'comparison', 0, 'no-games')];
    expect(mergeComparisons(roster, cmps).map((x) => x.id)).toEqual([1, 12, 2, 11, 3, 5, 10, 4, 13]);
    expect(mergeComparisons([], [r(10, 'D', 'comparison')]).map((x) => x.id)).toEqual([10]);
    expect(roster.map((x) => x.id)).toEqual([1, 2, 3, 4, 5]); // input untouched
  });

  it('sorts roster and comparison players together, missing values and players without stats last', () => {
    const merged = mergeComparisons(roster, [r(10, 'D', 'comparison', 3), r(12, 'C', 'comparison', 8)]);
    expect(sortRows(merged, 'goals', 'desc', true).map((x) => x.id)).toEqual([2, 12, 5, 1, 10, 3, 4]);
    expect(sortRows(merged, 'goals', 'asc', true).map((x) => x.id)).toEqual([3, 10, 1, 5, 12, 2, 4]);
    expect(sortRows(merged, 'plusMinus', 'desc', false).map((x) => x.id)).toEqual([2, 12, 5, 1, 10, 3, 4]);
    // Regular-stat sorting reads the actual total (stats) instead of the normalized value (adjusted).
    const diverge = [
      { ...r(1, 'C', 'roster'), stats: { nhlId: 1, position: 'C', goals: 10 } as SkaterStatLine, adjusted: { goals: 5 } },
      { ...r(2, 'C', 'comparison'), stats: { nhlId: 2, position: 'C', goals: 4 } as SkaterStatLine, adjusted: { goals: 8 } },
    ];
    expect(sortRows(diverge, 'goals', 'desc', true).map((x) => x.id)).toEqual([2, 1]);
    expect(sortRows(diverge, 'goals', 'desc', false).map((x) => x.id)).toEqual([1, 2]);
  });
});

describe('League Settings categories in the tables', () => {
  it('shows only the selected scoring categories, never S% or FO%', () => {
    const all = STAT_GROUPS.find((g) => g.id === 'all')!.stats;
    expect(visibleStats(all, ['g', 'hit', 'pm'])).toEqual(['goals', 'hits', 'plusMinus']);
    expect(visibleStats(all, ['g', 'a', 'pts', 'ppp', 'shp', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'atoi'])).not.toContain('shootingPct');
    expect(availableGroups(['g'], true).map((g) => g.id)).toEqual(['all', 'scoring', 'research']);
    expect(availableGroups(['g'], false).map((g) => g.id)).toEqual(['all', 'scoring']);
  });
});

describe('rankMixed', () => {
  const rows = [
    { name: 'A', gamesPlayed: 10, v: 5 },
    { name: 'G', gamesPlayed: 30, v: 5 },
    { name: 'B', gamesPlayed: 20, v: 9 },
    { name: 'N', gamesPlayed: 40, v: null as number | null },
  ];
  it('orders by value, shares ties (more GP first), puts missing values last unranked', () => {
    const r = rankMixed(rows, (x) => x.v, 'desc');
    expect(r.map((x) => [x.name, x.rank])).toEqual([['B', 1], ['G', 2], ['A', 2], ['N', null]]);
    expect(rankMixed(rows, (x) => x.v, 'asc').map((x) => x.name)).toEqual(['G', 'A', 'B', 'N']);
  });
});

describe('Player Rater header sort values (Sort by)', () => {
  const vals = { pr: 22, pr7: 7, pr15: 15, pr30: 30, norm: 17, norm7: 6, norm15: 9, norm30: 13 };
  const rater = {
    of: (id: number | undefined) => (id === 1 ? vals : id === 2 ? { pr: 4, pr7: 1, pr15: 2, pr30: 3, norm: null, norm7: null, norm15: null, norm30: null } : undefined),
    rostered: (id: number | undefined) => (id === 1 ? 99 : null),
  };
  const keys = ['pr7', 'pr15', 'pr30', 'pr'] as const;

  it('Regular Stats sorts each column by its regular rating, Normalized Stats by its normalized rating', () => {
    expect(keys.map((k) => researchValue(rater, 1, k, false))).toEqual([7, 15, 30, 22]);
    expect(keys.map((k) => researchValue(rater, 1, k, true))).toEqual([6, 9, 13, 17]);
  });
  it('a player without a normalized rating (a goalie) falls back to the regular one; unknown players are null; %ROST ignores the basis', () => {
    expect(keys.map((k) => researchValue(rater, 2, k, true))).toEqual([1, 2, 3, 4]);
    expect(researchValue(rater, 9, 'pr', true)).toBeNull();
    expect([researchValue(rater, 1, 'rost', false), researchValue(rater, 1, 'rost', true)]).toEqual([99, 99]);
  });
  it('changing Sort by changes the order for every column, ascending and descending', () => {
    // Player 1 beats player 3 on the regular rating but loses on the normalized one.
    const r2 = { of: (id: number | undefined) => (id === 1 ? vals : id === 3 ? { pr: 20, pr7: 5, pr15: 14, pr30: 25, norm: 19, norm7: 8, norm15: 11, norm30: 14 } : undefined), rostered: () => null };
    const rows = [{ nhlId: 1, name: 'A', gamesPlayed: 10 }, { nhlId: 3, name: 'B', gamesPlayed: 10 }];
    const order = (k: (typeof keys)[number], normalized: boolean, dir: 'desc' | 'asc') => rankMixed(rows, (r) => researchValue(r2, r.nhlId, k, normalized), dir).map((r) => r.name).join('');
    const expected = { pr7: ['AB', 'BA'], pr15: ['AB', 'BA'], pr30: ['AB', 'BA'], pr: ['AB', 'BA'] };
    for (const k of keys) {
      const regDesc = order(k, false, 'desc');
      expect(regDesc).toBe(expected[k][0]);
      expect(order(k, false, 'asc')).toBe([...regDesc].reverse().join(''));
    }
    // Normalized: PR7 and PR15 flip (B higher), PR30 and PR flip back/forth per data.
    expect(order('pr7', true, 'desc')).toBe('BA');
    expect(order('pr15', true, 'desc')).toBe('BA');
    expect(order('pr30', true, 'desc')).toBe('BA');
    expect(order('pr', true, 'desc')).toBe('BA');
    expect(order('pr', true, 'asc')).toBe('AB');
  });
});

describe('the compare search leaves out only pinned players (rostered players stay searchable)', () => {
  const pool = [s(1, 'Connor McDavid', 30), s(2, 'Leon Draisaitl', 30), s(3, 'Connor Brown', 20)];
  const roster = new Set([1]); // McDavid is on the user's roster
  it('a rostered player is found, and the roster no longer shapes the exclusions', () => {
    expect(compareSearchExclude([])).toEqual(new Set());
    expect(searchSkaters('mcdavid', pool, compareSearchExclude([])).map((x) => x.nhlId)).toEqual([1]);
    expect(searchSkaters('connor', pool, compareSearchExclude([])).map((x) => x.nhlId)).toEqual([1, 3]);
    expect(roster.has(1)).toBe(true);
  });
  it('an already pinned player is not offered again, whether rostered or not', () => {
    expect(searchSkaters('connor', pool, compareSearchExclude([1])).map((x) => x.nhlId)).toEqual([3]);
    expect(searchSkaters('leon', pool, compareSearchExclude([2])).map((x) => x.nhlId)).toEqual([]);
  });
});

describe('searchPlayers (goalies in the Player Rankings search, 2026-12-01)', () => {
  const g = (nhlId: number, name: string, gamesPlayed: number) => ({ nhlId, name, gamesPlayed, team: 'TOR' });
  const pool = [s(1, 'Connor McDavid', 24), g(10, 'Connor Hellebuyck', 20), g(11, 'Jake Oettinger', 18), g(12, 'Joseph Woll', 5)];
  it('finds goalies and skaters in one pool, most games first', () => {
    expect(searchPlayers('connor', pool, new Set()).map((x) => x.nhlId)).toEqual([1, 10]);
    expect(searchPlayers('oett', pool, new Set()).map((x) => x.nhlId)).toEqual([11]);
  });
  it('skips pinned goalies like pinned skaters', () => {
    expect(searchPlayers('jo', pool, new Set()).map((x) => x.nhlId)).toEqual([12]);
    expect(searchPlayers('jo', pool, new Set([12]))).toEqual([]);
    expect(searchPlayers('connor', pool, new Set([1, 10]))).toEqual([]);
  });
  it('keeps the skater-only search unchanged', () => {
    expect(searchSkaters('connor', [s(1, 'Connor McDavid', 24)], new Set()).map((x) => x.nhlId)).toEqual([1]);
  });
});

describe('goalieLookup', () => {
  const dir = new Map([[1, { name: 'Directory Goalie', team: 'DAL' }]]);
  const names = { 'nhl-1': ['Other Name', 'XXX'] as const, 'nhl-2': ['Callup Goalie', 'BOS'] as const };
  it('the player directory wins; the Player Rater names fill in the goalies it lacks; nobody else is named', () => {
    const look = goalieLookup(dir, names);
    expect(look(1)).toEqual({ name: 'Directory Goalie', team: 'DAL' });
    expect(look(2)).toEqual({ name: 'Callup Goalie', team: 'BOS' });
    expect(look(3)).toBeUndefined();
    expect(goalieLookup(dir, undefined)(2)).toBeUndefined();
  });
});

describe('researchValue: POS RK', () => {
  const inputs = (v: Record<string, number>) => Object.entries(v).map(([id, value]) => ({ id, kind: 'skater' as const, positions: id === 'x' ? (['C', 'LW'] as const) : id.startsWith('lw') ? (['LW'] as const) : (['C'] as const), value }));
  const reg = positionRanks(inputs({ x: 5, c1: 9, c2: 8, lw1: 7 })); // x: C 3, LW 2
  const norm = positionRanks(inputs({ x: 9, c1: 6, c2: 5, lw1: 2 })); // x: C 1, LW 1
  const rater = { posRank: (id: number | undefined, period?: 'pr' | 'norm') => (id === 1 ? (period === 'norm' ? norm : reg).get('x') : undefined), of: () => undefined, rostered: () => null } as unknown as Parameters<typeof researchValue>[0];
  it('All positions sorts by the overall Player Rater order (negated so ascending = best first)', () => {
    const r = { ...rater, of: (id: number) => (id === 1 ? { pr: 12 } : id === 2 ? { pr: 30 } : undefined) } as unknown as Parameters<typeof researchValue>[0];
    expect(researchValue(r, 1, 'posrk', false, ['C', 'LW'])).toBe(-12);
    expect(researchValue(r, 1, 'posrk', true, ['C', 'LW'])).toBe(-12);
    expect(researchValue(r, 2, 'posrk', false, ['C'])).toBe(-30);
    expect(researchValue(r, 3, 'posrk', false, ['C'])).toBeNull();
  });
  it('a position view sorts by that position\'s rank, even when not first listed', () => {
    expect(researchValue(rater, 1, 'posrk', false, ['C', 'LW'], 'LW')).toBe(2);
    expect(researchValue(rater, 1, 'posrk', false, ['C', 'LW'], 'C')).toBe(3);
  });
  it('position view: regular rank under Regular, normalized rank under Normalized', () => {
    expect(researchValue(rater, 1, 'posrk', false, ['C', 'LW'], 'C', 'regular')).toBe(3);
    expect(researchValue(rater, 1, 'posrk', true, ['C', 'LW'], 'C', 'normalized')).toBe(1);
    expect(researchValue(rater, 1, 'posrk', true, ['C', 'LW'], 'LW', 'normalized')).toBe(1);
  });
  it('eligibleAt: multi-position players are in every eligible filter', () => {
    expect(eligibleAt(['LW', 'RW'], 'L')).toBe(true);
    expect(eligibleAt(['LW', 'RW'], 'R')).toBe(true);
    expect(eligibleAt(['LW', 'RW'], 'C')).toBe(false);
    expect(eligibleAt(['D'], 'all')).toBe(true);
  });
  it('has no value without a rank (sorted last)', () => {
    expect(researchValue(rater, 2, 'posrk', true, ['C'], 'C', 'normalized')).toBeNull();
  });
});

describe('stat group order (2026-12-07)', () => {
  it('All is first, like the position selector, and the other groups keep their order', () => {
    expect(availableGroups(['g', 'hit', 'pm'], true).map((g) => [g.id, g.label])).toEqual([['all', 'All'], ['scoring', 'Scoring'], ['peripherals', 'Peripherals'], ['rates', 'Rates'], ['research', 'Research']]);
  });
});
