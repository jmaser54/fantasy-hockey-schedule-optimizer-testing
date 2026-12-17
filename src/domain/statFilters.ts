/**
 * Stats Normalizer filters (2026-12-17): statistical conditions and the NHL team filter shared by My Players and Player Rankings.
 * Pure and UI-independent. A condition tests one metric of a player's ACTUAL statistics for the selected season or window (never a
 * benchmark-normalized value), so a season total, a per-game rate and a percentage are always different metrics with their own units.
 * The metric list is built from the evaluator's stat definitions, so a statistic added there is offered here without extra code.
 */
import type { SkaterStatLine } from '../data/format.ts';
import { STAT_DEFINITIONS, type StatKey } from './evaluator.ts';

export type ConditionOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
export const CONDITION_OPERATORS: { id: ConditionOperator; label: string; words: string }[] = [
  { id: 'gt', label: '>', words: 'greater than' },
  { id: 'gte', label: '≥', words: 'at least' },
  { id: 'lt', label: '<', words: 'less than' },
  { id: 'lte', label: '≤', words: 'at most' },
  { id: 'eq', label: '=', words: 'equal to' },
];

/** A goalie's statistics as the filters read them (the Player Rankings goalie row shape). */
export interface GoalieFilterValues {
  gp: number;
  w: number | null;
  l: number | null;
  otl: number | null;
  so: number | null;
  sv: number | null;
  ga: number | null;
  gaa: number | null;
  svpct: number | null;
}

/** One row as the filters see it: its games played, its skater line or goalie values (absent for a player without games), and its NHL team(s). */
export interface FilterSubject {
  gamesPlayed: number;
  skater?: SkaterStatLine;
  goalie?: GoalieFilterValues;
  teams: readonly string[];
}

/** How a metric is entered and shown. `percent` is entered as 0–100 and stored as a 0–1 fraction; `minutes` is entered in minutes and stored in seconds. */
export type MetricUnit = 'games' | 'count' | 'per-game' | 'percent' | 'minutes' | 'average';
export type MetricBasis = 'total' | 'per-game' | 'rate';
export type MetricGroup = 'General' | 'Skater totals' | 'Skater per game' | 'Skater rates' | 'Goalies';

export interface FilterMetric {
  id: string;
  /** Menu label, with its basis spelled out ("Goals (total)", "Goals per game"). */
  label: string;
  /** Short label for the summary chips ("G/GP"). */
  short: string;
  group: MetricGroup;
  basis: MetricBasis;
  unit: MetricUnit;
  /** Which rows have this metric; a row without it never matches a condition on it. */
  appliesTo: 'all' | 'skater' | 'goalie';
  /** Decimal places a value is compared at (the precision it is shown at), so "= 0.4" matches a 0.40 rate. */
  decimals: number;
  /** The value in the units a user types (percent 0–100, minutes), or null when the row has no such value. */
  value: (s: FilterSubject) => number | null;
}

