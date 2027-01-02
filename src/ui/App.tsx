import { CUSTOM_TOTAL_ID, DEFAULT_PERIOD_MODE, FULL_PLAYOFFS_ID, PERIOD_MODES, periodSelection, periodsOverlap, restoreSavedPeriod, roundChosen, savedPeriodOf, type PeriodMode } from './periodModes.ts';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { trackTabView } from '../analytics.ts';
import { pageTitle } from './pageTitle.ts';
import { applyEligibility } from '../domain/eligibility.ts';
import { applyInjuries } from '../domain/injury.ts';
import { buildPlayerLookup, isStale, loadDataset, type DataStatus } from '../data/load.ts';
import { dayCount, eachDate, formatRange, formatShort, isValidISODate, easternToday, nextWeek, thisWeek } from '../domain/dates.ts';
import { expandSeats, legacyFreezes, optimizeDatesOn, summarize, type DayResult, type LineupPlayer } from '../domain/optimizer.ts';
import { isLeagueComplete } from '../domain/league.ts';
import { describeGaps } from '../domain/setupGaps.ts';
import { matchupIdMigrations } from '../state/matchupState.ts';
import { entriesOn, timelineRosters } from '../domain/rosterTimeline.ts';
import { blockedRoster, leaveText, type Blocked } from '../domain/rosterResolve.ts';
import type { ISODate, Player, RosterEntry } from '../domain/types.ts';
import type { TransactionRequest } from '../domain/rosterTransactions.ts';
import { commitOrTell, planFor, refusesIr, routeRosterAction, type RouteEnv } from '../state/rosterRouting.ts';
import { useToday } from './useToday.ts';
import type { SaveProblem } from '../state/safeStore.ts';
import { OLD_STORAGE_KEY, SAVE_PROBLEM_NOTICE, STORAGE_KEY, openSavedState, reducer, type Action, type AppState, leagueSetupGaps, setupNeeds, effectiveState } from '../state/appState.ts';
import { FirstGameReminder } from './FirstGameReminder.tsx';
import { LoadDiagnostic } from './common.tsx';
import brandMark from '../assets/calendarstick-mark.svg';
import { Ctx, useApp, type AppCtx, type Window } from './context.ts';
import { AboutView } from './About.tsx';
import { EvaluatorView } from './Evaluator.tsx';
import { ContactForm } from './Contact.tsx';
import { TeamsView } from './Teams.tsx';
import { PlayerCardHost, PlayerCardProvider } from './PlayerCard.tsx';
import { GuidedAdd } from './GuidedAdd.tsx';
import { TradeTargetCtx } from './tradeContext.ts';
import { GuidedAddCtx, IrSwapCtx } from './guidedAddContext.ts';
import type { LeaveGuard } from './useLeaveGuard.ts';
import { useGuidedAddFlow, useIrSwapFlow } from './guidedAddFlow.ts';
import { LineupView } from './Lineup.tsx';
import { GridView, RankingsView } from './Rankings.tsx';
import { LeagueSettingsPage } from './Settings.tsx';
import { TradesView } from './Trades.tsx';
import { MatchupView } from './Matchup.tsx';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import type { RateChoice } from './TradeImpact.tsx';
import { useAutoPeriod } from './useAutoPeriod.ts';
import { samePeriod, type SavedPeriod } from '../state/simSnapshot.ts';

const TABS = [
  // Order and labels: owner decision 2026-11-24 (Schedules and Grid were one "Team Schedules" page).
  { id: 'rankings', label: 'Schedules' },
  { id: 'grid', label: 'Grid' },
  { id: 'lineup', label: 'Lineup' },
] as const;
/**
 * The Stats Normalizer's destination (no period bar). My Players was removed on 2026-12-22 (owner decision, Confirmed): Player Rankings already offers the Fantasy Team filter. An old #evaluator link
 * opens Player Rankings (see `tabFromHash`).
 */
const EVALUATOR_TABS = [{ id: 'player-rankings', label: 'Player Rankings' }] as const;
/**
 * Teams (Batch 1, 2026-12-13): the home of persistent team management, between Trade Lab and Settings. My Team is the roster page that used to be Settings' My Roster tab; it keeps the id `roster`
 * so #roster (old links, bookmarks, the app's own callers) opens it. Unified 2026-12-22: one Teams page with a selector (My Team and the saved Opponent Teams); the old #opponent-teams link opens it (see `tabFromHash`).
 */
const TEAMS_TABS = [{ id: 'roster', label: 'Teams' }] as const;
/** Settings holds League Settings only (one destination, so no second row). */
const SETTINGS_TABS = [{ id: 'league-settings', label: 'League Settings' }] as const;
/** Trade Lab is its own top-level destination (owner decision 2026-12-03); #trades is unchanged. */
const TRADE_TABS = [{ id: 'trades', label: 'Trade Lab' }] as const;
/** Matchup Planner (2026-12-09, Testing): its own top-level destination between Stats Normalizer and Trade Lab. */
const MATCHUP_TABS = [{ id: 'matchup', label: 'Matchup Planner' }] as const;
const ALL_TABS = [...TABS, ...EVALUATOR_TABS, ...MATCHUP_TABS, ...TRADE_TABS, ...TEAMS_TABS, ...SETTINGS_TABS];
type TabId = (typeof ALL_TABS)[number]['id'];
const isEvaluatorTab = (t: TabId) => EVALUATOR_TABS.some((e) => e.id === t);
const isTeamsTab = (t: TabId) => TEAMS_TABS.some((e) => e.id === t);
const isSettingsTab = (t: TabId) => SETTINGS_TABS.some((e) => e.id === t);
const isTradeTab = (t: TabId) => TRADE_TABS.some((e) => e.id === t);
/** The pages where a Player Card may change My Team (an allow-list: Matchup Planner, Trade Lab and any page not listed offer no roster action). */
const CARD_ACTION_TABS: readonly string[] = ['rankings', 'grid', 'lineup', 'player-rankings', 'roster'];
const isMatchupTab = (t: TabId) => MATCHUP_TABS.some((e) => e.id === t);

