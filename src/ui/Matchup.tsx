/**
 * Matchup Planner (2026-12-09; redesigned 2026-12-10 into three stages): the user's team against one opponent over a period.
 *  1. Rosters: each team's player pool (the app's own roster entry, in a scoped context). A My Team / Opponent switch (the same one, in the same place, on Lineups) changes the team in place.
 *  2. Lineups: each team's lineup for each date, in the Set Lineup editor, scoped to the team shown.
 *  3. Matchup Projections: the last simulated matchup, in Trade Lab's results form (MatchupResults.tsx).
 * Both teams are independently editable HYPOTHETICAL working copies (2026-12-21): the opponent's pool, and the user's copy of My Team made when the planner opens (`matchup.me.roster`). Everything here is
 * matchup-only state (`state.matchup`); the saved roster, Games Optimizer's lineups and Trade Lab are never written. The reused editor pieces run in scoped contexts (matchupScope.ts).
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { easternToday } from '../domain/dates.ts';
import { displayTeamName, STORAGE_KEY } from '../state/appState.ts';
import { awaitsMyTeam, rosterStamp, type TeamKey } from '../state/matchupState.ts';
import { blockedMatchupSide, correctFirstText, overLimit } from '../domain/rosterResolve.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { isLeagueComplete } from '../domain/league.ts';
import { teamDays, type TeamDay } from '../domain/matchupLineup.ts';
import { liveInputs, snapshotTeam } from '../domain/matchupSim.ts';
import { expandSeats, type Seat } from '../domain/optimizer.ts';
import { sameMatchupInputs } from '../state/simSnapshot.ts';
import type { ISODate } from '../domain/types.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { PlayerSearch } from './common.tsx';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import type { RateChoice } from './TradeImpact.tsx';
import { Ctx, useApp } from './context.ts';
import { DayLineup, FillSheet, FitSummary, PeriodOverview, PlayerSheet, type LineupDrop } from './Lineup.tsx';
import { MatchupResults } from './MatchupResults.tsx';
import type { LeaveGuard } from './useLeaveGuard.ts';
import { ScenarioBar } from './MatchupScenarios.tsx';
import { RosterView } from './Roster.tsx';
import { GuidedAdd } from './GuidedAdd.tsx';
import { GuidedAddCtx } from './guidedAddContext.ts';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx, teamRosterCtx, type TeamModel } from './matchupScope.ts';

export type Stage = 'roster' | 'lineup' | 'results';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'roster', label: 'Rosters' },
  { id: 'lineup', label: 'Lineups' },
  { id: 'results', label: 'Matchup Projections' },
];

/** The stage and team a browser refresh returns to (2026-12-23): view state for this browser tab only, never part of the saved matchup or a scenario. Storage may be refused; the defaults then open. */
const STAGE_KEY = `${STORAGE_KEY}:matchup-stage`;
const SIDE_KEY = `${STORAGE_KEY}:matchup-side`;
function remembered<T extends string>(key: string, allowed: readonly T[]): T | undefined {
  try {
    const v = globalThis.sessionStorage?.getItem(key);
    return allowed.find((a) => a === v);
  } catch {
    return undefined;
  }
}
function remember(key: string, value: string | null) {
  try {
    if (value) globalThis.sessionStorage?.setItem(key, value);
    else globalThis.sessionStorage?.removeItem(key);
  } catch {
    /* not remembered */
  }
}

/**
 * The Matchup Planner page with the guided full-roster Add (2027-01-02): the same screen Teams shows when an Add meets a full roster (`GuidedAdd`), in the context of the working roster the player
 * was being added to. The incoming player lives here (in memory only). The screen replaces the planner, which stays mounted but hidden so its search, import review and date come back as they
 * were; no other planner control can be used meanwhile, and leaving the planner ends it, so the waiting player can never reach another roster or matchup.
 */
