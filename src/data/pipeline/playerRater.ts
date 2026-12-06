/**
 * Player Rater inputs (public/data/player-rater.json, 2026-11-29; docs/PROJECT_SOURCE_OF_TRUTH.md §K):
 * per-player totals for the season and the last 30 / 15 / 7 days. Built in the Insights job, which holds
 * the private game window; only period totals are published, never game lines.
 *
 * - Season skaters: skater-stats.json (the numbers Player Rankings shows); TOI = TOI/GP × GP; HAT from the
 *   private per-night hat-trick tally, published only when the tally reaches back to the season's first
 *   game night (no NHL season report has hat tricks).
 * - Season goalies: goalie-stats.json (the NHL goalie season report of the same snapshot: every goalie who played, with shutouts, L, OTL).
 * - Rolling periods: calendar days ending at the latest complete game night, summed from the window.
 *   SHG = G − EVG − PPG per game; HAT = games with 3+ goals; FOW/FOL/GWG need game lines stored since
 *   2026-11-29 (older nights are re-fetched; a line without them makes that player's total missing).
 */
import { PLAYER_RATER_VERSION, type GoalieStatsFile, type PlayerRaterFile, type PlayersFile, type RaterGoalieRow, type RaterSkaterRow, type SkaterStatsFile } from '../format.ts';
import { addDays } from '../../domain/dates.ts';
import { GOALIE_LINE_LENGTH, SKATER_LINE_LENGTH, type GameRecord, type SkaterLine } from './gamelog.ts';
import { goalieSeasonRow } from './goalieStats.ts';
import type { WindowState } from './insightsWindow.ts';

export const RATER_PERIOD_DAYS = { d30: 30, d15: 15, d7: 7 } as const;
/** Recent nights (days back from the latest complete night) re-fetched for the newer game-line fields. */
/** How far back stored nights are upgraded (2026-12-02: the whole season, for the Player Cards' game logs; it was 31 days for the rater's periods). */
export const RATER_UPGRADE_DAYS = 400;
/** Skater line indexes (gamelog SkaterLine). */
const L = { g: 1, a: 2, pts: 5, ppp: 7, sog: 8, hit: 9, blk: 10, pim: 11, pm: 12, toi: 13, evG: 17, ppG: 18, shp: 19, gwg: 20, fow: 21, fol: 22 } as const;

const add = (a: number | null, b: number | null | undefined): number | null => (a === null || b === null || b === undefined ? null : a + b);
const v = (line: SkaterLine, i: number): number | null => (line.length > i ? (line[i] as number | null) : null);
const opt = (x: number | undefined): number | null => (x === undefined ? null : x);

/** Latest complete night of the target window (null before any). */
const latestComplete = (state: WindowState, target: readonly string[]) => [...target].reverse().find((d) => state.meta.nights[d]?.status === 'complete') ?? null;

/**
 * Complete nights within `days` of the latest one whose skater lines lack the newer fields, or have no faceoffs
 * (the faceoff report failed when they were stored): re-fetch candidates, newest first.
 */
export function nightsNeedingUpgrade(state: WindowState, days: number): string[] {
  const complete = Object.keys(state.meta.nights).filter((d) => state.meta.nights[d]!.status === 'complete').sort();
  const last = complete[complete.length - 1];
  if (!last) return [];
  const from = addDays(last, -(days - 1));
  return complete
    .filter((d) => d >= from && Object.values(state.nights[d] ?? {}).some((g) => Object.values(g.skaters).some((l) => l.length < SKATER_LINE_LENGTH || l[L.fow] === null) || Object.values(g.goalies).some((l) => l.length < GOALIE_LINE_LENGTH)))
    .reverse();
}

/**
 * When a fetch came back without faceoffs (the optional report failed), keep the faceoffs already stored for
 * the same game and player instead of overwriting them with missing values. Mutates `fetched`; returns the
 * number of lines restored.
 */
export function keepStoredFaceoffs(state: WindowState, fetched: Map<string, GameRecord>): number {
  let restored = 0;
  for (const [gameId, game] of fetched) {
    const stored = state.nights[game.date]?.[gameId];
    if (!stored) continue;
    for (const [id, line] of Object.entries(game.skaters)) {
      const old = stored.skaters[id];
      if (line[L.fow] === null && old && old.length >= SKATER_LINE_LENGTH && old[L.fow] !== null) {
        line[L.fow] = old[L.fow]!;
        line[L.fol] = old[L.fol]!;
        restored++;
      }
    }
  }
  return restored;
}

