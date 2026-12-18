/**
 * Matchup Planner (2026-12-09; redesigned 2026-12-10 into three stages): the user's team against one opponent over a period.
 *  1. Opponent Roster: the opponent's player pool (the app's own roster entry, in a scoped context) and the optional team name.
 *  2. Daily Lineup: the opponent's lineup for each date, in the Set Lineup editor, scoped to the opponent. The user's own team is their Games Optimizer roster and lineups, edited there.
 *  3. Matchup Projections: the last simulated matchup, in Trade Lab's results form (MatchupResults.tsx).
 * Everything here is matchup-only state (`state.matchup`); the saved roster, Games Optimizer's lineups and Trade Lab are never written. The reused editor pieces run in scoped contexts (matchupScope.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { injuryBadge, isOutStatus } from '../domain/injury.ts';
import { rosterStamp, type TeamKey } from '../state/matchupState.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { isLeagueComplete } from '../domain/league.ts';
import { teamDays, type TeamDay } from '../domain/matchupLineup.ts';
import { liveInputs, snapshotTeam } from '../domain/matchupSim.ts';
import { expandSeats, type Seat } from '../domain/optimizer.ts';
import { sameMatchupInputs } from '../state/simSnapshot.ts';
import type { ISODate } from '../domain/types.ts';
import { PlayerSearch } from './common.tsx';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import type { RateChoice } from './TradeImpact.tsx';
import { Ctx, useApp } from './context.ts';
import { DayLineup, FillSheet, PeriodOverview, PlayerSheet } from './Lineup.tsx';
import { MatchupResults } from './MatchupResults.tsx';
import { ScenarioBar } from './MatchupScenarios.tsx';
import { RosterView } from './Roster.tsx';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx, type TeamModel } from './matchupScope.ts';

export type Stage = 'roster' | 'lineup' | 'results';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'roster', label: 'Opponent Roster' },
  { id: 'lineup', label: 'Daily Lineup' },
  { id: 'results', label: 'Matchup Projections' },
];

/**
 * `onLeaveFor` tells the app which stage the user left for their own roster / lineup, and `returnStage` is that stage when they come back (the app keeps it only for that detour and clears it
 * through `onReturnHandled`), so the planner reopens where it was. `rateChoice` / `onRateChoice` hold the production-rate selection in the app (in memory, like the return stage), so it survives
 * leaving the planner and coming back; a new matchup resets it. All are optional.
 */
