/**
 * Daily lineup optimization for usable player-games.
 *
 * Model (and its assumptions):
 * - Lineups are set independently for each calendar date. Moving players
 *   between bench and active slots costs nothing and has no weekly lock.
 * - A non-IR rostered player whose NHL team plays on a date can fill at most
 *   one active slot that accepts one of the player's eligible positions.
 * - A usable player-game = a player with a game on that date placed in an
 *   active slot. Bench players and IR players produce no usable games.
 * - Each player-game has equal value, so the best lineup for a date is a
 *   maximum-cardinality bipartite matching between playing players and slot
 *   seats. Because days are independent, summing daily maxima gives the
 *   maximum for any period.
 * - Goalie games are opportunities (the team plays), not confirmed starts.
 * - No games-played caps or acquisition limits are modeled.
 *
 * Priorities and daily choices:
 * - Players are offered seats in priority order (Preferred first, then roster
 *   order). After every player with a game, players without one fill any seat
 *   still empty (2026-11-24, ESPN-style: the lineup shows the roster's real
 *   composition); they add no games and never displace a player with a game. Kuhn's algorithm never unmatches a matched player, so this is the
 *   greedy algorithm on the transversal matroid of playing players: the lineup
 *   still fills the maximum number of seats, and among all such lineups it
 *   seats as many Preferred players as possible (ties by roster order).
 * - A date can carry the user's choices: players to start and players to sit.
 *   Starts are placed first, sits are left out, and the remaining seats are
 *   filled automatically in priority order. A started player without a game
 *   still takes a seat (it just adds no game): the user's call. Choices that
 *   can't be honored (IR, no room) are ignored and reported, never forced through.
 * - A date can instead carry an exact lineup (seat → player or empty), set by
 *   the day editor's moves. It's used as is: nothing is re-optimized, moved or
 *   refilled. Entries that are no longer valid are dropped and reported.
 */
import { eachDate } from './dates.ts';
import { maxBipartiteMatching } from './matching.ts';
import { playerGameOn, teamOnDate, type ScheduleIndex } from './schedule.ts';
import type { Game, ISODate, LeagueConfig, LineupSlot, Position, TeamId, TeamStint } from './types.ts';

export interface LineupPlayer {
  id: string;
  name: string;
  /** The NHL player id when the player has one (Player Cards open from it). */
  nhlId?: number;
  team: TeamId;
  stints?: TeamStint[];
  /** Effective fantasy eligibility (overrides already applied). */
  positions: Position[];
  onIr: boolean;
  /**
   * From this date on the player is out of the DEFAULT lineup because his effective injury status says so (2026-12-15). An availability default, not IR and not a restriction: a start or an
   * exact lineup the user sets still seats him, and dates before it are untouched (history stays as played). Absent: no injury default.
   */
  outFrom?: ISODate;
  /** Gets lineup spots first when players compete for them. */
  preferred?: boolean;
}

/** Is the player out of the default lineup on this date (injury default; see `LineupPlayer.outFrom`)? */
export const isOutOn = (p: Pick<LineupPlayer, 'outFrom'>, date: ISODate): boolean => p.outFrom !== undefined && date >= p.outFrom;

export interface Seat {
  key: string;
  slotId: string;
  label: string;
  accepts: Position[];
}

/**
 * One seat per slot place, for the daily lineup: F slots (two or more forward positions,
 * no D or G) first, then every other slot in the league's order, then goalie-only slots.
 * Seat keys don't depend on order.
 */
