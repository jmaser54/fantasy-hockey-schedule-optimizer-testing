/**
 * NHL Stats REST API (api.nhle.com/stats/rest) skater reports for Player
 * Evaluator. Behaviour verified on 2026-11-20 (docs/PROJECT_SOURCE_OF_TRUTH.md
 * §I): pages hold at most 100 rows whatever `limit` says, pagination is only
 * stable when sorted on the unique playerId, rows carry no gameTypeId (so the
 * query must always filter it), and the three reports cover the same players.
 * Like nhl.ts, every field we rely on is checked and anything unexpected throws.
 */
import type { SkaterPositionCode, SkaterStatLine } from '../format.ts';

export const STATS_BASE = 'https://api.nhle.com/stats/rest/en';
export const STATS_GAME_TYPE = 2;
export const STATS_PAGE_SIZE = 100;
export const STATS_REPORTS = ['summary', 'realtime', 'faceoffwins'] as const;
export type StatsReport = (typeof STATS_REPORTS)[number];
/** Generous ceiling (100 pages = 10,000 skaters) so a misbehaving API can't loop forever. */
const MAX_PAGES = 100;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const POSITION_CODES: readonly SkaterPositionCode[] = ['C', 'L', 'R', 'D'];

/**
 * The NHL Stats REST API validates `cayenneExp` (since 2026-12-17, docs §J "NHL Stats API request contract"): the clauses must be in canonical order, which every
 * accepted probe matches as clauses sorted as strings, or it answers HTTP 400 "Unsupported request (CANONICAL_ORDER)". A season report (isGame=false) accepts
 * the season clauses only: any gameDate clause is refused (GAME_DATE). A per-game or date-aggregated report (isGame=true) takes a gameDate range and no season.
 * Every filter is built here, and `canonicalFilter` sorts the clauses, so no caller can send another order.
 */
export const canonicalFilter = (clauses: readonly string[]): string => [...clauses].sort().join(' and ');

/** The season filter of a season report (isGame=false): the season to date. */
export const seasonFilter = (season: string): string =>
  canonicalFilter([`gameTypeId=${STATS_GAME_TYPE}`, `seasonId<=${season}`, `seasonId>=${season}`]);

/** The date filter of a per-game or date-aggregated report (isGame=true): regular-season games dated `from`..`to` (ET game dates, both included). */
export const dateRangeFilter = (from: string, to: string): string =>
  canonicalFilter([`gameDate<="${to} 23:59:59"`, `gameDate>="${from}"`, `gameTypeId=${STATS_GAME_TYPE}`]);

/** A date before the first regular-season game of `season` (e.g. 20262027 → 2026-07-01): the lower bound of the season-to-date aggregate. */
export const seasonStartBound = (season: string): string => `${season.slice(0, 4)}-07-01`;

/**
 * The NHL caps `total` of an isGame=true query at 10,000 rows (measured 2026-12-18: 2026-11-01..12-17 reports 10000 for 11,952 rows), so a result that
 * reaches it may be cut short. Callers must use shorter ranges.
 */
export const STATS_ROW_CAP = 10_000;

/** A season report's page (isGame=false, season to date), sorted on `sort`. */
export const seasonReportUrl = (path: string, season: string, start: number, sort: string): string =>
  `${STATS_BASE}/${path}?${new URLSearchParams({
    isAggregate: 'false',
    isGame: 'false',
    start: String(start),
    limit: String(STATS_PAGE_SIZE),
    sort: JSON.stringify([{ property: sort, direction: 'ASC' }]),
    cayenneExp: seasonFilter(season),
  })}`;

/**
 * A page of the season to date bounded at `upTo`: the per-game report aggregated over the dates seasonStartBound..upTo (isAggregate=true, isGame=true). Rows
 * carry every statistic of the season report, rates included, but no seasonId and no teamAbbrevs; team rows are keyed by franchiseId / franchiseName, with no
 * teamId (the API refuses a teamId sort here). Verified 2026-12-18 for the nine reports the pipeline uses: bounded after the newest game, every field equals the season report.
 */
export const seasonToDateUrl = (path: string, season: string, upTo: string, start: number, sort: string): string =>
  `${STATS_BASE}/${path}?${new URLSearchParams({
    isAggregate: 'true',
    isGame: 'true',
    start: String(start),
    limit: String(STATS_PAGE_SIZE),
    sort: JSON.stringify([{ property: sort, direction: 'ASC' }]),
    cayenneExp: dateRangeFilter(seasonStartBound(season), upTo),
  })}`;