export function MatchupView(props: MatchupProps) {
  const root = useApp();
  const [incoming, setIncoming] = useState<{ side: TeamKey; id: string; allDates: boolean; date?: ISODate } | null>(null);
  useEffect(() => {
    if (incoming) window.scrollTo(0, 0);
  }, [incoming]);
  return (
    <>
      {incoming && (
        <Ctx.Provider value={teamRosterCtx(root, incoming.side, incoming.date)}>
          <GuidedAdd incomingId={incoming.id} allDates={incoming.allDates} date={incoming.date} onDone={() => setIncoming(null)} onCancel={() => setIncoming(null)} />
        </Ctx.Provider>
      )}
      <div style={{ display: incoming ? 'none' : 'contents' }}>
        <MatchupPlanner {...props} onFull={(side, id, allDates, date) => setIncoming({ side, id, allDates, date })} />
      </div>
    </>
  );
}

interface MatchupProps { onGoSettings: () => void; rateChoice?: RateChoice; onRateChoice?: (c: RateChoice) => void; leaveGuard?: LeaveGuard }

/**
 * `rateChoice` / `onRateChoice` hold the production-rate selection in the app (in memory), so it survives leaving the planner and coming back; a new matchup resets it. Both are optional.
 * There are no detours to My Team or Games Optimizer (2026-12-21): both teams are edited here, in place.
 */
