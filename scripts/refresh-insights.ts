/**
 * Insights data refresh (V1). Run by the `insights` job of .github/workflows/refresh-data.yml after the
 * main refresh, with the private data repository (jmaser54/playoff-planner-data) checked out at
 * INSIGHTS_STATE_DIR's parent. Keeps a rolling window of game nights there (never in this public
 * repository) and writes the derived data/derived/insights-inputs.json (committed, not published on the site).
 *
 *   npm run data:insights
 *
 * Logs only counts and dates: no game lines, no player values. Never blocks the main refresh: on any
 * failure the previous files stay as they were.
 */
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { GoalieStatsFile, InsightsInputsFile, PlayerRaterFile, PlayersFile, ScheduleFile, SkaterStatsFile } from '../src/data/format.ts';
import { buildPlayerRater, keepStoredFaceoffs, nightsNeedingUpgrade, playerRaterProblems, RATER_UPGRADE_DAYS, sameRaterContent, updateHatTricks } from '../src/data/pipeline/playerRater.ts';
import { pairProblems, SNAPSHOT_IDS_REQUIRED } from '../src/data/snapshot.ts';
import { httpError, HttpError, isRetryableStatus } from '../src/data/pipeline/http.ts';
import { assembleGames, fetchRange, GAME_REPORTS, type GameRecord, type GameReport } from '../src/data/pipeline/gamelog.ts';
import { buildInsightsInputs, FEATURES_REVISION, fetchSeasonData, insightsUpdateProblems, type SeasonData } from '../src/data/pipeline/insightsInputs.ts';
import { buildGameLogs } from '../src/data/pipeline/gamelogs.ts';
import { validateGameLogs, validateGoalieStats } from '../src/data/validate.ts';
import { sharedStatProblems } from '../src/data/pipeline/sharedStats.ts';
import { addDays } from '../src/domain/dates.ts';
import { assess, findGoalieMismatches, findMismatches, planRepair, toDeclared, updatePending } from '../src/data/pipeline/totalsReconcile.ts';
import { applyFetched, contiguousRanges, DEFAULT_CONFIG, emptyWindow, pastNights, planNights, WINDOW_VERSION, type InsightsConfig, type WindowState } from '../src/data/pipeline/insightsWindow.ts';

const SEASON = process.env.SEASON ?? '20262027';
const STATE_ROOT = process.env.INSIGHTS_STATE_DIR ?? '.insights-state/testing';
const STATE_DIR = `${STATE_ROOT}/${SEASON}`;
const OUT = 'data/derived/insights-inputs.json';
const RATER_OUT = 'public/data/player-rater.json';
const GAMELOG_OUT = 'public/data/gamelogs';
const DELAY_MS = Number(process.env.INSIGHTS_REQUEST_DELAY_MS ?? 400);
const envNum = (name: string, def: number) => (process.env[name] !== undefined && Number.isFinite(Number(process.env[name])) ? Number(process.env[name]) : def);
const CFG: InsightsConfig = {
  windowNights: envNum('INSIGHTS_WINDOW_NIGHTS', DEFAULT_CONFIG.windowNights),
  correctionNights: envNum('INSIGHTS_CORRECTION_NIGHTS', DEFAULT_CONFIG.correctionNights),
  correctionHourEt: envNum('INSIGHTS_CORRECTION_HOUR_ET', DEFAULT_CONFIG.correctionHourEt),
  maxNightsPerRun: envNum('INSIGHTS_MAX_NIGHTS_PER_RUN', DEFAULT_CONFIG.maxNightsPerRun),
  ppShareMinSeconds: envNum('INSIGHTS_PP_SHARE_MIN_SECONDS', DEFAULT_CONFIG.ppShareMinSeconds),
};

const log = (s: string) => console.log(s);
const warn = (s: string) => {
  log(`warning: ${s}`);
  console.log(`::warning title=Insights data::${s.replace(/\s+/g, ' ').slice(0, 300)}`);
};
let requests = 0;

async function getJson(url: string): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    try {
      requests++;
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer insights refresh' } });
      await new Promise((r) => setTimeout(r, DELAY_MS));
      if (!res.ok) throw await httpError(res, url);
      return await res.json();
    } catch (err) {
      lastErr = err;
      // A refused request (4xx, not a timeout or rate limit) fails the same way every time: no retry.
      if (err instanceof HttpError && !isRetryableStatus(err.status)) break;
    }
  }
  throw lastErr;
}

