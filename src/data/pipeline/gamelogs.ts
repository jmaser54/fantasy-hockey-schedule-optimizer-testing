/**
 * Player Cards (2026-12-02): derived per-player game logs, built from the private game-night window and the public schedule.
 * Published files hold only what the card needs: one row per team game with the player's counts for that game. No raw nightly
 * files, no team ids, no user data. Each file carries the stats snapshot id it belongs to.
 *
 * Which team games a player's log lists (never guessed):
 *  - Stints: consecutive appearances for one team form a stint, from the first to the last game the player appeared in for that
 *    team; a new team starts a new stint. Between stints (a trade, a recall) nothing is known about who the player belonged to, so
 *    those team games are not listed for either team.
 *  - Only the stint of the player's current team (player directory) runs on to the latest game night: a player still on the roster
 *    is affiliated with the team after his last appearance (an injury, a scratch). A player who is no longer in the directory, or is
 *    with another team, ends at his last appearance.
 *  - Games before the first appearance are not listed (the player may not have been with the team yet).
 *  - Inside a stint every game of that team is a row: p (appeared), m (the game is stored and the player is not in it: a genuine
 *    non-appearance) or u (the game is not stored, so nothing is known).
 */
import type { GameLogFile, GameLogManifest, GameLogRow, PlayersFile, ScheduleFile } from '../format.ts';
import { GAMELOG_VERSION } from '../format.ts';
import type { GameRecord } from './gamelog.ts';
import type { WindowState } from './insightsWindow.ts';

type SkaterLineT = (number | string | null)[];
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Skater values of a played game, in GAMELOG_SKATER_VALUES order. SHG = G - EVG - PPG (the NHL's evGoals + ppGoals + shGoals = goals). */
export function skaterValues(line: SkaterLineT): (number | null)[] {
  const at = (i: number) => (i < line.length ? num(line[i]) : null);
  const g = at(1);
  const evG = at(17);
  const ppG = at(18);
  const shg = g !== null && evG !== null && ppG !== null ? g - evG - ppG : null;
  return [g, at(2), at(7), ppG, shg, at(19), at(8), at(9), at(10), at(11), at(12), at(20), at(21), at(22), at(13)];
}

/** Goalie values of a played game, in GAMELOG_GOALIE_VALUES order. W / L / OTL only from the official result (a relief appearance without a decision gets 0). */
export function goalieValues(line: readonly (number | string | null | undefined)[]): (number | null)[] {
  const result = line[6];
  const so = line.length > 7 ? num(line[7]) : null;
  return [num(line[1]), result === 'W' ? 1 : 0, result === 'L' ? 1 : 0, result === 'OTL' ? 1 : 0, num(line[2]), num(line[3]), num(line[4]), num(line[5]), so];
}

interface Appearance {
  gameId: string;
  date: string;
  team: string;
  kind: 'S' | 'G';
  values: (number | null)[];
}

export interface GameLogInput {
  state: WindowState;
  schedule: Pick<ScheduleFile, 'games'>;
  players: PlayersFile;
  season: string;
  snapshotId?: string;
  statsFetchedAt: string;
  /** Latest complete game night (the rater's gamesThrough). */
  gamesThrough: string | null;
}

export function buildGameLogs(input: GameLogInput): { manifest: GameLogManifest; files: Map<number, GameLogFile> } {
  const { state, schedule, players, season, snapshotId, statsFetchedAt, gamesThrough } = input;
  const stored = new Map<string, GameRecord>();
  for (const night of Object.values(state.nights)) for (const [gameId, rec] of Object.entries(night)) stored.set(gameId, rec);
  const byPlayer = new Map<number, Appearance[]>();
  const defense = new Set<number>();
  for (const p of players.players) if (p.nhlId !== undefined && p.positions.length > 0 && p.positions.every((x) => x === 'D')) defense.add(p.nhlId);
  for (const [gameId, rec] of stored) {
    for (const [id, line] of Object.entries(rec.skaters)) (byPlayer.get(Number(id)) ?? byPlayer.set(Number(id), []).get(Number(id))!).push({ gameId, date: rec.date, team: String(line[0]), kind: 'S', values: skaterValues(line) });
    for (const [id, line] of Object.entries(rec.goalies)) (byPlayer.get(Number(id)) ?? byPlayer.set(Number(id), []).get(Number(id))!).push({ gameId, date: rec.date, team: String(line[0]), kind: 'G', values: goalieValues(line) });
  }
  const currentTeam = new Map<number, string>();
  for (const p of players.players) if (p.nhlId !== undefined) currentTeam.set(p.nhlId, p.team);
  // Team games to date, by team, oldest first.
  const teamGames = new Map<string, { id: string; date: string; opp: string; home: 0 | 1 }[]>();
  for (const g of schedule.games) {
    if (gamesThrough === null || g.date > gamesThrough) continue;
    for (const [team, opp, home] of [[g.home, g.away, 1], [g.away, g.home, 0]] as const) (teamGames.get(team) ?? teamGames.set(team, []).get(team)!).push({ id: g.id, date: g.date, opp, home });
  }
  for (const list of teamGames.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));

  const files = new Map<number, GameLogFile>();
  for (const [nhlId, apps] of byPlayer) {
    apps.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.gameId < b.gameId ? -1 : 1));
    const kind = apps.some((a) => a.kind === 'G') && !apps.some((a) => a.kind === 'S') ? 'G' : 'S';
    const mine = apps.filter((a) => a.kind === kind);
    const played = new Map(mine.map((a) => [a.gameId, a]));
    // Stints: consecutive appearances for one team.
    const stints: { team: string; from: string; to: string }[] = [];
    for (const a of mine) {
      const last = stints[stints.length - 1];
      if (last && last.team === a.team) last.to = a.date;
      else stints.push({ team: a.team, from: a.date, to: a.date });
    }
    const lastStint = stints[stints.length - 1]!;
    if (gamesThrough !== null && currentTeam.get(nhlId) === lastStint.team) lastStint.to = gamesThrough;
    const rows: GameLogRow[] = [];
    for (const st of stints) {
      for (const g of teamGames.get(st.team) ?? []) {
        if (g.date < st.from || g.date > st.to) continue;
        const a = played.get(g.id);
        if (a && a.team === st.team) rows.push([g.date, g.opp, g.home, st.team, 'p', ...a.values]);
        else if (stored.has(g.id)) rows.push([g.date, g.opp, g.home, st.team, 'm']);
        else rows.push([g.date, g.opp, g.home, st.team, 'u']);
      }
    }
    // An appearance whose game is not in the schedule (cannot happen with a matching schedule) is kept rather than dropped.
    for (const a of mine) if (!rows.some((r) => r[0] === a.date && r[4] === 'p' && r[3] === a.team)) {
      const rec = stored.get(a.gameId)!;
      const opp = Object.keys(rec.teams).find((t) => t !== a.team) ?? '';
      rows.push([a.date, opp, rec.teams[a.team]?.home ? 1 : 0, a.team, 'p', ...a.values]);
    }
    rows.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
    files.set(nhlId, { version: GAMELOG_VERSION, season, ...(snapshotId !== undefined ? { snapshotId } : {}), statsFetchedAt, gamesThrough, nhlId, kind, ...(kind === 'S' && defense.has(nhlId) ? { d: true as const } : {}), games: rows });
  }
  const manifest: GameLogManifest = { version: GAMELOG_VERSION, season, ...(snapshotId !== undefined ? { snapshotId } : {}), statsFetchedAt, gamesThrough, generatedAt: new Date().toISOString(), players: files.size };
  return { manifest, files };
}
