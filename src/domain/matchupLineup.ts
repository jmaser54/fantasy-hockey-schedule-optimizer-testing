/**
 * Matchup Planner (2026-12-09): who is on a team on a date, which seats are vacant and how they are repaired, and each team's lineup for a date.
 * Pure: no UI, no storage. The per-date pipeline is: membership gives the day's roster; the base lineup (my team: Games Optimizer's `manual[date]`, else automatic; the
 * opponent: automatic) is replaced by the matchup's own lineup for the date when there is one; vacancies are repaired; then `optimizeDay` produces the day.
 * Repair is derived and never stored. Games Optimizer's own behavior is not changed by any of this.
 */
import { maxBipartiteMatching } from './matching.ts';
import { canPlaySeat, isEmptyOverride, isOutOn, optimizeDay, priorityOrder, type DayOverride, type DayResult, type LineupPlayer, type Seat } from './optimizer.ts';
import { playerGameOn, type ScheduleIndex } from './schedule.ts';
import type { ISODate } from './types.ts';
import { intervalsContain, type MembershipInterval, type VacatedSeat } from '../state/matchupState.ts';

export type Lineup = Record<string, string | null>;

// ---------------------------------------------------------------------------
// Membership

export interface TeamRoster {
  /** Every candidate in priority order: the current roster in roster order, then former players. Roster entries carry IR and the ★ priority; former players are never on IR. */
  players: readonly LineupPlayer[];
  /** Ids on the team's current roster. */
  current: ReadonlySet<string>;
  intervals: readonly MembershipInterval[];
  /** The team's players on a date, when the roster is resolved per date (the user's roster events, Matchup Planner 2.0). Absent: `players` filtered by `current` and `intervals`, as before. */
  playersOn?: (date: ISODate) => readonly LineupPlayer[];
}

/**
 * Whether a player is on the team on a date. A player with intervals is a member exactly inside them (several stretches, reacquisition). A current member with no intervals counts for
 * the whole period (the interface says so); a former player counts only through intervals.
 */
export function isMemberOn(team: Pick<TeamRoster, 'current' | 'intervals'>, id: string, date: ISODate): boolean {
  const own = team.intervals.filter((i) => i.playerId === id);
  return own.length > 0 ? intervalsContain(own, date) : team.current.has(id);
}

export const membersOn = (team: TeamRoster, date: ISODate): LineupPlayer[] => (team.playersOn ? [...team.playersOn(date)] : team.players.filter((p) => isMemberOn(team, p.id, date)));

// ---------------------------------------------------------------------------
// Vacancy repair

export interface RepairResult {
  lineup: Lineup;
  /** Seat keys whose player differs from the input lineup. */
  changed: string[];
  /** Seats where a recorded player came back. */
  restored: string[];
  /** Seats filled with another player. */
  filled: string[];
}

/**
 * Repairs an exact lineup for a date.
 *  - An id that is not a member that day, is on IR, cannot play the seat, or is a duplicate leaves an exact vacancy.
 *  - A null seat is a vacancy only if a provenance record (date, seat, playerId) exists for it; any other null is intentional and stays empty.
 *  - A vacancy with a record is restored to the recorded player when they are valid that day (member, not on IR, fit the seat, not seated elsewhere).
 *  - Remaining vacancies are filled from the members with a game who are not seated, in priority order (★ first, then roster order), by a matching restricted to the vacant seats; with no
 *    candidate the seat stays empty.
 * Valid assignments never move. A lineup that does not cover exactly the league's seats (the slots changed) is returned as is.
 */
