import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HISTORICAL_SEASONS, type SkaterPositionCode, type SkaterStatLine, type SkaterStatsFile } from '../data/format.ts';
import { evaluateSavedRoster, loadSkaterStats } from '../data/evaluatorData.ts';
import { STALE_AFTER_MS } from '../data/load.ts';
import { formatRange, formatShort } from '../domain/dates.ts';
import {
  buildStatsIndex,
  benchmarkValue,
  historicalBenchmark,
  seasonSupportsPer60,
  savedFromHistorical,
  evaluateSubject,
  isScaledStat,
  rankPlayers,
  SEASON_GAMES,
  statValue,
  STAT_DEFINITIONS,
  type Benchmark,
  type BenchmarkChoice,
  type EvaluatedSubject,
  type StatKey,
} from '../domain/evaluator.ts';
import { withCategoryStats, type HatTricks } from '../domain/categoryStats.ts';
import { effectivePositions } from '../domain/roster.ts';
import { lastDaysWindow, parseWindowDays, resolveStatWindow, windowIssueText, WINDOW_DAYS_MAX, WINDOW_DAYS_MIN, type StatWindowSpec, type WindowIssue } from '../domain/statWindow.ts';
import { buildWindowedGoalies, buildWindowedStatsFile, goalieRates } from '../domain/windowStats.ts';
import type { Player, Position } from '../domain/types.ts';
import { describePosRank, ranksInOrder, type PositionRank } from '../domain/positionRank.ts';
import { clearPinned, openEvaluatorPrefs, pinPlayer, POSITION_CODES, type PositionCode, togglePin, type EvaluatorPrefs, type StatsWindowKind } from '../state/evaluatorPrefs.ts';
import { useApp } from './context.ts';
import { useGameLogBatch } from './gameLogs.ts';
import { useSeasonGames } from './seasonGamesData.ts';
import { StickyHeadTable } from './StickyHead.tsx';
import { LoadDiagnostic, sortHeadKeys } from './common.tsx';
import { eligibleAt, FILTER_POSITION, compareSearchExclude, defaultRankKey, goalieLookup, GOALIE_COLS, goalieStatCols, type GoalieCol, posRankBasis, adjustedDecimals, availableGroups, unavailableStats, rankMixed, visibleStats, formatAdjusted, formatStat, isResearchKey, mergeComparisons, researchValue, POSITION_SHORT, researchColumnsFor, searchPlayers, seasonLabel, showsResearch, sortKeyForSeason, sortRows, STAT_GROUPS, STAT_SHORT, type ResearchKey, type StatGroupId } from './evaluatorFormat.ts';
import { snapshotMismatch } from '../data/snapshot.ts';
import { activeConditions, conditionText, filterMeasure, matchesRowFilters, measureFromKey, measureKey, NO_ROW_FILTERS, reconcileConditions, removalReason, type FilterContext, type FilterMeasure, type FilterSubject, type RowFilters } from '../domain/statFilters.ts';
import { ConditionsField, FiltersPanel, TeamField, sessionStore, useSessionState, type FilterChip } from './FiltersPanel.tsx';
import { InjuryBadge, PlayerName } from './PlayerCard.tsx';
import { activePool, OPPONENT_POOL_PREFIX, opponentPool, type PoolId } from '../domain/teamOwnership.ts';
import { displayTeamName, SAVE_PROBLEM_NOTICE } from '../state/appState.ts';
import type { SaveProblem } from '../state/safeStore.ts';
import { formatRating, formatRostered, raterNotes, resetPlayerRaterCache, usePlayerRater, type RaterView } from './usePlayerRater.ts';

/**
 * Player Evaluator (first functional prototype). Reads the saved roster, never changes it, and keeps
 * its own preferences (pinned players, benchmark, rankings minimum GP) in a separate storage key.
 * The stats snapshot is fetched only when this tab is opened, once per page load.
 */

type StatsStatus = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; file: SkaterStatsFile };

/** One request per season per page load; completed seasons are fetched only when first selected. */
const statsRequests = new Map<string, Promise<SkaterStatsFile>>();
function requestStats(season: string, historical?: { teamGames: number }, cacheBust = false): Promise<SkaterStatsFile> {
  let req = statsRequests.get(season);
  if (!req) {
    req = loadSkaterStats(undefined, { season, historical, cacheBust }).catch((err: unknown) => {
      statsRequests.delete(season); // allow a retry
      throw err;
    });
    statsRequests.set(season, req);
  }
  return req;
}

const LABEL = new Map(STAT_DEFINITIONS.map((d) => [d.key, d.label]));

/** The two Player Evaluator destinations; the benchmark bar above them is shared. */
export type EvaluatorPage = 'roster' | 'rankings';

export function EvaluatorView({ page, onGoRoster }: { page: EvaluatorPage; onGoRoster: () => void }) {
  const { data } = useApp();
  const [status, setStatus] = useState<StatsStatus>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Player Rankings' view settings (stat group, sort, rows shown), in memory until the page is reloaded (2026-12-27): they survive leaving the page and coming back, and the snapshot
  // refetch below, which rebuilds `Evaluator`. A season change keeps all but the rows shown (`rememberPlace`).
  const rankKept = sessionStore('rankings:view');
  // The stats and the Player Rater are one snapshot (src/data/snapshot.ts). If they carry different snapshot ids, both are fetched again once; if they still
  // differ the Player Rater is left out of this view (see `Evaluator`). Only this view uses both files; My Roster reads the Player Rater alone.
  const [snapshotRetried, setSnapshotRetried] = useState(false);
  const onSnapshotMismatch = () => {
    if (snapshotRetried) return;
    console.warn('Stats and Player Rater carry different snapshot ids; fetching both again once.');
    setSnapshotRetried(true);
    setStatus({ state: 'loading' }); // at once, so no table without the ratings is drawn in between (it would end a sort on one of their columns)
    statsRequests.delete(data.season);
    resetPlayerRaterCache();
    setAttempt((a) => a + 1);
  };

  useEffect(() => {
    let live = true;
    setStatus({ state: 'loading' });
    requestStats(data.season, undefined, snapshotRetried && attempt > 0)
      .then((file) => live && setStatus({ state: 'ready', file }))
      .catch((err: Error) => live && setStatus({ state: 'error', message: err.message }));
    return () => {
      live = false;
    };
  }, [data.season, attempt]);

  if (status.state === 'loading') return <div className="empty">Loading NHL player stats…</div>;
  if (status.state === 'error')
    return (
      <div className="notice error">
        <b>Player stats couldn’t be loaded.</b> The rest of Playoff Planner still works. Check your connection and try again.<LoadDiagnostic what="NHL player stats" message={status.message} />{' '}
        <button className="btn small" onClick={() => setAttempt((a) => a + 1)}>
          Try again
        </button>
      </div>
    );
  return <Evaluator file={status.file} page={page} onGoRoster={onGoRoster} onSnapshotMismatch={onSnapshotMismatch} refetchPending={!snapshotRetried} rankKept={rankKept} />;
}

/** Where the page and the table were scrolled when the season changed. */
export interface ScrollMemo {
  /** Page scroll (the page does all vertical scrolling). */
  x: number;
  y: number;
  /** The table's own sideways scroll (`.sh-scroll`). */
  tableLeft: number;
  /** Height of the panel under the benchmark bar, held by the loading placeholder. */
  panelHeight: number;
}
export function readScroll(): ScrollMemo {
  const root = document.querySelector('.evaluator');
  const panel = root?.lastElementChild;
  return { x: window.scrollX, y: window.scrollY, tableLeft: root?.querySelector('.sh-scroll')?.scrollLeft ?? 0, panelHeight: panel ? Math.round(panel.getBoundingClientRect().height) : 0 };
}
export function restoreScroll(m: ScrollMemo): void {
  const table = document.querySelector('.evaluator .sh-scroll');
  if (table) table.scrollLeft = m.tableLeft;
  if (window.scrollX !== m.x || window.scrollY !== m.y) window.scrollTo(m.x, m.y);
}

/**
 * The information row under a player's name in the Stats Normalizer tables (owner request 2026-12-22): Team · Positions · health status, the order used elsewhere in the app. A missing team or
 * positions part is left out with its separator, and the health badge (the app's shared `InjuryBadge`, nothing when healthy) is the last part,
 * after a plain space: its brackets set it apart, so it has no dot (2026-12-27).
 */
export function PlayerInfo({ team, positions, nhlId }: { team: string; positions: string; nhlId: number | undefined }) {
  const parts = [team, positions].filter((x) => x !== '');
  return (
    <span className="ev-meta">
      {parts.join(' · ')}
      <InjuryBadge nhlId={nhlId} lead={parts.length > 0 ? ' ' : ''} />
    </span>
  );
}

