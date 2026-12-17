/**
 * Stats Normalizer filters: statistical conditions and the NHL team filter shared by My Players and Player Rankings.
 * Pure and UI-independent.
 *
 * Table measurement (owner requirement 2026-12-17, round 4): a condition tests the SAME effective value the table sorts on. Counting stats
 * (the benchmark-scaled ones) follow the benchmark and the Sort by basis: Regular sorts on the reported totals, Normalized on the benchmark's
 * values (per game, per 60, or scaled to the benchmark's GP); an Actuals benchmark has only totals. Stat Display never changes what a condition
 * means. GP, TOI, plus/minus and the goalie statistics are shown as reported under every benchmark, so they mean the same thing everywhere.
 * Each statistic is offered once; the skater and goalie scoring statistics are only those selected in League Settings, plus GP and TOI.
 * A counting-stat condition remembers the measurement it was written for; under another measurement it no longer applies and is cleared
 * (`reconcileConditions`) rather than silently applied to a different unit.
 */
import type { SkaterStatLine } from '../data/format.ts';
import { adjustedValue, isScaledStat, per60Value, STAT_DEFINITIONS, type Benchmark, type StatKey } from './evaluator.ts';
import { GOALIE_CATEGORIES, type GoalieCategory } from './scoring.ts';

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
  gs?: number | null;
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

// ---------------------------------------------------------------------------
// The table's measurement

/**
 * What the table's counting stats are measured in, as the Sort by basis sees them:
 * - `actual`: the reported totals of the season or window (Sort by Regular, or an Actuals benchmark);
 * - `per-game`, `per-60`: the Per game / Per 60 benchmarks under Sort by Normalized;
 * - `scaled`: normalized to `gamesPlayed` GP (League max, Roster max, a player, Custom) under Sort by Normalized;
 * - `unavailable`: Sort by Normalized with no usable benchmark, so counting stats have no value to test.
 */
export type FilterMeasure =
  | { kind: 'actual'; benchmark: 'actuals' | 'regular' }
  | { kind: 'per-game' }
  | { kind: 'per-60' }
  | { kind: 'scaled'; gamesPlayed: number }
  | { kind: 'unavailable' };

/** The measurement for a resolved benchmark and the Sort by basis; null while the benchmark is not known yet (loading). Stat Display is deliberately not an input. */
export function filterMeasure(benchmark: Benchmark | undefined, sortBasis: 'actual' | 'normalized'): FilterMeasure | null {
  if (!benchmark) return null;
  if (benchmark.available && benchmark.basis === 'full-season') return { kind: 'actual', benchmark: 'actuals' };
  if (sortBasis === 'actual') return { kind: 'actual', benchmark: 'regular' };
  if (!benchmark.available) return { kind: 'unavailable' };
  if (benchmark.basis === 'per-game') return { kind: 'per-game' };
  if (benchmark.basis === 'per-60') return { kind: 'per-60' };
  return { kind: 'scaled', gamesPlayed: benchmark.gamesPlayed };
}

/** Two measurements with the same key mean the same units, so a counting-stat threshold carries over between them. */
export const measureKey = (m: FilterMeasure): string => (m.kind === 'scaled' ? `scaled:${m.gamesPlayed}` : m.kind);
/** The measurement a key stands for (a condition without one was written for totals). */
export function measureFromKey(key: string | undefined): FilterMeasure {
  if (key === 'per-game' || key === 'per-60' || key === 'unavailable') return { kind: key };
  const n = key?.startsWith('scaled:') ? Number(key.slice(7)) : NaN;
  return n > 0 ? { kind: 'scaled', gamesPlayed: n } : { kind: 'actual', benchmark: 'regular' };
}

/** Everything a condition's meaning depends on: the measurement and the League Settings statistics on offer. */
export interface FilterContext {
  measure: FilterMeasure;
  /** The skater stat columns whose League Settings category is selected (the same `visibleStats` the table uses). */
  skaterStats: readonly StatKey[];
  /** The selected goalie categories. */
  goalieCategories: readonly GoalieCategory[];
}

