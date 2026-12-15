/**
 * The scoped context a persistent Opponent Team's roster page runs in (Batch C). The reused roster views read `useApp()` only, so this context makes them edit ONE Opponent Team's roster: its
 * `state.roster` is that team's, and its dispatch is a whitelist routed to `opponentRoster` for that team. Nothing here can reach the user's roster, lineups, Trade Lab draft or the Matchup
 * Planner's scenario pool: every other action is dropped.
 */
import { displayTeamName, EMPTY_SCENARIO, type Action, type OpponentRosterAction, type OpponentTeam } from '../state/appState.ts';
import type { AppCtx } from './context.ts';

/** The only roster edits an Opponent Team's page may dispatch (each is applied to that team's roster alone). `addCustomPlayer` writes the shared player directory, as the Matchup Planner's does. */
const TEAM_ROSTER_ACTIONS = new Set(['addPlayers', 'removePlayer', 'updateEntry', 'replacePlayer', 'clearRoster']);

export function opponentTeamCtx(root: AppCtx, team: OpponentTeam): AppCtx {
  const dispatch = (a: Action) => {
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
  return {
    ...root,
    // A fantasy team of someone else has no roster or IR limit here (the app knows only the user's league settings, which describe the user's own team).
    state: { ...root.state, league: { ...root.state.league, rosterSize: Number.MAX_SAFE_INTEGER, irSlots: Number.MAX_SAFE_INTEGER }, roster: [...team.roster], rosterEvents: [], manual: {}, scenario: EMPTY_SCENARIO },
    dispatch,
    lineupPlayers: [],
    days: new Map(),
    rosterOn: undefined,
    rosterBook: undefined,
    bookPlayers: undefined,
    team: { rosterLocked: true, entryMode: 'search', labels: { owner: 'this team’s' }, persistent: { claimedElsewhere } },
  };
}
