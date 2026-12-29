import { HISTORICAL_SEASONS } from '../data/format.ts';
import { WINDOW_DAYS_DEFAULT, parseWindowDays } from '../domain/statWindow.ts';
import { DEFAULT_BENCHMARK, DEFAULT_RANKING_MIN_GP, SEASON_GAMES, type BenchmarkChoice } from '../domain/evaluator.ts';
import { openStore, type SafeStore, type SaveProblem } from './safeStore.ts';
import { CONDITION_OPERATORS, NO_ROW_FILTERS, type RowFilters, type StatCondition } from '../domain/statFilters.ts';

/**
 * Player Evaluator preferences: pinned players (which also serve as the comparison players, 2026-12-01), the selected benchmark, the rankings'
 * minimum games played, and the selected season with its completed-season benchmark (2026-11-22). Kept in their own
 * browser-storage key, separate from the saved fantasy roster (`playoff-optimizer:v1`), so changing
 * them never touches the roster and the roster's persistence model is unchanged. The live and testing
 * sites share one browser storage, so the testing build uses its own key, as for the app state (and ':v2', as for the app state: safeStore.ts).
 *
 * Benchmarks are stored as the choice (league max, roster max, a player), never as a GP number, so
 * they keep following the data. A custom benchmark is stored as the user's number; its upper limit is
 * checked when it is resolved.
 *
 * Version 2 (2026-11-21) made league max the default. Version 1 always saved its default, roster max,
 * so a version-1 roster-max can't be told apart from "never chose" and loads as the new default;
 * version-1 player and custom choices were explicit and are kept.
 */