export function expandSeats(slots: readonly LineupSlot[]): Seat[] {
  const seats: Seat[] = [];
  const isGoalieSlot = (s: LineupSlot) => s.accepts.length > 0 && s.accepts.every((x) => x === 'G');
  const isForwardSlot = (s: LineupSlot) => s.accepts.length > 1 && s.accepts.every((x) => x === 'C' || x === 'LW' || x === 'RW');
  const ordered = [...slots.filter(isForwardSlot), ...slots.filter((x) => !isForwardSlot(x) && !isGoalieSlot(x)), ...slots.filter(isGoalieSlot)];
  for (const s of ordered) {
    for (let i = 0; i < s.count; i++) {
      seats.push({ key: `${s.id}#${i}`, slotId: s.id, label: s.label, accepts: s.accepts });
    }
  }
  return seats;
}

/** The user's choices for one date. Everything else is filled automatically. */
export interface DayOverride {
  /** Players the user put in the lineup. */
  start: string[];
  /** Players the user took out of the lineup. */
  sit: string[];
  /**
   * Exact lineup for the date: every seat key → player id, or null for an empty seat.
   * When present it is used as is (start/sit are ignored) and nothing refills.
   */
  lineup?: Record<string, string | null>;
  /** "No longer applies" notes carried over when an older start/sit day was saved as an exact lineup. */
  notes?: string[];
}

export const isEmptyOverride = (o: DayOverride | undefined) => !o || (!o.lineup && o.start.length === 0 && o.sit.length === 0);

/**
 * Strict slot eligibility for the day editor: a slot that takes any skater position
 * (C, LW, RW, D, UTIL) never takes a goalie, and a goalie slot takes goalies only.
 */
export function canPlaySeat(p: Pick<LineupPlayer, 'positions'>, seat: Pick<Seat, 'accepts'>): boolean {
  const skaterSeat = seat.accepts.some((x) => x !== 'G');
  return skaterSeat ? p.positions.some((x) => x !== 'G' && seat.accepts.includes(x)) : p.positions.includes('G') && seat.accepts.includes('G');
}

/** Put a player in the lineup for a date (undoes a sit). */
export function startPlayer(o: DayOverride | undefined, id: string): DayOverride {
  return { start: [...(o?.start ?? []).filter((x) => x !== id), id], sit: (o?.sit ?? []).filter((x) => x !== id) };
}

/** Take a player out of the lineup for a date (undoes a start). */
export function sitPlayer(o: DayOverride | undefined, id: string): DayOverride {
  return { start: (o?.start ?? []).filter((x) => x !== id), sit: [...(o?.sit ?? []).filter((x) => x !== id), id] };
}

export type UnusedReason =
  | { kind: 'ir' }
  | { kind: 'injured' }
  | { kind: 'no-slot'; positions: Position[] }
  | { kind: 'slots-full'; slotLabels: string[]; occupants: string[] }
  | { kind: 'benched' }
  | { kind: 'sat' };

export interface DayPlayerStatus {
  playerId: string;
  game?: Game;
  team: TeamId;
  seatKey?: string;
  /** Set when the player had a game but is not in the lineup. */
  reason?: UnusedReason;
  /** The user chose to start (true) or sit (false) this player on this date. */
  choice?: 'start' | 'sit';
}

export interface DayResult {
  date: ISODate;
  seats: { seat: Seat; playerId?: string }[];
  players: DayPlayerStatus[];
  /** Non-IR roster players with a game this date. */
  scheduled: number;
  usable: number;
  goalieUsable: number;
  /** Max achievable on this date with no daily choices (equals usable when not manual). */
  optimalUsable: number;
  /** The date has user choices (starts or sits). */
  manual: boolean;
  /** User choices that could not be honored and were ignored. */
  manualIssues: string[];
  /** Saved players not on the roster: which `manualIssues` entry each is, so the page (which can name them) words it. */
  missing?: { playerId: string; issue: number }[];
}

/** The player fills this seat as a goalie (the seat takes G and no other position of theirs). */
function playsAsGoalie(p: LineupPlayer, seat: Seat): boolean {
  if (!p.positions.includes('G') || !seat.accepts.includes('G')) return false;
  return !p.positions.some((pos) => pos !== 'G' && seat.accepts.includes(pos));
}