/** The product areas (primary navigation), in this order; each shows its own destinations beneath. */
type AreaId = 'planner' | 'evaluator' | 'matchup' | 'trades' | 'teams' | 'settings';
export const AREAS: { id: AreaId; label: string; first: TabId }[] = [
  { id: 'planner', label: 'Games Optimizer', first: 'rankings' },
  { id: 'evaluator', label: 'Stats Normalizer', first: 'player-rankings' },
  { id: 'matchup', label: 'Matchup Planner', first: 'matchup' },
  { id: 'trades', label: 'Trade Lab', first: 'trades' },
  { id: 'teams', label: 'Teams', first: 'roster' },
  { id: 'settings', label: 'Settings', first: 'league-settings' },
];
export const AREA_TABS: Record<AreaId, readonly { id: TabId; label: string }[]> = { planner: TABS, evaluator: EVALUATOR_TABS, matchup: MATCHUP_TABS, trades: TRADE_TABS, teams: TEAMS_TABS, settings: SETTINGS_TABS };
export const areaOf = (t: TabId): AreaId => (isEvaluatorTab(t) ? 'evaluator' : isTeamsTab(t) ? 'teams' : isSettingsTab(t) ? 'settings' : isTradeTab(t) ? 'trades' : isMatchupTab(t) ? 'matchup' : 'planner');

const isAboutHash = () => globalThis.location?.hash === '#about';

function tabFromHash(): TabId {
  const h = globalThis.location?.hash.replace('#', '');
  if (h === 'evaluator') return 'player-rankings';
  if (h === 'opponent-teams') return 'roster';
  return (ALL_TABS.find((t) => t.id === h)?.id ?? 'rankings') as TabId;
}

