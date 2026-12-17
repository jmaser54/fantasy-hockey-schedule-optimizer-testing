import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import { STAT_DEFINITIONS } from './evaluator.ts';
import { activeConditions, conditionText, FILTER_METRICS, matchesRowFilters, meetsCondition, metricById, newCondition, parseThreshold, rowFiltersEmpty, type FilterSubject, type RowFilters } from './statFilters.ts';

const line = (over: Partial<SkaterStatLine> = {}): SkaterStatLine => ({
  nhlId: 1, name: 'Skater', teams: ['SEA'], position: 'C', gamesPlayed: 20, goals: 8, assists: 12, points: 20, plusMinus: -3, penaltyMinutes: 10, ppPoints: 5, shPoints: 0,
  shots: 50, hits: 30, blockedShots: 12, faceoffWins: 100, shootingPct: 0.16, faceoffWinPct: 0.52, toiPerGame: 1395, ...over,
});
const skater = (over: Partial<SkaterStatLine> = {}, teams = ['SEA']): FilterSubject => { const l = line(over); return { gamesPlayed: l.gamesPlayed, skater: l, teams }; };
const goalie: FilterSubject = { gamesPlayed: 30, goalie: { gp: 30, w: 18, l: 9, otl: 3, so: 2, sv: 800, ga: 70, gaa: 2.41, svpct: 0.9195 }, teams: ['VAN'] };
const noGames: FilterSubject = { gamesPlayed: 0, teams: ['SEA'] };
const f = (conds: [string, 'gt' | 'gte' | 'lt' | 'lte' | 'eq', string][], team: string | null = null): RowFilters => ({ team, conditions: conds.map(([m, op, v]) => newCondition(m, op, v)) });

