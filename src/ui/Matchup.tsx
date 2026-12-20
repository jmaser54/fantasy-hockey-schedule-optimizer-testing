/**
 * Matchup Planner (2026-12-09; redesigned 2026-12-10 into three stages): the user's team against one opponent over a period.
 *  1. Rosters: each team's player pool (the app's own roster entry, in a scoped context). A My Team / Opponent switch (the same one, in the same place, on Lineups) changes the team in place.
 *  2. Lineups: each team's lineup for each date, in the Set Lineup editor, scoped to the team shown.
 *  3. Matchup Projections: the last simulated matchup, in Trade Lab's results form (MatchupResults.tsx).
 * Both teams are independently editable HYPOTHETICAL working copies (2026-12-21): the opponent's pool, and the user's copy of My Team made when the planner opens (`matchup.me.roster`). Everything here is
 * matchup-only state (`state.matchup`); the saved roster, Games Optimizer's lineups and Trade Lab are never written. The reused editor pieces run in scoped contexts (matchupScope.ts).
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
import { RosterView } from './Roster.tsx';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx, teamRosterCtx, type TeamModel } from './matchupScope.ts';

export type Stage = 'roster' | 'lineup' | 'results';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'roster', label: 'Rosters' },
  { id: 'lineup', label: 'Lineups' },
  { id: 'results', label: 'Matchup Projections' },
];

/**
 * `rateChoice` / `onRateChoice` hold the production-rate selection in the app (in memory), so it survives leaving the planner and coming back; a new matchup resets it. Both are optional.
 * There are no detours to My Team or Games Optimizer (2026-12-21): both teams are edited here, in place.
 */
