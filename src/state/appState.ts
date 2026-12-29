import { easternToday, isValidISODate } from '../domain/dates.ts';
import { DEFAULT_LEAGUE, DEFAULT_PERIODS, NEW_USER_LEAGUE, isLeagueComplete, validateLeague } from '../domain/league.ts';
import { loadEligibility, type EligibilityOverrides } from '../domain/eligibility.ts';
import { tradeCapacity } from '../domain/roster.ts';
import { loadInjuryOverrides, type InjuryOverrides } from '../domain/injury.ts';
import { isEmptyOverride, type DayOverride } from '../domain/optimizer.ts';
import { DEFAULT_SCORING, isScoringComplete, loadScoring, type ScoringSettings } from '../domain/scoring.ts';
import { leagueGaps, type SetupGap } from '../domain/setupGaps.ts';
import {
  awaitsMyTeam, clearOverrides, emptyMatchup, loadMatchup, migrateMatchupId, myWorkingCopy, nextVacated, opponentFromSavedTeam, pruneVacated, setOverride, setPlayerIntervals, touched, withVacated,
  type MatchupState, type MatchupTeamState, type MembershipInterval, type TeamKey,
} from './matchupState.ts';
import { editPlan } from '../domain/derivedStats.ts';
import { matchupOwner, projectionEdit, replaceParts, setProjectionEdit, settleProjections } from './projectionEdits.ts';
import { cleanScenarioName, loadScenarios, openScenario, scenarioNameIssue, scenarioSnapshot, SCENARIOS_MAX, SCENARIOS_VERSION, loadSavedRate, type MatchupScenario, type SavedRate } from './matchupScenarios.ts';
import { playerRate, setPlayerRate } from './playerRates.ts';
import { blockedMatchupSide, overLimit } from '../domain/rosterResolve.ts';
import { rosterAfterPlan } from '../domain/teamRoster.ts';
import { checkPlan, type PlanInputs, type TransactionPlan, type Side } from '../domain/rosterTransactions.ts';
import { clearUserSet, emptyTxLog, loadTxLog, renameLogPlayer, withUserSet, type TxLog } from '../domain/txLog.ts';
import { appendEvent, entriesOn, hasEvents, isRosteredOn, loadEvents, renameEventPlayer, statusOn, type RosterEvent } from '../domain/rosterTimeline.ts';
import { keepTradeAdjustments, loadTradeSim, type MatchupSim, type SavedPeriod, type TradeSim } from './simSnapshot.ts';
import { hasCopy, isNewerSave, keepCopy, losesData, type ProtectedSave } from './saveProtection.ts';
import { POSITIONS, type ISODate, type LeagueConfig, type Period, type Player, type Position, type RosterEntry } from '../domain/types.ts';

/**
 * Browser storage key. The live and testing sites share one domain (jmaser54.github.io) and so one
 * browser storage; the testing build uses its own key so the two never read or overwrite each other's
 * data. The live site (and local runs) keep 'playoff-optimizer:v1'.
 */
export function storageKeyFor(baseUrl: string): string {
  return /\/fantasy-hockey-schedule-optimizer-testing\/$/.test(baseUrl) ? 'playoff-optimizer-testing:v1' : 'playoff-optimizer:v1';
}
/** Start-up and storage notices (2026-12-23). One wording for "the browser will not keep data" whether it showed at start-up or when a save failed. */
export const UNREADABLE_SAVE_NOTICE = 'Your saved data couldn’t be read, so the app started fresh.';
export const STORAGE_UNAVAILABLE_NOTICE = 'Your browser’s storage is blocked or full, so changes won’t be saved.';

