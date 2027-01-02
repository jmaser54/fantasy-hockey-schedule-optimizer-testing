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

/** The two limit warnings, in the owner's exact wording (2026-12-22): the same on My Team, every Opponent Team and both Matchup Planner rosters. */
export const overRosterText = (excess: number): string => `Roster is over the limit. Drop or move ${excess === 1 ? 'a player' : `${excess} players`} to IR.`;
export const OVER_IR_TEXT = 'Too many players are on IR. Activate a player from IR.';

/**
 * The warnings a roster has under the CURRENT league settings (none when it fits). Always worked out from the roster and the settings as they are now, never stored: so a roster that was imported,
 * saved or restored before the settings changed is judged by the settings of today, in both directions.
 */
export const limitWarnings = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>): string[] => [
  ...(activeExcess(roster, league) > 0 ? [overRosterText(activeExcess(roster, league))] : []),
  ...(irExcess(roster, league) > 0 ? [OVER_IR_TEXT] : []),
];

/** Why a page cannot use these teams' rosters yet (it names them; the warnings themselves are above each roster's player list). */
export const correctFirstText = (teams: readonly string[]): string =>
  teams.length === 1 ? `${teams[0]}’s roster doesn’t fit your league settings. Correct it before continuing.` : `The rosters of ${teams.join(' and ')} don’t fit your league settings. Correct them before continuing.`;

/** Where the user must stay: the roster being resolved, or null. A flag whose roster now fits is stale and ignored. */
export type Blocked = { tab: 'roster'; teamId?: string } | { tab: 'matchup'; side: 'me' | 'opponent' };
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
  return t ? { tab: 'roster', teamId: t.id } : null;
}

/** Said when the user tries to leave a roster that is still being resolved. */
export const leaveText = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>): string => `Finish your roster before leaving. ${limitWarnings(roster, league).join(' ')}`;
