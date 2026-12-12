/**
 * Player Card team context and ownership (Batch 3A). Pure: no UI, no storage, no clock.
 *
 * The shared Player Card is opened from many places. It must know WHICH team it was opened for (the user's by default; the opponent's only when the opening place is explicitly the
 * opponent's), and whether that team's roster may be managed from there. It then resolves the player against THAT team's roster book and dated events, never the other team's and never
 * the app's root `state.roster` (which is the user's roster today).
 */
import { statusOn, type RosterEvent, type RosterStatus } from './rosterTimeline.ts';
import type { ISODate, Player, RosterEntry } from './types.ts';

export type CardTeam = 'me' | 'opponent';

export interface CardContext {
  team: CardTeam;
  /** No roster-changing action may be offered from this card (Matchup Results, Trade Lab, or a context that conflicts). */
  readOnly: boolean;
}

/**
 * The context a card opens with. `explicit` is the team a call site named; `scoped` is the team the surrounding Matchup Planner view belongs to. The user's team is the default:
 * the opponent is chosen only when a source names it, and when the two sources disagree the context is ambiguous: the user's team, read-only. Nothing else can select the opponent.
 */
export function resolveCardContext(explicit: CardTeam | undefined, scoped: CardTeam | undefined, readOnly = false): CardContext {
  const named = [explicit, scoped].filter((t): t is CardTeam => t === 'me' || t === 'opponent');
  if (named.length === 2 && named[0] !== named[1]) return { team: 'me', readOnly: true };
  return { team: named[0] ?? 'me', readOnly };
}

export type ScheduledKind = 'add' | 'drop' | 'ir' | 'activate';

export interface Ownership {
  /** The status today (the effective date of a card action): active, on IR or not on the roster. */
  status: RosterStatus;
  /** The next status change after today, if one is scheduled. */
  scheduled: { kind: ScheduledKind; date: ISODate } | null;
  /** The roster-book entry the status was read from (its stars and position override apply to this team only); undefined when the team has never had the player. */
  entry: RosterEntry | undefined;
}

const rank = (s: RosterStatus) => (s === 'out' ? 0 : 1);

function kindOf(from: RosterStatus, to: RosterStatus): ScheduledKind {
  if (from === 'out') return 'add';
  if (to === 'out') return 'drop';
  return to === 'ir' ? 'ir' : 'activate';
}

/**
 * One team's ownership of a player. The player is found in the team's book by its identity, not only by id: a saved entry under an older id (espn-123 → nhl-456) is the same player when
 * `resolve` maps it to the card's NHL id. `book` and `events` are the team's own (the user's stored book and events, or the opponent's pool and events).
 */
export function ownershipOf(book: readonly RosterEntry[], events: readonly RosterEvent[], nhlId: number, resolve: (id: string) => Player | undefined, today: ISODate): Ownership {
  const canonical = resolve(`nhl-${nhlId}`);
  const entries = book.filter((e) => e.playerId === canonical?.id || resolve(e.playerId)?.nhlId === nhlId);
  if (entries.length === 0) return { status: 'out', scheduled: null, entry: undefined };
  // Duplicate entries for one player should not exist; if they do, a rostered one wins over a dropped one, then the canonical id, then book order.
  const now = entries.map((entry) => ({ entry, status: statusOn(events, entry, entry.playerId, today) }));
  const best = [...now].sort((a, b) => rank(b.status) - rank(a.status) || Number(b.entry.playerId === canonical?.id) - Number(a.entry.playerId === canonical?.id))[0]!;
  const dates = [...new Set(events.filter((e) => e.playerId === best.entry.playerId && e.date !== null && e.date > today).map((e) => e.date!))].sort();
  for (const date of dates) {
    const next = statusOn(events, best.entry, best.entry.playerId, date);
    if (next !== best.status) return { status: best.status, scheduled: { kind: kindOf(best.status, next), date }, entry: best.entry };
  }
  return { status: best.status, scheduled: null, entry: best.entry };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d: ISODate) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** The chip texts for a player's status: the current one, and the scheduled change (kept apart so the card can show them as different things). */
export function ownershipLabels(o: Ownership): { current: string; scheduled: string | null } {
  const current = o.status === 'active' ? 'On roster' : o.status === 'ir' ? 'IR' : 'Not on roster';
  if (!o.scheduled) return { current, scheduled: null };
  const text = { add: 'Add scheduled', drop: 'Drop scheduled', ir: 'IR scheduled', activate: 'Activation scheduled' }[o.scheduled.kind];
  return { current, scheduled: `${text} ${shortDate(o.scheduled.date)}` };
}