export const STORAGE_KEY = storageKeyFor((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/');
/**
 * The version of the saved data. Raise it whenever a build that does not know the change would misread or lose something the user cares about: builds since 2026-12-26 then refuse to overwrite such a
 * save (saveProtection.ts), and `deserialize` converts older versions before its field loaders run. Not needed for an addition that is safe to lose. Builds from before 2026-12-26 ignore it, so a
 * change they must not touch also needs a new storage key.
 */
export const STATE_VERSION = 1;

/** Hypothetical roster change, applied on top of the saved roster. */
export interface Scenario {
  drops: string[];
  adds: string[];
}

export type Selection = string; // a playoff round id, 'all', or a custom period id (older saves: 'custom')

export interface AppState {
  version: number;
  league: LeagueConfig;
  /** The league's scoring categories (drive the Stats Normalizer, Player Rankings and Player Rater); unconfirmed defaults until the user saves League Settings. */
  scoring: ScoringSettings;
  periods: Period[];
  /** The name of the user's own team, shown at the top of Teams › My Team (2026-12-14). Empty: shown as "My Team". Display only: it never affects the roster, transactions or lineups. */
  teamName: string;
  /**
   * The user has seen the playoff round dates and saved League Settings (2026-12-01). The default dates keep the app working but may not be the
   * user's league's playoff weeks, so until this is true League Settings asks for a review; it is not a missing or invalid setting and does not
   * set `setupNeeds`. Saving League Settings confirms it. A save counts as reviewed only if it holds this confirmation or dates that differ from the defaults.
   */
  periodsReviewed: boolean;
  custom: { start: ISODate; end: ISODate };
  selection: Selection;
  /**
   * The roster BOOK (Matchup Planner 2.0): the entries (stars, position overrides, the legacy IR flag) of every player the user has had, has or has scheduled. With no `rosterEvents` it is
   * exactly the roster. Who is rostered on a given date comes from `rosterEvents` (src/domain/rosterTimeline.ts); the app resolves today's roster once, at the root (`effectiveState`).
   */
  roster: RosterEntry[];
  /** Dated roster membership and IR changes (null date = legacy baseline). Empty for every save that has never used them: the book is then the roster, as before. */
  rosterEvents: RosterEvent[];
  /** The user's transaction log (Batch 2): the operations the planner committed with what each changed, the seats the user chose, and historical seats flagged for review. Empty until the planner is used. */
  txLog: TxLog;
  /** The user's league eligibility overrides (League Settings, 2026-12-02): player key → positions. Browser-local, never in the published data; empty for users who never customize. */
  eligibility: EligibilityOverrides;
  /** The user's manual injury statuses (2026-12-15): player key → status. Global to the player, browser-local, never in the published data; a data refresh never touches them. Separate from every team's IR placement. */
  injuryOverrides: InjuryOverrides;
  /** Players the user created because no data record matched. */
  customPlayers: Player[];
  /** The user's start/sit choices by date, for the saved roster. Dates without choices are fully automatic. */
  manual: Record<ISODate, DayOverride>;
  scenario: Scenario;
  /** The last simulated trade (2026-12-10): a snapshot of the roster and the adds and drops tested, shown on Trade Lab's results until the user simulates again or applies the trade. Null: none yet. */
  tradeSim: TradeSim | null;
  /** Matchup Planner (2026-12-09): the opponent, each team's roster-membership intervals and matchup-only lineups, and vacancy provenance. Separate from `roster` and `manual`. */
  matchup: MatchupState;
  /** The user's persistent Opponent Teams (Batch C): the other fantasy teams of their league, each with its own roster. Independent of `roster` and of `matchup.opponent`. */
  opponents: OpponentTeam[];
  /** Saved Matchup Planner scenarios (2026-12-23): named copies of the whole working `matchup` (see matchupScenarios.ts). Independent of `matchup`, `roster` and `opponents`. Stored as its own versioned collection inside the saved state. */
  matchupScenarios: MatchupScenario[];
  /**
   * My Team's roster was left over the league's limit by an import (2026-12-21) and is still being resolved with the ordinary Drop / Move to IR controls: the user cannot leave the roster page until it fits
   * (`src/domain/rosterResolve.ts`). Saved with the state so it survives a reload. Absent: nothing to resolve.
   */
  resolveImport?: true;
}

/**
 * A persistent Opponent Team (Batch C): another fantasy team in the user's league, kept by the user. It is not an NHL team and not a Matchup Planner scenario (`matchup.opponent` stays a
 * separate, hypothetical pool). Its roster is a plain list of entries (stars, position overrides, the IR flag) with no dated timeline: dropping removes the entry.
 */
export interface OpponentTeam {
  id: string;
  name: string;
  roster: RosterEntry[];
  /** This team's own `resolveImport` (see `AppState.resolveImport`). */
  resolveImport?: true;
}
export const OPPONENT_TEAMS_MAX = 30;

export const TEAM_NAME_MAX = 40;
/** A team name as stored: trimmed, single-spaced, at most `TEAM_NAME_MAX` characters. */
export const cleanTeamName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, TEAM_NAME_MAX);
/** What the app shows for a team name: the saved name, else "My Team". */
export const displayTeamName = (state: Pick<AppState, 'teamName'>): string => state.teamName || 'My Team';

export type TeamNameIssue = 'empty' | 'taken';
/**
 * Why a name cannot be used for an Opponent Team (null: it can). `exceptId` is the team being renamed. A name is taken when another opponent, or the user's own team (as it is shown), has it
 * already, ignoring case and spacing: the Stats Normalizer's pool selector and a Player Card name teams by this name alone.
 */
export function teamNameIssue(state: Pick<AppState, 'teamName' | 'opponents'>, name: string, exceptId?: string): TeamNameIssue | null {
  const clean = cleanTeamName(name);
  if (!clean) return 'empty';
  const key = clean.toLowerCase();
  if (key === displayTeamName(state).toLowerCase()) return 'taken';
  return state.opponents.some((t) => t.id !== exceptId && t.name.toLowerCase() === key) ? 'taken' : null;
}

/** The player ids on the user's own roster today or on any Opponent Team except `exceptTeam` (a player is on one persistent team at a time). */
export function claimedPlayerIds(state: Pick<AppState, 'roster' | 'rosterEvents' | 'opponents'>, today: ISODate, exceptTeam?: string): Set<string> {
  const mine = hasEvents(state.rosterEvents) ? entriesOn(state.roster, state.rosterEvents, today) : state.roster;
  return new Set([...mine.map((e) => e.playerId), ...state.opponents.filter((t) => t.id !== exceptTeam).flatMap((t) => t.roster.map((e) => e.playerId))]);
}

export const EMPTY_SCENARIO: Scenario = { drops: [], adds: [] };

/**
 * What still needs the user's input (2026-11-26): each clears on its own, never by visiting a tab.
 * League Settings also needs confirmed scoring categories (2026-11-28), for new and existing users: the amber "!" prompts the
 * user to confirm the categories so player evaluation reflects their league, not the unconfirmed defaults.
 */
export function setupNeeds(state: Pick<AppState, 'league' | 'roster' | 'scoring'>): { league: boolean; roster: boolean } {
  return { league: !isLeagueComplete(state.league) || !isScoringComplete(state.scoring), roster: state.roster.length === 0 };
}

/** What exactly the League Settings "!" is waiting for (empty when complete; non-empty exactly when `setupNeeds(...).league`). */
export const leagueSetupGaps = (state: Pick<AppState, 'league' | 'scoring'>): SetupGap[] => leagueGaps(state.league, state.scoring);

/** All setup is complete: roster, league and confirmed scoring categories. Unused by the current UI (the Custom Insights page was removed 2026-11-30); kept for the future Insights Engine. */
export function customInsightsReady(state: Pick<AppState, 'league' | 'roster' | 'scoring'>): boolean {
  const n = setupNeeds(state);
  return !n.league && !n.roster;
}

export function initialState(): AppState {
  return {
    version: STATE_VERSION,
    // New users start with a blank league (roster size, IR slots, slot counts); playoff rounds keep their defaults.
    league: structuredClone(NEW_USER_LEAGUE),
    scoring: structuredClone(DEFAULT_SCORING),
    periods: structuredClone(DEFAULT_PERIODS),
    teamName: '',
    periodsReviewed: false,
    custom: { start: DEFAULT_PERIODS[0]!.start, end: DEFAULT_PERIODS[DEFAULT_PERIODS.length - 1]!.end },
    selection: DEFAULT_PERIODS[0]!.id,
    roster: [],
    rosterEvents: [],
    txLog: emptyTxLog(),
    eligibility: {},
    injuryOverrides: {},
    customPlayers: [],
    manual: {},
    scenario: EMPTY_SCENARIO,
    tradeSim: null,
    matchup: emptyMatchup(),
    opponents: [],
    matchupScenarios: [],
  };
}

export type Action =
  | { type: 'select'; selection: Selection }
  | { type: 'setCustom'; start: ISODate; end: ISODate }
  | { type: 'setPeriods'; periods: Period[] }
  | { type: 'setLeague'; league: LeagueConfig }
  | { type: 'setScoring'; scoring: ScoringSettings }
  | { type: 'setEligibility'; eligibility: EligibilityOverrides }
  | { type: 'setInjuryOverrides'; overrides: InjuryOverrides }
  /** `date` (default: today, US Eastern) matters only once the save has roster events: it is when a re-added or dropped player's new status starts. */
  | { type: 'addPlayers'; ids: string[]; /** Imports only (paste, screenshot, import review): warning-only, no limit enforcement. A search or single addition is a `rosterTransaction`. */ source: 'import'; date?: ISODate }
  /** Commits one planner-validated plan atomically (Batch 2). Rejected, state unchanged, when the plan is invalid, stale or does not match its request. `today` (default: today, US Eastern) is for tests. */
  | { type: 'rosterTransaction'; plan: TransactionPlan; today?: ISODate; /** Trade Lab apply: also clears the draft trade and the last simulation, like `scenarioApply`. */ trade?: true }
  | { type: 'removePlayer'; id: string; date?: ISODate }
  | { type: 'updateEntry'; id: string; patch: Partial<Omit<RosterEntry, 'playerId'>>; date?: ISODate }
  | { type: 'replacePlayer'; from: string; to: string }
  | { type: 'addCustomPlayer'; player: Player }
  | { type: 'clearRoster'; date?: ISODate }
  /** `seats`: seat keys the user explicitly chose (protected from reconstruction even when unchanged). Changed seats are protected automatically. */
  | { type: 'setManual'; date: ISODate; override: DayOverride | null; seats?: string[] }
  | { type: 'clearManual'; dates?: ISODate[] }
  /** Move a player to or from IR and save the re-optimized days in one step (`planIrChange`). */
  | { type: 'applyIrChange'; id: string; onIr: boolean; manual: Record<ISODate, DayOverride | null> }
  | { type: 'scenario'; scenario: Scenario }
  | { type: 'setTeamName'; name: string }
  | { type: 'scenarioApply' }
  /** Trade Lab (2026-12-10): save the simulated trade as the last result; keep its period in step while its results are shown. Neither touches the roster or the draft trade. */
  | { type: 'tradeSimulate'; sim: TradeSim }
  | { type: 'tradeSimPeriod'; period: SavedPeriod }
  /** The simulated trade's own adjustments (PP-003), written nowhere else: its timeframe, one player's timeframe (null: the trade's again), one player / game / category value (null: the original projection), and the resets. A player who is not in the simulated trade is refused. */
  | { type: 'tradeSetRate'; rate: SavedRate }
  | { type: 'tradeSetPlayerRate'; playerId: string; rate: SavedRate | null }
  | { type: 'tradeResetPlayerRates' }
  | { type: 'tradeSetProjection'; playerId: string; gameId: string; category: string; value: number | null }
  | { type: 'tradeResetProjections'; playerId?: string }
  /** Matchup Planner (2026-12-10): save the simulated matchup; keep the planned period; start over against another opponent (the user's own vacancy records stay). */
  | { type: 'matchupSimulate'; sim: MatchupSim }
  | { type: 'matchupSetPeriod'; period: SavedPeriod }
  /** The production-rate choice of the open saved scenario, so a refresh keeps it. */
  | { type: 'matchupSetRate'; rate: SavedRate }
  | { type: 'matchupNew' }
  /** Manual projected-stat edits (PP-001, projectionEdits.ts). `matchupDraft` gives an unsaved matchup its identity (nothing if it has one). `matchupSetProjection` sets one player / game / category value, or removes it (null: the original projection), only when `owner` is still the working matchup. */
  | { type: 'matchupDraft'; id: string }
  | { type: 'matchupSetProjection'; owner: string; playerId: string; gameId: string; category: string; value: number | null }
  /** `matchupResetProjections` removes every manual projection edit of the working matchup (both teams), or with `playerId` that player's only; same ownership rule; everything else in it stays. */
  | { type: 'matchupResetProjections'; owner: string; playerId?: string }
  /** One player's own production timeframe in the working matchup (PP-002, playerRates.ts), or null to inherit the matchup's again. Same ownership rule; never touches a projection edit. */
  | { type: 'matchupSetPlayerRate'; owner: string; team: TeamKey; playerId: string; rate: SavedRate | null }
  /** Every player's own timeframe in the working matchup removed (both teams), same ownership rule: all inherit the matchup's again. Everything else in it stays. */
  | { type: 'matchupResetPlayerRates'; owner: string }
  /** Matchup Planner (2026-12-09). Each touches only `matchup`. */
  | { type: 'matchupSetIntervals'; team: TeamKey; playerId: string; intervals: Omit<MembershipInterval, 'playerId'>[] }
  | { type: 'matchupClearIntervals'; team: TeamKey }
  | { type: 'matchupSetOverride'; team: TeamKey; date: ISODate; override: DayOverride | null; seats?: string[] }
  | { type: 'matchupClearOverrides'; team: TeamKey; dates?: ISODate[] }
  | { type: 'matchupOpponentName'; name: string }
  /**
   * Saved Matchup scenarios (2026-12-23). Each touches only `matchupScenarios` and the working matchup's link (`matchup.scenarioId`), except Open, which replaces the working matchup with a copy.
   * `id` and `savedAt` come from the caller so the reducer stays pure; an invalid or taken name, a full list or a missing scenario changes nothing.
   *  - SaveNew: a new scenario from the working matchup, which becomes linked to it. Save: overwrite the linked scenario with the working matchup.
   *  - Open: the working matchup becomes a copy of the scenario, linked to it (a side over the league's limits is locked until fixed). Delete: removes it; a working matchup linked to it stays, unlinked.
   */
  | { type: 'matchupScenarioSaveNew'; id: string; name: string; savedAt: string; rate?: SavedRate }
  | { type: 'matchupScenarioSave'; savedAt: string; rate?: SavedRate }
  | { type: 'matchupScenarioOpen'; id: string }
  | { type: 'matchupScenarioRename'; id: string; name: string }
  | { type: 'matchupScenarioDelete'; id: string }
  /** A player id that now resolves under a different id, rewritten in one saved scenario. */
  | { type: 'matchupScenarioReplaceId'; id: string; from: string; to: string }
  /** Start the scenario opponent from a saved Opponent Team (2026-12-18): its roster and name are copied into `matchup.opponent`, replacing the pool and its lineups. Touches only `matchup`; a missing or empty team changes nothing. */
  | { type: 'matchupUseSavedTeam'; teamId: string }
  /** A roster edit for the opponent's roster only (the same edits the user's roster has); removing a player keeps their ids in the opponent's lineups so a departure stays detectable. */
  | { type: 'matchupOpponentRoster'; action: OpponentRosterAction; /** 'me': the same edit on the user's hypothetical working roster (2026-12-21) instead of the opponent's. */ team?: TeamKey }
  /** Copies the saved My Team roster (with its dated events and log) into `matchup.me` as the hypothetical working roster (2026-12-21). Without `reload` it copies only when there is no copy yet, or only an untouched copy of an empty My Team that has players now (`awaitsMyTeam`); `reload` replaces the copy, its lineups, availability assumptions and intervals. Never writes My Team. */
  | { type: 'matchupCopyMyTeam'; reload?: boolean }
  /** A player id that now resolves under a different id: rewritten everywhere in `matchup`. */
  | { type: 'matchupReplaceId'; from: string; to: string }
  /** Persistent Opponent Teams (Batch C). Each touches only `opponents`. `id` is chosen by the caller so the reducer stays pure; invalid or duplicate names and a full list change nothing. */
  | { type: 'opponentCreate'; id: string; name: string }
  | { type: 'opponentRename'; id: string; name: string }
  | { type: 'opponentDelete'; id: string }
  /** A roster edit for one Opponent Team's roster only (the same edits the user's roster has). A player already on the user's roster or another Opponent Team is not added. */
  | { type: 'opponentRoster'; id: string; action: OpponentRosterAction }
  /** A roster transaction for one Opponent Team (owner request 2026-12-16): a plan made by `planTeamRoster` (the shared planner, the league's roster and IR limits), committed atomically as the plain roster it leaves. Stale, invalid or cross-team plans, and any player another persistent team has, change nothing. */
  | { type: 'opponentTransaction'; id: string; plan: TransactionPlan; today?: ISODate }
  /** Sets (or with null / no players, clears) a team's pending import: My Team's, or the Opponent Team `team`'s. Touches nothing else. */
  | { type: 'setResolveImport'; value: boolean; team?: string }
  /** The same flag for a Matchup Planner working roster (the user's hypothetical `me` or the `opponent`). */
  | { type: 'matchupSetResolve'; team: TeamKey; value: boolean }
  /** Saved data changed in another tab: show it here too. */
  | { type: 'load'; state: AppState };

/** The roster edits the opponent's roster accepts: exactly the user's roster edits, applied to the opponent's entries. */
export type OpponentRosterAction = Extract<Action, { type: 'addPlayers' | 'removePlayer' | 'updateEntry' | 'replacePlayer' | 'clearRoster' }>;

/** Rewrite one player id in every date's choices (null removes it). Dates left without choices are dropped. */
function mapPlayerInManual(manual: AppState['manual'], from: string, to: string | null): AppState['manual'] {
  const out: AppState['manual'] = {};
  const fix = (ids: string[]) => [...new Set(ids.flatMap((id) => (id !== from ? [id] : to ? [to] : [])))];
  for (const [date, o] of Object.entries(manual)) {
    const next: DayOverride = { start: fix(o.start), sit: fix(o.sit) };
    // An exact lineup keeps its seats; a removed player leaves their seat empty.
    if (o.lineup) next.lineup = Object.fromEntries(Object.entries(o.lineup).map(([seat, id]) => [seat, id === from ? to : id]));
    if (o.notes) next.notes = o.notes;
    if (!isEmptyOverride(next)) out[date] = next;
  }
  return out;
}
const withoutPlayerInManual = (manual: AppState['manual'], id: string) => mapPlayerInManual(manual, id, null);

export function proposedRoster(state: Pick<AppState, 'roster' | 'scenario'>): RosterEntry[] {
  const drops = new Set(state.scenario.drops);
  const kept = state.roster.filter((e) => !drops.has(e.playerId));
  const have = new Set(kept.map((e) => e.playerId));
  return [...kept, ...state.scenario.adds.filter((id) => !have.has(id)).map((id) => ({ playerId: id, onIr: false }))];
}

/**
 * The state the app reads (everything but the reducer and storage): the roster is the one rostered on `today` (US Eastern), resolved from the book and the roster events, so a change dated
 * tomorrow does not show until tomorrow. With no events it is `state` itself (same object), so nothing downstream sees a difference.
 */
export function effectiveState(state: AppState, today: ISODate): AppState {
  if (!hasEvents(state.rosterEvents)) return state;
  return { ...state, roster: [...entriesOn(state.roster, state.rosterEvents, today)] };
}

export function hasScenario(s: Scenario): boolean {
  return s.drops.length > 0 || s.adds.length > 0;
}

/**
 * Dropping players once the save has a timeline: a dated `out` event, never a deletion. The roster-book entry, the player's earlier events and every lineup stay, so history before
 * `date` is untouched. A player with no events first gets a baseline (the status they had on every date until now). A player not rostered on `date` is left alone.
 * The lineups that still name a dropped player are not edited here (the transaction planner does that in a later batch); the optimizer already reports a seat held by a non-member.
 */
function dropWithTimeline(state: AppState, ids: readonly string[], date: ISODate): AppState {
  let events = state.rosterEvents;
  for (const id of ids) {
    const entry = state.roster.find((e) => e.playerId === id);
    if (!entry || statusOn(events, entry, id, date) === 'out') continue;
    events = appendEvent(events, { playerId: id, date, status: 'out' }, entry.onIr ? 'ir' : 'active');
  }
  const drops = new Set(ids);
  return { ...state, rosterEvents: events, scenario: { ...state.scenario, drops: state.scenario.drops.filter((d) => !drops.has(d)) } };
}


/** What a plan reads from the state for one team (the same function builds a plan's inputs and checks them again at commit, so the two can never disagree). */
export function planInputsOf(state: AppState, side: Side, today: ISODate): PlanInputs {
  if (side === 'me') return { side, book: state.roster, events: state.rosterEvents, lineups: state.manual, log: state.txLog, limits: { roster: state.league.rosterSize, ir: state.league.irSlots }, today };
  // The user's hypothetical working roster (Matchup Planner, 2026-12-21): a working roster like the opponent's: the league's roster size and IR slots apply (2026-12-22), judged on the dated roster (`entriesOn`), not the whole book.
  if (side === 'mine') {
    const me = state.matchup.me;
    return { side, book: me.roster ?? [], events: me.events ?? [], lineups: me.overrides, log: me.txLog ?? emptyTxLog(), limits: { roster: state.league.rosterSize, ir: state.league.irSlots }, today };
  }
  const opp = state.matchup.opponent;
  // The opponent's working roster obeys the league's roster size and IR slots like every team, judged per date on its dated roster (a player dropped earlier does not count).
  return { side, book: opp.roster, events: opp.events ?? [], lineups: opp.overrides, log: opp.txLog ?? emptyTxLog(), limits: { roster: state.league.rosterSize, ir: state.league.irSlots }, today };
}

/** The user-set seats of a date after a lineup is saved by hand: seats that changed, seats named explicitly and seats already marked stay protected; a reset day forgets its markers. The same log when nothing changes. */
function markUserSeats(log: TxLog, date: ISODate, prev: DayOverride | undefined, next: DayOverride | null, seats: readonly string[] = []): TxLog {
  if (!next || isEmptyOverride(next)) return log.userSet[date] || log.review.some((r) => r.date === date) ? clearUserSet(log, [date]) : log;
  const lineup = next.lineup;
  const marked = new Set(log.userSet[date] ?? []);
  if (lineup) {
    const was = prev?.lineup;
    for (const [seat, id] of Object.entries(lineup)) if (id && (!was || was[seat] !== id)) marked.add(seat);
    for (const seat of seats) if (seat in lineup) marked.add(seat);
  }
  const same = marked.size === (log.userSet[date]?.length ?? 0) && [...marked].every((x) => log.userSet[date]?.includes(x));
  const review = log.review.filter((r) => r.date !== date);
  if (same && review.length === log.review.length) return log;
  return { ...withUserSet(log, date, [...marked]), review };
}

/** The lineups after a plan: changed dates replaced, null removing the date. */
const withLineups = (base: AppState['manual'], changes: Record<ISODate, DayOverride | null>): AppState['manual'] => {
  const out = { ...base };
  for (const [d, o] of Object.entries(changes)) {
    if (o && !isEmptyOverride(o)) out[d] = o;
    else delete out[d];
  }
  return out;
};

/** The Games Optimizer / app reducer proper. `reducer` below wraps it to keep the matchup's vacancy provenance in step; nested actions here call this, never the wrapper. */
export function baseReducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'select':
      return { ...state, selection: action.selection };
    case 'setCustom':
      return { ...state, custom: { start: action.start, end: action.end }, selection: 'custom' };
    case 'setPeriods': {
      const ids = new Set(action.periods.map((p) => p.id));
      const selection = state.selection === 'all' || state.selection === 'custom' || ids.has(state.selection) ? state.selection : 'all';
      return { ...state, periods: action.periods, periodsReviewed: true, selection };
    }
    case 'setLeague':
      // Roster and lineups are kept; conflicts are reported for the user to resolve.
      return { ...state, league: action.league };
    case 'setScoring':
      return settleEdits({ ...state, scoring: action.scoring });
    case 'setEligibility':
      return { ...state, eligibility: action.eligibility };
    case 'setInjuryOverrides':
      return { ...state, injuryOverrides: action.overrides };
    case 'addPlayers': {
      const have = new Set(state.roster.map((e) => e.playerId));
      const added = action.ids.filter((id) => !have.has(id) && (have.add(id), true));
      const next = { ...state, roster: [...state.roster, ...added.map((playerId) => ({ playerId, onIr: false }))] };
      if (!hasEvents(state.rosterEvents)) return next;
      // A player already in the book who is not rostered today (dropped earlier, or not yet added) is active again from `date`; a new one has no events and is rostered on every date, as before.
      const date = action.date ?? easternToday();
      let events = state.rosterEvents;
      for (const id of new Set(action.ids)) {
        if (state.roster.some((e) => e.playerId === id) && events.some((e) => e.playerId === id) && !isRosteredOn(state.roster, events, id, date)) events = appendEvent(events, { playerId: id, date, status: 'active' });
      }
      return events === state.rosterEvents ? next : { ...next, rosterEvents: events };
    }
    case 'removePlayer':
      if (hasEvents(state.rosterEvents)) return dropWithTimeline(state, [action.id], action.date ?? easternToday());
      return {
        ...state,
        roster: state.roster.filter((e) => e.playerId !== action.id),
        manual: withoutPlayerInManual(state.manual, action.id),
        scenario: { ...state.scenario, drops: state.scenario.drops.filter((d) => d !== action.id) },
      };
    case 'updateEntry': {
      // Daily choices are kept when a player moves to IR: they're reported as not applying
      // on those dates and take effect again if the player comes off IR.
      const roster = state.roster.map((e) => {
        if (e.playerId !== action.id) return e;
        const next = { ...e, ...action.patch };
        if (!next.preferred) delete next.preferred;
        return next;
      });
      // A player with events takes their IR status from them, so an IR change is also a dated event (never silently ignored); the entry's flag follows for the legacy readers.
      if (action.patch.onIr !== undefined && state.rosterEvents.some((e) => e.playerId === action.id)) {
        const date = action.date ?? easternToday();
        if (isRosteredOn(state.roster, state.rosterEvents, action.id, date)) {
          return { ...state, roster, rosterEvents: appendEvent(state.rosterEvents, { playerId: action.id, date, status: action.patch.onIr ? 'ir' : 'active' }) };
        }
      }
      return { ...state, roster };
    }
    case 'replacePlayer': {
      // The same player under a new id (a genuine migration, not a drop): their events and lineups move with them.
      const rosterEvents = hasEvents(state.rosterEvents) ? renameEventPlayer(state.rosterEvents, action.from, action.to) : state.rosterEvents;
      if (state.roster.some((e) => e.playerId === action.to)) {
        if (hasEvents(state.rosterEvents)) {
          return {
            ...state,
            roster: state.roster.filter((e) => e.playerId !== action.from),
            rosterEvents,
            txLog: renameLogPlayer(state.txLog, action.from, action.to),
            manual: mapPlayerInManual(state.manual, action.from, action.to),
            scenario: { ...state.scenario, drops: state.scenario.drops.filter((d) => d !== action.from) },
          };
        }
        return baseReducer(state, { type: 'removePlayer', id: action.from });
      }
      return {
        ...state,
        roster: state.roster.map((e) => (e.playerId === action.from ? { ...e, playerId: action.to } : e)),
        rosterEvents,
        txLog: renameLogPlayer(state.txLog, action.from, action.to),
        manual: mapPlayerInManual(state.manual, action.from, action.to),
      };
    }
    case 'addCustomPlayer':
      return { ...state, customPlayers: [...state.customPlayers.filter((p) => p.id !== action.player.id), action.player] };
    case 'clearRoster': {
      // Once the save has a timeline nothing is discarded: everyone rostered on `date` is dropped by a dated event; the book, the events and the lineups stay.
      if (hasEvents(state.rosterEvents)) {
        const date = action.date ?? easternToday();
        const ids = state.roster.filter((e) => isRosteredOn(state.roster, state.rosterEvents, e.playerId, date)).map((e) => e.playerId);
        return { ...dropWithTimeline(state, ids, date), scenario: { ...state.scenario, drops: [] } };
      }
      // removePlayer for everyone: manual lineups and trade drops only reference roster
      // players, so they go too. Settings, rounds, custom players and trade adds are kept.
      return { ...state, roster: [], manual: {}, scenario: { ...state.scenario, drops: [] } };
    }
    case 'setManual': {
      const manual = { ...state.manual };
      if (action.override && !isEmptyOverride(action.override)) manual[action.date] = action.override;
      else delete manual[action.date];
      const txLog = markUserSeats(state.txLog, action.date, state.manual[action.date], action.override, action.seats);
      return txLog === state.txLog ? { ...state, manual } : { ...state, manual, txLog };
    }
    case 'clearManual': {
      if (!action.dates) return { ...state, manual: {}, txLog: clearUserSet(state.txLog) };
      const manual = { ...state.manual };
      for (const d of action.dates) delete manual[d];
      return { ...state, manual, txLog: clearUserSet(state.txLog, action.dates) };
    }
    case 'applyIrChange': {
      let next = baseReducer(state, { type: 'updateEntry', id: action.id, patch: { onIr: action.onIr } });
      for (const [date, override] of Object.entries(action.manual)) next = baseReducer(next, { type: 'setManual', date, override });
      return next;
    }
    case 'scenario':
      return { ...state, scenario: action.scenario };
    case 'matchupSetIntervals': {
      const team = state.matchup[action.team];
      return { ...state, matchup: { ...state.matchup, [action.team]: { ...team, intervals: setPlayerIntervals(team.intervals, action.playerId, action.intervals) } } };
    }
    case 'matchupClearIntervals':
      return { ...state, matchup: { ...state.matchup, [action.team]: { ...state.matchup[action.team], intervals: [] } } };
    case 'matchupSetOverride': {
      const team = action.team === 'me' ? touched(state.matchup.me) : state.matchup.opponent;
      const next = { ...state.matchup, [action.team]: { ...team, overrides: setOverride(team, action.date, action.override) } };
      // The opponent's and the hypothetical My Team's lineups keep a transaction log of the seats the user set by hand (the planner never overrides those); the saved My Team's log lives in `txLog`.
      if (action.team === 'me' && !state.matchup.me.roster) return { ...state, matchup: next };
      const log = (state.matchup[action.team] as { txLog?: TxLog }).txLog ?? emptyTxLog();
      const marked = markUserSeats(log, action.date, state.matchup[action.team].overrides[action.date], action.override, action.seats);
      return { ...state, matchup: marked === log ? next : { ...next, [action.team]: { ...next[action.team], txLog: marked } } };
    }
    case 'matchupClearOverrides': {
      const team = state.matchup[action.team];
      const next = { ...state.matchup, [action.team]: { ...team, overrides: clearOverrides(team, action.dates) } };
      const log = (state.matchup[action.team] as { txLog?: TxLog }).txLog;
      return log && (action.team === 'opponent' || state.matchup.me.roster) ? { ...state, matchup: { ...next, [action.team]: { ...next[action.team], txLog: clearUserSet(log, action.dates) } } } : { ...state, matchup: next };
    }
    case 'matchupOpponentName': {
      // Kept as typed (spaces included); a blank name is no name. Display and comparison trim it.
      const name = action.name.slice(0, 60);
      const { name: _old, ...rest } = state.matchup.opponent;
      return { ...state, matchup: { ...state.matchup, opponent: name.trim() ? { ...rest, name } : rest } };
    }
    case 'matchupOpponentRoster': {
      // The user's own roster edits, run on the opponent's entries (or, with `team: 'me'`, on the hypothetical My Team's). Only the resulting roster is taken: the lineups keep every id (removing a player erases nothing there).
      const key = action.team === 'me' ? 'me' : 'opponent';
      if (key === 'me' && !state.matchup.me.roster) return state;
      const opp = state.matchup[key] as MatchupTeamState & { roster: RosterEntry[]; events?: RosterEvent[] };
      // The user's roster events never reach this edit; the team's own events (when it has any) do, so its drops stay dated like the user's.
      const ran = baseReducer({ ...state, roster: opp.roster!, rosterEvents: opp.events ?? [], manual: {}, scenario: EMPTY_SCENARIO }, action.action);
      // The league's IR slots hold for a working roster whichever way a player is moved to IR (the roster row, the planner, a stale or direct action): an edit that leaves more players on IR than there are slots, and more than before, changes nothing.
      const irNow = (roster: readonly RosterEntry[], ev: readonly RosterEvent[]) => (hasEvents(ev) ? entriesOn(roster, ev, easternToday()) : roster).filter((e) => e.onIr).length;
      const irAfter = irNow(ran.roster, ran.rosterEvents);
      if (irAfter > state.league.irSlots && irAfter > irNow(opp.roster, opp.events ?? [])) return state;
      const events = ran.rosterEvents !== (opp.events ?? []) && ran.rosterEvents.length ? { events: ran.rosterEvents } : {};
      const kept = key === 'me' && (ran.roster !== opp.roster || ran.rosterEvents !== (opp.events ?? [])) ? touched(state.matchup.me) : opp;
      const next = { ...state, matchup: { ...state.matchup, [key]: { ...kept, roster: ran.roster, ...events } } };
      return action.action.type === 'replacePlayer' ? { ...next, matchup: migrateMatchupId(next.matchup, action.action.from, action.action.to) } : next;
    }
    case 'matchupCopyMyTeam': {
      const me = state.matchup.me;
      if (me.roster && !action.reload && !awaitsMyTeam(state.matchup, entriesOn(state.roster, state.rosterEvents, easternToday()))) return state;
      const saved = { roster: state.roster, events: state.rosterEvents, txLog: state.txLog };
      return { ...state, matchup: { ...state.matchup, me: { intervals: [], overrides: {}, vacated: me.vacated, ...myWorkingCopy(saved) } } };
    }
    case 'matchupUseSavedTeam': {
      const team = state.opponents.find((t) => t.id === action.teamId);
      if (!team || team.roster.length === 0) return state;
      return { ...state, matchup: { ...state.matchup, opponent: opponentFromSavedTeam(team) } };
    }
    case 'matchupReplaceId':
      return { ...state, matchup: migrateMatchupId(state.matchup, action.from, action.to) };
    case 'opponentCreate': {
      const name = cleanTeamName(action.name);
      if (teamNameIssue(state, name) || state.opponents.length >= OPPONENT_TEAMS_MAX || !action.id || state.opponents.some((t) => t.id === action.id)) return state;
      return { ...state, opponents: [...state.opponents, { id: action.id, name, roster: [] }] };
    }
    case 'opponentRename': {
      const name = cleanTeamName(action.name);
      const team = state.opponents.find((t) => t.id === action.id);
      if (!team || team.name === name || teamNameIssue(state, name, action.id)) return state;
      return { ...state, opponents: state.opponents.map((t) => (t.id === action.id ? { ...t, name } : t)) };
    }
    case 'setResolveImport': {
      if (action.team === undefined) {
        if (!!action.value === !!state.resolveImport) return state;
        const { resolveImport: _drop, ...rest } = state;
        return action.value ? { ...rest, resolveImport: true } : rest;
      }
      const team = state.opponents.find((t) => t.id === action.team);
      if (!team || !!action.value === !!team.resolveImport) return state;
      return {
        ...state,
        opponents: state.opponents.map((t) => {
          if (t.id !== team.id) return t;
          const { resolveImport: _drop, ...rest } = t;
          return action.value ? { ...rest, resolveImport: true } : rest;
        }),
      };
    }
    case 'matchupSetResolve': {
      const t = state.matchup[action.team];
      if (!!action.value === !!t.resolveImport) return state;
      const { resolveImport: _drop, ...rest } = t;
      return { ...state, matchup: { ...state.matchup, [action.team]: action.value ? { ...rest, resolveImport: true } : rest } };
    }
    case 'opponentDelete':
      return state.opponents.some((t) => t.id === action.id) ? { ...state, opponents: state.opponents.filter((t) => t.id !== action.id) } : state;
    case 'opponentTransaction': {
      const team = state.opponents.find((t) => t.id === action.id);
      if (!team || action.plan.side !== 'team') return state;
      const today = action.today ?? easternToday();
      const roster = rosterAfterPlan(team.roster, state.league, today, action.plan, state.injuryOverrides);
      if (!roster) return state; // invalid, stale or tampered: nothing changes
      const taken = claimedPlayerIds(state, today, team.id);
      if (action.plan.ops.some((o) => o.kind === 'add' && taken.has(o.playerId))) return state; // a player is on one persistent team at a time
      return { ...state, opponents: state.opponents.map((t) => (t.id === team.id ? { ...t, roster } : t)) };
    }
    case 'opponentRoster': {
      const team = state.opponents.find((t) => t.id === action.id);
      if (!team) return state;
      let inner = action.action;
      if (inner.type === 'addPlayers') {
        const taken = claimedPlayerIds(state, easternToday(), team.id);
        const ids = inner.ids.filter((id) => !taken.has(id));
        if (ids.length === 0) return state;
        inner = { ...inner, ids };
      }
      // The user's own roster edits, run on this team's entries only. Only the resulting roster is taken: nothing of the user's roster, lineups or events is read or written.
      const ran = baseReducer({ ...state, roster: team.roster, rosterEvents: [], manual: {}, scenario: EMPTY_SCENARIO }, inner);
      return { ...state, opponents: state.opponents.map((t) => (t.id === team.id ? { ...t, roster: ran.roster } : t)) };
    }
    case 'load':
      return action.state;
    case 'scenarioApply': {
      // The whole trade must fit on the regular roster (an IR slot gives no room); a trade that does not is not applied.
      const now = hasEvents(state.rosterEvents) ? [...entriesOn(state.roster, state.rosterEvents, easternToday())] : state.roster;
      if (tradeCapacity(now, proposedRoster({ roster: now, scenario: state.scenario }), state.league).over > 0) return state;
      if (hasEvents(state.rosterEvents)) {
        // Applying a trade drops and adds players like any other drop and add: dated events, no deletions.
        let next = state;
        for (const id of state.scenario.drops) next = baseReducer(next, { type: 'removePlayer', id });
        next = baseReducer(next, { type: 'addPlayers', source: 'import', ids: state.scenario.adds });
        return { ...next, scenario: EMPTY_SCENARIO, tradeSim: null };
      }
      let manual = state.manual;
      for (const id of state.scenario.drops) manual = withoutPlayerInManual(manual, id);
      return { ...state, roster: proposedRoster(state), manual, scenario: EMPTY_SCENARIO, tradeSim: null };
    }
    case 'rosterTransaction': {
      if (action.plan.side === 'team') return state; // an Opponent Team's plan is committed by `opponentTransaction` only
      const inputs = planInputsOf(state, action.plan.side, action.today ?? easternToday());
      if (!checkPlan(inputs, action.plan, state.injuryOverrides).ok) return state; // invalid, stale or tampered: nothing changes
      const fx = action.plan.effects;
      const gone = new Set(fx.bookRemoves);
      const book = [...inputs.book.filter((e) => !gone.has(e.playerId)), ...fx.bookAdds].map((e) => (e.playerId in fx.entryFlags && e.onIr !== fx.entryFlags[e.playerId] ? { ...e, onIr: fx.entryFlags[e.playerId]! } : e));
      const lineups = withLineups(inputs.lineups, fx.lineups);
      if (action.plan.side === 'me') {
        const dropped = new Set(action.plan.ops.filter((o) => o.kind === 'drop').map((o) => o.playerId));
        const scenario = dropped.size ? { ...state.scenario, drops: state.scenario.drops.filter((d) => !dropped.has(d)) } : state.scenario;
        return { ...state, roster: book, rosterEvents: fx.events, manual: lineups, txLog: fx.log, scenario: action.trade ? EMPTY_SCENARIO : scenario, ...(action.trade ? { tradeSim: null } : {}) };
      }
      if (action.plan.side === 'mine') return { ...state, matchup: { ...state.matchup, me: { ...touched(state.matchup.me), roster: book, events: fx.events, overrides: lineups, txLog: fx.log } } };
      return { ...state, matchup: { ...state.matchup, opponent: { ...state.matchup.opponent, roster: book, events: fx.events, overrides: lineups, txLog: fx.log } } };
    }
    case 'setTeamName': {
      const teamName = cleanTeamName(action.name);
      return teamName === state.teamName ? state : { ...state, teamName };
    }
    case 'tradeSimulate':
      return { ...state, tradeSim: keepTradeAdjustments(action.sim, state.tradeSim) };
    case 'tradeSimPeriod':
      return state.tradeSim ? { ...state, tradeSim: { ...state.tradeSim, period: action.period } } : state;
    case 'tradeSetRate':
      return state.tradeSim ? { ...state, tradeSim: { ...state.tradeSim, rate: { ...action.rate } } } : state;
    case 'tradeSetPlayerRate': {
      const rate = action.rate && (loadSavedRate(action.rate) ?? null);
      if (!inTrade(state.tradeSim, action.playerId) || (action.rate && !rate?.basis)) return state;
      const { playerRates: old, ...rest } = state.tradeSim;
      const { [action.playerId]: his, ...others } = old ?? {};
      if (JSON.stringify(his ?? null) === JSON.stringify(rate)) return state;
      const playerRates = rate ? { ...others, [action.playerId]: rate } : others;
      return { ...state, tradeSim: Object.keys(playerRates).length ? { ...rest, playerRates } : rest };
    }
    case 'tradeResetPlayerRates': {
      if (!state.tradeSim?.playerRates) return state;
      const { playerRates: _all, ...tradeSim } = state.tradeSim;
      return { ...state, tradeSim };
    }
    case 'tradeSetProjection': {
      if (!inTrade(state.tradeSim, action.playerId) || (action.value !== null && (!Number.isFinite(action.value) || !editPlan(state.scoring.skater, true).inputs.has(action.category)))) return state;
      const { projections: old, ...rest } = state.tradeSim;
      if (projectionEdit(old, action.playerId, action.gameId, action.category) === (action.value ?? undefined)) return state;
      const projections = setProjectionEdit(action.value === null ? old : replaceParts(old, action.playerId, action.gameId, action.category), action.playerId, action.gameId, action.category, action.value);
      return { ...state, tradeSim: projections ? { ...rest, projections } : rest };
    }
    case 'tradeResetProjections': {
      if (!state.tradeSim?.projections) return state;
      const { projections: all, ...tradeSim } = state.tradeSim;
      if (action.playerId === undefined) return { ...state, tradeSim };
      if (!Object.hasOwn(all, action.playerId)) return state;
      const { [action.playerId]: _his, ...projections } = all;
      return { ...state, tradeSim: Object.keys(projections).length ? { ...tradeSim, projections } : tradeSim };
    }
    case 'matchupSimulate':
      return { ...state, matchup: { ...state.matchup, sim: action.sim } };
    case 'matchupSetPeriod':
      return { ...state, matchup: { ...state.matchup, period: action.period } };
    case 'matchupDraft':
      return matchupOwner(state.matchup) || !action.id ? state : { ...state, matchup: { ...state.matchup, draftId: action.id } };
    case 'matchupSetProjection': {
      if (action.owner !== matchupOwner(state.matchup) || (action.value !== null && (!Number.isFinite(action.value) || !editPlan(state.scoring.skater, true).inputs.has(action.category)))) return state;
      if (projectionEdit(state.matchup.projections, action.playerId, action.gameId, action.category) === (action.value ?? undefined)) return state;
      const { projections: old, ...rest } = state.matchup;
      const projections = setProjectionEdit(action.value === null ? old : replaceParts(old, action.playerId, action.gameId, action.category), action.playerId, action.gameId, action.category, action.value);
      return { ...state, matchup: projections ? { ...rest, projections } : rest };
    }
    case 'matchupResetProjections': {
      if (action.owner !== matchupOwner(state.matchup) || !state.matchup.projections) return state;
      const { projections: all, ...matchup } = state.matchup;
      if (action.playerId === undefined) return { ...state, matchup };
      if (!Object.hasOwn(all, action.playerId)) return state;
      const { [action.playerId]: _his, ...projections } = all;
      return { ...state, matchup: Object.keys(projections).length ? { ...matchup, projections } : matchup };
    }
    case 'matchupSetPlayerRate': {
      const rate = action.rate && (loadSavedRate(action.rate) ?? null);
      if (action.owner !== matchupOwner(state.matchup) || !action.playerId || (action.rate && !rate?.basis)) return state;
      const { playerRates: old, ...rest } = state.matchup;
      if (JSON.stringify(playerRate(old, action.team, action.playerId) ?? null) === JSON.stringify(rate)) return state;
      const playerRates = setPlayerRate(old, action.team, action.playerId, rate);
      return { ...state, matchup: playerRates ? { ...rest, playerRates } : rest };
    }
    case 'matchupResetPlayerRates': {
      if (action.owner !== matchupOwner(state.matchup) || !state.matchup.playerRates) return state;
      const { playerRates: _all, ...matchup } = state.matchup;
      return { ...state, matchup };
    }
    case 'matchupSetRate':
      // Kept only with an open saved scenario; an unsaved matchup's choice stays in memory (owner decision 2026-12-10).
      return state.matchup.scenarioId ? { ...state, matchup: { ...state.matchup, rate: { ...action.rate } } } : state;
    case 'matchupNew':
      return { ...state, matchup: { me: { intervals: [], overrides: {}, vacated: state.matchup.me.vacated }, opponent: { intervals: [], overrides: {}, roster: [] } } };
    case 'matchupScenarioSaveNew': {
      const list = state.matchupScenarios;
      if (!action.id || list.some((s) => s.id === action.id) || list.length >= SCENARIOS_MAX || scenarioNameIssue(list, action.name)) return state;
      if (blockedMatchupSide(state.matchup, state.league, easternToday())) return state; // a roster still over the league's limit is not saved
      const saved: MatchupScenario = { id: action.id, name: cleanScenarioName(action.name), savedAt: action.savedAt, createdAt: action.savedAt, matchup: scenarioSnapshot(state.matchup), ...(action.rate ? { rate: { ...action.rate } } : {}) };
      const { draftId: _draft, ...unsaved } = state.matchup; // the draft becomes the saved scenario, its edits with it
      return { ...state, matchupScenarios: [...list, saved], matchup: { ...unsaved, scenarioId: action.id, ...(action.rate ? { rate: { ...action.rate } } : {}) } };
    }
    case 'matchupScenarioSave': {
      const id = state.matchup.scenarioId;
      const cur = id ? state.matchupScenarios.find((s) => s.id === id) : undefined;
      if (!cur || blockedMatchupSide(state.matchup, state.league, easternToday())) return state;
      const { rate: _old, ...rest } = cur;
      const saved: MatchupScenario = { ...rest, savedAt: action.savedAt, matchup: scenarioSnapshot(state.matchup), ...(action.rate ? { rate: { ...action.rate } } : {}) };
      return { ...state, matchupScenarios: state.matchupScenarios.map((s) => (s.id === cur.id ? saved : s)) };
    }
    case 'matchupScenarioOpen': {
      const sc = state.matchupScenarios.find((s) => s.id === action.id);
      if (!sc) return state;
      const opened = openScenario(sc, state.matchup);
      // The league's limits hold for an opened scenario like any working roster: a side over them (saved under other league settings) is locked until Drop / Move to IR make it fit.
      const today = easternToday();
      const guard = <T extends { roster?: RosterEntry[]; events?: RosterEvent[]; resolveImport?: true }>(t: T): T => (t.roster && overLimit(entriesOn(t.roster, t.events ?? [], today), state.league) ? { ...t, resolveImport: true as const } : t);
      return { ...state, matchup: { ...opened, me: guard(opened.me), opponent: guard(opened.opponent) } };
    }
    case 'matchupScenarioRename': {
      const sc = state.matchupScenarios.find((s) => s.id === action.id);
      if (!sc || scenarioNameIssue(state.matchupScenarios, action.name, sc.id)) return state;
      const name = cleanScenarioName(action.name);
      return name === sc.name ? state : { ...state, matchupScenarios: state.matchupScenarios.map((s) => (s.id === sc.id ? { ...s, name } : s)) };
    }
    case 'matchupScenarioDelete': {
      if (!state.matchupScenarios.some((s) => s.id === action.id)) return state;
      const matchupScenarios = state.matchupScenarios.filter((s) => s.id !== action.id);
      if (state.matchup.scenarioId !== action.id) return { ...state, matchupScenarios };
      const { scenarioId: _link, rate: _rate, ...matchup } = state.matchup;
      return { ...state, matchupScenarios, matchup };
    }
    case 'matchupScenarioReplaceId':
      return { ...state, matchupScenarios: state.matchupScenarios.map((s) => (s.id === action.id ? { ...s, matchup: migrateMatchupId(s.matchup, action.from, action.to) } : s)) };
  }
}