/** Record each stored night's hat tricks in meta.hatTricks (kept after the night leaves the window). True if anything changed. */
export function updateHatTricks(state: WindowState): boolean {
  const tally = (state.meta.hatTricks ??= {});
  let changed = false;
  for (const [date, games] of Object.entries(state.nights)) {
    if (state.meta.nights[date]?.status !== 'complete') continue;
    const ids = Object.values(games).flatMap((g) => Object.entries(g.skaters).filter(([, l]) => (v(l, L.g) ?? 0) >= 3).map(([id]) => id)).sort();
    if (JSON.stringify(tally[date]) !== JSON.stringify(ids)) {
      tally[date] = ids;
      changed = true;
    }
  }
  return changed;
}

/** One skater's season row from the NHL season reports (shared by the current season and the completed seasons); `hat` is null when hat tricks are not known. */
export function skaterSeasonRow(s: SkaterStatsFile['skaters'][number], hat: number | null): RaterSkaterRow {
  return [
    s.gamesPlayed, s.goals, s.assists, s.points, s.ppPoints, s.shPoints, s.shots, s.hits, s.blockedShots, s.penaltyMinutes, s.plusMinus, s.faceoffWins,
    s.toiPerGame === null ? null : Math.round(s.toiPerGame * s.gamesPlayed),
    opt(s.ppGoals), opt(s.shGoals), opt(s.gameWinningGoals), opt(s.faceoffLosses), hat,
  ];
}

