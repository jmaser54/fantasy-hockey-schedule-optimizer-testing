import type { SkaterPositionCode, SkaterStatLine } from '../data/format.ts';
import { CATEGORY_STATS, statValue, type StatKey } from '../domain/evaluator.ts';
import { normalizeName } from '../domain/names.ts';
import { sortRank, type PositionRank } from '../domain/positionRank.ts';
import type { GoalieCategory, ScoringSkaterCategory } from '../domain/scoring.ts';
import type { Position } from '../domain/types.ts';

/** Player Evaluator display helpers (pure). Layout choices here are prototype defaults, easy to change. */

export const STAT_SHORT: Record<StatKey, string> = {
  gamesPlayed: 'GP',
  goals: 'G',
  assists: 'A',
  points: 'P',
  plusMinus: '+/-',
  penaltyMinutes: 'PIM',
  ppPoints: 'PPP',
  shPoints: 'SHP',
  shots: 'SOG',
  shootingPct: 'S%',
  hits: 'HIT',
  blockedShots: 'BLK',
  faceoffWins: 'FOW',
  faceoffWinPct: 'FO%',
  toiPerGame: 'TOI',
  ppGoals: 'PPG',
  ppAssists: 'PPA',
  shGoals: 'SHG',
  shAssists: 'SHA',
  stGoals: 'STPG',
  stAssists: 'STPA',
  stPoints: 'STP',
  gameWinningGoals: 'GWG',
  hatTricks: 'HAT',
  defPoints: 'DEF',
  faceoffLosses: 'FOL',
};

export type StatGroupId = 'scoring' | 'peripherals' | 'rates' | 'research' | 'all';
/** Research (2026-11-29): the Player Rater and ESPN % rostered columns, after the stat groups and in All. */
export const STAT_GROUPS: { id: StatGroupId; label: string; stats: StatKey[] }[] = [
  // Every scoring category has a column (2026-12-01), in League Settings order within its group.
  { id: 'scoring', label: 'Scoring', stats: ['goals', 'assists', 'points', 'ppGoals', 'ppAssists', 'ppPoints', 'shGoals', 'shAssists', 'shPoints', 'stGoals', 'stAssists', 'stPoints', 'gameWinningGoals', 'hatTricks', 'defPoints'] },
  { id: 'peripherals', label: 'Peripherals', stats: ['shots', 'hits', 'blockedShots', 'penaltyMinutes', 'faceoffWins', 'faceoffLosses'] },
  { id: 'rates', label: 'Rates', stats: ['plusMinus', 'shootingPct', 'faceoffWinPct', 'toiPerGame'] },
];
STAT_GROUPS.push({ id: 'research', label: 'Research', stats: [] }, { id: 'all', label: 'All', stats: STAT_GROUPS.flatMap((g) => g.stats) });

export type ResearchKey = 'pr7' | 'pr15' | 'pr30' | 'pr' | 'posrk' | 'rost';
/** Player Rater columns in the owner's order (2026-11-29): PR7, PR15, PR30, PR, POS RK (2026-12-02), %ROST. */
export const RESEARCH_COLUMNS: { key: ResearchKey; short: string; title: string }[] = [
  { key: 'pr7', short: 'PR7', title: 'Player Rater, last 7 days' },
  { key: 'pr15', short: 'PR15', title: 'Player Rater, last 15 days' },
  { key: 'pr30', short: 'PR30', title: 'Player Rater, last 30 days' },
  { key: 'pr', short: 'PR', title: 'Player Rater, season' },
  { key: 'posrk', short: 'POS RK', title: 'Position rank at each of the player\'s positions, by the season Player Rater; the normalized position rank beneath' },
  { key: 'rost', short: '%ROST', title: 'ESPN % rostered' },
];
/** My Roster's Player Rater columns: the Research columns without POS RK (removed from My Roster 2026-12-02). */
export const ROSTER_RATER_COLUMNS = RESEARCH_COLUMNS.filter((c) => c.key !== 'posrk');
/** Position filters (2026-12-02): the NHL position code each filter button stands for, as a fantasy position. */
export const FILTER_POSITION: Record<SkaterPositionCode, Position> = { C: 'C', L: 'LW', R: 'RW', D: 'D' };
/** A skater is in a position filter when that position is among his fantasy positions (the same list shown next to his name), not only his NHL position. */
export const eligibleAt = (positions: readonly Position[], filter: 'all' | SkaterPositionCode): boolean => filter === 'all' || positions.includes(FILTER_POSITION[filter]);

