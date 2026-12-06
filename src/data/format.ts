import type { PosGroup } from '../domain/insightsSettings.ts';
import type { PpStatus } from '../domain/ppStatus.ts';
import type { Game, Player, Team } from '../domain/types.ts';

/** Bump when the on-disk shape changes incompatibly. */
export const DATA_VERSION = 1;

export interface ScheduleFile {
  version: number;
  /** NHL season id, e.g. "20262027". */
  season: string;
  fetchedAt: string;
  source: string;
  teams: Team[];
  /** Regular-season games only, each listed once, dated by the NHL's (Eastern) game date. */
  games: Game[];
}

export interface PlayersFile {
  version: number;
  season: string;
  fetchedAt: string;
  sources: {
    rosters: string;
    eligibility: { source: 'espn' | 'nhl'; detail: string };
  };
  players: (Player & {
    /** Not on an NHL active roster at the latest refresh (e.g. assigned to the minors). */
    inactive?: boolean;
  })[];
}

/** Shape version of ownership.json (separate from DATA_VERSION: players.json is unchanged). */
export const OWNERSHIP_VERSION = 1;
export const OWNERSHIP_PATH = 'data/ownership.json';

/**
 * ESPN fantasy ownership for NHL players (Insights ranking signal only, never eligibility or
 * availability). Keyed by directory id "nhl-<nhlId>". A player with no entry has unknown ownership.
 */
export interface OwnershipFile {
  version: number;
  /** NHL season id, e.g. "20262027". */
  season: string;
  /** When ESPN was read. */
  fetchedAt: string;
  source: string;
  players: Record<string, { espnId: number; /** Share of ESPN leagues rostering the player, 0–100. */ pct: number }>;
}

/** Shape version of player-rater.json. */
/** 2 (2026-11-29): skater rows gained PPG, SHG, GWG, FOL, HAT; goalie rows L, OTL. */
export const PLAYER_RATER_VERSION = 2;
export const PLAYER_RATER_PATH = 'data/player-rater.json';
/** Path (relative to the site base) of a completed season's Player Rater inputs (2026-12-02): season totals only; the current season is PLAYER_RATER_PATH. */
export const historicalRaterPath = (season: string): string => `data/player-rater-${season}.json`;
/** Skater totals for one period: games, G, A, PTS, PPP, SHP, SOG, HIT, BLK, PIM, +/-, FOW, TOI seconds, PPG, SHG, GWG, FOL, HAT (null = not available). */
export type RaterSkaterRow = [number, ...(number | null)[]];
/** Goalie totals for one period: games, starts, W, SV, SA, GA, TOI seconds, shutouts, losses, OT losses (null = not available). */
export type RaterGoalieRow = [number, ...(number | null)[]];
export type RaterPeriodKey = 's' | 'd30' | 'd15' | 'd7';
/**
 * Player Rater inputs (public/data/player-rater.json, 2026-11-29): per-player totals for the season and
 * the last 30 / 15 / 7 days, keyed "nhl-<nhlId>". Totals only; no game lines. The app rates them with the
 * user's own categories (src/domain/playerRater.ts).
 */
export interface PlayerRaterFile {
  version: number;
  season: string;
  generatedAt: string;
  /** Latest game night in the rolling periods (null before the first night). */
  gamesThrough: string | null;
  /** The `snapshotId` and `fetchedAt` of the skater-stats.json this file's season rows were copied from (2026-12-01; optional until `SNAPSHOT_IDS_REQUIRED`). */
  snapshotId?: string;
  statsFetchedAt?: string;
  /** Rolling periods: calendar days ending at gamesThrough. Season totals are from the NHL season reports. */
  periods: { d30: { from: string; to: string } | null; d15: { from: string; to: string } | null; d7: { from: string; to: string } | null; seasonFetchedAt: string };
  skaters: Record<string, { pos: 'F' | 'D' } & Partial<Record<RaterPeriodKey, RaterSkaterRow>>>;
  goalies: Record<string, Partial<Record<RaterPeriodKey, RaterGoalieRow>>>;
  /** Name and current team of the goalies the NHL season report lists (2026-12-02; optional): a goalie missing from the player directory (called up for a few games) is named from here. Keyed like `goalies`. */
  goalieNames?: Record<string, [name: string, team: string]>;
}

/** Shape version of insights-inputs.json. */
export const INSIGHTS_VERSION = 2;
/** Where the file lives in the repository. Since 2026-11-30 it is committed there, outside public/, and not published on the site. */
export const INSIGHTS_PATH = 'data/derived/insights-inputs.json';

