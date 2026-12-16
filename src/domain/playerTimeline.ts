/**
 * The Player Card's game timeline (owner-approved architecture 2026-12-16): the player's NHL team's schedule during his roster tenure, not only the games he appeared in.
 * One rule set for skaters and goalies (the kind never enters the tenure or row logic). Pure: the published game log, the directory record and the schedule in, rows out.
 * Nothing here is published data: the pipeline's game logs (src/data/pipeline/gamelogs.ts) are unchanged; this only decides which team games the card lists.
 *
 * Evidence, strongest first:
 *   1. An appearance (a `p` row, from the NHL's boxscores) always sets his team for that date, and every row the published log has is kept as it is.
 *   2. A dated team move in the player directory (`stints`, recorded by the data refresh: `from` = the day the NHL roster first listed him with that team, `to` = the day before
 *      the next move) sets his team between its bounds, unless an appearance inside them was for another team (that stint is then ignored, never guessed around).
 *   3. Otherwise nothing: a date no evidence covers gets no row (never the current team as a fallback, unlike `teamOnDate`, which is for future dates).
 *
 * Tenure (which team games become rows):
 *   - Start: the stint's `from` (a verified roster-join date) when it has one; else (his first team, whose join date is not in the data) his first appearance for that team.
 *   - End: the stint's `to` for a past team; the latest game night (`gamesThrough`) for his current team, unless he is on no NHL roster today (`inactive`): then his
 *     last appearance, because the day he left the roster is not in the data and the games after it may not be his team's to miss.
 *   - A move's first day is uncertain (the directory records the refresh that first saw it): when his old team also played that day and he appeared for neither, the date is
 *     left out rather than given to either team.
 *   - Players without a dated move (no history, or a move before the history began) keep the published log as it is (only the inactive end rule applies).
 *   - Known limitation: the data the app loads has no past roster status, so weeks he spent off every NHL roster inside a recorded stint (minor-league assignment, or an
 *     injury that took him off the roster) cannot be told apart and are listed as games of that team. `offRoster` is the plug-in point for a future roster-status source.
 *
 * A game added from the schedule is a non-appearance (`m`, shown "—") only when the log holds every appearance (played rows reach the canonical season GP); otherwise it is `u`
 * (not available), never a played game. One row per date, always.
 */
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import type { TeamStint } from './types.ts';

export interface TimelinePlayer {
  team: string;
  stints?: readonly TeamStint[];
  /** On no NHL roster at the latest refresh. */
  inactive?: boolean;
}

/** One game of a team, from that team's side. */
export interface TimelineTeamGame {
  date: string;
  opponent: string;
  home: boolean;
}

/** A change of NHL team in the timeline. `date` = the new team's roster date from the directory; absent when the move is seen only in the games. */
export interface TeamMove {
  before: string;
  after: string;
  date?: string;
}

export interface PlayerTimeline {
  /** Oldest first, one per date, as published log rows. */
  games: GameLogRow[];
  /** Markers keyed by the index of the newest-first row each sits directly above (= games.length: below the oldest row). */
  moves: Map<number, TeamMove[]>;
}

export interface TimelineInput {
  log: GameLogFile;
  player?: TimelinePlayer;
  teamGames: (team: string, start: string, end: string) => readonly TimelineTeamGame[];
  /** Canonical season games played (Player Rater season row). */
  seasonGp?: number | null;
  /** Future roster-status source: true when he was on no NHL roster that date (such a game is never listed as missed). Not available in today's data. */
  offRoster?: (date: string) => boolean;
}

const byDate = (a: GameLogRow, b: GameLogRow) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