export function App() {
  const [saved] = useState(openSavedState);
  const initial = saved.initial;
  const [state, dispatch] = useReducer(reducer, initial);
  const [status, setStatus] = useState<DataStatus>({ state: 'loading' });
  const [tab, setTab] = useState<TabId>(() => {
    // A roster still being resolved after an import (also after a reload) is where the user must stay (2026-12-21).
    const lock = blockedRoster(initial, easternToday());
    return lock ? lock.tab : tabFromHash();
  });
  // The Matchup Planner's production-rate selection lives here (in memory) so leaving the planner and coming back keeps it; Trade Lab keeps its own.
  // With a saved scenario open the choice is kept with it (`matchup.rate`), so a refresh keeps it and a later Save cannot replace the scenario's own with the default (2026-12-26).
  const [mpRateHeld, setMpRateHeld] = useState<RateChoice>(initial.matchup.rate ?? { basis: null, customDays: CUSTOM_DAYS_DEFAULT });
  const mpRate = state.matchup.rate ?? mpRateHeld;
  const setMpRate = useCallback((rate: RateChoice) => {
    setMpRateHeld(rate);
    dispatch({ type: 'matchupSetRate', rate });
  }, []);
  const [about, setAbout] = useState(isAboutHash);
  const [contactOpen, setContactOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [saveProblem, setSaveProblem] = useState<SaveProblem | undefined>(undefined);

  useEffect(() => {
    loadDataset()
      .then((data) => setStatus({ state: 'ready', data, stale: isStale(data) }))
      .catch((err: Error) => setStatus({ state: 'error', message: err.message }));
  }, []);

  // Every change is saved (only what changed here: safeStore.ts). What another tab had saved in the meantime comes back and is shown; it is saved already, so showing it writes nothing.
  const latest = useRef(state);
  // At once: whatever comes next (another tab's next save, a click) must start from it, or saving that would undo what is shown here.
  const show = useCallback((value: AppState) => flushSync(() => dispatch({ type: 'load', state: value })), []);
  // Tabs of the old version are shown it once nothing has changed for a moment, or as this page is left.
  const telling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tellSoon = useCallback(() => {
    clearTimeout(telling.current);
    telling.current = setTimeout(saved.tell, 300);
  }, [saved]);
  useEffect(() => {
    latest.current = state;
    const { problem, value } = saved.save(state);
    setSaveProblem(problem);
    if (value) queueMicrotask(() => show(value)); // (not while React is still drawing)
    tellSoon();
  }, [state, saved, show, tellSoon]);

  // Another tab (or the other Playoff Planner site on this domain) saved changes: show them here
  // at once, so this page never displays, or later re-saves, a stale lineup. A browser may not tell a
  // page in the background, so it also looks when it comes back into view.
  useEffect(() => {
    const refresh = (write?: StorageEvent) => {
      const { problem, value } = saved.refresh(latest.current, write);
      if (value) show(value);
      else if (problem) setSaveProblem(problem);
      tellSoon();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY || e.key === OLD_STORAGE_KEY) refresh(e.key === OLD_STORAGE_KEY ? e : undefined);
    };
    const onShow = () => (document.visibilityState === 'visible' ? refresh() : saved.tell());
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('pagehide', saved.tell);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('pagehide', saved.tell);
      clearTimeout(telling.current);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [saved, show, tellSoon]);

  // GA4: the Google tag counts the initial load; count each later tab change once.
  const trackedTab = useRef(tab);
  useEffect(() => {
    if (tab === trackedTab.current) return;
    trackedTab.current = tab;
    trackTabView(ALL_TABS.find((t) => t.id === tab)!.label);
  }, [tab]);

  // The browser-tab title follows the current destination (About included).
  useEffect(() => {
    document.title = pageTitle(about ? 'About' : ALL_TABS.find((t) => t.id === tab)!.label);
  }, [about, tab]);

  // League Settings, Individual Player Production Rates and Player Stat Corrections register here while they have unsaved edits: they ask, and then run the navigation the user chose.
  const leaveGuard: LeaveGuard = useRef(null);
  // An import that left a roster over the league's limit: the roster page cannot be left until the ordinary Drop / Move to IR controls make it fit (`src/domain/rosterResolve.ts`).
  const lockRef = useRef<Blocked | null>(null);
  lockRef.current = blockedRoster(state, easternToday());
  const lockedAway = (to: TabId | 'about') => {
    const lock = lockRef.current;
    if (!lock || to === lock.tab) return false;
    const st = stateRef.current;
    const t = lock.tab === 'roster' && !lock.teamId ? { roster: st.roster, rosterEvents: st.rosterEvents } : lock.tab === 'matchup' ? { roster: st.matchup[lock.side].roster ?? [], rosterEvents: st.matchup[lock.side].events ?? [] } : { roster: st.opponents.find((o) => o.id === lock.teamId)!.roster, rosterEvents: [] as never[] };
    setToastMsg(leaveText(entriesOn(t.roster, t.rosterEvents, easternToday()), stateRef.current.league));
    return true;
  };
  const stateRef = useRef(state);
  stateRef.current = state;
  const tabNow = useRef(tab);
  tabNow.current = tab;
  useEffect(() => {
    // #about opens the About page and keeps the current tab to return to.
    const onHash = () => {
      if (lockRef.current && lockedAway(isAboutHash() ? 'about' : tabFromHash())) {
        history.replaceState(null, '', `#${lockRef.current.tab}`);
        return;
      }
      const hash = location.hash, toAbout = isAboutHash(), to = tabFromHash();
      const open = () => {
        setAbout(toAbout);
        if (!toAbout) setTab(to);
      };
      if (!leaveGuard.current || (!toAbout && to === tabNow.current)) return open();
      // The address stays on this page until the user has answered.
      history.replaceState(null, '', `#${tabNow.current}`);
      leaveGuard.current(() => {
        history.replaceState(null, '', hash);
        open();
      });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3500);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const toast = useCallback((m: string) => setToastMsg(m), []);
  // Each product area reopens on the destination last used in it (this visit only).
  const area = areaOf(tab);
  const lastTab = useRef<Partial<Record<AreaId, TabId>>>({});
  lastTab.current[area] = tab;
  const go = (id: TabId) => {
    if (lockedAway(id)) return;
    const open = () => {
      history.replaceState(null, '', `#${id}`);
      setTab(id);
      setAbout(false);
    };
    if (id !== tab && leaveGuard.current) leaveGuard.current(open);
    else open();
  };
  const guided = useGuidedAddFlow<TabId>(tab, about, go, 'roster');
  const irSwap = useIrSwapFlow<TabId>(tab, about, go, 'roster');
  // Trade (Batch C): from a Stats Normalizer card of a player on a persistent Opponent Team. The player joins Trade Lab's draft as an acquisition, as Trade Lab's own search would add them, and Trade Lab opens;
  // nothing is written to any roster here. Reads the stored draft at click time.
  const scenarioRef = useRef(state.scenario);
  scenarioRef.current = state.scenario;
  const goRef = useRef(go);
  goRef.current = go;
  const tradeTarget = useMemo(
    () => ({
      start: (playerId: string) => {
        const sc = scenarioRef.current;
        if (!sc.adds.includes(playerId)) dispatch({ type: 'scenario', scenario: { ...sc, adds: [...sc.adds, playerId] } });
        goRef.current('trades');
      },
    }),
    [],
  );
  // Braces matter: newer browsers return a Promise from scrollTo, and an effect must not return one (React treats it as cleanup).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [about]);
  // Muted "needs your input" marks on League Settings and Roster (2026-11-26), each cleared only by completing it.
  // The roster the app shows is the one rostered today (roster events, Matchup Planner 2.0); `state` stays the stored state (saving, the reducer).
  const today = useToday();
  const effective = useMemo(() => effectiveState(state, today), [state, today]);
  const needs = setupNeeds(effective);
  // What each "!" is waiting for (2026-12-01): League Settings names its incomplete fields, My Team says it is empty. Since Batch 1 (2026-12-13) each has its own area: Settings carries the league mark, Teams the roster mark.
  const leagueText = needs.league ? `League Settings is incomplete: ${describeGaps(leagueSetupGaps(state))}.` : '';
  const rosterText = needs.roster ? 'My Team is empty: add at least one player.' : '';
  const areaHint = (id: AreaId) => (id === 'teams' ? rosterText : id === 'settings' ? leagueText : '');

  return (
    <GuidedAddCtx.Provider value={{ start: guided.start }}>
    <IrSwapCtx.Provider value={irSwap}>
    <TradeTargetCtx.Provider value={tradeTarget}>
    <PlayerCardProvider contextKey={about ? 'about' : tab} actionsAllowed={!about && CARD_ACTION_TABS.includes(tab)} teamsShown={!about && isEvaluatorTab(tab)}>
      <header className="topbar">
        <div className="topbar-inner">
          {/* Approved CalendarStick V1 logo (vector, brand/calendarstick-v1.svg; this is its tight crop) beside the name in the site's own font. */}
          <div className="brand">
            <img src={brandMark} alt="" width={41} height={36} />
            <span>Playoff Planner</span>
          </div>
          {status.state === 'ready' && <FirstGameReminder games={status.data.schedule.games} />}
        </div>
      </header>
      <div className="tabbar">
        <div className="topbar-inner area-row">
          <nav className="areas" aria-label="Product area">
            {AREAS.map((a) => (
              <button
                key={a.id}
                type="button"
                className="area"
                title={areaHint(a.id) || undefined}
                aria-describedby={areaHint(a.id) ? (a.id === 'teams' ? 'needs-roster' : 'needs-league') : undefined}
                aria-current={area === a.id ? 'true' : undefined}
                onClick={() => (about || area !== a.id) && go(lastTab.current[a.id] ?? a.first)}
              >
                {a.label}
                {((a.id === 'teams' && needs.roster) || (a.id === 'settings' && needs.league)) && <NeedsMark />}
              </button>
            ))}
          </nav>
          <span id="needs-league" hidden>{leagueText}</span>
          <span id="needs-roster" hidden>{rosterText}</span>
        </div>
        {/* An area with a single destination (Trade Lab) has no second row: its tab would only repeat the area button. */}
        {AREA_TABS[area].length > 1 && <div className="topbar-inner tabbar-row">
          <nav className={`tabs ${area}-tabs`} role="tablist" aria-label={AREAS.find((a) => a.id === area)!.label}>
            {AREA_TABS[area].map((t) => {
              // Each "needs your input" mark clears on its own (roster has a player / league complete).
              const mark = (t.id === 'roster' && needs.roster) || (t.id === 'league-settings' && needs.league);
              return (
                <button
                  key={t.id}
                  role="tab"
                  id={`tab-${t.id}`}
                  aria-controls={!about && tab === t.id ? 'tabpanel' : undefined}
                  className="tab"
                  aria-selected={!about && tab === t.id}
                  title={mark ? (t.id === 'roster' ? rosterText : leagueText) : undefined}
                  aria-describedby={mark ? (t.id === 'roster' ? 'needs-roster' : 'needs-league') : undefined}
                  onClick={() => go(t.id)}
                >
                  {t.label}
                  {t.id === 'roster' && effective.roster.length > 0 && <span className="count">{effective.roster.length}</span>}
                  {mark && <NeedsMark />}
                </button>
              );
            })}
          </nav>
        </div>}
      </div>
      <main>
        {!about && <h1 className="sr-only">{AREAS.find((a) => a.id === area)!.label}</h1>}
        {saveProblem && <div className="notice" role="alert" style={{ marginBottom: 12 }}>{SAVE_PROBLEM_NOTICE[saveProblem]}</div>}
        {/* The panel for the selected tab (only where a tab row exists). display:contents keeps layout unchanged. */}
        <div
          className="tabpanel"
          {...(!about && AREA_TABS[area].length > 1 ? { role: 'tabpanel', id: 'tabpanel', 'aria-labelledby': `tab-${tab}` } : {})}
        >
        {about && status.state !== 'ready' && <AboutView />}
        {!about && status.state === 'loading' && <div className="empty">Loading NHL schedule…</div>}
        {!about && status.state === 'error' && (
          <div className="notice error">
            <b>Schedule data couldn’t be loaded.</b> Check your connection and reload the page.<LoadDiagnostic what="Schedule data" message={status.message} />
          </div>
        )}
        {status.state === 'ready' && (
          <Ready
            state={effective}
            book={state.roster}
            dispatch={dispatch}
            data={status.data}
            toast={toast}
            saveProblem={saveProblem}
            periodBar={!about && (area === 'planner' || area === 'trades')}
            onTradeLab={!about && tab === 'trades'}
            onMatchup={!about && tab === 'matchup'}
            onOpenSettings={() => go('league-settings')}
          >
            {about && <AboutView />}
            {!about && tab === 'rankings' && <RankingsView onGoRoster={() => go('roster')} />}
            {!about && tab === 'grid' && <GridView />}
            {!about && tab === 'roster' && guided.guidedId && <GuidedAdd incomingId={guided.guidedId} onDone={() => guided.end(false)} onCancel={() => guided.end(true)} />}
            {/* Kept mounted (hidden) while the guided Add is open, so the search tools come back as they were. */}
            {!about && tab === 'roster' && <div style={{ display: guided.guidedId ? 'none' : 'contents' }}><TeamsView onGoLineup={() => go('lineup')} /></div>}
            {!about && tab === 'league-settings' && <LeagueSettingsPage leaveGuard={leaveGuard} />}
            {!about && tab === 'lineup' && <LineupView onGoRoster={() => go('roster')} />}
            {!about && tab === 'trades' && <TradesView leaveGuard={leaveGuard} onGoRoster={() => go('roster')} />}
            {!about && tab === 'matchup' && <MatchupView onGoSettings={() => go('league-settings')} rateChoice={mpRate} onRateChoice={setMpRate} leaveGuard={leaveGuard} />}
            {/* One element for both destinations, so the shared state survives switching between them. */}
            {!about && isEvaluatorTab(tab) && <EvaluatorView page="rankings" onGoRoster={() => go('roster')} />}
          </Ready>
        )}
        </div>
      </main>
      <DataFooter status={status} onContact={() => setContactOpen(true)} />
      {contactOpen && <ContactModal onClose={() => setContactOpen(false)} onSent={() => { setContactOpen(false); setToastMsg('Message sent. Thanks for getting in touch!'); }} />}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </PlayerCardProvider>
    </TradeTargetCtx.Provider>
    </IrSwapCtx.Provider>
    </GuidedAddCtx.Provider>
  );
}

/** The contact form, opened from the footer. */
function ContactModal({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel modal" role="dialog" aria-modal="true" aria-label="Contact">
        <ContactForm onBack={onClose} onSent={onSent} />
      </div>
    </div>
  );
}

/** Subtle footer: data-freshness note (errors are shown in the main area), Contact and the About link. */
function DataFooter({ status, onContact }: { status: DataStatus; onContact: () => void }) {
  const links = (
    <>
      <button type="button" className="foot-link foot-btn" onClick={onContact}>
        Contact
      </button>
      <a className="foot-link" href="#about">
        About
      </a>
    </>
  );
  if (status.state !== 'ready') return <footer className="data-status">{links}</footer>;
  const d = status.data;
  const when = formatShort(d.scheduleFetchedAt.slice(0, 10));
  const title = [
    `NHL ${d.season.slice(0, 4)}–${d.season.slice(6)} regular season: ${d.schedule.games.length} games, ${d.teams.length} teams.`,
    `Schedule and rosters from the NHL, updated ${d.scheduleFetchedAt.replace('T', ' ').slice(0, 16)} UTC.`,
    `Eligibility: ${d.eligibilityDetail}.`,
    ...d.warnings.slice(0, 3),
  ].join('\n');
  return (
    <footer className={`data-status${status.stale ? ' stale' : ''}`}>
      <span title={title}>{status.stale ? `NHL data from ${when}, may be outdated` : `NHL data updated ${when}`}</span>
      {links}
    </footer>
  );
}

/** Which kind of period the app analyzes (see periodModes.ts). Not saved: every visit starts on DEFAULT_PERIOD_MODE. */
type Mode = PeriodMode;
const MODES = PERIOD_MODES;

/** A user-defined period in Custom mode; dates stay empty until filled in. */
interface CustomPeriod {
  id: string;
  name: string;
  start: string;
  end: string;
}
const newCustomPeriod = (): CustomPeriod => ({ id: `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: '', start: '', end: '' });
const isComplete = (p: CustomPeriod) => isValidISODate(p.start) && isValidISODate(p.end) && p.start <= p.end;

export interface PeriodControls {
  mode: Mode;
  setMode: (m: Mode) => void;
  customPeriods: CustomPeriod[];
  setCustomPeriods: (p: CustomPeriod[]) => void;
  customTotal: boolean;
  setCustomTotal: (on: boolean) => void;
}

function Ready(props: {
  state: AppCtx['state'];
  /** The stored roster book: every player the user has had, has or has scheduled (`state.roster` here is only today's roster). */
  book: RosterEntry[];
  dispatch: AppCtx['dispatch'];
  data: AppCtx['data'];
  toast: AppCtx['toast'];
  /** The browser refused the last save of the app's data. */
  saveProblem?: SaveProblem | undefined;
  /** Games Optimizer destinations only (not Stats Normalizer, My Team or About). */
  periodBar: boolean;
  /** Trade Lab is the destination being shown (it opens on Playoffs → Full Playoffs; see periodModes.ts). */
  onTradeLab?: boolean;
  /** The Matchup Planner is the destination being shown: it opens on `defaultMatchupPeriod`, never on Full Playoffs. */
  onMatchup?: boolean;
  onOpenSettings: () => void;
  children: React.ReactNode;
}) {
  const { state, book, dispatch: baseDispatch, toast } = props;
  // The user's league eligibility overrides (League Settings) are applied once, here, to the whole directory: every table, search, filter, lineup, schedule, trade and card below reads the same positions.
  // The user's manual injury statuses are merged the same way (2026-12-15): ESPN's reported status stays in the data, a manual one replaces it for every view and says so on the player.
  const data = useMemo(() => ({ ...props.data, players: applyInjuries(applyEligibility(props.data.players, state.eligibility), state.injuryOverrides) as typeof props.data.players }), [props.data, state.eligibility, state.injuryOverrides]);

  const lookup = useMemo(() => buildPlayerLookup(data.players, applyInjuries(state.customPlayers, state.injuryOverrides) as typeof state.customPlayers), [data.players, state.customPlayers, state.injuryOverrides]);

  // Saved ids that now resolve under a different id (e.g. espn-123 → nhl-456) are migrated once.
  useEffect(() => {
    for (const e of book) {
      const p = lookup.resolve(e.playerId);
      if (p && p.id !== e.playerId) baseDispatch({ type: 'replacePlayer', from: e.playerId, to: p.id });
    }
  }, [lookup, book, baseDispatch]);
  // The same for each Opponent Team's roster.
  useEffect(() => {
    for (const t of state.opponents) {
      for (const e of t.roster) {
        const p = lookup.resolve(e.playerId);
        if (p && p.id !== e.playerId) baseDispatch({ type: 'opponentRoster', id: t.id, action: { type: 'replacePlayer', from: e.playerId, to: p.id } });
      }
    }
  }, [lookup, state.opponents, baseDispatch]);

  // The same for the ids the matchup holds (the opponent's roster, roster-membership intervals, matchup lineups, vacancy records): rewritten once, everywhere.
  useEffect(() => {
    for (const { from, to } of matchupIdMigrations(state.matchup, lookup.resolve)) baseDispatch({ type: 'matchupReplaceId', from, to });
  }, [lookup, state.matchup, baseDispatch]);
  // The same for each saved Matchup scenario (2026-12-23).
  useEffect(() => {
    for (const sc of state.matchupScenarios) for (const { from, to } of matchupIdMigrations(sc.matchup, lookup.resolve)) baseDispatch({ type: 'matchupScenarioReplaceId', id: sc.id, from, to });
  }, [lookup, state.matchupScenarios, baseDispatch]);

  const teams = useMemo(() => new Map(data.teams.map((t) => [t.id, t])), [data.teams]);

  const [mode, setModeState] = useState<Mode>(DEFAULT_PERIOD_MODE);
  // The Playoffs round the user chose this session (2026-12-07). Not saved: an untouched Playoffs period shows Full Playoffs, whatever round an older save holds.
  const [chosenRound, setChosenRound] = useState<string | null>(null);
  const [customPeriods, setCustomPeriods] = useState<CustomPeriod[]>(() => [newCustomPeriod()]);
  const [customTotal, setCustomTotal] = useState(false);

  // Playoff rounds and "Full Playoffs", as before; Team Schedules also uses them for context.
  const playoffWindows = useMemo<Window[]>(() => {
    const rounds = state.periods.map((p) => ({ ...p, dates: eachDate(p.start, p.end) }));
    const all = [...new Set(rounds.flatMap((r) => r.dates))].sort();
    const out: Window[] = [...rounds];
    if (all.length) out.push({ id: 'all', name: 'Full Playoffs', start: all[0]!, end: all[all.length - 1]!, dates: all });
    return out;
  }, [state.periods]);

  const today = easternToday();
  const weekWindow = useMemo<Window>(() => {
    const { start, end } = nextWeek(today);
    return { id: 'week', name: 'Next Week', start, end, dates: eachDate(start, end) };
  }, [today]);

  const thisWeekWindow = useMemo<Window>(() => {
    const { start, end } = thisWeek(today);
    return { id: 'thisWeek', name: 'This Week', start, end, dates: eachDate(start, end) };
  }, [today]);

  const customWindows = useMemo<Window[]>(() => {
    const out: Window[] = customPeriods.flatMap((p, i) =>
      isComplete(p) ? [{ id: p.id, name: p.name.trim() || `Period ${i + 1}`, start: p.start, end: p.end, dates: eachDate(p.start, p.end) }] : [],
    );
    const all = [...new Set(out.flatMap((w) => w.dates))].sort();
    if (customTotal && all.length) out.push({ id: CUSTOM_TOTAL_ID, name: 'Total', start: all[0]!, end: all[all.length - 1]!, dates: all });
    return out;
  }, [customPeriods, customTotal]);

  const windows = mode === 'thisWeek' ? [thisWeekWindow] : mode === 'week' ? [weekWindow] : mode === 'playoffs' ? (props.onMatchup ? playoffWindows.filter((w) => w.id !== FULL_PLAYOFFS_ID) : playoffWindows) : customWindows;
  // Playoffs default to Full Playoffs (until a round is chosen this session); Custom to its first period. Neither has a window until one exists.
  const selection = periodSelection(mode, chosenRound, state.selection);
  const selected: Window | undefined = windows.find((w) => w.id === selection) ?? windows[0];

  // Automatic period defaults (Trade Lab 2026-12-06, Matchup Planner 2026-12-09/10), owned by one mechanism (`useAutoPeriod`): each applies while the user has chosen no period this visit, the period the
  // visit had is restored on returning to an ordinary area, and a deliberate choice stands everywhere (see periodModes.ts `autoPeriodStep`). A feature's own saved period (the last simulated trade, the
  // planned matchup) is applied whenever it is opened. Matchup Planner's default is This Week (owner decision 2026-12-10, superseding the playoff-round default); Trade Lab's is Playoffs, Full Playoffs.
  const { chose: chosePeriod, settled, restore: restorePick } = useAutoPeriod({
    dest: props.onTradeLab ? 'tradeLab' : props.onMatchup ? 'matchup' : 'other',
    pick: { mode, round: chosenRound, customPeriods, customTotal },
    apply: (p) => {
      setModeState(p.mode);
      setChosenRound(p.round);
      if (p.customPeriods) setCustomPeriods(p.customPeriods);
      if (p.customTotal !== undefined) setCustomTotal(p.customTotal);
    },
    defaultFor: (feature) => {
      const saved = feature === 'tradeLab' ? state.tradeSim?.period : state.matchup.period;
      if (saved) return { pick: restoreSavedPeriod(saved, { thisWeek: thisWeekWindow, week: weekWindow, rounds: playoffWindows }), restored: true };
      return { pick: feature === 'tradeLab' ? { mode: 'playoffs', round: null } : { mode: 'thisWeek', round: null } };
    },
  });
  const setMode = (m: Mode) => {
    chosePeriod();
    setModeState(m);
  };
  // Roster transactions (Matchup Planner 2.0, Batch 2): the stored state (the book, not today's roster) is what plans are made from, read through a ref so `dispatch` keeps its identity.
  const stored = useMemo(() => ({ ...state, roster: book }), [state, book]);
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const planEnvRef = useRef<RouteEnv>({ today: easternToday(), schedule: data.schedule, slots: state.league.slots, resolve: lookup.resolve });
  planEnvRef.current = { today: easternToday(), schedule: data.schedule, slots: state.league.slots, resolve: lookup.resolve };
  const transact = useCallback((req: TransactionRequest, extra?: readonly Player[]) => planFor(storedRef.current, 'me', { ...planEnvRef.current, today: easternToday() }, req, extra), []);
  const transactOpponent = useCallback((req: TransactionRequest, extra?: readonly Player[]) => planFor(storedRef.current, 'opponent', { ...planEnvRef.current, today: easternToday() }, req, extra), []);
  const transactMine = useCallback((req: TransactionRequest, extra?: readonly Player[]) => planFor(storedRef.current, 'mine', { ...planEnvRef.current, today: easternToday() }, req, extra), []);
  const dispatch = useCallback(
    (a: Action) => {
      if (a.type === 'select') {
        chosePeriod();
        setChosenRound((cur) => roundChosen(mode, cur, a.selection));
      }
      if (refusesIr(a, planEnvRef.current.resolve)) return; // fantasy IR needs an explicit injury designation, also for the legacy actions of a save with no timeline
      // A legacy roster action on a save with a timeline becomes a planner transaction here, where the schedule is known.
      const routed = routeRosterAction(storedRef.current, a, { ...planEnvRef.current, today: easternToday() });
      if (routed) {
        for (const r of routed) commitOrTell(storedRef.current, r, baseDispatch, toast);
        return;
      }
      commitOrTell(storedRef.current, a, baseDispatch, toast);
    },
    [mode, baseDispatch, chosePeriod, toast],
  );
  // The period a feature saved with its work follows the period bar while that feature is shown (once the default it applied is on screen).
  const savedPeriod = selected ? savedPeriodOf(mode, chosenRound, selected) : undefined;
  useEffect(() => {
    if (!savedPeriod || !settled({ mode, round: chosenRound })) return;
    if (props.onMatchup && !samePeriod(state.matchup.period, savedPeriod)) baseDispatch({ type: 'matchupSetPeriod', period: savedPeriod });
    if (props.onTradeLab && state.tradeSim && !samePeriod(state.tradeSim.period, savedPeriod)) baseDispatch({ type: 'tradeSimPeriod', period: savedPeriod });
  }, [props.onMatchup, props.onTradeLab, savedPeriod?.mode, savedPeriod?.round, savedPeriod?.start, savedPeriod?.end, savedPeriod?.name, state.matchup.period, state.tradeSim]); // eslint-disable-line react-hooks/exhaustive-deps

  const playersMap = useMemo(() => {
    const m = new Map<string, Player>();
    for (const e of book) {
      const p = lookup.resolve(e.playerId);
      if (p) m.set(e.playerId, p);
    }
    return m;
  }, [book, lookup]);
  // Roster events (Matchup Planner 2.0): today's roster, and the roster of each date plus the book's players for window totals (src/domain/rosterTimeline.ts). Without events there is only
  // today's roster (the whole roster) and every date uses it, as before.
  const { lineupPlayers, rosterOn, bookPlayers } = useMemo(() => timelineRosters(book, state.rosterEvents, state.roster, playersMap), [book, state.rosterEvents, state.roster, playersMap]);

  // Days edited with the old Start/Sit buttons are saved as exact lineups (once), so later
  // star changes leave every manually edited day as it is. What the user sees is unchanged.
  useEffect(() => {
    if (!isLeagueComplete(state.league)) return;
    for (const [date, override] of legacyFreezes(state.manual, rosterOn ?? (() => lineupPlayers), expandSeats(state.league.slots), data.schedule)) dispatch({ type: 'setManual', date, override });
  }, [state.manual, state.league, lineupPlayers, rosterOn, data.schedule, dispatch]);

  const allDates = useMemo(() => [...new Set(windows.flatMap((w) => w.dates))].sort(), [windows]);
  const days = useMemo(
    () => optimizeDatesOn(allDates, rosterOn ?? (() => lineupPlayers), state.league, data.schedule, state.manual),
    [allDates, lineupPlayers, rosterOn, state.league, data.schedule, state.manual],
  );

  const summarizeWindow = useCallback(
    (w: Window, d: Map<ISODate, DayResult> = days, roster: LineupPlayer[] = bookPlayers ?? lineupPlayers) =>
      summarize(w.dates.map((x) => d.get(x)!).filter(Boolean), roster, w.start, w.end),
    [days, lineupPlayers, bookPlayers],
  );

  // An empty Custom mode has no window yet: the tabs wait for dates, but settings still work.
  const placeholder: Window = { id: 'none', name: 'Custom', start: weekWindow.start, end: weekWindow.end, dates: [] };
  const ctx: AppCtx = {
    state,
    dispatch,
    data,
    resolve: lookup.resolve,
    teams,
    windows,
    playoffWindows,
    weekWindow,
    selected: selected ?? placeholder,
    lineupPlayers,
    ...(rosterOn ? { rosterOn, rosterBook: book } : {}),
    ...(bookPlayers ? { bookPlayers } : {}),
    days,
    summarizeWindow,
    toast,
    transact,
    transactOpponent,
    transactMine,
    openSettings: props.onOpenSettings,
    period: savedPeriod,
    setPeriodMode: setMode,
    restoreMatchupPeriod: (p: SavedPeriod) => restorePick(restoreSavedPeriod(p, { thisWeek: thisWeekWindow, week: weekWindow, rounds: playoffWindows })),
    saveProblem: props.saveProblem,
  };
  const controls: PeriodControls = { mode, setMode, customPeriods, setCustomPeriods, customTotal, setCustomTotal };
  // The Matchup Planner places the period bar itself, at the top of every stage (2026-12-10: the results too; they stay those of the period that was simulated, and changing the period flags them as changed).
  if (props.onMatchup) ctx.periodBar = <PeriodBar {...controls} hasWindow={!!selected} />;
  return (
    <Ctx.Provider value={ctx}>
      {props.periodBar && <PeriodBar {...controls} hasWindow={!!selected} />}
      {/* The league summary line shows only on the Roster tab (in-page); removed from the other tabs 2026-11-26. */}
      {props.periodBar && !selected ? <div className="empty">Enter a start and end date for your period above.</div> : props.children}
      <PlayerCardHost />
    </Ctx.Provider>
  );
}

function PeriodBar(props: PeriodControls & { hasWindow: boolean }) {
  const { mode, setMode } = props;
  const { dispatch, windows, selected, data } = useApp();
  const outOfSeason =
    props.hasWindow &&
    data.schedule.firstDate &&
    data.schedule.lastDate &&
    (selected.start < data.schedule.firstDate || selected.end > data.schedule.lastDate);
  const rangeLabel = (
    <span className="range-label">
      {formatRange(selected.start, selected.end)}{' '}
      <span className="muted">
        · {selected.dates.length === dayCount(selected.start, selected.end) ? `${selected.dates.length} days` : `${selected.dates.length} days in rounds`}
      </span>
    </span>
  );
  return (
    <div className="periodbar">
      <div className="period-modes">
        <div className="segmented mode-toggle" role="group" aria-label="Period">
          {MODES.map((m) => (
            <button key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        {(mode === 'week' || mode === 'thisWeek') && (
          // Its own line directly under the period selector (2026-11-28), where Playoffs and Custom show their range.
          <span className="small muted week-range">{formatRange(selected.start, selected.end)}</span>
        )}
      </div>
      {mode !== 'week' && mode !== 'thisWeek' && (
        <div className="period-controls">
          {windows.length > 0 && (
            <div className="segmented" role="group" aria-label="Date range">
              {windows.map((w) => (
                <button key={w.id} aria-pressed={selected.id === w.id} onClick={() => dispatch({ type: 'select', selection: w.id })}>
                  {w.name}
                </button>
              ))}
            </div>
          )}
          {props.hasWindow && rangeLabel}
          {outOfSeason && <span className="badge warn">Partly outside the NHL regular season</span>}
        </div>
      )}
      {mode === 'custom' && <CustomEditor {...props} />}
    </div>
  );
}

/** Custom mode's periods: any number, each with a name and any dates, plus an optional Total across them. */
export function CustomEditor({ customPeriods, setCustomPeriods, customTotal, setCustomTotal }: PeriodControls) {
  const update = (i: number, patch: Partial<CustomPeriod>) => setCustomPeriods(customPeriods.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const anyComplete = customPeriods.some(isComplete);
  return (
    <div className="custom-periods">
      {customPeriods.map((p, i) => {
        const label = p.name.trim() || `Period ${i + 1}`;
        return (
          <div key={p.id} className="custom-row">
            <input aria-label={`Period ${i + 1} name`} placeholder={`Period ${i + 1}`} value={p.name} onChange={(e) => update(i, { name: e.target.value })} />
            <span className="date-inputs">
              <input type="date" aria-label={`${label} start date`} value={p.start} onChange={(e) => update(i, { start: e.target.value })} />
              –
              <input type="date" aria-label={`${label} end date`} value={p.end} onChange={(e) => update(i, { end: e.target.value })} />
            </span>
            {p.start && p.end && p.start > p.end && <span className="badge bad">End is before start</span>}
            <button className="icon-btn" aria-label={`Delete ${label}`} onClick={() => setCustomPeriods(customPeriods.filter((_, k) => k !== i))}>
              ✕
            </button>
          </div>
        );
      })}
      <div className="row-actions">
        <button className="btn small" onClick={() => setCustomPeriods([...customPeriods, newCustomPeriod()])}>
          Add period
        </button>
        {customTotal ? (
          <button className="btn small ghost" onClick={() => setCustomTotal(false)}>
            Remove Total
          </button>
        ) : (
          <button className="btn small ghost" disabled={!anyComplete} title="A Total period spanning all your periods" onClick={() => setCustomTotal(true)}>
            Add Total
          </button>
        )}
      </div>
      {customTotal && periodsOverlap(customPeriods.filter(isComplete)) && <p className="small muted custom-overlap-note">Overlapping dates are counted only once in the combined total.</p>}
    </div>
  );
}

/** Small, muted "!" marking a section that still needs the user's input (described by the button.s title and #needs-league / #needs-roster). */
function NeedsMark() {
  return (
    <span className="needs-mark" aria-hidden="true">
      !
    </span>
  );
}
