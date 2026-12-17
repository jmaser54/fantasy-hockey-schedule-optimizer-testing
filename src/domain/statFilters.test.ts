import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import type { Benchmark, StatKey } from './evaluator.ts';
import type { GoalieCategory } from './scoring.ts';
import {
  activeConditions, conditionText, filterMeasure, filterMetrics, matchesRowFilters, measureFromKey, measureKey, measureSentence, meetsCondition, metricIn, newCondition, parseThreshold,
  reconcileConditions, removalReason, rowFiltersEmpty, unitLabel, type ConditionOperator, type FilterContext, type FilterMeasure, type FilterSubject, type RowFilters,
} from './statFilters.ts';

const line = (over: Partial<SkaterStatLine> = {}): SkaterStatLine => ({
  nhlId: 1, name: 'Skater', teams: ['SEA'], position: 'C', gamesPlayed: 20, goals: 8, assists: 12, points: 20, plusMinus: -3, penaltyMinutes: 10, ppPoints: 5, shPoints: 0,
  shots: 50, hits: 30, blockedShots: 12, faceoffWins: 100, shootingPct: 0.16, faceoffWinPct: 0.52, toiPerGame: 1200, ...over,
});
const skater = (over: Partial<SkaterStatLine> = {}, teams = ['SEA']): FilterSubject => { const l = line(over); return { gamesPlayed: l.gamesPlayed, skater: l, teams }; };
const goalie: FilterSubject = { gamesPlayed: 30, goalie: { gp: 30, gs: 29, w: 18, l: 9, otl: 3, so: 2, sv: 800, ga: 70, gaa: 2.41, svpct: 0.9195 }, teams: ['VAN'] };
const noGames: FilterSubject = { gamesPlayed: 0, teams: ['SEA'] };

// The app's default League Settings: G, A, PPP, SHP, SOG, HIT, BLK and W, SV%, GAA, SO (scoring.ts), as `visibleStats` turns them into columns.
const DEFAULT_SKATER: StatKey[] = ['goals', 'assists', 'ppPoints', 'shPoints', 'shots', 'hits', 'blockedShots'];
const DEFAULT_GOALIE: GoalieCategory[] = ['w', 'svpct', 'gaa', 'so'];
const ACTUAL: FilterMeasure = { kind: 'actual', benchmark: 'regular' };
const PER_GAME: FilterMeasure = { kind: 'per-game' };
const ctx = (measure: FilterMeasure = ACTUAL, skaterStats: StatKey[] = [...DEFAULT_SKATER, 'plusMinus'], goalieCategories: GoalieCategory[] = DEFAULT_GOALIE): FilterContext => ({ measure, skaterStats, goalieCategories });
const cond = (m: string, op: ConditionOperator, v: string, measure?: FilterMeasure) => newCondition(m, op, v, measure ? measureKey(measure) : undefined);
const f = (conds: [string, ConditionOperator, string][], team: string | null = null, measure: FilterMeasure = ACTUAL): RowFilters => ({ team, conditions: conds.map(([m, op, v]) => cond(m, op, v, measure)) });

const bm = (basis: 'league-max' | 'roster-max' | 'per-game' | 'per-60' | 'full-season' | 'player' | 'custom', gamesPlayed = 40): Benchmark => ({ available: true, gamesPlayed, basis, choice: { kind: 'league-max' } });

