/**
 * Refresh the bundled NHL dataset (public/data/*.json).
 *
 *   npm run data:refresh            # current season from the config below
 *   SEASON=20262027 npm run data:refresh
 *
 * Fetches from the NHL web API (schedule, teams, rosters) and, optionally,
 * ESPN's fantasy player pool (eligibility). Every response is parsed
 * strictly and the merged result is validated; if validation fails nothing
 * is written. ESPN ownership for NHL players (public/data/ownership.json)
 * comes from the same ESPN response; if ESPN fails or the result looks
 * incomplete, the previous ownership file is kept. Then refreshes Player Evaluator skater stats from the NHL Stats
 * REST API (public/data/skater-stats.json). Since 2026-12-01 that step is required: the stats
 * file and the Player Rater are published together or not at all (src/data/snapshot.ts), so a
 * failure here fails the whole refresh and nothing is published. Each refresh gets one unique
 * snapshotId, written into the stats file. Raw samples and a report go to
 * data-raw/ (git-ignored) for inspection. Run by
 * .github/workflows/refresh-data.yml on a schedule.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DATA_VERSION, type GoalieStatsFile, type OwnershipFile, type PlayersFile, type ScheduleFile, type SkaterStatsFile } from '../src/data/format.ts';
import { ESPN_FILTER, ESPN_INJURY_FILTER, espnInjuriesUrl, espnPlayersUrl, mergeEspnInjuries, parseEspnInjuries, parseEspnPlayers, type EspnPlayer } from '../src/data/pipeline/espn.ts';
import { mergeClubSchedules, NHL_BASE, parseClubSchedule, parseRoster, parseStandingsTeams, type NhlRosterPlayer } from '../src/data/pipeline/nhl.ts';
import { newSnapshotId } from '../src/data/snapshot.ts';
import { chooseCutoff, combineStates } from '../src/data/pipeline/cutoff.ts';
import { nightReadiness, pacedGetJson } from '../src/data/pipeline/cutoffFetch.ts';
import { buildOwnership, ownershipUpdateProblems } from '../src/data/pipeline/ownership.ts';
import { reconcilePlayers } from '../src/data/pipeline/reconcile.ts';
import { linkStatsToDirectory } from '../src/data/pipeline/linkStats.ts';
import { fetchStatsReport, joinSkaterStats, STATS_BASE, STATS_REPORTS, type StatsReport } from '../src/data/pipeline/stats.ts';
import { fetchGoalieStats } from '../src/data/pipeline/goalieStats.ts';
import { httpError, isRetryableStatus } from '../src/data/pipeline/http.ts';
import { validateGoalieStats, validatePlayers, validateSchedule, validateSkaterStats } from '../src/data/validate.ts';
import type { Game } from '../src/domain/types.ts';

const SEASON = process.env.SEASON ?? '20262027';
const ESPN_SEASON = Number(SEASON.slice(4));
const GAMES_PER_TEAM = Number(process.env.GAMES_PER_TEAM ?? 84);
const OUT_DIR = 'public/data';
const RAW_DIR = 'data-raw';
const SKIP_ESPN = process.env.SKIP_ESPN === '1';

const report: string[] = [];
const log = (line: string) => {
  report.push(line);
  console.log(line);
};

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer data refresh', ...headers } });
      if (res.status === 404) throw Object.assign(new Error(`404 ${url}`), { fatal: true, status: 404 });
      // A refused request (4xx, not a timeout or rate limit) fails the same way every time: no retry, and the API's reason (body) goes into the message.
      if (!res.ok) {
        const e = await httpError(res, url);
        throw isRetryableStatus(res.status) ? e : Object.assign(e, { fatal: true });
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if ((err as { fatal?: boolean }).fatal) break;
    }
  }
  throw lastErr;
}

async function saveRaw(name: string, body: unknown) {
  await writeFile(`${RAW_DIR}/${name}`, JSON.stringify(body, null, 2));
}

/** Today's date in US Eastern time (the NHL schedule's date convention). */
function easternToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function readPrevious<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  await mkdir(RAW_DIR, { recursive: true });
  const fetchedAtDate = new Date();
  const fetchedAt = fetchedAtDate.toISOString();
  // One id per refresh, generated here once and only ever copied afterwards (the Player Rater takes it from the stats file).
  const snapshotId = newSnapshotId(fetchedAtDate);
  log(`Season ${SEASON}, fetched ${fetchedAt}, snapshot ${snapshotId}`);

  // Teams
  const standings = await getJson(`${NHL_BASE}/standings/now`);
  await saveRaw('standings.json', standings);
  const teams = parseStandingsTeams(standings).sort((a, b) => a.id.localeCompare(b.id));
  log(`Teams: ${teams.length} (${teams.map((t) => t.id).join(' ')})`);

  // Schedules: every team's season; each game must appear in both teams' lists.
  const byTeam = new Map<string, Game[]>();
  const stateListings = new Map<string, string[]>();
  for (const t of teams) {
    const body = await getJson(`${NHL_BASE}/club-schedule-season/${t.id}/${SEASON}`);
    if (t.id === teams[0]!.id) await saveRaw(`club-schedule-${t.id}.json`, body);
    const parsed = parseClubSchedule(body, SEASON);
    byTeam.set(t.id, parsed.games);
    for (const [id, st] of Object.entries(parsed.states)) stateListings.set(id, [...(stateListings.get(id) ?? []), st]);
    for (const s of parsed.skipped) log(`  skipped ${t.id} game ${s.id}: ${s.reason}`);
  }
  const merged = mergeClubSchedules(byTeam);
  if (merged.errors.length) throw new Error(`Schedule reconciliation failed:\n${merged.errors.slice(0, 30).join('\n')}`);
  const schedule: ScheduleFile = {
    version: DATA_VERSION,
    season: SEASON,
    fetchedAt,
    source: `${NHL_BASE}/club-schedule-season/{team}/${SEASON}`,
    teams,
    games: merged.games,
  };
  const sv = validateSchedule(schedule, { expectedGamesPerTeam: GAMES_PER_TEAM });
  sv.warnings.forEach((w) => log(`  warning: ${w}`));
  if (sv.errors.length) throw new Error(`Schedule validation failed:\n${sv.errors.slice(0, 30).join('\n')}`);
  log(`Games: ${schedule.games.length} (${schedule.games[0]?.date} → ${schedule.games.at(-1)?.date})`);
  for (const [s, e] of [['2027-02-22', '2027-03-07'], ['2027-03-08', '2027-03-21'], ['2027-03-22', '2027-04-04']] as const) {
    log(`  ${s}..${e}: ${schedule.games.filter((g) => g.date >= s && g.date <= e).length} games`);
  }

  // Rosters
  const rosterPlayers: NhlRosterPlayer[] = [];
  for (const t of teams) {
    const body = await getJson(`${NHL_BASE}/roster/${t.id}/current`);
    if (t.id === teams[0]!.id) await saveRaw(`roster-${t.id}.json`, body);
    rosterPlayers.push(...parseRoster(body, t.id));
  }
  log(`NHL roster players: ${rosterPlayers.length}`);

  // ESPN eligibility (optional)
  let espn: EspnPlayer[] | undefined;
  let espnFetchedAt: string | undefined;
  if (!SKIP_ESPN) {
    try {
      const body = await getJson(espnPlayersUrl(ESPN_SEASON), { 'x-fantasy-filter': ESPN_FILTER });
      espnFetchedAt = new Date().toISOString();
      await saveRaw('espn-players-sample.json', Array.isArray(body) ? body.slice(0, 25) : body);
      espn = parseEspnPlayers(body);
      log(`ESPN players: ${espn.length}`);
      if (Array.isArray(body)) {
        const keys = new Set<string>();
        for (const p of body.slice(0, 200)) if (p && typeof p === 'object') Object.keys(p).forEach((k) => keys.add(k));
        log(`  ESPN fields: ${[...keys].sort().join(' ')}`);
        log(`  ESPN injury statuses: ${JSON.stringify(espn.reduce<Record<string, number>>((a, p) => ((a[p.injuryStatus ?? 'none'] = (a[p.injuryStatus ?? 'none'] ?? 0) + 1), a), {}))}`);
      }
    } catch (err) {
      log(`ESPN unavailable: ${(err as Error).message}`);
    }
    // Injury statuses (optional, 2026-12-15): a small supplemental request merged by ESPN id. Any failure is logged and the refresh goes on without them.
    if (espn) {
      try {
        const injuries = parseEspnInjuries(await getJson(espnInjuriesUrl(ESPN_SEASON), { 'x-fantasy-filter': ESPN_INJURY_FILTER }));
        const merged = mergeEspnInjuries(espn, injuries);
        if (merged.skipped) log(`ESPN injury statuses not used: ${merged.skipped}`);
        else {
          espn = merged.players;
          log(`ESPN injury statuses (supplemental request): ${JSON.stringify(espn.reduce<Record<string, number>>((a, p) => (p.injuryStatus ? ((a[p.injuryStatus] = (a[p.injuryStatus] ?? 0) + 1), a) : a), {}))}`);
        }
      } catch (err) {
        log(`ESPN injury statuses unavailable: ${(err as Error).message}`);
      }
    }
  }

  const previous = await readPrevious<PlayersFile>(`${OUT_DIR}/players.json`);
  const rec = reconcilePlayers({ nhl: rosterPlayers, espn, previous: previous?.season === SEASON ? previous : undefined, today: easternToday() });
  rec.report.forEach((l) => log(`  ${l}`));
  rec.warnings.forEach((w) => log(`  warning: ${w}`));
  const players: PlayersFile = {
    version: DATA_VERSION,
    season: SEASON,
    fetchedAt,
    sources: { rosters: `${NHL_BASE}/roster/{team}/current`, eligibility: rec.eligibility },
    players: rec.players,
  };
  const pv = validatePlayers(players, new Set(teams.map((t) => t.id)));
  pv.warnings.slice(0, 20).forEach((w) => log(`  warning: ${w}`));
  if (pv.errors.length) throw new Error(`Player validation failed:\n${pv.errors.slice(0, 30).join('\n')}`);
  log(`Directory: ${players.players.length} players; eligibility: ${rec.eligibility.detail}`);

  await writeFile(`${OUT_DIR}/schedule.json`, JSON.stringify(schedule));
  await writeFile(`${OUT_DIR}/players.json`, JSON.stringify(players));
  log('Wrote public/data/schedule.json and public/data/players.json');

  await refreshOwnership(players, espn, espnFetchedAt);

  // The completed-night cutoff, decided once here and carried by the stats files (every later dataset ends at the same date). Throws, publishing nothing, if no night qualifies.
  let dataThrough: string;
  {
    const states = Object.fromEntries([...stateListings].map(([id, l]) => [id, combineStates(l)]));
    if (!schedule.games.some((g) => states[g.id])) throw new Error('The NHL schedule lists no game states: the completed-night cutoff cannot be determined, so nothing is published');
    const paced = pacedGetJson(getJson);
    // The cutoff of the snapshot on the branch now (absent before the cutoff existed): a night already published is kept when only a correction separates its totals from its rows.
    const prior = (await readPrevious<{ dataThrough?: unknown }>(`${OUT_DIR}/skater-stats.json`))?.dataThrough;
    const published = typeof prior === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prior) ? prior : undefined;
    const decision = await chooseCutoff({ games: schedule.games, states, todayEt: easternToday(), published, ready: (night) => nightReadiness(paced, SEASON, night) });
    dataThrough = decision.dataThrough;
    for (const t of decision.trail) log(`Cutoff: ${t.date} ${t.status}: ${t.detail}`);
    log(`Cutoff: every dataset of this snapshot ends at ${dataThrough}`);
    await saveRaw('cutoff.json', { fetchedAt, todayEt: easternToday(), dataThrough, trail: decision.trail });
  }

  // Required (2026-12-01): a refresh without fresh stats must not publish anything, so any failure here ends the run (main() below exits 1).
  const statLines = await refreshSkaterStats(new Set(teams.map((t) => t.id)), fetchedAt, snapshotId, dataThrough);
  // The goalie season totals of the same snapshot (2026-12-03): same id, same fetch time, same all-or-nothing rule.
  await refreshGoalieStats(fetchedAt, snapshotId, dataThrough);
  // ESPN-only directory entries the NHL stats know by id (exact name + team) get that id, so their ESPN eligibility follows them; ambiguous or missing ones are only reported.
  const linked = linkStatsToDirectory(players.players, statLines);
  linked.linked.forEach((l) => log(`  linked ${l.name} (${l.team}) ${l.id} -> NHL ${l.nhlId}`));
  linked.ambiguous.forEach((a) => log(`  warning: not linked (ambiguous) ${a.name} (${a.team}): ${a.ids.join(', ')} / NHL ${a.nhlIds.join(', ')}`));
  linked.noEntry.forEach((n) => log(`  warning: no directory entry for ${n.name} (${n.teams.join('/')}) NHL ${n.nhlId}`));
  if (linked.linked.length) {
    const relinked = { ...players, players: linked.players };
    const lv = validatePlayers(relinked, new Set(teams.map((t) => t.id)));
    if (lv.errors.length) throw new Error(`Player validation failed after linking:\n${lv.errors.slice(0, 30).join('\n')}`);
    await writeFile(`${OUT_DIR}/players.json`, JSON.stringify(relinked));
    log(`Linked ${linked.linked.length} ESPN-only players to their NHL ids in ${OUT_DIR}/players.json`);
  }
  await writeFile(`${RAW_DIR}/report.txt`, report.join('\n'));
}

