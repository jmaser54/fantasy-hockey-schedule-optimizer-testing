/**
 * Resolving an import that left a roster over the league's limit (owner request 2026-12-21). Pure: no UI, no storage, no clock.
 *
 * A paste or screenshot import adds every recognized player to the ordinary roster, even past the roster size, so nobody is silently lost. The roster then shows the ordinary Drop and Move to IR
 * controls and the capacity warning; the roster is "being resolved" (`resolveImport` on My Team or the Opponent Team) until its active count is within the roster size and its IR count within the IR
 * slots. Until then the user cannot leave it. Nothing here chooses players: the user uses the existing row actions, which are planner transactions like any other.
 */
import { entriesOn } from './rosterTimeline.ts';
import type { RosterEvent } from './rosterTimeline.ts';
import type { ISODate, LeagueConfig, RosterEntry } from './types.ts';

const finite = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** Active players above the roster size (0 for a blank league setting, which means no limit). */
export const activeExcess = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize'>): number =>
  finite(league.rosterSize) ? Math.max(0, roster.filter((e) => !e.onIr).length - league.rosterSize) : 0;

/** IR players above the IR slots (0 for a blank league setting). */
export const irExcess = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'irSlots'>): number =>
  finite(league.irSlots) ? Math.max(0, roster.filter((e) => e.onIr).length - league.irSlots) : 0;

export const overLimit = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>): boolean => activeExcess(roster, league) > 0 || irExcess(roster, league) > 0;

/** The capacity warning in its ordinary wording (one spot: the established message; several: the count). */
export const rosterFullText = (excess: number): string => (excess <= 1 ? 'Roster is full. Drop or move a player to IR.' : `Roster is full. Drop or move ${excess} players to IR.`);

/** What the user must still do, in the same wording, for an IR count over its slots too. */
export const resolveText = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>): string => {
  const a = activeExcess(roster, league);
  const i = irExcess(roster, league);
  if (a > 0) return rosterFullText(a);
  return i > 0 ? `IR is full. Activate ${i === 1 ? 'a player' : `${i} players`} from IR.` : '';
};

/** Where the user must stay: the roster being resolved, or null. A flag whose roster now fits is stale and ignored. */
export type Blocked = { tab: 'roster' } | { tab: 'opponent-teams'; teamId: string } | { tab: 'matchup'; side: 'me' | 'opponent' };
interface WorkingSide {
  roster?: readonly RosterEntry[];
  events?: readonly RosterEvent[];
  resolveImport?: boolean;
}
/** The Matchup Planner working roster being resolved (2026-12-22): judged on its dated roster today, like My Team. The opponent first (the side the user imports into), then the user's own. */
export function blockedMatchupSide(m: { me: WorkingSide; opponent: WorkingSide } | undefined, league: LeagueConfig, today: ISODate): 'me' | 'opponent' | null {
  if (!m) return null;
  for (const side of ['opponent', 'me'] as const) {
    const t = m[side];
    if (t.resolveImport && t.roster && overLimit(entriesOn(t.roster, t.events ?? [], today), league)) return side;
  }
  return null;
}
export function blockedRoster(
  s: { roster: readonly RosterEntry[]; rosterEvents: readonly RosterEvent[]; league: LeagueConfig; resolveImport?: boolean; opponents: readonly { id: string; roster: readonly RosterEntry[]; resolveImport?: boolean }[]; matchup?: { me: WorkingSide; opponent: WorkingSide } },
  today: ISODate,
): Blocked | null {
  if (s.resolveImport && overLimit(entriesOn(s.roster, s.rosterEvents, today), s.league)) return { tab: 'roster' };
  const side = blockedMatchupSide(s.matchup, s.league, today);
  if (side) return { tab: 'matchup', side };
  const t = s.opponents.find((x) => x.resolveImport && overLimit(x.roster, s.league));
  return t ? { tab: 'opponent-teams', teamId: t.id } : null;
}

/** Said when the user tries to leave a roster that is still being resolved. */
export const leaveText = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>): string => `Finish your roster before leaving. ${resolveText(roster, league)}`;