describe('the table measurement a filter follows (owner requirement 2026-12-17)', () => {
  it('follows Sort by and the benchmark; an Actuals benchmark has totals only; unknown while loading', () => {
    expect(filterMeasure(undefined, 'normalized')).toBeNull();
    expect(filterMeasure(bm('per-game', 1), 'actual')).toEqual({ kind: 'actual', benchmark: 'regular' });
    expect(filterMeasure(bm('per-game', 1), 'normalized')).toEqual({ kind: 'per-game' });
    expect(filterMeasure(bm('per-60'), 'normalized')).toEqual({ kind: 'per-60' });
    expect(filterMeasure(bm('league-max', 34), 'normalized')).toEqual({ kind: 'scaled', gamesPlayed: 34 });
    expect(filterMeasure(bm('roster-max', 31), 'normalized')).toEqual({ kind: 'scaled', gamesPlayed: 31 });
    expect(filterMeasure(bm('custom', 82), 'normalized')).toEqual({ kind: 'scaled', gamesPlayed: 82 });
    // Actuals (None / a completed season's full season) has no normalized values: Sort by does not matter.
    expect(filterMeasure(bm('full-season'), 'normalized')).toEqual({ kind: 'actual', benchmark: 'actuals' });
    expect(filterMeasure(bm('full-season'), 'actual')).toEqual({ kind: 'actual', benchmark: 'actuals' });
    expect(filterMeasure({ available: false, choice: { kind: 'player', nhlId: 9 }, reason: 'player-has-no-stats' }, 'normalized')).toEqual({ kind: 'unavailable' });
    expect(filterMeasure({ available: false, choice: { kind: 'player', nhlId: 9 }, reason: 'player-has-no-stats' }, 'actual')).toEqual({ kind: 'actual', benchmark: 'regular' });
  });
  it('totals under Regular and Actuals share units; the normalized measurements, and a different benchmark GP, do not', () => {
    expect(measureKey({ kind: 'actual', benchmark: 'regular' })).toBe(measureKey({ kind: 'actual', benchmark: 'actuals' }));
    const keys = [ACTUAL, PER_GAME, { kind: 'per-60' }, { kind: 'scaled', gamesPlayed: 34 }, { kind: 'scaled', gamesPlayed: 82 }].map((m) => measureKey(m as FilterMeasure));
    expect(new Set(keys).size).toBe(5);
    for (const m of [ACTUAL, PER_GAME, { kind: 'per-60' }, { kind: 'scaled', gamesPlayed: 34 }, { kind: 'unavailable' }] as FilterMeasure[]) expect(measureKey(measureFromKey(measureKey(m)))).toBe(measureKey(m));
    expect(measureFromKey(undefined)).toEqual(ACTUAL);
  });
  it('says what the conditions compare against', () => {
    expect(measureSentence(PER_GAME)).toBe('Counting stats filter on per-game values (Sort by: Normalized).');
    expect(measureSentence({ kind: 'scaled', gamesPlayed: 34 })).toMatch(/normalized to 34 GP/);
    expect(measureSentence(ACTUAL)).toMatch(/regular totals \(Sort by: Regular\)/);
    expect(measureSentence({ kind: 'actual', benchmark: 'actuals' })).toBe('Counting stats filter on actual totals.');
  });
});

describe('the statistics on offer', () => {
  it('each statistic once (no total / per-game duplicates), GP and TOI always, only the League Settings categories, no S% / FO%', () => {
    const ids = filterMetrics(ctx()).map((m) => m.id);
    expect(ids).toEqual(['gp', 'toiPerGame', 'goals', 'assists', 'ppPoints', 'shPoints', 'shots', 'hits', 'blockedShots', 'plusMinus', 'g:w', 'g:svpct', 'g:gaa', 'g:so']);
    expect(ids.some((id) => id.includes('/'))).toBe(false);
    expect(new Set(ids).size).toBe(ids.length);
    expect(filterMetrics(ctx()).find((m) => m.id === 'goals')!.label).toBe('Goals');
  });
  it('skater categories follow League Settings: deselected ones are not offered, newly selected ones are; ATOI does not add a second TOI', () => {
    const ids = filterMetrics(ctx(ACTUAL, ['points', 'faceoffWins', 'faceoffLosses', 'toiPerGame'], [])).map((m) => m.id);
    expect(ids).toEqual(['gp', 'toiPerGame', 'points', 'faceoffWins', 'faceoffLosses']);
    expect(metricIn(ctx(ACTUAL, ['points']), 'goals')).toBeUndefined();
  });
  it('goalie categories follow League Settings, in League Settings order', () => {
    const ids = filterMetrics(ctx(ACTUAL, [], ['so', 'gs', 'l', 'ga'])).map((m) => m.id);
    expect(ids).toEqual(['gp', 'toiPerGame', 'g:gs', 'g:l', 'g:ga', 'g:so']);
    expect(metricIn(ctx(ACTUAL, [], ['so']), 'g:w')).toBeUndefined();
  });
  it('the unit beside the number follows the measurement for counting stats only', () => {
    const m = (id: string) => metricIn(ctx(), id)!;
    expect(unitLabel(m('goals'), ACTUAL)).toBe('');
    expect(unitLabel(m('goals'), PER_GAME)).toBe('/GP');
    expect(unitLabel(m('goals'), { kind: 'per-60' })).toBe('/60');
    expect(unitLabel(m('goals'), { kind: 'scaled', gamesPlayed: 34 })).toBe('/34 GP');
    expect(unitLabel(m('plusMinus'), PER_GAME)).toBe('');
    expect(unitLabel(m('toiPerGame'), PER_GAME)).toBe('min');
    expect(unitLabel(m('g:svpct'), PER_GAME)).toBe('%');
    expect(unitLabel(m('gp'), { kind: 'scaled', gamesPlayed: 34 })).toBe('');
  });
});