const easternParts = (d = new Date()) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
};
const readJson = async <T>(path: string): Promise<T | undefined> => {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
};

async function loadState(): Promise<{ state: WindowState; season: SeasonData | undefined }> {
  const meta = await readJson<WindowState['meta']>(`${STATE_DIR}/meta.json`);
  if (!meta || meta.version !== WINDOW_VERSION || meta.season !== SEASON) {
    if (meta) log(`Insights: window format/season changed (${meta.version}/${meta.season}); rebuilding`);
    const fresh = emptyWindow(SEASON);
    // The season hat-trick tally outlives a window rebuild within the same season (its nights may be gone).
    if (meta?.season === SEASON && meta.hatTricks) fresh.meta.hatTricks = meta.hatTricks;
    return { state: fresh, season: undefined };
  }
  const state: WindowState = { meta, nights: {} };
  for (const d of Object.keys(meta.nights)) state.nights[d] = (await readJson<Record<string, GameRecord>>(`${STATE_DIR}/nights/${d}.json`)) ?? {};
  // A night file that went missing makes that night incomplete, so it is fetched again.
  for (const [d, st] of Object.entries(meta.nights)) if (Object.keys(state.nights[d]!).length !== st.stored) st.status = 'incomplete';
  return { state, season: await readJson<SeasonData>(`${STATE_DIR}/season.json`) };
}

async function saveState(state: WindowState, season: SeasonData | undefined, written: readonly string[]) {
  await mkdir(`${STATE_DIR}/nights`, { recursive: true });
  for (const d of written) if (state.nights[d]) await writeFile(`${STATE_DIR}/nights/${d}.json`, JSON.stringify(state.nights[d]));
  for (const f of await readdir(`${STATE_DIR}/nights`)) if (!state.meta.nights[f.replace(/\.json$/, '')]) await rm(`${STATE_DIR}/nights/${f}`);
  if (season) await writeFile(`${STATE_DIR}/season.json`, JSON.stringify(season));
  await writeFile(`${STATE_DIR}/meta.json`, JSON.stringify(state.meta, null, 1));
  // Season rollover: other seasons' folders are removed (their history is not needed).
  for (const f of await readdir(STATE_ROOT)) if (/^\d{8}$/.test(f) && f !== SEASON) {
    await rm(`${STATE_ROOT}/${f}`, { recursive: true });
    log(`Insights: removed the old season folder ${f}`);
  }
}

