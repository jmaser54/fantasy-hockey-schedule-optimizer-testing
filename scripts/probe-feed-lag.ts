/**
 * Feed-lag probe (read-only diagnostic; NOT part of the data pipeline, publishes nothing, writes only under data-raw/feed-lag-probe/).
 *
 * Question: after an NHL game ends, when does it show up in (a) the per-game reports the Insights window uses (isGame=true, by gameDate)
 * and (b) the season-total reports the stats snapshot uses (isGame=false), does an in-progress game leak into either, and do the two agree?
 *
 * It polls, for one ET game date, the SAME endpoints the pipeline uses (URLs come from the pipeline's own builders: fetchRange,
 * fetchStatsReport, fetchSeasonReport), plus api-web game states for timestamps. The first poll is the baseline of the season totals; every
 * later poll attributes totals that moved since the baseline to games, and compares each player's total change with the player's game rows.
 * Run by .github/workflows/probe-feed-lag.yml (the dev container cannot reach the NHL APIs). Imports pipeline code, changes none of it.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fetchRange, GAME_REPORTS, type GameReport } from '../src/data/pipeline/gamelog.ts';
import { fetchSeasonReport } from '../src/data/pipeline/insightsInputs.ts';
import { NHL_BASE } from '../src/data/pipeline/nhl.ts';
import { fetchStatsReport, STATS_REPORTS } from '../src/data/pipeline/stats.ts';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const FINAL = new Set(['FINAL', 'OFF']);
const LIVE = new Set(['LIVE', 'CRIT']);

export interface Config {
  season: string;
  /** ET game date (YYYY-MM-DD) whose games are watched. */
  date: string;
  intervalMs: number;
  durationMs: number;
  /** Stop early once every game has been final and unchanged this long. 0 = never stop early. */
  settleMs: number;
  outDir: string;
}
export interface Deps {
  getJson: (url: string) => Promise<unknown>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
  requests: () => number;
}

export interface GameState { id: string; state: string; startUtc: string | null; away: string; home: string }

/** api-web /score/{date} (games[]) or /schedule/{date} (gameWeek[].games[]). Regular season games only when the type is given. */
export function parseStates(body: unknown, date: string): GameState[] {
  if (!isObj(body)) return [];
  let list: unknown[] = [];
  if (Array.isArray(body.games)) list = body.games;
  else if (Array.isArray(body.gameWeek)) list = (body.gameWeek as unknown[]).filter((d): d is Json => isObj(d) && d.date === date).flatMap((d) => (Array.isArray(d.games) ? (d.games as unknown[]) : []));
  const out: GameState[] = [];
  for (const g of list) {
    if (!isObj(g) || (g.gameType !== undefined && g.gameType !== 2)) continue;
    const abbrev = (t: unknown) => (isObj(t) ? (typeof t.abbrev === 'string' ? t.abbrev : isObj(t.abbrev) && typeof t.abbrev.default === 'string' ? t.abbrev.default : '') : '');
    out.push({ id: String(g.id), state: typeof g.gameState === 'string' ? g.gameState : 'unknown', startUtc: typeof g.startTimeUTC === 'string' ? g.startTimeUTC : null, away: abbrev(g.awayTeam), home: abbrev(g.homeTeam) });
  }
  return out;
}

export type StateStatus = 'ok' | 'empty' | 'unavailable';
/** True when the body has a shape parseStates understands, so that an empty result is a real "no games" and not an unrecognised answer. */
export function isRecognizedStates(body: unknown, date: string): boolean {
  if (!isObj(body)) return false;
  if (Array.isArray(body.games)) return true;
  return Array.isArray(body.gameWeek) && (body.gameWeek as unknown[]).some((d) => isObj(d) && d.date === date && Array.isArray(d.games));
}

const NON_ADDITIVE = /(pct|percent|per(game|60|\d)|avg|average|ratio|rank|seasonid|playerid)/i;
const lastTeam = (v: unknown) => (typeof v === 'string' ? (v.split(',').at(-1) ?? '').trim() : '');