export function MatchupView({ onGoSettings, rateChoice, onRateChoice }: { onGoSettings: () => void; rateChoice?: RateChoice; onRateChoice?: (c: RateChoice) => void }) {
  const root = useApp();
  const { state, dispatch, selected, data, resolve, period, periodBar, setPeriodMode, toast } = root;
  const sim = state.matchup.sim;
  // Opens on the last simulated matchup (2026-12-10), else on the opponent's roster.
  const [stage, setStage] = useState<Stage>(() => (sim ? 'results' : 'roster'));
  // The team shown on Rosters and Lineups (one switch for both pages, so the choice carries across them); each side's edits live in `state.matchup`, so switching loses nothing.
  const [side, setSide] = useState<TeamKey>('opponent');
  // The opponent screen opens on two choices until an opponent is selected or a new one is started (a pool with players or a saved-team source counts as selected).
  const [chosen, setChosen] = useState(false);
  // The user's hypothetical working roster is a copy of the saved My Team, made once when the planner opens (and again after New Matchup). It is edited here and never written back.
  useEffect(() => {
    if (!state.matchup.me.roster) dispatch({ type: 'matchupCopyMyTeam' });
  }, [state.matchup.me.roster, dispatch]);
  useEffect(() => {
    if (!sim && stage === 'results') setStage('roster');
  }, [sim, stage]);

  const seats = useMemo(() => expandSeats(state.league.slots), [state.league.slots]);
  const dates = selected.dates;
  const leagueOk = isLeagueComplete(state.league);
  const meModel = useMemo(() => buildTeamModel(root, 'me'), [state.matchup, state.roster, state.rosterEvents, state.manual, resolve]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const me = state.matchup.me;
  const poolSize = opp.roster.length;
  // My Team's working roster (the saved roster only until it is copied, a moment after the planner opens).
  const myBook = me.roster ?? state.roster;
  const myCount = me.roster ? entriesOn(me.roster, me.events ?? [], easternToday()).length : state.roster.length;
  const canSimulate = poolSize > 0 && myCount > 0 && dates.length > 0 && !!period;
  const pending = !!sim && !!period && !sameMatchupInputs(sim, liveInputs(meDays, oppDays, opp.name?.trim() || undefined, period));
  const simulate = () => {
    if (!period) return;
    // With roster events the snapshot holds the whole book (a dropped player's past seats still resolve), IR cleared: its lineups are exact and already valid, and per-date IR is not replayed from a static flag.
    dispatch({
      type: 'matchupSimulate',
      sim: { ...(opp.name?.trim() ? { opponentName: opp.name.trim() } : {}), period, me: snapshotTeam(meDays, (me.roster ? !!me.events?.length : !!root.rosterBook) ? (me.roster ?? root.rosterBook!).map((e) => ({ ...e, onIr: false })) : myBook), opponent: snapshotTeam(oppDays, opp.roster) },
    });
    setStage('results');
  };
  const startNew = () => {
    if (!confirm('Start a new matchup? This clears both teams’ hypothetical changes and lineups and the saved results. My Team and your saved teams are not changed.')) return;
    dispatch({ type: 'matchupNew' });
    setPeriodMode?.('thisWeek');
    onRateChoice?.({ basis: null, customDays: CUSTOM_DAYS_DEFAULT });
    setStage('roster');
    setSide('opponent');
    setChosen(false);
    toast('New matchup started.');
  };

  // The stage switch; Results keeps it with New Matchup beside it, Rosters and Lineups put New Matchup in the title row (far right).
  const stages = (
    <div className="segmented mp-stages" role="group" aria-label="Matchup stage">
      {STAGES.map((st) => (
        <button key={st.id} type="button" aria-pressed={stage === st.id} disabled={st.id === 'results' && !sim} onClick={() => setStage(st.id)}>
          {st.label}
        </button>
      ))}
    </div>
  );
  const newButton = <button type="button" className="btn small mp-new" onClick={startNew}>New Matchup</button>;
  const nav = (
    <div className="mp-nav">
      {stages}
      {newButton}
    </div>
  );
  if (stage === 'results' && sim) {
    return <MatchupResults sim={sim} pending={pending} canSimulate={canSimulate} onSimulateAgain={simulate} nav={nav} periodBar={periodBar} rateChoice={rateChoice} onRateChoice={onRateChoice} />;
  }

  const oppName = opp.name?.trim() || 'Opponent';
  const opponentChosen = chosen || poolSize > 0 || !!opp.source;
  // The My Team / Opponent switch: the same control, in the same place (directly under the stage navigation), on Rosters and on Lineups. It changes the team shown in place.
  const switcher = (
    <div className="segmented mp-side" role="group" aria-label="Team">
      <button type="button" aria-pressed={side === 'me'} onClick={() => setSide('me')}>My Team</button>
      <button type="button" aria-pressed={side === 'opponent'} onClick={() => setSide('opponent')}>Opponent</button>
    </div>
  );
  const header = (lead?: string) => (
    <section className="tl-top">
      <div className="tl-top-head">
        <h2>Matchup Planner</h2>
        {newButton}
      </div>
      <div className="mp-nav">{stages}</div>
      {switcher}
      {lead && <p className="tl-lead">{lead}</p>}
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
        {header()}
        {side === 'me' ? (
          <>
            <MyTeamReload />
            <Ctx.Provider value={teamRosterCtx(root, 'me')}>
              <RosterView key="me" />
            </Ctx.Provider>
          </>
        ) : !opponentChosen ? (
          <OpponentChoice onNew={() => setChosen(true)} />
        ) : (
          <>
            <SavedTeamPicker />
            <Ctx.Provider value={opponentRosterCtx(root)}>
              <RosterView key="opponent" />
            </Ctx.Provider>
          </>
        )}
        {cta({ label: 'Set Lineups', go: () => setStage('lineup'), disabled: poolSize === 0 }, poolSize === 0 ? 'Add the opponent’s players to continue.' : `Your team ${myCount} · ${oppName} ${poolSize} ${poolSize === 1 ? 'player' : 'players'}`)}
      </div>
    );
  }
  const shown = side === 'me' ? { model: meModel, days: meDays, name: 'Your team', size: myCount } : { model: oppModel, days: oppDays, name: oppName, size: poolSize };
  return (
    <div className="stack mp trade-lab tl-build">
      {periodBar}
      {header(side === 'me' ? 'Your lineup for each date in this matchup. Your saved Games Optimizer lineups are the starting point; changes here apply to this matchup only.' : `${oppName}’s lineup for each date.`)}
      {dates.length === 0 ? (
        <div className="empty">Enter a start and end date for your period above.</div>
      ) : shown.size === 0 ? (
        <div className="panel empty">
          <strong>{side === 'me' ? 'Add your players first' : 'Add the opponent’s players first'}</strong>
          <div style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => setStage('roster')}>Rosters</button>
          </div>
        </div>
      ) : (
        <TeamLineup key={side} side={side} dates={dates} model={shown.model} days={shown.days} seats={seats} teamName={shown.name} />
      )}
      {dates.length > 0 && poolSize > 0 && <ScenarioAvailability models={[{ key: 'me', label: 'Your team', model: meModel }, { key: 'opponent', label: oppName, model: oppModel }]} />}
      {cta(null, myCount === 0 ? 'Add your players on Rosters to simulate.' : 'Set the lineups, then simulate.')}
    </div>
  );
}