async function main() {
  const root = STATE_ROOT.split('/')[0]!;
  // Required since 2026-12-01: without the private game history there is no Player Rater, and the stats are never published without it.
  if (!existsSync(root)) throw new Error(`the private data repository is not checked out (${root}); the Player Rater cannot be built`);
  await mkdir(STATE_DIR, { recursive: true });
  const nowIso = new Date().toISOString();
  const { day: todayEt, hour: hourEt } = easternParts();
  const schedule = await readJson<ScheduleFile>('public/data/schedule.json');
  const players = await readJson<PlayersFile>('public/data/players.json');
  const skaterStats = await readJson<SkaterStatsFile>('public/data/skater-stats.json');
  if (!schedule || !players || schedule.season !== SEASON) throw new Error('schedule.json / players.json missing or for another season');
  let { state, season } = await loadState();
  // The completed-night cutoff (src/data/pipeline/cutoff.ts): the stats snapshot carries the date every dataset ends at, decided once by the fetch job. Every night after it is left out
  // of the window, the Player Rater and the game logs, so they cover exactly the games the season totals do. Required since 2026-12-06.
  const dataThrough = skaterStats?.dataThrough;
  if (skaterStats && !dataThrough) throw new Error('skater-stats.json has no dataThrough (the completed-night cutoff): the fetch job must decide it; nothing is published');
  const nights = pastNights(schedule.games, dataThrough ? addDays(dataThrough, 1) : todayEt);
  if (dataThrough) log(`Insights: cutoff ${dataThrough} (from the stats snapshot ${skaterStats?.snapshotId ?? '-'}); nights after it are not used`);
  const plan = planNights(state, nights, todayEt, hourEt, CFG);
  // Player Rater (2026-11-29): recent nights stored before game lines had game-winning goals and faceoffs
  // are fetched again, within the per-run cap, so PR7/PR15/PR30 can use them. Not a window rebuild.
  const upgrade = nightsNeedingUpgrade(state, RATER_UPGRADE_DAYS).filter((d) => !plan.fetch.includes(d)).slice(0, Math.max(0, CFG.maxNightsPerRun - plan.fetch.length));
  if (upgrade.length) {
    plan.fetch.push(...upgrade);
    plan.fetch.sort();
    for (const d of upgrade) plan.reasons[d] = 'correction';
    log(`Insights: re-fetching ${upgrade.length} recent nights for the Player Rater fields`);
  }
  const reasons = Object.values(plan.reasons);
  log(`Insights: ${todayEt} ${hourEt}h ET; window ${Object.values(state.meta.nights).filter((n) => n.status === 'complete').length}/${plan.target.length} nights complete; fetching ${plan.fetch.length} nights (missing ${reasons.filter((r) => r === 'missing').length}, incomplete ${reasons.filter((r) => r === 'incomplete').length}, correction ${reasons.filter((r) => r === 'correction').length})`);

  const written: string[] = [];
  let changed = false;
  // Fetch these nights again from the NHL and store them (one date-range query per run of consecutive nights). Used for the planned nights and for the reconciliation repair.
  const fetchNights = async (list: readonly string[], label = ''): Promise<boolean> => {
    let any = false;
    for (const [from, to] of contiguousRanges(list, nights)) {
      const inRange = list.filter((d) => d >= from && d <= to);
      try {
        const rows = {} as Record<GameReport, Record<string, unknown>[]>;
        for (const r of Object.keys(GAME_REPORTS) as GameReport[]) {
          if (r === 'faceoff') {
            // Optional: without it the games are stored with faceoffs missing (shown as such in the rater).
            try {
              rows[r] = await fetchRange(getJson, r, from, to);
            } catch (err) {
              rows[r] = [];
              warn(`faceoff report ${from}..${to} failed; faceoffs missing for those nights: ${(err as Error).message}`);
            }
          } else rows[r] = await fetchRange(getJson, r, from, to);
        }
        const { games, rejected } = assembleGames(rows);
        // A failed faceoff report must not wipe faceoffs already stored for these games (re-fetches, corrections).
        const restored = keepStoredFaceoffs(state, games);
        if (restored) log(`Insights: kept stored faceoffs for ${restored} lines (faceoff report missing)`);
        const res = applyFetched(state, games, inRange, nights, plan.target, nowIso, todayEt);
        written.push(...inRange);
        any = true;
        log(`Insights: ${label}${from}..${to}: ${games.size} valid games, ${rejected.length} rejected, ${res.stored} stored, ${res.corrected} corrected; incomplete nights ${res.incompleteNights.length ? res.incompleteNights.join(',') : 'none'}`);
        for (const r of rejected.slice(0, 5)) log(`  rejected ${r.gameId}: ${r.reason}`);
      } catch (err) {
        warn(`fetch ${from}..${to} failed; window unchanged for those nights: ${(err as Error).message}`);
      }
    }
    return any;
  };
  if (await fetchNights(plan.fetch)) changed = true;
  // Season hat tricks (2026-11-29): a per-night tally that outlives the window (no season report has them).
  if (updateHatTricks(state)) changed = true;
  // Drop nights that left the window even when nothing was fetched.
  const before = Object.keys(state.meta.nights).length;
  applyFetched(state, new Map(), [], nights, plan.target, state.meta.updatedAt || nowIso, todayEt);
  if (Object.keys(state.meta.nights).length !== before) changed = true;
  // The cutoff night must be complete in the game records before anything is built: the fetch job saw its statistics complete, so a gap here is a feed race or a failed fetch,
  // and the run publishes nothing (the next refresh decides the cutoff again, falling back to the previous night if the feed still lags).
  if (dataThrough) {
    const st = state.meta.nights[dataThrough];
    if (!st || st.status !== 'complete') throw new Error(`the cutoff night ${dataThrough} is not complete in the game records (${st ? `${st.stored}/${st.expected} games` : 'not in the window'}); nothing is published`);
  }

  // Also refetch when the stored season data predates a field the build needs (goalie shutouts, 2026-11-29).
  // goalieNames (2026-12-02) is always written by a fetch (empty when the report has no names), so a missing list means stored data from before it and is fetched once.
  const seasonOutdated = !!season && (Object.values(season.goalies).some((g) => g.so === undefined) || season.goalieNames === undefined);
  const seasonOffCutoff = !!dataThrough && season?.dataThrough !== dataThrough;
  if (state.meta.seasonFetchedOnEt !== todayEt || !season || seasonOutdated || seasonOffCutoff) {
    try {
      season = await fetchSeasonData(getJson, SEASON, nowIso, dataThrough);
      state.meta.seasonFetchedOnEt = todayEt;
      changed = true;
      log(`Insights: season reports: ${Object.keys(season.skaters).length} skaters, ${Object.keys(season.teams).length} teams, ${Object.keys(season.goalies).length} goalies`);
    } catch (err) {
      warn(`season reports failed; kept the previous season data: ${(err as Error).message}`);
    }
  }

  // Never mix cutoffs: season reports that do not end at the cutoff are not used (the insights inputs keep their previous file this run).
  if (dataThrough && season && season.dataThrough !== dataThrough) {
    warn(`season reports end at ${season.dataThrough ?? 'no date'}, not at the cutoff ${dataThrough}; the insights inputs are not updated this run`);
    season = undefined;
  }

  // The previous season (the Talent baseline): fetched once and kept in the private repository.
  const PREV = `${Number(SEASON.slice(0, 4)) - 1}${SEASON.slice(0, 4)}`;
  let previousSeason = await readJson<SeasonData & { season?: string }>(`${STATE_DIR}/past-season.json`);
  if (!previousSeason || previousSeason.season !== PREV) {
    try {
      previousSeason = { ...(await fetchSeasonData(getJson, PREV, nowIso)), season: PREV };
      await writeFile(`${STATE_DIR}/past-season.json`, JSON.stringify(previousSeason));
      changed = true;
      log(`Insights: previous season ${PREV}: ${Object.keys(previousSeason.skaters).length} skaters`);
    } catch (err) {
      previousSeason = undefined;
      warn(`previous season reports failed; Talent baselines fall back to position averages: ${(err as Error).message}`);
    }
  }
  const previousSkaterStats = await readJson<SkaterStatsFile>(`public/data/skater-stats-${PREV}.json`);
  // The season before that (baseline when last season is too short), also fetched once.
  const PREV2 = `${Number(SEASON.slice(0, 4)) - 2}${Number(SEASON.slice(0, 4)) - 1}`;
  let previousSeason2 = await readJson<SeasonData & { season?: string }>(`${STATE_DIR}/past-season-2.json`);
  if (!previousSeason2 || previousSeason2.season !== PREV2) {
    try {
      previousSeason2 = { ...(await fetchSeasonData(getJson, PREV2, nowIso)), season: PREV2 };
      await writeFile(`${STATE_DIR}/past-season-2.json`, JSON.stringify(previousSeason2));
      changed = true;
      log(`Insights: season before last ${PREV2}: ${Object.keys(previousSeason2.skaters).length} skaters`);
    } catch (err) {
      previousSeason2 = undefined;
      warn(`season-before-last reports failed; that baseline is unavailable: ${(err as Error).message}`);
    }
  }
  const previousSkaterStats2 = await readJson<SkaterStatsFile>(`public/data/skater-stats-${PREV2}.json`);

  // Player Rater (2026-11-29; a hard requirement since 2026-12-01): rebuilt every run from the stats snapshot in public/data, which carries the snapshot id and
  // fetch time it copies. If it cannot be built and validated this run fails and nothing is published: the stats never go out without it. Nothing below
  // (insights-inputs.json) can fail it, and its own failure does not.
  if (process.env.SIMULATE_RATER_FAILURE === '1') throw new Error('simulated Player Rater failure');
  // The goalie season totals come from the snapshot (public/data/goalie-stats.json, fetched with the skater stats), never from the once-a-day insights season reports.
  const goalieStats = await readJson<GoalieStatsFile>('public/data/goalie-stats.json');
  if (!goalieStats || goalieStats.season !== SEASON) throw new Error('goalie-stats.json is missing or for another season: the Player Rater cannot be built');
  const gv = validateGoalieStats(goalieStats, { season: SEASON });
  if (gv.errors.length) throw new Error(`goalie-stats.json failed its checks: ${gv.errors.slice(0, 5).join('; ')}`);
  if (skaterStats?.season !== SEASON) throw new Error('skater-stats.json is missing or for another season: the Player Rater cannot be built');
  const buildRater = () => buildPlayerRater({ state, skaterStats, goalieStats, players, target: plan.target, nowIso, seasonNights: [...nights.keys()] });
  let rater = buildRater();
  const buildLogs = () => buildGameLogs({ state, schedule, players, season: SEASON, snapshotId: skaterStats.snapshotId, statsFetchedAt: skaterStats.fetchedAt, gamesThrough: rater.gamesThrough });
  let built = buildLogs();

  // Season totals against the stored games (2026-12-04, src/data/pipeline/totalsReconcile.ts). The NHL revises official scoring 12 to 30 hours after a game and we read
  // each game's rows once, so a stored game can be stale while the season total is already corrected. Every run compares every additive statistic, fetches the nights
  // of the players that differ again (whatever the hour), and tracks what is still different across runs: a pending difference is published and declared in the
  // manifest, a persistent or growing one fails the run loudly after publishing, a large or widespread one publishes nothing.
  const findAll = () => [...findMismatches(skaterStats.skaters, built.files), ...findGoalieMismatches(goalieStats.goalies, built.files)];
  let found = findAll();
  if (found.length) {
    const repair = planRepair(found, state.meta.reconcile ?? {}, state.meta, plan.target, new Set(written), nowIso);
    log(`Reconcile: ${found.length} season totals of ${new Set(found.map((m) => m.nhlId)).size} players (${found.filter((m) => m.kind === 'G').length} goalie totals) differ from their stored games; ${repair.length ? `fetching again ${repair.join(', ')}` : 'no night is due for another fetch'}`);
    if (repair.length && (await fetchNights(repair, 'reconcile '))) {
      changed = true;
      rater = buildRater();
      built = buildLogs();
      found = findAll();
      log(`Reconcile: ${found.length} differences remain after the repair`);
    }
  }
  const pending = updatePending(state.meta.reconcile, found, nowIso, todayEt);
  if (JSON.stringify(pending) !== JSON.stringify(state.meta.reconcile ?? {})) changed = true;
  if (Object.keys(pending).length) state.meta.reconcile = pending;
  else delete state.meta.reconcile;
  const verdict = assess(pending, skaterStats.skaters.length, todayEt);
  log(`Reconcile: ${verdict.level}${verdict.lines.length ? '' : ' (every additive statistic equals its stored games)'}`);
  for (const l of verdict.lines) log(`  ${l}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `reconcile_level=${verdict.level}\n`);
  if (process.env.GITHUB_STEP_SUMMARY && verdict.level !== 'ok') {
    const rows = Object.values(pending).map((e) => `| ${e.kind === 'G' ? 'Goalie' : 'Skater'} | ${e.name} | ${e.stat} | ${e.total} | ${e.logSum} | ${e.firstSeenDayEt} | ${e.nights.slice(0, 6).join(', ')} |`);
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `### NHL statistics: ${verdict.level}\n\n${verdict.lines.slice(0, 1).join('')}\n\n| Type | Player | Statistic | Season total | Game sum | First seen | Games |\n|---|---|---|---|---|---|---|\n${rows.join('\n')}\n`);
  }
  if (verdict.level === 'pending') console.log(`::warning title=NHL correction pending::${Object.keys(pending).length} season totals differ from the stored games by an NHL correction not yet in every report; retried on every refresh`);
  if (verdict.level === 'escalate') console.log(`::error title=NHL statistics not reconciled::${verdict.lines[0]!.slice(0, 250)}`);
  if (verdict.level === 'block') throw new Error(`season totals and game records disagree beyond an NHL correction; nothing is published: ${verdict.lines.slice(0, 3).join(' | ')}`);
  if (found.length) built.manifest.pending = toDeclared(pending);

  // The pair gate, before anything is written: the rater must prove it belongs to this stats snapshot (ids first, then every skater's season GP).
  const raterProblems = [...playerRaterProblems(rater), ...pairProblems(skaterStats, rater, { requireIds: SNAPSHOT_IDS_REQUIRED }), ...sharedStatProblems(skaterStats, goalieStats, rater, { requireGoalies: true })];
  if (raterProblems.length) throw new Error(`player-rater.json failed its checks: ${raterProblems.join('; ')}`);
  if (sameRaterContent(await readJson<PlayerRaterFile>(RATER_OUT), rater)) log('Insights: player-rater.json unchanged');
  else {
    await writeFile(RATER_OUT, JSON.stringify(rater));
    log(`Insights: wrote ${RATER_OUT}: ${Object.keys(rater.skaters).length} skaters, ${Object.keys(rater.goalies).length} goalies; periods through ${rater.gamesThrough ?? '-'}; snapshot ${rater.snapshotId ?? 'none'}`);
  }
  // Player Cards (2026-12-02): the derived per-player game logs, built from the same state and stats snapshot, validated as one set (the manifest and every file
  // carry the stats snapshot id) before anything is replaced. Required like the rater: a failure ends the run and nothing is published.
  {
    const seasonGp = new Map(skaterStats.skaters.map((s) => [s.nhlId, s.gamesPlayed] as const));
    const v = validateGameLogs(built.manifest, built.files, { season: SEASON, snapshotId: skaterStats.snapshotId, statsFetchedAt: skaterStats.fetchedAt, seasonGp, ...(dataThrough ? { dataThrough } : {}) });
    if (v.errors.length) throw new Error(`game logs failed their checks: ${v.errors.slice(0, 8).join('; ')}`);
    for (const w of v.warnings) warn(w);
    await rm(GAMELOG_OUT, { recursive: true, force: true });
    await mkdir(GAMELOG_OUT, { recursive: true });
    for (const [id, f] of built.files) await writeFile(`${GAMELOG_OUT}/${id}.json`, JSON.stringify(f));
    await writeFile(`${GAMELOG_OUT}/manifest.json`, JSON.stringify(built.manifest));
    log(`Insights: wrote ${built.files.size} game logs to ${GAMELOG_OUT}; through ${built.manifest.gamesThrough ?? '-'}; snapshot ${built.manifest.snapshotId ?? 'none'}; played games match season GP for ${v.playedMatchesSeasonGp} skaters, differ for ${v.playedDiffersFromSeasonGp}`);
  }
  // The window state is saved with the rater built, whatever happens to the insights inputs.
  if (changed) {
    state.meta.updatedAt = nowIso;
    await saveState(state, season, written);
  }

  // Insights inputs (not published on the site, not part of the Player Rater): non-blocking. A failure here keeps the previous file and only warns.
  const buildInsights = async () => {
  const previous = await readJson<InsightsInputsFile>(OUT);
  // Rebuild when the feature model changed, even with no new games.
  if (!changed && previous && previous.season === SEASON && previous.generatedAt >= state.meta.updatedAt && previous.settings?.featuresRevision === FEATURES_REVISION) {
    log('Insights: insights-inputs.json up to date');
    return;
  }
  const next = buildInsightsInputs({ state, season, players, skaterStats, previousSeason, previousSkaterStats: previousSkaterStats?.season === PREV ? previousSkaterStats : undefined, previousSeason2, previousSkaterStats2: previousSkaterStats2?.season === PREV2 ? previousSkaterStats2 : undefined, target: plan.target, cfg: CFG, nowIso });
  const problems = insightsUpdateProblems(next, previous, players, skaterStats, !!season);
  if (problems.length) {
    warn(`insights-inputs.json NOT updated; kept the previous file: ${problems.join('; ')}`);
  } else {
    await writeFile(OUT, JSON.stringify(next));
    log(`Insights: wrote ${OUT}: ${Object.keys(next.players).length} skaters, ${Object.keys(next.goalies).length} goalies, ${Object.keys(next.teams).length} teams; nights ${next.windowNights}/${next.windowTarget}${next.complete ? ' (complete)' : ' (incomplete: trends not usable yet)'}; games through ${next.gamesThrough ?? '-'}`);
  }
  };
  try {
    await buildInsights();
  } catch (err) {
    warn(`insights-inputs.json NOT updated (non-blocking; the Player Rater is built): ${(err as Error).message}`);
  }
  log(`Insights: done; ${requests} requests`);
}

main().catch((err) => {
  warn(`Insights refresh failed: ${(err as Error).message}`);
  process.exitCode = 1;
});