/**
 * The app reducer. Games Optimizer's behavior is exactly `baseReducer`'s; this only keeps the matchup's vacancy provenance (`matchup.me.vacated`) in step in the same transition,
 * from what the action did to `manual` and the roster (see matchupState.ts `nextVacated`), and rewrites ids in the matchup when a player id is replaced. roster, manual, scenario
 * and every other field are whatever `baseReducer` returns.
 */
/**
 * An `addPlayers` without its `source`. It exists only so `reducer()` still accepts the two untagged calls in `src/data/evaluatorData.test.ts` (a protected path this batch may not edit) and any
 * saved-state test helper written before Batch 2; it is treated as an import. `Action`, and so every UI dispatch, requires `source: 'import'` (checked by `rosterEventSources.test.ts` and `tsc`).
 */
export type UntaggedAddPlayers = { type: 'addPlayers'; ids: string[]; date?: ISODate; source?: undefined };

/** Whether a player is part of the simulated trade: only then can an adjustment be his. */
const inTrade = (sim: TradeSim | null, playerId: string): sim is TradeSim => !!sim && (sim.adds.includes(playerId) || sim.drops.includes(playerId));

/** Every matchup's (and the simulated trade's) manual projection edits brought in line with the league's scoring categories (projectionEdits.ts `settleProjections`). */
function settleEdits(state: AppState): AppState {
  const settle = (m: MatchupState): MatchupState => {
    const projections = settleProjections(m.projections, state.scoring.skater);
    return projections === m.projections ? m : { ...m, projections };
  };
  const trade = state.tradeSim;
  const projections = settleProjections(trade?.projections, state.scoring.skater);
  return { ...state, ...(trade && projections !== trade.projections ? { tradeSim: { ...trade, projections } } : {}), matchup: settle(state.matchup), matchupScenarios: state.matchupScenarios.map((s) => { const matchup = settle(s.matchup); return matchup === s.matchup ? s : { ...s, matchup }; }) };
}