/** Production evidence (Talent) for a window of games. Sums; null when a game had the value missing. */
export interface TalentEvidence {
  g: number | null;
  a: number | null;
  a1: number | null;
  a2: number | null;
  pts: number | null;
  evPts: number | null;
  ppp: number | null;
  sog: number | null;
  hit: number | null;
  blk: number | null;
  pim: number | null;
  pm: number | null;
  /** Even-strength goals, power-play goals, short-handed points (version 2). */
  evG: number | null;
  ppG: number | null;
  shp: number | null;
}

/**
 * Deployment evidence (Opportunity) for a window of games, in seconds. ppShare = Σ player PP seconds ÷
 * Σ team PP seconds over the same games; null when the team had too little PP time to judge. Future
 * keys (linemates, ppUnit, teammateQuality, ozStartPct) are optional: absent means "not measured".
 */
export interface OpportunityEvidence {
  toi: number | null;
  evToi: number | null;
  ppToi: number | null;
  shToi: number | null;
  teamPpToi: number | null;
  ppShare: number | null;
  linemates?: { nhlId: number; evShared: number; ppShared: number }[];
  ppUnit?: 1 | 2 | null;
  teammateQuality?: number | null;
  ozStartPct?: number | null;
}

export interface SkaterWindow {
  gp: number;
  from: string;
  to: string;
  talent: TalentEvidence;
  opportunity: OpportunityEvidence;
}

export interface SkaterSeason {
  gp: number;
  talent: TalentEvidence;
  /** Per-game averages in seconds; ppSharePg is the NHL's share of team PP time in the games he played. */
  opportunity: { toiPg: number | null; evToiPg: number | null; ppToiPg: number | null; shToiPg: number | null; ppSharePg: number | null };
}

export interface GoalieWindow {
  gp: number;
  gs: number;
  sv: number;
  sa: number;
  ga: number;
  svPct: number | null;
  toi: number;
  w: number;
  l: number;
  otl: number;
}

/**
 * Derived evidence for future Insights (data/derived/insights-inputs.json, not published): current NHL roster players
 * only, keyed "nhl-<nhlId>", with Talent and Opportunity kept apart. Raw game lines are never published.
 */
export interface InsightsInputsFile {
  version: number;
  season: string;
  generatedAt: string;
  /** Latest game night fully stored; null before the first night is in. */
  gamesThrough: string | null;
  /** Latest night past the correction window (values not expected to change). */
  settledThrough: string | null;
  /** Complete nights held / nights wanted. Trends are usable only when complete is true. */
  windowNights: number;
  windowTarget: number;
  complete: boolean;
  settings: { ppShareMinSeconds: number; correctionNights: number; /** Feature-model revision that built this file. */ featuresRevision?: string };
  sources: {
    gameLogs: string;
    season: string;
    evidence: { talent: true; opportunity: { toi: boolean; ppShare: boolean; linemates: boolean; ppUnit: boolean; teammateQuality: boolean } };
  };
  players: Record<string, { team: string; last5?: SkaterWindow; last10?: SkaterWindow; window?: SkaterWindow; season?: SkaterSeason; features?: SkaterFeatures }>;
  /** League-wide context: average team PP seconds per game this season. */
  league: { ppToiPg: number | null };
  /** The participation model measured on this build (aggregates only); optional for older files. */
  participationModel?: import('./pipeline/participation.ts').ParticipationModel;
  teams: Record<
    string,
    {
      season?: { gp: number; gfPg: number | null; sfPg: number | null; ppPct: number | null; ppOpp: number; ppOppPg: number | null; ppGoals: number; ppToiPg: number | null; pkPct: number | null };
      last10?: { gp: number; gf: number; sf: number; ppOpp: number; ppGoals: number; ppToi: number; ppPct: number | null };
    }
  >;
  goalies: Record<
    string,
    {
      team: string;
      lastStart: string | null;
      last5?: GoalieWindow;
      season?: GoalieWindow & { gaa: number | null };
      /** Verified starts (gamesStarted) against his current team's games in the window, newest first. */
      starts?: { teamGames: number; starts: number; last10TeamGames: number; startsLast10: number; consecutiveStarts: number };
    }
  >;
}

/** Blended Talent rates per 60 minutes of the matching situation (sog, hit, blk, pim, pm, fow: per 60 of all ice time). */
export type TalentRates = Record<'evPts' | 'ppPts' | 'shPts' | 'evG' | 'ppG' | 'shG' | 'sog' | 'hit' | 'blk' | 'pim' | 'pm' | 'fow', number | null>;