describe('statistical filter conditions (2026-12-17)', () => {
  it('offers every statistic the evaluator defines, totals and per-game forms kept distinct', () => {
    for (const d of STAT_DEFINITIONS) expect(metricById(d.key === 'gamesPlayed' ? 'gp' : d.key)).toBeDefined();
    expect(metricById('goals')!.basis).toBe('total');
    expect(metricById('goals/gp')!.basis).toBe('per-game');
    // Rates and averages have no total/per-game pair: S% and FO% are percentages, TOI is already per game.
    expect(metricById('shootingPct/gp')).toBeUndefined();
    expect(metricById('toiPerGame/gp')).toBeUndefined();
    expect(metricById('plusMinus/gp')).toBeUndefined();
    expect(new Set(FILTER_METRICS.map((m) => m.id)).size).toBe(FILTER_METRICS.length);
  });
  it('GP minimum and maximum, alone and together (AND)', () => {
    expect(matchesRowFilters(skater(), f([['gp', 'gt', '4']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['gp', 'lt', '20']]))).toBe(false);
    expect(matchesRowFilters(skater(), f([['gp', 'lte', '20']]))).toBe(true);
    expect(matchesRowFilters(skater({ gamesPlayed: 10 }), f([['gp', 'gt', '4'], ['gp', 'lt', '20']]))).toBe(true);
    expect(matchesRowFilters(skater({ gamesPlayed: 3 }), f([['gp', 'gt', '4'], ['gp', 'lt', '20']]))).toBe(false);
    expect(matchesRowFilters(goalie, f([['gp', 'gte', '30']]))).toBe(true);
  });
  it('per-game rates are total / GP of the same lines; totals stay totals', () => {
    // 8 goals in 20 GP = 0.40 per game.
    expect(matchesRowFilters(skater(), f([['goals/gp', 'gte', '0.4']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['goals/gp', 'gt', '0.4']]))).toBe(false);
    expect(matchesRowFilters(skater(), f([['goals/gp', 'eq', '0.4']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['goals', 'eq', '8']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['goals', 'gt', '0.4']]))).toBe(true);
    // Shots per game 2.5.
    expect(matchesRowFilters(skater(), f([['shots/gp', 'gt', '2']]))).toBe(true);
    // A window line (fewer games) gives its own rate: 3 goals in 4 games = 0.75.
    expect(matchesRowFilters(skater({ gamesPlayed: 4, goals: 3 }), f([['goals/gp', 'gt', '0.7'], ['gp', 'lte', '4']]))).toBe(true);
  });
  it('units: TOI in minutes, percentages in percent', () => {
    // 1395 s = 23.25 min.
    expect(matchesRowFilters(skater(), f([['toiPerGame', 'gt', '23']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['toiPerGame', 'gt', '23.5']]))).toBe(false);
    expect(matchesRowFilters(skater(), f([['shootingPct', 'gte', '16']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['shootingPct', 'gt', '0.5']]))).toBe(true);
    expect(matchesRowFilters(goalie, f([['g:svpct', 'gte', '91.9']]))).toBe(true);
    expect(matchesRowFilters(goalie, f([['g:gaa', 'lt', '2.5']]))).toBe(true);
    expect(conditionText(newCondition('toiPerGame', 'gt', '23'))).toBe('TOI > 23 min');
    expect(conditionText(newCondition('goals/gp', 'gte', '0.4'))).toBe('G/GP ≥ 0.4');
    expect(conditionText(newCondition('gp', 'lt', '20'))).toBe('GP < 20');
  });
  it('a row without the statistic never matches it (goalies on skater stats, skaters on goalie stats, missing category numbers, no games)', () => {
    expect(matchesRowFilters(goalie, f([['goals', 'gte', '0']]))).toBe(false);
    expect(matchesRowFilters(skater(), f([['g:w', 'gte', '0']]))).toBe(false);
    expect(matchesRowFilters(skater({ ppAssists: null }), f([['ppAssists', 'gte', '0']]))).toBe(false);
    expect(matchesRowFilters(skater({ shootingPct: null }), f([['shootingPct', 'lt', '100']]))).toBe(false);
    // A player without games counts as 0 GP (as Min GP did) and has no other statistic.
    expect(matchesRowFilters(noGames, f([['gp', 'gte', '0']]))).toBe(true);
    expect(matchesRowFilters(noGames, f([['gp', 'gte', '1']]))).toBe(false);
    expect(matchesRowFilters(noGames, f([['goals/gp', 'lt', '1']]))).toBe(false);
  });
  it('team filter: by team id, combined with conditions; a traded player in a past season matches each of his teams', () => {
    expect(matchesRowFilters(skater(), f([], 'SEA'))).toBe(true);
    expect(matchesRowFilters(skater(), f([], 'VAN'))).toBe(false);
    expect(matchesRowFilters(skater({}, ['VAN', 'SEA']), f([], 'VAN'))).toBe(true);
    expect(matchesRowFilters(skater(), f([['gp', 'gt', '4']], 'SEA'))).toBe(true);
    expect(matchesRowFilters(skater({ gamesPlayed: 2 }), f([['gp', 'gt', '4']], 'SEA'))).toBe(false);
    expect(matchesRowFilters(goalie, f([], 'VAN'))).toBe(true);
  });
  it('a condition with no valid number yet is shown but not applied', () => {
    for (const v of ['', ' ', '-', '1.2.3', 'abc']) {
      expect(parseThreshold(v)).toBeNull();
      expect(meetsCondition(noGames, newCondition('gp', 'gt', v))).toBe(true);
    }
    expect(parseThreshold('-3')).toBe(-3);
    expect(parseThreshold('0,4')).toBe(0.4);
    expect(parseThreshold('.5')).toBe(0.5);
    const conds = [newCondition('gp', 'gt', ''), newCondition('gp', 'gt', '4')];
    expect(activeConditions(conds)).toHaveLength(1);
    expect(rowFiltersEmpty({ team: null, conditions: [newCondition('gp', 'gt', '')] })).toBe(true);
    expect(rowFiltersEmpty({ team: 'SEA', conditions: [] })).toBe(false);
  });
  it('plus/minus can be negative', () => {
    expect(matchesRowFilters(skater(), f([['plusMinus', 'lt', '0']]))).toBe(true);
    expect(matchesRowFilters(skater(), f([['plusMinus', 'eq', '-3']]))).toBe(true);
  });
});