export function reducer(state: AppState, input: Action | UntaggedAddPlayers): AppState {
  const action = input as Action;
  const next = baseReducer(state, action);
  if (action.type === 'load') return { ...next, matchup: { ...next.matchup, me: { ...next.matchup.me, vacated: pruneVacated(next.matchup.me.vacated, next.manual) } } };
  let out = next;
  if (action.type === 'replacePlayer') {
    out = { ...out, matchup: migrateMatchupId(out.matchup, action.from, action.to) };
    const scenarios = out.matchupScenarios.map((s) => {
      const m = migrateMatchupId(s.matchup, action.from, action.to);
      return m === s.matchup ? s : { ...s, matchup: m };
    });
    if (scenarios.some((s, i) => s !== out.matchupScenarios[i])) out = { ...out, matchupScenarios: scenarios };
  }
  const vacated = nextVacated(state, out, action.type);
  if (vacated !== out.matchup.me.vacated) out = { ...out, matchup: withVacated(out.matchup, vacated) };
  return out;
}

// ---------------------------------------------------------------------------
// Persistence: tolerant load. Each field is validated independently, so one
// malformed piece falls back to its default without discarding the rest.

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPositions = (v: unknown): v is Position[] => Array.isArray(v) && v.every((p) => POSITIONS.includes(p as Position));

