/**
 * Full-IR swap (owner request 2026-12-16). Pure: no UI, no storage, no clock.
 *
 * When Move to IR is refused only because every IR slot is taken, the user picks a player on IR to activate instead of making separate moves. Both changes are ONE request to the
 * shared transaction planner (limits enforced, effective today): the activation frees the IR slot the Move to IR takes, and the active count is unchanged. The planner decides the
 * lineup afterwards; this module has no roster rules of its own.
 */
import type { TransactionPlan, TransactionRequest } from './rosterTransactions.ts';
import type { ISODate } from './types.ts';

export const IR_FULL_MESSAGE = 'IR is full. Select a player to activate from IR.';
export const ROSTER_FULL_MESSAGE = 'Roster is full. Drop or move a player to IR.';

/** True when the planner refuses a Move to IR only because the IR is full: the one refusal the swap resolves (any other refusal keeps its own message). */
export const refusedOnlyForFullIr = (plan: TransactionPlan): boolean => !plan.valid && plan.errors.length > 0 && plan.errors.every((e) => e.code === 'over-ir');

/** The one planner request: `outgoingId` moves to IR and `activateId` comes off IR, both today. */
export function irSwapRequest(outgoingId: string, activateId: string, today: ISODate): TransactionRequest {
  return {
    type: 'apply',
    ops: [
      { kind: 'toIr', playerId: outgoingId, date: today },
      { kind: 'activate', playerId: activateId, date: today },
    ],
    enforceLimits: true,
  };
}
