import { PLAYER_RATER_VERSION, type PlayerRaterFile, type SkaterStatsFile } from '../format.ts';
import { goalieLabel, goalieSeasonTotals } from './insightsInputs.ts';
import { skaterSeasonRow } from './playerRater.ts';

type Json = Record<string, unknown>;

/**
 * The Player Rater inputs of a COMPLETED season (public/data/player-rater-<season>.json, 2026-12-02): season totals only, in the current file's format, so the
 * app rates them with the same code and the user's own categories. Skaters come from that season's skater-stats snapshot (the NHL season reports the Player
 * Rankings table already shows), goalies from the NHL goalie season report (every goalie who played that season, named from the report with the team he
 * finished it on). Nothing is estimated and nothing comes from the current season: rolling periods do not exist for a finished season (no game window), and
 * hat tricks are in no NHL season report, so those stay null and their categories are reported unavailable exactly as for the current season.
 */
export function buildHistoricalRater(input: { skaterStats: SkaterStatsFile; goalieRows: readonly Json[]; nowIso: string }): PlayerRaterFile {
  const { skaterStats, goalieRows, nowIso } = input;
  const out: PlayerRaterFile = {
    version: PLAYER_RATER_VERSION,
    season: skaterStats.season,
    generatedAt: nowIso,
    gamesThrough: null,
    ...(skaterStats.snapshotId !== undefined ? { snapshotId: skaterStats.snapshotId } : {}),
    statsFetchedAt: skaterStats.fetchedAt,
    periods: { d30: null, d15: null, d7: null, seasonFetchedAt: skaterStats.fetchedAt },
    skaters: {},
    goalies: {},
  };
  for (const s of skaterStats.skaters) {
    if (s.gamesPlayed < 1) continue;
    out.skaters[`nhl-${s.nhlId}`] = { pos: s.position === 'D' ? 'D' : 'F', s: skaterSeasonRow(s, null) };
  }
  for (const r of goalieRows) {
    const id = String(r.playerId);
    const g = goalieSeasonTotals(r);
    if (g.gp < 1) continue;
    out.goalies[`nhl-${id}`] = { s: [g.gp, g.gs, g.w, g.sv, g.sa, g.ga, g.toi, g.so ?? null, g.l, g.otl] };
    const label = goalieLabel(r);
    if (label) (out.goalieNames ??= {})[`nhl-${id}`] = label;
  }
  return out;
}

/** Reasons not to write a completed season's rater file (empty = safe): a past season is complete, so a thin file means a bad fetch. */
export function historicalRaterProblems(file: PlayerRaterFile): string[] {
  const problems: string[] = [];
  const skaters = Object.keys(file.skaters).length;
  const goalies = Object.keys(file.goalies).length;
  if (skaters < 600) problems.push(`only ${skaters} skaters with season totals`);
  if (goalies < 60) problems.push(`only ${goalies} goalies with season totals`);
  if (Object.keys(file.goalieNames ?? {}).length < goalies * 0.9) problems.push('most goalies have no name from the NHL report');
  if (!Object.values(file.goalies).some((g) => (g.s?.[7] ?? 0) > 0)) problems.push('no goalie has a shutout (the report may be missing its shutouts column)');
  return problems;
}
