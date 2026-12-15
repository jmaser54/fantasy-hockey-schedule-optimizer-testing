/**
 * Which of the user's persistent fantasy teams a player is on (Batch C). Pure: no UI, no storage, no clock.
 *
 * The app only knows what the user entered: their own team and the Opponent Teams they created. A player on none of them is simply "not on a known team": nothing here, or anywhere that
 * uses it, may call that player available or a free agent. A Matchup Planner opponent is a hypothetical scenario pool and is never read here.
 */
import type { Player, RosterEntry } from './types.ts';

export type FantasyOwner = { kind: 'me'; name: string } | { kind: 'opponent'; teamId: string; name: string };

/** The NHL ids of the players in a roster (entries that resolve to a player with an NHL id). */
export function rosterNhlIdSet(roster: readonly RosterEntry[], resolve: (id: string) => Player | undefined): Set<number> {
  const out = new Set<number>();
  for (const e of roster) {
    const n = resolve(e.playerId)?.nhlId;
    if (n !== undefined) out.add(n);
  }
  return out;
}

/** The roster entry for an NHL id in a roster (matched by the player the entry resolves to, so an older saved id still counts), if any. */
export function entryForNhlId(roster: readonly RosterEntry[], nhlId: number, resolve: (id: string) => Player | undefined): RosterEntry | undefined {
  return roster.find((e) => resolve(e.playerId)?.nhlId === nhlId);
}

/**
 * The team that has the player: the user's own team first (`mine`: its roster today, IR included), then the Opponent Teams in their saved order. null: no known team.
 * A player is on one persistent team at a time, so the order only matters for data that predates that rule.
 */
export function fantasyOwnerOf(
  nhlId: number,
  mine: { name: string; roster: readonly RosterEntry[] },
  opponents: readonly { id: string; name: string; roster: readonly RosterEntry[] }[],
  resolve: (id: string) => Player | undefined,
): FantasyOwner | null {
  if (entryForNhlId(mine.roster, nhlId, resolve)) return { kind: 'me', name: mine.name };
  const team = opponents.find((t) => entryForNhlId(t.roster, nhlId, resolve));
  return team ? { kind: 'opponent', teamId: team.id, name: team.name } : null;
}

/** The pool ids the Stats Normalizer's selector uses and how a saved one is read back. */
export type PoolId = 'all' | 'me' | `opp:${string}`;
export const OPPONENT_POOL_PREFIX = 'opp:';
export const opponentPool = (teamId: string): PoolId => `${OPPONENT_POOL_PREFIX}${teamId}`;
/** A saved pool id that is still valid (the team exists), else 'all'. */
export function activePool(saved: string, opponents: readonly { id: string }[]): PoolId {
  if (saved === 'me') return 'me';
  if (saved.startsWith(OPPONENT_POOL_PREFIX)) {
    const id = saved.slice(OPPONENT_POOL_PREFIX.length);
    return opponents.some((t) => t.id === id) ? (saved as PoolId) : 'all';
  }
  return 'all';
}
