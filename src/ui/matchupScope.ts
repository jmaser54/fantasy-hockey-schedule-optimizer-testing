/**
 * Matchup Planner scoped contexts (2026-12-09). The reused views (the roster entry, the day editor pieces) read `useApp()` only, so a scoped `AppCtx` makes them edit one team's matchup
 * data without any change to them: the opponent's roster entry sees the opponent's roster as `state.roster` and its dispatch is a whitelist routed to `matchup.opponent`; the day editor
 * sees one team's days and its dispatch writes matchup-only lineups. Nothing here ever dispatches to the saved roster, Games Optimizer's lineups or Trade Lab's draft.
 */
import { lineupOf, type Lineup } from '../domain/lineupActions.ts';
import { membersOn, teamDay, type TeamDay, type TeamDayInput, type TeamRoster } from '../domain/matchupLineup.ts';
import { toLineupPlayers } from '../domain/roster.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { summarize, type DayOverride, type LineupPlayer, type Seat } from '../domain/optimizer.ts';
import type { ScheduleIndex } from '../domain/schedule.ts';
import type { ISODate, Player, RosterEntry } from '../domain/types.ts';
import type { RosterEvent } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';
import { refusesIr, routeRosterAction } from '../state/rosterRouting.ts';
import { EMPTY_SCENARIO, type Action } from '../state/appState.ts';
import { rosterStamp, type MembershipInterval, type TeamKey } from '../state/matchupState.ts';
import type { AppCtx } from './context.ts';

/** The only actions the opponent's roster entry may dispatch (all routed to the opponent's own roster). `addCustomPlayer` writes the shared player directory, which is harmless and documented. */
const OPPONENT_ROSTER_ACTIONS = new Set(['addPlayers', 'removePlayer', 'updateEntry', 'replacePlayer', 'clearRoster']);

/** The context the reused roster entry runs in for the opponent. Its `state.roster` is the opponent's; `manual` and the Trade Lab draft are empty so nothing of the user's is shown or touched. */
export function opponentRosterCtx(root: AppCtx): AppCtx {
  return teamRosterCtx(root, 'opponent');
}

/**
 * The same for either side (2026-12-21): `'opponent'` is the opponent's pool, `'me'` the user's HYPOTHETICAL working roster (`matchup.me.roster`, copied from My Team). Both are scenario pools: no roster-size limit (the IR slots apply), no paste/import queue, and every edit is routed to that side's own working copy, never to the saved My Team.
 */
export function teamRosterCtx(root: AppCtx, key: TeamKey): AppCtx {
  const mineSide = key === 'me';
  const opp = mineSide ? { roster: root.state.matchup.me.roster ?? [], events: root.state.matchup.me.events } : root.state.matchup.opponent;
  const planSide = mineSide ? 'mine' : 'opponent';
  // Sync from My Team (2026-12-21): offered only once the saved My Team differs from what this matchup copied. It replaces the working roster and the hypothetical changes made on it (roster edits, lineups,
  // availability); the saved My Team is only read. The confirmation is asked when there are such changes to lose.
  const me = root.state.matchup.me;
  const stale = mineSide && !!me.roster && me.stamp !== undefined && rosterStamp(root.state.roster) !== me.stamp;
  const syncRun = !stale ? undefined : () => {
    const rosterMatches = rosterStamp(me.roster!) === rosterStamp(root.state.roster);
    const hypothetical = (me.events?.length ?? 0) !== root.state.rosterEvents.length || Object.keys(me.overrides).length > 0 || !!me.available?.length;
    // Already the same as the saved My Team (same roster, nothing hypothetical on top): nothing to replace, so no confirmation and an honest message. The copy is re-stamped so the button goes away.
    if (rosterMatches && !hypothetical) {
      root.dispatch({ type: 'matchupCopyMyTeam', reload: true });
      root.toast('Roster is already synced with My Team');
      return;
    }
    const edited = rosterStamp(me.roster!) !== me.stamp || hypothetical;
    if (edited && !confirm('Sync from My Team? This replaces this matchup’s working roster and the hypothetical changes you made here (roster edits and lineups) with your current saved My Team. Your saved My Team is not changed.')) return;
    root.dispatch({ type: 'matchupCopyMyTeam', reload: true });
    root.toast('Synced from My Team');
  };
  // The opponent's roster today: with roster events (Batch 2) a dropped player is not on it; without, the book is the roster, as before.
  const oppToday = entriesOn(opp.roster, opp.events ?? [], easternToday());
  const dispatch = (a: Action) => {
    // A planner plan for the opponent is committed as it is (it carries its own team); nothing else of the user's can pass.
    if (a.type === 'rosterTransaction') {
      if (a.plan.side === planSide) root.dispatch(a);
      return;
    }
    if (refusesIr(a, root.resolve)) return; // fantasy IR needs an explicit injury designation (the unplanned pool path included)
    // On an opponent roster with a timeline, removals and IR changes are planner transactions for the opponent too.
    const routed = OPPONENT_ROSTER_ACTIONS.has(a.type) ? routeRosterAction(root.state, a, { today: easternToday(), schedule: root.data.schedule, slots: root.state.league.slots, resolve: root.resolve }, planSide) : null;
    if (routed) {
      for (const r of routed) root.dispatch(r);
      return;
    }
    if (OPPONENT_ROSTER_ACTIONS.has(a.type)) root.dispatch({ type: 'matchupOpponentRoster', action: a as Extract<Action, { type: 'addPlayers' | 'removePlayer' | 'updateEntry' | 'replacePlayer' | 'clearRoster' }>, ...(mineSide ? { team: 'me' as const } : {}) });
    else if (a.type === 'addCustomPlayer') root.dispatch(a);
    // anything else is ignored: the opponent's roster entry can never reach the user's own state
  };
  const playersMap = new Map<string, Player>();
  for (const e of oppToday) {
    const p = root.resolve(e.playerId);
    if (p) playersMap.set(e.playerId, p);
  }
  return {
    ...root,
    // The pool is everyone who could be on the team during the matchup, so the league's roster size does not apply; its IR slots do.
    state: { ...root.state, league: { ...root.state.league, rosterSize: Number.MAX_SAFE_INTEGER }, roster: [...oppToday], manual: {}, scenario: EMPTY_SCENARIO },
    dispatch,
    transact: mineSide ? root.transactMine : root.transactOpponent,
    lineupPlayers: toLineupPlayers(oppToday, playersMap),
    days: new Map(),
    team: { side: key, rosterLocked: true, entryMode: 'search', labels: { owner: mineSide ? 'your' : 'the opponent’s' }, ...(mineSide && syncRun ? { sync: { run: syncRun } } : {}) },
  };
}

