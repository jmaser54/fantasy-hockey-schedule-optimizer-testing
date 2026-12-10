/**
 * Matchup Planner results (2026-12-10): the simulated matchup in Trade Lab's results form. The top is Trade Lab's category comparison (the same table, controls and look); below it the goalies,
 * and a Projection Breakdown that shows each skater's own share of a category from the games he is actually in the lineup for. Everything is calculated from the saved simulation
 * (`state.matchup.sim`: the exact lineups of both teams), never from the inputs being edited, so the page stays the simulated result until the user simulates again.
 */
import { useMemo, useState } from 'react';
import { formatRange } from '../domain/dates.ts';
import { simTeamDays } from '../domain/matchupSim.ts';
import { buildScoreboard, playerContributions, type CategoryShare, type PlayerContribution, type Scoreboard, type TeamCategory, type TeamScoreInput } from '../domain/matchupScore.ts';
import type { TeamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import type { MatchupSim } from '../state/simSnapshot.ts';
import { useApp } from './context.ts';
import { PlayerName } from './PlayerCard.tsx';
import { CategoryTable, ProductionControls, type RateChoice } from './TradeImpact.tsx';
import { useGameLogs } from './gameLogs.ts';
import { useRateInfo } from './useRateInfo.ts';

const fmt = (id: string, kind: 'count' | 'average', x: number | null, mode: 'rate' | 'total' = 'total') => (x === null ? 'n/a' : kind === 'average' ? formatValue(id, x, 'rate') : formatValue(id, x, mode));
const toneClass = (t: 'good' | 'bad' | 'even') => (t === 'good' ? 'delta-pos' : t === 'bad' ? 'delta-neg' : 'impact-even');
const count = (x: number | null) => (x === null ? 'n/a' : Number.isInteger(x) ? String(x) : x.toFixed(1));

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
  const skaterNhl = ids.flatMap((id) => (nhlOf(id) !== undefined && !resolve(id)!.positions.includes('G') ? [nhlOf(id)!] : []));
  const { rate, rater, rateOf, isDefenseman, gamesThrough } = useRateInfo(choice, skaterNhl);
  const logs = useGameLogs(nhlIds);
  const loaded = rater.ready && logs.ready && rate.ready;

  const input = (days: TeamDay[]): TeamScoreInput => ({
    days,
    logs: new Map(ids.map((id) => [id, nhlOf(id) !== undefined ? logs.logOf(nhlOf(id)!) : undefined])),
    rates: new Map(ids.map((id) => [id, rateOf(nhlOf(id))])),
    isDefenseman: (id) => isDefenseman(nhlOf(id)),
    isGoalie: (id) => resolve(id)?.positions.every((p) => p === 'G') ?? false,
  });
  const calc = useMemo(() => {
    if (!loaded) return null;
    const me = input(meDays);
    const opponent = input(oppDays);
    const board = buildScoreboard({ gamesThrough, skaterCategories: state.scoring.skater, goalieCategories: state.scoring.goalie, me, opponent });
    return { board, mine: playerContributions(me, gamesThrough, state.scoring.skater), theirs: playerContributions(opponent, gamesThrough, state.scoring.skater) };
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
            <CategoryTable summary={calc.board.summary} out={<span className="tcs-name">{oppName}</span>} incoming={<span className="tcs-name">You</span>} />
          )}
        </section>

        {calc && calc.board.goalies.length > 0 && <Goalies board={calc.board} oppName={oppName} />}
        {calc && calc.board.skaters.length > 0 && <Breakdown board={calc.board} mine={calc.mine} theirs={calc.theirs} oppName={oppName} periodName={sim.period.name} />}
      </section>
    </div>
  );
}

/** Goalies are counted from what they have done in the lineup so far; nothing is projected for them. */
function Goalies({ board, oppName }: { board: Scoreboard; oppName: string }) {
  const val = (id: string, x: number | null) => (x === null ? 'n/a' : id === 'svpct' ? x.toFixed(3) : id === 'gaa' ? x.toFixed(2) : count(x));
  return (
    <section className="tl-card tl-production">
      <div className="tl-card-head">
        <h3>Goalies</h3>
        <span className="small muted">to date</span>
      </div>
      <div className="table-wrap">
        <table className="mp-goalies">
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">Category</span></th>
              <th scope="col" className="n">You</th>
              <th scope="col" className="n">{oppName}</th>
            </tr>
          </thead>
          <tbody>
            {board.goalies.map((g) => (
              <tr key={g.id}>
                <th scope="row" title={g.title}>{g.label}</th>
                <td className="n">{val(g.id, g.me)}</td>
                <td className="n">{val(g.id, g.opponent)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