/**
 * Seats a player can fill, most specific first (C before F before UTIL), so the automatic
 * lineup fills a player's own slot before a flexible one whatever order the seats are shown in.
 */
function eligibleSeatIndices(p: LineupPlayer, seats: readonly Seat[]): number[] {
  const out: number[] = [];
  seats.forEach((s, i) => {
    if (p.positions.some((pos) => s.accepts.includes(pos))) out.push(i);
  });
  return out.sort((a, b) => seats[a]!.accepts.length - seats[b]!.accepts.length);
}

/** Preferred players first, otherwise roster order (stable). */
export function priorityOrder<T extends Pick<LineupPlayer, 'preferred'>>(players: readonly T[]): T[] {
  return [...players].sort((x, y) => Number(!!y.preferred) - Number(!!x.preferred));
}

/** Greedy max matching in the given order: earlier players get seats first, without losing total seats. */
function assignInOrder(ordered: readonly LineupPlayer[], seats: readonly Seat[]): (number | -1)[] {
  const adjacency = ordered.map((p) => eligibleSeatIndices(p, seats));
  return maxBipartiteMatching(ordered.length, seats.length, adjacency).leftToRight;
}

/**
 * The day editor's move: player `id` goes to a seat (or the bench when `seatKey` is undefined),
 * swapping with whoever is there. Only those two players move. Returns the new lineup
 * (seat key → player id or null), or null when the move isn't legal for the slots involved.
 */
export function moveInLineup(
  lineup: Readonly<Record<string, string | null>>,
  seats: readonly Seat[],
  players: ReadonlyMap<string, Pick<LineupPlayer, 'positions'>>,
  id: string,
  seatKey: string | undefined,
  occupantId: string | undefined,
): Record<string, string | null> | null {
  const mover = players.get(id);
  if (!mover || occupantId === id) return null;
  const fromSeat = seats.find((x) => lineup[x.key] === id);
  const target = seatKey ? seats.find((x) => x.key === seatKey) : undefined;
  if (seatKey && (!target || (lineup[seatKey] ?? undefined) !== occupantId)) return null;
  const occupant = occupantId ? players.get(occupantId) : undefined;
  if (occupantId && !occupant) return null;
  if (fromSeat) {
    if (occupant && !canPlaySeat(occupant, fromSeat)) return null; // they take the mover's slot
    if (!target) return { ...lineup, [fromSeat.key]: occupantId ?? null }; // to the bench
    if (!canPlaySeat(mover, target)) return null;
    return { ...lineup, [target.key]: id, [fromSeat.key]: occupantId ?? null };
  }
  if (!target || !canPlaySeat(mover, target)) return null; // bench to bench changes nothing
  return { ...lineup, [target.key]: id };
}

/**
 * The automatic lineup: seat index → player id. Players with a game go first (priority order), then
 * players without one fill any seat still empty (ESPN-style: the lineup shows the roster's real
 * composition). Kuhn's algorithm never unseats an earlier player, so who plays is exactly as with the
 * playing players alone; the fillers add no games.
 */
function assignAutomatically(playing: readonly LineupPlayer[], idle: readonly LineupPlayer[], seats: readonly Seat[]): (string | undefined)[] {
  const ordered = [...playing, ...idle];
  const out: (string | undefined)[] = new Array(seats.length).fill(undefined);
  assignInOrder(ordered, seats).forEach((s, i) => {
    if (s !== -1) out[s] = ordered[i]!.id;
  });
  return out;
}

/** Whether all of these players can be in the lineup together. */
export function canStartTogether(players: readonly LineupPlayer[], seats: readonly Seat[]): boolean {
  return assignInOrder(players, seats).every((s) => s !== -1);
}