/**
 * ESPN ownership (future Insights ranking), from the ESPN response fetched above: no extra request.
 * Never blocks the refresh, and never replaces the previous file with an incomplete or invalid one.
 */
async function refreshOwnership(players: PlayersFile, espn: EspnPlayer[] | undefined, fetchedAt: string | undefined) {
  const path = `${OUT_DIR}/ownership.json`;
  const keep = (why: string) => {
    log(`Ownership NOT updated; kept the previous ${path}: ${why}`);
    console.log(`::warning title=Ownership not updated::${why.replace(/\s+/g, ' ').slice(0, 300)}`);
  };
  if (!espn || !fetchedAt) return keep('ESPN players unavailable this run');
  try {
    const previous = await readPrevious<OwnershipFile>(path);
    const built = buildOwnership({ players: players.players, espn, season: SEASON, fetchedAt });
    built.report.forEach((l) => log(`  ${l}`));
    built.warnings.forEach((w) => log(`  warning: ${w}`));
    const problems = ownershipUpdateProblems(built, previous, new Set(players.players.map((p) => p.id)));
    if (problems.length) return keep(problems.slice(0, 5).join('; '));
    await writeFile(path, JSON.stringify(built.file));
    log(`Wrote ${path}: ${Object.keys(built.file.players).length} players (ESPN read ${fetchedAt})`);
  } catch (err) {
    keep(`failed: ${(err as Error).message}`);
  }
}