describe('regular versus normalized filtering', () => {
  // 8 goals in 20 GP, 20:00 TOI: 0.4 per game, 1.2 per 60, 13.6 normalized to 34 GP.
  it('one Goals condition means totals, per game, per 60 or normalized GP as the table does', () => {
    expect(meetsCondition(skater(), cond('goals', 'gte', '8', ACTUAL), ctx(ACTUAL))).toBe(true);
    expect(meetsCondition(skater(), cond('goals', 'gt', '8', ACTUAL), ctx(ACTUAL))).toBe(false);
    expect(meetsCondition(skater(), cond('goals', 'gte', '0.4', PER_GAME), ctx(PER_GAME))).toBe(true);
    expect(meetsCondition(skater(), cond('goals', 'gt', '0.4', PER_GAME), ctx(PER_GAME))).toBe(false);
    expect(meetsCondition(skater(), cond('goals', 'eq', '0.4', PER_GAME), ctx(PER_GAME))).toBe(true);
    const p60: FilterMeasure = { kind: 'per-60' };
    expect(meetsCondition(skater(), cond('goals', 'eq', '1.2', p60), ctx(p60))).toBe(true);
    const n34: FilterMeasure = { kind: 'scaled', gamesPlayed: 34 };
    expect(meetsCondition(skater(), cond('goals', 'eq', '13.6', n34), ctx(n34))).toBe(true);
    expect(meetsCondition(skater(), cond('goals', 'gt', '13', n34), ctx(n34))).toBe(true);
    // A window line (fewer games) gives its own rate: 3 goals in 4 games = 0.75.
    expect(matchesRowFilters(skater({ gamesPlayed: 4, goals: 3 }), f([['goals', 'gt', '0.7'], ['gp', 'lte', '4']], null, PER_GAME), ctx(PER_GAME))).toBe(true);
  });
  it('per game compares at the table’s three decimals; normalized GP at two', () => {
    // 1 goal in 3 GP = 0.333…
    expect(meetsCondition(skater({ gamesPlayed: 3, goals: 1 }), cond('goals', 'eq', '0.333', PER_GAME), ctx(PER_GAME))).toBe(true);
    // 1 goal in 3 GP normalized to 10 GP = 3.333…
    const n10: FilterMeasure = { kind: 'scaled', gamesPlayed: 10 };
    expect(meetsCondition(skater({ gamesPlayed: 3, goals: 1 }), cond('goals', 'eq', '3.33', n10), ctx(n10))).toBe(true);
  });
  it('GP, TOI, plus/minus and goalie stats are as reported under every measurement', () => {
    for (const m of [ACTUAL, PER_GAME, { kind: 'per-60' }, { kind: 'scaled', gamesPlayed: 34 }] as FilterMeasure[]) {
      const c = ctx(m);
      expect(meetsCondition(skater(), cond('gp', 'eq', '20', m), c)).toBe(true);
      expect(meetsCondition(skater(), cond('toiPerGame', 'eq', '20', m), c)).toBe(true);
      expect(meetsCondition(skater(), cond('plusMinus', 'eq', '-3', m), c)).toBe(true);
      expect(meetsCondition(goalie, cond('g:w', 'eq', '18', m), c)).toBe(true);
      expect(meetsCondition(goalie, cond('g:svpct', 'gte', '91.9', m), c)).toBe(true);
      expect(meetsCondition(goalie, cond('g:gaa', 'lt', '2.5', m), c)).toBe(true);
    }
  });
  it('no normalized values (no usable benchmark): a counting-stat condition matches nobody; GP still works', () => {
    const none: FilterMeasure = { kind: 'unavailable' };
    expect(meetsCondition(skater(), cond('goals', 'gte', '0', none), ctx(none))).toBe(false);
    expect(meetsCondition(skater(), cond('gp', 'gte', '1', none), ctx(none))).toBe(true);
  });
  it('a condition written for another measurement is not applied (never an old threshold in new units)', () => {
    const goals30 = cond('goals', 'gte', '30', ACTUAL);
    // Under per game, "Goals ≥ 30" would hide everyone; it is inactive instead, so the row passes and the condition is not counted.
    expect(activeConditions([goals30], ctx(PER_GAME))).toHaveLength(0);
    expect(meetsCondition(skater(), goals30, ctx(PER_GAME))).toBe(true);
    expect(rowFiltersEmpty({ team: null, conditions: [goals30] }, ctx(PER_GAME))).toBe(true);
    expect(activeConditions([goals30], ctx({ kind: 'actual', benchmark: 'actuals' }))).toHaveLength(1);
  });
});