function MatchupPlanner({ onGoSettings, rateChoice, onRateChoice, leaveGuard, onFull }: MatchupProps & { /** An Add to this side's full working roster: opens the guided Add for the player. */ onFull: (side: TeamKey, playerId: string, allDates: boolean, date?: ISODate) => void }) {
  const root = useApp();
  const { state, dispatch, selected, data, resolve, period, periodBar, setPeriodMode } = root;
  const sim = state.matchup.sim;
  // A refresh returns to the stage the user was on; otherwise opens on the last simulated matchup (2026-12-10), else on the opponent's roster.
  const [stageRaw, setStage] = useState<Stage>(() => {
    const kept = remembered(STAGE_KEY, STAGES.map((s) => s.id));
    return kept && (kept !== 'results' || sim) ? kept : sim ? 'results' : 'roster';
  });
  // A working roster left over the league's limit by an import (2026-12-22) keeps the user on Rosters, on that team, until Drop / Move to IR make it fit: no Lineups, Results or other team (also after a reload).
  const lock = blockedMatchupSide(state.matchup, state.league, easternToday());
  const stage: Stage = lock ? 'roster' : stageRaw;
  // The team shown on Rosters and Lineups (one switch for both pages, so the choice carries across them); each side's edits live in `state.matchup`, so switching loses nothing.
  const [sideRaw, setSide] = useState<TeamKey>(() => remembered<TeamKey>(SIDE_KEY, ['me', 'opponent']) ?? 'opponent');
  const side: TeamKey = lock ?? sideRaw;
  useEffect(() => {
    remember(STAGE_KEY, stage);
    remember(SIDE_KEY, side);
  }, [stage, side]);
  // Leaving the planner inside the app forgets both (a refresh does not run this), so coming back opens the defaults.
  useEffect(() => () => {
    remember(STAGE_KEY, null);
    remember(SIDE_KEY, null);
  }, []);
  // When the lock lifts the user stays on the team (and page) they were resolving, so its roster page can clear its own flag.
  useEffect(() => {
    if (lock) {
      setSide(lock);
      setStage('roster');
    }
  }, [lock]);
  // The opponent screen opens on two choices until an opponent is selected or a new one is started (a pool with players or a saved-team source counts as selected).
  const [pick, setPick] = useState<'new' | 'existing' | null>(null);
  const [askNew, setAskNew] = useState(false);
  // Feedback for choosing an opponent (2026-12-22): the roster / entry area appears lower on the page, so after the render that shows it the page scrolls there unless it is already clearly in view.
  const [reveal, setReveal] = useState<{ what: 'entry' | 'roster'; n: number } | null>(null);
  const choiceRef = useRef<HTMLDivElement>(null);
  const rosterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!reveal) return;
    const target = reveal.what === 'entry' ? choiceRef.current : rosterRef.current ?? choiceRef.current;
    if (!target) return;
    const raf = requestAnimationFrame(() => scrollIntoClearView(target));
    return () => cancelAnimationFrame(raf);
  }, [reveal]);
  // The user's hypothetical working roster is a copy of the saved My Team, made once when the planner opens (and again after New Matchup). It is edited here and never written back.
  // A copy made while My Team was still empty, and never edited, is made again once My Team has players (2026-12-28).
  const copyDue = !state.matchup.me.roster || awaitsMyTeam(state.matchup, state.roster);
  useEffect(() => {
    if (copyDue) dispatch({ type: 'matchupCopyMyTeam' });
  }, [copyDue, dispatch]);
  useEffect(() => {
    if (!sim && stageRaw === 'results') setStage('roster');
  }, [sim, stageRaw]);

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
  // Either working roster over the current league limits (2026-12-22): judged live on today's roster, so a roster made or restored before the settings changed counts too. Such a roster is not planned or simulated with; nothing on it is changed.
  const oppLabel = opp.name?.trim() || 'Opponent';
  const myName = displayTeamName(state);
  const over = { me: overLimit(me.roster ? entriesOn(me.roster, me.events ?? [], easternToday()) : state.roster, state.league), opponent: overLimit(entriesOn(opp.roster, opp.events ?? [], easternToday()), state.league) };
  const blocked = over.me || over.opponent ? correctFirstText([...(over.me ? [myName] : []), ...(over.opponent ? [oppLabel] : [])]) : null;
  const canSimulate = poolSize > 0 && myCount > 0 && dates.length > 0 && !!period && !blocked;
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
  const [newTitle, newMessage] = START_NEW_MATCHUP_CONFIRM.split('\n\n') as [string, string];
  const startNew = () => {
    setAskNew(false);
    dispatch({ type: 'matchupNew' });
    setPeriodMode?.('thisWeek');
    onRateChoice?.({ basis: null, customDays: CUSTOM_DAYS_DEFAULT });
    setStage('roster');
    setSide('opponent');
    setPick(null);
  };

  // The stage switch, on its own row; New Matchup is in the title row (far right) on every stage.
  const stages = (
    <div className="segmented mp-stages" role="group" aria-label="Matchup stage">
      {STAGES.map((st) => (
        <button key={st.id} type="button" aria-pressed={stage === st.id} disabled={(st.id === 'results' && !sim) || (!!lock && st.id !== 'roster')} onClick={() => setStage(st.id)}>
          {st.label}
        </button>
      ))}
    </div>
  );
  const newButton = (
    <>
      <button type="button" className="btn small mp-new" onClick={() => setAskNew(true)}>New Matchup</button>
      {askNew && <ConfirmDialog title={newTitle} message={newMessage} actions={[{ label: 'Cancel', run: () => setAskNew(false) }, { label: 'New Matchup', look: 'primary', run: startNew }]} />}
    </>
  );
  const scenarios = <ScenarioBar rateChoice={rateChoice} onRateChoice={onRateChoice} onOpened={(hasSim) => { setPick(null); setStage(hasSim ? 'results' : 'roster'); }} />;
  const nav = (
    <>
      <div className="mp-nav">{stages}</div>
      {scenarios}
    </>
  );
  if (stage === 'results' && sim) {
    return <MatchupResults sim={sim} pending={pending} canSimulate={canSimulate} blocked={blocked} onSimulateAgain={simulate} nav={nav} newButton={newButton} periodBar={periodBar} rateChoice={rateChoice} onRateChoice={onRateChoice} leaveGuard={leaveGuard} />;
  }

  const oppName = oppLabel;
  // Both opponent-entry buttons stay visible; the chosen one decides what the area below shows (2026-12-22). Before any choice, a saved-team source means Select Existing and a non-empty hand-entered pool means Add New.
  const mode: 'new' | 'existing' | null = pick ?? (opp.source ? 'existing' : poolSize > 0 ? 'new' : null);
  // The My Team / Opponent switch: the same control, in the same place (directly under the stage navigation), on Rosters and on Lineups. It changes the team shown in place.
  const switcher = (
    <div className="segmented mp-side" role="group" aria-label="Team">
      <button type="button" aria-pressed={side === 'me'} disabled={lock === 'opponent'} title={myName} onClick={() => setSide('me')}>{myName}</button>
      <button type="button" className="mp-side-opp" aria-pressed={side === 'opponent'} disabled={lock === 'me'} title={oppName} onClick={() => setSide('opponent')}>{oppName}</button>
    </div>
  );
  const header = (lead?: string) => (
    <section className="tl-top">
      <div className="tl-top-head">
        <h2>Matchup Planner</h2>
        {newButton}
      </div>
      <div className="mp-nav">{stages}</div>
      {scenarios}
      {switcher}
      {lead && <p className="tl-lead">{lead}</p>}
    </section>
  );
  const cta = (next: { label: string; go: () => void; disabled?: boolean } | null, hint: string) => (
    <div className="tl-cta">
      <div className="tl-cta-text">
        {blocked && !lock ? <span className="muted">{blocked}</span> : pending ? <span className="muted">Changes since the last simulation.</span> : <span className="muted">{hint}</span>}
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
            <Ctx.Provider value={teamRosterCtx(root, 'me')}>
              <GuidedAddCtx.Provider value={{ start: (id) => onFull('me', id, true) }}><RosterView key="me" /></GuidedAddCtx.Provider>
            </Ctx.Provider>
          </>
        ) : (
          <>
            <OpponentChoice mode={mode} onPick={(m) => { setPick(m); if (m === 'new') setReveal((r) => ({ what: 'entry', n: (r?.n ?? 0) + 1 })); }} choiceRef={choiceRef} name={opp.name ?? ''} onName={(name) => dispatch({ type: 'matchupOpponentName', name })} />
            {mode === 'existing' && <SavedTeamPicker onUsed={() => setReveal((r) => ({ what: 'roster', n: (r?.n ?? 0) + 1 }))} />}
            {mode !== null && !(mode === 'existing' && !opp.source && poolSize === 0) && (
              <div ref={rosterRef} className="mp-roster-area">
                <Ctx.Provider value={opponentRosterCtx(root)}>
                  <GuidedAddCtx.Provider value={{ start: (id) => onFull('opponent', id, true) }}><RosterView key="opponent" /></GuidedAddCtx.Provider>
                </Ctx.Provider>
              </div>
            )}
          </>
        )}
        {cta({ label: 'Set Lineups', go: () => setStage('lineup'), disabled: poolSize === 0 || !!lock }, lock ? 'Finish this roster to continue.' : poolSize === 0 ? 'Add the opponent’s players to continue.' : `${myName} ${myCount} · ${oppName} ${poolSize} ${poolSize === 1 ? 'player' : 'players'}`)}
      </div>
    );
  }
  const shown = side === 'me' ? { model: meModel, days: meDays, name: 'Your team', size: myCount } : { model: oppModel, days: oppDays, name: oppName, size: poolSize };
  return (
    <div className="stack mp trade-lab tl-build">
      {periodBar}
      {header()}
      {dates.length === 0 ? (
        <div className="empty">Enter a start and end date for your period above.</div>
      ) : shown.size === 0 ? (
        <div className="panel empty">
          <strong>{side === 'me' ? 'Add your players first' : 'Add the opponent’s players first'}</strong>
          <div style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => setStage('roster')}>Rosters</button>
          </div>
        </div>
      ) : over[side] ? (
        <div className="panel empty">
          <strong>Correct this roster before setting lineups</strong>
          <div style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={() => setStage('roster')}>Rosters</button>
          </div>
        </div>
      ) : (
        <TeamLineup key={side} side={side} dates={dates} model={shown.model} days={shown.days} seats={seats} teamName={shown.name} onFull={(id, date) => onFull(side, id, false, date)} />
      )}
      {cta(null, myCount === 0 ? 'Add your players on Rosters to simulate.' : 'Set the lineups, then simulate.')}
    </div>
  );
}