/** A saved blank field is null (JSON has no NaN); a missing one is invalid. */
const leagueNum = (x: unknown) => (x === null ? NaN : x === undefined ? -1 : Number(x));

function loadLeague(v: unknown): LeagueConfig | undefined {
  if (!isObj(v) || !Array.isArray(v.slots)) return undefined;
  const league: LeagueConfig = {
    rosterSize: leagueNum(v.rosterSize),
    irSlots: leagueNum(v.irSlots),
    slots: v.slots.filter(isObj).map((s) => ({
      id: String(s.id),
      label: String(s.label ?? s.id),
      count: leagueNum(s.count),
      accepts: isPositions(s.accepts) ? s.accepts : [],
    })),
  };
  // Blank fields are kept as blank (an unfinished new-user setup); anything else invalid is rejected.
  return validateLeague(league, { allowBlank: true }).length === 0 ? league : undefined;
}

function loadPeriods(v: unknown): Period[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const periods = v.filter(isObj).map((p) => ({ id: String(p.id), name: String(p.name), start: p.start as string, end: p.end as string }));
  return periods.every((p) => isValidISODate(p.start) && isValidISODate(p.end) && p.start <= p.end) ? periods : undefined;
}

function loadRoster(v: unknown): RosterEntry[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>();
  const out: RosterEntry[] = [];
  for (const e of v) {
    if (!isObj(e) || typeof e.playerId !== 'string' || seen.has(e.playerId)) continue;
    seen.add(e.playerId);
    out.push({
      playerId: e.playerId,
      onIr: e.onIr === true,
      ...(isPositions(e.positionsOverride) && e.positionsOverride.length ? { positionsOverride: e.positionsOverride } : {}),
      ...(e.preferred === true ? { preferred: true } : {}),
    });
  }
  return out;
}