export function buildPlayerRater(input: {
  state: WindowState;
  skaterStats: SkaterStatsFile;
  /** The canonical goalie season totals of the same snapshot as `skaterStats` (public/data/goalie-stats.json). */
  goalieStats: GoalieStatsFile;
  players: PlayersFile;
  target: readonly string[];
  nowIso: string;
  /** Every scheduled game night of the season so far (for the hat-trick coverage check). */
  seasonNights: readonly string[];
}): PlayerRaterFile {
  const { state, skaterStats, goalieStats, players, target, nowIso, seasonNights } = input;
  const gamesThrough = latestComplete(state, target);
  const stats = skaterStats.season === state.meta.season ? skaterStats.skaters : [];
  const posById = new Map<string, 'F' | 'D'>(stats.map((s) => [String(s.nhlId), s.position === 'D' ? 'D' : 'F']));
  for (const p of players.players) if (p.nhlId !== undefined && !posById.has(String(p.nhlId))) posById.set(String(p.nhlId), p.positions.length > 0 && p.positions.every((x) => x === 'D') ? 'D' : 'F');

  // Season hat tricks only when the tally holds every game night of the season through the latest complete one
  // (a night missing anywhere would undercount silently).
  const tally = state.meta.hatTricks ?? {};
  const covered = gamesThrough !== null && seasonNights.filter((d) => d <= gamesThrough).every((d) => d in tally);
  const seasonHat = covered ? new Map<string, number>() : undefined;
  // Only nights up to the cutoff: a night after it (stored by an earlier run, then left out by a fallback) is not in the season totals either.
  if (seasonHat) for (const [date, ids] of Object.entries(tally)) if (gamesThrough !== null && date <= gamesThrough) for (const id of ids) seasonHat.set(id, (seasonHat.get(id) ?? 0) + 1);

  const out: PlayerRaterFile = {
    version: PLAYER_RATER_VERSION,
    season: state.meta.season,
    generatedAt: nowIso,
    gamesThrough,
    // The stats snapshot the season rows below were copied from (2026-12-01): the same id and fetch time, never generated here.
    ...(skaterStats.snapshotId !== undefined ? { snapshotId: skaterStats.snapshotId } : {}),
    statsFetchedAt: skaterStats.fetchedAt,
    periods: { d30: null, d15: null, d7: null, seasonFetchedAt: goalieStats.fetchedAt },
    skaters: {},
    goalies: {},
  };
  for (const s of stats) {
    if (s.gamesPlayed < 1) continue;
    const id = String(s.nhlId);
    out.skaters[`nhl-${id}`] = { pos: posById.get(id) ?? 'F', s: skaterSeasonRow(s, seasonHat ? (seasonHat.get(id) ?? 0) : null) };
  }
  // Goalie season rows are copied from goalie-stats.json, the same way the skater rows above are copied from skater-stats.json (never fetched separately).
  for (const g of goalieStats.goalies) {
    if (g.gamesPlayed < 1) continue;
    out.goalies[`nhl-${g.nhlId}`] = { s: goalieSeasonRow(g) };
    if (g.team) (out.goalieNames ??= {})[`nhl-${g.nhlId}`] = [g.name, g.team];
  }
  if (!gamesThrough) return out;

  for (const [key, days] of Object.entries(RATER_PERIOD_DAYS) as [keyof typeof RATER_PERIOD_DAYS, number][]) {
    const from = addDays(gamesThrough, -(days - 1));
    out.periods[key] = { from, to: gamesThrough };
    const sk = new Map<string, RaterSkaterRow>();
    const gl = new Map<string, RaterGoalieRow>();
    for (const [date, games] of Object.entries(state.nights)) {
      if (date < from || date > gamesThrough) continue;
      for (const game of Object.values(games)) {
        for (const [id, line] of Object.entries(game.skaters)) {
          const r = sk.get(id) ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          const g = v(line, L.g), evG = v(line, L.evG), ppG = v(line, L.ppG);
          const shG = g === null || evG === null || ppG === null ? null : g - evG - ppG;
          sk.set(id, [
            r[0] + 1, add(r[1]!, g), add(r[2]!, v(line, L.a)), add(r[3]!, v(line, L.pts)), add(r[4]!, v(line, L.ppp)), add(r[5]!, v(line, L.shp)),
            add(r[6]!, v(line, L.sog)), add(r[7]!, v(line, L.hit)), add(r[8]!, v(line, L.blk)), add(r[9]!, v(line, L.pim)), add(r[10]!, v(line, L.pm)),
            add(r[11]!, v(line, L.fow)), add(r[12]!, v(line, L.toi)),
            add(r[13]!, ppG), add(r[14]!, shG), add(r[15]!, v(line, L.gwg)), add(r[16]!, v(line, L.fol)), add(r[17]!, g === null ? null : g >= 3 ? 1 : 0),
          ]);
        }
        for (const [id, line] of Object.entries(game.goalies)) {
          const [, gs, sv, sa, ga, toi, result] = line;
          const r = gl.get(id) ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
          // Shutout: a started win with no goals against (the NHL also requires the full game; a rare shared shutout may differ).
          const so = gs === 1 && ga === 0 && result === 'W' ? 1 : 0;
          gl.set(id, [r[0] + 1, r[1]! + gs, r[2]! + (result === 'W' ? 1 : 0), r[3]! + sv, r[4]! + sa, r[5]! + ga, r[6]! + toi, r[7]! + so, r[8]! + (result === 'L' ? 1 : 0), r[9]! + (result === 'OTL' ? 1 : 0)]);
        }
      }
    }
    for (const [id, row] of sk) {
      const key2 = `nhl-${id}`;
      out.skaters[key2] = { ...(out.skaters[key2] ?? { pos: posById.get(id) ?? 'F' }), [key]: row };
    }
    for (const [id, row] of gl) out.goalies[`nhl-${id}`] = { ...(out.goalies[`nhl-${id}`] ?? {}), [key]: row };
  }
  return out;
}

/** Reasons not to replace the previous player-rater.json with this build (empty = safe to write). */
export function playerRaterProblems(next: PlayerRaterFile): string[] {
  const problems: string[] = [];
  const seasonSkaters = Object.values(next.skaters).filter((s) => s.s).length;
  const seasonGoalies = Object.values(next.goalies).filter((g) => g.s).length;
  if (seasonSkaters < 300) problems.push(`only ${seasonSkaters} skaters with season totals`);
  if (seasonGoalies < 30) problems.push(`only ${seasonGoalies} goalies with season totals`);
  return problems;
}

/** Same content apart from the build time (no commit for an unchanged file). */
export const sameRaterContent = (a: PlayerRaterFile | undefined, b: PlayerRaterFile): boolean => !!a && JSON.stringify({ ...a, generatedAt: '' }) === JSON.stringify({ ...b, generatedAt: '' });
