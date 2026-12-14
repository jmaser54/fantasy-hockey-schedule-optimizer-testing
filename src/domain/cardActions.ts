/**
 * Player Card roster actions (Batch 2). Pure: no UI, no storage, no clock.
 *
 * The card can change ONE team's roster in this batch: the user's own (My Team), and only when it was opened by the normal application. The target is decided here, from the
 * explicit context the opening place gave (never from the current roster, the current page or whichever team happens to be available), and it fails closed: anything unrecognized,
 * scoped to a Matchup Planner side, read-only (Matchup Results, Trade Lab) or in conflict has no target, so the card offers no action.
 *
 * Every action is a request to the shared transaction planner (`planRosterTransaction`); this module only builds the request and words the planner's own plan for the review step. It never
 * approximates a consequence itself.
 */
import type { CardTeam } from './cardOwnership.ts';
import type { PlayerOp, TransactionPlan, TransactionRequest } from './rosterTransactions.ts';
import type { TxKind } from './txLog.ts';
import type { RosterStatus } from './rosterTimeline.ts';
import type { ISODate } from './types.ts';

/** The one team a Player Card may change in this batch. Persistent opponent teams and Matchup Planner scenarios get their own targets in later batches. */
export type CardTarget = 'my-team' | null;

/**
 * The target of a card. `explicit` is the team a call site named, `scoped` the team of the surrounding Matchup Planner view (undefined outside Matchup Planner).
 * My Team only when nothing names or scopes another context: not read-only, not named 'opponent', not inside any Matchup Planner view (either side), not a conflict.
 */
export function resolveCardTarget(explicit: CardTeam | undefined, scoped: CardTeam | undefined, readOnly = false): CardTarget {
  if (readOnly) return null;
  if (scoped !== undefined) return null; // a Matchup Planner view (its own side or the opponent's): scenario editing is a later batch
  if (explicit !== undefined && explicit !== 'me') return null; // the opponent, or a value nobody recognizes
  return 'my-team';
}

export type CardAction = 'add' | 'drop' | 'ir' | 'activate';

export const CARD_ACTION_LABEL: Record<CardAction, string> = { add: 'Add to My Team', drop: 'Drop', ir: 'Move to IR', activate: 'Activate' };
const KIND: Record<CardAction, TxKind> = { add: 'add', drop: 'drop', ir: 'toIr', activate: 'activate' };

/** The actions that fit a player's status today on My Team: no contradictory ones. */
export function actionsFor(status: RosterStatus): CardAction[] {
  if (status === 'active') return ['drop', 'ir'];
  if (status === 'ir') return ['activate'];
  return ['add'];
}

/** The planner request for one action, effective on `today`. Limits are enforced: the card never adds, drops or replaces anyone on its own. */
export function requestFor(action: CardAction, playerId: string, today: ISODate): TransactionRequest {
  const op: PlayerOp = { kind: KIND[action], playerId, date: today };
  return { type: 'apply', ops: [op], enforceLimits: true };
}

export interface PlanReview {
  /** Whether the planner allows it. When false, `errors` say why and nothing can be confirmed. */
  valid: boolean;
  errors: string[];
  /** "Effective today (2027-03-10)" or the date the planner gave the operation. */
  effective: string;
  /** Roster and IR counts on the first affected date, as the planner computed them. */
  capacity: string[];
  /** Lineup seats the change touches, in date order. */
  lineup: string[];
  /** Planner warnings, advisories and the historical-review notes. */
  notes: string[];
  /** True when past lineups are touched and left for the user's review. */
  needsReview: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d: ISODate) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;

/** The review text of a planner plan. `nameOf` names a player id; `seatLabel` names a seat key ("C#0" → "C"). */
export function reviewPlan(plan: TransactionPlan, nameOf: (id: string) => string, seatLabel: (key: string) => string): PlanReview {
  const op = plan.ops[0];
  const effective = !op ? '' : op.date === plan.today ? `Effective today (${short(op.date)})` : op.date < plan.today ? `Effective ${short(op.date)} (in the past)` : `Effective ${short(op.date)} (scheduled)`;
  const row = plan.counts[0];
  const capacity: string[] = [];
  if (row) {
    const limit = (n: number) => (Number.isFinite(n) ? `limit ${n}` : 'limit not set in League Settings');
    capacity.push(`Active roster: ${row.before.active} → ${row.after.active} (${limit(row.limits.roster)})`);
    capacity.push(`IR: ${row.before.ir} → ${row.after.ir} (${limit(row.limits.ir)})`);
  }
  // One line per seat the change touches: the emptied seat and what filled it (or that nobody could).
  const lineup: string[] = [];
  const changes = plan.lineupChanges;
  for (const c of changes) {
    const seat = c.seat ? seatLabel(c.seat) : '';
    if (c.kind === 'remove') {
      const fill = changes.find((x) => x.kind === 'fill' && x.date === c.date && x.seat === c.seat);
      const review = changes.some((x) => x.kind === 'review' && x.date === c.date && x.seat === c.seat);
      const who = c.playerId ? nameOf(c.playerId) : 'The player';
      if (fill?.replacement) lineup.push(`${short(c.date)}, ${seat}: ${who} is replaced by ${nameOf(fill.replacement)}.`);
      else if (review) lineup.push(`${short(c.date)}, ${seat}: ${who} leaves this past lineup; the seat is left empty for your review.`);
      else lineup.push(`${short(c.date)}, ${seat}: ${who} leaves the seat and nobody with a game can take it, so it is left empty.`);
    } else if (c.kind === 'keep') lineup.push(`${short(c.date)}, ${seat}: ${c.note ?? 'kept as it was.'}`);
    else if (c.kind === 'restore') lineup.push(`${short(c.date)}, ${seat}: ${c.replacement ? nameOf(c.replacement) : 'the seat'} is restored.`);
    else if (c.kind === 'freeze') lineup.push(`${short(c.date)}: ${c.note ?? 'The lineup was saved as it was.'}`);
  }
  const notes = [...plan.warnings.map((w) => w.message), ...plan.advisories];
  if (plan.rescoring) notes.push(plan.rescoring);
  if (plan.review.length) notes.push(`${plan.review.length} seat${plan.review.length === 1 ? '' : 's'} in past lineups ${plan.review.length === 1 ? 'is' : 'are'} left empty for you to review.`);
  return { valid: plan.valid, errors: plan.errors.map((e) => e.message), effective, capacity, lineup, notes, needsReview: plan.review.length > 0 };
}
