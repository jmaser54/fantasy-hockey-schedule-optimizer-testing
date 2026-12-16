/**
 * Guided full-roster Add (Batch 3). Pure: no UI, no storage, no clock.
 *
 * When an Add cannot proceed because the active roster is full, the user picks which players to Drop or move to IR. All of it is ONE request to the shared transaction planner
 * (`planRosterTransaction`, limits enforced): the selected drops and IR moves plus the incoming add, all effective today. The planner decides whether the combination is valid and
 * the reducer commits it atomically (every operation or none). This module only builds that request and words the confirmation; it has no roster rules of its own.
 */
import type { PlayerOp, TransactionPlan, TransactionRequest } from './rosterTransactions.ts';
import type { ISODate } from './types.ts';

/** What the incoming player does: an Add, or the Activation of a player on IR (2026-12-16: the same guided screen, the same planner request with `activate` in place of `add`). */
export type IncomingKind = 'add' | 'activate';
export type GuidedPick = 'drop' | 'ir';
/** The user's selections by player id: at most one choice per player, so a contradictory pair cannot exist. */
export type GuidedPicks = Readonly<Record<string, GuidedPick>>;

/** A player's selection after a click: the same choice again clears it; the other choice replaces it. */
export function togglePick(picks: GuidedPicks, playerId: string, pick: GuidedPick): GuidedPicks {
  const next = { ...picks };
  if (next[playerId] === pick) delete next[playerId];
  else next[playerId] = pick;
  return next;
}

/** The planner request: drops, then IR moves, then the incoming add (roster order of `picks` is by insertion; the planner treats operations on one date together). */
export function guidedRequest(incomingId: string, picks: GuidedPicks, today: ISODate, incoming: IncomingKind = 'add'): TransactionRequest {
  const ids = Object.keys(picks);
  const ops: PlayerOp[] = [
    ...ids.filter((id) => picks[id] === 'drop').map((playerId) => ({ kind: 'drop' as const, playerId, date: today })),
    ...ids.filter((id) => picks[id] === 'ir').map((playerId) => ({ kind: 'toIr' as const, playerId, date: today })),
    { kind: incoming, playerId: incomingId, date: today },
  ];
  return { type: 'apply', ops, enforceLimits: true };
}

/** Whether moving `playerId` to IR (replacing any other choice for him) would leave the IR over its limit, as the planner sees it. `plan` plans a request without committing. */
export function irBlocked(plan: (r: TransactionRequest) => TransactionPlan, picks: GuidedPicks, playerId: string, today: ISODate, incoming?: { kind: IncomingKind; playerId: string }): boolean {
  const next = { ...picks, [playerId]: 'ir' as const };
  // An activation frees an IR slot in the same transaction, so it is part of the combined check (an Add changes no IR count and is left out, as before).
  const ops: PlayerOp[] = [...Object.keys(next).map((id) => ({ kind: next[id] === 'drop' ? ('drop' as const) : ('toIr' as const), playerId: id, date: today })), ...(incoming?.kind === 'activate' ? [{ kind: 'activate' as const, playerId: incoming.playerId, date: today }] : [])];
  return plan({ type: 'apply', ops, enforceLimits: true }).errors.some((e) => e.code === 'over-ir');
}

/** The one confirmation for the whole transaction: a title naming the team and one plain line per change. */
export function guidedSummary(incoming: string, picks: GuidedPicks, nameOf: (id: string) => string, team: string, kind: IncomingKind = 'add'): { title: string; lines: string[] } {
  const ids = Object.keys(picks);
  const lines = [`${kind === 'activate' ? 'Activate' : 'Add'} ${incoming}`];
  for (const id of ids) if (picks[id] === 'drop') lines.push(`Drop ${nameOf(id)}`);
  for (const id of ids) if (picks[id] === 'ir') lines.push(`Move ${nameOf(id)} to IR`);
  return { title: `Make these changes to ${team}?`, lines };
}

/** The planner's refusal reasons other than the two limits the guided screen exists to resolve (e.g. the player is already on the roster). */
export const otherErrors = (plan: TransactionPlan): string[] => plan.errors.filter((e) => e.code !== 'over-roster' && e.code !== 'over-ir').map((e) => e.message);

/** True when the planner refuses an Add only because the active roster is full: the one refusal the guided Add resolves (any other refusal keeps its own message). */
export const refusedOnlyForFullRoster = (plan: TransactionPlan): boolean => !plan.valid && plan.errors.length > 0 && plan.errors.every((e) => e.code === 'over-roster');
