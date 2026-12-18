/**
 * The scoped context a persistent Opponent Team's roster page runs in (Batch C). The reused roster views read `useApp()` only, so this context makes them edit ONE Opponent Team's roster: its
 * `state.roster` is that team's, and its dispatch is a whitelist routed to `opponentRoster` for that team. Nothing here can reach the user's roster, lineups, Trade Lab draft or the Matchup
 * Planner's scenario pool: every other action is dropped.
 */
import { easternToday } from '../domain/dates.ts';
import { planTeamRoster } from '../domain/teamRoster.ts';
import type { Player } from '../domain/types.ts';
import { displayTeamName, EMPTY_SCENARIO, type Action, type OpponentRosterAction, type OpponentTeam } from '../state/appState.ts';
import { refusesIr } from '../state/rosterRouting.ts';
import type { AppCtx } from './context.ts';

/**
 * The only roster edits an Opponent Team's page may dispatch (each is applied to that team's roster alone). `addCustomPlayer` writes the shared player directory, as the Matchup Planner's does.
 * Since 2026-12-16 the page's additions, drops and IR moves are planner transactions (`transact`, the league's roster and IR limits); the only plan it can commit is its own team's
 * (`rosterTransaction` is routed to `opponentTransaction`, which accepts nothing but a plan made for a plain team roster). The unplanned, limit-free `addPlayers` is not on the whitelist: the
 * page has no way to add a player outside the planner.
 */
const TEAM_ROSTER_ACTIONS = new Set(['removePlayer', 'updateEntry', 'replacePlayer', 'clearRoster']);

export function opponentTeamCtx(root: AppCtx, team: OpponentTeam): AppCtx {
  const dispatch = (a: Action) => {
    if (a.type === 'rosterTransaction') {
      if (a.plan.side === 'team') root.dispatch({ type: 'opponentTransaction', id: team.id, plan: a.plan });
      return; // a plan for My Team or the Matchup Planner's opponent can never pass through here
    }
    if (a.type === 'setPendingImport') return root.dispatch({ ...a, team: team.id }); // this team's pending import only (2026-12-18)
    if (refusesIr(a, root.resolve)) return; // fantasy IR needs an explicit injury designation, also for the unplanned `updateEntry`
    if (TEAM_ROSTER_ACTIONS.has(a.type)) root.dispatch({ type: 'opponentRoster', id: team.id, action: a as OpponentRosterAction });
    else if (a.type === 'addCustomPlayer') root.dispatch(a);
    // anything else (a planner transaction, the user's lineups, Trade Lab, settings) is ignored: this page can never reach it
  };
  /** The name of the persistent team that already has the player (the user's own team first), or null. Matched by the player each entry resolves to, so an older saved id counts. */
  const claimedElsewhere = (playerId: string): string | null => {
    const nhlId = root.resolve(playerId)?.nhlId;
    const has = (roster: readonly { playerId: string }[]) => roster.some((e) => e.playerId === playerId || (nhlId !== undefined && root.resolve(e.playerId)?.nhlId === nhlId));
    if (has(root.state.roster)) return displayTeamName(root.state);
    return root.state.opponents.find((t) => t.id !== team.id && has(t.roster))?.name ?? null;
  };
  /** Plans a request for THIS team's roster with the league's roster and IR limits (the shared planner; see `domain/teamRoster.ts`). `extra`: a custom player just created. */
  const transact = (request: Parameters<AppCtx['transact']>[0], extra: readonly Player[] = []) =>
    planTeamRoster(team.roster, root.state.league, easternToday(), (id) => extra.find((p) => p.id === id) ?? root.resolve(id), request);
  return {
    ...root,
    // A persistent Opponent Team obeys the league's roster size and IR slots like My Team (owner request 2026-12-16); `teamName` is this team's, for the confirmations.
    // `pendingImport` is this team's own (never My Team's).
    state: { ...root.state, teamName: team.name, roster: [...team.roster], rosterEvents: [], manual: {}, scenario: EMPTY_SCENARIO, pendingImport: team.pendingImport },
    dispatch,
    transact,
    lineupPlayers: [],
    days: new Map(),
    rosterOn: undefined,
    rosterBook: undefined,
    bookPlayers: undefined,
    team: { rosterLocked: true, entryMode: 'search', labels: { owner: 'this team’s' }, persistent: { claimedElsewhere } },
  };
}