interface Totals { skaters: Map<string, Json>; goalies: Map<string, Json> }
async function collectTotals(d: Deps, season: string): Promise<Totals> {
  const skaters = new Map<string, Json>();
  for (const report of STATS_REPORTS) {
    const { rows } = await fetchStatsReport(d.getJson, report, season);
    for (const r of rows) {
      const id = String(r.playerId);
      const cur = skaters.get(id) ?? { _name: r.skaterFullName, _team: lastTeam(r.teamAbbrevs) };
      for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !NON_ADDITIVE.test(k)) cur[`${report}.${k}`] = v;
      skaters.set(id, cur);
    }
  }
  const goalies = new Map<string, Json>();
  for (const r of await fetchSeasonReport(d.getJson, 'goalie/summary', season, 'playerId')) {
    const cur: Json = { _name: r.goalieFullName, _team: lastTeam(r.teamAbbrevs) };
    for (const [k, v] of Object.entries(r)) if (typeof v === 'number' && !NON_ADDITIVE.test(k)) cur[`goalie.${k}`] = v;
    goalies.set(String(r.playerId), cur);
  }
  return { skaters, goalies };
}

interface GameLogs { counts: Record<string, number>; teams: Set<string>; hash: string; skaters: Map<string, Json>; goalies: Map<string, Json> }
async function collectLogs(d: Deps, date: string, errors: string[]): Promise<{ games: Map<string, GameLogs>; failed: GameReport[] }> {
  const games = new Map<string, GameLogs>();
  const failed: GameReport[] = [];
  const hashes = new Map<string, ReturnType<typeof createHash>>();
  for (const report of Object.keys(GAME_REPORTS) as GameReport[]) {
    let rows: Json[] = [];
    try {
      rows = await fetchRange(d.getJson, report, date, date);
    } catch (e) {
      failed.push(report);
      errors.push(`game report ${report}: ${(e as Error).message.slice(0, 200)}`);
    }
    for (const r of rows) {
      const id = String(r.gameId);
      const g: GameLogs = games.get(id) ?? { counts: {}, teams: new Set<string>(), hash: '', skaters: new Map(), goalies: new Map() };
      g.counts[report] = (g.counts[report] ?? 0) + 1;
      if (typeof r.teamAbbrev === 'string') g.teams.add(r.teamAbbrev);
      if (report === 'summary') g.skaters.set(String(r.playerId), r);
      if (report === 'goalie') g.goalies.set(String(r.playerId), r);
      games.set(id, g);
      const h = hashes.get(id) ?? createHash('sha1');
      h.update(`${report}|${JSON.stringify(r)}\n`);
      hashes.set(id, h);
    }
  }
  for (const [id, g] of games) g.hash = hashes.get(id)!.digest('hex').slice(0, 12);
  return { games, failed };
}

/**
 * ok = games found. empty = BOTH sources answered with a well-formed response that has no games (a confirmed empty schedule).
 * unavailable = anything else without games: a request failed or an answer was not recognised, so nothing is known about the schedule.
 */
