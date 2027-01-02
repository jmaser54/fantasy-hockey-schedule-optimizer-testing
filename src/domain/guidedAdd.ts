/**
 * Guided full-roster Add (Batch 3). Pure: no UI, no storage, no clock.
 *
 * When an Add cannot proceed because the active roster is full, the user drops a player or moves one to IR. That and the incoming add are ONE request to the shared transaction planner
 * (`planRosterTransaction`, limits enforced), effective today (a Matchup Planner Lineups tab: on the day being viewed). The planner decides whether the combination is valid and the reducer commits it atomically (every operation or none).
 * This module only builds that request and words the confirmation; it has no roster rules of its own.
 */
import type { PlayerOp, TransactionPlan, TransactionRequest } from './rosterTransactions.ts';
import type { ISODate } from './types.ts';

/** What the incoming player does: an Add, or the Activation of a player on IR (2026-12-16: the same guided screen, the same planner request with `activate` in place of `add`). */
export type IncomingKind = 'add' | 'activate';
export type GuidedPick = 'drop' | 'ir';
/** What happens to which player, by player id (the screen sends one at a time). */
export type GuidedPicks = Readonly<Record<string, GuidedPick>>;

/** The planner request: drops, then IR moves, then the incoming add (roster order of `picks` is by insertion; the planner treats operations on one date together). */
export function guidedRequest(incomingId: string, picks: GuidedPicks, today: ISODate, incoming: IncomingKind = 'add', allDates = false, holdDay = false): TransactionRequest {
  // `allDates`: opened from a Matchup Planner Rosters tab, whose Add and Drop are team-wide. Moving to IR and activating stay dated.
  const wide = allDates ? { allDates } : {};
  // `holdDay`: opened from a Lineups tab, whose Add and Drop keep the day's lineup (the dropped player's seat stays empty, the added player takes none).
  const held = holdDay ? { holdDay } : {};
  const ids = Object.keys(picks);
  const ops: PlayerOp[] = [
    ...ids.filter((id) => picks[id] === 'drop').map((playerId) => ({ kind: 'drop' as const, playerId, date: today, ...wide, ...held })),
    ...ids.filter((id) => picks[id] === 'ir').map((playerId) => ({ kind: 'toIr' as const, playerId, date: today })),
    { kind: incoming, playerId: incomingId, date: today, ...(incoming === 'add' ? { ...wide, ...held } : {}) },
  ];
  return { type: 'apply', ops, enforceLimits: true };
}

/** An action on the full-roster screen: Drop or Move to IR (each with the incoming player), Activate a player on IR, or the incoming player alone when there is room after all. */
export type GuidedAction = GuidedPick | 'activate' | 'incoming';

/** The question each action asks (owner wording 2026-12-30 for Drop; the others follow it). `swapFor`: the player who takes the activated player's IR slot. */
export function guidedQuestion(action: GuidedAction, name: string, incoming: string, kind: IncomingKind, swapFor?: string): { title: string; message: string } {
  const joins = `${kind === 'activate' ? 'activate' : 'add'} ${incoming}`;
  if (action === 'drop') return { title: 'Drop player?', message: `Drop ${name} for ${incoming}?` };
  if (action === 'ir') return { title: 'Move player to IR?', message: `Move ${name} to IR and ${joins}?` };
  if (action === 'activate') return { title: 'Activate player?', message: swapFor ? `Activate ${name} and move ${swapFor} to IR?\nThe roster will still be full, so ${incoming} is not added yet.` : `Activate ${name}?` };
  return kind === 'activate' ? { title: 'Activate player?', message: `Activate ${incoming}?` } : { title: 'Add player?', message: `Add ${incoming}?` };
}

/** The planner's refusal reasons other than the two limits the guided screen exists to resolve (e.g. the player is already on the roster). */
export const otherErrors = (plan: TransactionPlan): string[] => plan.errors.filter((e) => e.code !== 'over-roster' && e.code !== 'over-ir').map((e) => e.message);

/** True when the planner refuses an Add only because the active roster is full: the one refusal the guided Add resolves (any other refusal keeps its own message). */
export const refusedOnlyForFullRoster = (plan: TransactionPlan): boolean => !plan.valid && plan.errors.length > 0 && plan.errors.every((e) => e.code === 'over-roster');