/**
 * Players an earlier build (2026-12-18 to 2026-12-20) kept in a separate "pending import" list because the roster was full are never discarded: they join the roster they were uploaded to, and that roster
 * is marked as still to be resolved (it is over the limit until the user drops or moves players to IR with the ordinary controls). A player already on any saved roster is not added twice.
 */
function migrateStagedImports(state: AppState, data: Record<string, unknown>): void {
  const idsOf = (v: unknown): string[] => {
    const raw = v && typeof v === 'object' ? (v as { ids?: unknown }).ids : undefined;
    return Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
  };
  const taken = new Set([...state.roster, ...state.opponents.flatMap((t) => t.roster)].map((e) => e.playerId));
  const fresh = (ids: string[]) => ids.filter((id) => !taken.has(id) && (taken.add(id), true)).map((playerId) => ({ playerId, onIr: false }));
  const mineAdds = fresh(idsOf(data.pendingImport));
  if (mineAdds.length) {
    state.roster = [...state.roster, ...mineAdds];
    state.resolveImport = true;
  }
  const rawTeams = Array.isArray(data.opponents) ? (data.opponents as { id?: unknown; pendingImport?: unknown }[]) : [];
  state.opponents = state.opponents.map((t) => {
    const adds = fresh(idsOf(rawTeams.find((r) => r?.id === t.id)?.pendingImport));
    return adds.length ? { ...t, roster: [...t.roster, ...adds], resolveImport: true as const } : t;
  });
}