export function optimizeDay(
  date: ISODate,
  roster: readonly LineupPlayer[],
  seats: readonly Seat[],
  schedule: ScheduleIndex,
  override?: DayOverride,
): DayResult {
  const statuses: DayPlayerStatus[] = roster.map((p) => ({
    playerId: p.id,
    team: teamOnDate(p, date),
    game: playerGameOn(schedule, p, date),
  }));
  const byId = new Map(roster.map((p) => [p.id, p]));
  const statusById = new Map(statuses.map((s) => [s.playerId, s]));

  // Players with a game who are not on IR; the default lineup leaves out those whose injury status says out (a start the user chose still seats them).
  const withGame = priorityOrder(roster.filter((p) => !p.onIr && statusById.get(p.id)!.game));
  const playing = withGame.filter((p) => !isOutOn(p, date));
  // Non-IR players without a game: they fill seats nobody with a game can take (2026-11-24).
  const idle = priorityOrder(roster.filter((p) => !p.onIr && !isOutOn(p, date) && !statusById.get(p.id)!.game));
  const optimalUsable = assignInOrder(playing, seats).filter((s) => s !== -1).length;

  const manualIssues: string[] = [];
  const isManual = !isEmptyOverride(override);
  const started = new Set<string>();
  const sat = new Set<string>();
  let seatPlayer: (string | undefined)[] = new Array(seats.length).fill(undefined);
  const lineup = override?.lineup;
  manualIssues.push(...(override?.notes ?? []));
  const missing: { playerId: string; issue: number }[] = [];
  const gone = (playerId: string) => {
    missing.push({ playerId, issue: manualIssues.length });
    manualIssues.push('A player in your saved lineup is not on the roster, so he won’t be included in this lineup.');
  };

  if (lineup) {
    // Exact lineup: honored seat by seat, never re-optimized or refilled.
    const fits = Object.keys(lineup).length === seats.length && seats.every((seat) => seat.key in lineup);
    if (!fits) {
      manualIssues.push('Your league’s lineup spots changed since this lineup was saved, so the optimizer’s lineup is shown instead.');
      seatPlayer = assignAutomatically(playing, idle, seats);
    } else {
      const used = new Set<string>();
      seats.forEach((seat, i) => {
        const id = lineup[seat.key];
        if (!id || used.has(id)) return;
        const p = byId.get(id);
        if (!p) gone(id);
        else if (p.onIr) manualIssues.push(`${p.name} is on IR, so he won’t be included in this lineup.`);
        else if (!canPlaySeat(p, seat)) {
          const other = roster.some((q) => q.id !== id && !q.onIr && canPlaySeat(q, seat));
          manualIssues.push(`${p.name} plays ${p.positions.join('/')}, so he can’t fill the ${seat.label} spot saved for him. That spot is left empty.${other ? '' : ' No one on this roster can play it.'}`);
        }
        else {
          seatPlayer[i] = id;
          used.add(id);
        }
      });
    }
  } else {
    for (const id of override?.sit ?? []) sat.add(id);
    for (const id of override?.start ?? []) {
      const p = byId.get(id);
      if (!p) gone(id);
      else if (p.onIr) manualIssues.push(`${p.name} is on IR, so he won’t be included in this lineup.`);
      else started.add(id);
    }
    for (const id of sat) if (statusById.has(id)) statusById.get(id)!.choice = 'sit';

    // Starts first (playing ones before ones without a game, each in priority order), then everyone else playing and not sat.
    const startOrder = [...withGame.filter((p) => started.has(p.id)), ...priorityOrder(roster.filter((p) => started.has(p.id) && !statusById.get(p.id)!.game))];
    // Then players without a game fill the seats still empty (after every player with a game).
    const ordered = [...startOrder, ...playing.filter((p) => !started.has(p.id) && !sat.has(p.id)), ...idle.filter((p) => !started.has(p.id) && !sat.has(p.id))];
    const assignment = assignInOrder(ordered, seats);
    ordered.forEach((p, i) => {
      const s = assignment[i]!;
      if (s !== -1) seatPlayer[s] = p.id;
      else if (started.has(p.id)) manualIssues.push(`${p.name} isn’t starting: every spot he can play holds another player you chose to start.`);
    });
    for (const p of startOrder) if (assignment[ordered.indexOf(p)] !== -1) statusById.get(p.id)!.choice = 'start';
  }

  seats.forEach((_, i) => {
    const pid = seatPlayer[i];
    if (pid) statusById.get(pid)!.seatKey = seats[i]!.key;
  });

  let usable = 0;
  let goalieUsable = 0;
  seats.forEach((seat, i) => {
    const pid = seatPlayer[i];
    if (!pid) return;
    if (statusById.get(pid)!.game) {
      usable++;
      if (playsAsGoalie(byId.get(pid)!, seat)) goalieUsable++;
    }
  });

  // Explain every scheduled game that is not in the lineup.
  for (const p of roster) {
    const st = statusById.get(p.id)!;
    if (!st.game || st.seatKey) continue;
    if (p.onIr) {
      st.reason = { kind: 'ir' };
      continue;
    }
    if (isOutOn(p, date)) {
      st.reason = { kind: 'injured' };
      continue;
    }
    if (sat.has(p.id)) {
      st.reason = { kind: 'sat' };
      continue;
    }
    const eligible = eligibleSeatIndices(p, seats);
    if (eligible.length === 0) {
      st.reason = { kind: 'no-slot', positions: p.positions };
      continue;
    }
    const allFull = eligible.every((i) => seatPlayer[i] && statusById.get(seatPlayer[i]!)!.game);
    if (allFull) {
      st.reason = {
        kind: 'slots-full',
        slotLabels: [...new Set(eligible.map((i) => seats[i]!.label))],
        occupants: [...new Set(eligible.map((i) => byId.get(seatPlayer[i]!)!.name))],
      };
    } else {
      st.reason = { kind: 'benched' };
    }
  }

  return {
    date,
    seats: seats.map((seat, i) => ({ seat, playerId: seatPlayer[i] })),
    players: statuses,
    // Scheduled games: players who can be in the default lineup, plus an injured player the user chose to seat (his game then counts, as any seated game does).
    scheduled: playing.length + withGame.filter((p) => isOutOn(p, date) && statusById.get(p.id)!.seatKey).length,
    usable,
    goalieUsable,
    optimalUsable,
    manual: isManual,
    manualIssues,
    ...(missing.length ? { missing } : {}),
  };
}