export function repairVacancies(date: ISODate, lineup: Lineup, members: readonly LineupPlayer[], seats: readonly Seat[], schedule: ScheduleIndex, vacated: readonly VacatedSeat[] = []): RepairResult {
  const none: RepairResult = { lineup, changed: [], restored: [], filled: [] };
  if (Object.keys(lineup).length !== seats.length || !seats.every((s) => s.key in lineup)) return none;
  const byId = new Map(members.map((p) => [p.id, p]));
  const out: Lineup = { ...lineup };
  const seated = new Set<string>();
  const vacant: Seat[] = [];
  const recordsOf = (key: string) => vacated.filter((v) => v.date === date && v.seat === key);

  for (const seat of seats) {
    const id = lineup[seat.key];
    if (id) {
      const p = byId.get(id);
      if (p && !p.onIr && canPlaySeat(p, seat) && !seated.has(id)) seated.add(id);
      else {
        out[seat.key] = null;
        vacant.push(seat);
      }
    } else if (recordsOf(seat.key).length > 0) vacant.push(seat);
  }

  const restored: string[] = [];
  const stillVacant: Seat[] = [];
  for (const seat of vacant) {
    const back = recordsOf(seat.key)
      .map((r) => byId.get(r.playerId))
      .find((p): p is LineupPlayer => !!p && !p.onIr && canPlaySeat(p, seat) && !seated.has(p.id));
    if (back) {
      out[seat.key] = back.id;
      seated.add(back.id);
      restored.push(seat.key);
    } else stillVacant.push(seat);
  }

  const filled: string[] = [];
  if (stillVacant.length > 0) {
    const candidates = priorityOrder(members.filter((p) => !p.onIr && !isOutOn(p, date) && !seated.has(p.id) && playerGameOn(schedule, p, date)));
    const adjacency = candidates.map((p) =>
      stillVacant.flatMap((s, i) => (canPlaySeat(p, s) ? [i] : [])).sort((a, b) => stillVacant[a]!.accepts.length - stillVacant[b]!.accepts.length),
    );
    const { leftToRight } = maxBipartiteMatching(candidates.length, stillVacant.length, adjacency);
    candidates.forEach((p, i) => {
      const s = leftToRight[i]!;
      if (s === -1) return;
      out[stillVacant[s]!.key] = p.id;
      filled.push(stillVacant[s]!.key);
    });
  }

  const changed = seats.map((s) => s.key).filter((k) => out[k] !== lineup[k]);
  return changed.length === 0 ? none : { lineup: out, changed, restored, filled };
}

// ---------------------------------------------------------------------------
// One team, one date

export interface TeamDayInput {
  roster: TeamRoster;
  /** The lineups inherited from Games Optimizer (my team's `manual`); empty for the opponent. */
  base: Readonly<Record<ISODate, DayOverride>>;
  /** The matchup's own lineups for the team. */
  overrides: Readonly<Record<ISODate, DayOverride>>;
  /** Vacancy provenance (my team only; applies to the inherited lineup, never to a matchup lineup, whose empty seats are always intentional). */
  vacated?: readonly VacatedSeat[];
}

export type DaySource = 'matchup' | 'base' | 'automatic';

export interface TeamDay {
  date: ISODate;
  source: DaySource;
  members: LineupPlayer[];
  result: DayResult;
  /** Seat keys changed by vacancy repair (empty when none). */
  changed: string[];
  /** The lineup the day was calculated from (after repair), when it came from an exact lineup. */
  effectiveLineup?: Lineup;
}

/** The team's day: the matchup lineup if there is one, else the inherited lineup, else automatic; exact lineups repaired; then `optimizeDay`. */
export function teamDay(date: ISODate, team: TeamDayInput, seats: readonly Seat[], schedule: ScheduleIndex): TeamDay {
  const members = membersOn(team.roster, date);
  const own = team.overrides[date];
  const inherited = team.base[date];
  const source: DaySource = !isEmptyOverride(own) ? 'matchup' : !isEmptyOverride(inherited) ? 'base' : 'automatic';
  const chosen = source === 'matchup' ? own : source === 'base' ? inherited : undefined;
  if (!chosen?.lineup) return { date, source, members, result: optimizeDay(date, members, seats, schedule, chosen), changed: [] };
  const repaired = repairVacancies(date, chosen.lineup, members, seats, schedule, source === 'base' ? team.vacated : []);
  const exact: DayOverride = { start: [], sit: [], lineup: repaired.lineup };
  return { date, source, members, result: optimizeDay(date, members, seats, schedule, exact), changed: repaired.changed, effectiveLineup: repaired.lineup };
}

/** The team's days over a list of dates. */
export const teamDays = (dates: readonly ISODate[], team: TeamDayInput, seats: readonly Seat[], schedule: ScheduleIndex): TeamDay[] => dates.map((d) => teamDay(d, team, seats, schedule));