describe('reconciling conditions when a main-page setting changes', () => {
  it('Goals ≥ 30 is removed when the table moves to per game; GP, TOI, +/- and goalie conditions stay', () => {
    const conds = [cond('gp', 'gte', '10', ACTUAL), cond('goals', 'gte', '30', ACTUAL), cond('toiPerGame', 'gt', '18', ACTUAL), cond('plusMinus', 'gt', '0', ACTUAL), cond('g:w', 'gte', '10', ACTUAL)];
    const r = reconcileConditions(conds, ctx(PER_GAME));
    expect(r.changed).toBe(true);
    expect(r.removed.map((c) => c.metric)).toEqual(['goals']);
    expect(r.conditions.map((c) => c.metric)).toEqual(['gp', 'toiPerGame', 'plusMinus', 'g:w']);
    expect(r.conditions.map((c) => c.id)).toEqual([0, 2, 3, 4].map((i) => conds[i]!.id));
  });
  it('says why a condition was removed: a category no longer in League Settings, or a new measurement', () => {
    const noHits = ctx(PER_GAME, ['goals'], ['w']);
    expect(removalReason(cond('hits', 'gte', '50', ACTUAL), noHits)).toEqual({ reason: 'category', label: 'Hits' });
    expect(removalReason(cond('g:so', 'gte', '1'), noHits)).toEqual({ reason: 'category', label: 'Shutouts' });
    expect(removalReason(cond('goals', 'gte', '30', ACTUAL), noHits)).toEqual({ reason: 'measure', label: 'Goals' });
  });
  it('Regular to Normalized and back, and a different benchmark GP, are incompatible for counting stats', () => {
    const n34: FilterMeasure = { kind: 'scaled', gamesPlayed: 34 };
    expect(reconcileConditions([cond('goals', 'gte', '10', n34)], ctx(ACTUAL)).removed).toHaveLength(1);
    expect(reconcileConditions([cond('goals', 'gte', '10', ACTUAL)], ctx(n34)).removed).toHaveLength(1);
    expect(reconcileConditions([cond('goals', 'gte', '10', n34)], ctx({ kind: 'scaled', gamesPlayed: 7 })).removed).toHaveLength(1);
    expect(reconcileConditions([cond('goals', 'gte', '0.5', PER_GAME)], ctx({ kind: 'per-60' })).removed).toHaveLength(1);
  });
  it('season or window changes keep conditions whose units still hold (totals stay totals, per game stays per game)', () => {
    const conds = [cond('goals', 'gte', '10', ACTUAL), cond('gp', 'gte', '5', ACTUAL)];
    // Regular totals in a completed season under Actuals, or a window under any benchmark with Sort by Regular: same units.
    expect(reconcileConditions(conds, ctx({ kind: 'actual', benchmark: 'actuals' })).changed).toBe(false);
    expect(reconcileConditions(conds, ctx(ACTUAL)).changed).toBe(false);
    expect(reconcileConditions([cond('goals', 'gte', '0.5', PER_GAME)], ctx(PER_GAME)).changed).toBe(false);
    // ...and the kept condition is re-evaluated on the new rows: 3 goals in a 4-game window is not ≥ 10.
    expect(matchesRowFilters(skater({ gamesPlayed: 4, goals: 3 }), { team: null, conditions: conds }, ctx(ACTUAL))).toBe(false);
    expect(matchesRowFilters(skater({ gamesPlayed: 40, goals: 12 }), { team: null, conditions: conds }, ctx(ACTUAL))).toBe(true);
  });
  it('a League Settings category that is no longer selected drops its condition; others stay', () => {
    const conds = [cond('goals', 'gte', '10', ACTUAL), cond('hits', 'gte', '50', ACTUAL), cond('g:so', 'gte', '1', ACTUAL), cond('g:w', 'gte', '1', ACTUAL)];
    const r = reconcileConditions(conds, ctx(ACTUAL, ['goals'], ['w']));
    expect(r.removed.map((c) => c.metric)).toEqual(['hits', 'g:so']);
    expect(r.conditions.map((c) => c.metric)).toEqual(['goals', 'g:w']);
  });
  it('a condition without a number yet is kept and re-pointed (nothing to lose), not reported', () => {
    const r = reconcileConditions([cond('goals', 'gte', '', ACTUAL), cond('hits', 'gte', '', ACTUAL)], ctx(PER_GAME, ['goals']));
    expect(r.removed).toHaveLength(0);
    expect(r.conditions.map((c) => [c.metric, c.measure])).toEqual([['goals', 'per-game'], ['gp', 'per-game']]);
  });
  it('nothing changes when nothing is incompatible', () => {
    const conds = [cond('gp', 'gte', '10', ACTUAL)];
    const r = reconcileConditions(conds, ctx(PER_GAME));
    expect(r.changed).toBe(false);
    expect(r.conditions).toEqual(conds);
  });
});