async function collectStates(d: Deps, date: string, errors: string[]): Promise<{ states: GameState[]; source: string; status: StateStatus }> {
  let emptyAnswers = 0;
  const paths = [`score/${date}`, `schedule/${date}`];
  for (const path of paths) {
    try {
      const body = await d.getJson(`${NHL_BASE}/${path}`);
      const states = parseStates(body, date);
      if (states.length) return { states, source: path.split('/')[0]!, status: 'ok' };
      if (isRecognizedStates(body, date)) emptyAnswers++;
      else errors.push(`api-web ${path}: response not recognised`);
    } catch (e) {
      errors.push(`api-web ${path}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return { states: [], source: 'none', status: emptyAnswers === paths.length ? 'empty' : 'unavailable' };
}

export interface GameView {
  gameId: string;
  matchup: string;
  state: string;
  startUtc: string | null;
  /** Row counts of the reports that were fetched this poll (a report that failed is absent, not zero). */
  logRows: Record<string, number>;
  /** Hash of the game's rows when every report was fetched; on a poll with a failed report, the last hash from a complete poll ('' if none yet). */
  logHash: string;
  /** Per-game reports that failed this poll: this poll's row data for the game is incomplete and proves nothing about absence or change. */
  incompleteReports: string[];
  /** Skaters/goalies of the two teams whose season totals moved since the baseline poll. */
  totalsMovedPlayers: number;
  /** ...whose games played went up since the baseline. */
  totalsGpUp: number;
  /** Comparable only for a game that had no rows and was not final at the baseline. */
  comparable: boolean;
  compared: number;
  matched: number;
  totalsAhead: number;
  logsAhead: number;
  mixed: number;
  /** Players whose totals moved but who have no game row yet. */
  movedWithoutRows: number;
  examples: string[];
}
export interface PollRecord {
  n: number; startedAt: string; finishedAt: string; requests: number; stateSource: string;
  /** ok = games found; empty = both api-web sources confirmed no games; unavailable = the schedule is unknown this poll. */
  stateStatus: StateStatus;
  /** Whether the season-totals baseline exists as of this poll (it is taken at the first poll with both totals and a usable state answer). */
  baselineSet: boolean;
  /** Per-game reports that failed this poll (whether or not any game is known). */
  failedReports: string[];
  errors: string[]; games: GameView[];
}
/** Consecutive polls with no game found and an unavailable schedule after which the run gives up (about an hour at the default interval). */
export const MAX_UNAVAILABLE_POLLS = 12;

const SKATER_CMP: [string, string][] = [['goals', 'summary.goals'], ['assists', 'summary.assists'], ['points', 'summary.points'], ['shots', 'summary.shots'], ['plusMinus', 'summary.plusMinus'], ['penaltyMinutes', 'summary.penaltyMinutes']];
const GOALIE_CMP: [string, string][] = [['saves', 'goalie.saves'], ['shotsAgainst', 'goalie.shotsAgainst'], ['goalsAgainst', 'goalie.goalsAgainst'], ['timeOnIce', 'goalie.timeOnIce']];

const moved = (a: Json | undefined, b: Json | undefined) => !!a && !!b && Object.keys(b).some((k) => !k.startsWith('_') && typeof b[k] === 'number' && a[k] !== b[k]);
const gpUp = (a: Json | undefined, b: Json | undefined, key: string) => !!a && !!b && typeof a[key] === 'number' && typeof b[key] === 'number' && (b[key] as number) > (a[key] as number);

/** One game at one poll, from the logs, the states and the totals now against the baseline. Pure. */
export function viewGame(id: string, st: GameState | undefined, logs: GameLogs | undefined, base: Totals, now: Totals, baselineClean: boolean, incompleteReports: string[] = []): GameView {
  const teams = new Set<string>(st ? [st.away, st.home] : logs?.teams ?? []);
  const v: GameView = {
    gameId: id, matchup: st ? `${st.away}@${st.home}` : [...teams].join('/'), state: st?.state ?? 'unknown', startUtc: st?.startUtc ?? null,
    logRows: logs?.counts ?? {}, logHash: logs?.hash ?? '', incompleteReports, totalsMovedPlayers: 0, totalsGpUp: 0, comparable: baselineClean, compared: 0, matched: 0, totalsAhead: 0, logsAhead: 0, mixed: 0, movedWithoutRows: 0, examples: [],
  };
  // The player rows come from the summary (skaters) and goalie reports; when either failed, a missing player row proves nothing.
  const playerRowsIncomplete = incompleteReports.includes('summary') || incompleteReports.includes('goalie');
  const withRows = new Set([...(logs?.skaters.keys() ?? []), ...(logs?.goalies.keys() ?? [])]);
  for (const [pool, key] of [[now.skaters, 'summary.gamesPlayed'], [now.goalies, 'goalie.gamesPlayed']] as const) {
    const basePool = pool === now.skaters ? base.skaters : base.goalies;
    for (const [pid, cur] of pool) {
      if (!teams.has(String(cur._team))) continue;
      const was = basePool.get(pid);
      if (moved(was, cur)) {
        v.totalsMovedPlayers++;
        if (!withRows.has(pid) && !playerRowsIncomplete) v.movedWithoutRows++;
      }
      if (gpUp(was, cur, key)) v.totalsGpUp++;
    }
  }
  if (!baselineClean || !logs || playerRowsIncomplete) return v;
  const compare = (rows: Map<string, Json>, pool: Map<string, Json>, basePool: Map<string, Json>, fields: [string, string][], gpKey: string) => {
    for (const [pid, row] of rows) {
      const was = basePool.get(pid);
      const cur = pool.get(pid);
      if (!was || !cur) continue;
      let up = 0;
      let down = 0;
      const diffs: string[] = [];
      for (const [logField, totalKey] of [...fields, ['__gp', gpKey] as [string, string]]) {
        const logVal = logField === '__gp' ? 1 : row[logField];
        if (typeof logVal !== 'number' || typeof cur[totalKey] !== 'number' || typeof was[totalKey] !== 'number') continue;
        const delta = (cur[totalKey] as number) - (was[totalKey] as number);
        if (delta > logVal) up++;
        else if (delta < logVal) down++;
        if (delta !== logVal) diffs.push(`${logField === '__gp' ? 'GP' : logField}: totals ${delta >= 0 ? '+' : ''}${delta} vs game ${logVal}`);
      }
      v.compared++;
      if (!up && !down) v.matched++;
      else if (up && !down) v.totalsAhead++;
      else if (down && !up) v.logsAhead++;
      else v.mixed++;
      if ((up || down) && v.examples.length < 6) v.examples.push(`${String(cur._name)} (${pid}): ${diffs.join('; ')}`);
    }
  };
  compare(logs.skaters, now.skaters, base.skaters, SKATER_CMP, 'summary.gamesPlayed');
  compare(logs.goalies, now.goalies, base.goalies, GOALIE_CMP, 'goalie.gamesPlayed');
  return v;
}

export interface GameTimeline {
  gameId: string;
  matchup: string;
  startUtc: string | null;
  baselineState: string;
  firstLive: string | null;
  firstFinal: string | null;
  firstRows: string | null;
  allReportsRows: string | null;
  firstTotalsMoved: string | null;
  totalsAndRowsAgree: string | null;
  rowsStableSince: string | null;
  /** Polls in which the game was in progress and either source already reflected it. */
  inProgressLeak: { n: number; at: string; rows: number; totalsMoved: number }[];
  rowChangesAfterFinal: string[];
  /** Polls in which a per-game report failed, so this game's rows were incomplete. */
  incompletePolls: { n: number; at: string; reports: string[] }[];
  lastView: GameView | null;
  /** The poll interval before each first-seen time is the uncertainty of that time. */
  previousPollBefore: Record<string, string | null>;
}

export function buildTimelines(polls: PollRecord[]): GameTimeline[] {
  const byGame = new Map<string, { at: string; v: GameView }[]>();
  polls.forEach((p) => p.games.forEach((v) => byGame.set(v.gameId, [...(byGame.get(v.gameId) ?? []), { at: p.finishedAt, v }])));
  const out: GameTimeline[] = [];
  for (const [id, series] of byGame) {
    const first = (pred: (v: GameView) => boolean): { at: string; prev: string | null } | null => {
      const i = series.findIndex((s) => pred(s.v));
      return i < 0 ? null : { at: series[i]!.at, prev: i > 0 ? series[i - 1]!.at : null };
    };
    const total = (v: GameView) => Object.values(v.logRows).reduce((a, b) => a + b, 0);
    const f = {
      live: first((v) => LIVE.has(v.state)), fin: first((v) => FINAL.has(v.state)), rows: first((v) => total(v) > 0), all: first((v) => Object.keys(GAME_REPORTS).every((r) => (v.logRows[r] ?? 0) > 0)),
      moved: first((v) => v.totalsMovedPlayers > 0),
      agree: first((v) => v.comparable && v.compared > 0 && v.matched === v.compared && v.movedWithoutRows === 0),
    };
    const lastHash = series.at(-1)!.v.logHash;
    let stableIdx = series.length - 1;
    while (stableIdx > 0 && series[stableIdx - 1]!.v.logHash === lastHash) stableIdx--;
    // A change after the game was final: a hash from a COMPLETE poll that differs from the last hash of a complete poll. Incomplete polls carry the last valid
    // hash forward (see runProbe), and a game with no valid hash yet ('') has nothing to change from.
    const changes: string[] = [];
    let seenFinal = false;
    let lastValid = '';
    series.forEach((s) => {
      const complete = s.v.incompleteReports.length === 0;
      if (FINAL.has(s.v.state)) {
        if (seenFinal && complete && s.v.logHash && lastValid && s.v.logHash !== lastValid) changes.push(s.at);
        seenFinal = true;
      }
      if (complete && s.v.logHash) lastValid = s.v.logHash;
    });
    out.push({
      gameId: id, matchup: series[0]!.v.matchup, startUtc: series.find((s) => s.v.startUtc)?.v.startUtc ?? null, baselineState: series[0]!.v.state,
      firstLive: f.live?.at ?? null, firstFinal: f.fin?.at ?? null, firstRows: f.rows?.at ?? null, allReportsRows: f.all?.at ?? null, firstTotalsMoved: f.moved?.at ?? null,
      totalsAndRowsAgree: f.agree?.at ?? null, rowsStableSince: total(series.at(-1)!.v) > 0 ? series[stableIdx]!.at : null,
      inProgressLeak: series.flatMap((s, i) => (LIVE.has(s.v.state) && (total(s.v) > 0 || s.v.totalsMovedPlayers > 0) ? [{ n: i + 1, at: s.at, rows: total(s.v), totalsMoved: s.v.totalsMovedPlayers }] : [])),
      rowChangesAfterFinal: changes, incompletePolls: series.flatMap((s, i) => (s.v.incompleteReports.length ? [{ n: i + 1, at: s.at, reports: s.v.incompleteReports }] : [])), lastView: series.at(-1)!.v,
      previousPollBefore: { final: f.fin?.prev ?? null, rows: f.rows?.prev ?? null, totalsMoved: f.moved?.prev ?? null, agree: f.agree?.prev ?? null },
    });
  }
  return out.sort((a, b) => (a.startUtc ?? '').localeCompare(b.startUtc ?? '') || a.gameId.localeCompare(b.gameId));
}

const mins = (a: string | null, b: string | null) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null);
const et = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : '-');

export function renderReport(cfg: Config, polls: PollRecord[], tl: GameTimeline[]): string {
  const L: string[] = [];
  const intervalMin = Math.round(cfg.intervalMs / 60000);
  L.push(`# NHL feed-lag probe, games of ${cfg.date} (season ${cfg.season})`, '', `${polls.length} polls every ~${intervalMin} min (${polls[0]?.startedAt ?? '-'} to ${polls.at(-1)?.finishedAt ?? '-'} UTC); ${polls.at(-1)?.requests ?? 0} requests in total. Every time is the END of a poll, so a first-seen time is accurate to the poll interval (the event happened between the previous poll and this one). Times in ET. "Lag" is minutes after the first poll that saw the game FINAL/OFF.`, '');
  L.push('| Game | Start ET | Final seen | Rows first | All 7 reports | Totals first moved | Totals = rows | Rows unchanged since |', '|---|---|---|---|---|---|---|---|');
  for (const g of tl) {
    const lag = (t: string | null) => (t ? `${et(t)} (${mins(g.firstFinal, t) ?? '?'} min)` : 'never');
    L.push(`| ${g.matchup} ${g.gameId} | ${et(g.startUtc)} | ${g.firstFinal ? et(g.firstFinal) : g.baselineState === 'unknown' ? 'state n/a' : 'not final'} | ${lag(g.firstRows)} | ${lag(g.allReportsRows)} | ${lag(g.firstTotalsMoved)} | ${g.lastView?.comparable ? lag(g.totalsAndRowsAgree) : 'not comparable (final or rows at baseline)'} | ${g.rowsStableSince ? et(g.rowsStableSince) : '-'} |`);
  }
  L.push('', '## In-progress games', '');
  const leaks = tl.filter((g) => g.inProgressLeak.length);
  if (!tl.some((g) => g.firstLive)) L.push('No game was seen in progress during the run, so this question is not answered by this run.');
  else if (!leaks.length) L.push('Every game seen in progress had NO game rows and NO moved season totals while it was in progress.');
  else for (const g of leaks) L.push(`- ${g.matchup} ${g.gameId}: in progress in ${g.inProgressLeak.length} polls with rows or moved totals (first: poll ${g.inProgressLeak[0]!.n}, ${g.inProgressLeak[0]!.rows} rows, ${g.inProgressLeak[0]!.totalsMoved} players' totals moved).`);
  L.push('', '## Totals against game rows (last poll, comparable games only)', '');
  for (const g of tl.filter((x) => x.lastView?.comparable)) {
    const v = g.lastView!;
    L.push(`- ${g.matchup} ${g.gameId}: compared ${v.compared}; equal ${v.matched}; totals ahead of rows ${v.totalsAhead}; rows ahead of totals ${v.logsAhead}; mixed ${v.mixed}; totals moved but no row ${v.movedWithoutRows}.${v.examples.length ? ` Examples: ${v.examples.join(' | ')}` : ''}`);
  }
  L.push('', '## Row changes after the game was final', '');
  const ch = tl.filter((g) => g.rowChangesAfterFinal.length);
  L.push(ch.length ? ch.map((g) => `- ${g.matchup} ${g.gameId}: rows changed at ${g.rowChangesAfterFinal.map(et).join(', ')} ET`).join('\n') : 'None observed during the run (NHL corrections can arrive 12-30 h later; this run covers a few hours).');
  L.push('', '## Data quality', '');
  const unavailable = polls.filter((p) => p.stateStatus === 'unavailable');
  const last = polls.at(-1);
  if (last?.stateStatus === 'empty' && !tl.length) L.push(`- CONFIRMED EMPTY SCHEDULE: both api-web sources answered with a well-formed response that has no games for ${cfg.date}, and no game rows exist.`);
  else if (!tl.length) L.push(`- NO GAMES OBSERVED, schedule UNAVAILABLE: the game-state endpoints did not give a usable answer in ${unavailable.length} of ${polls.length} polls, so this run cannot say whether ${cfg.date} had games.`);
  if (unavailable.length && tl.length) L.push(`- Game-state endpoints unavailable in ${unavailable.length} of ${polls.length} polls (polls ${unavailable.map((p) => p.n).join(', ')}); those polls have no game states.`);
  const firstBase = polls.find((p) => p.baselineSet);
  L.push(firstBase ? (firstBase.n > 1 ? `- Season-totals baseline taken at poll ${firstBase.n} (earlier polls had no totals or no usable game states); comparisons only cover games not final at that poll.` : '- Season-totals baseline taken at poll 1.') : '- NO season-totals baseline was ever taken, so totals could not be compared with game rows.');
  const incomplete = tl.filter((g) => g.incompletePolls.length);
  if (incomplete.length) {
    L.push('- INCOMPLETE per-game data (a report failed, so these polls neither confirm absence nor count as a change; the last complete hash was kept):');
    for (const g of incomplete) L.push(`  - ${g.matchup} ${g.gameId}: polls ${g.incompletePolls.map((x) => `${x.n} (${x.reports.join(', ')})`).join('; ')}`);
  }
  const failedPolls = polls.filter((p) => p.failedReports.length);
  if (failedPolls.length) L.push(`- Per-game report failures in ${failedPolls.length} of ${polls.length} polls: ${failedPolls.slice(0, 12).map((p) => `poll ${p.n} (${p.failedReports.join(', ')})`).join('; ')}${failedPolls.length > 12 ? '; ...' : ''}. A failed report is treated as missing data, never as "no rows" or a change.`);
  else L.push('- Every poll fetched all seven per-game reports.');
  const errs = polls.flatMap((p) => p.errors.map((e) => `poll ${p.n}: ${e}`));
  L.push('', '## Errors', '', errs.length ? errs.slice(0, 40).map((e) => `- ${e}`).join('\n') : 'None.');
  return L.join('\n');
}

export function isSettled(cfg: Config, polls: PollRecord[], nowMs: number): boolean {
  if (cfg.settleMs <= 0 || polls.length < 3) return false;
  const tl = buildTimelines(polls);
  if (!tl.length) return false;
  return tl.every((g) => {
    if (!g.firstFinal || nowMs - Date.parse(g.firstFinal) < cfg.settleMs) return false;
    const last = g.lastView;
    if (!last || last.incompleteReports.length) return false;
    const stable = g.rowsStableSince ? nowMs - Date.parse(g.rowsStableSince) >= cfg.settleMs : false;
    return stable && (!last.comparable || last.movedWithoutRows === 0);
  });
}

export async function runProbe(cfg: Config, d: Deps, onPoll: (p: PollRecord) => void = () => undefined): Promise<PollRecord[]> {
  const polls: PollRecord[] = [];
  const start = d.now();
  let base: Totals | null = null;
  const baseState = new Map<string, string>();
  const baseRows = new Map<string, number>();
  /** The last hash of each game from a poll in which every per-game report was fetched. */
  const lastValidHash = new Map<string, string>();
  let unavailableStreak = 0;
  for (let n = 1; ; n++) {
    const startedAt = new Date(d.now()).toISOString();
    const errors: string[] = [];
    const before = d.requests();
    let totals: Totals | null = null;
    try {
      totals = await collectTotals(d, cfg.season);
    } catch (e) {
      errors.push(`season totals: ${(e as Error).message.slice(0, 200)}`);
    }
    const { games: logs, failed } = await collectLogs(d, cfg.date, errors);
    const { states, source, status } = await collectStates(d, cfg.date, errors);
    // The baseline needs the game states as well (a game's state at the baseline decides whether it can be compared), so an unavailable state endpoint postpones it.
    if (totals && !base && status !== 'unavailable') {
      base = totals;
      states.forEach((s) => baseState.set(s.id, s.state));
      logs.forEach((g, id) => baseRows.set(id, Object.values(g.counts).reduce((a, b) => a + b, 0)));
    }
    const ids = new Set([...states.map((s) => s.id), ...logs.keys()]);
    const games: GameView[] = [];
    for (const id of [...ids].sort()) {
      const st = states.find((s) => s.id === id);
      // A game is comparable only when it was not final and had no rows at the baseline poll (otherwise the baseline already contains it).
      const clean = !!base && !FINAL.has(baseState.get(id) ?? 'unknown') && (baseRows.get(id) ?? 0) === 0 && baseState.has(id);
      const v = totals && base ? viewGame(id, st, logs.get(id), base, totals, clean, failed) : viewGame(id, st, logs.get(id), { skaters: new Map(), goalies: new Map() }, { skaters: new Map(), goalies: new Map() }, false, failed);
      // A poll with a failed report must not look like a change: keep the last hash from a complete poll.
      if (failed.length) v.logHash = lastValidHash.get(id) ?? '';
      else if (v.logHash) lastValidHash.set(id, v.logHash);
      games.push(v);
    }
    const rec: PollRecord = { n, startedAt, finishedAt: new Date(d.now()).toISOString(), requests: d.requests() - before, stateSource: source, stateStatus: status, baselineSet: !!base, failedReports: failed, errors, games };
    polls.push(rec);
    onPoll(rec);
    d.log(`poll ${n}: ${games.map((g) => `${g.matchup}=${g.state}/rows${Object.values(g.logRows).reduce((a, b) => a + b, 0)}/moved${g.totalsMovedPlayers}`).join(' ') || 'no games'}${errors.length ? ` (${errors.length} errors)` : ''}`);
    if (!games.length) {
      if (status === 'empty') {
        d.log(`Confirmed empty schedule for ${cfg.date} (both api-web sources answered, no games, no game rows).`);
        break;
      }
      unavailableStreak++;
      d.log(`Game-state endpoints unavailable and no game rows yet (${unavailableStreak} of ${MAX_UNAVAILABLE_POLLS} polls); trying again next poll.`);
      if (unavailableStreak >= MAX_UNAVAILABLE_POLLS) {
        d.log('Giving up: the schedule stayed unavailable.');
        break;
      }
    } else unavailableStreak = 0;
    if (d.now() - start + cfg.intervalMs > cfg.durationMs || isSettled(cfg, polls, d.now())) break;
    await d.sleep(Math.max(0, start + n * cfg.intervalMs - d.now()));
  }
  return polls;
}

export const REQUEST_TIMEOUT_MS = 30_000;
/**
 * The probe's HTTP getter, handed to the pipeline's fetch functions (they take the getter as an argument, so no shared code changes). Every request has an
 * overall timeout (headers and body: the signal stays attached while the body is read); 3 tries with 2 s and 4 s pauses; a short pause after each response.
 */
export function makeGetJson(o: { fetch: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>; onRequest?: () => void; timeoutMs?: number; attempts?: number; pauseMs?: number; sleep?: (ms: number) => Promise<void> }) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return async (url: string): Promise<unknown> => {
    let last: unknown;
    for (let attempt = 0; attempt < (o.attempts ?? 3); attempt++) {
      if (attempt) await sleep(1000 * 2 ** attempt);
      try {
        o.onRequest?.();
        const res = await o.fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer feed-lag probe' }, signal: AbortSignal.timeout(o.timeoutMs ?? REQUEST_TIMEOUT_MS) });
        await sleep(o.pauseMs ?? 200);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (e) {
        last = e;
      }
    }
    throw last;
  };
}

const easternDate = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

async function main() {
  const env = process.env;
  const num = (v: string | undefined, dflt: number) => (v && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : dflt);
  const cfg: Config = {
    season: env.SEASON || '20262027',
    date: env.GAME_DATE || easternDate(Date.now()),
    intervalMs: Math.max(60, num(env.INTERVAL_SECONDS, 300)) * 1000,
    durationMs: Math.min(345, num(env.DURATION_MINUTES, 330)) * 60_000,
    settleMs: num(env.SETTLE_MINUTES, 45) * 60_000,
    outDir: 'data-raw/feed-lag-probe',
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.date)) throw new Error(`GAME_DATE must be YYYY-MM-DD, got ${cfg.date}`);
  mkdirSync(cfg.outDir, { recursive: true });
  let requests = 0;
  const getJson = makeGetJson({ fetch: (url, init) => fetch(url, init), onRequest: () => void requests++ });
  console.log(`Probing games of ${cfg.date}, season ${cfg.season}, every ${cfg.intervalMs / 1000}s for up to ${cfg.durationMs / 60000} min (settle ${cfg.settleMs / 60000} min).`);
  const polls = await runProbe(cfg, { getJson, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log: (s) => console.log(s), requests: () => requests }, (p) =>
    appendFileSync(`${cfg.outDir}/polls.jsonl`, `${JSON.stringify(p)}\n`),
  );
  const tl = buildTimelines(polls);
  const report = renderReport(cfg, polls, tl);
  writeFileSync(`${cfg.outDir}/timelines.json`, JSON.stringify(tl, null, 1));
  writeFileSync(`${cfg.outDir}/report.md`, report);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${report}\n`);
  console.log(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