/** Expected minutes per game (ice time in minutes; ppShare = share of his team's PP time, 0–1). */
export interface ExpectedMinutes {
  toi: number;
  evToi: number;
  shToi: number;
  ppShare: number;
}

/** Derived per-skater features (computed privately from the game window; no game lines). */
export interface SkaterFeatures {
  group: PosGroup;
  rates: TalentRates;
  /** Current-season games behind the rates. */
  rateGames: number;
  /** Baseline: previous season, the season before (player2), a short season shrunk to the position (partial), or players at his position. */
  prior: 'player' | 'player2' | 'partial' | 'position';
  minutes: { nextWeek: ExpectedMinutes; playoffs: ExpectedMinutes };
  pp: PpStatus;
  /** Even-strength minutes per game (supporting evidence only). */
  evMinutes: { last5: number | null; window: number | null; windowGames: number };
  /** Latest appearance in the window and his current team's games since then (a fact; the cause is unknown). */
  lastGame: string | null;
  teamGamesSinceLast: number | null;
  /**
   * Availability facts and the Next Week multiplier (simplified 2026-11-28; src/data/pipeline/participation.ts):
   * his team's games since his first appearance, games played (every miss counts), his current run of
   * missed team games (a fact; cause unknown), and the Next Week value multiplier (1 unless he is currently
   * in a prolonged absence). Never used for playoff value. Absent when he has no window games.
   */
  participation?: { teamGames: number; played: number; streak: number; nextWeek: number };
  /** Points per game this season and last season (for production changes judged on full samples). */
  production: { gp: number; ptsPg: number | null; prevGp: number; prevPtsPg: number | null };
}

/** NHL skater position codes as reported by the stats API. */
export type SkaterPositionCode = 'C' | 'L' | 'R' | 'D';

/**
 * One skater's current-season regular-season totals (Player Evaluator V1).
 * Joined from the NHL Stats REST summary, realtime and faceoffwins reports.
 */
export interface SkaterStatLine {
  /** NHL player id; the same id as `Player.nhlId`. */
  nhlId: number;
  name: string;
  /** Every team this season, in the API's order (traded players have several). Not the current team. */
  teams: string[];
  position: SkaterPositionCode;
  /** Always at least 1: the API has no row for skaters who haven't played. */
  gamesPlayed: number;
  goals: number;
  assists: number;
  points: number;
  plusMinus: number;
  penaltyMinutes: number;
  ppPoints: number;
  shPoints: number;
  shots: number;
  hits: number;
  blockedShots: number;
  faceoffWins: number;
  /** goals / shots as a 0–1 fraction; null with no shots. */
  shootingPct: number | null;
  /** 0–1 fraction; null with no faceoffs taken. */
  faceoffWinPct: number | null;
  /** Average time on ice per game, in seconds. */
  toiPerGame: number;
  /** Player Rater fields (2026-11-29); absent in older snapshots and historical seasons. */
  ppGoals?: number;
  shGoals?: number;
  gameWinningGoals?: number;
  faceoffLosses?: number;
  /**
   * League Settings category columns (2026-12-01), filled in by `withCategoryStats` (src/domain/categoryStats.ts), never published:
   * null when the source number isn't available (a completed season, or no Player Rater data for hat tricks).
   */
  ppAssists?: number | null;
  shAssists?: number | null;
  stGoals?: number | null;
  stAssists?: number | null;
  stPoints?: number | null;
  defPoints?: number | null;
  hatTricks?: number | null;
}

export interface SkaterStatsFile {
  version: number;
  season: string;
  /** NHL game type; always 2 (regular season). */
  gameType: 2;
  fetchedAt: string;
  /**
   * Which refresh produced this file (2026-12-01; src/data/snapshot.ts). The same id is in `player-rater.json`, which proves the two were built from one
   * snapshot. Optional until `SNAPSHOT_IDS_REQUIRED`; completed seasons' files never have one.
   */
  snapshotId?: string;
  /**
   * The completed-night cutoff (2026-12-06; src/data/pipeline/cutoff.ts): the ET game date these season totals end at. The goalie totals, the game logs, the Player Rater
   * (`gamesThrough`) and the Insights data of the same snapshot end at the same date. Absent in files from before the cutoff (which ended at the day of the fetch).
   */
  dataThrough?: string;
  source: string;
  skaters: SkaterStatLine[];
}

/** One goalie's regular-season totals from the NHL goalie season report (2026-12-03). `team` is the team he finished the season with (may be empty if the report has none). */
export interface GoalieStatLine {
  nhlId: number;
  name: string;
  team: string;
  gamesPlayed: number;
  gamesStarted: number;
  wins: number;
  losses: number;
  otLosses: number;
  saves: number;
  shotsAgainst: number;
  goalsAgainst: number;
  /** Seconds. */
  timeOnIce: number;
  shutouts: number;
}

