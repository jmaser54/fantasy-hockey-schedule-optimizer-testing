import { useEffect, useMemo, useRef, useState } from 'react';
import { HISTORICAL_SEASONS, type SkaterPositionCode, type SkaterStatLine, type SkaterStatsFile } from '../data/format.ts';
import { evaluateSavedRoster, loadSkaterStats } from '../data/evaluatorData.ts';
import { STALE_AFTER_MS } from '../data/load.ts';
import { formatShort } from '../domain/dates.ts';
import {
  buildStatsIndex,
  DEFAULT_BENCHMARK,
  evaluateSubject,
  isScaledStat,
  rankPlayers,
  SEASON_GAMES,
  STAT_DEFINITIONS,
  type Benchmark,
  type BenchmarkChoice,
  type EvaluatedSubject,
  type StatKey,
} from '../domain/evaluator.ts';
import type { Player } from '../domain/types.ts';
import { clearComparisons, loadEvaluatorPrefs, saveEvaluatorPrefs, type EvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { useApp } from './context.ts';
import { InfoTip } from './common.tsx';
import { StickyHeadTable } from './StickyHead.tsx';
import { adjustedDecimals, formatAdjusted, formatStat, isResearchKey, mergeComparisons, POSITION_SHORT, RESEARCH_COLUMNS, searchSkaters, seasonLabel, showsResearch, sortRows, STAT_GROUPS, STAT_SHORT, type ResearchKey, type StatGroupId } from './evaluatorFormat.ts';
import { formatRating, formatRostered, raterNotes, usePlayerRater, type RaterView } from './usePlayerRater.ts';

/**
 * Player Evaluator (first functional prototype). Reads the saved roster, never changes it, and keeps
 * its own preferences (comparison players, benchmark, rankings minimum GP) in a separate storage key.
 * The stats snapshot is fetched only when this tab is opened, once per page load.
 */

type StatsStatus = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; file: SkaterStatsFile };

