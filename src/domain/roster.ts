import { easternToday } from './dates.ts';
import { isOutStatus } from './injury.ts';
import type { LineupPlayer } from './optimizer.ts';
import type { LeagueConfig, Player, Position, RosterEntry } from './types.ts';

export type RosterIssue =
  | { kind: 'over-roster'; count: number; limit: number }
  | { kind: 'over-ir'; count: number; limit: number }
  | { kind: 'unknown-player'; playerId: string }
  | { kind: 'no-positions'; playerId: string; name: string };

export function effectivePositions(entry: RosterEntry, player: Player): Position[] {
  return entry.positionsOverride && entry.positionsOverride.length > 0 ? entry.positionsOverride : player.positions;
}

/**
 * Validate a roster against the league. IR slots are in addition to the
 * roster size: rosterSize non-IR players plus irSlots IR players. Nothing is
 * removed here; issues are reported for the user to resolve.
 */
export function validateRoster(
  entries: readonly RosterEntry[],
  players: ReadonlyMap<string, Player>,
  league: LeagueConfig,
): RosterIssue[] {
  const issues: RosterIssue[] = [];
  const active = entries.filter((e) => !e.onIr);
  const ir = entries.filter((e) => e.onIr);
  if (active.length > league.rosterSize) issues.push({ kind: 'over-roster', count: active.length, limit: league.rosterSize });
  if (ir.length > league.irSlots) issues.push({ kind: 'over-ir', count: ir.length, limit: league.irSlots });
  for (const e of entries) {
    const p = players.get(e.playerId);
    if (!p) {
      issues.push({ kind: 'unknown-player', playerId: e.playerId });
      continue;
    }
    if (effectivePositions(e, p).length === 0) issues.push({ kind: 'no-positions', playerId: p.id, name: p.name });
  }
  return issues;
}

export function describeIssue(issue: RosterIssue): string {
  switch (issue.kind) {
    case 'over-roster':
      return `Your roster has ${issue.count} players, but your current limit is ${issue.limit}. If your roster is correct, update your league settings. Otherwise, drop players or move eligible players to IR.`;
    case 'over-ir':
      return `${issue.count} players on IR; the league allows ${issue.limit}.`;
    case 'unknown-player':
      return `A rostered player (${issue.playerId}) is missing from the current player data.`;
    case 'no-positions':
      return `${issue.name} has no eligible positions.`;
  }
}

/**
 * The issues of a proposed roster (a tested trade) that the saved roster doesn't already have (2026-12-04): a per-player issue (unknown player, no positions) is
 * repeated when the same player has it in the saved roster; a count issue (over roster, over IR) when it has the same count. Anything else is new or changed by the
 * trade and is kept: a different count for the same issue, even a smaller one, is a change the trade makes.
 */
export function newOrWorseIssues(saved: readonly RosterIssue[], proposed: readonly RosterIssue[]): RosterIssue[] {
  return proposed.filter((p) =>
    !saved.some((s) => {
      if (s.kind !== p.kind) return false;
      if (s.kind === 'over-roster' || s.kind === 'over-ir') return p.kind === s.kind && p.count === s.count;
      if (s.kind === 'unknown-player') return p.kind === 'unknown-player' && p.playerId === s.playerId;
      return p.kind === 'no-positions' && p.playerId === s.playerId;
    }),
  );
}

/** One line of the Trade Lab's "This trade changes your roster issues" notice: the roster as it would be with the trade (count issues), else the usual wording. */
export function describeTradeIssue(issue: RosterIssue): string {
  switch (issue.kind) {
    case 'over-roster':
      return `With this trade your roster would have ${issue.count} players (limit ${issue.limit}).`;
    case 'over-ir':
      return `With this trade ${issue.count} players would be on IR (limit ${issue.limit}).`;
    default:
      return describeIssue(issue);
  }
}

/** Convert roster entries into optimizer input. Unknown players are skipped (and reported by validateRoster). */
export function toLineupPlayers(entries: readonly RosterEntry[], players: ReadonlyMap<string, Player>): LineupPlayer[] {
  const out: LineupPlayer[] = [];
  for (const e of entries) {
    const p = players.get(e.playerId);
    if (!p) continue;
    out.push({ id: p.id, name: p.name, ...(p.nhlId !== undefined ? { nhlId: p.nhlId } : {}), team: p.team, stints: p.stints, positions: effectivePositions(e, p), onIr: e.onIr, ...(isOutStatus(p.injuryStatus) ? { outFrom: easternToday() } : {}), ...(e.preferred ? { preferred: true } : {}) });
  }
  return out;
}