/** One short sentence for the panel: what counting-stat conditions are compared against right now. */
export function measureSentence(m: FilterMeasure): string {
  switch (m.kind) {
    case 'actual':
      return m.benchmark === 'actuals' ? 'Counting stats filter on actual totals.' : 'Counting stats filter on regular totals (Sort by: Regular).';
    case 'per-game':
      return 'Counting stats filter on per-game values (Sort by: Normalized).';
    case 'per-60':
      return 'Counting stats filter on per-60-minute values (Sort by: Normalized).';
    case 'scaled':
      return `Counting stats filter on values normalized to ${m.gamesPlayed} GP (Sort by: Normalized).`;
    case 'unavailable':
      return 'Counting stats have no normalized values: choose a benchmark.';
  }
}

// ---------------------------------------------------------------------------
// Metrics

/** How a metric is entered. `percent` is entered as 0–100 and stored as a 0–1 fraction; `minutes` is entered in minutes and stored in seconds. */
export type MetricUnit = 'games' | 'count' | 'percent' | 'minutes' | 'average';
export type MetricGroup = 'General' | 'Skater categories' | 'Goalie categories';

export interface FilterMetric {
  id: string;
  /** Menu label: the statistic alone; its units follow the table's measurement. */
  label: string;
  /** Short label for the summary chips ("G"). */
  short: string;
  group: MetricGroup;
  unit: MetricUnit;
  /** Follows the table's measurement (a benchmark-scaled counting stat); the rest are as reported everywhere. */
  scaled: boolean;
  /** Which rows have this metric; a row without it never matches a condition on it. */
  appliesTo: 'all' | 'skater' | 'goalie';
  /** Decimal places a reported value is compared at (the precision it is shown at). */
  decimals: number;
  /** The reported value in the units a user types (percent 0–100, minutes), or null when the row has no such value. */
  value: (s: FilterSubject) => number | null;
}