/** One request per season per page load; completed seasons are fetched only when first selected. */
const statsRequests = new Map<string, Promise<SkaterStatsFile>>();
function requestStats(season: string, historical?: { teamGames: number }): Promise<SkaterStatsFile> {
  let req = statsRequests.get(season);
  if (!req) {
    req = loadSkaterStats(undefined, { season, historical }).catch((err: unknown) => {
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

  useEffect(() => {
    let live = true;
    setStatus({ state: 'loading' });
    requestStats(data.season)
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
        <b>Player stats couldn’t be loaded.</b> The rest of Playoff Planner still works. <span className="muted small">{status.message}</span>{' '}
        <button className="btn small" onClick={() => setAttempt((a) => a + 1)}>
          Try again
        </button>
      </div>
    );
  return <Evaluator file={status.file} page={page} onGoRoster={onGoRoster} />;
}

function Evaluator({ file, page, onGoRoster }: { file: SkaterStatsFile; page: EvaluatorPage; onGoRoster: () => void }) {
  const { state, data, toast } = useApp();
  const rater = usePlayerRater();
  const [prefs, setPrefs] = useState<EvaluatorPrefs>(loadEvaluatorPrefs);
  // Which value the column headers sort by; shared by both destinations for this visit (not saved).
  const [sortBasis, setSortBasis] = useState<SortBasis>('normalized');
  useEffect(() => {
    saveEvaluatorPrefs(prefs);
  }, [prefs]);

  // Season (saved with the preferences; default the current season) or a completed season's static snapshot.
  const season = prefs.season ?? file.season;
  const setSeason = (s: string) => setPrefs((p) => ({ ...p, season: s === file.season ? null : s }));
  const historical = HISTORICAL_SEASONS.find((h) => h.season === season);
  const [histStatus, setHistStatus] = useState<StatsStatus>({ state: 'loading' });
  const [histAttempt, setHistAttempt] = useState(0);
  // Completed seasons offer only Full season (default) and Per game; saved separately from the current-season benchmark.
  const histChoice = useMemo<BenchmarkChoice>(() => ({ kind: prefs.historicalBasis }), [prefs.historicalBasis]);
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
  const shown = !historical ? file : histStatus.state === 'ready' && histStatus.file.season === season ? histStatus.file : null;
  const choice = historical ? histChoice : prefs.benchmark;
  const currentIndex = useMemo(() => buildStatsIndex(file.skaters), [file]);
  const result = useMemo(() => {
    if (!shown) return null;
    const r = evaluateSavedRoster(state, data.players, shown, { comparisons: prefs.comparisons, benchmark: choice });
    // A comparison player without games in a past season keeps their name from the current snapshot.
    for (const c of r.evaluation.comparisons) if (c.status === 'no-games' && c.nhlId !== undefined) c.name = currentIndex.get(c.nhlId)?.name ?? c.name;
    return r;
  }, [state, data.players, shown, prefs.comparisons, choice, currentIndex]);
  const directoryByNhlId = useMemo(() => {
    const m = new Map<number, Player>();
    for (const p of data.players) if (p.nhlId !== undefined) m.set(p.nhlId, p);
    return m;
  }, [data.players]);
  // Past seasons show the team(s) the player played for that season; the current season the directory team.
  const teamOf = (nhlId: number | undefined, line?: SkaterStatLine) =>
    (historical && line ? line.teams.join('/') : undefined) ?? (nhlId !== undefined ? directoryByNhlId.get(nhlId)?.team : undefined) ?? line?.teams.join('/') ?? '';
  const label = seasonLabel(season);
  const totals = result?.evaluation.benchmark.available === true && result.evaluation.benchmark.basis === 'full-season';

  const fetched = Date.parse(file.fetchedAt);
  const stale = Number.isNaN(fetched) || Date.now() - fetched > STALE_AFTER_MS;
  const when = formatShort(file.fetchedAt.slice(0, 10));

  const setBenchmark = (benchmark: BenchmarkChoice) =>
    setPrefs((p) =>
      historical ? (benchmark.kind === 'full-season' || benchmark.kind === 'per-game' ? { ...p, historicalBasis: benchmark.kind } : p) : { ...p, benchmark },
    );
  const removeComparison = (id: number) =>
    setPrefs((p) => ({
      ...p,
      comparisons: p.comparisons.filter((x) => x !== id),
      benchmark: p.benchmark.kind === 'player' && p.benchmark.nhlId === id ? DEFAULT_BENCHMARK : p.benchmark,
    }));
  const addComparison = (id: number) => setPrefs((p) => (p.comparisons.includes(id) ? p : { ...p, comparisons: [...p.comparisons, id] }));
  // Clears comparison players only (their own storage key, never the roster); a cleared benchmark player falls back to league max.
  const clearAllComparisons = () => {
    if (prefs.benchmark.kind === 'player' && !historical) toast('Comparison players cleared. Benchmark reset to League max.');
    setPrefs(clearComparisons);
  };

  return (
    <div className="stack evaluator">
      <div className="eval-head">
        <div>
          <h2 className="eval-title">{page === 'roster' ? 'My Players' : 'Player Rankings'}</h2>
          <p className="eval-sub">{page === 'roster' ? 'Your skaters’ stats, normalized to a benchmark.' : 'NHL skater stats, normalized to your benchmark.'}</p>
        </div>
        {/* The "NHL stats updated <date>" line was removed (2026-11-26): the footer shows the data date. The stale warning stays. */}
        {historical ? (
          <span className="small muted">NHL {label} regular season (final)</span>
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
        comparisons={result?.evaluation.comparisons ?? []}
        onChange={setBenchmark}
        season={season}
        seasons={[file.season, ...HISTORICAL_SEASONS.map((h) => h.season)]}
        historical={!!historical}
        onSeason={setSeason}
      />

      {!result ? (
        histStatus.state === 'error' ? (
          <div className="notice error">
            <b>{label} stats couldn’t be loaded.</b> <span className="muted small">{histStatus.message}</span>{' '}
            <button className="btn small" onClick={() => setHistAttempt((a) => a + 1)}>
              Try again
            </button>
          </div>
        ) : (
          <div className="empty">Loading {label} NHL player stats…</div>
        )
      ) : page === 'roster' ? (
        <RosterPanel
          key={season}
            roster={result.evaluation.roster}
            comparisons={result.evaluation.comparisons}
            benchmark={result.evaluation.benchmark}
            teamOf={teamOf}
            onRemoveComparison={removeComparison}
            emptyRoster={state.roster.length === 0}
            onGoRoster={onGoRoster}
            goalies={result.evaluation.goalies.map((g) => g.name)}
            sortBasis={sortBasis}
            onSortBasis={setSortBasis}
            totals={totals}
            noGames={historical ? `No NHL games in ${label}` : undefined}
            seasonText={label}
            rater={historical ? undefined : rater}
            compare={
              <div className="ev-cmp-row">
                <ComparisonSearch skaters={shown!.skaters} exclude={new Set([...result.rosterNhlIds, ...prefs.comparisons])} teamOf={teamOf} onAdd={addComparison} />
                {/* Always shown (2026-11-26): crimson outline when there is something to clear, neutral and disabled otherwise. */}
                <button
                  type="button"
                  className={`btn small ev-clear ${result.evaluation.comparisons.length > 0 ? 'has-items' : ''}`}
                  disabled={result.evaluation.comparisons.length === 0}
                  onClick={clearAllComparisons}
                >
                  Clear comparison players
                </button>
              </div>
            }
          />
      ) : (
        <RankingsPanel
          key={season}
          skaters={shown!.skaters}
          benchmark={result.evaluation.benchmark}
          totals={totals}
          rosterNhlIds={result.rosterNhlIds}
          irNhlIds={new Set(result.evaluation.roster.filter((s) => s.onIr && s.nhlId !== undefined).map((s) => s.nhlId!))}
          minGamesPlayed={prefs.minGamesPlayed}
          onMinGamesPlayed={(minGamesPlayed) => setPrefs((p) => ({ ...p, minGamesPlayed }))}
          teamOf={teamOf}
          sortBasis={sortBasis}
          onSortBasis={setSortBasis}
          rater={historical ? undefined : rater}
          goalieInfo={(id) => { const p = directoryByNhlId.get(id); return p ? { name: p.name, team: p.team } : undefined; }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Benchmark

/** How the benchmark was set, for the ⓘ explanation (not shown permanently). */
function benchmarkSource(b: Benchmark): string {
  if (!b.available) return '';
  switch (b.basis) {
    case 'league-max':
      return b.choice.kind === 'roster-max'
        ? `Roster max isn’t available because none of your rostered skaters have stats yet, so league max is used: the highest GP among all NHL skaters this season (${b.gamesPlayed}).`
        : `League max: the highest GP among all NHL skaters this season (${b.gamesPlayed}).`;
    case 'per-game':
      return 'Per game: each counting stat per game played (benchmark 1 GP).';
    case 'full-season':
      return 'Full season: actual season totals, not normalized.';
    case 'roster-max':
      return `Roster max: the highest GP among your rostered skaters with stats (${b.gamesPlayed}${b.name ? `, ${b.name}` : ''}).`;
    case 'player':
      return `Comparison player: ${b.name ?? 'the selected player'}’s GP (${b.gamesPlayed}).`;
    case 'custom':
      return `Custom: ${b.gamesPlayed} GP, chosen by you.`;
  }
}

function BenchmarkBar(props: {
  /** Undefined while a completed season's stats are loading. */
  benchmark: Benchmark | undefined;
  choice: BenchmarkChoice;
  comparisons: EvaluatedSubject[];
  onChange: (c: BenchmarkChoice) => void;
  season: string;
  /** The current season first, then completed seasons. */
  seasons: string[];
  historical: boolean;
  onSeason: (season: string) => void;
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
    if (v === 'league-max' || v === 'roster-max' || v === 'per-game' || v === 'full-season') onChange({ kind: v });
    else if (v === 'custom') onChange({ kind: 'custom', gamesPlayed: benchmark.available ? benchmark.gamesPlayed : SEASON_GAMES });
    else onChange({ kind: 'player', nhlId: Number(v.slice(2)) });
  };

  return (
    <div className="panel bench">
      <div className="bench-main">
        <div className="bench-value">
          {totals ? (
            <b>Full-season totals</b>
          ) : benchmark.available && benchmark.basis === 'per-game' ? (
            // Per game said "Normalized to 1 GP", which reads as a data error (2026-11-26).
            <>
              Stats <b>per game played</b>
            </>
          ) : benchmark.available ? (
            <>
              Normalized to <b>{benchmark.gamesPlayed} GP</b>
            </>
          ) : (
            <b>{props.benchmark ? 'No benchmark' : 'Loading…'}</b>
          )}
          <InfoTip label="How the benchmark works">
            {benchmark.available && <span>{benchmarkSource(benchmark)}</span>}
            {!totals && (
              <span>
                Counting stats are shown as if every player had played the same number of games: <b>stat ÷ GP × benchmark</b>. Actual totals stay visible.
              </span>
            )}
            <span>+/-, S%, FO% and TOI are shown as reported.</span>
            <span>This compares observed production. It isn’t a projection.</span>
          </InfoTip>
        </div>
        {!benchmark.available && props.benchmark && <div className="small muted">Choose a benchmark to see normalized stats.</div>}
        {benchmark.available && benchmark.choice.kind === 'roster-max' && benchmark.basis === 'league-max' && (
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
            <option value="full-season">Full season</option>
            <option value="per-game">Per game</option>
          </select>
        ) : (
          <select id="bench-select" value={value} onChange={(e) => select(e.target.value)}>
            <option value="league-max">League max</option>
            <option value="roster-max">Roster max</option>
            <option value="per-game">Per game</option>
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
        {/* Label and select wrap together on narrow screens. */}
        <span className="bench-season">
          <label className="small muted" htmlFor="season-select">
            Season
          </label>
          <select id="season-select" value={props.season} onChange={(e) => props.onSeason(e.target.value)}>
            {props.seasons.map((s) => (
              <option key={s} value={s}>
                {seasonLabel(s)}
              </option>
            ))}
          </select>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Roster evaluation

const REASON: Record<string, string> = {
  'no-games': 'No NHL games yet this season',
  unmatched: 'Not linked to an NHL player, so no stats',
  'unknown-player': 'Not found in the current player data',
};

type SortState = { key: StatKey | ResearchKey; dir: 'desc' | 'asc' } | null;

/** A Player Rater / % rostered value for sorting: PR sorts by its pace (per-game) value under Normalized Stats. */
function researchValue(rater: RaterView, nhlId: number | undefined, key: ResearchKey, normalized: boolean): number | null {
  if (key === 'rost') return rater.rostered(nhlId);
  const v = rater.of(nhlId);
  if (!v) return null;
  return key === 'pr' && normalized ? (v.pace ?? v.pr) : v[key];
}

/** Player Rater column headers (Research group, 2026-11-29): PR7, PR15, PR30, PR, %ROST, sortable like the stat headers. */
function ResearchHeaders({ sort, onSort }: { sort: { key: string; dir: 'desc' | 'asc' } | null; onSort: (k: ResearchKey) => void }) {
  return (
    <>
      {RESEARCH_COLUMNS.map((c, i) => (
        <th
          key={c.key}
          className={`n sortable research-col${i === 0 ? ' research-first' : ''}${sort?.key === c.key ? ' active' : ''}`}
          title={`${c.title}${c.key === 'pr' ? ' — per-game pace, season rating below' : ''}. Uses your League Settings categories. Click to sort.`}
          aria-sort={sort?.key === c.key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
          onClick={() => onSort(c.key)}
        >
          {c.short}
          {sort?.key === c.key ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
        </th>
      ))}
    </>
  );
}

/** Player Rater cells: PR shows the pace rating (bold) over the season rating, like the normalized/actual stat cells. */
function ResearchCells({ rater, nhlId, totals }: { rater: RaterView; nhlId: number | undefined; totals: boolean }) {
  const v = rater.of(nhlId);
  const wait = !rater.ready ? '…' : undefined;
  return (
    <>
      <td className="n research-first">{wait ?? formatRating(v?.pr7)}</td>
      <td className="n">{wait ?? formatRating(v?.pr15)}</td>
      <td className="n">{wait ?? formatRating(v?.pr30)}</td>
      {!totals && v?.pace !== null && v?.pace !== undefined ? (
        <td className="n ev-cell" title={`Pace (per game) ${v.pace.toFixed(2)} · season ${formatRating(v.pr)}`}>
          <b>{formatRating(v.pace)}</b>
          <span className="ev-actual">{formatRating(v.pr)}</span>
        </td>
      ) : (
        <td className="n">{wait ?? formatRating(v?.pr)}</td>
      )}
      <td className="n">{wait ?? formatRostered(rater.rostered(nhlId))}</td>
    </>
  );
}

/** Sortable stat column headers, shared by both tables. */
function StatHeaders({ stats, sort, onSort }: { stats: StatKey[]; sort: SortState | { key: StatKey | ResearchKey; dir: 'desc' | 'asc' }; onSort: (k: StatKey) => void }) {
  return (
    <>
      {stats.map((k) => (
        <th
          key={k}
          className={`n sortable${sort?.key === k ? ' active' : ''}`}
          title={`${LABEL.get(k)}${isScaledStat(k) ? ' — normalized, actual below' : ' — as reported'}. Click to sort.`}
          aria-sort={sort?.key === k ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}
          onClick={() => onSort(k)}
        >
          {STAT_SHORT[k]}
          {sort?.key === k ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
        </th>
      ))}
    </>
  );
}

function StatGroupToggle({ group, onChange, research }: { group: StatGroupId; onChange: (g: StatGroupId) => void; research: boolean }) {
  // Research (Player Rater, % rostered) covers the current season only, so past seasons don't offer it.
  return (
    <div className="segmented" role="group" aria-label="Stat group">
      {STAT_GROUPS.filter((g) => research || g.id !== 'research').map((g) => (
        <button key={g.id} aria-pressed={group === g.id} onClick={() => onChange(g.id)}>
          {g.label}
        </button>
      ))}
    </div>
  );
}

/** Which value a stat column sorts by. The cells always show normalized (bold) over actual. */
type SortBasis = 'normalized' | 'actual';
const SORT_BASES: { id: SortBasis; label: string }[] = [
  { id: 'normalized', label: 'Normalized Stats' },
  { id: 'actual', label: 'Regular Stats' },
];

/** Compact dropdown beside the stat groups: chooses the sort basis only. */
function SortBasisMenu({ value, onChange }: { value: SortBasis; onChange: (v: SortBasis) => void }) {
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
  const label = SORT_BASES.find((b) => b.id === value)!.label;
  return (
    <div className="sort-basis" ref={ref}>
      <span className="sort-basis-label" aria-hidden="true">
        Sort by:
      </span>
      <button
        type="button"
        className="sort-basis-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Sort columns by: ${label}`}
        title="Which values the column headers sort by"
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        <svg className="sort-basis-caret" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="sort-basis-menu" role="menu" aria-label="Sort columns by">
          {SORT_BASES.map((b) => (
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

function RosterPanel(props: {
  roster: EvaluatedSubject[];
  comparisons: EvaluatedSubject[];
  benchmark: Benchmark;
  teamOf: (nhlId: number | undefined, line?: SkaterStatLine) => string;
  onRemoveComparison: (id: number) => void;
  emptyRoster: boolean;
  onGoRoster: () => void;
  goalies: string[];
  /** Compare a player / Clear comparison players: a row under the stat groups, above the table (2026-11-26). */
  compare: React.ReactNode;
  sortBasis: SortBasis;
  onSortBasis: (v: SortBasis) => void;
  /** Full season: cells show the actual totals only. */
  totals: boolean;
  /** Reason text for players without games in a completed season. */
  noGames?: string;
  seasonText: string;
  /** Player Rater for the current season (undefined for past seasons: no Research columns). */
  rater?: RaterView;
}) {
  const [group, setGroup] = useState<StatGroupId>('all');
  const decimals = adjustedDecimals(props.benchmark.available ? props.benchmark.basis : undefined);
  const [sort, setSort] = useState<SortState>(null);
  const stats = STAT_GROUPS.find((g) => g.id === group)!.stats;
  const research = !!props.rater && showsResearch(group);
  // A Player Rater sort ends when its columns are hidden (another stat group), so rows never follow a hidden column.
  useEffect(() => {
    if (!research && sort && isResearchKey(sort.key)) setSort(null);
  }, [research, sort]);
  const cols = stats.length + 2 + (research ? RESEARCH_COLUMNS.length : 0);
  const onSort = (key: StatKey | ResearchKey) => setSort((s) => (s?.key === key ? (s.dir === 'desc' ? { key, dir: 'asc' } : null) : { key, dir: 'desc' }));
  // Comparison players sit among rostered players by position, and join the same sort.
  const merged = mergeComparisons(props.roster, props.comparisons);
  const showTable = !props.emptyRoster || props.comparisons.length > 0;
  const normalized = !props.totals && props.sortBasis === 'normalized';
  const rows = !sort
    ? merged
    : isResearchKey(sort.key)
      ? sortRows(merged, 'points', sort.dir, false, (r) => (props.rater ? researchValue(props.rater, r.nhlId, sort.key as ResearchKey, normalized) : null))
      : sortRows(merged, sort.key, sort.dir, normalized && isScaledStat(sort.key));

  const row = (s: EvaluatedSubject) => {
    const kind = s.source;
    return (
      <tr key={`${kind}-${s.playerId ?? s.nhlId}`} className={kind === 'roster' ? 'roster-row' : 'cmp-row'}>
        <th scope="row" className="sticky">
          <span className="ev-name">
            <span>{s.name}</span>
            {kind === 'comparison' && s.nhlId !== undefined && (
              <button className="icon-btn ev-remove" aria-label={`Remove ${s.name} from comparison`} title="Remove from comparison" onClick={() => props.onRemoveComparison(s.nhlId!)}>
                ✕
              </button>
            )}
          </span>
          <span className="ev-meta">
            {s.stats ? `${POSITION_SHORT[s.stats.position]} · ` : ''}
            {props.teamOf(s.nhlId, s.stats)}
            {/* IR on the team/position line (2026-11-28; was a badge beside the name), as in Player Rankings. */}
            {s.onIr && ' [IR]'}
          </span>
        </th>
        {s.status === 'ok' && s.stats ? (
          <>
            <td className="n">{s.stats.gamesPlayed}</td>
            {stats.map((k) => (
              <StatCell key={k} subject={s} stat={k} decimals={decimals} totals={props.totals} />
            ))}
            {research && <ResearchCells rater={props.rater!} nhlId={s.nhlId} totals={props.totals} />}
          </>
        ) : (
          <td colSpan={cols - 1} className="ev-reason">
            {(s.status === 'no-games' && props.noGames) || REASON[s.status] || 'No stats'}
          </td>
        )}
      </tr>
    );
  };

  return (
    <div className="panel">
      <div className="panel-head">
        {!props.totals && <SortBasisMenu value={props.sortBasis} onChange={props.onSortBasis} />}
        <StatGroupToggle group={group} onChange={setGroup} research={!!props.rater} />
      </div>
      {props.compare}
      {props.emptyRoster ? (
        <div className="empty">
          <strong>No roster yet</strong>
          Add your players in{' '}
          <button className="link-btn" onClick={props.onGoRoster}>
            My Roster
          </button>{' '}
          and they’ll appear here automatically.
        </div>
      ) : null}
      {showTable && (
        <StickyHeadTable
          tableClass="eval-table"
          scrollClass="table-wrap"
          head={
            <tr>
              <th className="sticky">Player</th>
              <th className="n" title="Games played (actual)">
                GP
              </th>
              <StatHeaders stats={stats} sort={sort} onSort={onSort} />
              {research && <ResearchHeaders sort={sort} onSort={onSort} />}
            </tr>
          }
        >
          <tbody>{rows.map(row)}</tbody>
        </StickyHeadTable>
      )}
      {/* No key to the bold (normalized) / smaller (actual) figures: removed 2026-11-26, owner decision. */}
      {research && raterNotes(props.rater?.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater?.ratings).join(' ')}</p>}
      {((showTable && props.totals) || props.goalies.length > 0) && (
        <div className="eval-foot">
          <p className="small muted ev-legend">
            {showTable && props.totals && <>Actual {props.seasonText} regular-season totals</>}
            {props.goalies.length > 0 && (
              <>
                {showTable && props.totals && <br />}
                {props.rater
                  ? <>Goalies aren’t in this table: {props.goalies.join(', ')}. Their Player Rater values are in My Roster and in Player Rankings (G).</>
                  : <>Goalies aren’t evaluated yet: {props.goalies.join(', ')}.</>}
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

function StatCell({ subject, stat, decimals, totals }: { subject: EvaluatedSubject; stat: StatKey; decimals: number; totals: boolean }) {
  const s = subject.stats!;
  // Full season: the reported total only (it would be the same number twice).
  if (!isScaledStat(stat) || totals) return <td className="n">{formatStat(stat, s[stat])}</td>;
  const adj = subject.adjusted?.[stat];
  return (
    <td className="n ev-cell" title={adj !== undefined ? `${LABEL.get(stat)}: ${s[stat]} in ${s.gamesPlayed} GP → ${adj.toFixed(3)}` : undefined}>
      <b>{adj !== undefined ? formatAdjusted(adj, decimals) : '—'}</b>
      <span className="ev-actual">{s[stat]}</span>
    </td>
  );
}

function ComparisonSearch(props: { skaters: readonly SkaterStatLine[]; exclude: ReadonlySet<number>; teamOf: (id: number, line?: SkaterStatLine) => string; onAdd: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(() => searchSkaters(q, props.skaters, props.exclude), [q, props.skaters, props.exclude]);
  const pick = (s: SkaterStatLine | undefined) => {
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
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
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
          {results.length === 0 && <li className="muted">No skaters with stats match “{q}”</li>}
          {results.map((s, i) => (
            <li key={s.nhlId} role="option" aria-selected={i === active} onMouseDown={(e) => (e.preventDefault(), pick(s))} onMouseEnter={() => setActive(i)}>
              <span>{s.name}</span>
              <span className="pos">{POSITION_SHORT[s.position]}</span>
              <span className="meta">
                {props.teamOf(s.nhlId, s)} · {s.gamesPlayed} GP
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
const POSITION_FILTERS: { id: 'all' | SkaterPositionCode | 'G'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'C', label: 'C' },
  { id: 'L', label: 'LW' },
  { id: 'R', label: 'RW' },
  { id: 'D', label: 'D' },
  { id: 'G', label: 'G' },
];

type GoalieCol = 'gp' | 'w' | 'sv' | 'gaa' | 'svpct';
const GOALIE_COLS: { key: GoalieCol; short: string; title: string }[] = [
  { key: 'gp', short: 'GP', title: 'Games played' },
  { key: 'w', short: 'W', title: 'Wins' },
  { key: 'sv', short: 'SV', title: 'Saves' },
  { key: 'gaa', short: 'GAA', title: 'Goals-against average' },
  { key: 'svpct', short: 'SV%', title: 'Save percentage' },
];

/**
 * Player Rankings, G (2026-11-29): every goalie with season Player Rater totals and at least the Min GP,
 * with their season stats and the Player Rater columns (sorted by PR by default).
 */
function GoalieRankings(props: { rater: RaterView; info: (nhlId: number) => { name: string; team: string } | undefined; minGamesPlayed: number; rosterNhlIds: ReadonlySet<number>; irNhlIds: ReadonlySet<number> }) {
  const [sort, setSort] = useState<{ key: GoalieCol | ResearchKey; dir: 'desc' | 'asc' }>({ key: 'pr', dir: 'desc' });
  // GAA: lower is better, so its first click shows the best (lowest) first.
  const onSort = (key: GoalieCol | ResearchKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'gaa' ? 'asc' : 'desc' }));
  const rows = useMemo(() => {
    const list = Object.entries(props.rater.file?.goalies ?? {})
      .filter(([, g]) => g.s && g.s[0] >= props.minGamesPlayed)
      .map(([key, g]) => {
        const row = g.s!;
        const gp = row[0];
        const [w, sv, sa, ga, toi] = [row[2] ?? null, row[3] ?? null, row[4] ?? null, row[5] ?? null, row[6] ?? null];
        const nhlId = Number(key.slice(4));
        const info = props.info(nhlId);
        return { nhlId, name: info?.name ?? 'Goalie not in player data', team: info?.team ?? '—', gp, w, sv, gaa: ga !== null && toi ? (ga * 3600) / toi : null, svpct: sv !== null && sa ? sv / sa : null };
      });
    const value = (r: (typeof list)[number]): number | null => (isResearchKey(sort.key) ? researchValue(props.rater, r.nhlId, sort.key, false) : (r[sort.key] ?? null));
    const sign = sort.dir === 'desc' ? -1 : 1;
    list.sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x === null || y === null) return x === y ? a.name.localeCompare(b.name) : x === null ? 1 : -1;
      return x !== y ? sign * (x - y) : b.gp - a.gp || a.name.localeCompare(b.name);
    });
    let prev: { v: number | null; rank: number } | null = null;
    return list.map((r, i) => {
      const v = value(r);
      const rank = v === null ? null : prev && prev.v === v ? prev.rank : i + 1;
      if (rank !== null) prev = { v, rank };
      return { ...r, rank };
    });
  }, [props.rater, props.info, props.minGamesPlayed, sort]);
  if (!props.rater.ready) return <div className="empty">Loading Player Rater…</div>;
  if (!props.rater.file) return <div className="empty">Player Rater data isn’t available yet.</div>;
  return (
    <>
      <StickyHeadTable
        tableClass="eval-table rank-table"
        scrollClass="table-wrap"
        head={
          <tr>
            <th className="n rk">#</th>
            <th className="sticky">Player</th>
            {GOALIE_COLS.map((c) => (
              <th key={c.key} className={`n sortable${sort.key === c.key ? ' active' : ''}`} title={`${c.title}. Click to sort.`} aria-sort={sort.key === c.key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined} onClick={() => onSort(c.key)}>
                {c.short}
                {sort.key === c.key ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
              </th>
            ))}
            <ResearchHeaders sort={sort} onSort={onSort} />
          </tr>
        }
      >
        <tbody>
          {rows.map((r) => (
            <tr key={r.nhlId} className={props.rosterNhlIds.has(r.nhlId) ? 'roster-row' : undefined}>
              <td className="n muted rk">{r.rank ?? '—'}</td>
              <th scope="row" className="sticky">
                <span className="ev-name">
                  <span>{r.name}</span>
                </span>
                <span className="ev-meta">
                  G · {r.team}
                  {props.irNhlIds.has(r.nhlId) && ' [IR]'}
                </span>
              </th>
              <td className="n">{r.gp}</td>
              <td className="n">{r.w ?? '—'}</td>
              <td className="n">{r.sv ?? '—'}</td>
              <td className="n">{r.gaa === null ? '—' : r.gaa.toFixed(2)}</td>
              <td className="n">{r.svpct === null ? '—' : r.svpct.toFixed(3).replace(/^0/, '')}</td>
              <ResearchCells rater={props.rater} nhlId={r.nhlId} totals />
            </tr>
          ))}
        </tbody>
      </StickyHeadTable>
      {rows.length === 0 && <div className="empty">No goalies match these filters.</div>}
      {raterNotes(props.rater.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater.ratings).join(' ')}</p>}
    </>
  );
}

function RankingsPanel(props: {
  skaters: readonly SkaterStatLine[];
  benchmark: Benchmark;
  rosterNhlIds: ReadonlySet<number>;
  /** Your players on IR (by NHL id): "[IR]" after their team, as in My Players. */
  irNhlIds: ReadonlySet<number>;
  minGamesPlayed: number;
  onMinGamesPlayed: (n: number) => void;
  teamOf: (nhlId: number, line?: SkaterStatLine) => string;
  sortBasis: SortBasis;
  onSortBasis: (v: SortBasis) => void;
  /** Full season: actual totals, so there is one value to sort by. */
  totals: boolean;
  /** Player Rater for the current season (undefined for past seasons: no Research columns or goalies). */
  rater?: RaterView;
  goalieInfo: (nhlId: number) => { name: string; team: string } | undefined;
}) {
  const [group, setGroup] = useState<StatGroupId>('all');
  const decimals = adjustedDecimals(props.benchmark.available ? props.benchmark.basis : undefined);
  const [stat, setStat] = useState<StatKey | ResearchKey>('points');
  const [position, setPosition] = useState<'all' | SkaterPositionCode | 'G'>('all');
  const research = !!props.rater && showsResearch(group);
  const [direction, setDirection] = useState<'desc' | 'asc'>('desc');
  const [shown, setShown] = useState(PAGE);
  const [minDraft, setMinDraft] = useState(String(props.minGamesPlayed));
  const minValid = /^\d+$/.test(minDraft) && Number(minDraft) >= 1 && Number(minDraft) <= SEASON_GAMES;
  const stats = STAT_GROUPS.find((g) => g.id === group)!.stats;
  const researchSort = isResearchKey(stat);
  const scaled = !researchSort && isScaledStat(stat as StatKey);
  // A Player Rater sort ends when its columns are hidden; G needs the Player Rater (current season only).
  useEffect(() => {
    if (!research && researchSort) {
      setStat('points');
      setDirection('desc');
    }
    if (!props.rater && position === 'G') setPosition('all');
  }, [research, researchSort, props.rater, position]);
  const bm = props.benchmark;
  const canRank = !scaled || bm.available;
  const byId = useMemo(() => new Map(props.skaters.map((s) => [s.nhlId, s])), [props.skaters]);
  // The stat headers are the only sort control: a new column ranks highest first; the same column again flips the order.
  const onSort = (k: StatKey | ResearchKey) => {
    if (k === stat) setDirection((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setStat(k);
      setDirection('desc');
    }
  };

  // Order and ranks come from the existing rankPlayers; each row's other columns from evaluateSubject.
  const rows = useMemo(
    () =>
      canRank
        ? rankPlayers(props.skaters, {
            stat: researchSort ? 'points' : (stat as StatKey),
            custom:
              researchSort && props.rater
                ? (s) => ({ actual: researchValue(props.rater!, s.nhlId, stat as ResearchKey, false), value: researchValue(props.rater!, s.nhlId, stat as ResearchKey, true) })
                : undefined,
            benchmarkGp: props.totals ? 'own' : bm.available ? bm.gamesPlayed : undefined,
            rosterNhlIds: props.rosterNhlIds,
            minGamesPlayed: props.minGamesPlayed,
            positions: position === 'all' || position === 'G' ? undefined : [position],
            direction,
            sortBy: props.totals ? 'actual' : props.sortBasis,
          })
        : [],
    [canRank, props.skaters, stat, bm, props.rosterNhlIds, props.minGamesPlayed, position, direction, props.sortBasis, props.totals, researchSort, props.rater],
  );
  useEffect(() => setShown(PAGE), [stat, position, direction, props.minGamesPlayed, props.sortBasis]);

  return (
    <div className="panel">
      <div className="panel-head no-rule">
        <h2>{position === 'G' ? 'All NHL goalies' : 'All NHL skaters'}</h2>
        {!props.totals && position !== 'G' && <SortBasisMenu value={props.sortBasis} onChange={props.onSortBasis} />}
        {position !== 'G' && <StatGroupToggle group={group} onChange={setGroup} research={!!props.rater} />}
      </div>
      <div className="panel-body rank-controls">
        <div className="field">
          <div className="segmented" role="group" aria-label="Position">
            {POSITION_FILTERS.filter((p) => p.id !== 'G' || props.rater).map((p) => (
              <button key={p.id} aria-pressed={position === p.id} onClick={() => setPosition(p.id)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <label className="field min-gp">
          <span className="small muted">Min GP</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={SEASON_GAMES}
            step={1}
            aria-invalid={!minValid}
            value={minDraft}
            onChange={(e) => {
              setMinDraft(e.target.value);
              const n = Number(e.target.value);
              if (/^\d+$/.test(e.target.value) && n >= 1 && n <= SEASON_GAMES) props.onMinGamesPlayed(n);
            }}
          />
        </label>
        {!minValid && <span className="badge bad">Min GP 1–{SEASON_GAMES}</span>}
      </div>
      {position === 'G' && props.rater ? (
        <GoalieRankings rater={props.rater} info={props.goalieInfo} minGamesPlayed={props.minGamesPlayed} rosterNhlIds={props.rosterNhlIds} irNhlIds={props.irNhlIds} />
      ) : !canRank ? (
        <div className="empty">Choose a benchmark above to rank on {LABEL.get(stat as StatKey)?.toLowerCase()}.</div>
      ) : (
        <>
          <StickyHeadTable
            tableClass="eval-table rank-table"
            scrollClass="table-wrap"
            head={
              <tr>
                <th className="n rk">#</th>
                <th className="sticky">Player</th>
                <th className="n" title="Games played (actual)">
                  GP
                </th>
                <StatHeaders stats={stats} sort={{ key: stat, dir: direction }} onSort={onSort} />
                {research && <ResearchHeaders sort={{ key: stat, dir: direction }} onSort={onSort} />}
              </tr>
            }
          >
              <tbody>
                {rows.slice(0, shown).map((r) => {
                  const line = byId.get(r.nhlId)!;
                  const subject = evaluateSubject({ source: 'comparison', nhlId: r.nhlId, name: r.name, status: 'ok', stats: line }, bm);
                  return (
                    <tr key={r.nhlId} className={r.onRoster ? 'roster-row' : undefined}>
                      <td className="n muted rk">{r.rank ?? '—'}</td>
                      <th scope="row" className="sticky">
                        <span className="ev-name">
                          <span>{r.name}</span>
                        </span>
                        <span className="ev-meta">
                          {POSITION_SHORT[r.position]} · {props.teamOf(r.nhlId, line)}
                          {props.irNhlIds.has(r.nhlId) && ' [IR]'}
                        </span>
                      </th>
                      <td className="n">{r.gamesPlayed}</td>
                      {stats.map((k) => (
                        <StatCell key={k} subject={subject} stat={k} decimals={decimals} totals={props.totals} />
                      ))}
                      {research && <ResearchCells rater={props.rater!} nhlId={r.nhlId} totals={props.totals} />}
                    </tr>
                  );
                })}
              </tbody>
          </StickyHeadTable>
          {rows.length === 0 && <div className="empty">No skaters match these filters.</div>}
          {research && raterNotes(props.rater?.ratings).length > 0 && <p className="small muted rater-foot">{raterNotes(props.rater?.ratings).join(' ')}</p>}
          {rows.length > shown && (
            <div className="rank-more">
              <button className="btn small" onClick={() => setShown((n) => n + PAGE)}>
                Show {Math.min(PAGE, rows.length - shown)} more
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