/** Saved Opponent Teams: tolerant, so a malformed team is skipped without discarding the rest. A name that repeats an earlier one, and a player already on an earlier team, are dropped. */
function loadOpponents(v: unknown): OpponentTeam[] {
  if (!Array.isArray(v)) return [];
  const out: OpponentTeam[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const players = new Set<string>();
  for (const t of v) {
    if (out.length >= OPPONENT_TEAMS_MAX || !isObj(t) || typeof t.id !== 'string' || !t.id || ids.has(t.id) || typeof t.name !== 'string') continue;
    const name = cleanTeamName(t.name);
    if (!name || names.has(name.toLowerCase())) continue;
    ids.add(t.id);
    names.add(name.toLowerCase());
    const roster = (loadRoster(t.roster) ?? []).filter((e) => !players.has(e.playerId));
    for (const e of roster) players.add(e.playerId);
    out.push({ id: t.id, name, roster, ...(t.resolveImport === true ? { resolveImport: true as const } : {}) });
  }
  return out;
}

function loadCustomPlayers(v: unknown): Player[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isObj)
    .filter((p) => typeof p.id === 'string' && typeof p.name === 'string' && typeof p.team === 'string' && isPositions(p.positions))
    .map((p) => ({ id: p.id as string, name: p.name as string, team: p.team as string, positions: p.positions as Position[], eligibilitySource: 'user' as const }));
}