export function buildPlayerTimeline({ log, player, teamGames, seasonGp, offRoster }: TimelineInput): PlayerTimeline {
  const published = [...log.games].sort(byDate);
  const played = published.filter((r) => r[4] === 'p');
  const lastPlayed = played.length > 0 ? played[played.length - 1]![0] : undefined;
  const through = log.gamesThrough ?? published[published.length - 1]?.[0];
  const inactive = player?.inactive === true;
  const complete = typeof seasonGp === 'number' && played.length >= seasonGp;

  // Every published row is kept, except an inactive player's rows after his last appearance (he is off every NHL roster now, since a date the data does not have),
  // and a non-appearance on a date a roster-status source says he was off every NHL roster.
  const rows = new Map<string, GameLogRow>();
  for (const r of published) {
    if (inactive && lastPlayed !== undefined && r[0] > lastPlayed) continue;
    if (r[4] !== 'p' && offRoster?.(r[0])) continue;
    rows.set(r[0], r);
  }

  const stints = player?.stints ?? [];
  const dated = stints.length >= 2 && stints.some((s) => s.from !== undefined);
  const usable: boolean[] = stints.map(() => false);
  if (dated && through !== undefined) {
    const inStint = (s: TeamStint, d: string) => (s.from === undefined || d >= s.from) && (s.to === undefined || d <= s.to);
    stints.forEach((s, k) => {
      // An appearance for another team inside the stint contradicts it, except on its boundary days (the refresh-day date can be a day late): the old team on `from`, the next team on `to`.
      const contradicted = played.some((r) => {
        if (!inStint(s, r[0]) || r[3] === s.team) return false;
        if (k > 0 && r[3] === stints[k - 1]!.team && r[0] === s.from) return false;
        if (k < stints.length - 1 && r[3] === stints[k + 1]!.team && r[0] === s.to) return false;
        return true;
      });
      if (contradicted) return;
      usable[k] = true;
      const own = played.filter((r) => r[3] === s.team && inStint(s, r[0]));
      const start = s.from ?? own[0]?.[0];
      let end = s.to ?? (inactive ? own[own.length - 1]?.[0] : through);
      if (start === undefined || end === undefined) return;
      if (end > through) end = through;
      if (start > end) return;
      const prev = k > 0 ? stints[k - 1]!.team : undefined;
      for (const g of teamGames(s.team, start, end)) {
        if (rows.has(g.date) || offRoster?.(g.date)) continue;
        // The move's first day: his old team also played and he appeared for neither, so neither team's game is his to miss.
        if (prev !== undefined && g.date === s.from && teamGames(prev, g.date, g.date).length > 0) continue;
        rows.set(g.date, [g.date, g.opponent, g.home ? 1 : 0, s.team, complete ? 'm' : 'u']);
      }
    });
  }

  const games = [...rows.values()].sort(byDate);
  const newest = [...games].reverse();
  const moves = new Map<number, TeamMove[]>();
  const put = (i: number, m: TeamMove) => moves.set(i, [...(moves.get(i) ?? []), m]);

  // Dated markers: each recorded move between two usable stints, placed between the rows before it and the rows on or after it.
  if (dated && through !== undefined && newest.length > 0) {
    const segOf = (r: GameLogRow) => {
      const k = stints.findIndex((s) => s.team === r[3] && (s.from === undefined || r[0] >= s.from) && (s.to === undefined || r[0] <= s.to));
      if (k >= 0) return k;
      // A boundary-day appearance for the next or previous team (see above).
      return stints.findIndex((s, j) => s.team === r[3] && ((j > 0 && r[0] === stints[j - 1]!.to) || (j < stints.length - 1 && r[0] === stints[j + 1]!.from)));
    };
    const segs = newest.map(segOf);
    for (let k = 1; k < stints.length; k++) {
      const from = stints[k]!.from;
      if (from === undefined || from > through || !usable[k] || !usable[k - 1]) continue;
      const after = (i: number) => (segs[i]! >= 0 ? segs[i]! >= k : newest[i]![0] >= from);
      let at = newest.findIndex((_, i) => !after(i));
      if (at === -1) {
        // Every row is on or after the move: show it below the oldest row only when it is the move to the team of that row (older moves predate the timeline).
        if (segs[newest.length - 1] !== k) continue;
        at = newest.length;
      }
      put(at, { before: stints[k - 1]!.team, after: stints[k]!.team, date: from });
    }
  }
  // Undated markers: a change of team between two rows that no recorded move explains (e.g. a move before the directory's history began).
  for (let i = 1; i < newest.length; i++) {
    const newer = newest[i - 1]!, older = newest[i]!;
    if (newer[3] !== older[3] && !moves.has(i)) put(i, { before: older[3], after: newer[3] });
  }
  return { games, moves };
}

/** Facts for the card's availability line: team games listed (unknown rows not counted), games played, and the current run of missed team games. */
export function timelineAvailability(games: readonly GameLogRow[]): { teamGames: number; played: number; streak: number } {
  const known = games.filter((g) => g[4] !== 'u');
  let streak = 0;
  for (let i = known.length - 1; i >= 0 && known[i]![4] === 'm'; i--) streak++;
  return { teamGames: known.length, played: known.filter((g) => g[4] === 'p').length, streak };
}