export function evaluatorPrefsKeyFor(baseUrl: string): string {
  return /\/fantasy-hockey-schedule-optimizer-testing\/$/.test(baseUrl) ? 'playoff-evaluator-testing:v2' : 'playoff-evaluator:v2';
}
export const EVALUATOR_PREFS_KEY = evaluatorPrefsKeyFor((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/');
/** Version 3 (2026-12-01): the rankings' Min GP default became 0 and 0 is a valid value; a version-2 save always carried the old default 10, so it is not read as a choice. */
export const EVALUATOR_PREFS_VERSION = 3;

export interface EvaluatorPrefs {
  version: number;
  /**
   * NHL ids of pinned players (2026-11-30), in the order pinned: shown first in My Players and Player Rankings. Shared by both tables; not part of the roster.
   * Since 2026-12-01 this is the only list: the "Compare a player" search pins, and the pinned players that are not on your roster are the comparison players
   * (the benchmark's "Comparison player" choice). Saves from before then had a separate `comparisons` list; it is folded into this one when read.
   */
  pinned: number[];
  benchmark: BenchmarkChoice;
  /** League-wide rankings leave out skaters below this many games. */
  minGamesPlayed: number;
  /** Selected completed season (one of HISTORICAL_SEASONS), or null for the current season (the default). */
  season: string | null;
  /** Completed seasons' benchmark: Full season (default) or Per game. The current-season benchmark is `benchmark`. */
  historicalBasis: HistoricalBasis;
  /**
   * The current season's window (2026-12-10): null = the whole season (the default), 'days' = Last X days (`windowDays`), 'range' = Custom range (`windowFrom`..`windowTo`, as typed).
   * Only read while the current season is selected; a completed season ignores it (and it is kept). Saves from before this carry none of these and load as the whole season.
   */
  window: StatsWindowKind | null;
  windowDays: number;
  /** Custom range dates as typed (empty until entered); validated against the latest complete night where they are used. */
  windowFrom: string;
  windowTo: string;
  /**
   * The Player Rankings pool (Batch C): 'all' (the league-wide player pool, the default), 'me' (the user's own team) or 'opp:<team id>' (one of their Opponent Teams). Read back through `activePool`, so a team
   * that was deleted shows as All Players; the saved value is kept as it was.
   */
  pool: string;
  /**
   * Stats Normalizer filters (2026-12-22, Confirmed: they survive a browser refresh and clear only through the app's own reset / clear controls): the Position selection
   * (several allowed; empty = All), the NHL team and the statistical conditions, and the two modes the conditions are written under (Sort by, Stat Display). Saved with the
   * rest of these preferences, so a reload restores them before the first paint.
   */
  positions: PositionCode[];
  filters: RowFilters;
  sortBasis: 'actual' | 'normalized';
  statDisplay: 'both' | 'actual' | 'normalized';
}

/** A position in the Position filter: the NHL skater codes (C, L, R, D) and G. */
export type PositionCode = 'C' | 'L' | 'R' | 'D' | 'G';
export const POSITION_CODES: readonly PositionCode[] = ['C', 'L', 'R', 'D', 'G'];

export type StatsWindowKind = 'days' | 'range';

export type HistoricalBasis = 'full-season' | 'per-game';

export function defaultEvaluatorPrefs(): EvaluatorPrefs {
  return { version: EVALUATOR_PREFS_VERSION, pinned: [], benchmark: DEFAULT_BENCHMARK, minGamesPlayed: DEFAULT_RANKING_MIN_GP, season: null, historicalBasis: 'full-season', window: null, windowDays: WINDOW_DAYS_DEFAULT, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: NO_ROW_FILTERS, sortBasis: 'actual', statDisplay: 'both' };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

function loadBenchmark(v: unknown): BenchmarkChoice | undefined {
  if (!isObj(v)) return undefined;
  if (v.kind === 'league-max') return { kind: 'league-max' };
  if (v.kind === 'roster-max') return { kind: 'roster-max' };
  if (v.kind === 'per-game') return { kind: 'per-game' };
  if (v.kind === 'per-60') return { kind: 'per-60' };
  if (v.kind === 'none') return { kind: 'none' };
  if (v.kind === 'player' && isId(v.nhlId)) return { kind: 'player', nhlId: v.nhlId };
  if (v.kind === 'custom' && Number.isInteger(v.gamesPlayed) && (v.gamesPlayed as number) >= 1) return { kind: 'custom', gamesPlayed: v.gamesPlayed as number };
  return undefined;
}

/** Tolerant: anything unreadable falls back to the defaults, field by field. */
export function parseEvaluatorPrefs(raw: string | null): EvaluatorPrefs {
  const base = defaultEvaluatorPrefs();
  if (!raw) return base;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return base;
  }
  if (!isObj(data)) return base;
  // Older saves kept comparison players apart from pins: they become pins (after the existing ones, in their order).
  const pinned = [...new Set([...(Array.isArray(data.pinned) ? data.pinned.filter(isId) : []), ...(Array.isArray(data.comparisons) ? data.comparisons.filter(isId) : [])])];
  const minGp = data.minGamesPlayed;
  const minGamesPlayed = typeof data.version === 'number' && data.version >= 3 && Number.isInteger(minGp) && (minGp as number) >= 0 && (minGp as number) <= SEASON_GAMES ? (minGp as number) : base.minGamesPlayed;
  let benchmark = loadBenchmark(data.benchmark) ?? base.benchmark;
  if (benchmark.kind === 'roster-max' && !(typeof data.version === 'number' && data.version >= 2)) benchmark = base.benchmark;
  // A season that is no longer offered (or anything unreadable) falls back to the current season.
  const season = typeof data.season === 'string' && HISTORICAL_SEASONS.some((h) => h.season === data.season) ? data.season : null;
  const historicalBasis: HistoricalBasis = data.historicalBasis === 'per-game' ? 'per-game' : 'full-season';
  const window: StatsWindowKind | null = data.window === 'days' || data.window === 'range' ? data.window : null;
  const windowDays = typeof data.windowDays === 'number' ? (parseWindowDays(data.windowDays) ?? base.windowDays) : base.windowDays;
  const windowFrom = typeof data.windowFrom === 'string' ? data.windowFrom : '';
  const windowTo = typeof data.windowTo === 'string' ? data.windowTo : '';
  const pool = typeof data.pool === 'string' && (data.pool === 'all' || data.pool === 'me' || (data.pool.startsWith('opp:') && data.pool.length > 4 && data.pool.length < 80)) ? data.pool : 'all';
  const positions = Array.isArray(data.positions) ? POSITION_CODES.filter((c) => (data.positions as unknown[]).includes(c)) : [];
  const sortBasis = data.sortBasis === 'normalized' ? 'normalized' : 'actual';
  const statDisplay = data.statDisplay === 'actual' || data.statDisplay === 'normalized' ? data.statDisplay : 'both';
  return { ...base, pinned, benchmark, minGamesPlayed, season, historicalBasis, window, windowDays, windowFrom, windowTo, pool, positions, filters: loadFilters(data.filters), sortBasis, statDisplay };
}

/** Tolerant: a team that is not a short string, or a condition that is not complete, is dropped; nothing else is guessed. */
function loadFilters(v: unknown): RowFilters {
  if (!isObj(v)) return NO_ROW_FILTERS;
  const team = typeof v.team === 'string' && v.team.length > 0 && v.team.length < 12 ? v.team : null;
  const ops = new Set<string>(CONDITION_OPERATORS.map((o) => o.id));
  const conditions: StatCondition[] = (Array.isArray(v.conditions) ? v.conditions : []).flatMap((c): StatCondition[] =>
    isObj(c) && typeof c.id === 'string' && c.id.length < 40 && typeof c.metric === 'string' && c.metric.length < 40 && typeof c.op === 'string' && ops.has(c.op) && typeof c.value === 'string' && c.value.length <= 8
      ? [{ id: c.id, metric: c.metric, op: c.op as StatCondition['op'], value: c.value, ...(typeof c.measure === 'string' && c.measure.length < 60 ? { measure: c.measure } : {}) }]
      : [],
  ).slice(0, 20);
  return { team, conditions };
}

/**
 * Clear the whole shared pinned list (2026-12-01), however each player got there (the pin control or the compare search). The saved roster is a
 * different key and is never touched. If the benchmark was a pinned player, it returns to the default (league max).
 */
export function clearPinned(prefs: EvaluatorPrefs): EvaluatorPrefs {
  return { ...prefs, pinned: [], benchmark: prefs.benchmark.kind === 'player' ? DEFAULT_BENCHMARK : prefs.benchmark };
}

/** Pin a player (appended, so pins keep the order they were made in); one already pinned stays where it is. Used by the compare search. */
export function pinPlayer(prefs: EvaluatorPrefs, nhlId: number): EvaluatorPrefs {
  return prefs.pinned.includes(nhlId) ? prefs : { ...prefs, pinned: [...prefs.pinned, nhlId] };
}

/** Pin a player (appended, so pins keep the order they were made in), or unpin one that is pinned (a benchmark that was that player returns to league max). */
export function togglePin(prefs: EvaluatorPrefs, nhlId: number): EvaluatorPrefs {
  if (!prefs.pinned.includes(nhlId)) return pinPlayer(prefs, nhlId);
  const benchmark = prefs.benchmark.kind === 'player' && prefs.benchmark.nhlId === nhlId ? DEFAULT_BENCHMARK : prefs.benchmark;
  return { ...prefs, pinned: prefs.pinned.filter((x) => x !== nhlId), benchmark };
}

/** What can be saved: the window fields are optional so a caller that predates them (a saved-prefs fixture) still works; absent ones are saved as the defaults. */
type SavablePrefs = Omit<EvaluatorPrefs, 'window' | 'windowDays' | 'windowFrom' | 'windowTo' | 'pool' | 'positions' | 'filters' | 'sortBasis' | 'statDisplay'> & Partial<Pick<EvaluatorPrefs, 'window' | 'windowDays' | 'windowFrom' | 'windowTo' | 'pool' | 'positions' | 'filters' | 'sortBasis' | 'statDisplay'>>;

export function serializeEvaluatorPrefs(prefs: SavablePrefs): string {
  return JSON.stringify({
    version: EVALUATOR_PREFS_VERSION,
    pinned: prefs.pinned,
    benchmark: prefs.benchmark,
    minGamesPlayed: prefs.minGamesPlayed,
    season: prefs.season,
    historicalBasis: prefs.historicalBasis,
    window: prefs.window ?? null,
    windowDays: prefs.windowDays ?? WINDOW_DAYS_DEFAULT,
    windowFrom: prefs.windowFrom ?? '',
    windowTo: prefs.windowTo ?? '',
    pool: prefs.pool ?? 'all',
    positions: prefs.positions ?? [],
    filters: prefs.filters ?? NO_ROW_FILTERS,
    sortBasis: prefs.sortBasis ?? 'actual',
    statDisplay: prefs.statDisplay ?? 'both',
  });
}

/** Whether the saved text is something other than preferences this version can read; it is then never written over. */
function prefsProblem(raw: string | null): SaveProblem | undefined {
  if (raw === null) return undefined;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isObj(data)) return 'unreadable';
    return typeof data.version === 'number' && data.version > EVALUATOR_PREFS_VERSION ? 'newer' : undefined;
  } catch {
    return 'unreadable';
  }
}

/** This page's view of the saved preferences: what was there, and the only way to write them. */
export const openEvaluatorPrefs = (key = EVALUATOR_PREFS_KEY): SafeStore<EvaluatorPrefs> =>
  openStore({
    key,
    oldKey: key.replace(/2$/, '1'),
    version: EVALUATOR_PREFS_VERSION,
    read: (raw) => {
      const problem = prefsProblem(raw);
      return { value: parseEvaluatorPrefs(raw), ...(problem ? { problem } : {}) };
    },
    write: serializeEvaluatorPrefs,
  });

export const loadEvaluatorPrefs = (): EvaluatorPrefs => openEvaluatorPrefs().initial;
export const saveEvaluatorPrefs = (prefs: EvaluatorPrefs): boolean => !openEvaluatorPrefs().save(prefs).problem;