/**
 * Daily choices. Older saves stored a full lineup per date (seat key → player);
 * those players become the date's starts and the rest is filled automatically.
 */
function loadManual(v: unknown): AppState['manual'] {
  if (!isObj(v)) return {};
  const out: AppState['manual'] = {};
  const ids = (x: unknown) => [...new Set(Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])];
  for (const [date, o] of Object.entries(v)) {
    if (!isValidISODate(date) || !isObj(o)) continue;
    const next: DayOverride = Array.isArray(o.start) || Array.isArray(o.sit) ? { start: ids(o.start), sit: ids(o.sit) } : { start: ids(Object.values(o)), sit: [] };
    if (isObj(o.lineup)) next.lineup = Object.fromEntries(Object.entries(o.lineup).map(([seat, id]) => [seat, typeof id === 'string' ? id : null]));
    if (Array.isArray(o.notes)) next.notes = o.notes.filter((x): x is string => typeof x === 'string');
    if (!isEmptyOverride(next)) out[date] = next;
  }
  return out;
}

function loadScenario(v: unknown): Scenario {
  if (!isObj(v)) return EMPTY_SCENARIO;
  const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
  return { drops: strs(v.drops), adds: strs(v.adds) };
}

export function deserialize(raw: string | null): { state: AppState; notice?: string } {
  const base = initialState();
  if (raw === null) return { state: base }; // nothing saved yet; an empty text is a save that cannot be read
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { state: base, notice: UNREADABLE_SAVE_NOTICE };
  }
  if (!isObj(data)) return { state: base, notice: UNREADABLE_SAVE_NOTICE };
  const problems: string[] = [];
  const league = loadLeague(data.league);
  if (data.league !== undefined && !league) problems.push('league settings');
  const periods = loadPeriods(data.periods);
  if (data.periods !== undefined && !periods) problems.push('playoff dates');
  const roster = loadRoster(data.roster);
  if (data.roster !== undefined && !roster) problems.push('roster');
  const custom =
    isObj(data.custom) && isValidISODate(data.custom.start) && isValidISODate(data.custom.end) && data.custom.start <= data.custom.end
      ? { start: data.custom.start, end: data.custom.end }
      : base.custom;
  const state: AppState = {
    ...base,
    // Saved data means an existing user: an unreadable saved league falls back to the standard defaults
    // as before, never to the new-user blank league.
    league: league ?? structuredClone(DEFAULT_LEAGUE),
    // Saves from before scoring categories existed load as the preselected, unconfirmed default.
    scoring: loadScoring(data.scoring),
    periods: periods ?? base.periods,
    teamName: typeof data.teamName === 'string' ? cleanTeamName(data.teamName) : '',
    periodsReviewed: false, // set below
    custom,
    selection: typeof data.selection === 'string' ? data.selection : base.selection,
    roster: roster ?? [],
    rosterEvents: loadEvents(data.rosterEvents),
    txLog: loadTxLog(data.txLog),
    eligibility: loadEligibility(data.eligibility),
    injuryOverrides: loadInjuryOverrides(data.injuryOverrides),
    customPlayers: loadCustomPlayers(data.customPlayers),
    manual: loadManual(data.manual),
    scenario: loadScenario(data.scenario),
    tradeSim: null,
    matchup: emptyMatchup(),
    opponents: loadOpponents(data.opponents),
    matchupScenarios: [],
  };
  if (data.resolveImport === true) state.resolveImport = true;
  migrateStagedImports(state, data);
  state.tradeSim = loadTradeSim(data.tradeSim, loadRoster, loadSavedRate);
  state.matchup = loadMatchup(data.matchup, { roster: loadRoster, manual: loadManual }, state.manual);
  // The saved scenarios (2026-12-23): a versioned collection `{ v, items }`; an older save has none, and a bare array (an unversioned draft) is read as the same items.
  state.matchupScenarios = loadScenarios(data.matchupScenarios, (v) => loadMatchup(v, { roster: loadRoster, manual: loadManual }, {}));
  Object.assign(state, settleEdits(state));
  // A link to a scenario that is not there (deleted in another tab, or dropped as unreadable) is removed: the working matchup is then simply not saved.
  if (state.matchup.scenarioId && !state.matchupScenarios.some((s) => s.id === state.matchup.scenarioId)) {
    const { scenarioId: _link, rate: _rate, ...matchup } = state.matchup;
    state.matchup = matchup;
  }
  // A save from before the open scenario's production rate was kept with the working matchup (2026-12-26): it is the scenario's own.
  const linked = state.matchupScenarios.find((s) => s.id === state.matchup.scenarioId);
  if (linked?.rate && !state.matchup.rate) state.matchup = { ...state.matchup, rate: { ...linked.rate } };
  // Reviewed only by an explicit confirmation (saving League Settings) or by dates that are not the defaults; never inferred from other saved settings (owner decision 2026-12-01).
  state.periodsReviewed = data.periodsReviewed === true || JSON.stringify(state.periods) !== JSON.stringify(DEFAULT_PERIODS);
  if (state.selection !== 'all' && state.selection !== 'custom' && !state.periods.some((p) => p.id === state.selection)) state.selection = 'all';
  return { state, ...(problems.length ? { notice: `Some saved ${problems.join(' and ')} couldn't be restored and were reset to defaults.` } : {}) };
}

export function serialize(state: AppState): string {
  // The saved Matchup scenarios are written as their own versioned collection (`matchupScenarios: { v, items }`), so their record format can change without touching the rest of the save.
  return JSON.stringify({ ...state, matchupScenarios: { v: SCENARIOS_VERSION, items: state.matchupScenarios } });
}

/** What a stored text means to this build: the state to show, and why the text must not simply be replaced (`protect`), if it must not. */
export function readSave(raw: string | null): { state: AppState; notice?: string; protect?: ProtectedSave } {
  if (raw === null) return deserialize(raw);
  const unreadable = () => ({ state: initialState(), protect: { reason: 'unreadable' as const, raw } });
  try {
    const data: unknown = JSON.parse(raw);
    if (!isObj(data)) return unreadable();
    if (isNewerSave(data, STATE_VERSION, SCENARIOS_VERSION)) return { state: deserialize(raw).state, protect: { reason: 'newer', raw } };
    const loaded = deserialize(raw);
    return loaded.notice || losesData(data, JSON.parse(serialize(loaded.state)) as Record<string, unknown>) ? { ...loaded, protect: { reason: 'partial', raw } } : loaded;
  } catch {
    return unreadable();
  }
}

/** The stored text last found safe to replace (read in full, written by this page, or released by the user), so an ordinary save does not read it again. */
let replaceable: string | null = null;

/** Why the text now in storage must not be replaced, if so. A partly readable save is copied here, and is a problem only when the copy could not be kept. */
export function storedIssue(raw = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null): ProtectedSave | undefined {
  if (raw === null || raw === replaceable) return undefined;
  const { protect } = readSave(raw);
  if (protect && !(protect.reason === 'partial' && keepCopy(STORAGE_KEY, raw))) return protect;
  replaceable = raw;
  return undefined;
}

/** The user chose to go on without the protected save: it may be replaced once a copy of it is kept, or, with `withoutCopy`, as it is. False: no copy could be kept and nothing changed. */
export function releaseStored(raw: string, withoutCopy = false): boolean {
  if (!withoutCopy && !(hasCopy(STORAGE_KEY, raw) || keepCopy(STORAGE_KEY, raw))) return false;
  replaceable = raw;
  return true;
}

export function loadFromStorage(): { state: AppState; notice?: string; protect?: ProtectedSave } {
  let raw: string | null;
  try {
    raw = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return { state: initialState(), notice: STORAGE_UNAVAILABLE_NOTICE };
  }
  const { state, notice } = readSave(raw);
  const protect = storedIssue(raw);
  return { state, ...(notice ? { notice } : {}), ...(protect ? { protect } : {}) };
}

/** Save the whole state. False when it was not saved: the browser refused, or what is stored must not be replaced (`storedIssue`, checked at every save because another tab may have written it). */
export function saveToStorage(state: AppState): boolean {
  try {
    if (storedIssue()) return false;
    const text = serialize(state);
    globalThis.localStorage?.setItem(STORAGE_KEY, text);
    replaceable = text;
    return true;
  } catch {
    return false;
  }
}
