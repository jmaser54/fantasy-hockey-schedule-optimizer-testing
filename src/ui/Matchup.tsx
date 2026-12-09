/**
 * Matchup Planner (2026-12-09; redesigned 2026-12-10 into three stages): the user's team against one opponent over a period.
 *  1. Opponent Roster: the opponent's player pool (the app's own roster entry, in a scoped context) and the optional team name.
 *  2. Daily Lineup: the opponent's lineup for each date, in the Set Lineup editor, scoped to the opponent. The user's own team is their Games Optimizer roster and lineups, edited there.
 *  3. Results: the last simulated matchup, in Trade Lab's results form (MatchupResults.tsx).
 * Everything here is matchup-only state (`state.matchup`); the saved roster, Games Optimizer's lineups and Trade Lab are never written. The reused editor pieces run in scoped contexts (matchupScope.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { isLeagueComplete } from '../domain/league.ts';
import { teamDays, type TeamDay } from '../domain/matchupLineup.ts';
import { liveInputs, snapshotTeam } from '../domain/matchupSim.ts';
import { expandSeats, type Seat } from '../domain/optimizer.ts';
import { sameMatchupInputs } from '../state/simSnapshot.ts';
import type { ISODate } from '../domain/types.ts';
import { PlayerSearch } from './common.tsx';
import { Ctx, useApp } from './context.ts';
import { DayLineup, FillSheet, PeriodOverview, PlayerSheet } from './Lineup.tsx';
import { MatchupResults } from './MatchupResults.tsx';
import { RosterView } from './Roster.tsx';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx, type TeamModel } from './matchupScope.ts';

type Stage = 'roster' | 'lineup' | 'results';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'roster', label: 'Opponent Roster' },
  { id: 'lineup', label: 'Daily Lineup' },
  { id: 'results', label: 'Results' },
];

export function MatchupView({ onGoSettings, onGoRoster, onGoLineup }: { onGoSettings: () => void; onGoRoster: () => void; onGoLineup: () => void }) {
  const root = useApp();
  const { state, dispatch, selected, data, resolve, period, periodBar, setPeriodMode, toast } = root;
  const sim = state.matchup.sim;
  // Opens on the last simulated matchup (2026-12-10), else on the opponent's roster.
  const [stage, setStage] = useState<Stage>(() => (sim ? 'results' : 'roster'));
  useEffect(() => {
    if (!sim && stage === 'results') setStage('roster');
  }, [sim, stage]);

  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const dates = selected.dates;
  const leagueOk = isLeagueComplete(state.league);
  const meModel = useMemo(() => buildTeamModel(root, 'me'), [state.matchup, state.roster, state.manual, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
  const oppModel = useMemo(() => buildTeamModel(root, 'opponent'), [state.matchup, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
  const meDays = useMemo(() => teamDays(dates, meModel.input, seats, data.schedule), [dates, meModel, seats, data.schedule]);
  const oppDays = useMemo(() => teamDays(dates, oppModel.input, seats, data.schedule), [dates, oppModel, seats, data.schedule]);

  if (!leagueOk) {
    return (
      <div className="notice">
        League Settings is incomplete, so there are no lineup slots to plan with.{' '}
        <button className="btn small" onClick={onGoSettings}>Open League Settings</button>
      </div>
    );
  }

  const opp = state.matchup.opponent;
  const poolSize = opp.roster.length;
  const canSimulate = poolSize > 0 && state.roster.length > 0 && dates.length > 0 && !!period;
  const pending = !!sim && !!period && !sameMatchupInputs(sim, liveInputs(meDays, oppDays, opp.name?.trim() || undefined, period));
  const simulate = () => {
    if (!period) return;
    dispatch({
      type: 'matchupSimulate',
      sim: { ...(opp.name?.trim() ? { opponentName: opp.name.trim() } : {}), period, me: snapshotTeam(meDays, state.roster), opponent: snapshotTeam(oppDays, opp.roster) },
    });
    setStage('results');
  };
  const startNew = () => {
    if (!confirm('Start a new matchup? This clears the opponent, their lineups and the saved results.')) return;
    dispatch({ type: 'matchupNew' });
    setPeriodMode?.('thisWeek');
    setStage('roster');
    toast('New matchup started.');
  };

  if (stage === 'results' && sim) {
    return (
      <MatchupResults
        sim={sim}
        pending={pending}
        canSimulate={canSimulate}
        onSimulateAgain={simulate}
        onEditRoster={() => setStage('roster')}
        onEditLineups={() => setStage('lineup')}
        onNew={startNew}
      />
    );
  }

  const oppName = opp.name?.trim() || 'Opponent';
  const switcher = (
    <div className="segmented mp-stages" role="group" aria-label="Matchup stage">
      {STAGES.map((s) => (
        <button key={s.id} type="button" aria-pressed={stage === s.id} disabled={s.id === 'results' && !sim} onClick={() => setStage(s.id)}>
          {s.label}
        </button>
      ))}
    </div>
  );
  const header = (title: string, lead: string, link: { label: string; go: () => void }) => (
    <section className="tl-top">
      <div className="tl-top-head">
        <h2>{title}</h2>
        <div className="tl-top-actions">
          <button className="btn small" onClick={link.go}>{link.label}</button>
          {(poolSize > 0 || sim) && <button className="btn small ghost" onClick={startNew}>New Matchup</button>}
        </div>
      </div>
      {switcher}
      <p className="tl-lead">{lead}</p>
    </section>
  );
  const cta = (next: { label: string; go: () => void; disabled?: boolean } | null, hint: string) => (
    <div className="tl-cta">
      <div className="tl-cta-text">
        {pending ? <span className="muted">Changes since the last simulation.</span> : <span className="muted">{hint}</span>}
      </div>
      {sim && (
        <button className="btn small" onClick={() => setStage('results')}>Last Results</button>
      )}
      {next && (
        <button className="btn primary tl-simulate" disabled={next.disabled} onClick={next.go}>{next.label}</button>
      )}
      {stage === 'lineup' && (
        <button className="btn primary tl-simulate" disabled={!canSimulate} onClick={simulate}>Simulate Matchup</button>
      )}
    </div>
  );

  if (stage === 'roster') {
    return (
      <div className="stack mp trade-lab tl-build">
        {periodBar}
        {header('Matchup Planner', 'Add every player your opponent could use this matchup.', { label: 'My Roster →', go: onGoRoster })}
        <section className="tl-card mp-opp-name">
          <label className="tl-card-head" htmlFor="mp-opp-name">
            <h3>Opponent</h3>
            <span className="small muted">Team name (optional)</span>
          </label>
          <input id="mp-opp-name" aria-label="Opponent name" placeholder="Opponent name" maxLength={60} value={opp.name ?? ''} onChange={(e) => dispatch({ type: 'matchupOpponentName', name: e.target.value })} />
        </section>
        <Ctx.Provider value={opponentRosterCtx(root)}>
          <RosterView />
        </Ctx.Provider>
        {cta({ label: 'Set Lineups →', go: () => setStage('lineup'), disabled: poolSize === 0 }, poolSize === 0 ? 'Add the opponent’s players to continue.' : `${poolSize} ${poolSize === 1 ? 'player' : 'players'}`)}
      </div>
    );
  }
  return (
    <div className="stack mp trade-lab tl-build">
      {periodBar}
      {header('Opponent Lineup', `${oppName}’s lineup for each date. Your own lineups come from Games Optimizer.`, { label: 'My Set Lineup →', go: onGoLineup })}
      {dates.length === 0 ? (
        <div className="empty">Enter a start and end date for your period above.</div>
      ) : poolSize === 0 ? (
        <div className="panel empty">
          <strong>Add the opponent’s players first</strong>
          <div style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => setStage('roster')}>Opponent Roster</button>
          </div>
        </div>
      ) : (
        <OpponentLineup dates={dates} model={oppModel} days={oppDays} seats={seats} oppName={oppName} />
      )}
      {cta(null, state.roster.length === 0 ? 'Add your roster in My Roster to simulate.' : 'Set the lineups, then simulate.')}
    </div>
  );
}

/** The opponent's day editor: add a player to the pool, pick a date, edit the lineup (Set Lineup's editor, scoped to the opponent). */
function OpponentLineup({ dates, model, days, seats, oppName }: { dates: ISODate[]; model: TeamModel; days: TeamDay[]; seats: Seat[]; oppName: string }) {
  const root = useApp();
  const { state, dispatch, selected, toast } = root;
  const today = easternToday();
  const [picked, setPicked] = useState<ISODate | null>(null);
  const date = picked && dates.includes(picked) ? picked : dates.find((d) => d >= today) ?? dates[0]!;
  const [sheet, setSheet] = useState<{ kind: 'player'; id: string } | { kind: 'fill'; seatKey: string } | null>(null);
  const ctx = teamEditorCtx(root, model, days, seats);
  const exclude = useMemo(() => new Set(state.matchup.opponent.roster.map((e) => e.playerId)), [state.matchup.opponent.roster]);
  const edited = dates.some((d) => model.input.overrides[d]);
  return (
    <Ctx.Provider value={ctx}>
      <section className="tl-card mp-add">
        <div className="tl-card-head">
          <h3>Add Player</h3>
          <span className="small muted">To {oppName}’s roster</span>
        </div>
        <PlayerSearch
          exclude={exclude}
          placeholder="Find a player to add…"
          onPick={(p) => {
            dispatch({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: [p.id] } });
            toast(`Added ${p.name}`);
          }}
        />
      </section>
      <div className="lu">
        <PeriodOverview window={{ ...selected, dates }} date={date} onDate={setPicked} part="calendar" />
        <DayLineup date={date} onPlayer={(id) => setSheet({ kind: 'player', id })} onFill={(seatKey) => setSheet({ kind: 'fill', seatKey })} />
        {sheet?.kind === 'player' && <PlayerSheet playerId={sheet.id} date={date} onClose={() => setSheet(null)} />}
        {sheet?.kind === 'fill' && <FillSheet date={date} seatKey={sheet.seatKey} onClose={() => setSheet(null)} />}
      </div>
      {edited && (
        <div>
          <button className="btn small ghost" onClick={() => dispatch({ type: 'matchupClearOverrides', team: 'opponent', dates })}>Reset all lineups in this period</button>
        </div>
      )}
    </Ctx.Provider>
  );
}
