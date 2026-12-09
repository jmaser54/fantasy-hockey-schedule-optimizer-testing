/**
 * Matchup Planner simulation snapshot (2026-12-10), pure. A simulation stores each team's exact lineup for every date and the players in them (`MatchupSim`, state/simSnapshot.ts);
 * `simTeamDays` turns that back into the days the scoreboard is built from, so the saved result is the same calculation on the same lineups. Nothing here knows about React or storage.
 */
import { toLineupPlayers } from './roster.ts';
import type { Seat } from './optimizer.ts';
import type { ScheduleIndex } from './schedule.ts';
import { teamDays, type TeamDay } from './matchupLineup.ts';
import type { ISODate, Player, RosterEntry } from './types.ts';
import type { MatchupInputs, SimTeam } from '../state/simSnapshot.ts';

/** The exact lineup of each day (seat key → player id, null = empty). */
export const lineupsOf = (days: readonly TeamDay[]): SimTeam['days'] =>
  Object.fromEntries(days.map((d) => [d.date, Object.fromEntries(d.result.seats.map((s) => [s.seat.key, s.playerId ?? null]))]));

/** A team's snapshot: its days' lineups and the roster entries of the players who appear in them (their position and IR choices are what the lineups were built with). */
export function snapshotTeam(days: readonly TeamDay[], entries: readonly RosterEntry[]): SimTeam {
  const lineups = lineupsOf(days);
  const used = new Set(Object.values(lineups).flatMap((l) => Object.values(l).flatMap((id) => (id ? [id] : []))));
  return { entries: entries.filter((e) => used.has(e.playerId)), days: lineups };
}

/** The days of a saved team: every saved player is a member on every date, and each date uses its saved exact lineup. */
export function simTeamDays(team: SimTeam, seats: readonly Seat[], schedule: ScheduleIndex, resolve: (id: string) => Player | undefined): TeamDay[] {
  const map = new Map<string, Player>();
  for (const e of team.entries) {
    const p = resolve(e.playerId);
    if (p) map.set(e.playerId, p);
  }
  const players = toLineupPlayers(team.entries, map);
  const overrides = Object.fromEntries(Object.entries(team.days).map(([d, lineup]) => [d, { start: [], sit: [], lineup }]));
  const dates: ISODate[] = Object.keys(team.days).sort();
  return teamDays(dates, { roster: { players, current: new Set(players.map((p) => p.id)), intervals: [] }, base: {}, overrides }, seats, schedule);
}

/** The live inputs to compare with a snapshot (`sameMatchupInputs`). */
export const liveInputs = (me: readonly TeamDay[], opponent: readonly TeamDay[], opponentName: string | undefined, period: MatchupInputs['period']): MatchupInputs => ({
  ...(opponentName ? { opponentName } : {}),
  period,
  me: lineupsOf(me),
  opponent: lineupsOf(opponent),
});