/** A completed season's Player Rater has season totals only (2026-12-02): PR and POS RK, no rolling periods and no ownership. */
export const researchColumnsFor = (historical: boolean) => (historical ? RESEARCH_COLUMNS.filter((c) => c.key === 'pr' || c.key === 'posrk') : RESEARCH_COLUMNS);
/** A sort key as the given season can show it: a Player Rater column the season doesn't have (completed seasons lack PR7, PR15, PR30 and %ROST) gives null, the default order; the caller keeps the choice for the seasons that have it. */
export const sortKeyForSeason = <K extends string>(key: K | null, historical: boolean): K | null =>
  key !== null && isResearchKey(key) && !researchColumnsFor(historical).some((c) => c.key === key) ? null : key;
export const showsResearch = (g: StatGroupId): boolean => g === 'research' || g === 'all';
export const isResearchKey = (k: string): k is ResearchKey => RESEARCH_COLUMNS.some((c) => c.key === k);

/** What the Player Rater column sorts need from the rater (a structural subset of `RaterView`). */
export interface RatingSource {
  /** POS RK (2026-12-02): the player's ranks by the season rating ('pr') or the normalized season rating ('norm'). */
  posRank?: (nhlId: number | undefined, period?: 'pr' | 'norm') => PositionRank | undefined;
  of: (nhlId: number | undefined) => { pr: number | null; pr7: number | null; pr15: number | null; pr30: number | null; norm: number | null; norm7: number | null; norm15: number | null; norm30: number | null } | undefined;
  rostered: (nhlId: number | undefined) => number | null;
}

/**
 * The one place that picks the value a Player Rater column header sorts by (My Players, Player Rankings single position and All):
 * under Normalized Stats PR, PR7, PR15 and PR30 sort by their normalized rating (the regular one where there is none, e.g. goalies),
 * under Regular Stats by the regular rating. %ROST is the same either way. Stat Display never affects it.
 */
export function researchValue(rater: RatingSource, nhlId: number | undefined, key: ResearchKey, normalized: boolean, positions?: readonly Position[], rankPos?: Position, rankBasis: 'regular' | 'normalized' = 'regular'): number | null {
  if (key === 'rost') return rater.rostered(nhlId);
  // POS RK (2026-12-02). In a position view it sorts by the rank at that position (the regular rank, or the normalized one when `rankBasis` says Normalized Stats is what the table
  // shows; a goalie has no normalized rank, so the regular one); 1 is best, so it sorts ascending first. In All it does NOT group players by positional rank: it sorts by the
  // overall Player Rater order, the regular season rating (the one comparable value for skaters and goalies), best first when ascending (so the value is the negated rating).
  if (key === 'posrk') {
    if (!rankPos) {
      const pr = rater.of(nhlId)?.pr;
      return pr === null || pr === undefined ? null : -pr;
    }
    const pick = (r: PositionRank | undefined) => (r ? sortRank(r, positions ?? r.all.map((e) => e.pos), rankPos) : null);
    return (rankBasis === 'normalized' ? pick(rater.posRank?.(nhlId, 'norm')) : null) ?? pick(rater.posRank?.(nhlId, 'pr'));
  }
  const v = rater.of(nhlId);
  if (!v) return null;
  if (!normalized) return v[key];
  const norm = { pr: v.norm, pr7: v.norm7, pr15: v.norm15, pr30: v.norm30 }[key];
  return norm ?? v[key];
}

/** "20242025" → "2024–25". */
export const seasonLabel = (season: string): string => `${season.slice(0, 4)}–${season.slice(6)}`;

/** NHL position code as shown to fantasy managers. */
export const POSITION_SHORT: Record<SkaterPositionCode, string> = { C: 'C', L: 'LW', R: 'RW', D: 'D' };