const skaterValue = (s: FilterSubject, k: StatKey): number | null => {
  const v = s.skater?.[k as keyof SkaterStatLine];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

const SHORT: Partial<Record<StatKey, string>> = {
  goals: 'G', assists: 'A', points: 'P', plusMinus: '+/-', penaltyMinutes: 'PIM', ppPoints: 'PPP', shPoints: 'SHP', shots: 'SOG', hits: 'HIT', blockedShots: 'BLK',
  faceoffWins: 'FOW', ppGoals: 'PPG', ppAssists: 'PPA', shGoals: 'SHG', shAssists: 'SHA', stGoals: 'STPG', stAssists: 'STPA', stPoints: 'STP', gameWinningGoals: 'GWG',
  hatTricks: 'HAT', defPoints: 'DEF', faceoffLosses: 'FOL', toiPerGame: 'TOI',
};
const LABEL = new Map(STAT_DEFINITIONS.map((d) => [d.key, d.label]));

const GP: FilterMetric = { id: 'gp', label: 'Games played', short: 'GP', group: 'General', unit: 'games', scaled: false, appliesTo: 'all', decimals: 0, value: (s) => s.gamesPlayed };
// Time on ice (the requested analysis filter): always offered, reported as an average per game (seconds), entered and compared in minutes.
const TOI: FilterMetric = {
  id: 'toiPerGame', label: 'Time on ice per game', short: 'TOI', group: 'General', unit: 'minutes', scaled: false, appliesTo: 'skater', decimals: 2,
  value: (s) => { const v = skaterValue(s, 'toiPerGame'); return v === null ? null : v / 60; },
};

const skaterMetric = (k: StatKey): FilterMetric => ({
  id: k, label: LABEL.get(k) ?? k, short: SHORT[k] ?? k, group: 'Skater categories', unit: 'count', scaled: isScaledStat(k), appliesTo: 'skater', decimals: 0, value: (s) => skaterValue(s, k),
});

type GoalieMetricSpec = { label: string; short: string; unit: MetricUnit; decimals: number; pick: (v: GoalieFilterValues) => number | null };
const GOALIE_METRICS: Record<GoalieCategory, GoalieMetricSpec> = {
  gs: { label: 'Games started', short: 'GS', unit: 'count', decimals: 0, pick: (v) => v.gs ?? null },
  w: { label: 'Wins', short: 'W', unit: 'count', decimals: 0, pick: (v) => v.w },
  l: { label: 'Losses', short: 'L', unit: 'count', decimals: 0, pick: (v) => v.l },
  otl: { label: 'Overtime losses', short: 'OTL', unit: 'count', decimals: 0, pick: (v) => v.otl },
  sv: { label: 'Saves', short: 'SV', unit: 'count', decimals: 0, pick: (v) => v.sv },
  ga: { label: 'Goals against', short: 'GA', unit: 'count', decimals: 0, pick: (v) => v.ga },
  svpct: { label: 'Save percentage', short: 'SV%', unit: 'percent', decimals: 1, pick: (v) => (v.svpct === null ? null : v.svpct * 100) },
  gaa: { label: 'Goals-against average', short: 'GAA', unit: 'average', decimals: 2, pick: (v) => v.gaa },
  so: { label: 'Shutouts', short: 'SO', unit: 'count', decimals: 0, pick: (v) => v.so },
};
const goalieMetric = (c: GoalieCategory): FilterMetric => {
  const g = GOALIE_METRICS[c];
  return { id: `g:${c}`, label: g.label, short: g.short, group: 'Goalie categories', unit: g.unit, scaled: false, appliesTo: 'goalie', decimals: g.decimals, value: (s) => (s.goalie ? g.pick(s.goalie) : null) };
};

/**
 * The statistics on offer, each once: GP and TOI always, then the skater stats whose League Settings category is selected (in the table's
 * column order; TOI is not repeated when ATOI is a category), then the selected goalie categories in League Settings order.
 */
export function filterMetrics(ctx: Pick<FilterContext, 'skaterStats' | 'goalieCategories'>): FilterMetric[] {
  const skaters = ctx.skaterStats.filter((k) => k !== 'gamesPlayed' && k !== 'toiPerGame').map(skaterMetric);
  const goalies = GOALIE_CATEGORIES.map((c) => c.id).filter((c) => ctx.goalieCategories.includes(c)).map(goalieMetric);
  return [GP, TOI, ...skaters, ...goalies];
}
const EVERY_METRIC = new Map(
  filterMetrics({ skaterStats: STAT_DEFINITIONS.map((d) => d.key), goalieCategories: GOALIE_CATEGORIES.map((c) => c.id) }).map((m) => [m.id, m]),
);
export const metricIn = (ctx: Pick<FilterContext, 'skaterStats' | 'goalieCategories'>, id: string): FilterMetric | undefined => filterMetrics(ctx).find((m) => m.id === id);

/** Decimal places a metric is compared at under a measurement: the table's normalized precision (3 per game, otherwise 2) for a counting stat that is not a total. */
const decimalsOf = (m: FilterMetric, measure: FilterMeasure): number => (!m.scaled || measure.kind === 'actual' ? m.decimals : measure.kind === 'per-game' ? 3 : 2);

/** A row's value for a metric under the table's measurement (unrounded), or null when the row has none. The same formulas as the table (`benchmarkValue`). */
export function measuredValue(m: FilterMetric, s: FilterSubject, measure: FilterMeasure): number | null {
  const v = m.value(s);
  if (v === null || !m.scaled) return v;
  switch (measure.kind) {
    case 'actual': return v;
    case 'per-game': return adjustedValue(v, s.skater?.gamesPlayed, 1);
    case 'per-60': return per60Value(v, s.skater?.gamesPlayed, s.skater?.toiPerGame);
    case 'scaled': return adjustedValue(v, s.skater?.gamesPlayed, measure.gamesPlayed);
    case 'unavailable': return null;
  }
}

/** The unit shown beside a condition's number. */
export function unitLabel(m: FilterMetric, measure: FilterMeasure): string {
  if (m.unit === 'percent') return '%';
  if (m.unit === 'minutes') return 'min';
  if (!m.scaled) return '';
  return measure.kind === 'per-game' ? '/GP' : measure.kind === 'per-60' ? '/60' : measure.kind === 'scaled' ? `/${measure.gamesPlayed} GP` : '';
}

// ---------------------------------------------------------------------------
// Conditions

/** One condition as the user builds it; `value` is what was typed (a condition with no valid number is shown but not applied). */
export interface StatCondition {
  id: string;
  metric: string;
  op: ConditionOperator;
  value: string;
  /** The measurement (`measureKey`) the condition was written for; a counting-stat condition applies only while the table has the same one. */
  measure?: string;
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

/** Does the condition still mean what it was written for: its statistic is on offer and, for a counting stat, the measurement is the same. */
export function conditionCompatible(c: StatCondition, ctx: FilterContext): boolean {
  const m = metricIn(ctx, c.metric);
  if (!m) return false;
  return !m.scaled || (c.measure ?? 'actual') === measureKey(ctx.measure);
}

/** The conditions that apply: compatible with the table's context and with a valid number. */
export const activeConditions = (conditions: readonly StatCondition[], ctx: FilterContext): StatCondition[] =>
  conditions.filter((c) => conditionCompatible(c, ctx) && parseThreshold(c.value) !== null);

/**
 * After a main-page setting changed: keeps the compatible conditions, removes the incompatible ones that had a number (they are reported, so the
 * user can be told), and quietly re-points an incompatible condition without a number yet (nothing to lose) to the current measurement or to GP.
 */
export function reconcileConditions(conditions: readonly StatCondition[], ctx: FilterContext): { conditions: StatCondition[]; removed: StatCondition[]; changed: boolean } {
  const key = measureKey(ctx.measure);
  const kept: StatCondition[] = [];
  const removed: StatCondition[] = [];
  let changed = false;
  for (const c of conditions) {
    if (conditionCompatible(c, ctx)) {
      kept.push(c);
      continue;
    }
    changed = true;
    if (parseThreshold(c.value) !== null) removed.push(c);
    else kept.push({ ...c, metric: metricIn(ctx, c.metric) ? c.metric : 'gp', measure: key });
  }
  return { conditions: changed ? kept : [...conditions], removed, changed };
}

/**
 * Why an incompatible condition was removed: its statistic is no longer a selected League Settings category ('category'), or the table now measures
 * its counting stat differently ('measure'). The statistic's full name is returned for the message.
 */
export function removalReason(c: StatCondition, ctx: Pick<FilterContext, 'skaterStats' | 'goalieCategories'>): { reason: 'category' | 'measure'; label: string } {
  return { reason: metricIn(ctx, c.metric) ? 'measure' : 'category', label: EVERY_METRIC.get(c.metric)?.label ?? c.metric };
}

/** Does one row meet one condition? Compared at the precision the table shows; a row without the metric does not match; an inactive condition passes. */
export function meetsCondition(s: FilterSubject, c: StatCondition, ctx: FilterContext): boolean {
  const t = parseThreshold(c.value);
  if (t === null || !conditionCompatible(c, ctx)) return true;
  const m = metricIn(ctx, c.metric)!;
  const v = measuredValue(m, s, ctx.measure);
  if (v === null) return false;
  return compare(round(v, decimalsOf(m, ctx.measure)), c.op, t);
}

export interface RowFilters {
  /** NHL team id (from the schedule's team list), or null for every team. */
  team: string | null;
  conditions: readonly StatCondition[];
}
export const NO_ROW_FILTERS: RowFilters = { team: null, conditions: [] };

/** Every condition (AND) and the team. Rows with no games count as 0 GP (they meet "GP ≥ 0" and fail any other statistic). */
export const matchesRowFilters = (s: FilterSubject, f: RowFilters, ctx: FilterContext): boolean =>
  (f.team === null || s.teams.includes(f.team)) && f.conditions.every((c) => meetsCondition(s, c, ctx));

/** True when nothing would be filtered out. */
export const rowFiltersEmpty = (f: RowFilters, ctx: FilterContext): boolean => f.team === null && activeConditions(f.conditions, ctx).length === 0;

/** "GP ≥ 10", "G ≥ 30", "G/GP > 0.4", "G/60 ≥ 1.2", "G ≥ 30 (82 GP)", "TOI > 23 min", "SV% ≥ 91%": a condition's chip text under a measurement. */
export function conditionText(c: StatCondition, measure: FilterMeasure): string {
  const m = EVERY_METRIC.get(c.metric);
  const t = parseThreshold(c.value);
  if (!m || t === null) return '';
  const op = CONDITION_OPERATORS.find((o) => o.id === c.op)!.label;
  const unit = m.unit === 'percent' ? '%' : m.unit === 'minutes' ? ' min' : '';
  const ms = measure;
  if (m.scaled && ms.kind === 'per-game') return `${m.short}/GP ${op} ${t}`;
  if (m.scaled && ms.kind === 'per-60') return `${m.short}/60 ${op} ${t}`;
  if (m.scaled && ms.kind === 'scaled') return `${m.short} ${op} ${t} (${ms.gamesPlayed} GP)`;
  return `${m.short} ${op} ${t}${unit}`;
}

let nextId = 0;
export const newCondition = (metric = 'gp', op: ConditionOperator = 'gte', value = '', measure?: string): StatCondition => ({ id: `c${++nextId}`, metric, op, value, ...(measure ? { measure } : {}) });
