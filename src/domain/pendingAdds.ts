/**
 * Bulk-add roster room (owner request 2026-12-18). Pure: no UI, no storage, no clock.
 *
 * A paste, screenshot or review import adds the players that fit (`planTeamAdds`); the players that did not fit are held as a PENDING list instead of being dropped from the
 * operation. The user frees the exact number of active spots they need: first by moving IR-eligible players to IR (when IR slots are open), and only when IR moves cannot free
 * enough, by dropping players. Nothing is chosen for the user. Completing the additions is ONE request to the shared transaction planner (drops, IR moves, then every pending add,
 * all today, limits enforced), so the pending players are added without being selected again and the planner keeps the final say on validity. The same module serves My Team and
 * persistent Opponent Teams; it has no roster rules of its own beyond the counts it shows.
 */
import { irEligible } from './injury.ts';
import type { GuidedPicks } from './guidedAdd.ts';
import type { PlayerOp, TransactionRequest } from './rosterTransactions.ts';
import type { ISODate, LeagueConfig, Player, RosterEntry } from './types.ts';

/**
 * A team's pending import as saved (2026-12-18, saved with the app state so it survives leaving the page and reloading): the players still to add, in order, and the user's IR / Drop
 * choices. My Team keeps it in `AppState.pendingImport`, each Opponent Team in its own `OpponentTeam.pendingImport`. Cleared only when the additions complete or the user cancels.
 */
export interface PendingImport {
  ids: string[];
  picks: GuidedPicks;
}