/** Fetch every page of a report sorted on the unique `key`. Throws unless exactly `total` distinct rows came back, the total held, and it is under the row cap. */
export async function fetchPages(getJson: (url: string) => Promise<unknown>, label: string, key: string, url: (start: number) => string): Promise<{ rows: Json[]; firstPage: unknown }> {
  const rows: Json[] = [];
  let total: number | undefined;
  let firstPage: unknown;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await getJson(url(page * STATS_PAGE_SIZE));
    if (page === 0) firstPage = body;
    if (!isObj(body) || !Array.isArray(body.data) || !Number.isInteger(body.total)) throw new Error(`Stats API: ${label} response has no "data" array or integer "total"`);
    if (total === undefined) total = body.total as number;
    else if (body.total !== total) throw new Error(`Stats API: ${label} total changed during the fetch (${total} → ${String(body.total)})`);
    for (const [i, r] of body.data.entries()) {
      if (!isObj(r)) throw new Error(`Stats API: ${label} row ${page * STATS_PAGE_SIZE + i} is not an object`);
      rows.push(r);
    }
    if (body.data.length < STATS_PAGE_SIZE || rows.length >= total) break;
  }
  if (total !== undefined && total >= STATS_ROW_CAP) throw new Error(`Stats API: ${label} reports ${total} rows, the API's cap: the result may be cut short`);
  if (rows.length !== total) throw new Error(`Stats API: ${label} returned ${rows.length} rows; expected ${String(total)}`);
  const ids = new Set(rows.map((r) => String(r[key])));
  if (ids.size !== rows.length) throw new Error(`Stats API: ${label} returned ${rows.length - ids.size} duplicate ${key}s`);
  return { rows, firstPage };
}

/** Identity fields that only the season report carries; the season-to-date aggregate takes them from it. */
const IDENTITY_FIELDS = ['seasonId', 'teamAbbrevs', 'teamId', 'teamFullName'] as const;

/**
 * The season report bounded at `upTo`, in the season report's shape: the season-to-date aggregate's statistics, with the identity fields of the same player
 * (playerId) or team (franchiseName = teamFullName, verified for all 32 teams 2026-12-18) from the unbounded season report. A player or team in the aggregate but
 * not in the season report, or with more games in the bounded aggregate than in the whole season, means the two disagree: throws. One in the season report but
 * not in the aggregate played only after `upTo` and is left out, as the bound requires.
 */
export function boundSeasonRows(path: string, season: readonly Json[], toDate: readonly Json[]): Json[] {
  const team = path.startsWith('team/');
  const keyOf = (r: Json, inSeason: boolean) => String(team ? (inSeason ? r.teamFullName : r.franchiseName) : r.playerId);
  const bySeason = new Map(season.map((r) => [keyOf(r, true), r]));
  return toDate.map((r) => {
    const s = bySeason.get(keyOf(r, false));
    if (!s) throw new Error(`Stats API: ${path} ${team ? 'team' : 'player'} ${keyOf(r, false)} is in the season-to-date aggregate but not in the season report`);
    if (typeof r.gamesPlayed === 'number' && typeof s.gamesPlayed === 'number' && r.gamesPlayed > s.gamesPlayed) {
      throw new Error(`Stats API: ${path} ${keyOf(r, false)} has ${r.gamesPlayed} games to date but ${s.gamesPlayed} in the season report`);
    }
    const identity: Json = {};
    for (const f of IDENTITY_FIELDS) if (f in s && !(f in r)) identity[f] = s[f];
    return { ...r, ...identity };
  });
}

/** The sort key of a season-to-date aggregate: teams are keyed by franchise there. */
export const seasonToDateSort = (path: string, sort: string): string => (path.startsWith('team/') ? 'franchiseId' : sort);

/** The season-to-date aggregate's rows alone (no identity fields): what the cutoff's totals check compares. */
export async function fetchSeasonToDate(getJson: (url: string) => Promise<unknown>, path: string, season: string, upTo: string, sort: string): Promise<Json[]> {
  const key = seasonToDateSort(path, sort);
  return (await fetchPages(getJson, `${path} to ${upTo}`, key, (start) => seasonToDateUrl(path, season, upTo, start, key))).rows;
}

/**
 * A season report, the whole season to date or bounded at `upTo` (the completed-night cutoff), in the season report's shape. Bounded, it is the season report
 * joined with the season-to-date aggregate (boundSeasonRows): the API refuses a season report with a gameDate clause since 2026-12-17.
 */
export async function fetchSeasonRows(getJson: (url: string) => Promise<unknown>, path: string, season: string, sort: string, upTo?: string): Promise<{ rows: Json[]; firstPage: unknown }> {
  const whole = await fetchPages(getJson, path, sort, (start) => seasonReportUrl(path, season, start, sort));
  if (!upTo) return whole;
  return { rows: boundSeasonRows(path, whole.rows, await fetchSeasonToDate(getJson, path, season, upTo, sort)), firstPage: whole.firstPage };
}

export function statsPageUrl(report: StatsReport, season: string, start: number): string {
  return seasonReportUrl(`skater/${report}`, season, start, 'playerId');
}

/** One page → its rows and the API's reported total. */
export function parseStatsPage(body: unknown, report: StatsReport): { rows: Json[]; total: number } {
  if (!isObj(body) || !Array.isArray(body.data) || !Number.isInteger(body.total)) {
    throw new Error(`Stats API: ${report} response has no "data" array or integer "total"`);
  }
  const rows = body.data.map((r, i) => {
    if (!isObj(r)) throw new Error(`Stats API: ${report} row ${i} is not an object`);
    return r;
  });
  return { rows, total: body.total as number };
}