/** Player Evaluator stats: fetch 3 reports, join, validate, then write. Throws on any problem (nothing written); the refresh then fails as a whole. */
async function refreshSkaterStats(teamIds: ReadonlySet<string>, fetchedAt: string, snapshotId: string, dataThrough: string) {
  const reports = {} as Record<StatsReport, Record<string, unknown>[]>;
  for (const report of STATS_REPORTS) {
    const { rows, firstPage } = await fetchStatsReport(getJson, report, SEASON, dataThrough);
    await saveRaw(`stats-${report}-page1.json`, firstPage);
    reports[report] = rows;
  }
  const stats: SkaterStatsFile = {
    version: DATA_VERSION,
    season: SEASON,
    gameType: 2,
    fetchedAt,
    snapshotId,
    dataThrough,
    source: `${STATS_BASE}/skater/{${STATS_REPORTS.join(',')}}`,
    skaters: joinSkaterStats(reports, SEASON),
  };
  const previous = await readPrevious<SkaterStatsFile>(`${OUT_DIR}/skater-stats.json`);
  const v = validateSkaterStats(stats, { season: SEASON, teamIds, previous });
  v.warnings.forEach((w) => log(`  warning: ${w}`));
  if (v.errors.length) throw new Error(`Skater stats validation failed:\n${v.errors.slice(0, 30).join('\n')}`);
  await writeFile(`${OUT_DIR}/skater-stats.json`, JSON.stringify(stats));
  log(`Wrote ${OUT_DIR}/skater-stats.json: ${stats.skaters.length} skaters`);
  return stats.skaters;
}