export interface PlayerTotals {
  playerId: string;
  /** NHL games the player's team(s) play in the range. */
  scheduled: number;
  /** Games the player is in the final daily lineup (daily choices included). */
  usable: number;
}

export interface RangeResult {
  start: ISODate;
  end: ISODate;
  days: DayResult[];
  scheduled: number;
  usable: number;
  goalieUsable: number;
  optimalUsable: number;
  manualDays: number;
  players: PlayerTotals[];
}

/**
 * Turn a start/sit day (saved by the old Start/Sit buttons) into the exact lineup it
 * produces now. Manually edited days then stay as they are when stars change later:
 * older start/sit days only pinned the chosen players and re-sorted the rest by stars.
 */
export function freezeOverride(date: ISODate, roster: readonly LineupPlayer[], seats: readonly Seat[], schedule: ScheduleIndex, override: DayOverride): DayOverride {
  if (override.lineup) return override;
  const day = optimizeDay(date, roster, seats, schedule, override);
  const lineup = Object.fromEntries(day.seats.map((x) => [x.seat.key, x.playerId ?? null]));
  const frozen: DayOverride = { start: Object.values(lineup).filter((x): x is string => !!x), sit: override.sit, lineup };
  if (day.manualIssues.length) frozen.notes = day.manualIssues; // keep the day's "no longer applies" warnings
  return frozen;
}