/** A saved pending import, checked on load: player ids as strings (each once), choices only 'drop' / 'ir'. Anything else, or an empty list, is no pending import. */
export function loadPendingImport(v: unknown): PendingImport | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as { ids?: unknown; picks?: unknown };
  const ids = Array.isArray(o.ids) ? [...new Set(o.ids.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
  if (!ids.length) return undefined;
  const picks: Record<string, 'drop' | 'ir'> = {};
  if (o.picks && typeof o.picks === 'object' && !Array.isArray(o.picks)) for (const [k, x] of Object.entries(o.picks)) if (x === 'drop' || x === 'ir') picks[k] = x;
  return { ids, picks };
}

/** The pending players still worth adding: in order, once each, and not already on this roster or claimed by another team (stale lists and duplicates fall away). */
export function livePending(pending: readonly string[], roster: readonly RosterEntry[], claimedElsewhere?: (id: string) => string | null | undefined): string[] {
  const on = new Set(roster.map((e) => e.playerId));
  return [...new Set(pending)].filter((id) => !on.has(id) && !claimedElsewhere?.(id));
}

/** A finite limit, or null for a blank league setting (no limit). */
const limit = (n: number | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null);

export interface RoomFacts {
  /** Active players now, and the league's roster size (null: no limit). */
  active: number;
  rosterSize: number | null;
  /** Active spots that must be freed before every pending player fits (0 when they already fit). */
  needed: number;
  /** Open IR slots, or null when the IR has no limit. 0 when the league has no IR. */
  irOpen: number | null;
  irUsed: number;
  irSlots: number | null;
  /** Active, IR-eligible players (Out, NHL injured reserve, Suspended) that could move to IR. */
  irCandidates: string[];
  /** Spots IR moves alone can free: min(candidates, open slots). */
  irCanFree: number;
  /** True when drops are needed because IR moves alone cannot free enough. */
  dropsNeeded: boolean;
}

/** The counts the room screen shows, from today's roster. `resolve` gives the player's (effective) injury status. */
export function roomFacts(roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>, pendingCount: number, resolve: (id: string) => Player | undefined): RoomFacts {
  const active = roster.filter((e) => !e.onIr);
  const irUsed = roster.length - active.length;
  const size = limit(league.rosterSize);
  const irSlots = limit(league.irSlots);
  const needed = size === null ? 0 : Math.max(0, active.length + pendingCount - size);
  const irOpen = irSlots === null ? null : Math.max(0, irSlots - irUsed);
  const irCandidates = irSlots === 0 ? [] : active.filter((e) => irEligible(resolve(e.playerId))).map((e) => e.playerId);
  const irCanFree = Math.min(irCandidates.length, irOpen ?? Infinity);
  return { active: active.length, rosterSize: size, needed, irOpen, irUsed, irSlots, irCandidates, irCanFree, dropsNeeded: irCanFree < needed };
}

/**
 * The selections that count, revalidated on every render (a saved choice can go stale): drops only when drops are needed (IR moves that are enough never ask for a drop), only players
 * still active on the roster, and IR moves only for players who are still IR-eligible (`resolve` gives the current, possibly manual, status).
 */
export function effectivePicks(picks: GuidedPicks, roster: readonly RosterEntry[], dropsNeeded: boolean, resolve?: (id: string) => Player | undefined): GuidedPicks {
  const active = new Set(roster.filter((e) => !e.onIr).map((e) => e.playerId));
  const out: Record<string, 'drop' | 'ir'> = {};
  for (const [id, k] of Object.entries(picks)) if (active.has(id) && (k === 'drop' ? dropsNeeded : !resolve || irEligible(resolve(id)))) out[id] = k;
  return out;
}

/** Spots still to free after the selections (never below 0). */
export const stillNeeded = (needed: number, picks: GuidedPicks): number => Math.max(0, needed - Object.keys(picks).length);

/** The one planner request: drops, then IR moves, then every pending add, all today. */
export function pendingRequest(pending: readonly string[], picks: GuidedPicks, today: ISODate): TransactionRequest {
  const ids = Object.keys(picks);
  const ops: PlayerOp[] = [
    ...ids.filter((id) => picks[id] === 'drop').map((playerId) => ({ kind: 'drop' as const, playerId, date: today })),
    ...ids.filter((id) => picks[id] === 'ir').map((playerId) => ({ kind: 'toIr' as const, playerId, date: today })),
    ...pending.map((playerId) => ({ kind: 'add' as const, playerId, date: today })),
  ];
  return { type: 'apply', ops, enforceLimits: true };
}

/**
 * The confirmation: a title naming the team, one line per change (IR moves, drops, then the additions) and the roster it leaves (active and IR counts against the league's limits).
 * `facts` are the counts before the change.
 */
export function pendingSummary(pending: readonly string[], picks: GuidedPicks, nameOf: (id: string) => string, team: string, facts?: { active: number; irUsed: number; rosterSize: number | null; irSlots: number | null }): { title: string; lines: string[]; after?: string } {
  const ids = Object.keys(picks);
  const ir = ids.filter((id) => picks[id] === 'ir');
  const out = {
    title: `Make these changes to ${team}?`,
    lines: [...ir.map((id) => `Move ${nameOf(id)} to IR`), ...ids.filter((id) => picks[id] === 'drop').map((id) => `Drop ${nameOf(id)}`), ...pending.map((id) => `Add ${nameOf(id)}`)],
  };
  if (!facts) return out;
  const active = facts.active - ids.length + pending.length;
  const irAfter = facts.irUsed + ir.length;
  const of = (n: number, max: number | null) => (max === null ? `${n}` : `${n} of ${max}`);
  return { ...out, after: `After: ${of(active, facts.rosterSize)} active${facts.irSlots === 0 ? '' : ` · IR ${of(irAfter, facts.irSlots)}`}` };
}

/** The final result, said once the transaction is committed. */
export function pendingDone(pending: readonly string[], picks: GuidedPicks, nameOf: (id: string) => string): string {
  const list = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
  const ids = Object.keys(picks);
  const ir = ids.filter((id) => picks[id] === 'ir').map(nameOf);
  const dropped = ids.filter((id) => picks[id] === 'drop').map(nameOf);
  return [`Import complete: added ${list(pending.map(nameOf))}.`, ir.length ? `Moved ${list(ir)} to IR.` : '', dropped.length ? `Dropped ${list(dropped)}.` : ''].filter(Boolean).join(' ');
}

export const spots = (n: number) => `${n} roster spot${n === 1 ? '' : 's'}`;
export const players = (n: number) => `${n} player${n === 1 ? '' : 's'}`;