/** The opponent-entry buttons (2026-12-22): two equal, neutral choices side by side that stay visible in both modes; the chosen one only changes the content below them. */
function OpponentChoice({ mode, onPick, choiceRef, name, onName }: { mode: 'new' | 'existing' | null; onPick: (m: 'new' | 'existing') => void; choiceRef: RefObject<HTMLDivElement>; name: string; onName: (name: string) => void }) {
  return (
    <section className="panel mp-choice" aria-label="Choose an opponent">
      <div ref={choiceRef} className="mp-choice-anchor" />
      <div className="mp-choice-actions">
        <button type="button" className="btn" aria-pressed={mode === 'existing'} onClick={() => onPick('existing')}>Select Existing <span className="mp-choice-last">Opponent</span></button>
        <button type="button" className="btn" aria-pressed={mode === 'new'} onClick={() => onPick('new')}>Add New <span className="mp-choice-last">Opponent</span></button>
      </div>
      {mode === 'new' && (
        <label className="mp-opp-name">
          <span className="small muted">Opponent name</span>
          <input type="text" value={name} maxLength={60} placeholder="Opponent’s team name" aria-label="Opponent name" autoComplete="off" onChange={(e) => onName(e.target.value)} />
        </label>
      )}
    </section>
  );
}

/**
 * Start the scenario from a saved Opponent Team (2026-12-18). Choosing one copies its roster and name into this matchup (replacing the pool and its lineups, after a confirmation when the pool
 * has players); the saved team is never written, and edits here stay in the matchup. The line underneath says which saved team is in use, whether the pool was edited here, and whether the
 * saved team changed since (Reload copies it again). Teams with no players cannot be chosen. A deleted team is named as no longer saved; the scenario keeps its players.
 */