/**
 * Fetch a skater season report, bounded at `upTo` when given (fetchSeasonRows). Throws unless exactly `total` distinct players came back and the total didn't
 * change mid-fetch.
 */
export async function fetchStatsReport(
  getJson: (url: string) => Promise<unknown>,
  report: StatsReport,
  season: string,
  upTo?: string,
): Promise<{ rows: Json[]; firstPage: unknown }> {
  return fetchSeasonRows(getJson, `skater/${report}`, season, 'playerId', upTo);
}

function int(row: Json, key: string, report: StatsReport): number {
  const v = row[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`Stats API: ${report} player ${String(row.playerId)} has no integer "${key}"`);
  return v;
}
function num(row: Json, key: string, report: StatsReport): number {
  const v = row[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`Stats API: ${report} player ${String(row.playerId)} has no number "${key}"`);
  return v;
}
function numOrNull(row: Json, key: string, report: StatsReport): number | null {
  if (row[key] === null) return null;
  return num(row, key, report);
}
function str(row: Json, key: string, report: StatsReport): string {
  const v = row[key];
  if (typeof v !== 'string' || !v) throw new Error(`Stats API: ${report} player ${String(row.playerId)} has no "${key}"`);
  return v;
}

/**
 * Join the three reports on playerId into V1 stat lines (sorted by nhlId).
 * Throws if the reports cover different players, disagree on games played,
 * or any row is for another season.
 */
const optInt = <K extends string>(key: K, v: unknown): Partial<Record<K, number>> => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? ({ [key]: v } as Record<K, number>) : {});

export function joinSkaterStats(reports: Record<StatsReport, readonly Json[]>, season: string): SkaterStatLine[] {
  const byId = (report: StatsReport) => {
    const m = new Map<number, Json>();
    for (const r of reports[report]) {
      const id = int(r, 'playerId', report);
      if (m.has(id)) throw new Error(`Stats API: ${report} lists player ${id} twice`);
      if (String(r.seasonId) !== season) throw new Error(`Stats API: ${report} player ${id} is for season ${String(r.seasonId)}`);
      m.set(id, r);
    }
    return m;
  };
  const summary = byId('summary');
  const realtime = byId('realtime');
  const faceoffs = byId('faceoffwins');
  for (const [name, m] of [['realtime', realtime], ['faceoffwins', faceoffs]] as const) {
    const missing = [...summary.keys()].filter((id) => !m.has(id));
    const extra = [...m.keys()].filter((id) => !summary.has(id));
    if (missing.length || extra.length) {
      throw new Error(`Stats API: summary and ${name} cover different players (missing ${missing.slice(0, 5).join(',') || 'none'}; extra ${extra.slice(0, 5).join(',') || 'none'})`);
    }
  }
  const lines: SkaterStatLine[] = [];
  for (const [id, s] of summary) {
    const rt = realtime.get(id)!;
    const fo = faceoffs.get(id)!;
    const gamesPlayed = int(s, 'gamesPlayed', 'summary');
    if (int(rt, 'gamesPlayed', 'realtime') !== gamesPlayed || int(fo, 'gamesPlayed', 'faceoffwins') !== gamesPlayed) {
      throw new Error(`Stats API: reports disagree on games played for player ${id}`);
    }
    const position = str(s, 'positionCode', 'summary') as SkaterPositionCode;
    if (!POSITION_CODES.includes(position)) throw new Error(`Stats API: player ${id} has unexpected position ${position}`);
    lines.push({
      nhlId: id,
      name: str(s, 'skaterFullName', 'summary'),
      teams: str(s, 'teamAbbrevs', 'summary').split(',').map((t) => t.trim()),
      position,
      gamesPlayed,
      goals: int(s, 'goals', 'summary'),
      assists: int(s, 'assists', 'summary'),
      points: int(s, 'points', 'summary'),
      plusMinus: int(s, 'plusMinus', 'summary'),
      penaltyMinutes: int(s, 'penaltyMinutes', 'summary'),
      ppPoints: int(s, 'ppPoints', 'summary'),
      shPoints: int(s, 'shPoints', 'summary'),
      shots: int(s, 'shots', 'summary'),
      hits: int(rt, 'hits', 'realtime'),
      blockedShots: int(rt, 'blockedShots', 'realtime'),
      faceoffWins: int(fo, 'totalFaceoffWins', 'faceoffwins'),
      shootingPct: numOrNull(s, 'shootingPct', 'summary'),
      faceoffWinPct: numOrNull(s, 'faceoffWinPct', 'summary'),
      toiPerGame: num(s, 'timeOnIcePerGame', 'summary'),
      // Player Rater categories (2026-11-29): read leniently, so a missing field is left out, never 0.
      ...optInt('ppGoals', s.ppGoals),
      ...optInt('shGoals', s.shGoals),
      ...optInt('gameWinningGoals', s.gameWinningGoals),
      ...optInt('faceoffLosses', fo.totalFaceoffLosses),
    });
  }
  return lines.sort((a, b) => a.nhlId - b.nhlId);
}