/**
 * The canonical goalie season totals (public/data/goalie-stats.json, 2026-12-03): fetched in the same refresh as skater-stats.json, carrying the same
 * `snapshotId` and `fetchedAt`. The Player Rater's goalie season rows are copied from it (as its skater rows are copied from skater-stats.json), never fetched separately.
 */
export interface GoalieStatsFile {
  version: number;
  season: string;
  gameType: 2;
  fetchedAt: string;
  snapshotId?: string;
  /** The completed-night cutoff, equal to skater-stats.json's `dataThrough` (see there). */
  dataThrough?: string;
  source: string;
  goalies: GoalieStatLine[];
}
export const GOALIE_STATS_PATH = 'data/goalie-stats.json';

/**
 * Completed regular seasons with static Player Evaluator snapshots, newest first, and their games
 * per team (both 82; the current season, 2026–27, has 84). Each is fetched once by
 * scripts/fetch-historical-stats.ts into public/data/skater-stats-<season>.json and is not part of
 * the frequent current-season refresh.
 */
export const HISTORICAL_SEASONS: readonly { season: string; teamGames: number }[] = [
  { season: '20252026', teamGames: 82 },
  { season: '20242025', teamGames: 82 },
];

/** Path (relative to the site base) of a season's skater-stats snapshot; the current season has no suffix. */
export const skaterStatsPath = (season?: string): string => (season ? `data/skater-stats-${season}.json` : 'data/skater-stats.json');

// ---------------------------------------------------------------------------
// Player Cards (2026-12-02): derived per-player game logs, public/data/gamelogs/<nhlId>.json plus manifest.json.

/** Shape version of the game-log files. */
export const GAMELOG_VERSION = 1;
export const GAMELOG_DIR = 'data/gamelogs';
export const GAMELOG_MANIFEST_PATH = `${GAMELOG_DIR}/manifest.json`;
/** Skater values of a played game: G, A, PPP, PPG, SHG, SHP, SOG, HIT, BLK, PIM, +/-, GWG, FOW, FOL, TOI seconds (null = not available for that game). */
export const GAMELOG_SKATER_VALUES = ['g', 'a', 'ppp', 'ppg', 'shg', 'shp', 'sog', 'hit', 'blk', 'pim', 'pm', 'gwg', 'fow', 'fol', 'toi'] as const;
/** Goalie values of a played game: GS, W, L, OTL, SV, SA, GA, TOI seconds, SO (W / L / OTL are 1 only with an official result; null = not available). */
export const GAMELOG_GOALIE_VALUES = ['gs', 'w', 'l', 'otl', 'sv', 'sa', 'ga', 'toi', 'so'] as const;
/**
 * One team game: date, opponent, home (1) or away (0), the player's team that game, and its status:
 *   p  the player appeared (the values follow),
 *   m  the player's team played and the player did not appear (a genuine non-appearance: the game is stored and the player is not in it),
 *   u  the team's game is not stored (missing or incomplete game data): nothing is known about the player.
 */
export type GameLogRow = [date: string, opponent: string, home: 0 | 1, team: string, status: 'p' | 'm' | 'u', ...(number | null)[]];
export interface GameLogFile {
  version: number;
  season: string;
  /** The stats snapshot this file belongs to (the same id as skater-stats.json and player-rater.json). */
  snapshotId?: string;
  statsFetchedAt: string;
  /** Latest game night the log covers. */
  gamesThrough: string | null;
  nhlId: number;
  /** S: skater, G: goalie. */
  kind: 'S' | 'G';
  /** Skaters only: a defenseman (for the DEF category). */
  d?: true;
  /** Oldest first. */
  games: GameLogRow[];
}
export interface GameLogManifest {
  version: number;
  season: string;
  snapshotId?: string;
  statsFetchedAt: string;
  gamesThrough: string | null;
  generatedAt: string;
  /** NHL ids that have a file. */
  players: number;
  /**
   * Season totals the pipeline knows differ from the game sums and is still repairing (an NHL scoring correction not yet in every report, 2026-12-04).
   * Absent or empty when every additive statistic reconciles. `kind: 'G'` marks a goalie (statistics and games played, 2026-12-04); absent means a skater.
   */
  pending?: { nhlId: number; name: string; stat: string; kind?: 'G'; total: number; logSum: number; firstSeenDayEt: string }[];
}
