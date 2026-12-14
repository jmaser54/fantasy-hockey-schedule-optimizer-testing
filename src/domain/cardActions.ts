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

export const CARD_ACTION_LABEL: Record<CardAction, string> = { add: 'Add', drop: 'Drop', ir: 'Move to IR', activate: 'Activate' };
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

/** The confirmation question: "Add X to <team>?", "Drop X from <team>?", "Move X to IR on <team>?", "Activate X on <team>?". `team` is the saved team name, else "Your Team". */
export function confirmQuestion(action: CardAction, player: string, team: string): string {
  switch (action) {
    case 'add': return `Add ${player} to ${team}?`;
    case 'drop': return `Drop ${player} from ${team}?`;
    case 'ir': return `Move ${player} to IR on ${team}?`;
    case 'activate': return `Activate ${player} on ${team}?`;
  }
}

/** The short confirmation shown after a commit. */
export const DONE_VERB: Record<CardAction, string> = { add: 'Added', drop: 'Dropped', ir: 'Moved to IR:', activate: 'Activated' };

/**
 * Why the planner will not allow the change (its own messages: a full roster or IR, a status that changed). Empty when it can be confirmed. The ordinary confirmation shows nothing else of the
 * plan (no counts, seats, dates or notes); the plan itself still carries everything the reducer re-checks.
 */
export const planErrors = (plan: TransactionPlan): string[] => (plan.valid ? [] : plan.errors.length ? plan.errors.map((e) => e.message) : ['This change is not allowed.']);