/**
 * Reload My Team (2026-12-21): shown only when the saved My Team has changed since the working copy was made, as one compact action (no standing message). It copies the saved roster again,
 * replacing this matchup's version of the roster and the user's lineups here (after a confirmation when they were edited). Nothing here writes My Team.
 */
function MyTeamReload() {
  const { state, dispatch, toast } = useApp();
  const me = state.matchup.me;
  if (!me.roster || me.stamp === undefined || rosterStamp(state.roster) === me.stamp) return null;
  const edited = rosterStamp(me.roster) !== me.stamp || (me.events?.length ?? 0) !== state.rosterEvents.length || Object.keys(me.overrides).length > 0;
  const reload = () => {
    if (edited && !confirm('Reload My Team? This replaces your hypothetical roster and lineups in this matchup. My Team itself is not changed.')) return;
    dispatch({ type: 'matchupCopyMyTeam', reload: true });
    toast('Reloaded My Team');
  };
  return (
    <div className="mp-reload">
      <button type="button" className="btn small" onClick={reload} title="My Team has changed since this matchup copied it">Reload My Team</button>
    </div>
  );
}

/** The opponent screen before an opponent is selected (2026-12-21): two clear paths, then the usual roster editor. */
function OpponentChoice({ onNew }: { onNew: () => void }) {
  const [picking, setPicking] = useState(false);
  return (
    <section className="panel mp-choice" aria-label="Choose an opponent">
      <div className="mp-choice-actions">
        <button type="button" className="btn primary" onClick={onNew}>Add a New Opponent</button>
        <button type="button" className="btn" aria-expanded={picking} onClick={() => setPicking(true)}>Select an Existing Opponent</button>
      </div>
      {picking && <SavedTeamPicker />}
    </section>
  );
}

/**
 * Start the scenario from a saved Opponent Team (2026-12-18). Choosing one copies its roster and name into this matchup (replacing the pool and its lineups, after a confirmation when the pool
 * has players); the saved team is never written, and edits here stay in the matchup. The line underneath says which saved team is in use, whether the pool was edited here, and whether the
 * saved team changed since (Reload copies it again). Teams with no players cannot be chosen. A deleted team is named as no longer saved; the scenario keeps its players.
 */
function SavedTeamPicker() {
  const { state, dispatch } = useApp();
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
      {src && (!srcTeam || edited || savedChanged) && (
        <p className="small mp-saved-status" role="status">
          {srcTeam ? (
            <>
              {savedChanged && <>{srcTeam.name} has changed on Opponent Teams since it was loaded.</>}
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

/** One team's day editor: add a player to its working roster, pick a date, edit the lineup (Set Lineup's editor, scoped to the team shown). */
function TeamLineup({ side, dates, model, days, seats, teamName }: { side: TeamKey; dates: ISODate[]; model: TeamModel; days: TeamDay[]; seats: Seat[]; teamName: string }) {
  const root = useApp();
  const { state, dispatch, selected, toast } = root;
  const today = easternToday();
  const [picked, setPicked] = useState<ISODate | null>(null);
  const date = picked && dates.includes(picked) ? picked : dates.find((d) => d >= today) ?? dates[0]!;
  const [sheet, setSheet] = useState<{ kind: 'player'; id: string } | { kind: 'fill'; seatKey: string } | null>(null);
  const ctx = teamEditorCtx(root, model, days, seats);
  const pool = side === 'me' ? { roster: state.matchup.me.roster ?? [], events: state.matchup.me.events } : state.matchup.opponent;
  const exclude = useMemo(() => new Set(entriesOn(pool.roster, pool.events ?? [], today).map((e) => e.playerId)), [pool.roster, pool.events, today]);
  const edited = dates.some((d) => model.input.overrides[d]);
  return (
    <Ctx.Provider value={ctx}>
      <section className="tl-card mp-add">
        <div className="tl-card-head">
          <h3>Add Player</h3>
          <span className="small muted">To {side === 'me' ? 'your' : `${teamName}’s`} roster</span>
        </div>
        <PlayerSearch
          exclude={exclude}
          placeholder="Find a player to add…"
          onPick={(p) => {
            // The team's own working roster (no roster limit applies to a scenario pool): a search addition is a transaction, not an import.
            const req = { type: 'apply' as const, ops: [{ kind: 'add' as const, playerId: p.id, date: easternToday() }] };
            const plan = side === 'me' ? root.transactMine(req) : root.transactOpponent(req);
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
          <button className="btn small ghost" onClick={() => dispatch({ type: 'matchupClearOverrides', team: side, dates })}>Reset all lineups in this period</button>
        </div>
      )}
    </Ctx.Provider>
  );
}
