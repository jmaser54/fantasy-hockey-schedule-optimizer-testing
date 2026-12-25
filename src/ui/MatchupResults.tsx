/**
 * Matchup Planner results (2026-12-10): the simulated matchup in Trade Lab's results form. The top is Trade Lab's category comparison (the same table, controls and look); below it the goalies,
 * and a Projection Breakdown that shows each skater's own share of a category from the games he is actually in the lineup for. Everything is calculated from the saved simulation
 * (`state.matchup.sim`: the exact lineups of both teams), never from the inputs being edited, so the page stays the simulated result until the user simulates again.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatRange, formatShort } from '../domain/dates.ts';
import { simTeamDays } from '../domain/matchupSim.ts';
import { buildScoreboard, byContribution, goalieParts, playerContributions, projectedGames, projectionWrites, withChanges, rosterProjectedGames, type CategoryShare, type GoalieLine, type PlayerContribution, type RosterGame, type Scoreboard, type TeamCategory, type TeamScoreInput } from '../domain/matchupScore.ts';
import { membersOn, type TeamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { CUSTOM_DAYS_DEFAULT, type RateBasis } from '../domain/productionRate.ts';
import { teamOnDate } from '../domain/schedule.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import { displayTeamName } from '../state/appState.ts';
import { hasProjectionEdits, matchupOwner, projectionEdit } from '../state/projectionEdits.ts';
import { playerRate } from '../state/playerRates.ts';
import type { MatchupSim } from '../state/simSnapshot.ts';
import { useApp } from './context.ts';
import { PlayerName } from './PlayerCard.tsx';
import { goalieText, goalieReferenceColumns, GOALIE_NOTE_MATCHUP, GOALIE_NOTE_REFERENCE } from './goalieReference.tsx';
import { buildTeamModel } from './matchupScope.ts';
import { MatchupProjections } from './MatchupProjections.tsx';
import { CategoryTable, ProductionControls, type RateChoice, type ReferenceColumn } from './TradeImpact.tsx';
import { useGameLogs } from './gameLogs.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { PlayerAdjustments, type AdjustedPlayer } from './PlayerAdjustments.tsx';
import type { LeaveGuard } from './useLeaveGuard.ts';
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
  /** The app's check before leaving a page with unsaved changes. */
  leaveGuard?: LeaveGuard;
}