const skaterValue = (s: FilterSubject, k: StatKey): number | null => {
  const v = s.skater?.[k as keyof SkaterStatLine];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const perGame = (total: number | null, gp: number): number | null => (total === null || !(gp > 0) ? null : total / gp);

const SHORT: Partial<Record<StatKey, string>> = {
  goals: 'G', assists: 'A', points: 'P', plusMinus: '+/-', penaltyMinutes: 'PIM', ppPoints: 'PPP', shPoints: 'SHP', shots: 'SOG', hits: 'HIT', blockedShots: 'BLK',
  faceoffWins: 'FOW', ppGoals: 'PPG', ppAssists: 'PPA', shGoals: 'SHG', shAssists: 'SHA', stGoals: 'STPG', stAssists: 'STPA', stPoints: 'STP', gameWinningGoals: 'GWG',
  hatTricks: 'HAT', defPoints: 'DEF', faceoffLosses: 'FOL', shootingPct: 'S%', faceoffWinPct: 'FO%', toiPerGame: 'TOI',
};

function buildMetrics(): FilterMetric[] {
  const out: FilterMetric[] = [
    { id: 'gp', label: 'Games played', short: 'GP', group: 'General', basis: 'total', unit: 'games', appliesTo: 'all', decimals: 0, value: (s) => s.gamesPlayed },
  ];
  const totals: FilterMetric[] = [];
  const rates: FilterMetric[] = [];
  const perGames: FilterMetric[] = [];
  for (const d of STAT_DEFINITIONS) {
    if (d.key === 'gamesPlayed') continue;
    const short = SHORT[d.key] ?? d.key;
    if (d.unit === 'fraction') {
      rates.push({ id: d.key, label: `${d.label} (%)`, short, group: 'Skater rates', basis: 'rate', unit: 'percent', appliesTo: 'skater', decimals: 1, value: (s) => { const v = skaterValue(s, d.key); return v === null ? null : v * 100; } });
    } else if (d.unit === 'seconds') {
      // Time on ice is reported as an average per game (seconds); it is entered and compared in minutes.
      rates.push({ id: d.key, label: `${d.label} (minutes)`, short, group: 'Skater rates', basis: 'per-game', unit: 'minutes', appliesTo: 'skater', decimals: 2, value: (s) => { const v = skaterValue(s, d.key); return v === null ? null : v / 60; } });
    } else {
      totals.push({ id: d.key, label: `${d.label} (total)`, short, group: 'Skater totals', basis: 'total', unit: 'count', appliesTo: 'skater', decimals: 0, value: (s) => skaterValue(s, d.key) });
      // Counting stats also get a per-game form; plus/minus (unchanged treatment, can be negative) is offered as a total only.
      if (d.treatment === 'scaled') perGames.push({ id: `${d.key}/gp`, label: `${d.label} per game`, short: `${short}/GP`, group: 'Skater per game', basis: 'per-game', unit: 'per-game', appliesTo: 'skater', decimals: 2, value: (s) => (s.skater ? perGame(skaterValue(s, d.key), s.gamesPlayed) : null) });
    }
  }
  const g = (id: string, label: string, short: string, basis: MetricBasis, unit: MetricUnit, decimals: number, pick: (v: GoalieFilterValues) => number | null): FilterMetric => ({
    id: `g:${id}`, label, short, group: 'Goalies', basis, unit, appliesTo: 'goalie', decimals, value: (s) => (s.goalie ? pick(s.goalie) : null),
  });
  const goalies: FilterMetric[] = [
    g('w', 'Wins (total)', 'W', 'total', 'count', 0, (v) => v.w),
    g('so', 'Shutouts (total)', 'SO', 'total', 'count', 0, (v) => v.so),
    g('sv', 'Saves (total)', 'SV', 'total', 'count', 0, (v) => v.sv),
    g('ga', 'Goals against (total)', 'GA', 'total', 'count', 0, (v) => v.ga),
    g('gaa', 'Goals against average', 'GAA', 'rate', 'average', 2, (v) => v.gaa),
    g('svpct', 'Save percentage (%)', 'SV%', 'rate', 'percent', 1, (v) => (v.svpct === null ? null : v.svpct * 100)),
  ];
  return [...out, ...totals, ...perGames, ...rates, ...goalies];
}

export const FILTER_METRICS: readonly FilterMetric[] = buildMetrics();
const BY_ID = new Map(FILTER_METRICS.map((m) => [m.id, m]));
export const metricById = (id: string): FilterMetric | undefined => BY_ID.get(id);

/** One condition as the user builds it; `value` is what was typed (a condition with no valid number is shown but not applied). */
export interface StatCondition {
  id: string;
  metric: string;
  op: ConditionOperator;
  value: string;
}

/** The number a condition's text stands for, or null while it is not a valid number (empty, "-", "1.2.3"). */
export function parseThreshold(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const round = (v: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
};

export function compare(value: number, op: ConditionOperator, threshold: number): boolean {
  switch (op) {
    case 'gt': return value > threshold;
    case 'gte': return value >= threshold;
    case 'lt': return value < threshold;
    case 'lte': return value <= threshold;
    case 'eq': return value === threshold;
  }
}

/** The conditions that apply: a known metric and a valid number. */
export const activeConditions = (conditions: readonly StatCondition[]): StatCondition[] =>
  conditions.filter((c) => metricById(c.metric) !== undefined && parseThreshold(c.value) !== null);

/** Does one row meet one condition? The value is compared at the precision it is shown at; a row without the metric does not match. */
export function meetsCondition(s: FilterSubject, c: StatCondition): boolean {
  const m = metricById(c.metric);
  const t = parseThreshold(c.value);
  if (!m || t === null) return true;
  const v = m.value(s);
  if (v === null) return false;
  return compare(round(v, m.decimals), c.op, t);
}

export interface RowFilters {
  /** NHL team id (from the schedule's team list), or null for every team. */
  team: string | null;
  conditions: readonly StatCondition[];
}
export const NO_ROW_FILTERS: RowFilters = { team: null, conditions: [] };

/** Every condition (AND) and the team. Rows with no games count as 0 GP, as before (they meet "GP ≥ 0" and fail any other statistic). */
export const matchesRowFilters = (s: FilterSubject, f: RowFilters): boolean =>
  (f.team === null || s.teams.includes(f.team)) && f.conditions.every((c) => meetsCondition(s, c));

/** True when nothing would be filtered out. */
export const rowFiltersEmpty = (f: RowFilters): boolean => f.team === null && activeConditions(f.conditions).length === 0;

/** "GP ≥ 10", "G/GP > 0.4", "TOI > 23 min", "S% ≥ 15%": the summary chip text of a condition. */
export function conditionText(c: StatCondition): string {
  const m = metricById(c.metric);
  const t = parseThreshold(c.value);
  if (!m || t === null) return '';
  const op = CONDITION_OPERATORS.find((o) => o.id === c.op)!.label;
  const unit = m.unit === 'percent' ? '%' : m.unit === 'minutes' ? ' min' : '';
  return `${m.short} ${op} ${t}${unit}`;
}

let nextId = 0;
export const newCondition = (metric = 'gp', op: ConditionOperator = 'gte', value = ''): StatCondition => ({ id: `c${++nextId}`, metric, op, value });