/** One team's candidates and the inputs of its per-date pipeline. */
export interface TeamModel {
  key: TeamKey;
  /** Every candidate (current roster first, then former players by their intervals), as lineup players. */
  players: LineupPlayer[];
  input: TeamDayInput;
}

/** The scenario's availability assumptions applied to lineup players: one the user treats as available in this matchup is no longer out by default (his injury status itself is untouched). */
const withScenario = (players: LineupPlayer[], available: readonly string[] | undefined): LineupPlayer[] =>
  !available?.length ? players : players.map((p) => (p.outFrom !== undefined && available.includes(p.id) ? (({ outFrom: _o, ...rest }) => rest)(p) : p));

/** The scenario pool of one side: the opponent's, or the user's hypothetical working roster once it is copied (undefined before: the planner then reads the saved My Team, as an older save did). */
const poolOf = (m: AppCtx['state']['matchup'], key: TeamKey): { roster: RosterEntry[]; events: RosterEvent[] } | undefined =>
  key === 'opponent' ? { roster: m.opponent.roster, events: m.opponent.events ?? [] } : m.me.roster ? { roster: m.me.roster, events: m.me.events ?? [] } : undefined;

/** A pool's players by date when it has roster events of its own (Batch 2); otherwise undefined and every pool member counts on every date, as before. */
function poolPlayersOn(root: AppCtx, key: TeamKey): ((date: ISODate) => LineupPlayer[]) | undefined {
  const pool = poolOf(root.state.matchup, key);
  if (!pool || pool.events.length === 0) return undefined;
  const map = new Map<string, Player>();
  for (const e of pool.roster) {
    const p = root.resolve(e.playerId);
    if (p) map.set(e.playerId, p);
  }
  return (date) => withScenario(toLineupPlayers(entriesOn(pool.roster, pool.events, date), map), root.state.matchup[key].available);
}

