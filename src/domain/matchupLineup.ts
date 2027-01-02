/**
 * Matchup Planner (2026-12-09): who is on a team on a date, which seats are vacant and how they are repaired, and each team's lineup for a date.
 * Pure: no UI, no storage. The per-date pipeline is: membership gives the day's roster; the base lineup (my team: Games Optimizer's `manual[date]`, else automatic; the
 * opponent: automatic) is replaced by the matchup's own lineup for the date when there is one; vacancies are repaired; then `optimizeDay` produces the day.
 * Repair is derived and never stored. Games Optimizer's own behavior is not changed by any of this.
 */
import { canPlaySeat, isEmptyOverride, isOutOn, optimizeDay, type DayOverride, type DayResult, type LineupPlayer, type Seat } from './optimizer.ts';
import { playerGameOn, type ScheduleIndex } from './schedule.ts';
import { lineupOf } from './lineupActions.ts';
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
}

/**
 * Repairs an exact lineup for a date.
 *  - An id that is not a member that day, is on IR, cannot play the seat, or is a duplicate leaves an exact vacancy.
 *  - A null seat is a vacancy only if a provenance record (date, seat, playerId) exists for it; any other null is intentional and stays empty.
 *  - A vacancy with a record is restored to the recorded player when they are valid that day (member, not on IR, fit the seat, not seated elsewhere).
 *  - Every other vacancy stays empty (owner request 2026-12-22): nobody from the bench is put in.
 * Valid assignments never move. A lineup that does not cover exactly the league's seats (the slots changed) is returned as is.
 */
export function repairVacancies(date: ISODate, lineup: Lineup, members: readonly LineupPlayer[], seats: readonly Seat[], vacated: readonly VacatedSeat[] = []): RepairResult {
  const none: RepairResult = { lineup, changed: [], restored: [] };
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
  for (const seat of vacant) {
    const back = recordsOf(seat.key)
      .map((r) => byId.get(r.playerId))
      .find((p): p is LineupPlayer => !!p && !p.onIr && canPlaySeat(p, seat) && !seated.has(p.id));
    if (back) {
      out[seat.key] = back.id;
      seated.add(back.id);
      restored.push(seat.key);
    }
  }

  const changed = seats.map((s) => s.key).filter((k) => out[k] !== lineup[k]);
  return changed.length === 0 ? none : { lineup: out, changed, restored };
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
  /** Lineups tab Adds and Drops in force on a date (`lineupMovesOn`): the players held empty that day, and those added. */
  moves?: (date: ISODate) => { held: readonly LineupPlayer[]; added: ReadonlySet<string> };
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

/**
 * The team's day: the matchup lineup if there is one, else the inherited lineup, else automatic; exact lineups repaired; then `optimizeDay`.
 * Lineups tab changes are applied as the day is read, never copied into a saved day. Without a matchup lineup: a player dropped on this date leaves their seat empty, and a player added takes an
 * open seat (on an automatic day also one held by a player with no game) without anyone else moving. A matchup lineup is the user's own choice and is shown as saved.
 */
export function teamDay(date: ISODate, team: TeamDayInput, seats: readonly Seat[], schedule: ScheduleIndex): TeamDay {
  const members = membersOn(team.roster, date);
  const own = team.overrides[date];
  const inherited = team.base[date];
  const source: DaySource = !isEmptyOverride(own) ? 'matchup' : !isEmptyOverride(inherited) ? 'base' : 'automatic';
  const chosen = source === 'matchup' ? own : source === 'base' ? inherited : undefined;
  const moves = source === 'matchup' ? undefined : team.moves?.(date);
  const held = (moves?.held ?? []).filter((h) => !members.some((p) => p.id === h.id));
  // One a saved lineup already seats is placed by it. On an automatic day a starred player keeps their ★ priority; a saved lineup never refills by priority, so there a ★ player takes the open seat like anyone.
  const named = new Set(Object.values(chosen?.lineup ?? {}));
  const joining = members.filter((p) => moves?.added.has(p.id) && !(source === 'automatic' && p.preferred) && !named.has(p.id));
  // Everyone else, in roster order (a held player keeps their own priority, so the lineup is the one shown before they left).
  const back = new Map(held.map((p) => [p.id, p]));
  const staying = held.length || joining.length ? team.roster.players.flatMap((p) => (back.get(p.id) ?? members.find((m) => m.id === p.id && !joining.includes(m)) ?? [])) : members;

  const repaired = chosen?.lineup ? repairVacancies(date, chosen.lineup, staying, seats, source === 'base' ? team.vacated : []) : undefined;
  const shown: DayOverride | undefined = repaired ? { start: [], sit: [], lineup: repaired.lineup } : chosen;
  const plain = optimizeDay(date, staying, seats, schedule, shown);
  const day = (result: DayResult, lineup: Lineup | undefined): TeamDay => ({ date, source, members, result, changed: repaired?.changed ?? [], ...(lineup ? { effectiveLineup: lineup } : {}) });
  if (!held.length && !joining.length) return day(plain, repaired?.lineup);

  const lineup = lineupOf(plain);
  for (const s of seats) if (lineup[s.key] && back.has(lineup[s.key]!)) lineup[s.key] = null;
  const plays = (id: string) => plain.players.some((x) => x.playerId === id && !!x.game);
  const available = joining.filter((p) => !p.onIr && !isOutOn(p, date));
  const games = available.filter((p) => !!playerGameOn(schedule, p, date));
  for (const p of [...games, ...(source === 'automatic' ? available.filter((q) => !games.includes(q)) : [])]) {
    const fits = seats.filter((s) => canPlaySeat(p, s));
    const seat = fits.find((s) => !lineup[s.key]) ?? (source === 'automatic' && games.includes(p) ? fits.find((s) => !plays(lineup[s.key]!) && !games.some((g) => g.id === lineup[s.key])) : undefined);
    if (seat) lineup[seat.key] = p.id;
  }
  const result = optimizeDay(date, members, seats, schedule, { start: [], sit: [], lineup });
  // Still the optimizer's (or Games Optimizer's) day: only the seats a roster change concerns differ, and nothing about it is saved.
  return day({ ...result, manual: plain.manual, manualIssues: plain.manualIssues, ...(plain.missing ? { missing: plain.missing } : {}) }, lineup);
}

/** The team's days over a list of dates. */
export const teamDays = (dates: readonly ISODate[], team: TeamDayInput, seats: readonly Seat[], schedule: ScheduleIndex): TeamDay[] => dates.map((d) => teamDay(d, team, seats, schedule));