function SavedTeamPicker({ onUsed }: { onUsed?: () => void }) {
  const { state, dispatch } = useApp();
  const opp = state.matchup.opponent;
  const teams = state.opponents;
  const src = opp.source;
  const srcTeam = src ? teams.find((t) => t.id === src.teamId) : undefined;
  const edited = !!src && (rosterStamp(opp.roster) !== src.stamp || (opp.events?.length ?? 0) > 0);
  const savedChanged = !!src && !!srcTeam && rosterStamp(srcTeam.roster) !== src.stamp;
  /** A saved team waiting for the answer to "the opponent's players will be replaced". */
  const [asking, setAsking] = useState<string | null>(null);
  const askingTeam = teams.find((t) => t.id === asking);
  const use = (id: string, sure = false) => {
    const team = teams.find((t) => t.id === id);
    if (!team || team.roster.length === 0) return setAsking(null);
    if (opp.roster.length > 0 && !sure) return setAsking(id);
    setAsking(null);
    dispatch({ type: 'matchupUseSavedTeam', teamId: team.id });
    onUsed?.();
  };
  if (teams.length === 0 && !src) return <p className="small muted mp-saved-hint">Save your league’s teams in Teams › Opponent Teams to start from one here.</p>;
  return (
    <div className="mp-saved">
      {askingTeam && (
        <ConfirmDialog
          title={`Start from ${askingTeam.name}?`}
          message={`This replaces the opponent’s players and lineups in this matchup. ${askingTeam.name} itself is not changed.`}
          actions={[{ label: 'Cancel', run: () => setAsking(null) }, { label: 'Start', look: 'primary', run: () => use(askingTeam.id, true) }]}
        />
      )}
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

/** One team's day editor: add a player to its working roster, pick a date, edit the lineup (Set Lineup's editor, scoped to the team shown). */
function TeamLineup({ side, dates, model, days, seats, teamName, onFull }: { side: TeamKey; dates: ISODate[]; model: TeamModel; days: TeamDay[]; seats: Seat[]; teamName: string; onFull: (playerId: string, date: ISODate) => void }) {
  const root = useApp();
  const { state, dispatch, selected, toast } = root;
  const today = easternToday();
  const [picked, setPicked] = useState<ISODate | null>(null);
  const date = picked && dates.includes(picked) ? picked : dates.find((d) => d >= today) ?? dates[0]!;
  const [sheet, setSheet] = useState<{ kind: 'player'; id: string } | { kind: 'fill'; seatKey: string } | null>(null);
  const ctx = teamEditorCtx(root, model, days, seats);
  const pool = side === 'me' ? { roster: state.matchup.me.roster ?? [], events: state.matchup.me.events } : state.matchup.opponent;
  const exclude = useMemo(() => new Set(entriesOn(pool.roster, pool.events ?? [], date).map((e) => e.playerId)), [pool.roster, pool.events, date]);
  const edited = dates.some((d) => model.input.overrides[d]);
  // Drop from a lineup day (2027-01-02): dated at the day being viewed, so earlier days keep the player and later dated changes stand.
  const drop: LineupDrop = {
    teamName: side === 'me' ? state.teamName || 'Your Team' : teamName,
    request: (playerId) => ({ type: 'apply', ops: [{ kind: 'drop', playerId, date, fromLineup: true }] }),
    transact: side === 'me' ? root.transactMine : root.transactOpponent,
    commit: root.dispatch,
  };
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
          alreadyIn={`on ${side === 'me' ? 'your' : `${teamName}’s`} roster.`}
          onPick={(p) => {
            // The team's own working roster (the league's limits apply): a search addition is a transaction dated on the day being viewed, not an import. A full roster opens the guided Add with this player.
            const req = { type: 'apply' as const, ops: [{ kind: 'add' as const, playerId: p.id, date, fromLineup: true }] };
            const plan = side === 'me' ? root.transactMine(req) : root.transactOpponent(req);
            if (refusedOnlyForFullRoster(plan)) return onFull(p.id, date);
            if (!plan.valid) return toast(plan.errors[0]?.message ?? `${p.name} could not be added`);
            dispatch({ type: 'rosterTransaction', plan });
            toast(`Added ${p.name}`);
          }}
        />
      </section>
      <div className="lu">
        <FitSummary window={{ ...selected, dates }} owner={side === 'me' ? 'your' : `${teamName}’s`} />
        <PeriodOverview window={{ ...selected, dates }} date={date} onDate={setPicked} part="calendar" />
        <DayLineup date={date} onPlayer={(id) => setSheet({ kind: 'player', id })} onFill={(seatKey) => setSheet({ kind: 'fill', seatKey })} />
        {sheet?.kind === 'player' && <PlayerSheet playerId={sheet.id} date={date} drop={drop} onClose={() => setSheet(null)} />}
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

/** Scroll `el` into a comfortable place below the sticky navigation unless it is already clearly in view (its top between the navigation and the lower part of the window). */
/**
 * The Start a new matchup confirmation (approved wording 2026-12-22, Confirmed): a title question, then one sentence. It does exactly what it says: the current matchup's team edits and lineups
 * are cleared; My Team, the saved teams and the saved scenarios are untouched (`matchupNew` never writes them).
 */
export const START_NEW_MATCHUP_CONFIRM = 'Start a new matchup?\n\nThis resets the current matchup’s team edits and lineups. Your saved teams and scenarios stay intact.';

export function scrollIntoClearView(el: HTMLElement) {
  if (typeof window.scrollTo !== 'function') return;
  const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
  const top = bar ? Math.max(0, bar.bottom) : 0;
  const rect = el.getBoundingClientRect();
  const vh = window.innerHeight || 0;
  if (rect.top >= top + 8 && rect.top <= vh * 0.6) return;
  window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - top - 12), behavior: 'smooth' });
}