export function MatchupView({ onGoSettings, onGoRoster, onGoLineup, returnStage, onLeaveFor, onReturnHandled, rateChoice, onRateChoice }: { onGoSettings: () => void; onGoRoster: () => void; onGoLineup: () => void; returnStage?: Stage | null; onLeaveFor?: (stage: Stage) => void; onReturnHandled?: () => void; rateChoice?: RateChoice; onRateChoice?: (c: RateChoice) => void }) {
  const root = useApp();
  const { state, dispatch, selected, data, resolve, period, periodBar, setPeriodMode, toast } = root;
  const sim = state.matchup.sim;
  // Opens on the last simulated matchup (2026-12-10), else on the opponent's roster.
  const [stage, setStage] = useState<Stage>(() => (returnStage && (returnStage !== 'results' || sim) ? returnStage : sim ? 'results' : 'roster'));
  useEffect(() => {
    if (returnStage) onReturnHandled?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
    // With roster events the snapshot holds the whole book (a dropped player's past seats still resolve), IR cleared: its lineups are exact and already valid, and per-date IR is not replayed from a static flag.
    dispatch({
      type: 'matchupSimulate',
      sim: { ...(opp.name?.trim() ? { opponentName: opp.name.trim() } : {}), period, me: snapshotTeam(meDays, root.rosterBook ? root.rosterBook.map((e) => ({ ...e, onIr: false })) : state.roster), opponent: snapshotTeam(oppDays, opp.roster) },
    });
    setStage('results');
  };
  const startNew = () => {
    if (!confirm(`Start a new matchup? This clears the opponent, their lineups and the saved results.${state.matchupScenarios.length ? ' Saved scenarios are kept.' : ''}`)) return;
    dispatch({ type: 'matchupNew' });
    setPeriodMode?.('thisWeek');
    onRateChoice?.({ basis: null, customDays: CUSTOM_DAYS_DEFAULT });
    setStage('roster');
    toast('New matchup started.');
  };

  // The same four options on every stage, in the same order: the three stages, then New Matchup (an action, styled apart). Under them, the saved-scenario bar (2026-12-18).
  const nav = (
    <>
    <div className="mp-nav">
      <div className="segmented mp-stages" role="group" aria-label="Matchup stage">
        {STAGES.map((st) => (
          <button key={st.id} type="button" aria-pressed={stage === st.id} disabled={st.id === 'results' && !sim} onClick={() => setStage(st.id)}>
            {st.label}
          </button>
        ))}
      </div>
      <button type="button" className="btn small mp-new" onClick={startNew}>New Matchup</button>
    </div>
    <ScenarioBar rateChoice={rateChoice} onRateChoice={onRateChoice} onOpened={(hasSim) => setStage(hasSim ? 'results' : 'roster')} />
    </>
  );
  if (stage === 'results' && sim) {
    return <MatchupResults sim={sim} pending={pending} canSimulate={canSimulate} onSimulateAgain={simulate} nav={nav} periodBar={periodBar} rateChoice={rateChoice} onRateChoice={onRateChoice} />;
  }

  const oppName = opp.name?.trim() || 'Opponent';
  const header = (title: string, lead: string, link: { label: string; go: () => void }) => (
    <section className="tl-top">
      <div className="tl-top-head">
        <h2>{title}</h2>
        <div className="tl-top-actions">
          <button className="btn mp-mine" onClick={link.go}>{link.label}</button>
        </div>
      </div>
      {nav}
      <p className="tl-lead">{lead}</p>
    </section>
  );
  const cta = (next: { label: string; go: () => void; disabled?: boolean } | null, hint: string) => (
    <div className="tl-cta">
      <div className="tl-cta-text">
        {pending ? <span className="muted">Changes since the last simulation.</span> : <span className="muted">{hint}</span>}
      </div>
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
        {header('Matchup Planner', 'Add every player your opponent could use this matchup.', { label: 'My Team →', go: () => { onLeaveFor?.('roster'); onGoRoster(); } })}
        <section className="tl-card mp-opp-name">
          <label className="tl-card-head" htmlFor="mp-opp-name">
            <h3>Opponent</h3>
            <span className="small muted">Team name (optional)</span>
          </label>
          <input id="mp-opp-name" aria-label="Opponent name" placeholder="Opponent name" maxLength={60} value={opp.name ?? ''} onChange={(e) => dispatch({ type: 'matchupOpponentName', name: e.target.value })} />
          <SavedTeamPicker />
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
      {header('Opponent Lineup', `${oppName}’s lineup for each date. Your own lineups come from Games Optimizer.`, { label: 'My Set Lineup →', go: () => { onLeaveFor?.('lineup'); onGoLineup(); } })}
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
      {dates.length > 0 && poolSize > 0 && <ScenarioAvailability models={[{ key: 'me', label: 'Your team', model: meModel }, { key: 'opponent', label: oppName, model: oppModel }]} />}
      {cta(null, state.roster.length === 0 ? 'Add your roster in My Team to simulate.' : 'Set the lineups, then simulate.')}
    </div>
  );
}

/**
 * Start the scenario from a saved Opponent Team (2026-12-18). Choosing one copies its roster and name into this matchup (replacing the pool and its lineups, after a confirmation when the pool
 * has players); the saved team is never written, and edits here stay in the matchup. The line underneath says which saved team is in use, whether the pool was edited here, and whether the
 * saved team changed since (Reload copies it again). Teams with no players cannot be chosen. A deleted team is named as no longer saved; the scenario keeps its players.
 */
function SavedTeamPicker() {
  const { state, dispatch, toast } = useApp();
  const opp = state.matchup.opponent;
  const teams = state.opponents;
  const src = opp.source;
  const srcTeam = src ? teams.find((t) => t.id === src.teamId) : undefined;
  if (teams.length === 0 && !src) return <p className="small muted mp-saved-hint">Save your league’s teams in Teams › Opponent Teams to start from one here.</p>;
  const edited = !!src && (rosterStamp(opp.roster) !== src.stamp || (opp.events?.length ?? 0) > 0);
  const savedChanged = !!src && !!srcTeam && rosterStamp(srcTeam.roster) !== src.stamp;
  const use = (id: string) => {
    const team = teams.find((t) => t.id === id);
    if (!team || team.roster.length === 0) return;
    if (opp.roster.length > 0 && !confirm(`Start from ${team.name}? This replaces the opponent’s players and lineups in this matchup. ${team.name} itself is not changed.`)) return;
    dispatch({ type: 'matchupUseSavedTeam', teamId: team.id });
    toast(`Using ${team.name}`);
  };
  return (
    <div className="mp-saved">
      {teams.length > 0 && (
        <select aria-label="Saved Opponent Team" value={srcTeam ? srcTeam.id : ''} onChange={(e) => use(e.target.value)}>
          <option value="" disabled>Start from a saved team…</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id} disabled={t.roster.length === 0}>
              {t.name} ({t.roster.length === 0 ? 'no players' : `${t.roster.length} ${t.roster.length === 1 ? 'player' : 'players'}`})
            </option>
          ))}
        </select>
      )}
      {src && (
        <p className="small mp-saved-status" role="status">
          {srcTeam ? (
            <>
              Using saved team <b>{srcTeam.name}</b>{edited ? ', edited for this matchup' : ''}. Changes here never change the saved team.
              {savedChanged && <> {srcTeam.name} has changed on Opponent Teams since it was loaded.</>}
              {(edited || savedChanged) && srcTeam.roster.length > 0 && (
                <>
                  {' '}
                  <button type="button" className="btn small ghost" onClick={() => use(srcTeam.id)}>Reload saved roster</button>
                </>
              )}
            </>
          ) : (
            <>Started from <b>{src.name}</b>, which is no longer a saved team. Its players stay in this matchup.</>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Scenario availability (2026-12-15): injured players (effective status out) on either team, each with a switch to treat them as available in THIS matchup. The switch is a hypothetical: it changes
 * who is in the default lineup here only, never the player's injury status (edited on the Player Card) and never any team's IR placement. Shown only when someone qualifies.
 */
function ScenarioAvailability({ models }: { models: { key: TeamKey; label: string; model: TeamModel }[] }) {
  const { state, dispatch, resolve } = useApp();
  const rows = models.flatMap(({ key, label, model }) =>
    model.players.flatMap((p) => {
      const status = resolve(p.id)?.injuryStatus;
      return isOutStatus(status) ? [{ key, label, id: p.id, name: p.name, status, available: !!state.matchup[key].available?.includes(p.id) }] : [];
    }),
  );
  if (rows.length === 0) return null;
  return (
    <section className="tl-card mp-avail" aria-label="Injured players in this matchup">
      <div className="tl-card-head">
        <h3>Injured Players</h3>
        <span className="small muted">Out of the default lineup · this matchup only</span>
      </div>
      <ul className="mp-avail-list">
        {rows.map((r) => (
          <li key={`${r.key}:${r.id}`}>
            <label>
              <input type="checkbox" checked={r.available} onChange={(e) => dispatch({ type: 'matchupSetAvailable', team: r.key, playerId: r.id, available: e.target.checked })} />
              <span><b>{r.name}</b> <span className="inj-badge" data-out="true">{injuryBadge(r.status)}</span> <span className="muted small">{r.label} · treat as available</span></span>
            </label>
          </li>
        ))}
      </ul>
    </section>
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
  const exclude = useMemo(() => new Set(entriesOn(state.matchup.opponent.roster, state.matchup.opponent.events ?? [], today).map((e) => e.playerId)), [state.matchup.opponent.roster, state.matchup.opponent.events, today]);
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
            // The opponent's own planner (no roster limit applies to its pool): a search addition is a transaction, not an import.
            const plan = root.transactOpponent({ type: 'apply', ops: [{ kind: 'add', playerId: p.id, date: easternToday() }] });
            if (!plan.valid) return toast(plan.errors[0]?.message ?? `${p.name} could not be added`);
            dispatch({ type: 'rosterTransaction', plan });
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