main().catch(async (err) => {
  log(`FAILED: ${(err as Error).stack ?? String(err)}`);
  await mkdir(RAW_DIR, { recursive: true });
  await writeFile(`${RAW_DIR}/report.txt`, report.join('\n'));
  process.exit(1);
});

/** Goalie season totals (public/data/goalie-stats.json): the NHL goalie season report, required like the skater stats. Throws on any problem (nothing written). */
async function refreshGoalieStats(fetchedAt: string, snapshotId: string, dataThrough: string) {
  const { file, rows } = await fetchGoalieStats(getJson, { season: SEASON, fetchedAt, snapshotId, dataThrough });
  await saveRaw('stats-goalie-summary-sample.json', rows.slice(0, 5));
  const previous = await readPrevious<GoalieStatsFile>(`${OUT_DIR}/goalie-stats.json`);
  const v = validateGoalieStats(file, { season: SEASON, previous });
  v.warnings.forEach((w) => log(`  goalie stats warning: ${w}`));
  if (v.errors.length) throw new Error(`Goalie stats validation failed:\n${v.errors.slice(0, 30).join('\n')}`);
  await writeFile(`${OUT_DIR}/goalie-stats.json`, JSON.stringify(file));
  log(`Wrote ${OUT_DIR}/goalie-stats.json: ${file.goalies.length} goalies`);
}
