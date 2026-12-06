import { DATA_VERSION, type GoalieStatLine, type GoalieStatsFile, type RaterGoalieRow } from '../format.ts';
import type { GetJson } from './gamelog.ts';
import { fetchSeasonReport, goalieLabel, goalieSeasonTotals } from './insightsInputs.ts';

type Json = Record<string, unknown>;

export const GOALIE_STATS_SOURCE = 'NHL Stats REST API goalie/summary (regular season)';

/**
 * The canonical goalie season totals (public/data/goalie-stats.json, 2026-12-03) from the NHL goalie season report: every goalie who played, with the name and the
 * team he finished with. Built in the refresh's fetch job with the snapshot's id and fetch time, so goalie and skater season totals are one snapshot. A row with no
 * name, or no shutouts value, is a malformed report and throws (the refresh then fails as a whole) rather than publishing a guess.
 */
export function buildGoalieStats(rows: readonly Json[], meta: { season: string; fetchedAt: string; snapshotId?: string; dataThrough?: string }): GoalieStatsFile {
  const goalies: GoalieStatLine[] = [];
  for (const r of rows) {
    const t = goalieSeasonTotals(r);
    if (t.gp < 1) continue;
    const name = typeof r.goalieFullName === 'string' ? r.goalieFullName.trim() : '';
    if (!name) throw new Error(`goalie ${String(r.playerId)} has no name in the goalie report`);
    if (t.so === null || t.so === undefined) throw new Error(`goalie ${name} (${String(r.playerId)}) has no shutouts value in the goalie report`);
    goalies.push({
      nhlId: Number(r.playerId), name, team: goalieLabel(r)?.[1] ?? '', gamesPlayed: t.gp, gamesStarted: t.gs, wins: t.w, losses: t.l, otLosses: t.otl,
      saves: t.sv, shotsAgainst: t.sa, goalsAgainst: t.ga, timeOnIce: t.toi, shutouts: t.so,
    });
  }
  return { version: DATA_VERSION, season: meta.season, gameType: 2, fetchedAt: meta.fetchedAt, ...(meta.snapshotId ? { snapshotId: meta.snapshotId } : {}), ...(meta.dataThrough ? { dataThrough: meta.dataThrough } : {}), source: GOALIE_STATS_SOURCE, goalies };
}

/** Fetch the whole goalie season report (every page; throws on any structural problem) and build the file. */
export async function fetchGoalieStats(getJson: GetJson, meta: { season: string; fetchedAt: string; snapshotId?: string; dataThrough?: string }): Promise<{ file: GoalieStatsFile; rows: Json[] }> {
  const rows = await fetchSeasonReport(getJson, 'goalie/summary', meta.season, 'playerId', meta.dataThrough);
  return { file: buildGoalieStats(rows, meta), rows };
}

/** The Player Rater's season row of a goalie: GP, GS, W, SV, SA, GA, TOI, SO, L, OTL. The only place this mapping exists, for the current and the completed seasons. */
export const goalieSeasonRow = (g: GoalieStatLine): RaterGoalieRow => [g.gamesPlayed, g.gamesStarted, g.wins, g.saves, g.shotsAgainst, g.goalsAgainst, g.timeOnIce, g.shutouts, g.losses, g.otLosses];
