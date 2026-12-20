/**
 * Core domain types. Dates are always ISO calendar-date strings (YYYY-MM-DD)
 * in the NHL's schedule date convention (US Eastern game date). No Date
 * objects cross module boundaries, which keeps period boundaries exact.
 */

export type ISODate = string;

/** Fantasy positions a player can be eligible for. */
export const POSITIONS = ['C', 'LW', 'RW', 'D', 'G'] as const;
export type Position = (typeof POSITIONS)[number];

export const POSITION_LABELS: Record<Position, string> = {
  C: 'Center',
  LW: 'Left wing',
  RW: 'Right wing',
  D: 'Defense',
  G: 'Goalie',
};

/** NHL team abbreviation, e.g. "TOR". */
export type TeamId = string;

export interface Team {
  id: TeamId;
  name: string;
}

export interface Game {
  id: string;
  date: ISODate;
  home: TeamId;
  away: TeamId;
  /** The scheduled start as the NHL publishes it: a UTC instant like "2026-10-08T23:00:00Z". Optional (2026-12-22): older snapshots and games the feed gave no time for have none, and then NO start time is shown or inferred. */
  start?: string;
}

/** A period of time a player belongs to a given NHL team (inclusive bounds). */
export interface TeamStint {
  team: TeamId;
  /** First date (inclusive) of the stint; undefined = since forever. */
  from?: ISODate;
  /** Last date (inclusive) of the stint; undefined = open-ended. */
  to?: ISODate;
}

export interface Player {
  id: string;
  name: string;
  /** Current team (the stint covering the latest snapshot). */
  team: TeamId;
  /** Team history; when absent the player belongs to `team` for all dates. */
  stints?: TeamStint[];
  /** Fantasy-eligible positions. */
  positions: Position[];
  /** ESPN's default position for the player (one of `positions`); the position his POS RK is shown at. Absent when ESPN did not match him. */
  defaultPosition?: Position;
  /** Where the eligibility came from. */
  eligibilitySource: 'espn' | 'nhl' | 'user';
  /** Set only when the user's League Settings override replaced `positions` (2026-12-02): the data source's own positions, which Reset restores. Never in published data. */
  defaultPositions?: Position[];
  /** The player's EFFECTIVE injury status (an ESPN value such as DAY_TO_DAY, OUT, INJURY_RESERVE, SUSPENSION); absent: healthy. ESPN's report, or the user's manual status where `injurySource` is 'manual'. */
  injuryStatus?: string;
  /** Set only when the user's manual status replaced ESPN's (2026-12-15): `injuryStatus` is then the user's, and `reportedInjuryStatus` is what ESPN reports (absent: healthy). Never in published data. */
  injurySource?: 'manual';
  reportedInjuryStatus?: string;
  nhlId?: number;
  espnId?: number;
}

export interface LineupSlot {
  id: string;
  label: string;
  count: number;
  accepts: Position[];
}


export interface LeagueConfig {
  /** Total roster capacity, excluding IR. */
  rosterSize: number;
  /** IR slots, in addition to rosterSize. */
  irSlots: number;
  /** Active daily lineup slots. Everyone else non-IR is on the bench. */
  slots: LineupSlot[];
}

export interface Period {
  id: string;
  name: string;
  start: ISODate;
  end: ISODate;
}

export interface RosterEntry {
  playerId: string;
  /** Stored on IR (counts against irSlots, never in the active lineup). */
  onIr: boolean;
  /** User-specified eligibility override; replaces the data-source positions. */
  positionsOverride?: Position[];
  /** Gets lineup spots first when players compete for them (stored only when true). */
  preferred?: boolean;
}