function Evaluator({ file, page, onGoRoster, onSnapshotMismatch, refetchPending, rankKept }: { file: SkaterStatsFile; page: EvaluatorPage; onGoRoster: () => void; onSnapshotMismatch: () => void; /** The one refetch after a snapshot mismatch has not been used yet. */ refetchPending: boolean; rankKept: Record<string, unknown> }) {
  const { state, data, toast, resolve, saveProblem } = useApp();
  const [savedPrefs] = useState(openEvaluatorPrefs);
  const [prefs, setPrefs] = useState<EvaluatorPrefs>(savedPrefs.initial);
  const [prefsProblem, setPrefsProblem] = useState<SaveProblem | undefined>(undefined);
  // Which value the column headers sort by; shared by both destinations for this visit (not saved). A visit starts on the REGULAR stats (owner request 2026-12-02).
  // Stat Display and Sort by (owner decision 2026-12-17, Confirmed): Regular Stats Only sets Sort by to Regular Stats, Normalized Stats Only to Normalized Stats, and
  // Normalized + Regular Stats leaves Sort by as it is. Sort by stays user-controlled afterwards (any basis, shown or not). Presentation is separate: the cells always show the
  // normalized value on top. Filters reconcile only when the measurement actually changes (setting the same basis again changes nothing).
  // Persisted with the filters (2026-12-22, Confirmed): a condition is written under one Sort by, so the filters and the mode they were made under come back together after a browser refresh.
  const sortBasis: SortBasis = prefs.sortBasis;
  const setSortBasis = (b: SortBasis) => setPrefs((p) => (p.sortBasis === b ? p : { ...p, sortBasis: b }));
  // What the stat cells show (regular + normalized by default, or either alone); shared by both destinations for this visit (not saved).
  const statDisplay: StatDisplay = prefs.statDisplay;
  const setStatDisplay = (d: StatDisplay) => setPrefs((p) => ({ ...p, statDisplay: d, ...(d !== 'both' ? { sortBasis: d } : {}) }));
  // My Players' sort, position and stat group, kept across season changes the same way (sort 2026-12-08; position and stat group 2026-12-17): the table remounts per season, so they live here.
  const rosterKept = useRef<Record<string, unknown>>({}).current;
  // Position (lifted here with the Filters panel, 2026-12-17), one per screen and kept across season and window changes.
  const [rosterPosition, setRosterPosition] = useKept<PositionFilter>(rosterKept, 'position', 'all');
  // NHL team and statistical conditions (2026-12-17; they replace Min GP), one set per screen, kept in memory for this app session only (never saved).
  // Player Rankings' filters live in the saved preferences (2026-12-22): they survive a browser refresh and clear only through the app's own reset / clear controls. My Players
  // (no longer a destination) keeps its session state.
  const rankFilters = prefs.filters;
  const setRankFilters = (v: RowFilters | ((f: RowFilters) => RowFilters)) => setPrefs((p) => ({ ...p, filters: typeof v === 'function' ? v(p.filters) : v }));
  const rankPositions = prefs.positions;
  const setRankPositions = (v: PositionCode[]) => setPrefs((p) => ({ ...p, positions: v }));
  const [rosterFilters, setRosterFilters] = useSessionState<RowFilters>('roster:filters', NO_ROW_FILTERS);
  useEffect(() => {
    const { problem, value } = savedPrefs.save(prefs);
    setPrefsProblem(problem);
    if (value) setPrefs(value); // with what another tab had saved in the meantime
  }, [prefs, savedPrefs]);

  // Season (saved with the preferences; default the current season) or a completed season's static snapshot.
  const season = prefs.season ?? file.season;
  // Changing the season keeps the user's place (2026-12-06): where the page and the table were scrolled is noted here, the loading placeholder holds the table's height so the page
  // is not shortened (and the browser's scroll clamped), and the position is put back once the new season's table is on screen.
  const scrollMemo = useRef<ScrollMemo | null>(null);
  const [holdHeight, setHoldHeight] = useState<number | null>(null);
  // Rows of Player Rankings shown ("Show 50 More"). Only choosing a season (or Last X Days / Custom Range, in the same menu) starts over at one page (owner decision 2026-12-27);
  // sorting, filters, leaving the page and the snapshot refetch keep it.
  const [rowsShown, setRowsShown] = useKept(rankKept, 'shown', PAGE);
  const rememberPlace = () => {
    setRowsShown(PAGE);
    const m = readScroll();
    scrollMemo.current = m;
    setHoldHeight(m.panelHeight);
  };
  // Choosing a season (the current one included) leaves any Last X days / Custom range window; the window's own settings stay saved for next time.
  const setSeason = (s: string) => {
    rememberPlace();
    setPrefs((p) => ({ ...p, season: s === file.season ? null : s, window: null }));
  };
  const historical = HISTORICAL_SEASONS.find((h) => h.season === season);
  // The player pool (Batch C, Player Rankings only): All Players and My Team read the user's own roster as the reference roster (Roster Max, the blue shading, IR marks); an Opponent Team reads its own.
  // Everything below that used `state.roster` for those reads uses `refRoster`, so the one evaluator and the one set of tables serve every pool.
  const pool: PoolId = page === 'rankings' ? activePool(prefs.pool, state.opponents) : 'all';
  const oppTeam = pool.startsWith(OPPONENT_POOL_PREFIX) ? state.opponents.find((t) => pool === opponentPool(t.id)) : undefined;
  const refRoster = oppTeam ? oppTeam.roster : state.roster;
  const raterLoaded = usePlayerRater(historical?.season);
  // Statistical window (2026-12-10): Last X days or Custom range, current season only (a completed season never reads it). Its dates end on the latest complete game night, the same
  // anchor as the Player Rater's PR7 / PR15 / PR30 and Trade Lab's rates.
  const windowKind = historical ? null : prefs.window;
  const anchor = raterLoaded.file?.gamesThrough ?? file.dataThrough ?? null;
  const windowSpec = useMemo<StatWindowSpec | null>(
    () => (windowKind === 'days' ? { kind: 'days', days: prefs.windowDays } : windowKind === 'range' ? { kind: 'range', from: prefs.windowFrom, to: prefs.windowTo } : null),
    [windowKind, prefs.windowDays, prefs.windowFrom, prefs.windowTo],
  );
  const windowResolved = useMemo(() => (windowSpec ? resolveStatWindow(windowSpec, anchor) : null), [windowSpec, anchor]);
  const windowIssue: WindowIssue | null = windowResolved && !windowResolved.ok ? windowResolved.issue : null;
  const win = windowResolved?.ok ? { from: windowResolved.from, to: windowResolved.to } : null;
  const selectWindow = (kind: StatsWindowKind) => {
    rememberPlace();
    // Custom range starts on the 30-day window ending on the latest complete night (like Trade Lab) until dates are typed.
    setPrefs((p) => {
      const d = anchor ? lastDaysWindow(anchor, 30) : null;
      return { ...p, season: null, window: kind, ...(kind === 'range' && !p.windowFrom && !p.windowTo && d ? { windowFrom: d.from, windowTo: d.to } : {}) };
    });
  };
  // Different snapshot ids: never show ratings beside stats from another snapshot. The view asks for one refetch of both; if the ids still differ the Player
  // Rater stays unavailable here (the stat columns remain, the Research columns and goalies are left out). A completed season's rater is built with its stats and has no snapshot to compare.
  const idMismatch = !historical && raterLoaded.ready && !!raterLoaded.file && snapshotMismatch(file.snapshotId, raterLoaded.file.snapshotId);
  useEffect(() => {
    if (idMismatch) onSnapshotMismatch();
  }, [idMismatch]); // eslint-disable-line react-hooks/exhaustive-deps
  // A window has no Player Rater columns (PR7 / PR15 / PR30 and the season rating are season-level), so the rater is left out, as when the snapshots disagree. Its goalies come from their own
  // games in the window (`windowGoalies`, below), never from the season rows.
  const rater = idMismatch || windowKind ? undefined : raterLoaded;
  const [histStatus, setHistStatus] = useState<StatsStatus>({ state: 'loading' });
  const [histAttempt, setHistAttempt] = useState(0);
  // Completed seasons offer only Full season (default) and Per game; saved separately from the current-season benchmark.
  // The saved benchmark carries into a completed season where it is supported (Actuals, Per game), else shows as Actuals without changing what is saved (historicalBenchmark).
  useEffect(() => {
    if (!historical) return;
    let live = true;
    setHistStatus({ state: 'loading' });
    requestStats(historical.season, historical)
      .then((f) => live && setHistStatus({ state: 'ready', file: f }))
      .catch((err: Error) => live && setHistStatus({ state: 'error', message: err.message }));
    return () => {
      live = false;
    };
  }, [historical, histAttempt]);
  // Game logs the window needs (2026-12-10). League max and Player Rankings read every skater; My Players with another benchmark reads your roster, the pinned players and the
  // benchmark player; Roster max with none of your players having a game in the window reads everyone (it then falls back to league max).
  const seasonSkaterIds = useMemo(() => new Set(file.skaters.map((k) => k.nhlId)), [file]);
  const rosterNhlIds = useMemo(() => refRoster.flatMap((e) => { const n = resolve(e.playerId)?.nhlId; return n !== undefined && seasonSkaterIds.has(n) ? [n] : []; }), [refRoster, resolve, seasonSkaterIds]);
  // The window (as dates) for which Roster max found none of your players with a game and so reads everyone; a different window starts over with just your roster.
  const [escalatedFor, setEscalatedFor] = useState<string | null>(null);
  const winKey = win ? `${win.from}|${win.to}` : null;
  const rosterMaxEscalated = escalatedFor !== null && escalatedFor === winKey;
  const needAll = page === 'rankings' || prefs.benchmark.kind === 'league-max' || (prefs.benchmark.kind === 'roster-max' && rosterMaxEscalated);
  const neededIds = useMemo(() => {
    if (!win) return [];
    if (needAll) return file.skaters.map((k) => k.nhlId);
    const ids = new Set([...rosterNhlIds, ...prefs.pinned.filter((id) => seasonSkaterIds.has(id))]);
    if (prefs.benchmark.kind === 'player' && seasonSkaterIds.has(prefs.benchmark.nhlId)) ids.add(prefs.benchmark.nhlId);
    return [...ids];
  }, [win, needAll, file, rosterNhlIds, prefs.pinned, prefs.benchmark, seasonSkaterIds]);
  // The combined season file (one request, verified against these stats' snapshot) serves every player; only if it is unavailable are the per-player logs read, with a notice that
  // says so, so a failed build or a mismatched file is never hidden behind the slower path.
  const sg = useSeasonGames(!!win, { snapshotId: file.snapshotId, fetchedAt: file.fetchedAt, season: file.season, gamesThrough: file.dataThrough ?? raterLoaded.file?.gamesThrough, raterSnapshotId: !historical && raterLoaded.file && !idMismatch ? raterLoaded.file.snapshotId : undefined });
  const viaSeason = sg.status === 'ready';
  const fallback = !!win && sg.status === 'unavailable';
  // Goalies of the window (2026-12-10). With the combined file: every goalie in it. Without it (fallback): the goalies with a season row in the Player Rater (their ids only, no numbers),
  // else the directory's goalies; the logs read are all of them on Player Rankings and with a league-wide benchmark, otherwise your rostered and pinned goalies.
  const goalieIds = useMemo(() => {
    if (!win) return [];
    if (sg.status === 'ready') return Object.entries(sg.file.players).filter(([, p]) => p.k === 'G').map(([id]) => Number(id));
    const ids = new Set<number>(Object.keys(raterLoaded.file?.goalies ?? {}).map((k) => Number(k.slice(4))));
    if (ids.size === 0) for (const pl of data.players) if (pl.nhlId !== undefined && pl.positions.length > 0 && pl.positions.every((x) => x === 'G')) ids.add(pl.nhlId);
    return [...ids];
  }, [win, sg, raterLoaded.file, data.players]);
  const neededGoalieIds = useMemo(() => {
    if (!fallback) return [];
    if (needAll) return goalieIds;
    const own = new Set([...refRoster.flatMap((e) => { const n = resolve(e.playerId)?.nhlId; return n === undefined ? [] : [n]; }), ...prefs.pinned]);
    return goalieIds.filter((id) => own.has(id));
  }, [fallback, needAll, goalieIds, refRoster, resolve, prefs.pinned]);
  const logs = useGameLogBatch(useMemo(() => [...neededIds, ...neededGoalieIds], [neededIds, neededGoalieIds]), fallback);
  const allIds = useMemo(() => file.skaters.map((k) => k.nhlId), [file]);
  const logsReady = viaSeason || (fallback && logs.ready);
  const logOf = sg.status === 'ready' ? sg.logOf : logs.logOf;
  const windowed = useMemo(
    () => (win && logsReady ? buildWindowedStatsFile(file, viaSeason ? allIds : neededIds, logOf, win.from, win.to) : null),
    [win, logsReady, logOf, file, viaSeason, allIds, neededIds],
  );
  const windowedGoalies = useMemo(
    () => (win && logsReady ? buildWindowedGoalies(viaSeason ? goalieIds : neededGoalieIds, logOf, win.from, win.to) : null),
    [win, logsReady, logOf, viaSeason, goalieIds, neededGoalieIds],
  );
  useEffect(() => {
    // Roster max whose players have no game in the window falls back on league max, which needs everyone's log.
    if (prefs.benchmark.kind !== 'roster-max' || !windowed || rosterMaxEscalated || rosterNhlIds.length === 0) return;
    const rosterSet = new Set(rosterNhlIds);
    if (!windowed.file.skaters.some((k) => rosterSet.has(k.nhlId))) setEscalatedFor(winKey);
  }, [windowed, prefs.benchmark.kind, rosterMaxEscalated, rosterNhlIds, winKey]);
  // Skaters with an incomplete log and goalies whose log could not be read: said, never left out silently.
  const missingLogs = (windowed?.missing.length ?? 0) + (windowedGoalies?.missing.length ?? 0);
  const windowLabel = win ? formatRange(win.from, win.to) : '';
  const shown = windowKind ? (windowed?.file ?? null) : !historical ? file : histStatus.state === 'ready' && histStatus.file.season === season ? histStatus.file : null;
  // Per 60 is offered in a completed season whose snapshot has ice time (both do; it is assumed while the snapshot loads); where a season lacks it, that season shows Actuals and the saved choice is kept.
  const per60Supported = useMemo(() => !shown || seasonSupportsPer60(Object.values(shown.skaters)), [shown]);
  const histChoice = useMemo<BenchmarkChoice>(() => historicalBenchmark(prefs.benchmark, per60Supported), [prefs.benchmark, per60Supported]);
  // The League Settings category columns (PPG, DEF, HAT ...) are filled in once here, so every table, comparison row and ranking reads the same numbers.
  const hatTricks = useMemo<HatTricks | undefined>(() => {
    const f = rater?.file;
    return historical || !f ? undefined : (id) => { const row = f.skaters[`nhl-${id}`]?.s; return row ? (row[17] ?? null) : null; };
  }, [rater?.file, historical]);
  // A window's lines already carry their category columns (hat tricks counted from the same game logs); a season's are filled in here.
  const statsFile = useMemo(() => (shown ? (windowKind ? shown : { ...shown, skaters: withCategoryStats(shown.skaters, hatTricks) }) : null), [shown, hatTricks, windowKind]);
  const choice = historical ? histChoice : prefs.benchmark;
  // Roster Max with no roster to read: the user's own team shows the "Add your roster" panel; an empty Opponent Team falls back to League Max with the usual "Roster max unavailable, using league max" line.
  const rosterMaxNeedsRoster = !historical && choice.kind === 'roster-max' && state.roster.length === 0 && !oppTeam;
  const currentIndex = useMemo(() => buildStatsIndex(file.skaters), [file]);
  const result = useMemo(() => {
    if (!statsFile) return null;
    const r = evaluateSavedRoster({ roster: refRoster, customPlayers: state.customPlayers }, data.players, statsFile, { benchmark: choice });
    // A comparison player without games in a past season keeps their name from the current snapshot.
    for (const c of r.evaluation.comparisons) if (c.status === 'no-games' && c.nhlId !== undefined) c.name = currentIndex.get(c.nhlId)?.name ?? c.name;
    return r;
  }, [refRoster, state.customPlayers, data.players, statsFile, choice, currentIndex]);
  useLayoutEffect(() => {
    const m = scrollMemo.current;
    if (!m || !result) return;
    scrollMemo.current = null;
    restoreScroll(m);
    // Layout that settles a frame later (column widths, the width probe) must not move the user: apply again, then let go.
    requestAnimationFrame(() => {
      restoreScroll(m);
      setHoldHeight(null);
    });
  }, [result]);
  const directoryByNhlId = useMemo(() => {
    const m = new Map<number, Player>();
    for (const p of data.players) if (p.nhlId !== undefined) m.set(p.nhlId, p);
    return m;
  }, [data.players]);
  // NHL ids of your rostered goalies (the stats evaluation sets them aside) and of your players on IR: My Players' G view.
  const rosterGoalieIds = useMemo(
    () => new Set((result?.evaluation.goalies ?? []).flatMap((g) => { const n = resolve(g.playerId)?.nhlId; return n === undefined ? [] : [n]; })),
    [result, resolve],
  );
  // Your rostered NHL ids for Player Rankings' blue shading: the evaluation lists rostered skaters (`result.rosterNhlIds`) and sets your goalies aside, so goalies are added here.
  const rankingsRosterIds = useMemo(() => new Set([...(result?.rosterNhlIds ?? []), ...rosterGoalieIds]), [result, rosterGoalieIds]);
  // Pinned players for My Players, in pin order: a rostered or comparison player as already evaluated, any other pinned skater evaluated like a comparison.
  const pinnedSubjects = useMemo(() => {
    if (!result) return [];
    const ev = result.evaluation;
    return prefs.pinned.flatMap((id): EvaluatedSubject[] => {
      const known = ev.roster.find((s) => s.nhlId === id) ?? ev.comparisons.find((s) => s.nhlId === id);
      if (known) return [known];
      const line = statsFile?.skaters.find((s) => s.nhlId === id);
      return line ? [evaluateSubject({ source: 'comparison', nhlId: id, name: line.name, status: 'ok', stats: line }, ev.benchmark)] : [];
    });
  }, [result, prefs.pinned, statsFile]);
  // Past seasons show the team(s) the player played for that season; the current season the directory team.
  const teamOf = (nhlId: number | undefined, line?: SkaterStatLine) =>
    (historical && line ? line.teams.join('/') : undefined) ?? (nhlId !== undefined ? directoryByNhlId.get(nhlId)?.team : undefined) ?? line?.teams.join('/') ?? '';
  const label = windowKind ? windowLabel : seasonLabel(season);
  const totals = result?.evaluation.benchmark.available === true && result.evaluation.benchmark.basis === 'full-season';
  // None benchmark (2026-11-29): the same raw totals, with each stat as one bold number.
  const raw = totals && choice.kind === 'none';

  // Filters (2026-12-17). Team and the statistical conditions test the rows of the season or window shown; pinned rows always show. The NHL team is the one the table
  // shows: the directory team in the current season, the season's teams in a completed one. Conditions follow the table's measurement (round 4, 2026-12-17): counting
  // stats are tested on the values Sort by ranks on (Regular totals, or the benchmark's normalized values), never on what Stat Display happens to show, and only the
  // League Settings statistics (plus GP and TOI) are offered.
  const rowFilters = page === 'rankings' ? rankFilters : rosterFilters;
  const setRowFilters = page === 'rankings' ? setRankFilters : setRosterFilters;
  // Position is a selection (2026-12-22): none = All, otherwise any combination of C, LW, RW, D and G. Player Rankings saves it; My Players (not a destination any more) keeps its single choice.
  const positions: PositionCode[] = page === 'rankings' ? rankPositions : rosterPosition === 'all' ? [] : [rosterPosition as PositionCode];
  const setPositions = (v: PositionCode[]) => (page === 'rankings' ? setRankPositions(v) : setRosterPosition(v.length > 0 ? v[v.length - 1]! : 'all'));
  const liveMeasure = filterMeasure(result?.evaluation.benchmark, sortBasis);
  // While a season loads there is no benchmark yet: the panel keeps the last measurement (nothing is reconciled until the new one is known).
  const lastMeasure = useRef<FilterMeasure>({ kind: 'actual', benchmark: 'regular' });
  if (liveMeasure) lastMeasure.current = liveMeasure;
  const measure = liveMeasure ?? lastMeasure.current;
  const filterSkaterStats = visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, state.scoring.skater);
  const ctxKey = `${measureKey(measure)}|${filterSkaterStats.join()}|${state.scoring.goalie.join()}`;
  const filterCtx = useMemo<FilterContext>(() => ({ measure, skaterStats: filterSkaterStats, goalieCategories: state.scoring.goalie }), [ctxKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A main-page setting that changes what a counting-stat condition measures (benchmark, Sort by, the benchmark's GP) or drops its League Settings category clears that
  // condition, and says so, rather than applying the old threshold to another unit; compatible conditions (GP, TOI, +/-, goalie stats, same units) and team / position stay.
  useEffect(() => {
    if (!liveMeasure) return;
    const r = reconcileConditions(rowFilters.conditions, filterCtx);
    if (!r.changed) return;
    setRowFilters((f) => ({ ...f, conditions: reconcileConditions(f.conditions, filterCtx).conditions }));
    if (r.removed.length > 0) {
      // Say why: a statistic whose League Settings category is no longer selected, or a counting stat the table now measures differently.
      const text = (cs: typeof r.removed) => cs.map((c) => conditionText(c, measureFromKey(c.measure)) || 'a condition').join(', ');
      const byCategory = r.removed.filter((c) => removalReason(c, filterCtx).reason === 'category');
      const byMeasure = r.removed.filter((c) => removalReason(c, filterCtx).reason === 'measure');
      const parts: string[] = [];
      if (byCategory.length > 0) {
        const labels = [...new Set(byCategory.map((c) => removalReason(c, filterCtx).label))];
        const names = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0];
        parts.push(`Filter removed: ${text(byCategory)}. ${names} ${labels.length > 1 ? 'are' : 'is'} no longer enabled in League Settings.`);
      }
      if (byMeasure.length > 0) parts.push(`Filter removed: ${text(byMeasure)}. The table now measures stats differently.`);
      toast(parts.join(' '));
    }
  }, [ctxKey, page, !!liveMeasure]); // eslint-disable-line react-hooks/exhaustive-deps
  const applied = useMemo<RowFilters>(() => ({ team: rowFilters.team, conditions: activeConditions(rowFilters.conditions, filterCtx) }), [rowFilters, filterCtx]);
  // No measurement in the key: a change of measurement already changes `applied` when it changes the outcome (the old counting-stat conditions stop applying), and Sort by alone must not reset the rows shown.
  const filterKey = `${season}|${windowKind ?? ''}|${applied.team ?? ''}|${applied.conditions.map((c) => `${c.metric}${c.op}${c.value.trim()}`).join(',')}`;
  const rowFilter = useMemo<RowFilter>(() => {
    const teamsOf = (nhlId: number | undefined, line?: SkaterStatLine): readonly string[] => {
      if (historical && line) return line.teams;
      const dir = nhlId !== undefined ? directoryByNhlId.get(nhlId)?.team : undefined;
      return dir ? [dir] : (line?.teams ?? []);
    };
    const skater = (nhlId: number | undefined, line?: SkaterStatLine) => matchesRowFilters({ gamesPlayed: line?.gamesPlayed ?? 0, skater: line, teams: teamsOf(nhlId, line) } satisfies FilterSubject, applied, filterCtx);
    const goalie = (g: GoalieEntry) => matchesRowFilters({ gamesPlayed: g.gp, goalie: g.noGames ? undefined : g, teams: g.team.split('/') } satisfies FilterSubject, applied, filterCtx);
    return { key: filterKey, skater, goalie };
  }, [filterKey, applied, filterCtx, historical, directoryByNhlId]); // eslint-disable-line react-hooks/exhaustive-deps
  const poolName = pool === 'all' ? 'All Players' : pool === 'me' ? displayTeamName(state) : (oppTeam?.name ?? 'Opponent team');
  const teamName = (id: string) => data.teams.find((t) => t.id === id)?.name ?? id;
  const chips: FilterChip[] = [
    ...(page === 'rankings' && pool !== 'all' ? [{ key: 'pool', text: poolName, onClear: () => setPrefs((p) => ({ ...p, pool: 'all' })) }] : []),
    // The selected positions are one filter (PP-008, owner 2026-12-28): one bubble, counted once, cleared together. A single one is taken out with its own button.
    ...(positions.length > 0 ? [{ key: 'positions', text: POSITION_FILTERS.filter((p) => positions.some((code) => code === p.id)).map((p) => p.label).join(', '), onClear: () => setPositions([]) }] : []),
    ...(rowFilters.team ? [{ key: 'team', text: teamName(rowFilters.team), onClear: () => setRowFilters((f) => ({ ...f, team: null })) }] : []),
    ...applied.conditions.map((c) => ({ key: c.id, text: conditionText(c, measure), onClear: () => setRowFilters((f) => ({ ...f, conditions: f.conditions.filter((x) => x.id !== c.id) })) })),
  ];
  const resetFilters = () => {
    if (page === 'rankings') setPrefs((p) => ({ ...p, pool: 'all' }));
    setPositions([]);
    setRowFilters(NO_ROW_FILTERS);
  };

  const fetched = Date.parse(file.fetchedAt);
  const stale = Number.isNaN(fetched) || Date.now() - fetched > STALE_AFTER_MS;
  const when = formatShort(file.fetchedAt.slice(0, 10));

  const setBenchmark = (benchmark: BenchmarkChoice) =>
    setPrefs((p) =>
      historical ? (benchmark.kind === 'full-season' || benchmark.kind === 'per-game' || benchmark.kind === 'per-60' ? { ...p, historicalBasis: benchmark.kind === 'per-60' ? p.historicalBasis : benchmark.kind, benchmark: savedFromHistorical(benchmark) } : p) : { ...p, benchmark },
    );
  const onTogglePin = (id: number) => setPrefs((p) => togglePin(p, id));
  // Compare a player pins the player (2026-12-01): there is one shared pinned list, the pins that are not on your roster being the comparison players.
  const pinFromSearch = (id: number) => setPrefs((p) => pinPlayer(p, id));
  // Clears the whole shared pinned list, however each player was pinned (their own storage key, never the roster); a benchmark player falls back to league max.
  const clearAllPinned = () => {
    if (prefs.benchmark.kind === 'player' && !historical) toast('Pinned players cleared. Benchmark reset to League max.');
    setPrefs(clearPinned);
  };
  // Goalies the compare search can find, on Player Rankings and My Players (2026-12-02; My Players was skater-only before): the goalies in the Player Rater with a name in the player directory.
  // The positions listed next to a player's name in these tables (2026-12-02), in My Roster's order: the roster entry's positions for a rostered player (its override
  // included, as My Roster shows them), else the player directory's fantasy eligibility, else the NHL position. POS RK shows one rank for each.
  const rosterPositions = useMemo(() => new Map(refRoster.flatMap((e) => { const p = resolve(e.playerId); return p?.nhlId === undefined ? [] : [[p.nhlId, effectivePositions(e, p)] as const]; })), [refRoster, resolve]);
  const positionsOf = useMemo(() => (nhlId: number | undefined, nhlPos?: SkaterPositionCode): Position[] => (nhlId !== undefined ? (rosterPositions.get(nhlId) ?? directoryByNhlId.get(nhlId)?.positions) : undefined) ?? (nhlPos ? [POSITION_SHORT[nhlPos] as Position] : []), [rosterPositions, directoryByNhlId]);
  // Names only (a window's numbers never come from the rater): the rater file's goalie names back up the directory.
  const raterNames = (windowKind ? raterLoaded : rater)?.file?.goalieNames;
  const goalieInfo = useMemo(() => goalieLookup(directoryByNhlId, raterNames, !!historical), [directoryByNhlId, raterNames, historical]);
  // Every goalie's row: the season Player Rater's, or, in a window, their own played games in it (a goalie with no game in the window has no row, as a skater has no line).
  const goalieRows = useMemo<GoalieEntry[] | undefined>(() => {
    if (rater) return goalieEntries(rater, goalieInfo, 0);
    if (!windowKind || !windowedGoalies) return undefined;
    return windowedGoalies.goalies.map((g): GoalieEntry => {
      const i = goalieInfo(g.nhlId);
      return { nhlId: g.nhlId, name: i?.name ?? 'Goalie not in player data', team: i?.team ?? '—', gp: g.gp, gs: g.gs, w: g.w, l: g.l, otl: g.otl, so: g.so, sv: g.sv, ga: g.ga, gaa: g.gaa, svpct: g.svpct };
    });
  }, [rater, windowKind, windowedGoalies, goalieInfo]);
  // G is offered when there are goalie rows: the season Player Rater or a window's own games.
  const showGoalies = !!rater || !!goalieRows;
  const goalieHits = useMemo<GoalieHit[]>(
    () => (goalieRows ? goalieRows.filter((g) => goalieInfo(g.nhlId) !== undefined).map((g) => ({ nhlId: g.nhlId, name: g.name, gamesPlayed: g.gp, team: g.team })) : []),
    [goalieRows, goalieInfo],
  );
  // Compare a player / Clear pinned players: the same control and the same shared pinned list on My Players and Player Rankings (2026-12-01).
  const compare = result && statsFile && (
    <div className="ev-cmp-row">
      <ComparisonSearch skaters={windowKind ? file.skaters : statsFile.skaters} goalies={goalieHits} exclude={compareSearchExclude(prefs.pinned)} teamOf={teamOf} positionsOf={positionsOf} onAdd={pinFromSearch} />
      {/* Always shown (2026-11-26): crimson outline when there is something to clear, neutral and disabled otherwise. */}
      <button
        type="button"
        className={`btn small ev-clear ${prefs.pinned.length > 0 ? 'has-items' : ''}`}
        disabled={prefs.pinned.length === 0}
        onClick={clearAllPinned}
      >
        Clear Pinned Players
      </button>
    </div>
  );

  return (
    <div className="stack evaluator">
      {prefsProblem && !saveProblem && <div className="notice" role="alert">{SAVE_PROBLEM_NOTICE[prefsProblem]}</div>}
      <div className="eval-head">
        <div className="eval-title-row">
          <h2 className="eval-title">{page === 'roster' ? 'My Players' : 'Player Rankings'}</h2>
          {/* The player pool moved into Filters (2026-12-17); a pool other than All Players is named here so the page says whose players it ranks. */}
          {page === 'rankings' && pool !== 'all' && <span className="pool-name">{poolName}</span>}
        </div>
        {/* The "NHL stats updated <date>" line was removed (2026-11-26): the footer shows the data date. The stale warning stays. */}
        {historical ? (
          <span className="small muted">NHL {label} regular season (final)</span>
        ) : windowKind ? (
          <span className="small muted">
            {win ? `${windowKind === 'days' ? `Last ${prefs.windowDays} ${prefs.windowDays === 1 ? 'day' : 'days'}` : 'Custom Range'}: ${label}` : ''}
          </span>
        ) : (
          stale && (
            <span className="badge warn" title={`NHL regular-season stats, fetched ${file.fetchedAt.replace('T', ' ').slice(0, 16)} UTC`}>
              Stats from {when}, may be outdated
            </span>
          )
        )}
      </div>

      <BenchmarkBar
        benchmark={result?.evaluation.benchmark}
        choice={choice}
        rosterEmpty={rosterMaxNeedsRoster}
        comparisons={pinnedSubjects.filter((s) => s.source === 'comparison')}
        onChange={setBenchmark}
        historical={!!historical}
        per60={per60Supported}
        season={
          <SeasonField
            season={season}
            seasons={[file.season, ...HISTORICAL_SEASONS.map((h) => h.season)]}
            historical={!!historical}
            onSeason={setSeason}
            window={{
              kind: windowKind,
              days: prefs.windowDays,
              from: prefs.windowFrom,
              to: prefs.windowTo,
              anchor,
              issue: windowIssue,
              onKind: selectWindow,
              onDays: (n) => setPrefs((p) => ({ ...p, windowDays: n })),
              onRange: (from, to) => setPrefs((p) => ({ ...p, windowFrom: from, windowTo: to })),
            }}
          />
        }
      />
      <FiltersPanel key={page} screen={page} chips={chips} onReset={resetFilters}>
        {page === 'rankings' && (
          <label className="field filters-field pool-pick">
            <span className="small muted">Fantasy Team</span>
            <select aria-label="Fantasy Team" value={pool} onChange={(e) => setPrefs((p) => ({ ...p, pool: e.target.value }))}>
              <option value="all">All Players</option>
              <option value="me">{displayTeamName(state)}</option>
              {state.opponents.map((t) => (
                <option key={t.id} value={opponentPool(t.id)}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <PositionField positions={positions} onPositions={setPositions} showGoalies={showGoalies} />
        <TeamField teams={data.teams} value={rowFilters.team} onChange={(team) => setRowFilters((f) => ({ ...f, team }))} />
        <ConditionsField conditions={rowFilters.conditions} ctx={filterCtx} onChange={(conditions) => setRowFilters((f) => ({ ...f, conditions }))} />
      </FiltersPanel>
      {fallback && (
        <div className="notice warn">
          The combined season game file isn’t available ({sg.status === 'unavailable' ? sg.reason : ''}), so each player’s game log is loaded separately. This is slower, and the results are the same.{' '}
          <button className="btn small" onClick={sg.retry}>
            Try again
          </button>
        </div>
      )}
      {windowed && missingLogs > 0 && (
        <div className="notice warn">
          {missingLogs === 1 ? '1 player has' : `${missingLogs} players have`} no complete game log, so {missingLogs === 1 ? 'that player is' : 'those players are'} left out of this window
          {needAll || viaSeason ? ' and out of League max and the rankings' : ''}.
          {fallback && (
            <>
              {' '}
              <button className="btn small" onClick={() => { logs.retry(); sg.retry(); }}>
                Try again
              </button>
            </>
          )}
        </div>
      )}

      {rosterMaxNeedsRoster ? (
        // Roster max with no roster (2026-12-10): the same panel Trade Lab and Lineup show, in place of the page; the controls above stay usable. A roster with no matching skater stats keeps the fallback line instead.
        <div className="panel empty">
          <strong>Add your roster to use Roster Max benchmark</strong>
          <button className="btn primary" onClick={onGoRoster} style={{ marginTop: 8 }}>
            Add Players
          </button>
        </div>
      ) : windowKind && windowIssue ? (
        <div className="notice warn">
          <b>{windowKind === 'days' ? 'Last X Days' : 'Custom Range'}:</b> {windowIssueText(windowIssue, anchor)}
        </div>
      ) : windowKind && !result ? (
        <div className="empty" style={holdHeight ? { minHeight: holdHeight } : undefined} role="status">
          {fallback ? `Loading game logs… ${logs.loaded + logs.failed} of ${logs.total}` : 'Loading game data…'}
        </div>
      ) : !result ? (
        histStatus.state === 'error' ? (
          <div className="notice error">
            <b>{label} stats couldn’t be loaded.</b> Check your connection and try again.<LoadDiagnostic what={`${label} stats`} message={histStatus.message} />{' '}
            <button className="btn small" onClick={() => setHistAttempt((a) => a + 1)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="empty" style={holdHeight ? { minHeight: holdHeight } : undefined}>Loading {label} NHL player stats…</div>
        )
      ) : idMismatch && refetchPending ? (
        // Both files are about to be fetched again: no table from the two snapshots meanwhile, which would also end a sort on a Player Rater or goalie column that is only briefly gone (2026-12-27).
        <div className="empty">Loading NHL player stats…</div>
      ) : page === 'roster' ? (
        <RosterPanel
          key={`${season}|${windowKind ?? ''}`}
            roster={result.evaluation.roster}
            comparisons={result.evaluation.comparisons}
            benchmark={result.evaluation.benchmark}
            teamOf={teamOf}
            pinnedRows={pinnedSubjects}
            onTogglePin={onTogglePin}
            emptyRoster={state.roster.length === 0}
            onGoRoster={onGoRoster}
            pinned={prefs.pinned}
            sortBasis={sortBasis}
            onSortBasis={setSortBasis}
            sortKept={rosterKept}
            statDisplay={statDisplay}
            onStatDisplay={setStatDisplay}
            position={rosterPosition}
            onPosition={setRosterPosition}
            filter={rowFilter}
            rosterGoalieIds={rosterGoalieIds}
            goalieInfo={goalieInfo}
            positionsOf={positionsOf}
            totals={totals}
            raw={raw}
            noGames={historical ? `No NHL games in ${label}` : windowKind ? `No games played in ${label}` : undefined}
            unloadedIds={windowKind && windowed ? new Set(windowed.missing) : undefined}
            seasonText={label}
            rater={rater}
            goalieRows={goalieRows}
            compare={compare}
          />
      ) : (
        <RankingsPanel
          kept={rankKept}
          shown={rowsShown}
          onShowMore={() => setRowsShown((n) => n + PAGE)}
          skaters={statsFile!.skaters}
          benchmark={result.evaluation.benchmark}
          seasonText={label}
          compare={compare}
          totals={totals}
          raw={raw}
          rosterNhlIds={rankingsRosterIds}
          teamPool={pool !== 'all'}
          poolGoalieIds={rosterGoalieIds}
          poolEmpty={refRoster.length === 0}
          ghostInfo={(id) => directoryByNhlId.get(id)}
          positions={rankPositions}
          onPositions={setRankPositions}
          filter={rowFilter}
          teamOf={teamOf}
          pinned={prefs.pinned}
          onTogglePin={onTogglePin}
          sortBasis={sortBasis}
          onSortBasis={setSortBasis}
          statDisplay={statDisplay}
          onStatDisplay={setStatDisplay}
          rater={rater}
          goalieRows={goalieRows}
          goalieInfo={goalieInfo}
          positionsOf={positionsOf}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Benchmark

function BenchmarkBar(props: {
  /** Undefined while a completed season's stats are loading. */
  benchmark: Benchmark | undefined;
  choice: BenchmarkChoice;
  /** No saved roster: Roster max has nothing to read, and the page says so with its own panel (the fallback line is then not shown). */
  rosterEmpty?: boolean;
  comparisons: EvaluatedSubject[];
  onChange: (c: BenchmarkChoice) => void;
  historical: boolean;
  /** A completed season offers Per 60 only when its snapshot has ice time (`seasonSupportsPer60`). */
  per60?: boolean;
  /** Season / Last X days / Custom range: a primary control, beside Benchmark and never inside Filters (owner decision 2026-12-17). */
  season: React.ReactNode;
}) {
  const { choice, onChange, historical } = props;
  const benchmark: Benchmark = props.benchmark ?? { available: false, choice, reason: 'no-stats' };
  const totals = benchmark.available && benchmark.basis === 'full-season';
  const [draft, setDraft] = useState(choice.kind === 'custom' ? String(choice.gamesPlayed) : '');
  useEffect(() => {
    if (choice.kind === 'custom') setDraft(String(choice.gamesPlayed));
  }, [choice]);
  const players = props.comparisons.filter((c) => c.status === 'ok' && c.nhlId !== undefined);
  const value = choice.kind === 'player' ? `p:${choice.nhlId}` : choice.kind;
  const draftNum = Number(draft);
  const draftValid = /^\d+$/.test(draft) && draftNum >= 1 && draftNum <= SEASON_GAMES;

  const select = (v: string) => {
    if (v === 'league-max' || v === 'roster-max' || v === 'per-game' || v === 'per-60' || v === 'full-season' || v === 'none') onChange({ kind: v });
    else if (v === 'custom') onChange({ kind: 'custom', gamesPlayed: benchmark.available ? benchmark.gamesPlayed : SEASON_GAMES });
    else onChange({ kind: 'player', nhlId: Number(v.slice(2)) });
  };

  return (
    <div className="panel bench">
      <div className="bench-main">
        <div className="bench-value">
          {totals ? (
            <b>Actual Stats</b>
          ) : benchmark.available && benchmark.basis === 'per-game' ? (
            // Per game said "Normalized to 1 GP", which reads as a data error (2026-11-26).
            <>
              Stats <b>per game played</b>
            </>
          ) : benchmark.available && benchmark.basis === 'per-60' ? (
            <>
              Stats <b>per 60 minutes</b>
            </>
          ) : benchmark.available ? (
            <>
              Normalized to <b>{benchmark.gamesPlayed} GP</b>
            </>
          ) : (
            <b>{props.benchmark ? 'No benchmark' : 'Loading…'}</b>
          )}
        </div>
        {!benchmark.available && props.benchmark && <div className="small muted">Choose a benchmark to see normalized stats.</div>}
        {benchmark.available && benchmark.choice.kind === 'roster-max' && benchmark.basis === 'league-max' && !props.rosterEmpty && (
          <div className="small muted">Roster max unavailable, using league max</div>
        )}
      </div>
      <div className="bench-controls">
        {/* Label and select stay together (2026-11-28), like Season; on phones the two sit side by side. */}
        <span className="bench-pick">
        <label className="small muted" htmlFor="bench-select">
          Benchmark
        </label>
        {historical ? (
          // Completed seasons: actual totals or per game only.
          <select id="bench-select" value={value} onChange={(e) => select(e.target.value)}>
            <option value="full-season">Actuals</option>
            <option value="per-game">Per Game</option>
            {props.per60 && <option value="per-60">Per 60</option>}
          </select>
        ) : (
          <select id="bench-select" value={value} onChange={(e) => select(e.target.value)}>
            <option value="league-max">League Max</option>
            <option value="roster-max">Roster Max</option>
            <option value="per-game">Per Game</option>
            <option value="per-60">Per 60</option>
            <option value="none">Actuals</option>
            {players.map((p) => (
              <option key={p.nhlId} value={`p:${p.nhlId}`}>
                {p.name} ({p.stats!.gamesPlayed} GP)
              </option>
            ))}
            {choice.kind === 'player' && !players.some((p) => p.nhlId === choice.nhlId) && <option value={value}>Comparison player</option>}
            <option value="custom">Custom…</option>
          </select>
        )}
        </span>
        {!historical && choice.kind === 'custom' && (
          <span className="bench-custom">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={SEASON_GAMES}
              step={1}
              aria-label="Custom benchmark games played"
              aria-invalid={!draftValid}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                const n = Number(e.target.value);
                if (/^\d+$/.test(e.target.value) && n >= 1 && n <= SEASON_GAMES) onChange({ kind: 'custom', gamesPlayed: n });
              }}
            />
            <span className="small muted">GP</span>
            {!draftValid && <span className="badge bad">1–{SEASON_GAMES}</span>}
          </span>
        )}
        {props.season}
      </div>
    </div>
  );
}

/**
 * Season or statistical window, beside Benchmark (owner decision 2026-12-17: a primary analysis control, kept outside Filters): a season, or Last X days / Custom range of the current season (2026-12-10).
 */
function SeasonField(props: {
  season: string;
  /** The current season first, then completed seasons. */
  seasons: string[];
  historical: boolean;
  onSeason: (season: string) => void;
  window: {
    kind: StatsWindowKind | null;
    days: number;
    from: string;
    to: string;
    anchor: string | null;
    issue: WindowIssue | null;
    onKind: (kind: StatsWindowKind) => void;
    onDays: (days: number) => void;
    onRange: (from: string, to: string) => void;
  };
}) {
  const { historical } = props;
  return (
    <>
      {/* Label and select wrap together on narrow screens. */}
      <span className="bench-season">
        <label className="small muted" htmlFor="season-select">
          Season
        </label>
        <select
          id="season-select"
          value={props.window.kind ? `window:${props.window.kind}` : props.season}
          onChange={(e) => (e.target.value === 'window:days' ? props.window.onKind('days') : e.target.value === 'window:range' ? props.window.onKind('range') : props.onSeason(e.target.value))}
        >
          {props.seasons.map((s) => (
            <option key={s} value={s}>
              {seasonLabel(s)}
            </option>
          ))}
          {/* Windows are of the current season, so they are offered only while it is selected (a completed season hides them and is never switched away from). */}
          {!historical && <option value="window:days">Last X Days</option>}
          {!historical && <option value="window:range">Custom Range</option>}
        </select>
      </span>
      {!historical && props.window.kind === 'days' && <WindowDays days={props.window.days} onDays={props.window.onDays} />}
      {!historical && props.window.kind === 'range' && <WindowRange from={props.window.from} to={props.window.to} max={props.window.anchor} invalid={!!props.window.issue} onRange={props.window.onRange} />}
    </>
  );
}

/** Last X days: the number of calendar days (1–365), ending on the latest complete game night. */
function WindowDays({ days, onDays }: { days: number; onDays: (n: number) => void }) {
  const [draft, setDraft] = useState(String(days));
  useEffect(() => setDraft(String(days)), [days]);
  const valid = parseWindowDays(draft) !== null;
  return (
    <span className="bench-window">
      <span className="small muted">Last</span>
      <input
        type="number"
        inputMode="numeric"
        min={WINDOW_DAYS_MIN}
        max={WINDOW_DAYS_MAX}
        step={1}
        aria-label="Last X Days: number of days"
        aria-invalid={!valid}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = parseWindowDays(e.target.value);
          if (n !== null) onDays(n);
        }}
      />
      <span className="small muted">days</span>
      {!valid && <span className="badge bad">{WINDOW_DAYS_MIN}–{WINDOW_DAYS_MAX}</span>}
    </span>
  );
}

/** Custom range: exact From and To dates, both included; To is at most the latest complete game night. */
function WindowRange({ from, to, max, invalid, onRange }: { from: string; to: string; max: string | null; invalid: boolean; onRange: (from: string, to: string) => void }) {
  return (
    <span className="bench-window">
      <label className="small muted">
        From
        <input type="date" aria-label="Custom Range: from date" aria-invalid={invalid} value={from} max={max ?? undefined} onChange={(e) => onRange(e.target.value, to)} />
      </label>
      <label className="small muted">
        To
        <input type="date" aria-label="Custom Range: to date" aria-invalid={invalid} value={to} max={max ?? undefined} onChange={(e) => onRange(from, e.target.value)} />
      </label>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Roster evaluation

const REASON: Record<string, string> = {
  'no-games': 'No NHL games yet this season',
  unmatched: 'Not linked to an NHL player, so no stats',
  'unknown-player': 'Not found in the current player data',
};

type SortState = { key: StatKey | ResearchKey | GoalieStatKey; dir: 'desc' | 'asc' } | null;

/** Player Rater column headers (Research group, 2026-11-29): PR7, PR15, PR30, PR, %ROST, sortable like the stat headers. */
function ResearchHeaders({ sort, onSort, divider, historical }: { historical?: boolean; sort: { key: string; dir: 'desc' | 'asc' } | null; onSort: (k: ResearchKey) => void; /** A thin line before the first column, where the Research group starts. */ divider?: boolean }) {
  return (
    <>
      {researchColumnsFor(!!historical).map((c, i) => (
        <Fragment key={c.key}>
        <th
          className={`n sortable research-col${c.key === 'posrk' ? ' rk-c' : ''}${sort?.key === c.key ? ' active' : ''}${divider && i === 0 ? ' grp-start' : ''}`}
          title={`${c.title}${c.key === 'rost' || c.key === 'posrk' ? '' : ' — normalized rating over the regular rating'}. ${c.key === 'posrk' ? 'Sorts by the rank at the filtered position, else at the first position listed (1 is best)' : 'Uses your League Settings categories'}. Click to sort.`}
          aria-sort={sort?.key === c.key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
          onClick={() => onSort(c.key)} {...sortHeadKeys}
        >
          {c.short}
        </th>
        </Fragment>
      ))}
    </>
  );
}

/** The direction a column sorts in on its first click: best first, which is lowest first for GAA and for POS RK (rank 1 is best). */
const firstDir = (key: string): 'asc' | 'desc' => (key === 'gaa' || key === 'posrk' ? 'asc' : 'desc');

/** The text lines of one POS RK cell: one rank per position shown, three positions over two lines (a, b, / c). Shared by the cell and the sort-stable width capacity. */
function posRankLines(r: PositionRank | undefined, shown: readonly Position[]): string[] {
  const ranks = ranksInOrder(r, shown).map((x) => (x === null ? '—' : String(x)));
  return ranks.length > 2 ? [`${ranks.slice(0, 2).join(', ')},`, ranks.slice(2).join(', ')] : [ranks.join(', ')];
}

/** The position a POS RK cell is shown at: the one a position filter is on, else the player's own. */
const rankPositionOf = (f: PositionFilter): Position | undefined => (f === 'all' ? undefined : f === 'G' ? 'G' : FILTER_POSITION[f]);

/**
 * One Player Rater rating cell (PR, PR7, PR15, PR30), following Stat Display like the stat cells: the normalized rating bold over
 * the regular rating, either alone, or just the regular rating where there is no normalized one (goalies, past seasons).
 */
function RatingCell({ regular, norm, display, className = '', wait }: { regular: number | null | undefined; norm: number | null | undefined; display: StatDisplay; className?: string; wait?: string }) {
  if (wait || norm === null || norm === undefined) return <td className={`n${className}`}>{wait ?? formatRating(regular)}</td>;
  if (display === 'actual') {
    // Regular Stats Only: the regular rating alone, as the actual stats are (like the None benchmark's single bold number).
    return (
      <td className={`n ev-raw${className}`}>
        <b>{formatRating(regular)}</b>
      </td>
    );
  }
  return (
    <td className={`n ev-cell${className}`}>
      <b>{formatRating(norm)}</b>
      {display === 'both' && <span className="ev-actual">{formatRating(regular)}</span>}
    </td>
  );
}

/** Player Rater cells (PR7, PR15, PR30, PR, %ROST). %ROST is ownership, not a rating, so Stat Display never changes it. */
function ResearchCells({ rater, nhlId, totals, divider, display = 'both', positions, rankPos }: { rater: RaterView; nhlId: number | undefined; totals: boolean; divider?: boolean; display?: StatDisplay; /** The positions listed next to the name, in that order: POS RK shows one rank for each. */ positions: readonly Position[] ; /** A position view shows only the rank at that position (the labels beside the name stay complete); All shows every position's rank. */ rankPos?: Position}) {
  const v = rater.of(nhlId);
  const rost = rater.rostered(nhlId);
  const wait = !rater.ready ? '…' : undefined;
  const cell = (regular: number | null | undefined, norm: number | null | undefined, className = '') => (
    <RatingCell
      regular={regular}
      norm={totals ? null : norm}
      display={display}
      className={className}
      wait={wait}
    />
  );
  return (
    <>
      {!rater.historical && cell(v?.pr7, v?.norm7, divider ? ' grp-start' : '')}
      {!rater.historical && cell(v?.pr15, v?.norm15)}
      {!rater.historical && cell(v?.pr30, v?.norm30)}
      {cell(v?.pr, v?.norm, rater.historical && divider ? ' grp-start' : '')}
      {(() => {
        // POS RK (2026-12-02), right after PR: one rank per position listed next to the name, in that order, separated by commas (10, 11), among every rated player at that
        // position (never among the rows shown). The normalized position ranks, ranked on the normalized rating the same way, are the bold first line (skaters only; a goalie has
        // none) and the regular ranks the small muted line beneath, exactly like the PR cell next to it (corrected 2026-12-02: it had been the other way round). Three positions take two lines per
        // line (a, b, / c) so the column stays as narrow as for two. Stat Display and the benchmark decide which lines show, as for PR.
        if (wait) return <td className="n rk-c">{wait}</td>;
        const reg = rater.posRank(nhlId);
        const norm = !totals ? rater.posRank(nhlId, 'norm') : undefined;
        const shown = rankPos && positions.includes(rankPos) ? [rankPos] : positions;
        const fmt = (r: PositionRank | undefined) => posRankLines(r, shown);
        const regLines = fmt(reg);
        const title = reg ? describePosRank(reg, norm) : undefined;
        if (!reg) return <td className="n rk-c">—</td>;
        if (!norm) {
          return (
            <td className="n rk-c" title={title}>
              {regLines.map((t, i) => (
                <div key={i} data-rk="reg">
                  {t}
                </div>
              ))}
            </td>
          );
        }
        const normLines = fmt(norm);
        // Same convention as every paired column (RatingCell, StatCell): the NORMALIZED value larger and bold, first; the REGULAR value smaller and muted beneath it. Regular Stats Only: the regular value alone, bold.
        if (display === 'actual') {
          return (
            <td className="n rk-c ev-raw" title={title}>
              {regLines.map((t, i) => (
                <div key={i} data-rk="reg">
                  <b>{t}</b>
                </div>
              ))}
            </td>
          );
        }
        return (
          <td className="n rk-c ev-cell" title={title}>
            {normLines.map((t, i) => (
              <b key={i} data-rk="norm">
                {t}
              </b>
            ))}
            {display === 'both' &&
              regLines.map((t, i) => (
                <span key={i} className="ev-actual" data-rk="reg">
                  {t}
                </span>
              ))}
          </td>
        );
      })()}
      {/* %ROST values carry their % (2026-11-30): the header is wider than the values, and right-aligned values that are narrower than the header leave a wider gap before the column than between the others. */}
      {!rater.historical && <td className="n">{wait ?? (rost === null ? '—' : `${formatRostered(rost)}%`)}</td>}
    </>
  );
}

/** Sortable stat column headers, shared by both tables. */
/** The GP column header of both skater tables (2026-12-06): sortable like every stat column, in All and in every position (it was sortable only in the goalie view). */
export function GamesPlayedHeader({ sort, onSort }: { sort: { key: string; dir: 'desc' | 'asc' } | null; onSort: (k: StatKey) => void }) {
  return (
    <th
      className={`n sortable${sort?.key === 'gamesPlayed' ? ' active' : ''}`}
      title="Games played (actual). Click to sort."
      aria-sort={sort?.key === 'gamesPlayed' ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
      onClick={() => onSort('gamesPlayed')} {...sortHeadKeys}
    >
      GP
    </th>
  );
}

function StatHeaders({ stats, sort, onSort }: { stats: StatKey[]; sort: { key: string; dir: 'desc' | 'asc' } | null; onSort: (k: StatKey) => void }) {
  return (
    <>
      {stats.map((k) => (
        <th
          key={k}
          className={`n sortable${sort?.key === k ? ' active' : ''}`}
          title={`${LABEL.get(k)}${isScaledStat(k) ? ' — normalized, actual below' : ' — as reported'}. Click to sort.`}
          aria-sort={sort?.key === k ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
          onClick={() => onSort(k)} {...sortHeadKeys}
        >
          {STAT_SHORT[k]}
        </th>
      ))}
    </>
  );
}

function StatGroupToggle({ group, onChange, groups }: { group: StatGroupId; onChange: (g: StatGroupId) => void; groups: readonly { id: StatGroupId; label: string }[] }) {
  // Research (Player Rater, % rostered) covers the current season only, so past seasons don't offer it.
  // A group with no column left after League Settings' categories is not offered (2026-11-29).
  return (
    <div className="segmented" role="group" aria-label="Stat group">
      {groups.map((g) => (
        <button key={g.id} aria-pressed={group === g.id} onClick={() => onChange(g.id)}>
          {g.label}
        </button>
      ))}
    </div>
  );
}

/** Which value a stat column sorts by (independent of Stat Display, which only changes what the cells show). */
type SortBasis = 'normalized' | 'actual';
const SORT_BASES: { id: SortBasis; label: string }[] = [
  { id: 'normalized', label: 'Normalized Stats' },
  { id: 'actual', label: 'Regular Stats' },
];

/** What each stat cell shows (2026-11-30): regular + normalized (the default: normalized bold over actual), or either alone. Display only. */
type StatDisplay = 'both' | 'normalized' | 'actual';
const STAT_DISPLAYS: { id: StatDisplay; label: string }[] = [
  { id: 'actual', label: 'Regular Stats Only' },
  { id: 'normalized', label: 'Normalized Stats Only' },
  { id: 'both', label: 'Normalized + Regular Stats' },
];

/** Compact labelled dropdown (checked menu), shared by Stat Display and Sort by. */
function CompactMenu<T extends string>(props: { label: string; ariaName: string; title: string; options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const { options, value, onChange } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const label = options.find((b) => b.id === value)!.label;
  return (
    <div className="sort-basis" ref={ref}>
      <span className="sort-basis-label" aria-hidden="true">
        {props.label}
      </span>
      <button
        type="button"
        className="sort-basis-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${props.ariaName}: ${label}`}
        title={props.title}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        <svg className="sort-basis-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="sort-basis-menu" role="menu" aria-label={props.ariaName}>
          {options.map((b) => (
            <button
              key={b.id}
              type="button"
              role="menuitemradio"
              aria-checked={b.id === value}
              className="sort-basis-item"
              onClick={() => {
                onChange(b.id);
                setOpen(false);
              }}
            >
              <span className="sort-basis-check" aria-hidden="true">
                {b.id === value ? '✓' : ''}
              </span>
              {b.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Stat Display directly above Sort by (2026-11-30). Neither changes a calculation; Sort by chooses what a header click sorts on, Stat Display only what the cells show. */
function EvalMenus(props: { statDisplay: StatDisplay; onStatDisplay: (v: StatDisplay) => void; sortBasis: SortBasis; onSortBasis: (v: SortBasis) => void }) {
  return (
    <div className="ev-menus">
      <div className="ev-display">
        <CompactMenu label="Display:" ariaName="Stat display" title="Which values the stat cells show" options={STAT_DISPLAYS} value={props.statDisplay} onChange={props.onStatDisplay} />
        {props.statDisplay === 'both' && <span className="ev-key"><span>Bold = Normalized ·</span>{' '}<span>Unbolded = Actual</span></span>}
      </div>
      <CompactMenu label="Sort and Filter by:" ariaName="Sort and Filter by" title="Which values the column headers sort by" options={SORT_BASES} value={props.sortBasis} onChange={props.onSortBasis} />
    </div>
  );
}

/** Compact pin toggle at the bottom-right of the Player cell: it floats over the cell's empty corner, so the Player column keeps its width. */
function PinButton({ name, pinned, onToggle }: { name: string; pinned: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`ev-pin ${pinned ? 'on' : ''}`} aria-pressed={pinned} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${name}`} title={pinned ? 'Unpin' : 'Pin to the top'} onClick={onToggle}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M10.5 1.5l4 4-1.6.6-2.3 2.3.3 2.6-1.2 1.2-2.9-2.9-4.1 4.1-.7-.7 4.1-4.1L3.2 6.7l1.2-1.2 2.6.3 2.3-2.3z" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function RosterPanel(props: {
  roster: EvaluatedSubject[];
  comparisons: EvaluatedSubject[];
  benchmark: Benchmark;
  teamOf: (nhlId: number | undefined, line?: SkaterStatLine) => string;
  /** Pinned players (any skater with stats), in pin order, shown above the roster rows. */
  pinnedRows: EvaluatedSubject[];
  onTogglePin: (id: number) => void;
  emptyRoster: boolean;
  onGoRoster: () => void;
  /** Shared pinned NHL ids in pin order: pinned goalies sit among the pinned skaters (2026-12-02). */
  pinned: readonly number[];
  /** Compare a player / Clear pinned players: a row under the stat groups, above the table (2026-11-26). */
  compare: React.ReactNode;
  sortBasis: SortBasis;
  onSortBasis: (v: SortBasis) => void;
  statDisplay: StatDisplay;
  onStatDisplay: (v: StatDisplay) => void;
  /** The sort, kept while the season changes (see `useKept`). */
  sortKept: Record<string, unknown>;
  /** Position (owned by the Evaluator so it survives season changes, 2026-12-17) and the team / statistical conditions of the Filters panel. */
  position: PositionFilter;
  onPosition: (p: PositionFilter) => void;
  filter: RowFilter;
  /** Your goalies / players on IR for the G view (2026-11-30). */
  rosterGoalieIds: ReadonlySet<number>;
  goalieInfo: (nhlId: number) => { name: string; team: string } | undefined;
  /** The positions listed next to a player's name (My Roster's order), for POS RK. */
  positionsOf: (nhlId: number | undefined, nhlPos?: SkaterPositionCode) => Position[];
  /** Full season: cells show the actual totals only. */
  totals: boolean;
  /** None benchmark: raw totals, each as one bold number. */
  raw: boolean;
  /** Reason text for players without games in a completed season. */
  noGames?: string;
  /** Window only: players whose game log could not be loaded (their row says so rather than "no games"). */
  unloadedIds?: ReadonlySet<number>;
  seasonText: string;
  /** Player Rater for the current season (undefined for past seasons: no Research columns). */
  rater?: RaterView;
  /** Every goalie's row (Min GP 0): the season Player Rater's, or a window's own games. Undefined: no goalies (a past season). */
  goalieRows?: readonly GoalieEntry[];
}) {
  const { state } = useApp();
  // The stat group is kept while the season or window changes (2026-12-17; it reset before, as the table remounts per season), as in Player Rankings.
  const [groupPref, setGroup] = useKept<StatGroupId>(props.sortKept, 'group', 'all');
  const groups = availableGroups(state.scoring.skater, !!props.rater);
  const group = groups.some((g) => g.id === groupPref) ? groupPref : 'all';
  const decimals = adjustedDecimals(props.benchmark.available ? props.benchmark.basis : undefined);
  const [sortPref, setSortPref] = useKept<SortState>(props.sortKept, 'sort', null);
  // Position (fantasy positions; G shows your rostered goalies), as in Player Rankings; chosen in the Filters panel.
  const { position, onPosition } = props;
  const hasGoalies = !!props.rater || !!props.goalieRows;
  useEffect(() => {
    if (!hasGoalies && position === 'G') onPosition('all');
  }, [hasGoalies, position]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only the scoring categories selected in League Settings (2026-11-29).
  const stats = visibleStats(STAT_GROUPS.find((g) => g.id === group)!.stats, state.scoring.skater);
  const research = !!props.rater && showsResearch(group);
  // Goalies (2026-12-02): your rostered goalies and the pinned ones are rows of this table, as in Player Rankings (All: skater stats are "—", the selected goalie
  // categories follow as their own columns, then the Player Rater columns; the other positions list no goalie columns). They are listed after the skaters unless a
  // Player Rater or goalie column is sorted. The goalie columns follow the goalie categories selected in League Settings whatever the roster holds (a roster without goalies still lists them).
  const pinnedSet = useMemo(() => new Set(props.pinned), [props.pinned]);
  const allGoalies = useMemo(() => (props.rater || props.goalieRows ? [...(props.goalieRows ?? [])] : []), [props.rater, props.goalieRows]);
  const rosterGoalies = position === 'all' && hasGoalies ? [...allGoalies.filter((g) => props.rosterGoalieIds.has(g.nhlId) && !pinnedSet.has(g.nhlId) && props.filter.goalie(g)), ...((props.rater ? props.rater.file : props.goalieRows) ? noGameGoalies(allGoalies, new Set([...props.rosterGoalieIds].filter((id) => !pinnedSet.has(id))), props.goalieInfo, props.filter.goalie) : [])] : [];
  const pinnedItems = props.pinned.flatMap((id): ({ kind: 's'; subject: EvaluatedSubject } | { kind: 'g'; goalie: GoalieEntry })[] => {
    const subject = props.pinnedRows.find((x) => x.nhlId === id);
    if (subject) return [{ kind: 's', subject }];
    const goalie = allGoalies.find((g) => g.nhlId === id);
    return goalie ? [{ kind: 'g', goalie }] : [];
  });
  // Goalie statistics: only Stats = All, after the skater statistics and before Research (owner decisions 2026-12-06).
  const goalieCols = position === 'all' ? goalieStatCols(position, group, state.scoring.goalie) : [];
  const cols = stats.length + goalieCols.length + 2 + (research ? researchColumnsFor(!!props.rater?.historical).length : 0);
  // The chosen sort applies only while its column is shown (Player Rater columns need the Research view and the season's own columns; a goalie column needs a goalie row): otherwise the
  // table is unsorted and the choice is kept, so it returns with its column, as in Player Rankings (a season without PR7 / PR15 / PR30 / %ROST, another stat group).
  const sortShown = (k: string) =>
    k === 'gamesPlayed' || (isResearchKey(k) ? research && researchColumnsFor(!!props.rater?.historical).some((c) => c.key === k) : isGoalieStat(k) ? goalieCols.some((c) => c.key === k) : stats.includes(k as StatKey));
  const sort: SortState = sortPref && sortShown(sortPref.key) ? sortPref : null;
  const onSort = (key: StatKey | ResearchKey | GoalieStatKey) =>
    setSortPref(sort?.key === key ? (sort.dir === firstDir(key) ? { key, dir: firstDir(key) === 'asc' ? 'desc' : 'asc' } : null) : { key, dir: firstDir(key) });
  // Comparison players sit among rostered players by position, and join the same sort.
  const pinnedIds = new Set(props.pinnedRows.flatMap((s) => (s.nhlId !== undefined ? [s.nhlId] : [])));
  const isPinned = (s: EvaluatedSubject) => s.nhlId !== undefined && pinnedIds.has(s.nhlId);
  // The position filter uses fantasy eligibility (the positions listed next to the name), not only the NHL position code (2026-12-02); team and the statistical conditions
  // come from the Filters panel (a row without stats counts as 0 GP).
  const merged = mergeComparisons(props.roster, props.comparisons).filter(
    (s) => !isPinned(s) && props.filter.skater(s.nhlId, s.stats) && (position === 'all' || position === 'G' || (!!s.stats && eligibleAt(props.positionsOf(s.nhlId, s.stats.position), position))),
  );
  const rankBasis = posRankBasis(!!props.totals, props.sortBasis);
  const showTable = !props.emptyRoster || props.comparisons.length > 0 || pinnedItems.length > 0;
  const normalized = !props.totals && props.sortBasis === 'normalized';
  const goalieSort = !!sort && isGoalieStat(sort.key);
  const sign = sort?.dir === 'desc' ? -1 : 1;
  const goalieValue = (g: GoalieEntry): number | null =>
    !sort || g.noGames ? null : sort.key === 'gamesPlayed' ? g.gp : isResearchKey(sort.key) ? (props.rater ? researchValue(props.rater, g.nhlId, sort.key, normalized, ['G'], rankPositionOf(position), rankBasis) : null) : goalieSort ? ((g as unknown as Record<string, number | null>)[sort.key] ?? null) : null;
  const skaterValue = (s: EvaluatedSubject): number | null => (sort?.key === 'gamesPlayed' ? (s.status === 'ok' && s.stats ? s.stats.gamesPlayed : null) : sort && isResearchKey(sort.key) && s.status === 'ok' && s.stats && props.rater ? researchValue(props.rater, s.nhlId, sort.key, normalized, props.positionsOf(s.nhlId, s.stats?.position), rankPositionOf(position), rankBasis) : null);
  const before = (x: number | null, y: number | null) => (x === null || y === null ? x !== null || y === null : sign * (x - y) <= 0);
  // The one ordering of My Players, used for the table body and again for the pinned rows (pinned players only): the skaters by the selected column, then goalies joined
  // by their Player Rater value (as Player Rankings does, goalies fall back to the regular rating) or their own column; otherwise goalies last. Without a sort: as given.
  const arrange = (skaters: EvaluatedSubject[], goalies: GoalieEntry[]) => {
    const sortedSkaters =
      !sort || goalieSort
        ? skaters
        : isResearchKey(sort.key)
          ? sortRows(skaters, 'points', sort.dir, false, (r) => (props.rater ? researchValue(props.rater, r.nhlId, sort.key as ResearchKey, normalized, props.positionsOf(r.nhlId, r.stats?.position), rankPositionOf(position), rankBasis) : null))
          : sortRows(skaters, sort.key as StatKey, sort.dir, normalized && isScaledStat(sort.key as StatKey));
    const sortedGoalies = sort ? [...goalies].sort((a, b) => { const x = goalieValue(a); const y = goalieValue(b); return x === null || y === null ? (x === y ? 0 : x === null ? 1 : -1) : sign * (x - y); }) : goalies;
    const out: ({ kind: 's'; subject: EvaluatedSubject } | { kind: 'g'; goalie: GoalieEntry })[] = [];
    for (let i = 0, j = 0; i < sortedSkaters.length || j < sortedGoalies.length; ) {
      if (j >= sortedGoalies.length || (i < sortedSkaters.length && before(skaterValue(sortedSkaters[i]!), goalieValue(sortedGoalies[j]!)))) out.push({ kind: 's', subject: sortedSkaters[i++]! });
      else out.push({ kind: 'g', goalie: sortedGoalies[j++]! });
    }
    return out;
  };
  const rows = arrange(merged, []).flatMap((i) => (i.kind === 's' ? [i.subject] : []));
  const items = arrange(merged, rosterGoalies);
  // Pinned rows keep their pin order until a column is sorted, then sort among themselves by that column and direction (above every unpinned row, never mixed with them).
  const pinnedShown = sort
    ? arrange(pinnedItems.flatMap((i) => (i.kind === 's' ? [i.subject] : [])), pinnedItems.flatMap((i) => (i.kind === 'g' ? [i.goalie] : [])))
    : pinnedItems;

  const goalieCells = (g: GoalieEntry | undefined) =>
    goalieCols.map((c, i) => (
      <td key={c.key} className={`n${i === 0 ? ' grp-start' : ''}`}>
        {g ? fmtGoalie(c.key, g) : '—'}
      </td>
    ));
  const goalieRow = (g: GoalieEntry) => (
    <tr key={`goalie-${g.nhlId}`} className={props.rosterGoalieIds.has(g.nhlId) ? undefined : 'cmp-row'}>
      <th scope="row" className="sticky">
        <span className="ev-name">
          <PlayerName nhlId={g.nhlId} name={g.name} />
        </span>
        <PlayerInfo team={g.team} positions="G" nhlId={g.nhlId} />
        <PinButton name={g.name} pinned={pinnedSet.has(g.nhlId)} onToggle={() => props.onTogglePin(g.nhlId)} />
      </th>
      {g.noGames ? (
        <td colSpan={cols - 1} className="ev-reason">
          {props.noGames || REASON['no-games']}
        </td>
      ) : (
        <>
          <td className="n">{g.gp}</td>
          {stats.map((k) => (
            <td key={k} className="n">
              —
            </td>
          ))}
          {goalieCells(g)}
          {research && <ResearchCells rater={props.rater!} nhlId={g.nhlId} totals={props.totals} divider={stats.length > 0 || goalieCols.length > 0} display={props.statDisplay} positions={['G']} rankPos={rankPositionOf(position)} />}
        </>
      )}
    </tr>
  );
  const renderItem = (i: (typeof items)[number]) => (i.kind === 's' ? row(i.subject) : goalieRow(i.goalie));

  const row = (s: EvaluatedSubject) => {
    const kind = s.source;
    return (
      <tr key={`${kind}-${s.playerId ?? s.nhlId}`} className={kind === 'roster' ? undefined : 'cmp-row'}>
        <th scope="row" className="sticky">
          <span className="ev-name">
            <PlayerName nhlId={s.nhlId} name={s.name} />
          </span>
          <PlayerInfo team={props.teamOf(s.nhlId, s.stats)} positions={s.stats ? props.positionsOf(s.nhlId, s.stats.position).join(', ') : ''} nhlId={s.nhlId} />
          {s.nhlId !== undefined && <PinButton name={s.name} pinned={isPinned(s)} onToggle={() => props.onTogglePin(s.nhlId!)} />}
        </th>
        {s.status === 'ok' && s.stats ? (
          <>
            <td className="n">{s.stats.gamesPlayed}</td>
            {stats.map((k) => (
              <StatCell key={k} subject={s} stat={k} decimals={decimals} totals={props.totals} raw={props.raw} display={props.statDisplay} per60={props.benchmark.available && props.benchmark.basis === 'per-60'} />
            ))}
            {goalieCells(undefined)}
            {research && <ResearchCells rater={props.rater!} nhlId={s.nhlId} totals={props.totals} divider={stats.length > 0 || goalieCols.length > 0} display={props.statDisplay} rankPos={rankPositionOf(position)} positions={props.positionsOf(s.nhlId, s.stats.position)} />}
          </>
        ) : (
          <td colSpan={cols - 1} className="ev-reason">
            {s.status === 'no-games' && s.nhlId !== undefined && props.unloadedIds?.has(s.nhlId)
              ? 'No complete game log for this player, so no stats for this window'
              : (s.status === 'no-games' && props.noGames) || REASON[s.status] || 'No stats'}
          </td>
        )}
      </tr>
    );
  };

  return (
    <div className="panel">
      {(position !== 'G' || hasGoalies) && (
        <div className="panel-head no-rule">
          {position !== 'G' && !props.totals && <EvalMenus statDisplay={props.statDisplay} onStatDisplay={props.onStatDisplay} sortBasis={props.sortBasis} onSortBasis={props.onSortBasis} />}
          <StatGroupToggle group={group} onChange={setGroup} groups={groups} />
        </div>
      )}
      {props.compare}
      {props.emptyRoster ? (
        <div className="empty">
          <strong>No roster yet</strong>
          Add your players in{' '}
          <button className="link-btn" onClick={props.onGoRoster}>
            My Team
          </button>{' '}
          and they’ll appear here automatically.
        </div>
      ) : null}
      {position === 'G' && hasGoalies ? (
        <GoalieRankings group={group} rater={props.rater} goalieRows={props.goalieRows} info={props.goalieInfo} filter={props.filter} rosterNhlIds={NO_IDS} onlyIds={props.rosterGoalieIds} yoursIds={props.rosterGoalieIds} noGamesText={props.noGames || REASON['no-games']} pinned={props.pinned} onTogglePin={props.onTogglePin} />
      ) : showTable && (
        <StickyHeadTable
          tableClass="eval-table"
          scrollClass="table-wrap"
          head={
            <tr>
              <th className="sticky">Player</th>
              <GamesPlayedHeader sort={sort} onSort={onSort} />
              <StatHeaders stats={stats} sort={sort} onSort={onSort} />
              {goalieCols.map((c, i) => (
                <th key={c.key} className={`n sortable${sort?.key === c.key ? ' active' : ''}${i === 0 ? ' grp-start' : ''}`} title={`${c.title} (goalies). Click to sort.`} aria-sort={sort?.key === c.key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined} onClick={() => onSort(c.key)} {...sortHeadKeys}>
                  {c.short}
                </th>
              ))}
              {research && <ResearchHeaders historical={props.rater?.historical} sort={sort} onSort={onSort} divider={stats.length > 0 || goalieCols.length > 0} />}
            </tr>
          }
          pinned={pinnedShown.map(renderItem)}
        >
          <tbody>{items.map(renderItem)}</tbody>
        </StickyHeadTable>
      )}
      {position !== 'G' && showTable && items.length === 0 && pinnedItems.length === 0 && <div className="empty">No players match these filters.</div>}
      {/* No key to the bold (normalized) / smaller (actual) figures: removed 2026-11-26, owner decision. */}
      {research && raterNotes(props.rater?.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater?.ratings).join(' ')}</p>}
      {position !== 'G' && (!props.rater || props.rater.ready) && <MissingNote keys={unavailableStats(stats, rows.flatMap((r) => (r.stats ? [r.stats] : [])))} seasonText={props.seasonText} />}
      {position !== 'G' && showTable && props.totals && (
        <div className="eval-foot">
          <p className="small muted ev-legend">Actual {props.seasonText} regular-season totals</p>
        </div>
      )}
    </div>
  );
}

/** A selected category whose number the season's data doesn't have (completed seasons' files lack PPG, GWG, FOL ...): said once, not silently dashed. */
function MissingNote({ keys, seasonText }: { keys: StatKey[]; seasonText: string }) {
  if (keys.length === 0) return null;
  const names = keys.map((k) => STAT_SHORT[k]).join(', ');
  return (
    <p className="small muted rater-foot">
      {names} {keys.length > 1 ? 'aren’t' : 'isn’t'} available for {seasonText} (the NHL’s data for that season {keys.length > 1 ? 'doesn’t include them' : 'doesn’t include it'}).
    </p>
  );
}

export function StatCell({ subject, stat, decimals, totals, raw, display = 'both', per60 }: { subject: EvaluatedSubject; stat: StatKey; decimals: number; totals: boolean; raw?: boolean; display?: StatDisplay; per60?: boolean }) {
  const s = subject.stats!;
  // None benchmark: the reported value as one bold black number, with no actual total beneath.
  if (raw) return <td className="n ev-raw"><b>{formatStat(stat, s[stat])}</b></td>;
  // Full season: the reported total only (it would be the same number twice).
  if (!isScaledStat(stat) || totals) return <td className="n">{formatStat(stat, s[stat])}</td>;
  const adj = subject.adjusted?.[stat];
  // Regular Only (2026-11-30): the actual total as one bold number, like the None benchmark. Display only: sorting is unchanged.
  if (display === 'actual') return <td className="n ev-raw"><b>{formatStat(stat, s[stat])}</b></td>;
  return (
    <td className="n ev-cell" title={adj !== undefined ? `${LABEL.get(stat)}: ${s[stat]} in ${s.gamesPlayed} GP → ${adj.toFixed(3)}${per60 ? ' per 60 min' : ''}` : per60 ? 'No ice time recorded' : undefined}>
      <b>{adj !== undefined ? formatAdjusted(adj, decimals) : '—'}</b>
      {display === 'both' && <span className="ev-actual">{s[stat]}</span>}
    </td>
  );
}

/** A goalie in the compare search (Player Rankings only): found by name, pinned like anyone else. Goalies have no skater stat line, so no normalized stats are involved. */
export interface GoalieHit {
  nhlId: number;
  name: string;
  gamesPlayed: number;
  team: string;
}
type SearchHit = SkaterStatLine | (GoalieHit & { position?: undefined });

function ComparisonSearch(props: { skaters: readonly SkaterStatLine[]; goalies?: readonly GoalieHit[]; exclude: ReadonlySet<number>; teamOf: (id: number, line?: SkaterStatLine) => string; /** The same positions as the tables list next to the name (2026-12-02: the suggestion used to show the NHL position code). */ positionsOf: (nhlId: number | undefined, nhlPos?: SkaterPositionCode) => Position[]; onAdd: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // The list closes 150 ms after a blur (so a click on a suggestion lands first); focusing or typing again inside that time cancels the pending close (2026-12-19).
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepOpen = () => {
    clearTimeout(closeTimer.current);
    setOpen(true);
  };
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const pool = useMemo<SearchHit[]>(() => [...props.skaters, ...(props.goalies ?? [])], [props.skaters, props.goalies]);
  const results = useMemo(() => searchPlayers(q, pool, props.exclude), [q, pool, props.exclude]);
  const pick = (s: SearchHit | undefined) => {
    if (!s) return;
    props.onAdd(s.nhlId);
    setQ('');
    setActive(0);
  };
  return (
    <div className="search ev-search">
      <input
        value={q}
        placeholder="Compare a player…"
        aria-label="Add a comparison player"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          keepOpen();
        }}
        onFocus={keepOpen}
        onBlur={() => {
          clearTimeout(closeTimer.current);
          closeTimer.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          else if (e.key === 'Enter') pick(results[active]);
          else if (e.key === 'Escape') setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {open && q.trim().length >= 2 && (
        <ul className="suggest" role="listbox">
          {results.length === 0 && <li className="muted">No {props.goalies?.length ? 'players' : 'skaters with stats'} match “{q}”</li>}
          {results.map((s, i) => (
            <li key={s.nhlId} role="option" aria-selected={i === active} onMouseDown={(e) => (e.preventDefault(), pick(s))} onMouseEnter={() => setActive(i)}>
              <span>{s.name}</span>
              <span className="pos">{s.position ? props.positionsOf(s.nhlId, s.position).join(', ') : 'G'}</span>
              <span className="meta">
                {s.position ? props.teamOf(s.nhlId, s) : s.team} · {s.gamesPlayed} GP
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Player Rankings: every NHL skater, in the same table format as Roster Evaluation

const PAGE = 50;
const NO_IDS: ReadonlySet<number> = new Set();
type PositionFilter = 'all' | SkaterPositionCode | 'G';
const POSITION_FILTERS: { id: 'all' | PositionCode; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'C', label: 'C' },
  { id: 'L', label: 'LW' },
  { id: 'R', label: 'RW' },
  { id: 'D', label: 'D' },
  { id: 'G', label: 'G' },
];

/**
 * Position (the player's fantasy positions, 2026-12-02; G needs goalie rows: the season Player Rater or a window's own games), in the Filters panel (2026-12-17).
 * A multi-select since 2026-12-22: each button toggles its position (pressed = selected), any combination is allowed, and All clears the selection (All is pressed when none is).
 */
function PositionField(props: { positions: readonly PositionCode[]; onPositions: (p: PositionCode[]) => void; showGoalies: boolean }) {
  const toggle = (id: PositionCode) => props.onPositions(POSITION_CODES.filter((c) => (c === id ? !props.positions.includes(c) : props.positions.includes(c))));
  return (
    <div className="field filters-field">
      <span className="small muted">Position</span>
      <div className="segmented pos-seg" role="group" aria-label="Position">
        {POSITION_FILTERS.filter((p) => p.id !== 'G' || props.showGoalies).map((p) => {
          const pressed = p.id === 'all' ? props.positions.length === 0 : props.positions.includes(p.id);
          return (
            <button key={p.id} type="button" aria-pressed={pressed} onClick={() => (p.id === 'all' ? props.onPositions([]) : toggle(p.id))}>
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Filters applied to table rows (NHL team and statistical conditions, 2026-12-17); pinned rows ignore them. `key` changes whenever the outcome could. */
export interface RowFilter {
  key: string;
  skater: (nhlId: number | undefined, line?: SkaterStatLine) => boolean;
  goalie: (g: GoalieEntry) => boolean;
}

type GoalieStatKey = Exclude<GoalieCol, 'gp'>;
/** The window's default goalie order (2026-12-10; a window has no Player Rater): the first goalie category selected in League Settings, in the goalie columns' order; W when none is. */
export const windowGoalieSortKey = (selected: readonly string[]): GoalieStatKey => (GOALIE_COLS.find((c) => c.cat && selected.includes(c.cat) && c.key !== 'gp')?.key ?? 'w') as GoalieStatKey;
const isGoalieStat = (k: string): k is GoalieStatKey => GOALIE_COLS.some((c) => c.key === k && c.key !== 'gp');

interface GoalieEntry {
  nhlId: number;
  name: string;
  team: string;
  gp: number;
  gs: number | null;
  w: number | null;
  l: number | null;
  otl: number | null;
  so: number | null;
  sv: number | null;
  ga: number | null;
  gaa: number | null;
  svpct: number | null;
  /** A rostered goalie with no season row (no NHL games that season): shown with the season's no-games warning, never with invented zero statistics. */
  noGames?: boolean;
}

/**
 * Rostered goalies the Player Rater has no season row for (no games in the season), as placeholder rows, kept only when they pass the filters (`keep`): they count as 0 GP with no
 * statistics, so any condition other than a GP one that 0 meets leaves them out, as it does for skaters without games.
 */
export function noGameGoalies(have: readonly GoalieEntry[], ids: ReadonlySet<number>, info: (nhlId: number) => { name: string; team: string } | undefined, keep: (g: GoalieEntry) => boolean = () => true): GoalieEntry[] {
  return [...ids]
    .filter((id) => !have.some((g) => g.nhlId === id))
    .map((nhlId): GoalieEntry => {
      const i = info(nhlId);
      return { nhlId, name: i?.name ?? 'Goalie not in player data', team: i?.team ?? '—', gp: 0, gs: null, w: null, l: null, otl: null, so: null, sv: null, ga: null, gaa: null, svpct: null, noGames: true };
    })
    .filter(keep);
}

/** Every goalie with season Player Rater totals and at least the Min GP, with their season stats. */
function goalieEntries(rater: RaterView, info: (nhlId: number) => { name: string; team: string } | undefined, minGamesPlayed: number): GoalieEntry[] {
  return Object.entries(rater.file?.goalies ?? {})
    .filter(([, g]) => g.s && g.s[0] >= minGamesPlayed)
    .map(([key, g]) => {
      const row = g.s!;
      // Season row: GP, GS, W, SV, SA, GA, TOI seconds, SO, L, OTL (null: not available).
      const [gs, w, sv, sa, ga, toi, so, l, otl] = [row[1] ?? null, row[2] ?? null, row[3] ?? null, row[4] ?? null, row[5] ?? null, row[6] ?? null, row[7] ?? null, row[8] ?? null, row[9] ?? null];
      const nhlId = Number(key.slice(4));
      const i = info(nhlId);
      return { nhlId, name: i?.name ?? 'Goalie not in player data', team: i?.team ?? '—', gp: row[0], gs, w, l, otl, so, sv, ga, ...goalieRates(ga, sv, sa, toi) };
    });
}

const fmtGaa = (v: number | null) => (v === null ? '—' : v.toFixed(2));
const fmtSvPct = (v: number | null) => (v === null ? '—' : v.toFixed(3).replace(/^0/, ''));
const fmtGoalie = (k: GoalieStatKey, g: GoalieEntry) => (k === 'gaa' ? fmtGaa(g.gaa) : k === 'svpct' ? fmtSvPct(g.svpct) : (g[k] ?? '—'));

/**
 * Player Rankings, G (2026-11-29): every goalie with season Player Rater totals and at least the Min GP,
 * with the goalie categories selected in League Settings and the Player Rater columns (sorted by PR by default).
 */
function GoalieRankings(props: { /** Stats group: GP always, goalie statistics under All only, then Research under Research/All (2026-12-06). */ group: StatGroupId; /** The season Player Rater (season views). Without it (Last X days / Custom range) the rows come from `goalieRows` and there are no Research columns. */ rater?: RaterView; goalieRows?: readonly GoalieEntry[]; info: (nhlId: number) => { name: string; team: string } | undefined; /** Team and statistical conditions (2026-12-17). */ filter: RowFilter; rosterNhlIds: ReadonlySet<number>; /** My Players, G: only these goalies (yours). */ onlyIds?: ReadonlySet<number>; /** My Players, G: the warning for a rostered goalie without games in the season. */ noGamesText?: string; /** My Players, G: your goalies; a goalie not in this set (pinned, not rostered) gets the comparison shading, as on My Players' All table. */ yoursIds?: ReadonlySet<number>; /** Player Rankings (2026-12-01): pinned NHL ids and the shared pin toggle; goalies pinned here stay on top. Not given on My Players (skater-only). */ pinned?: readonly number[]; onTogglePin?: (id: number) => void }) {
  const { state } = useApp();
  const research = !!props.rater && showsResearch(props.group);
  const statCols = goalieStatCols('G', props.group, state.scoring.goalie);
  // The default order: the season Player Rater. A window has no rating, so it starts on the first goalie category selected in League Settings (W when none is).
  const entriesOf = (): GoalieEntry[] => (props.rater ? goalieEntries(props.rater, props.info, 0) : [...(props.goalieRows ?? [])]);
  const defaultSort = useMemo<{ key: GoalieCol | ResearchKey; dir: 'desc' | 'asc' }>(() => {
    if (props.rater) return { key: 'pr', dir: 'desc' };
    const key = windowGoalieSortKey(state.scoring.goalie);
    return { key, dir: firstDir(key) };
  }, [!!props.rater, state.scoring.goalie]); // eslint-disable-line react-hooks/exhaustive-deps
  const cols = [GOALIE_COLS[0], ...statCols];
  const [sort, setSort] = useState<{ key: GoalieCol | ResearchKey; dir: 'desc' | 'asc' }>(defaultSort);
  // A goalie-statistic sort ends when its column goes away (another stat group): back to the default order, the Player Rater.
  useEffect(() => {
    if (isGoalieStat(sort.key) && !statCols.some((c) => c.key === sort.key)) setSort(defaultSort);
  }, [sort.key, statCols.map((c) => c.key).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  // GAA: lower is better, so its first click shows the best (lowest) first.
  // Until a header is clicked the pinned goalies keep their pin order; after that they sort among themselves by the same column and direction as the rows below.
  const [clicked, setClicked] = useState(false);
  const onSort = (key: GoalieCol | ResearchKey) => {
    setClicked(true);
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: firstDir(key) }));
  };
  const goalieValue = (r: GoalieEntry): number | null => (isResearchKey(sort.key) ? (props.rater ? researchValue(props.rater, r.nhlId, sort.key, false, ['G'], 'G') : null) : (r[sort.key] ?? null));
  const goalieOrder = (a: GoalieEntry, b: GoalieEntry): number => {
    const sign = sort.dir === 'desc' ? -1 : 1;
    const x = goalieValue(a);
    const y = goalieValue(b);
    if (x === null || y === null) return x === y ? a.name.localeCompare(b.name) : x === null ? 1 : -1;
    return x !== y ? sign * (x - y) : b.gp - a.gp || a.name.localeCompare(b.name);
  };
  const rows = useMemo(() => {
    const all = entriesOf();
    const list = all.filter((g) => (!props.onlyIds || props.onlyIds.has(g.nhlId)) && props.filter.goalie(g));
    if (props.onlyIds && (props.rater ? props.rater.file : true)) list.push(...noGameGoalies(all, props.onlyIds, props.info, props.filter.goalie));
    const value = goalieValue;
    list.sort(goalieOrder);
    let prev: { v: number | null; rank: number } | null = null;
    return list.map((r, i) => {
      const v = value(r);
      const rank = v === null ? null : prev && prev.v === v ? prev.rank : i + 1;
      if (rank !== null) prev = { v, rank };
      return { ...r, rank };
    });
  }, [props.rater, props.goalieRows, props.info, props.filter.key, props.onlyIds, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pinned goalies sit above the ranked rows whatever the filters (kept in pin order), as pinned skaters do; a pinned goalie in the list keeps their rank.
  const pinnedSet = useMemo(() => new Set(props.pinned ?? []), [props.pinned]);
  const pinnedRows = useMemo(() => {
    if (!props.pinned?.length) return [];
    const all = entriesOf();
    const pinnedGoalies = props.pinned.flatMap((id) => all.filter((x) => x.nhlId === id));
    if (clicked) pinnedGoalies.sort(goalieOrder);
    return pinnedGoalies.map((g) => rows.find((r) => r.nhlId === g.nhlId) ?? { ...g, rank: null as number | null });
  }, [props.pinned, props.rater, props.goalieRows, props.info, rows, clicked, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const th = (c: (typeof GOALIE_COLS)[number], start: boolean) => (
    <th key={c.key} className={`n sortable${sort.key === c.key ? ' active' : ''}${start ? ' grp-start' : ''}`} title={`${c.title}. Click to sort.`} aria-sort={sort.key === c.key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined} onClick={() => onSort(c.key)} {...sortHeadKeys}>
      {c.short}
    </th>
  );
  if (props.rater && !props.rater.ready) return <div className="empty">Loading Player Rater…</div>;
  if (props.rater && !props.rater.file) return <div className="empty">Player Rater data isn’t available yet.</div>;
  const goalieRow = (r: (typeof rows)[number] | (GoalieEntry & { rank: number | null })) => (
    <tr key={r.nhlId} className={props.yoursIds ? (props.yoursIds.has(r.nhlId) ? undefined : 'cmp-row') : props.rosterNhlIds.has(r.nhlId) ? 'roster-row' : undefined}>
      <td className="n muted rk">{r.rank ?? '—'}</td>
      <th scope="row" className="sticky">
        <span className="ev-name">
          <PlayerName nhlId={r.nhlId} name={r.name} />
        </span>
        <PlayerInfo team={r.team} positions="G" nhlId={r.nhlId} />
        {props.onTogglePin && <PinButton name={r.name} pinned={pinnedSet.has(r.nhlId)} onToggle={() => props.onTogglePin!(r.nhlId)} />}
      </th>
      {'noGames' in r && r.noGames ? (
        <td colSpan={1 + statCols.length + (research ? researchColumnsFor(!!props.rater?.historical).length : 0)} className="ev-reason">
          {props.noGamesText}
        </td>
      ) : (
        <>
          <td className="n">{r.gp}</td>
          {statCols.map((c, i) => (
            <td key={c.key} className={`n${i === 0 ? ' grp-start' : ''}`}>
              {fmtGoalie(c.key, r)}
            </td>
          ))}
          {research && <ResearchCells rater={props.rater!} nhlId={r.nhlId} totals divider positions={['G']} />}
        </>
      )}
    </tr>
  );
  return (
    <>
      <StickyHeadTable
        tableClass="eval-table rank-table"
        scrollClass="table-wrap"
        pinned={pinnedRows.map(goalieRow)}
        head={
          <tr>
            <th className="n rk">#</th>
            <th className="sticky">Player</th>
            {th(cols[0]!, false)}
            {statCols.map((c, i) => th(c, i === 0))}
            {research && <ResearchHeaders historical={props.rater?.historical} sort={sort} onSort={onSort} divider />}
          </tr>
        }
      >
        <tbody>{rows.filter((r) => !pinnedSet.has(r.nhlId)).map(goalieRow)}</tbody>
      </StickyHeadTable>
      {rows.length === 0 && pinnedRows.length === 0 && <div className="empty">No goalies match these filters.</div>}
      {props.rater && raterNotes(props.rater.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater.ratings).join(' ')}</p>}
    </>
  );
}

/**
 * State that outlives its component (2026-12-06): Player Rankings is rebuilt when the season changes (the stats load in between), so its view settings live in a store
 * owned by the view (`EvaluatorView`: Player Rankings; `Evaluator`: My Players) and each `useKept` field starts from the store and writes every change back. Nothing is saved to disk.
 */
export function useKept<T>(store: Record<string, unknown>, name: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (name in store ? (store[name] as T) : initial));
  const set = (v: T | ((prev: T) => T)) =>
    setValue((prev) => {
      const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
      store[name] = next;
      return next;
    });
  return [value, set];
}

type RankSortKey = StatKey | ResearchKey | GoalieStatKey;
/** One Player Rankings row: a skater, or (position All, current season) a goalie. */
type RankedRow = { rank: number | null; nhlId: number; name: string; gamesPlayed: number; onRoster: boolean; line?: SkaterStatLine; goalie?: GoalieEntry };

function RankingsPanel(props: {
  /** Player Rankings' view settings, kept while the season changes and between visits to the page (see `useKept`). */
  kept: Record<string, unknown>;
  /** How many rows All Players and the filters list, owned by `Evaluator` (it starts over with the season). A team pool lists all its players. */
  shown: number;
  onShowMore: () => void;
  skaters: readonly SkaterStatLine[];
  benchmark: Benchmark;
  rosterNhlIds: ReadonlySet<number>;
  seasonText: string;
  /** Compare a player / Clear pinned players, shared with My Players (2026-12-01). */
  compare: React.ReactNode;
  /** Position selection (owned by the Evaluator and saved; empty = All; several allowed, 2026-12-22) and the team / statistical conditions of the Filters panel (2026-12-17; they replace Min GP). */
  positions: readonly PositionCode[];
  onPositions: (p: PositionCode[]) => void;
  filter: RowFilter;
  teamOf: (nhlId: number, line?: SkaterStatLine) => string;
  /** Pinned NHL ids in pin order: their rows sit above the ranked rows, whatever the filters. */
  pinned: number[];
  onTogglePin: (id: number) => void;
  sortBasis: SortBasis;
  onSortBasis: (v: SortBasis) => void;
  statDisplay: StatDisplay;
  onStatDisplay: (v: StatDisplay) => void;
  /** Full season: actual totals, so there is one value to sort by. */
  totals: boolean;
  /** None benchmark: raw totals, each as one bold number. */
  raw: boolean;
  /** Player Rater for the current season (undefined for past seasons: no Research columns or goalies). */
  rater?: RaterView;
  /** Every goalie's row (Min GP 0): the season Player Rater's, or a window's own games. Undefined: no goalies (a past season). */
  goalieRows?: readonly GoalieEntry[];
  goalieInfo: (nhlId: number) => { name: string; team: string } | undefined;
  /** The positions listed next to a player's name (My Roster's order), for POS RK. */
  positionsOf: (nhlId: number | undefined, nhlPos?: SkaterPositionCode) => Position[];
  /**
   * A team pool (Batch C: My Team or one Opponent Team). `rosterNhlIds` is then the team's players: only they are ranked, none is hidden by paging, and the shading is inverted (a pinned player who is NOT on the
   * team gets the comparison shading). Not given (All Players): the league-wide table with My Team's players shaded, as before.
   */
  teamPool?: boolean;
  /** A team pool: its goalies (they are ranked from the goalie rows, not the skater lines). */
  poolGoalieIds?: ReadonlySet<number>;
  /** A team pool: the team has no players at all. */
  poolEmpty?: boolean;
  /** A team pool: name and NHL team of a player the stats have no line for (a player without games this season still has a row). */
  ghostInfo?: (nhlId: number) => { name: string; team: string } | undefined;
}) {
  const { state } = useApp();
  const team = !!props.teamPool;
  const [groupPref, setGroup] = useKept<StatGroupId>(props.kept, 'group', 'all');
  const groups = availableGroups(state.scoring.skater, !!props.rater);
  const group = groups.some((g) => g.id === groupPref) ? groupPref : 'all';
  const decimals = adjustedDecimals(props.benchmark.available ? props.benchmark.basis : undefined);
  // null: the default order, Points for one position, the season Player Rater for All (skaters and goalies together).
  const [statPref, setStat] = useKept<RankSortKey | null>(props.kept, 'stat', null);
  // A completed season has fewer Player Rater columns (no PR7 / PR15 / PR30 / %ROST): a sort on one that isn't there uses the default order for that season, and the choice is kept for the seasons that have it.
  // The same for a statistic no longer selected in League Settings, now that the sort outlives a visit to that page (2026-12-27).
  const inSeason = sortKeyForSeason(statPref, !!props.rater?.historical);
  const deselected = inSeason !== null && inSeason !== 'gamesPlayed' && !isResearchKey(inSeason) && !isGoalieStat(inSeason) && !visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, state.scoring.skater).includes(inSeason);
  const stat = deselected ? null : inSeason;
  // True once a column header was clicked (the default order is also a column, PR, so `stat` alone cannot tell): pinned rows keep their pin order until then.
  const [userSorted, setUserSorted] = useKept(props.kept, 'userSorted', false);
  const { positions: selected, onPositions } = props;
  // The selection as the table logic reads it: the skater positions chosen, whether G is chosen, and the one-value `position` for the single-position behaviours (the rank shown in POS RK,
  // the G-only goalie table, the mixed All table). Skaters plus G show two tables, the skater table and the goalie table; G alone only the goalie table.
  const skaterSel = selected.filter((p): p is SkaterPositionCode => p !== 'G');
  const wantG = selected.includes('G');
  const position: PositionFilter | 'multi' = selected.length === 0 ? 'all' : skaterSel.length === 0 ? 'G' : skaterSel.length === 1 && !wantG ? skaterSel[0]! : 'multi';
  const rankedAt: PositionFilter = position === 'multi' ? 'all' : position;
  const inSelection = (positionsOfPlayer: readonly Position[]) => skaterSel.length === 0 || skaterSel.some((p) => eligibleAt(positionsOfPlayer, p));
  const research = !!props.rater && showsResearch(group);
  const hasGoalies = !!props.rater || !!props.goalieRows;
  const mixed = position === 'all' && hasGoalies;
  // Nothing clicked: the normalized Player Rater (the regular one under Regular Stats) for All and every position; only without a Player Rater (past seasons) a selected category's stat.
  const key: RankSortKey = stat ?? defaultRankKey(!!props.rater, state.scoring.skater);
  const [directionPref, setDirection] = useKept<'desc' | 'asc'>(props.kept, 'direction', 'desc');
  const direction = stat !== statPref ? 'desc' : directionPref;
  const stats = visibleStats(STAT_GROUPS.find((g) => g.id === group)!.stats, state.scoring.skater);
  // Goalie columns of the mixed table: the selected goalie categories, only under Stats = All, after the skater statistics and before Research (owner decisions 2026-12-06).
  const goalieCols = mixed ? goalieStatCols(position, group, state.scoring.goalie) : [];
  const researchSort = isResearchKey(key);
  const goalieSort = isGoalieStat(key);
  const scaled = !researchSort && !goalieSort && isScaledStat(key as StatKey);
  // A Player Rater sort ends when its columns are hidden (the order falls back to the default); goalie columns only exist in the mixed table under Stats = All; G needs the Player Rater.
  useEffect(() => {
    if (stat !== null && ((isResearchKey(stat) && !research) || (isGoalieStat(stat) && !goalieCols.some((c) => c.key === stat)))) {
      setStat(null);
      setUserSorted(false);
      setDirection('desc');
    }
    if (!hasGoalies && wantG) onPositions(selected.filter((p) => p !== 'G'));
  }, [research, stat, mixed, hasGoalies, selected.join(), goalieCols.map((c) => c.key).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const bm = props.benchmark;
  const canRank = !scaled || bm.available;
  const byId = useMemo(() => new Map(props.skaters.map((s) => [s.nhlId, s])), [props.skaters]);
  // The stat headers are the only sort control: a new column ranks highest first (GAA lowest first); the same column again flips the order.
  const onSort = (k: RankSortKey) => {
    setUserSorted(true);
    if (k === key) setDirection((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setStat(k);
      setDirection(firstDir(k));
    }
  };
  // Choosing All (in the Filters panel) goes back to the default order, as it always has.
  const selectionKey = selected.join();
  const lastPosition = useRef(selectionKey);
  useEffect(() => {
    if (lastPosition.current === selectionKey) return;
    lastPosition.current = selectionKey;
    if (selected.length === 0) {
      setStat(null);
      setUserSorted(false);
      setDirection('desc');
    }
  }, [selectionKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const goalies = useMemo(() => {
    if (!mixed) return [];
    const all = props.goalieRows ?? [];
    if (!team) return all.filter(props.filter.goalie);
    // A team pool: the team's goalies, those with no season row (no NHL games) as placeholder rows, as My Players lists them.
    const ids = props.poolGoalieIds ?? NO_IDS;
    return [...all.filter((g) => ids.has(g.nhlId) && props.filter.goalie(g)), ...noGameGoalies(all, ids, props.goalieInfo, props.filter.goalie)];
  }, [mixed, team, props.goalieRows, props.filter.key, props.poolGoalieIds, props.goalieInfo]); // eslint-disable-line react-hooks/exhaustive-deps
  // A team pool ranks only the team's skaters; the players the stats have no line for are listed after them (Min GP 0 only: they have no games).
  // The Filters panel's team and statistical conditions decide who is ranked (as Min GP did): ranks are among the players that pass them.
  const poolSkaters = useMemo(
    () => props.skaters.filter((s) => (!team || props.rosterNhlIds.has(s.nhlId)) && props.filter.skater(s.nhlId, s)),
    [team, props.skaters, props.rosterNhlIds, props.filter.key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Order and ranks: one skater position from rankPlayers; All mixes skaters and goalies (season Player Rater by default).
  // One ranking of the given skaters (and, in All, goalies) by the selected column; the table body and the pinned rows (pinned players only, no filters) both use it.
  const rankBasis = posRankBasis(!!props.totals, props.sortBasis);
  const rankPool = (skaterPool: readonly SkaterStatLine[], goaliePool: readonly GoalieEntry[], positions: readonly SkaterPositionCode[] | undefined, by?: { key: RankSortKey; direction: 'desc' | 'asc'; basis: SortBasis }): RankedRow[] => {
    // `by` ranks on another column and basis (the width probe for phones, below); the table itself ranks on the selected column.
    const k = by?.key ?? key;
    const dir = by?.direction ?? direction;
    const basis = by?.basis ?? props.sortBasis;
    const rs = by ? isResearchKey(k) : researchSort;
    const gs = by ? isGoalieStat(k) : goalieSort;
    const sc = by ? !rs && !gs && isScaledStat(k as StatKey) : scaled;
    if (sc && !bm.available) return [];
    if (mixed) {
      const normalized = !props.totals && basis === 'normalized';
      const items: Omit<RankedRow, 'rank'>[] = [
        ...skaterPool.map((s) => ({ nhlId: s.nhlId, name: s.name, gamesPlayed: s.gamesPlayed, onRoster: props.rosterNhlIds.has(s.nhlId), line: s })),
        ...goaliePool.map((g) => ({ nhlId: g.nhlId, name: g.name, gamesPlayed: g.gp, onRoster: props.rosterNhlIds.has(g.nhlId), goalie: g })),
      ];
      const value = (r: Omit<RankedRow, 'rank'>): number | null => {
        // Under Normalized Stats the skater's normalized rating; goalies have none, so researchValue falls back to their regular rating.
        if (isResearchKey(k)) return researchValue(props.rater!, r.nhlId, k, normalized, r.line ? props.positionsOf(r.nhlId, r.line.position) : ['G'], rankPositionOf(rankedAt), rankBasis);
        if (k === 'gamesPlayed') return r.gamesPlayed; // the displayed GP, skaters and goalies alike
        if (r.goalie) return gs ? r.goalie[k as GoalieStatKey] : null;
        if (gs) return null;
        const actual = statValue(r.line!, k as StatKey);
        return actual !== null && sc && normalized ? benchmarkValue(actual, r.line!, bm) : actual;
      };
      return rankMixed(items, value, dir);
    }
    return rankPlayers(skaterPool, {
      stat: rs ? 'points' : (k as StatKey),
      custom:
        rs && props.rater
          ? (s) => ({ actual: researchValue(props.rater!, s.nhlId, k as ResearchKey, false, props.positionsOf(s.nhlId, s.position), rankPositionOf(rankedAt), rankBasis), value: researchValue(props.rater!, s.nhlId, k as ResearchKey, true, props.positionsOf(s.nhlId, s.position), rankPositionOf(rankedAt), rankBasis) })
          : undefined,
      benchmarkGp: props.totals ? 'own' : bm.available ? bm.gamesPlayed : undefined,
      per60: !props.totals && bm.available && bm.basis === 'per-60',
      rosterNhlIds: props.rosterNhlIds,
      minGamesPlayed: 0,
      positions,
      direction: dir,
      sortBy: props.totals ? 'actual' : basis,
    }).map((r) => ({ rank: r.rank, nhlId: r.nhlId, name: r.name, gamesPlayed: r.gamesPlayed, onRoster: r.onRoster, line: byId.get(r.nhlId) }));
  };
  const ghosts = useMemo<RankedRow[]>(() => {
    if (!team || position === 'G') return [];
    const goalieIds = props.poolGoalieIds ?? NO_IDS;
    return [...props.rosterNhlIds]
      // A team's player the stats have no line for (no games) counts as 0 GP with no statistics for the filters, and has the directory team.
      .filter((id) => !byId.has(id) && !goalieIds.has(id) && props.filter.skater(id) && inSelection(props.positionsOf(id)))
      .flatMap((id): RankedRow[] => {
        const i = props.ghostInfo?.(id);
        return i ? [{ rank: null, nhlId: id, name: i.name, gamesPlayed: 0, onRoster: true }] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [team, props.filter.key, selectionKey, props.poolGoalieIds, props.rosterNhlIds, byId, props.positionsOf, props.ghostInfo]);
  const ranked = useMemo<RankedRow[]>(
    () => rankPool(poolSkaters.filter((s) => inSelection(props.positionsOf(s.nhlId, s.position))), goalies, undefined),
    [canRank, mixed, goalies, poolSkaters, key, bm, props.rosterNhlIds, selectionKey, direction, props.sortBasis, props.totals, props.statDisplay, props.positionsOf, researchSort, goalieSort, scaled, props.rater, byId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const rows = useMemo<RankedRow[]>(() => (ghosts.length ? [...ranked, ...ghosts] : ranked), [ranked, ghosts]);
  // (2026-12-04) The rows holding each column's widest values, for the sort-stable column widths (StickyHeadTable `capacity`): the top and bottom two players of every sortable column
  // on both bases (Regular and Normalized). Worked out once the table has shown, so the first paint is not delayed.
  const [probe, setProbe] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setProbe(true), 300);
    return () => window.clearTimeout(t);
  }, []);
  const capacityRows = useMemo<RankedRow[]>(() => {
    if (!probe || !canRank) return [];
    const pool = poolSkaters.filter((s) => inSelection(props.positionsOf(s.nhlId, s.position)));
    const keys: RankSortKey[] = ['gamesPlayed', ...stats, ...goalieCols.map((c) => c.key), ...(research ? researchColumnsFor(!!props.rater?.historical).map((c) => c.key) : [])];
    const picked = new Map<number, RankedRow>();
    for (const k of keys)
      for (const basis of props.totals ? (['actual'] as const) : (['actual', 'normalized'] as const))
        for (const dir of ['desc', 'asc'] as const) for (const r of rankPool(pool, goalies, undefined, { key: k, direction: dir, basis }).slice(0, 2)) picked.set(r.nhlId, r);
    // POS RK is the one column whose widest cell is not at either end of a sort: a player with two or three positions and long ranks (51 / 41, 134, 14594, 101). Add the widest few.
    if (research && props.rater) {
      const rater = props.rater;
      const rankPos = rankPositionOf(rankedAt);
      const widest = (r: RankedRow) => {
        const positions = r.line ? props.positionsOf(r.nhlId, r.line.position) : (['G'] as Position[]);
        const shown = rankPos && positions.includes(rankPos) ? [rankPos] : positions;
        return Math.max(0, ...[rater.posRank(r.nhlId), props.totals ? undefined : rater.posRank(r.nhlId, 'norm')].flatMap((x) => (x ? posRankLines(x, shown) : [])).map((t) => t.length));
      };
      rankPool(pool, goalies, undefined).map((r) => [r, widest(r)] as const).sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([r]) => picked.set(r.nhlId, r));
    }
    return [...picked.values()];
  }, [probe, canRank, mixed, goalies, poolSkaters, selectionKey, props.totals, props.statDisplay, props.rater, bm, group, research, props.rosterNhlIds, props.positionsOf]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pinned rows: the ranked row (rank kept) when it is in the current list, else an unranked row ("—") for a player the filters leave out.
  const pinnedSet = useMemo(() => new Set(props.pinned), [props.pinned]);
  // The rows under the pinned ones: "Show 50 More" counts these, so its last click never adds nothing (a pinned player is only listed at the top).
  const listed = rows.filter((r) => !pinnedSet.has(r.nhlId));
  const pinnedRows = useMemo<RankedRow[]>(() => {
    // A pinned goalie shows in every position view (C, LW, RW, D too), as a pinned skater does; only the G view lists goalies on its own.
    const extraGoalies = hasGoalies && props.pinned.length ? (props.goalieRows ?? []) : [];
    // Pin order until a column is clicked; after that the pinned players sort among themselves by that column and direction (the same ranking as the rows below, over the
    // pinned players only), pinned goalies in a position view (which ranks no goalies) after them, and never mixed with the unpinned rows.
    let order: readonly number[] = props.pinned;
    if (userSorted && canRank && props.pinned.length > 1) {
      const ranked = rankPool(props.skaters.filter((x) => props.pinned.includes(x.nhlId)), mixed ? extraGoalies.filter((g) => props.pinned.includes(g.nhlId)) : [], undefined).map((r) => r.nhlId);
      order = [...ranked, ...props.pinned.filter((id) => !ranked.includes(id))];
    }
    return order.flatMap((id): RankedRow[] => {
      const ranked = rows.find((r) => r.nhlId === id);
      if (ranked) return [ranked];
      const line = byId.get(id);
      if (line) return [{ rank: null, nhlId: id, name: line.name, gamesPlayed: line.gamesPlayed, onRoster: props.rosterNhlIds.has(id), line }];
      const g = extraGoalies.find((x) => x.nhlId === id);
      return g ? [{ rank: null, nhlId: id, name: g.name, gamesPlayed: g.gp, onRoster: props.rosterNhlIds.has(id), goalie: g }] : [];
    });
  }, [props.pinned, rows, byId, props.rater, props.goalieRows, props.rosterNhlIds, userSorted, direction, key, canRank, mixed, props.skaters, props.totals, props.sortBasis, bm]); // eslint-disable-line react-hooks/exhaustive-deps
  const sortOf = { key, dir: direction };
  const rankRow = (r: RankedRow) => {
                  const line = r.line;
                  const subject = line ? evaluateSubject({ source: 'comparison', nhlId: r.nhlId, name: r.name, status: 'ok', stats: line }, bm) : undefined;
                  return (
                    <tr key={r.nhlId} className={team ? (props.rosterNhlIds.has(r.nhlId) ? undefined : 'cmp-row') : r.onRoster ? 'roster-row' : undefined}>
                      <td className="n muted rk">{r.rank ?? '—'}</td>
                      <th scope="row" className="sticky">
                        <span className="ev-name">
                          <PlayerName nhlId={r.nhlId} name={r.name} />
                        </span>
                        <PlayerInfo
                          team={line ? props.teamOf(r.nhlId, line) : r.goalie ? r.goalie.team : props.teamOf(r.nhlId)}
                          positions={line ? props.positionsOf(r.nhlId, line.position).join(', ') : r.goalie ? 'G' : props.positionsOf(r.nhlId).join(', ')}
                          nhlId={r.nhlId}
                        />
                        <PinButton name={r.name} pinned={pinnedSet.has(r.nhlId)} onToggle={() => props.onTogglePin(r.nhlId)} />
                      </th>
                      <td className="n">{r.gamesPlayed}</td>
                      {stats.map((k) => (subject ? <StatCell key={k} subject={subject} stat={k} decimals={decimals} totals={props.totals} raw={props.raw} display={props.statDisplay} per60={props.benchmark.available && props.benchmark.basis === 'per-60'} /> : <td key={k} className="n">—</td>))}
                      {goalieCols.map((c, i) => (
                        <td key={c.key} className={`n${i === 0 ? ' grp-start' : ''}`}>
                          {r.goalie ? fmtGoalie(c.key, r.goalie) : '—'}
                        </td>
                      ))}
                      {research && <ResearchCells rater={props.rater!} nhlId={r.nhlId} totals={props.totals} divider={stats.length > 0 || goalieCols.length > 0} display={props.statDisplay} positions={r.goalie ? ['G'] : props.positionsOf(r.nhlId, line?.position)} rankPos={rankPositionOf(rankedAt)} />}
                    </tr>
                  );
  };

  return (
    <div className="panel">
      {/* The "All NHL skaters / goalies" heading was removed (2026-11-29), so Sort by sits first, as in My Players. */}
      {(position !== 'G' || hasGoalies) && (
        <div className="panel-head no-rule">
          {position !== 'G' && !props.totals && <EvalMenus statDisplay={props.statDisplay} onStatDisplay={props.onStatDisplay} sortBasis={props.sortBasis} onSortBasis={props.onSortBasis} />}
          <StatGroupToggle group={group} onChange={setGroup} groups={groups} />
        </div>
      )}
      {props.compare}
      {position === 'G' && hasGoalies ? (
        <GoalieRankings group={group} rater={props.rater} goalieRows={props.goalieRows} info={props.goalieInfo} filter={props.filter} rosterNhlIds={props.rosterNhlIds} pinned={props.pinned} onTogglePin={props.onTogglePin} {...(team ? { onlyIds: props.poolGoalieIds ?? NO_IDS, yoursIds: props.poolGoalieIds ?? NO_IDS, noGamesText: REASON['no-games'] } : {})} />
      ) : !canRank ? (
        <div className="empty">Choose a benchmark above to rank on {LABEL.get(key as StatKey)?.toLowerCase()}.</div>
      ) : (
        <>
          <StickyHeadTable
            tableClass="eval-table rank-table"
            scrollClass="table-wrap"
            freezeKey={[group, selectionKey, props.filter.key, props.statDisplay, props.totals, bm.available ? bm.gamesPlayed : 0].join('|')}
            capacity={capacityRows.length > 0 ? capacityRows.map(rankRow) : undefined}
            head={
              <tr>
                <th className="n rk">#</th>
                <th className="sticky">Player</th>
                <GamesPlayedHeader sort={sortOf} onSort={onSort} />
                <StatHeaders stats={stats} sort={sortOf} onSort={onSort} />
                {goalieCols.map((c, i) => (
                  <th key={c.key} className={`n sortable${key === c.key ? ' active' : ''}${i === 0 ? ' grp-start' : ''}`} title={`${c.title} (goalies). Click to sort.`} aria-sort={key === c.key ? (direction === 'desc' ? 'descending' : 'ascending') : undefined} onClick={() => onSort(c.key)} {...sortHeadKeys}>
                    {c.short}
                  </th>
                ))}
                {research && <ResearchHeaders historical={props.rater?.historical} sort={sortOf} onSort={onSort} divider={stats.length > 0 || goalieCols.length > 0} />}
              </tr>
            }
            pinned={pinnedRows.map(rankRow)}
          >
              <tbody>{listed.slice(0, team ? undefined : props.shown).map(rankRow)}</tbody>
          </StickyHeadTable>
          {rows.length === 0 && <div className="empty">{team && props.poolEmpty ? 'No players on this team yet.' : mixed ? 'No players match these filters.' : 'No skaters match these filters.'}</div>}
          {research && raterNotes(props.rater?.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater?.ratings).join(' ')}</p>}
          {(!props.rater || props.rater.ready) && <MissingNote keys={unavailableStats(stats, props.skaters)} seasonText={props.seasonText} />}
          {!team && listed.length > props.shown && (
            <div className="rank-more">
              <button className="btn small" onClick={props.onShowMore}>
                Show {Math.min(PAGE, listed.length - props.shown)} More
              </button>
            </div>
          )}
          {wantG && hasGoalies && (
            <GoalieRankings group={group} rater={props.rater} goalieRows={props.goalieRows} info={props.goalieInfo} filter={props.filter} rosterNhlIds={props.rosterNhlIds} pinned={props.pinned} onTogglePin={props.onTogglePin} {...(team ? { onlyIds: props.poolGoalieIds ?? NO_IDS, yoursIds: props.poolGoalieIds ?? NO_IDS, noGamesText: REASON['no-games'] } : {})} />
          )}
        </>
      )}
    </div>
  );
}