/**
 * Normalized counting stats: up to two decimals (three for the Per Game benchmark) with the trailing zeros dropped (owner request 2026-12-03): 64.00 → 64, 42.50 → 42.5,
 * 12.25 → 12.25. The value is the same one as before, only its meaningless zeros are not drawn; nothing is rounded further. Display only: sorting and ranking use the
 * full values; the full value is in the title. Rates (TOI, GAA, SV%), Player Rater values and %ROST have their own formats and don't come through here.
 */
export const formatAdjusted = (v: number, decimals = 2): string => {
  const s = v.toFixed(decimals);
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return t === '-0' ? '0' : t;
};
/** Decimal places for normalized values under a benchmark basis. */
export const adjustedDecimals = (basis: string | undefined): number => (basis === 'per-game' ? 3 : 2);

/** A reported value: counts as integers, +/- signed, percentages to one decimal, TOI as m:ss. */
export function formatStat(key: StatKey, v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (key === 'shootingPct' || key === 'faceoffWinPct') return `${(v * 100).toFixed(1)}%`;
  if (key === 'toiPerGame') {
    const s = Math.round(v);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  if (key === 'plusMinus') return v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0';
  return String(v);
}

/**
 * The players the "Compare a player" search leaves out: only those already pinned (2026-12-01). Players on your roster stay searchable, so they can be found
 * and pinned from Player Rankings like anyone else (before, the roster was excluded because comparison players were separate from it).
 */
/** Name and team of a goalie: the player directory first, else the Player Rater's own list (goalies the directory lacks); undefined when neither knows them. */
export function goalieLookup(directory: ReadonlyMap<number, { name: string; team: string }>, names: Readonly<Record<string, readonly [string, string]>> | undefined, fileFirst = false): (nhlId: number) => { name: string; team: string } | undefined {
  // fileFirst (a completed season, 2026-12-02): the file's own name and the team he played for THAT season win over the directory's current team.
  return (id) => {
    const n = names?.[`nhl-${id}`];
    if (fileFirst && n) return { name: n[0], team: n[1] };
    const d = directory.get(id);
    if (d) return { name: d.name, team: d.team };
    return n ? { name: n[0], team: n[1] } : undefined;
  };
}

export const compareSearchExclude = (pinned: readonly number[]): ReadonlySet<number> => new Set(pinned);

/** Players whose name has a word starting with each word of the query (best match first by games played, then name). Skaters and goalies both use it. */
export function searchPlayers<T extends { nhlId: number; name: string; gamesPlayed: number }>(query: string, players: readonly T[], exclude: ReadonlySet<number>, limit = 8): T[] {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (words.length === 0 || words.join('').length < 2) return [];
  const out: T[] = [];
  for (const s of players) {
    if (exclude.has(s.nhlId)) continue;
    const name = normalizeName(s.name);
    if (words.every((w) => name.split(' ').some((part) => part.startsWith(w)))) out.push(s);
  }
  return out.sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name)).slice(0, limit);
}

/** Skaters in the stats snapshot whose name contains every word of the query. */
export const searchSkaters = (query: string, skaters: readonly SkaterStatLine[], exclude: ReadonlySet<number>, limit = 8): SkaterStatLine[] => searchPlayers(query, skaters, exclude, limit);

// ---------------------------------------------------------------------------
// Row order for the Player Evaluator tables

type Row = { source: 'roster' | 'comparison'; status: string; stats?: SkaterStatLine; adjusted?: Partial<Record<StatKey, number>> | null };

/**
 * Roster Evaluation's default order: rostered skaters with stats in roster order, each comparison
 * player inserted after the last one with the same NHL position (else the same group, forward or
 * defense; else at the end), then players without stats. Inputs are not changed.
 */
export function mergeComparisons<T extends Row>(roster: readonly T[], comparisons: readonly T[]): T[] {
  const ok = (r: T) => r.status === 'ok' && !!r.stats;
  const rows = roster.filter(ok);
  const isD = (p: SkaterPositionCode) => p === 'D';
  for (const c of comparisons.filter(ok)) {
    const pos = c.stats!.position;
    let at = -1;
    for (let i = 0; i < rows.length; i++) if (rows[i]!.stats!.position === pos) at = i;
    if (at < 0) for (let i = 0; i < rows.length; i++) if (isD(rows[i]!.stats!.position) === isD(pos)) at = i;
    rows.splice(at < 0 ? rows.length : at + 1, 0, c);
  }
  return [...rows, ...roster.filter((r) => !ok(r)), ...comparisons.filter((r) => !ok(r))];
}

