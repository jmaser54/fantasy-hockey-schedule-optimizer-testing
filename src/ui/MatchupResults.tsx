/**
 * Matchup Planner results (2026-12-10): the simulated matchup in Trade Lab's results form. The top is Trade Lab's category comparison (the same table, controls and look); below it the goalies,
 * and a Projection Breakdown that shows each skater's own share of a category from the games he is actually in the lineup for. Everything is calculated from the saved simulation
 * (`state.matchup.sim`: the exact lineups of both teams), never from the inputs being edited, so the page stays the simulated result until the user simulates again.
 */
import { useMemo, useState } from 'react';
import { formatRange } from '../domain/dates.ts';
import { simTeamDays } from '../domain/matchupSim.ts';
import type { CategorySummary } from '../domain/tradeImpact.ts';
import { buildScoreboard, playerContributions, type CategoryShare, type PlayerContribution, type Scoreboard, type TeamCategory, type TeamScoreInput } from '../domain/matchupScore.ts';
import type { TeamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { CUSTOM_DAYS_DEFAULT, type RateBasis } from '../domain/productionRate.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import type { MatchupSim } from '../state/simSnapshot.ts';
import { useApp } from './context.ts';
import { PlayerName } from './PlayerCard.tsx';
import { ProductionControls, type RateChoice } from './TradeImpact.tsx';
import { useGameLogs } from './gameLogs.ts';
import { useRateInfo } from './useRateInfo.ts';

const fmt = (id: string, kind: 'count' | 'average', x: number | null, mode: 'rate' | 'total' = 'total') => (x === null ? 'n/a' : kind === 'average' ? formatValue(id, x, 'rate') : formatValue(id, x, mode));
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');

export interface MatchupResultsProps {
  sim: MatchupSim;
  /** The inputs have changed since this simulation: the page says so and offers to simulate again. */
  pending: boolean;
  canSimulate: boolean;
  onSimulateAgain: () => void;
  onEditRoster: () => void;
  onEditLineups: () => void;
  onNew: () => void;
}

export function MatchupResults({ sim, pending, canSimulate, onSimulateAgain, onEditRoster, onEditLineups, onNew }: MatchupResultsProps) {
  const { state, data, resolve } = useApp();
  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const meDays = useMemo(() => simTeamDays(sim.me, seats, data.schedule, resolve), [sim.me, seats, data.schedule, resolve]);
  const oppDays = useMemo(() => simTeamDays(sim.opponent, seats, data.schedule, resolve), [sim.opponent, seats, data.schedule, resolve]);
  const [choice, setChoice] = useState<RateChoice>({ basis: null, customDays: CUSTOM_DAYS_DEFAULT });

  // Everyone seated on any date needs a rate (skaters) or a game log (all, for what has happened, goalies included).
  const ids = useMemo(() => [...new Set([...meDays, ...oppDays].flatMap((d) => d.result.seats.flatMap((s) => (s.playerId ? [s.playerId] : []))))], [meDays, oppDays]);
  const nhlOf = (id: string) => resolve(id)?.nhlId;
  const nhlIds = ids.flatMap((id) => (nhlOf(id) !== undefined ? [nhlOf(id)!] : []));
  const { rate, rater, rateOf, goalieOf, isDefenseman, gamesThrough } = useRateInfo(choice, nhlIds);
  const logs = useGameLogs(nhlIds);
  const loaded = rater.ready && logs.ready && rate.ready;

  const input = (days: TeamDay[]): TeamScoreInput => ({
    days,
    logs: new Map(ids.map((id) => [id, nhlOf(id) !== undefined ? logs.logOf(nhlOf(id)!) : undefined])),
    rates: new Map(ids.map((id) => [id, rateOf(nhlOf(id))])),
    goalieRates: new Map(ids.map((id) => [id, goalieOf(nhlOf(id))])),
    isDefenseman: (id) => isDefenseman(nhlOf(id)),
    isGoalie: (id) => resolve(id)?.positions.every((p) => p === 'G') ?? false,
  });
  const calc = useMemo(() => {
    if (!loaded) return null;
    const me = input(meDays);
    const opponent = input(oppDays);
    const board = buildScoreboard({ gamesThrough, skaterCategories: state.scoring.skater, goalieCategories: state.scoring.goalie, me, opponent });
    const partial = {
      out: new Set(board.skaters.filter((r) => r.opponent.missing.length > 0 && r.opponent.final !== null).map((r) => r.id)),
      in: new Set(board.skaters.filter((r) => r.me.missing.length > 0 && r.me.final !== null).map((r) => r.id)),
    };
    return { board, partial, notes: coverageNotes(board, rate.basis, rate.customDays, (id) => (resolve(id)?.positions.every((p) => p === 'G') ? goalieOf(nhlOf(id)) : rateOf(nhlOf(id))) !== undefined, (id) => resolve(id)?.name ?? id), mine: playerContributions(me, gamesThrough, state.scoring.skater), theirs: playerContributions(opponent, gamesThrough, state.scoring.skater) };
  }, [loaded, gamesThrough, meDays, oppDays, state.scoring, logs, rate.basis, rate.customDays, rate.from, rate.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const oppName = sim.opponentName?.trim() || 'Opponent';
  return (
    <div className="stack trade-lab tl-results mp-results">
      <section className="tl-top">
        <div className="tl-top-head">
          <h2>Matchup Results</h2>
          <div className="tl-top-actions">
            <button className="btn small primary" onClick={onEditLineups}>Edit Lineups</button>
            <button className="btn small" onClick={onEditRoster}>Edit Roster</button>
            <button className="btn small ghost" onClick={onNew}>New Matchup</button>
          </div>
        </div>
        <p className="tl-lead">
          {sim.period.name} · {formatRange(sim.period.start, sim.period.end)} · You vs {oppName}
        </p>
        {pending && (
          <div className="tl-pending" role="status">
            <span>Your lineups or opponent have changed since this simulation. These are the previous results.</span>
            <button className="btn small primary" disabled={!canSimulate} onClick={onSimulateAgain}>Simulate Again</button>
          </div>
        )}
        <section className="tcs-section">
          <div className="tl-card-head">
            <h3>Projected Production</h3>
            <ProductionControls rate={rate} onBasis={(basis) => setChoice({ ...choice, basis })} onCustomDays={(customDays) => setChoice({ ...choice, customDays })} onRange={(from, to) => setChoice({ ...choice, from, to })} />
          </div>
          {!calc ? (
            <div className="small muted pp-note" role="status">Loading player statistics…</div>
          ) : calc.board.summary.columns.length === 0 ? (
            <div className="small muted pp-note">No skater scoring categories apply.</div>
          ) : (
            <>
              <MatchupBoard summary={calc.board.summary} oppName={oppName} partial={calc.partial} />
              {calc.notes.map((n) => (
                <div key={n} className="small muted pp-note" role="note">{n}</div>
              ))}
            </>
          )}
        </section>

        {calc && calc.board.goalies.length > 0 && <Goalies board={calc.board} oppName={oppName} />}
        {calc && calc.board.skaters.length > 0 && <Breakdown board={calc.board} mine={calc.mine} theirs={calc.theirs} oppName={oppName} periodName={sim.period.name} />}
      </section>
    </div>
  );
}

/**
 * The matchup's category scoreboard: one block per team with a row per category, side by side on a wide screen and stacked on a phone (no sideways scrolling, no cramped columns). It reads
 * Trade Lab's `categorySummary` (the same winners, deltas and record). A total marked * is incomplete (players the data does not cover are left out) and decides nothing.
 */
function MatchupBoard({ summary, oppName, partial }: { summary: CategorySummary; oppName: string; partial: { out: ReadonlySet<string>; in: ReadonlySet<string> } }) {
  const { wins, losses, ties } = summary.record;
  const recState = wins > losses ? 'good' : losses > wins ? 'bad' : 'even';
  const total = (id: string, v: number | null, bold: boolean, part: boolean) =>
    v === null ? <span className="muted">n/a</span> : part ? <span className="tcs-partial" title="Incomplete: some players have no data">{formatValue(id, v, 'total')}*</span> : bold ? <b>{formatValue(id, v, 'total')}</b> : <>{formatValue(id, v, 'total')}</>;
  const team = (side: 'out' | 'in', name: string) => (
    <section className={`pp-side pp-${side} mp-team`} data-side={side} aria-label={name}>
      <h4 className="pp-side-label">{name}</h4>
      <ul className="mp-team-rows">
        {summary.columns.map((c) => (
          <li key={c.id} data-cat={c.label} title={c.title}>
            <span className="mp-cat">{c.label}</span>
            <span className="mp-val">{total(c.id, side === 'out' ? c.out : c.incoming, c.winner === side, partial[side].has(c.id))}</span>
            {side === 'in' && (c.delta ? <span className={`mp-delta ${toneClass(c.delta.tone)}`} data-impact>{c.delta.text}</span> : <span className="mp-delta muted" data-impact>n/a</span>)}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="mp-board" role="region" aria-label="Projected Production">
      <div className="mp-board-top">
        <span className={`tcs-rec ${recState}`} data-record data-state={recState} aria-label={`Projected category record: ${wins} better, ${losses} worse, ${ties} unchanged`}>{wins}–{losses}–{ties}</span>
        <span className="small muted">your categories won–lost–tied</span>
      </div>
      <div className="mp-teams">
        {team('out', oppName)}
        {team('in', 'You')}
      </div>
    </div>
  );
}

/**
 * What the data does not cover, in words. Players left out of a category (no games under the chosen basis, or a night without game data) are never counted as zero: the totals above
 * are the players the data covers, marked *, and decide nothing. A category no player has data for is n/a.
 */
function coverageNotes(
  board: Scoreboard, basis: RateBasis, customDays: number,
  hasRate: (id: string) => boolean, nameOf: (id: string) => string,
): string[] {
  const notes: string[] = [];
  const where = basis === 'season' ? 'this season' : basis === 'last-season' ? `last season` : basis === 'days' ? `the last ${customDays} ${customDays === 1 ? 'day' : 'days'}` : 'that range';
  const ids = new Set<string>();
  for (const r of board.skaters) for (const id of [...r.me.missing, ...r.opponent.missing]) ids.add(id);
  for (const g of board.goalies) for (const id of [...g.me.missing, ...g.opponent.missing]) ids.add(id);
  const noGames = [...ids].filter((id) => !hasRate(id)).map(nameOf);
  const noData = [...ids].filter((id) => hasRate(id)).map(nameOf);
  if (noGames.length > 0) {
    notes.push(`${noGames.join(', ')} ${noGames.length === 1 ? 'has' : 'have'} no games in ${where}, so ${noGames.length === 1 ? 'that player’s' : 'those players’'} statistics are left out, not counted as zero.`);
  }
  if (noData.length > 0) notes.push(`${noData.join(', ')}: some statistics are unavailable, so those figures are left out, not counted as zero.`);
  const partial = board.skaters.filter((r) => (r.me.missing.length > 0 && r.me.final !== null) || (r.opponent.missing.length > 0 && r.opponent.final !== null));
  if (partial.length > 0) notes.push(`Totals marked * are incomplete (${partial.map((r) => r.label).join(', ')}): the comparison uses the players with data.`);
  const none = board.skaters.filter((r) => r.me.final === null || r.opponent.final === null);
  if (none.length > 0) notes.push(`n/a: no ${none.map((r) => r.label).join(', ')} statistics are available for ${basis === 'last-season' ? 'last season' : where}.`);
  return notes;
}

/**
 * Goalie categories: the numbers behind them for both teams, with the outcome Undetermined (no winner, no emphasis, not in the record). They are the goalies' own statistics under the
 * chosen basis, never a projection of starts: SV% and GAA combine the goalies' saves / shots against and goals against / time on ice; every other category is a rate per goalie game played.
 */
function Goalies({ board, oppName }: { board: Scoreboard; oppName: string }) {
  const val = (g: Scoreboard['goalies'][number], v: { value: number | null; missing: string[] }) => {
    if (v.value === null) return <span className="muted">n/a</span>;
    const text = g.id === 'svpct' ? v.value.toFixed(3) : g.id === 'gaa' ? v.value.toFixed(2) : `${v.value.toFixed(2)} / GP`;
    return <>{text}{v.missing.length > 0 ? '*' : ''}</>;
  };
  return (
    <section className="mp-goalie-cats" aria-label="Goalie categories">
      <h3>Goalie categories <span className="small">· Undetermined</span></h3>
      <table className="mp-goalie-table">
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">Category</span></th>
            <th scope="col" className="n">{oppName}</th>
            <th scope="col" className="n">You</th>
          </tr>
        </thead>
        <tbody>
          {board.goalies.map((g) => (
            <tr key={g.id} data-cat={g.label} data-outcome={g.outcome}>
              <th scope="row" title={g.title}>{g.label}</th>
              <td className="n" data-side="out">{val(g, g.opponent)}</td>
              <td className="n" data-side="in">{val(g, g.me)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">No winner is declared and these are not in the record. SV% and GAA combine the goalies’ saves, shots against, goals against and time on ice; the other categories are per game played (no goalie starts are projected).</p>
    </section>
  );
}

/** One skater's calculation in a category: what he did in the lineup so far, plus his rate times the lineup games still to play. */
function calcText(id: string, kind: 'count' | 'average', c: CategoryShare | undefined, p: PlayerContribution): string {
  if (!c || c.final === null) return 'n/a';
  if (kind === 'average') return `${fmt(id, kind, c.final)} per game`;
  const f = (x: number | null) => fmt(id, kind, x);
  if (p.remainingGames === 0) return f(c.toDate);
  if (c.rate === null || c.remaining === null) return 'n/a';
  const part = `${formatValue(id, c.rate, 'rate')} × ${p.remainingGames}`;
  return p.actualGames === 0 && c.toDate === 0 ? `${part} = ${f(c.final)}` : `${f(c.toDate)} + ${part} = ${f(c.final)}`;
}

const gamesText = (p: PlayerContribution) => [p.actualGames ? `${p.actualGames} played` : '', p.remainingGames ? `${p.remainingGames} to play` : ''].filter(Boolean).join(', ');

/** Projection Breakdown: pick a category, then see each team's players in it, highest first, with the games they are actually in the lineup for. */
function Breakdown({ board, mine, theirs, oppName, periodName }: { board: Scoreboard; mine: PlayerContribution[]; theirs: PlayerContribution[]; oppName: string; periodName: string }) {
  const { resolve } = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  const row = board.skaters.find((r) => r.id === picked) ?? board.skaters[0]!;
  const col = board.summary.columns.find((c) => c.id === row.id);
  const side = (label: string, kind: 'in' | 'out', team: TeamCategory, list: PlayerContribution[]) => {
    const lines = list
      .filter((p) => p.categories[row.id])
      .sort((a, b) => (b.categories[row.id]!.final ?? -Infinity) - (a.categories[row.id]!.final ?? -Infinity));
    return (
      <div className={`pp-side pp-${kind}`}>
        <div className="pp-total">
          <span className="pp-side-label">{label}</span>
          <b>{team.final === null ? <span className="muted">n/a</span> : fmt(row.id, row.kind, team.final)}</b>
        </div>
        {lines.length === 0 ? (
          <div className="small muted">No one in the lineup</div>
        ) : (
          <ul className="pp-lines">
            {lines.map((p) => {
              const pl = resolve(p.id);
              return (
                <li key={p.id} className="pp-line">
                  <span className="pp-name">
                    <PlayerName nhlId={pl?.nhlId} name={pl?.name ?? p.id} /> <span className="small muted">{gamesText(p)}</span>
                  </span>
                  <span className={`pp-calc${p.categories[row.id]!.final === null ? ' muted' : ''}`}>{calcText(row.id, row.kind, p.categories[row.id], p)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };
  return (
    <section className="tl-card tl-production">
      <div className="tl-card-head">
        <h3>Projection Breakdown</h3>
      </div>
      <div className="segmented mp-cats" role="group" aria-label="Category">
        {board.skaters.map((r) => (
          <button key={r.id} type="button" title={r.title} aria-pressed={r.id === row.id} onClick={() => setPicked(r.id)}>{r.label}</button>
        ))}
      </div>
      <div className="small muted impact-basis mp-basis">Counts only the games each skater is in the lineup for ({periodName}).</div>
      <div className="pp-row" data-cat={row.label}>
        <div className="pp-head">
          <span className="pp-cat">{row.title}</span>
          <span className="pp-net">{col?.delta ? <span className={toneClass(col.delta.tone)}>{col.delta.text}</span> : <span className="muted">n/a</span>}</span>
        </div>
        <div className="pp-sides mp-bd-sides">
          {side(oppName, 'out', row.opponent, theirs)}
          {side('You', 'in', row.me, mine)}
        </div>
      </div>
    </section>
  );
}
