/**
 * Matchup Planner results (2026-12-10): the simulated matchup in Trade Lab's results form. The top is Trade Lab's category comparison (the same table, controls and look); below it the goalies,
 * and a Projection Breakdown that shows each skater's own share of a category from the games he is actually in the lineup for. Everything is calculated from the saved simulation
 * (`state.matchup.sim`: the exact lineups of both teams), never from the inputs being edited, so the page stays the simulated result until the user simulates again.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatRange, formatShort } from '../domain/dates.ts';
import { simTeamDays } from '../domain/matchupSim.ts';
import { buildScoreboard, byContribution, goalieParts, playerContributions, projectedGames, projectionWrites, rosterProjectedGames, type CategoryShare, type GoalieLine, type PlayerContribution, type RosterGame, type Scoreboard, type TeamCategory, type TeamScoreInput } from '../domain/matchupScore.ts';
import { membersOn, type TeamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { CUSTOM_DAYS_DEFAULT, type RateBasis } from '../domain/productionRate.ts';
import { teamOnDate } from '../domain/schedule.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import { hasProjectionEdits, matchupOwner, projectionEdit } from '../state/projectionEdits.ts';
import type { SavedRate } from '../state/matchupScenarios.ts';
import { playerRate } from '../state/playerRates.ts';
import type { MatchupSim } from '../state/simSnapshot.ts';
import { useApp } from './context.ts';
import { PlayerName } from './PlayerCard.tsx';
import { goalieText, goalieReferenceColumns, GOALIE_NOTE_MATCHUP, GOALIE_NOTE_REFERENCE } from './goalieReference.tsx';
import { buildTeamModel } from './matchupScope.ts';
import { MatchupProjections } from './MatchupProjections.tsx';
import { CategoryTable, ProductionControls, type RateChoice, type ReferenceColumn } from './TradeImpact.tsx';
import { useGameLogs } from './gameLogs.ts';
import { PlayerTimeframe, PlayerTools, timeframeLabel } from './PlayerTimeframe.tsx';
import { usePlayerRates, useRateInfo } from './useRateInfo.ts';

const fmt = (id: string, kind: 'count' | 'average', x: number | null, mode: 'rate' | 'total' = 'total') => (x === null ? 'n/a' : kind === 'average' ? formatValue(id, x, 'rate') : formatValue(id, x, mode));
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');

export interface MatchupResultsProps {
  sim: MatchupSim;
  /** The inputs have changed since this simulation: the page says so and offers to simulate again. */
  pending: boolean;
  canSimulate: boolean;
  /** Why nothing can be simulated now: a team whose roster is over the league limits (named), or null. */
  blocked?: string | null;
  onSimulateAgain: () => void;
  /** The Matchup Planner's four-option navigation, the same on every stage. */
  nav: ReactNode;
  /** New Matchup, at the far right of the title row like on Rosters and Lineups. */
  newButton: ReactNode;
  /** The global period bar, at the top like every other page (the results themselves stay those of the simulated period). */
  periodBar?: ReactNode;
  /** The production-rate choice, owned by the app so it survives leaving and returning (a local one is used when not given). */
  rateChoice?: RateChoice;
  onRateChoice?: (c: RateChoice) => void;
}