/** A row's value for one column: normalized for counting stats, as reported otherwise. */
export function rowValue(r: Row, key: StatKey, scaled: boolean): number | null {
  if (!r.stats) return null;
  if (scaled) return r.adjusted?.[key] ?? null;
  return r.stats[key] ?? null;
}

/** Sort rows with stats on one column (missing values last); rows without stats stay at the end, in order. */
export function sortRows<T extends Row>(rows: readonly T[], key: StatKey, dir: 'desc' | 'asc', scaled: boolean, valueOf?: (r: T) => number | null): T[] {
  const sign = dir === 'desc' ? -1 : 1;
  const withStats = rows.filter((r) => r.status === 'ok' && r.stats);
  const rest = rows.filter((r) => !(r.status === 'ok' && r.stats));
  const sorted = [...withStats].sort((a, b) => {
    // valueOf: a column that isn't a stat (the Player Rater columns, 2026-11-29).
    const x = valueOf ? valueOf(a) : rowValue(a, key, scaled);
    const y = valueOf ? valueOf(b) : rowValue(b, key, scaled);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sign * (x - y);
  });
  return [...sorted, ...rest];
}

// ---------------------------------------------------------------------------
// League Settings categories in the Player Normalizer tables (2026-11-29)

/** The scoring category behind each stat column; S% and FO% are not categories, so they are never shown. */
export const STAT_CATEGORY: Partial<Record<StatKey, ScoringSkaterCategory>> = {
  goals: 'g', assists: 'a', points: 'pts', ppPoints: 'ppp', shPoints: 'shp', shots: 'sog', hits: 'hit', blockedShots: 'blk',
  penaltyMinutes: 'pim', faceoffWins: 'fow', plusMinus: 'pm', toiPerGame: 'atoi',
  ppGoals: 'ppg', ppAssists: 'ppa', shGoals: 'shg', shAssists: 'sha', stGoals: 'stpg', stAssists: 'stpa', stPoints: 'stp',
  gameWinningGoals: 'gwg', hatTricks: 'hat', defPoints: 'def', faceoffLosses: 'fol',
};

/** The stat columns whose category is selected in League Settings, in their original order. */
export const visibleStats = (stats: readonly StatKey[], selected: readonly string[]): StatKey[] =>
  stats.filter((k) => {
    const c = STAT_CATEGORY[k];
    return c !== undefined && selected.includes(c);
  });

/**
 * The ranking order when no column was clicked (owner decision 2026-12-01): the Player Rater, the same for All and every position, so the order never
 * rests on a stat the league does not score. Only a season without a Player Rater (completed seasons) falls back to a stat: Points when it is a selected
 * category, otherwise the first selected category's column.
 */
export const defaultRankKey = (hasRater: boolean, selected: readonly string[]): StatKey | 'pr' =>
  hasRater ? 'pr' : visibleStats(['points', ...STAT_GROUPS.find((g) => g.id === 'all')!.stats], selected)[0] ?? 'points';

/** Selected category columns with no number for any listed player (e.g. PPG in a completed season's file): said once under the table, never silently dashes. */
export function unavailableStats(shown: readonly StatKey[], lines: readonly SkaterStatLine[]): StatKey[] {
  const cat = new Set<StatKey>(CATEGORY_STATS);
  return lines.length === 0 ? [] : shown.filter((k) => cat.has(k) && lines.every((l) => statValue(l, k) === null));
}

/** Stat groups to offer, All first (as in the position selector; 2026-12-07) then Scoring, Peripherals, Rates, Research: Research when available, All always, the others only if they keep a column. */
export const availableGroups = (selected: readonly string[], research: boolean) => {
  const offered = STAT_GROUPS.filter((g) => (g.id === 'research' ? research : g.id === 'all' || visibleStats(g.stats, selected).length > 0));
  return [...offered.filter((g) => g.id === 'all'), ...offered.filter((g) => g.id !== 'all')];
};