export function optimizeRange(
  start: ISODate,
  end: ISODate,
  roster: readonly LineupPlayer[],
  league: Pick<LeagueConfig, 'slots'>,
  schedule: ScheduleIndex,
  manualByDate: Record<ISODate, DayOverride> = {},
): RangeResult {
  const seats = expandSeats(league.slots);
  const days = eachDate(start, end).map((d) => optimizeDay(d, roster, seats, schedule, manualByDate[d]));
  return summarize(days, roster, start, end);
}

/** Optimize a set of dates (each once), e.g. the union of all playoff rounds. */
export function optimizeDates(
  dates: Iterable<ISODate>,
  roster: readonly LineupPlayer[],
  league: Pick<LeagueConfig, 'slots'>,
  schedule: ScheduleIndex,
  manualByDate: Record<ISODate, DayOverride> = {},
): Map<ISODate, DayResult> {
  const seats = expandSeats(league.slots);
  const out = new Map<ISODate, DayResult>();
  for (const d of dates) if (!out.has(d)) out.set(d, optimizeDay(d, roster, seats, schedule, manualByDate[d]));
  return out;
}

/**
 * `optimizeDates` with the roster resolved per date (Matchup Planner 2.0): each date is optimized with the players who are rostered that day (`rosterOn`), so a drop or add dated inside the
 * period takes effect on its date and not before. With a `rosterOn` that returns the same players for every date this is exactly `optimizeDates`.
 */
export function optimizeDatesOn(
  dates: Iterable<ISODate>,
  rosterOn: (date: ISODate) => readonly LineupPlayer[],
  league: Pick<LeagueConfig, 'slots'>,
  schedule: ScheduleIndex,
  manualByDate: Record<ISODate, DayOverride> = {},
): Map<ISODate, DayResult> {
  const seats = expandSeats(league.slots);
  const out = new Map<ISODate, DayResult>();
  for (const d of dates) if (!out.has(d)) out.set(d, optimizeDay(d, rosterOn(d), seats, schedule, manualByDate[d]));
  return out;
}

/**
 * The older Start/Sit days (saved without an exact lineup) as exact lineups, so later star changes leave them as they are. Each date is frozen against the roster of THAT date
 * (`rosterOn`), so a change dated inside the period is not read back from today's roster.
 */
export function legacyFreezes(
  manual: Readonly<Record<ISODate, DayOverride>>,
  rosterOn: (date: ISODate) => readonly LineupPlayer[],
  seats: readonly Seat[],
  schedule: ScheduleIndex,
): [ISODate, DayOverride][] {
  return Object.entries(manual).filter(([, o]) => !o.lineup).map(([date, o]) => [date, freezeOverride(date, rosterOn(date), seats, schedule, o)] as [ISODate, DayOverride]);
}

/** Aggregate daily results. Each date contributes once. */
export function summarize(days: readonly DayResult[], roster: readonly LineupPlayer[], start: ISODate, end: ISODate): RangeResult {
  const totals = new Map<string, PlayerTotals>(roster.map((p) => [p.id, { playerId: p.id, scheduled: 0, usable: 0 }]));
  for (const day of days) {
    for (const st of day.players) {
      if (!st.game) continue;
      if (st.reason?.kind === 'injured') continue; // an injured player left out of the default lineup contributes no games (current and future dates only; history is untouched)
      const t = totals.get(st.playerId);
      if (!t) continue;
      t.scheduled++;
      if (st.seatKey) t.usable++;
    }
  }
  return {
    start,
    end,
    days: [...days],
    scheduled: days.reduce((n, d) => n + d.scheduled, 0),
    usable: days.reduce((n, d) => n + d.usable, 0),
    goalieUsable: days.reduce((n, d) => n + d.goalieUsable, 0),
    optimalUsable: days.reduce((n, d) => n + d.optimalUsable, 0),
    manualDays: days.filter((d) => d.manual).length,
    players: [...totals.values()],
  };
}