export function buildTeamModel(root: AppCtx, key: TeamKey): TeamModel {
  const m = root.state.matchup;
  // My team is my Games Optimizer roster and lineups as they are (2026-12-10); only the opponent's pool is entered here. Everyone in the opponent's pool counts as a member on every date (the daily lineup decides who contributes), so dates from an earlier version's "roster changes" are not applied to either team.
  // Both sides are editable hypothetical working copies (2026-12-21): the opponent's pool, and the user's copy of My Team. Only an older save that has not copied My Team yet reads the saved roster, which is what the copy starts as.
  const pool = poolOf(m, key);
  const team: { intervals: MembershipInterval[]; overrides: Record<ISODate, DayOverride> } = { intervals: [], overrides: key === 'me' ? m.me.overrides : m.opponent.overrides };
  const current: readonly RosterEntry[] = pool ? pool.roster : root.rosterBook ?? root.state.roster;
  // The user's roster events resolve my team's membership and IR per date (Matchup Planner 2.0); the opponent's pool and a save without events are unchanged.
  const available = m[key].available;
  const basePlayersOn = pool ? poolPlayersOn(root, key) : root.rosterOn;
  const playersOn = basePlayersOn && available?.length ? (date: ISODate) => withScenario(basePlayersOn(date), available) : basePlayersOn;
  const currentIds = new Set(current.map((e) => e.playerId));
  const former: RosterEntry[] = [...new Set(team.intervals.map((i) => i.playerId))].filter((id) => !currentIds.has(id)).map((playerId) => ({ playerId, onIr: false }));
  const map = new Map<string, Player>();
  for (const e of [...current, ...former]) {
    const p = root.resolve(e.playerId);
    if (p) map.set(e.playerId, p);
  }
  const players = withScenario(toLineupPlayers([...current, ...former], map), available);
  const roster: TeamRoster = { players, current: currentIds, intervals: team.intervals, ...(playersOn ? { playersOn } : {}) };
  return { key, players, input: { roster, base: key === 'me' ? root.state.manual : {}, overrides: team.overrides, ...(key === 'me' ? { vacated: m.me.vacated } : {}) } };
}

const sameLineup = (a: Lineup, b: Lineup) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * The override to store when a team's lineup for a date is edited: nothing (clearing the matchup lineup) when it equals what the day would be without one (the inherited Games Optimizer
 * lineup, repaired, or the automatic one), else the exact lineup. So choosing the lineup the team would have anyway leaves no matchup-only record.
 */
export function makeTeamOverride(model: TeamModel, seats: readonly Seat[], schedule: ScheduleIndex, date: ISODate, next: Lineup): DayOverride | null {
  const { [date]: _own, ...others } = model.input.overrides;
  const without = teamDay(date, { ...model.input, overrides: others }, seats, schedule);
  return sameLineup(lineupOf(without.result), next) ? null : { start: [], sit: [], lineup: next };
}

/** The context the reused day editor runs in for one team. */
export function teamEditorCtx(root: AppCtx, model: TeamModel, days: readonly TeamDay[], seats: readonly Seat[]): AppCtx {
  const key = model.key;
  const dispatch = (a: Action) => {
    if (a.type === 'setManual') root.dispatch({ type: 'matchupSetOverride', team: key, date: a.date, override: a.override });
    else if (a.type === 'clearManual') root.dispatch({ type: 'matchupClearOverrides', team: key, dates: a.dates });
    // The opponent's ★ is the roster entry's own Preferred flag (the one the optimizer already reads), routed to the opponent's roster and nothing else of the entry.
    // Both teams' ★ is their working roster's own Preferred flag (2026-12-21: the user's hypothetical roster too), routed to that working copy and nothing else of the entry.
    else if (a.type === 'updateEntry' && Object.keys(a.patch).every((k) => k === 'preferred')) root.dispatch({ type: 'matchupOpponentRoster', action: a, ...(key === 'me' ? { team: 'me' as const } : {}) });
    // everything else (IR, roster edits) is not available in the day editor
  };
  return {
    ...root,
    dispatch,
    lineupPlayers: model.players,
    days: new Map(days.map((d) => [d.date, d.result])),
    // The day picker's totals are this team's, not Games Optimizer's.
    summarizeWindow: (w, d, roster) => {
      const byDate = d ?? new Map(days.map((x) => [x.date, x.result]));
      return summarize(w.dates.map((x) => byDate.get(x)!).filter(Boolean), roster ?? model.players, w.start, w.end);
    },
    team: {
      side: key,
      rosterOn: (date) => membersOn(model.input.roster, date),
      makeOverride: (date, next) => makeTeamOverride(model, seats, root.data.schedule, date, next),
      rosterLocked: true,
      starrable: true,
      labels:
        key === 'me'
          ? { owner: 'your', changed: 'Custom lineup', optimized: 'Automatic', note: 'This day uses a saved lineup: yours from Games Optimizer, or one set here for this matchup. Changes made here apply to this matchup only, and starring players won’t change it.', reset: 'Reset to Games Optimizer' }
          : { owner: 'the opponent’s', changed: 'Edited', optimized: 'Automatic', note: 'This day uses a lineup you set for the opponent. It applies to this matchup only, and starring players won’t change it.', reset: 'Reset to automatic' },
    },
  };
}