export function MatchupResults({ sim, pending, canSimulate, blocked, onSimulateAgain, nav, newButton, periodBar, rateChoice, onRateChoice, leaveGuard }: MatchupResultsProps) {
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
  // Where the last selection leads: one team's calculation (a number) or both (a label). It is scrolled to and focused, with no outline (owner 2026-12-24).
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

  // While only a player's newly chosen timeframe is loading, the last figures of this simulation stay (marked as loading), so the page does not collapse.
  const last = useRef<{ sim: MatchupSim; calc: NonNullable<typeof calc> } | null>(null);
  if (calc) last.current = { sim, calc };
  const shown = calc ?? (matchupLoaded && last.current?.sim === sim ? last.current.calc : null);

  // The user's team as Teams names it (2026-12-24): the saved name, else "My Team".
  const myName = displayTeamName(state);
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
  // Individual Player Production Rates, opened under the same ownership rule.
  const [adjustingRaw, setAdjusting] = useState<{ owner: string; scrollY: number } | null>(null);
  const adjusting = adjustingRaw && adjustingRaw.owner === owner ? adjustingRaw : null;
  const adjusted = useRef<{ scrollY: number } | null>(null);
  const adjustBtn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (adjustingRaw && !adjusting) setAdjusting(null);
  }, [adjustingRaw, adjusting]);
  useEffect(() => {
    const from = adjusted.current;
    if (adjusting || !from) return;
    adjusted.current = null;
    if (document.scrollingElement) document.scrollingElement.scrollTop = from.scrollY;
    adjustBtn.current?.focus({ preventScroll: true });
  }, [adjusting]);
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
  if (adjusting) {
    // Everyone a timeframe can apply to, once a team: the working roster's skaters, plus anyone still in the simulated lineup or with a timeframe of his own.
    const skaters = (team: 'me' | 'opponent', roster: readonly { id: string }[], days: TeamDay[]): AdjustedPlayer[] =>
      [...new Set([...roster.map((p) => p.id), ...days.flatMap((d) => d.result.seats.flatMap((x) => (x.playerId ? [x.playerId] : []))), ...Object.keys(own?.[team] ?? {})])]
        .filter((id) => resolve(id) && isSkater(id))
        .map((id) => ({ id, nhlId: nhlOf(id), name: resolve(id)!.name, saved: ownOf(id, team) }));
    return (
      <div className="stack mp-results">
        <PlayerAdjustments
          key={adjusting.owner}
          teams={[
            { side: 'in', label: myName, players: skaters('me', rosters.in.players, meDays) },
            { side: 'out', label: oppName, players: skaters('opponent', rosters.out.players, oppDays) },
          ]}
          matchup={{ ...choice, basis: rate.basis }}
          bases={rate.bases}
          infoOf={playerRates.infoOf}
          onSave={(changes) => {
            for (const c of changes) dispatch({ type: 'matchupSetPlayerRate', owner: adjusting.owner, team: c.side === 'in' ? 'me' : 'opponent', playerId: c.id, rate: c.rate });
          }}
          onBack={() => {
            adjusted.current = adjusting;
            setAdjusting(null);
          }}
          leaveGuard={leaveGuard}
        />
      </div>
    );
  }
  if (editor) {
    const pl = resolve(editor.id);
    const team = calc && (editor.side === 'in' ? calc.me : calc.opponent);
    const his = calc?.gamesOf[editor.side].get(editor.id) ?? [];
    const saved = state.matchup.scenarioId ? state.matchupScenarios.find((x) => x.id === state.matchup.scenarioId)?.name : undefined;
    return (
      <div className="stack mp-results">
        <MatchupProjections
          key={`${editor.owner}|${editor.side}|${editor.id}`}
          player={pl?.name ?? editor.id}
          context={`${pl ? `${pl.positions.join('/')}, ${pl.team} · ` : ''}${editor.side === 'in' ? `You vs ${oppName}` : `${oppName} vs You`}`}
          scenario={`${formatRange(sim.period.start, sim.period.end)} · ${saved ?? 'Unsaved matchup'}`}
          games={calc && projectedGames(team!, editor.id, his)}
          preview={(changes) => projectedGames(withChanges(team!, editor.id, changes), editor.id, his)}
          opponentOf={(g) => (pl && teamOnDate(pl, g.date) === g.game.away ? `@ ${g.game.home}` : `vs ${g.game.away}`)}
          onSave={(changes) => {
            // A game can write more than was typed: lowering Goals also lowers its GWG and hat tricks that no longer fit.
            for (const [gameId, values] of Object.entries(changes)) for (const w of projectionWrites(team!, editor.id, gameId, values)) dispatch({ type: 'matchupSetProjection', owner: editor.owner, playerId: editor.id, gameId, ...w });
          }}
          onReset={edits?.[editor.id] && hasProjectionEdits({ [editor.id]: edits[editor.id]! }) ? () => dispatch({ type: 'matchupResetProjections', owner: editor.owner, playerId: editor.id }) : null}
          leaveGuard={leaveGuard}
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
        <MatchupResets
          onRates={owner && own ? () => dispatch({ type: 'matchupResetPlayerRates', owner }) : null}
          onStats={owner && hasProjectionEdits(edits) ? () => dispatch({ type: 'matchupResetProjections', owner }) : null}
        />
        <section className="tcs-section">
          <div className="tl-card-head">
            <h3>Projected Production Rate</h3>
            <div className="mp-rate">
              <ProductionControls rate={rate} onBasis={(basis) => setChoice({ ...choice, basis })} onCustomDays={(customDays) => setChoice({ ...choice, customDays })} onRange={(from, to) => setChoice({ ...choice, from, to })} />
              <button ref={adjustBtn} type="button" className="btn mp-adjust mp-soft" onClick={() => setAdjusting({ owner: ownerNow(), scrollY: window.scrollY })}>Set Player Production Rates</button>
            </div>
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

        {shown && shown.board.skaters.length > 0 && <Breakdown board={shown.board} mine={shown.mine} theirs={shown.theirs} myName={myName} oppName={oppName} periodName={sim.period.name} picked={picked} gamesOf={shown.gamesOf} onOpenPlayer={openProjections} sectionRef={breakdown} words={basisWords(rate.basis, rate.customDays)} />}
      </section>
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

/** The pencil at the far right of a skater's row: the only way into his projected games (Player Stat Corrections, PP-001). */
function EditButton({ id, name, onEdit }: { id: string; name: string; onEdit: () => void }) {
  const label = `Edit Projections for ${name}`;
  return (
    <span className="mp-tools">
      <button type="button" className="mp-open" data-projections={id} aria-label={label} title={label} onClick={onEdit}>
        <svg viewBox="2.5 2.5 19 19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-4.5L16 4.5a2.1 2.1 0 013 0l.5.5a2.1 2.1 0 010 3L8.5 19 4 20zM14 6.5l3.5 3.5" /></svg>
      </button>
    </span>
  );
}

/**
 * The two resets of the whole matchup, both teams, in one row above the production rate (owner 2026-12-26). Independent: one clears every player's own timeframe, the other every manual stat adjustment,
 * and neither touches anything else. Each asks first; a handler is null while there is nothing to reset. One player's own adjustments are reset on his page.
 */
function MatchupResets({ onRates, onStats }: { onRates: (() => void) | null; onStats: (() => void) | null }) {
  const [asking, setAsking] = useState<'rates' | 'stats' | null>(null);
  const row = useRef<HTMLDivElement | null>(null);
  const buttons = { rates: useRef<HTMLButtonElement | null>(null), stats: useRef<HTMLButtonElement | null>(null) };
  const ask = asking && {
    rates: { title: 'Reset Player Production Rates?', message: 'All individual player production rates will be reset to the overall Matchup production rate.', run: onRates },
    stats: { title: 'Reset All Manual Stat Adjustments?', message: 'All manual stat changes in this matchup will be cleared.', run: onStats },
  }[asking];
  const close = (to: HTMLElement | null) => {
    setAsking(null);
    to?.focus({ preventScroll: true });
  };
  // On a phone each label breaks before its last two words (`.mp-resets span`), so both stay readable side by side.
  return (
    <div ref={row} className="mp-resets" role="group" aria-label="Reset Matchup Adjustments" tabIndex={-1}>
      <button ref={buttons.rates} type="button" className="btn small mp-soft" aria-haspopup="dialog" disabled={!onRates} title={onRates ? undefined : 'Every player uses the matchup default'} onClick={() => setAsking('rates')}>Reset Player <span>Production Rates</span></button>
      <button ref={buttons.stats} type="button" className="btn small mp-soft" aria-haspopup="dialog" disabled={!onStats} title={onStats ? undefined : 'No manual stat adjustments in this matchup'} onClick={() => setAsking('stats')}>Reset All <span>Stat Adjustments</span></button>
      {ask && (
        <ConfirmDialog
          title={ask.title}
          message={ask.message}
          actions={[
            { label: 'Cancel', run: () => close(buttons[asking].current) },
            { label: 'Reset', look: 'danger', run: () => { ask.run?.(); close(row.current); } }, // the button is off once nothing is left to reset
          ]}
        />
      )}
    </div>
  );
}

/**
 * Category Breakdown: each team's players in the category picked on the scoreboard (the first one until then). Skater categories show his actual to-date part plus his rate times the lineup
 * games still to play. Goalie categories are not projected: they show each goalie's actual totals and the combined numerator and denominator behind the team's value.
 */
function Breakdown({ board, mine, theirs, myName, oppName, periodName, picked, gamesOf, onOpenPlayer, sectionRef, words }: { board: Scoreboard; mine: PlayerContribution[]; theirs: PlayerContribution[]; myName: string; oppName: string; periodName: string; picked: string | null; /** Every rostered skater's projected games, by side. */ gamesOf: Record<'in' | 'out', ReadonlyMap<string, readonly RosterGame[]>>; /** Opens the skater's projected games (PP-001); a name still opens his Player Card. */ onOpenPlayer: (id: string, side: 'in' | 'out') => void; sectionRef: React.MutableRefObject<HTMLElement | null>; words: string }) {
  const { resolve } = useApp();
  const goalie = picked?.startsWith('goalie:') ? board.goalies.find((g) => `goalie:${g.id}` === picked) : undefined;
  const row = goalie ? undefined : board.skaters.find((r) => r.id === picked) ?? board.skaters[0]!;
  const col = row ? board.summary.columns.find((c) => c.id === row.id) : undefined;
  /** Makes the category's row (both teams) or one team's box a place a scoreboard selection can lead to. */
  const place = (id: string, title: string, side?: 'in' | 'out') => ({
    'data-breakdown': breakdownKey(id, side), role: 'group', tabIndex: -1,
    'aria-label': side ? `${title}: ${side === 'in' ? myName : oppName}` : title,
  });
  const tools = (id: string, name: string, kind: 'in' | 'out') => <EditButton id={id} name={name} onEdit={() => onOpenPlayer(id, kind)} />;
  const side = (label: string, kind: 'in' | 'out', team: TeamCategory, list: PlayerContribution[]) => {
    const r = row!;
    const lines = byContribution(list.filter((p) => p.categories[r.id]), r.id, (id) => resolve(id)?.name ?? id);
    // Rostered skaters with projected games but no lineup game in the matchup: listed so their projections can be edited, never counted.
    const listed = new Set(lines.map((p) => p.id));
    const others = [...gamesOf[kind]].filter(([id]) => !listed.has(id)).map(([id, games]) => ({ id, games, name: resolve(id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    return (
      <div className={`pp-side pp-${kind}`} {...place(r.id, r.title, kind)}>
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
            <ul className="pp-lines">
              {others.map((o) => {
                const onIr = o.games.some((g) => g.spot === 'ir');
                return (
                  <li key={o.id} className="pp-line mp-skater">
                    <span className="pp-name">
                      <PlayerName nhlId={resolve(o.id)?.nhlId} name={o.name} team={kind === 'in' ? 'me' : 'opponent'} readOnly />{onIr && <span className="mp-ir" title="IR">[IR]</span>} <span className="small muted">{o.games.length} to play</span>
                    </span>
                    {!onIr && <span className="pp-calc">Bench</span>}
                    {tools(o.id, o.name, kind)}
                  </li>
                );
              })}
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
      <div className={`pp-side pp-${kind}`} {...place(`goalie:${g.id}`, g.title, kind)}>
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
          <div className="pp-row" data-cat={goalie.label} {...place(`goalie:${goalie.id}`, goalie.title)}>
            <div className="pp-head">
              <span className="pp-cat">{goalie.title}*</span>
              <span className="pp-net pp-np muted">Not projected</span>
            </div>
            <div className="pp-sides mp-bd-sides">
              {goalieSide(goalie, myName, 'in')}
              {goalieSide(goalie, oppName, 'out')}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="small muted impact-basis mp-basis">Counts only the games each skater is in the selected lineup for {periodName}.</div>
          <div className="pp-row" data-cat={row!.label} {...place(row!.id, row!.title)}>
            <div className="pp-head">
              <span className="pp-cat">{row!.title}</span>
              <span className="pp-net">{col?.delta ? <span className={toneClass(col.delta.tone)}>{col.delta.text}</span> : <span className="muted">n/a</span>}</span>
            </div>
            <div className="pp-sides mp-bd-sides">
              {side(myName, 'in', row!.me, mine)}
              {side(oppName, 'out', row!.opponent, theirs)}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
