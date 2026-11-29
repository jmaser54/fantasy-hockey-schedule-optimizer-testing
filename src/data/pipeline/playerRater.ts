/**
 * Player Rater inputs (public/data/player-rater.json, 2026-11-29; docs/PROJECT_SOURCE_OF_TRUTH.md §K):
 * per-player totals for the season and the last 30 / 15 / 7 days. Built in the Insights job, which holds
 * the private game window; only period totals are published, never game lines.
 *
 * - Season skaters: skater-stats.json (the numbers Player Rankings shows); TOI = TOI/GP × GP.
 * - Season goalies: the NHL goalie season report (every goalie who played, with shutouts).
 * - Rolling periods: calendar days ending at the latest complete game night, summed from the window.
 *   Faceoffs aren't in the window's game lines, so FOW is null there (the rater then leaves it out).
 */
import { PLAYER_RATER_VERSION, type PlayerRaterFile, type PlayersFile, type RaterGoalieRow, type RaterSkaterRow, type SkaterStatsFile } from '../format.ts';
import { addDays } from '../../domain/dates.ts';
import type { SeasonData } from './insightsInputs.ts';
import type { WindowState } from './insightsWindow.ts';

export const RATER_PERIOD_DAYS = { d30: 30, d15: 15, d7: 7 } as const;
/** Skater line indexes (gamelog SkaterLine): g, a, pts, ppp, sog, hit, blk, pim, pm, toi, shp. */
const L = { g: 1, a: 2, pts: 5, ppp: 7, sog: 8, hit: 9, blk: 10, pim: 11, pm: 12, toi: 13, shp: 19 } as const;

const add = (a: number | null, b: number | null | undefined): number | null => (a === null || b === null || b === undefined ? null : a + b);

export function buildPlayerRater(input: { state: WindowState; season: SeasonData; skaterStats: SkaterStatsFile; players: PlayersFile; target: readonly string[]; nowIso: string }): PlayerRaterFile {
  const { state, season, skaterStats, players, target, nowIso } = input;
  const complete = target.filter((d) => state.meta.nights[d]?.status === 'complete');
  const gamesThrough = complete.length ? complete[complete.length - 1]! : null;
  const stats = skaterStats.season === state.meta.season ? skaterStats.skaters : [];
  const posById = new Map<string, 'F' | 'D'>(stats.map((s) => [String(s.nhlId), s.position === 'D' ? 'D' : 'F']));
  for (const p of players.players) if (p.nhlId !== undefined && !posById.has(String(p.nhlId))) posById.set(String(p.nhlId), p.positions.length > 0 && p.positions.every((x) => x === 'D') ? 'D' : 'F');

  const out: PlayerRaterFile = {
    version: PLAYER_RATER_VERSION,
    season: state.meta.season,
    generatedAt: nowIso,
    gamesThrough,
    periods: { d30: null, d15: null, d7: null, seasonFetchedAt: season.fetchedAt },
    skaters: {},
    goalies: {},
  };
  for (const s of stats) {
    if (s.gamesPlayed < 1) continue;
    const row: RaterSkaterRow = [s.gamesPlayed, s.goals, s.assists, s.points, s.ppPoints, s.shPoints, s.shots, s.hits, s.blockedShots, s.penaltyMinutes, s.plusMinus, s.faceoffWins, s.toiPerGame === null ? null : Math.round(s.toiPerGame * s.gamesPlayed)];
    out.skaters[`nhl-${s.nhlId}`] = { pos: posById.get(String(s.nhlId)) ?? 'F', s: row };
  }
  for (const [id, g] of Object.entries(season.goalies)) {
    if (g.gp < 1) continue;
    out.goalies[`nhl-${id}`] = { s: [g.gp, g.gs, g.w, g.sv, g.sa, g.ga, g.toi, g.so ?? null] };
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
          const r = sk.get(id) ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, null, 0];
          const v = (i: number) => line[i] as number | null;
          sk.set(id, [r[0] + 1, add(r[1]!, v(L.g)), add(r[2]!, v(L.a)), add(r[3]!, v(L.pts)), add(r[4]!, v(L.ppp)), add(r[5]!, v(L.shp)), add(r[6]!, v(L.sog)), add(r[7]!, v(L.hit)), add(r[8]!, v(L.blk)), add(r[9]!, v(L.pim)), add(r[10]!, v(L.pm)), null, add(r[12]!, v(L.toi))]);
        }
        for (const [id, line] of Object.entries(game.goalies)) {
          const [, gs, sv, sa, ga, toi, result] = line;
          const r = gl.get(id) ?? [0, 0, 0, 0, 0, 0, 0, 0];
          // Shutout: a started win with no goals against (the NHL also requires the full game; a rare shared shutout may differ).
          const so = gs === 1 && ga === 0 && result === 'W' ? 1 : 0;
          gl.set(id, [r[0] + 1, r[1]! + gs, r[2]! + (result === 'W' ? 1 : 0), r[3]! + sv, r[4]! + sa, r[5]! + ga, r[6]! + toi, r[7]! + so]);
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