describe('statistical filter conditions', () => {
  it('GP minimum and maximum, alone and together (AND)', () => {
    const c = ctx();
    expect(matchesRowFilters(skater(), f([['gp', 'gt', '4']]), c)).toBe(true);
    expect(matchesRowFilters(skater(), f([['gp', 'lt', '20']]), c)).toBe(false);
    expect(matchesRowFilters(skater(), f([['gp', 'lte', '20']]), c)).toBe(true);
    expect(matchesRowFilters(skater({ gamesPlayed: 10 }), f([['gp', 'gt', '4'], ['gp', 'lt', '20']]), c)).toBe(true);
    expect(matchesRowFilters(skater({ gamesPlayed: 3 }), f([['gp', 'gt', '4'], ['gp', 'lt', '20']]), c)).toBe(false);
    expect(matchesRowFilters(goalie, f([['gp', 'gte', '30']]), c)).toBe(true);
  });
  it('several conditions combine with AND; removing one widens the result', () => {
    const c = ctx(PER_GAME);
    const conds = f([['goals', 'gte', '0.3'], ['shots', 'gte', '3'], ['gp', 'gte', '10']], null, PER_GAME).conditions;
    // 0.4 G/GP, 2.5 SOG/GP, 20 GP: fails only the shots condition.
    expect(matchesRowFilters(skater(), { team: null, conditions: conds }, c)).toBe(false);
    expect(matchesRowFilters(skater(), { team: null, conditions: conds.filter((x) => x.metric !== 'shots') }, c)).toBe(true);
  });
  it('TOI in minutes, percentages in percent', () => {
    const c = ctx();
    expect(matchesRowFilters(skater({ toiPerGame: 1395 }), f([['toiPerGame', 'gt', '23']]), c)).toBe(true);
    expect(matchesRowFilters(skater({ toiPerGame: 1395 }), f([['toiPerGame', 'gt', '23.5']]), c)).toBe(false);
    expect(conditionText(cond('toiPerGame', 'gt', '23'), ACTUAL)).toBe('TOI > 23 min');
    expect(conditionText(cond('g:svpct', 'gte', '91'), PER_GAME)).toBe('SV% ≥ 91%');
  });
  it('chip text carries the measurement', () => {
    expect(conditionText(cond('goals', 'gte', '30'), ACTUAL)).toBe('G ≥ 30');
    expect(conditionText(cond('goals', 'gte', '0.4'), PER_GAME)).toBe('G/GP ≥ 0.4');
    expect(conditionText(cond('goals', 'gte', '1.2'), { kind: 'per-60' })).toBe('G/60 ≥ 1.2');
    expect(conditionText(cond('goals', 'gte', '30'), { kind: 'scaled', gamesPlayed: 82 })).toBe('G ≥ 30 (82 GP)');
    expect(conditionText(cond('gp', 'lt', '20'), PER_GAME)).toBe('GP < 20');
    // A statistic no longer on offer still has a name (for the "removed" notice).
    expect(conditionText(cond('faceoffLosses', 'gt', '5'), ACTUAL)).toBe('FOL > 5');
  });
  it('a row without the statistic never matches it (goalies on skater stats, skaters on goalie stats, missing category numbers, no games)', () => {
    const c = ctx(ACTUAL, ['goals', 'ppAssists']);
    expect(matchesRowFilters(goalie, f([['goals', 'gte', '0']]), c)).toBe(false);
    expect(matchesRowFilters(skater(), f([['g:w', 'gte', '0']]), c)).toBe(false);
    expect(matchesRowFilters(skater({ ppAssists: null }), f([['ppAssists', 'gte', '0']]), c)).toBe(false);
    expect(matchesRowFilters(noGames, f([['gp', 'gte', '0']]), c)).toBe(true);
    expect(matchesRowFilters(noGames, f([['gp', 'gte', '1']]), c)).toBe(false);
    expect(matchesRowFilters(noGames, f([['goals', 'lt', '1']], null, PER_GAME), ctx(PER_GAME))).toBe(false);
  });
  it('team filter is independent of the conditions and of the measurement', () => {
    for (const m of [ACTUAL, PER_GAME]) {
      const c = ctx(m);
      expect(matchesRowFilters(skater(), f([], 'SEA', m), c)).toBe(true);
      expect(matchesRowFilters(skater(), f([], 'VAN', m), c)).toBe(false);
      expect(matchesRowFilters(skater({}, ['VAN', 'SEA']), f([], 'VAN', m), c)).toBe(true);
      expect(matchesRowFilters(skater({ gamesPlayed: 2 }), f([['gp', 'gt', '4']], 'SEA', m), c)).toBe(false);
      expect(matchesRowFilters(goalie, f([], 'VAN', m), c)).toBe(true);
    }
  });
  it('a condition with no valid number yet is shown but not applied', () => {
    for (const v of ['', ' ', '-', '1.2.3', 'abc']) {
      expect(parseThreshold(v)).toBeNull();
      expect(meetsCondition(noGames, cond('gp', 'gt', v), ctx())).toBe(true);
    }
    expect(parseThreshold('-3')).toBe(-3);
    expect(parseThreshold('0,4')).toBe(0.4);
    expect(parseThreshold('.5')).toBe(0.5);
    expect(activeConditions([cond('gp', 'gt', ''), cond('gp', 'gt', '4')], ctx())).toHaveLength(1);
    expect(rowFiltersEmpty({ team: null, conditions: [cond('gp', 'gt', '')] }, ctx())).toBe(true);
    expect(rowFiltersEmpty({ team: 'SEA', conditions: [] }, ctx())).toBe(false);
  });
});