/**
 * Rank rows on one value, highest first ('desc') or lowest first ('asc'); ties share a rank and list by GP (desc) then name;
 * rows without a value are listed last, unranked. Used by the mixed skater and goalie table in Player Rankings.
 */
export function rankMixed<T extends { name: string; gamesPlayed: number }>(rows: readonly T[], valueOf: (r: T) => number | null, dir: 'desc' | 'asc'): (T & { rank: number | null })[] {
  const sign = dir === 'desc' ? -1 : 1;
  const keyed = rows.map((r) => ({ r, v: valueOf(r) }));
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? b.r.gamesPlayed - a.r.gamesPlayed || a.r.name.localeCompare(b.r.name) : a.v === null ? 1 : -1;
    return a.v !== b.v ? sign * (a.v - b.v) : b.r.gamesPlayed - a.r.gamesPlayed || a.r.name.localeCompare(b.r.name);
  });
  let prev: { v: number; rank: number } | null = null;
  return keyed.map(({ r, v }, i) => {
    if (v === null) return { ...r, rank: null };
    const rank = prev && prev.v === v ? prev.rank : i + 1;
    prev = { v, rank };
    return { ...r, rank };
  });
}

/**
 * Which rank the POS RK column sorts by (2026-12-06 fix): the normalized position rank when Sort by is Normalized Stats, the regular one otherwise. It follows Sort by like every
 * other column; it used to follow Stat Display instead (only "Normalized Stats Only"), so with both stat sets displayed a normalized sort still ordered POS RK by the regular rank.
 * Completed-season totals have no normalized rank.
 */
export const posRankBasis = (totals: boolean, sortBasis: 'normalized' | 'actual'): 'regular' | 'normalized' => (!totals && sortBasis === 'normalized' ? 'normalized' : 'regular');

/**
 * The goalie-specific statistic columns (the selected goalie scoring categories, never GP) for a Position and Stats group (owner decision 2026-12-06).
 * Only Position = All or Goalies with Stats = All; Scoring, Peripherals, Rates and Research never carry them, and the skater positions never do.
 * They sit after the skater statistics and before the Research columns (GP stays first).
 */
export const goalieStatCols = (position: string, group: StatGroupId, selected: readonly GoalieCategory[]) =>
  (position === 'all' || position === 'G') && group === 'all' ? GOALIE_COLS.filter((c): c is (typeof GOALIE_COLS)[number] & { key: Exclude<GoalieCol, 'gp'>; cat: GoalieCategory } => !!c.cat && selected.includes(c.cat)) : [];

export type GoalieCol = 'gp' | 'gs' | 'w' | 'l' | 'otl' | 'so' | 'sv' | 'ga' | 'gaa' | 'svpct';
/** `cat`: the goalie scoring category behind the column (League Settings). Goalie statistics are not members of Scoring, Peripherals or Rates: they are their own set, shown only under Stats = All (`goalieStatCols`). */
export const GOALIE_COLS: { key: GoalieCol; short: string; title: string; cat?: GoalieCategory }[] = [
  { key: 'gp', short: 'GP', title: 'Games played' },
  // Every goalie scoring category has a column (2026-12-01; GS, L, OTL, SO and GA had none).
  { key: 'gs', short: 'GS', title: 'Games started', cat: 'gs' },
  { key: 'w', short: 'W', title: 'Wins', cat: 'w' },
  { key: 'l', short: 'L', title: 'Losses', cat: 'l' },
  { key: 'otl', short: 'OTL', title: 'Overtime losses', cat: 'otl' },
  { key: 'so', short: 'SO', title: 'Shutouts', cat: 'so' },
  { key: 'sv', short: 'SV', title: 'Saves', cat: 'sv' },
  { key: 'ga', short: 'GA', title: 'Goals against', cat: 'ga' },
  { key: 'gaa', short: 'GAA', title: 'Goals-against average', cat: 'gaa' },
  { key: 'svpct', short: 'SV%', title: 'Save percentage', cat: 'svpct' },
];