export function MatchupResults({ sim, pending, canSimulate, blocked, onSimulateAgain, nav, newButton, periodBar, rateChoice, onRateChoice }: MatchupResultsProps) {
  const root = useApp();
  const { state, dispatch, data, resolve } = root;
  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const meDays = useMemo(() => simTeamDays(sim.me, seats, data.schedule, resolve), [sim.me, seats, data.schedule, resolve]);
  const oppDays = useMemo(() => simTeamDays(sim.opponent, seats, data.schedule, resolve), [sim.opponent, seats, data.schedule, resolve]);
  const [localChoice, setLocalChoice] = useState<RateChoice>({ basis: null, customDays: CUSTOM_DAYS_DEFAULT });
  const choice = rateChoice ?? localChoice;
  const setChoice = onRateChoice ?? setLocalChoice;
  // The category whose calculation is shown (selected from the scoreboard's labels and numbers); goalie categories are `goalie:<id>`.
  const [picked, setPicked] = useState<string | null>(null);
  const breakdown = useRef<HTMLElement | null>(null);
  // Where the last selection leads: one team's calculation (a number) or both (a label). It is scrolled to, focused and outlined until the focus leaves it.
  const [target, setTarget] = useState<BreakdownTarget | null>(null);
  const pick = (id: string, side?: 'in' | 'out') => {
    setPicked(id);
    setTarget({ id, side });
  };
  useEffect(() => {
    if (!target) return;
    const el = breakdown.current?.querySelector<HTMLElement>(`[data-breakdown="${breakdownKey(target.id, target.side)}"]`);
    el?.focus({ preventScroll: true });
    (target.side ? el : breakdown.current)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [target]);

  // Everyone seated on any date needs a rate (skaters) or a game log (all, for what has happened, goalies included).
  const ids = useMemo(() => [...new Set([...meDays, ...oppDays].flatMap((d) => d.result.seats.flatMap((s) => (s.playerId ? [s.playerId] : []))))], [meDays, oppDays]);
  const nhlOf = (id: string) => resolve(id)?.nhlId;
  const nhlIds = ids.flatMap((id) => (nhlOf(id) !== undefined ? [nhlOf(id)!] : []));
  // Both working rosters as they are in this scenario, bench and fantasy IR included: their skaters' projections can be edited too (PP-001). Read only; the simulated lineups alone decide the totals.
  const rosters = useMemo(() => ({ in: buildTeamModel(root, 'me'), out: buildTeamModel(root, 'opponent') }), [state.matchup, state.roster, state.rosterEvents, state.manual, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
  const isSkater = (id: string) => !(resolve(id)?.positions.every((p) => p === 'G') ?? false);
  const rateIds = [...new Set([...ids, ...[...rosters.in.players, ...rosters.out.players].flatMap((p) => (isSkater(p.id) ? [p.id] : []))])];
  const { rate, rater, rateOf, goalieOf, isDefenseman, gamesThrough } = useRateInfo(choice, rateIds.flatMap((id) => (nhlOf(id) !== undefined ? [nhlOf(id)!] : [])));
  const logs = useGameLogs(nhlIds);
  // Players with a production timeframe of their own (PP-002): their rate comes from it, everyone else's from the matchup's. Goalies have none.
  const own = state.matchup.playerRates;
  const ownOf = (id: string, team: 'me' | 'opponent') => (isSkater(id) ? playerRate(own, team, id) : undefined);
  const playerRates = usePlayerRates(rateIds.flatMap((id) => (['me', 'opponent'] as const).flatMap((t) => (ownOf(id, t) ? [{ nhlId: nhlOf(id), choice: ownOf(id, t)! }] : []))), rater.file, rater.ready);
  const skaterRate = (id: string, team: 'me' | 'opponent') => {
    const mine = ownOf(id, team);
    return mine ? playerRates.sampleOf(mine, nhlOf(id)) : rateOf(nhlOf(id));
  };
  const matchupLoaded = rater.ready && logs.ready && rate.ready;
  const loaded = matchupLoaded && playerRates.ready;

  // The working matchup's own manual projection edits (PP-001): they belong to this scenario instance and are read nowhere else in the app.
  const edits = state.matchup.projections;
  const input = (days: TeamDay[], team: 'me' | 'opponent'): TeamScoreInput => ({
    days,
    logs: new Map(ids.map((id) => [id, nhlOf(id) !== undefined ? logs.logOf(nhlOf(id)!) : undefined])),
    rates: new Map(rateIds.map((id) => [id, skaterRate(id, team)])),
    goalieRates: new Map(ids.map((id) => [id, goalieOf(nhlOf(id))])),
    isDefenseman: (id) => isDefenseman(nhlOf(id)),
    isGoalie: (id) => resolve(id)?.positions.every((p) => p === 'G') ?? false,
    ...(edits ? { edited: (id: string, gameId: string, category: string) => projectionEdit(edits, id, gameId, category) } : {}),
    scored: state.scoring.skater,
  });
  const calc = useMemo(() => {
    if (!loaded) return null;
    const me = input(meDays, 'me');
    const opponent = input(oppDays, 'opponent');
    const board = buildScoreboard({ gamesThrough, skaterCategories: state.scoring.skater, goalieCategories: state.scoring.goalie, me, opponent });
    const partial = {
      out: new Set(board.skaters.filter((r) => r.opponent.missing.length > 0 && r.opponent.final !== null).map((r) => r.id)),
      in: new Set(board.skaters.filter((r) => r.me.missing.length > 0 && r.me.final !== null).map((r) => r.id)),
    };
    const gamesOf = { in: rosterProjectedGames(me, gamesThrough, (d) => membersOn(rosters.in.input.roster, d), data.schedule), out: rosterProjectedGames(opponent, gamesThrough, (d) => membersOn(rosters.out.input.roster, d), data.schedule) };
    return { me, opponent, gamesOf, board, partial, notes: coverageNotes(board, partial, (id, team) => (resolve(id)?.positions.every((p) => p === 'G') ? goalieOf(nhlOf(id)) : skaterRate(id, team)) !== undefined, (id) => resolve(id)?.name ?? id), mine: playerContributions(me, gamesThrough, state.scoring.skater), theirs: playerContributions(opponent, gamesThrough, state.scoring.skater) };
  }, [loaded, edits, own, rosters, gamesThrough, meDays, oppDays, state.scoring, logs, rate.basis, rate.customDays, rate.from, rate.to]); // eslint-disable-line react-hooks/exhaustive-deps

  // While only a player's newly chosen timeframe is loading, the last figures of this simulation stay (marked as loading), so the page does not collapse behind his timeframe dialog.
  const last = useRef<{ sim: MatchupSim; calc: NonNullable<typeof calc> } | null>(null);
  if (calc) last.current = { sim, calc };
  const shown = calc ?? (matchupLoaded && last.current?.sim === sim ? last.current.calc : null);

  const oppName = sim.opponentName?.trim() || 'Opponent';

  // The skater whose projected games are open, with the scenario instance they were opened from: every edit is sent with that owner, and the view closes if the working matchup becomes another one.
  const owner = matchupOwner(state.matchup);
  const [editing, setEditing] = useState<{ owner: string; id: string; side: 'in' | 'out'; scrollY: number } | null>(null);
  const editor = editing && editing.owner === owner ? editing : null;
  const returning = useRef<typeof editing>(null);
  const ownerNow = () => {
    if (owner) return owner;
    const draft = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    dispatch({ type: 'matchupDraft', id: draft }); // an unsaved matchup gets its own identity first
    return matchupOwner({ draftId: draft })!;
  };
  const openProjections = (id: string, side: 'in' | 'out') => setEditing({ owner: ownerNow(), id, side, scrollY: window.scrollY });
  // The skater whose production timeframe is open, under the same ownership rule.
  const [timing, setTiming] = useState<{ owner: string; id: string; side: 'in' | 'out' } | null>(null);
  const timeframe = timing && timing.owner === owner ? timing : null;
  useEffect(() => {
    if (timing && !timeframe) setTiming(null);
  }, [timing, timeframe]);
  const teamOf = (side: 'in' | 'out') => (side === 'in' ? 'me' : 'opponent') as 'me' | 'opponent';
  const closeTimeframe = () => {
    if (!timeframe) return;
    setTiming(null);
    [...document.querySelectorAll<HTMLElement>(`#mp-breakdown .pp-${timeframe.side} [data-timeframe]`)].find((e) => e.dataset.timeframe === timeframe.id)?.focus({ preventScroll: true });
  };
  const setTimeframe = (next: SavedRate | null) => timeframe && dispatch({ type: 'matchupSetPlayerRate', owner: timeframe.owner, team: teamOf(timeframe.side), playerId: timeframe.id, rate: next });
  useEffect(() => {
    if (editing && !editor) setEditing(null);
  }, [editing, editor]);
  useEffect(() => {
    const from = returning.current;
    if (editor || !from) return;
    returning.current = null;
    if (document.scrollingElement) document.scrollingElement.scrollTop = from.scrollY;
    [...document.querySelectorAll<HTMLElement>(`#mp-breakdown .pp-${from.side} [data-projections]`)].find((e) => e.dataset.projections === from.id)?.focus({ preventScroll: true });
  }, [editor]);
  if (editor) {
    const pl = resolve(editor.id);
    const saved = state.matchup.scenarioId ? state.matchupScenarios.find((x) => x.id === state.matchup.scenarioId)?.name : undefined;
    return (
      <div className="stack mp-results">
        <MatchupProjections
          key={`${editor.owner}|${editor.side}|${editor.id}`}
          player={pl?.name ?? editor.id}
          context={`${pl ? `${pl.positions.join('/')}, ${pl.team} · ` : ''}${editor.side === 'in' ? `You vs ${oppName}` : `${oppName} vs You`}`}
          scenario={`${formatRange(sim.period.start, sim.period.end)} · ${saved ?? 'Unsaved matchup'}`}
          games={calc && projectedGames(editor.side === 'in' ? calc.me : calc.opponent, editor.id, calc.gamesOf[editor.side].get(editor.id) ?? [])}
          opponentOf={(g) => (pl && teamOnDate(pl, g.date) === g.game.away ? `@ ${g.game.home}` : `vs ${g.game.away}`)}
          onSave={(gameId, category, value) => {
            // One save can write more than one value: lowering Goals also lowers the game's GWG and hat tricks that no longer fit.
            const writes = calc ? projectionWrites(editor.side === 'in' ? calc.me : calc.opponent, editor.id, gameId, category, value) : [];
            for (const w of writes) dispatch({ type: 'matchupSetProjection', owner: editor.owner, playerId: editor.id, gameId, ...w });
          }}
          onResetAll={hasProjectionEdits(edits) ? () => dispatch({ type: 'matchupResetProjections', owner: editor.owner }) : null}
          onBack={() => {
            returning.current = editor;
            setEditing(null);
          }}
        />
      </div>
    );
  }
  return (
    <div className="stack trade-lab tl-results mp-results">
      {periodBar}
      <section className="tl-top">
        <div className="tl-top-head">
          <h2>Matchup Projections</h2>
          {newButton}
        </div>
        {nav}
        <div className="small muted" role="note">For accurate matchup projections, set both teams’ lineups for every day of the matchup, including past days.</div>
        {blocked && <div className="notice small" role="status">{blocked} These are the previous results.</div>}
        {pending && (
          <div className="tl-pending" role="status">
            <span>Your inputs have changed since this simulation. These are the previous results.</span>
            <button className="btn small primary" disabled={!canSimulate} onClick={onSimulateAgain}>Simulate Again</button>
          </div>
        )}
        <section className="tcs-section">
          <div className="tl-card-head">
            <h3>Projected Production Rate</h3>
            <ProductionControls rate={rate} onBasis={(basis) => setChoice({ ...choice, basis })} onCustomDays={(customDays) => setChoice({ ...choice, customDays })} onRange={(from, to) => setChoice({ ...choice, from, to })} />
          </div>
          <div className="tl-card-head">
            <h3>Projected Production</h3>
          </div>
          {!shown ? (
            <div className="small muted pp-note" role="status">Loading player statistics…</div>
          ) : shown.board.summary.columns.length === 0 ? (
            <div className="small muted pp-note">No skater scoring categories apply.</div>
          ) : (
            <>
              <CategoryTable first="in" summary={shown.board.summary} out={<span className="tcs-name">{oppName}</span>} incoming={<span className="tcs-name">You</span>} partial={shown.partial} reference={shown.board.goalies.length > 0 ? goalieColumns(shown.board) : []} sideNames={{ in: 'You', out: oppName }} onPick={pick} pickedId={picked ?? undefined} notProjected={shown.board.record.notProjected} />
              <div className="small muted mp-hint" role={calc ? undefined : 'status'}>{calc ? 'Select a category or a number to see how it is calculated.' : 'Loading player statistics…'}{calc && calc.board.record.notProjected > 0 && ' NP = not projected.'}</div>
              {shown.notes.missing && <div className="small muted pp-note pp-missing" role="note"><em>{shown.notes.missing}</em></div>}
              {shown.board.goalies.length > 0 && (
                <div className="small muted pp-note" role="note" data-goalie-note>
                  <span aria-hidden="true">* </span>{shown.board.goalieBasis === 'matchup' ? GOALIE_NOTE_MATCHUP : GOALIE_NOTE_REFERENCE}
                </div>
              )}
              {shown.notes.incomplete && (
                <div className="small muted pp-note" role="note" data-incomplete-note>
                  <span aria-hidden="true">** </span>{INCOMPLETE_NOTE}
                </div>
              )}
              {shown.notes.other.map((n) => (
                <div key={n} className="small muted pp-note" role="note">{n}</div>
              ))}
            </>
          )}
        </section>

        {shown && shown.board.skaters.length > 0 && <Breakdown board={shown.board} mine={shown.mine} theirs={shown.theirs} oppName={oppName} periodName={sim.period.name} picked={picked} target={target} onLeave={(key) => setTarget((t) => (t && breakdownKey(t.id, t.side) === key ? null : t))} gamesOf={shown.gamesOf} hasEdit={(id, kind) => !!edits && projectedGames(kind === 'in' ? shown.me : shown.opponent, id, shown.gamesOf[kind].get(id) ?? []).some((g) => g.categories.some((c) => c.edited !== undefined))} onOpenPlayer={openProjections} timeframeOf={(id, kind) => ({ own: !!ownOf(id, teamOf(kind)), label: timeframeLabel(ownOf(id, teamOf(kind)) ? playerRates.infoOf(ownOf(id, teamOf(kind))!) : rate) })} onOpenTimeframe={(id, side) => setTiming({ owner: ownerNow(), id, side })} sectionRef={breakdown} words={basisWords(rate.basis, rate.customDays)} />}
      </section>
      {timeframe && (() => {
        const mine = ownOf(timeframe.id, teamOf(timeframe.side));
        return (
          <PlayerTimeframe
            key={`${timeframe.owner}|${timeframe.side}|${timeframe.id}`}
            name={resolve(timeframe.id)?.name ?? timeframe.id}
            rate={mine ? playerRates.infoOf(mine) : rate}
            own={!!mine}
            matchup={timeframeLabel(rate)}
            hasRate={skaterRate(timeframe.id, teamOf(timeframe.side)) !== undefined}
            // An inheriting player's choice starts from the matchup's day count and dates, exactly as if he had been switched there.
            onChange={(part) => setTimeframe({ ...(mine ?? { ...choice, basis: rate.basis }), ...part })}
            onInherit={() => setTimeframe(null)}
            onClose={closeTimeframe}
          />
        );
      })()}
    </div>
  );
}

export { GOALIE_NOTE_MATCHUP, GOALIE_NOTE_REFERENCE };
export const INCOMPLETE_NOTE = 'Projection is incomplete because one or more rostered players have no statistics for the selected production-rate period. Available player statistics are included; missing statistics are not counted as zero.';

/** The selected production basis in words ("last season", "the last 30 days"). */
const basisWords = (basis: RateBasis, customDays: number) => (basis === 'season' ? 'this season' : basis === 'last-season' ? 'last season' : basis === 'days' ? `the last ${customDays} ${customDays === 1 ? 'day' : 'days'}` : 'the custom range');

/**
 * What the data does not cover, in words, in the order they sit under the scoreboard. `missing`: the italic explanation of players without games in the selected production-rate period (named;
 * it is about projections, so actual statistics from elapsed days are not implied to be excluded); `incomplete`: whether any value carries `**`; `other`: unavailable data and n/a categories.
 * Players left out of a category are never counted as zero: the totals are the players the data covers and the comparison uses them. A category no player has data for is n/a.
 */
function coverageNotes(
  board: Scoreboard, partial: { out: ReadonlySet<string>; in: ReadonlySet<string> },
  hasRate: (id: string, team: 'me' | 'opponent') => boolean, nameOf: (id: string) => string,
): { missing: string | null; incomplete: boolean; other: string[] } {
  const other: string[] = [];
  const skaterIds = new Set<string>();
  for (const r of board.skaters) for (const id of [...r.me.missing, ...r.opponent.missing]) skaterIds.add(id);
  const goalieIds = new Set<string>();
  for (const g of board.goalies) for (const id of [...g.me.missing, ...g.opponent.missing]) goalieIds.add(id);
  // A goalie's numbers come from the production basis only before any matchup day is played; afterwards a gap is unavailable game data, not a basis with no games.
  const rows = [...board.skaters, ...(board.goalieBasis === 'reference' ? board.goalies : [])];
  const noGamesIds = new Set(rows.flatMap((r) => (['me', 'opponent'] as const).flatMap((t) => r[t].missing.filter((id) => !hasRate(id, t)))));
  const noGames = [...noGamesIds].map(nameOf);
  const noData = [...new Set([...skaterIds, ...goalieIds])].filter((id) => !noGamesIds.has(id)).map(nameOf);
  const missing = noGames.length > 0 ? `Players without games during the selected historical production-rate period (${noGames.join(', ')}) are excluded from projections, not counted as zero.` : null;
  if (noData.length > 0) other.push(`${noData.join(', ')}: some statistics are unavailable, so those figures are left out, not counted as zero.`);
  const none = board.skaters.filter((r) => r.me.final === null || r.opponent.final === null);
  if (none.length > 0) other.push(`n/a: no ${none.map((r) => r.label).join(', ')} statistics are available for the selected production-rate period.`);
  const incomplete = partial.out.size > 0 || partial.in.size > 0 || (board.goalieBasis === 'reference' && board.goalies.some((g) => (g.me.missing.length > 0 && g.me.value !== null) || (g.opponent.missing.length > 0 && g.opponent.value !== null)));
  return { missing, incomplete, other };
}

/**
 * Goalie categories as extra columns of the main scoreboard table: the numbers behind them for both teams, for reference only (no winner, no bold, no difference, never in the record). They are
 * the goalies' own statistics under the chosen basis, never a projection of starts: SV% and GAA combine the goalies' saves / shots against and goals against / time on ice; every other category is
 * a rate per goalie game played.
 */
function goalieColumns(board: Scoreboard): ReferenceColumn[] {
  // `**` explains a gap in the selected production-rate period, so only the reference basis carries it; a goalie whose matchup game data is unavailable is named in the note instead.
  return goalieReferenceColumns(board.goalies, board.goalieBasis === 'reference');
}

/** A place in the Category Breakdown: a category's calculation for one team (by side, never by its value), or for both. */
interface BreakdownTarget { id: string; side?: 'in' | 'out' }
const breakdownKey = (id: string, side?: 'in' | 'out') => (side ? `${side}:${id}` : id);

/** One skater's calculation in a category: what he did in the lineup so far, plus his rate times the lineup games still to play. */
function calcText(id: string, kind: 'count' | 'average', c: CategoryShare | undefined, p: PlayerContribution): string {
  if (!c || c.final === null) return 'n/a';
  if (kind === 'average') return `${fmt(id, kind, c.final)} per game`;
  const f = (x: number | null) => fmt(id, kind, x);
  if (p.remainingGames === 0) return f(c.toDate);
  if (c.edited) {
    // Edited games count their own values; the rest keep the rate.
    const rest = c.rate === null ? 0 : p.remainingGames - c.edited.games;
    const parts = [...(p.actualGames === 0 && c.toDate === 0 ? [] : [f(c.toDate)]), ...(rest > 0 ? [`${formatValue(id, c.rate!, 'rate')} × ${rest}`] : []), formatValue(id, c.edited.sum, 'rate')];
    return parts.length === 1 ? f(c.final) : `${parts.join(' + ')} = ${f(c.final)}`;
  }
  if (c.rate === null || c.remaining === null) return 'n/a';
  const part = `${formatValue(id, c.rate, 'rate')} × ${p.remainingGames}`;
  return p.actualGames === 0 && c.toDate === 0 ? `${part} = ${f(c.final)}` : `${f(c.toDate)} + ${part} = ${f(c.final)}`;
}

const gamesText = (p: PlayerContribution) => [p.actualGames ? `${p.actualGames} played` : '', p.remainingGames ? `${p.remainingGames} to play` : ''].filter(Boolean).join(', ');

/** One goalie's calculation in a goalie category, from the same totals and the same `goalieParts` the scoreboard value is built from, in the scoreboard's own units. */
function goalieCalc(g: Scoreboard['goalies'][number], line: GoalieLine, basis: 'matchup' | 'reference', words: string): { text: string; muted: boolean } {
  const s = line.sample;
  const parts = goalieParts(g.id, s);
  if (!s) return { text: basis === 'matchup' ? 'Game data unavailable' : `No games in ${words}`, muted: true };
  if (!parts) return { text: 'n/a: a statistic is missing', muted: true };
  if (basis === 'matchup' && s.gp === 0) return { text: 'Did not play (0 GP)', muted: true };
  const n = (x: number) => x.toLocaleString('en-US');
  if (g.id === 'svpct') return { text: parts.den > 0 ? `${n(parts.num)} saves ÷ ${n(parts.den)} shots against = ${(parts.num / parts.den).toFixed(3)}` : 'No shots against', muted: parts.den === 0 };
  if (g.id === 'gaa') return { text: parts.den > 0 ? `${n(s.ga!)} goals against × 3,600 ÷ ${n(parts.den)} s on ice = ${(parts.num / parts.den).toFixed(2)}` : 'No time on ice', muted: parts.den === 0 };
  if (g.unit === 'total') return { text: `${g.title}: ${n(parts.num)}`, muted: false }; // an actual accumulated count: the sum, not a rate
  return { text: parts.den > 0 ? `${g.title}: ${n(parts.num)} ÷ ${n(parts.den)} GP = ${goalieText(g, parts.num / parts.den)} per game` : 'No games played', muted: parts.den === 0 };
}

/**
 * Category Breakdown: each team's players in the category picked on the scoreboard (the first one until then). Skater categories show his actual to-date part plus his rate times the lineup
 * games still to play. Goalie categories are not projected: they show each goalie's actual totals and the combined numerator and denominator behind the team's value.
 */
function Breakdown({ board, mine, theirs, oppName, periodName, picked, target, onLeave, gamesOf, hasEdit, onOpenPlayer, timeframeOf, onOpenTimeframe, sectionRef, words }: { board: Scoreboard; mine: PlayerContribution[]; theirs: PlayerContribution[]; oppName: string; periodName: string; picked: string | null; /** The part to outline, and the focus leaving it. */ target: BreakdownTarget | null; onLeave: (key: string) => void; /** Every rostered skater's projected games, by side. */ gamesOf: Record<'in' | 'out', ReadonlyMap<string, readonly RosterGame[]>>; hasEdit: (id: string, kind: 'in' | 'out') => boolean; /** Opens the skater's projected games (PP-001); a name still opens his Player Card. */ onOpenPlayer: (id: string, side: 'in' | 'out') => void; /** A skater's production timeframe: in words, and whether it is his own. */ timeframeOf: (id: string, side: 'in' | 'out') => { own: boolean; label: string }; onOpenTimeframe: (id: string, side: 'in' | 'out') => void; sectionRef: React.MutableRefObject<HTMLElement | null>; words: string }) {
  const { resolve } = useApp();
  const goalie = picked?.startsWith('goalie:') ? board.goalies.find((g) => `goalie:${g.id}` === picked) : undefined;
  const row = goalie ? undefined : board.skaters.find((r) => r.id === picked) ?? board.skaters[0]!;
  const col = row ? board.summary.columns.find((c) => c.id === row.id) : undefined;
  /** Makes the category's row (both teams) or one team's box a place a scoreboard selection can lead to. */
  const place = (id: string, title: string, side?: 'in' | 'out') => ({
    'data-breakdown': breakdownKey(id, side), role: 'group', tabIndex: -1,
    // The window losing focus also blurs, with the element still active: that is not leaving it.
    onBlur: (e: React.FocusEvent) => { if (document.activeElement !== e.currentTarget) onLeave(breakdownKey(id, side)); },
    'aria-label': side ? `${title}: ${side === 'in' ? 'You' : oppName}` : title,
  });
  const lit = (id: string, side?: 'in' | 'out') => (target && target.id === id && target.side === side ? ' mp-target' : '');
  const tools = (id: string, name: string, kind: 'in' | 'out') => {
    const t = timeframeOf(id, kind);
    return <PlayerTools id={id} name={name} timeframe={t.label} own={t.own} onTimeframe={() => onOpenTimeframe(id, kind)} onEdit={() => onOpenPlayer(id, kind)} />;
  };
  const side = (label: string, kind: 'in' | 'out', team: TeamCategory, list: PlayerContribution[]) => {
    const r = row!;
    const lines = byContribution(list.filter((p) => p.categories[r.id]), r.id, (id) => resolve(id)?.name ?? id);
    // Rostered skaters with projected games but no lineup game in the matchup: listed so their projections can be edited, never counted.
    const listed = new Set(lines.map((p) => p.id));
    const others = [...gamesOf[kind]].filter(([id]) => !listed.has(id)).map(([id, games]) => ({ id, games, name: resolve(id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    return (
      <div className={`pp-side pp-${kind}${lit(r.id, kind)}`} {...place(r.id, r.title, kind)}>
        <div className="pp-total">
          <span className="pp-side-label">{label}</span>
          <b>{team.final === null ? <span className="muted">n/a</span> : fmt(r.id, r.kind, team.final)}</b>
        </div>
        {lines.length === 0 ? (
          <div className="small muted">No one in the lineup</div>
        ) : (
          <ul className="pp-lines">
            {lines.map((p) => {
              const pl = resolve(p.id);
              return (
                <li key={p.id} className={`pp-line${gamesOf[kind].has(p.id) ? ' mp-skater' : ''}`}>
                  <span className="pp-name">
                    <PlayerName nhlId={pl?.nhlId} name={pl?.name ?? p.id} team={kind === 'in' ? 'me' : 'opponent'} readOnly /> <span className="small muted">{gamesText(p)}</span>
                  </span>
                  <span className={`pp-calc${p.categories[r.id]!.final === null ? ' muted' : ''}${p.categories[r.id]!.edited ? ' mp-edited' : ''}`}>
                    {calcText(r.id, r.kind, p.categories[r.id], p)}
                  </span>
                  {gamesOf[kind].has(p.id) && tools(p.id, pl?.name ?? p.id, kind)}
                </li>
              );
            })}
          </ul>
        )}
        {others.length > 0 && (
          <div className="mp-off">
            <div className="small muted mp-off-head">Not in the lineup, not counted</div>
            <ul className="pp-lines">
              {others.map((o) => (
                <li key={o.id} className="pp-line mp-skater">
                  <span className="pp-name">
                    <PlayerName nhlId={resolve(o.id)?.nhlId} name={o.name} team={kind === 'in' ? 'me' : 'opponent'} readOnly /> <span className="small muted">{o.games.length} to play</span>
                  </span>
                  <span className={`pp-calc${hasEdit(o.id, kind) ? ' mp-edited' : ''}`}>
                    {o.games.some((g) => g.spot === 'ir') ? 'IR' : 'Bench'}
                  </span>
                  {tools(o.id, o.name, kind)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };
  const goalieSide = (g: Scoreboard['goalies'][number], label: string, kind: 'in' | 'out') => {
    const value = kind === 'in' ? g.me : g.opponent;
    const lines = kind === 'in' ? board.goalieLines.me : board.goalieLines.opponent;
    const nums = lines.map((l) => goalieParts(g.id, l.sample)).filter((x): x is { num: number; den: number } => x !== null);
    const sum = nums.reduce((t, x) => ({ num: t.num + x.num, den: t.den + x.den }), { num: 0, den: 0 });
    return (
      <div className={`pp-side pp-${kind}${lit(`goalie:${g.id}`, kind)}`} {...place(`goalie:${g.id}`, g.title, kind)}>
        <div className="pp-total">
          <span className="pp-side-label">{label}</span>
          <b>{value.value === null ? <span className="muted">n/a</span> : goalieText(g, value.value)}</b>
        </div>
        {lines.length === 0 ? (
          <div className="small muted">{board.goalieBasis === 'matchup' ? 'No goalie was in the lineup for a game on the days already played' : 'No goalie in the lineup'}</div>
        ) : (
          <ul className="pp-lines">
            {lines.map((l) => {
              const pl = resolve(l.id);
              const c = goalieCalc(g, l, board.goalieBasis, words);
              return (
                <li key={l.id} className="pp-line">
                  <span className="pp-name">
                    <PlayerName nhlId={pl?.nhlId} name={pl?.name ?? l.id} team={kind === 'in' ? 'me' : 'opponent'} readOnly /> {l.sample && <span className="small muted">{l.sample.gp} GP</span>}
                  </span>
                  <span className={`pp-calc${c.muted ? ' muted' : ''}`}>{c.text}</span>
                </li>
              );
            })}
            {nums.length > 1 && (g.unit === 'total' ? true : sum.den > 0) && (
              <li className="pp-line pp-combined">
                <span className="pp-name small muted">Combined</span>
                <span className="pp-calc">
                  {g.unit === 'total'
                    ? `${nums.map((x) => x.num.toLocaleString('en-US')).join(' + ')} = ${sum.num.toLocaleString('en-US')}`
                    : `${sum.num.toLocaleString('en-US')} ÷ ${sum.den.toLocaleString('en-US')}${g.unit === 'perGame' ? ' GP' : ''} = ${goalieText(g, sum.num / sum.den)}`}
                </span>
              </li>
            )}
          </ul>
        )}
      </div>
    );
  };
  return (
    <section className="tl-card tl-production" ref={sectionRef} id="mp-breakdown">
      <div className="tl-card-head">
        <h3>Category Breakdown</h3>
      </div>
      {goalie ? (
        <>
          <div className="small muted impact-basis mp-basis">
            {board.goalieBasis === 'matchup'
              ? `Actual statistics the goalies accumulated on the matchup days already played${board.gamesThrough ? ` (through ${formatShort(board.gamesThrough)})` : ''}. Not projected: nothing after those days is counted.`
              : `Actual statistics under the selected production basis (${words}), for reference: no day of ${periodName} has been played. Not projected.`}
          </div>
          <div className={`pp-row${lit(`goalie:${goalie.id}`)}`} data-cat={goalie.label} {...place(`goalie:${goalie.id}`, goalie.title)}>
            <div className="pp-head">
              <span className="pp-cat">{goalie.title}*</span>
              <span className="pp-net pp-np muted">Not projected</span>
            </div>
            <div className="pp-sides mp-bd-sides">
              {goalieSide(goalie, 'You', 'in')}
              {goalieSide(goalie, oppName, 'out')}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="small muted impact-basis mp-basis">Counts only the games each skater is in the selected lineup for ({periodName}).</div>
          <div className={`pp-row${lit(row!.id)}`} data-cat={row!.label} {...place(row!.id, row!.title)}>
            <div className="pp-head">
              <span className="pp-cat">{row!.title}</span>
              <span className="pp-net">{col?.delta ? <span className={toneClass(col.delta.tone)}>{col.delta.text}</span> : <span className="muted">n/a</span>}</span>
            </div>
            <div className="pp-sides mp-bd-sides">
              {side('You', 'in', row!.me, mine)}
              {side(oppName, 'out', row!.opponent, theirs)}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
