/**
 * Routing of the legacy roster actions through the transaction planner (Matchup Planner 2.0, Batch 2). Pure.
 *
 * The reducer has no schedule or player data, so it cannot plan lineup changes. The app's dispatch (the one place that has them) therefore turns a legacy single-player action into a planner
 * `rosterTransaction` before it reaches the reducer, whenever the team has a timeline (any roster event). Without a timeline the action goes on unchanged (the save behaves exactly as before
 * Matchup Planner 2.0). The reducer's own cases for these actions remain as the schedule-free fallback (events only, no lineup edits) for headless use and tests.
 *
 * Routed: removePlayer, updateEntry's `onIr`, applyIrChange, scenarioApply. Never routed: addPlayers (imports, warning-only), clearRoster (a deliberate reset that keeps history), replacePlayer
 * and matchupReplaceId (an id change, not membership), setManual/clearManual (lineups), updateEntry's stars and position overrides.
 */
import { planRosterTransaction, type PlanEnv, type PlayerOp, type Side, type TransactionPlan, type TransactionRequest } from '../domain/rosterTransactions.ts';
import { statusOn } from '../domain/rosterTimeline.ts';
import { irEligible } from '../domain/injury.ts';
import type { ISODate, Player } from '../domain/types.ts';
import { planInputsOf, planRefusal, type Action, type AppState } from './appState.ts';

export interface RouteEnv extends PlanEnv {
  today: ISODate;
}

/** Plans a request for one team from the stored state (the stored book, not today's roster). */
export const planFor = (state: AppState, side: Side, env: RouteEnv, request: TransactionRequest, extra: readonly Player[] = []): TransactionPlan =>
  planRosterTransaction(planInputsOf(state, side, env.today), extra.length ? { ...env, resolve: (id) => extra.find((p) => p.id === id) ?? env.resolve(id) } : env, request);

const tx = (plan: TransactionPlan, extra: Partial<Extract<Action, { type: 'rosterTransaction' }>> = {}): Action => ({ type: 'rosterTransaction', plan, ...extra });

/**
 * The actions to dispatch instead of `action`, or null when the action is not routed (dispatch it as it is). An empty list means the action was routed and refused (nothing to do or not allowed).
 * `state` is the STORED state. For the opponent (`side: 'opponent'`) `action` is the inner roster action of `matchupOpponentRoster`.
 */
export function routeRosterAction(state: AppState, action: Action, env: RouteEnv, side: Side = 'me'): Action[] | null {
  const inputs = planInputsOf(state, side, env.today);
  if (inputs.events.length === 0) return null; // no timeline: the save behaves exactly as before
  const one = (op: PlayerOp, enforceLimits = false): Action[] => {
    const plan = planFor(state, side, env, { type: 'apply', ops: [op], enforceLimits });
    return plan.valid ? [tx(plan)] : [];
  };
  if (action.type === 'removePlayer') return one({ kind: 'drop', playerId: action.id, date: action.date ?? env.today, ...(side === 'me' ? {} : { allDates: true }) }); // a Matchup Planner roster's Remove is team-wide (2027-01-02)
  if (action.type === 'updateEntry' && action.patch.onIr !== undefined) {
    const entry = inputs.book.find((e) => e.playerId === action.id);
    const date = action.date ?? env.today;
    const now = statusOn(inputs.events, entry, action.id, date);
    const { onIr, ...rest } = action.patch;
    const out: Action[] = [];
    if (now !== 'out' && now !== (onIr ? 'ir' : 'active')) out.push(...one({ kind: onIr ? 'toIr' : 'activate', playerId: action.id, date }));
    if (Object.keys(rest).length) out.push({ ...action, patch: rest });
    return out;
  }
  if (side === 'me' && action.type === 'applyIrChange') return one({ kind: action.onIr ? 'toIr' : 'activate', playerId: action.id, date: env.today });
  if (side === 'me' && action.type === 'scenarioApply') {
    const drops = state.scenario.drops.filter((id) => statusOn(inputs.events, inputs.book.find((e) => e.playerId === id), id, env.today) !== 'out');
    const adds = state.scenario.adds.filter((id) => statusOn(inputs.events, inputs.book.find((e) => e.playerId === id), id, env.today) === 'out');
    const ops: PlayerOp[] = [...drops.map((playerId) => ({ kind: 'drop' as const, playerId, date: env.today })), ...adds.map((playerId) => ({ kind: 'add' as const, playerId, date: env.today }))];
    if (ops.length === 0) return null; // nothing to change: the reducer just clears the draft
    const plan = planFor(state, side, env, { type: 'apply', ops, enforceLimits: false });
    return plan.valid ? [tx(plan, { trade: true })] : [];
  }
  return null;
}

/** Dispatches `action`, unless it is a transaction plan the reducer would refuse: then nothing changes and the user is told why (a refusal is never silent). `state` is the STORED state. */
export function commitOrTell(state: AppState, action: Action, dispatch: (a: Action) => void, toast: (text: string) => void): void {
  const why = planRefusal(state, action);
  if (why) toast(`Roster not changed. ${why}`);
  else dispatch(action);
}

/**
 * A legacy roster action that would put a player on IR without a qualifying injury designation (fantasy IR eligibility, 2026-12-16). The planner refuses these for routed actions; this closes the
 * saves with no timeline, where `updateEntry` / `applyIrChange` reach the reducer unplanned. The reducer has no player data, so the dispatch layers (App, the Matchup opponent's roster entry) call it.
 */
export const refusesIr = (action: Action, resolve: (id: string) => Player | undefined): boolean =>
  (action.type === 'applyIrChange' && action.onIr && !irEligible(resolve(action.id))) || (action.type === 'updateEntry' && action.patch.onIr === true && !irEligible(resolve(action.id)));
