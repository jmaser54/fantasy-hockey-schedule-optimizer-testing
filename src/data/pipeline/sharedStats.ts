import type { GoalieStatsFile, PlayerRaterFile, SkaterStatsFile } from '../format.ts';
import { goalieSeasonRow } from './goalieStats.ts';
import { skaterSeasonRow } from './playerRater.ts';

/**
 * Shared player-season statistics (2026-12-03): the Player Rater's season rows are copies of skater-stats.json and goalie-stats.json, so for every player they must be
 * equal to the rows those files give. `pairProblems` (src/data/snapshot.ts) proves the files belong together by id, time and each skater's GP; this checks every shared
 * value, for skaters and goalies, and the goalie file's own snapshot. Empty = the Player Rater says what the stats files say. Used by the refresh (before anything is
 * written), `check-data.ts` (CI, the publish job, the deploy build) and the tests. The hat-trick value is the one rater-only field and is not compared.
 */
export function sharedStatProblems(
  stats: Pick<SkaterStatsFile, 'skaters'> & { dataThrough?: string },
  goalieStats: Pick<GoalieStatsFile, 'goalies' | 'season' | 'fetchedAt'> & { snapshotId?: string; dataThrough?: string } | undefined,
  rater: PlayerRaterFile,
  opts: { requireGoalies?: boolean } = {},
): string[] {
  const out: string[] = [];
  const ratedSkaters = new Map(Object.entries(rater.skaters).flatMap(([id, e]) => (e.s ? [[id, e.s] as const] : [])));
  let skaterDiffs = 0;
  for (const s of stats.skaters) {
    if (s.gamesPlayed < 1) continue;
    const have = ratedSkaters.get(`nhl-${s.nhlId}` as const);
    if (!have) continue; // a missing skater is pairProblems' finding
    const want = skaterSeasonRow(s, null);
    const i = want.findIndex((v, k) => k !== 17 && v !== have[k]);
    if (i >= 0) {
      if (skaterDiffs++ < 3) out.push(`skater ${s.name} (${s.nhlId}): the Player Rater season value ${i} is ${String(have[i])}, skater-stats.json says ${String(want[i])}.`);
    }
  }
  if (skaterDiffs > 3) out.push(`${skaterDiffs} skaters in all differ between player-rater.json and skater-stats.json.`);

  if (!goalieStats) {
    if (opts.requireGoalies) out.push('goalie-stats.json is missing.');
    return out;
  }
  if (goalieStats.dataThrough !== stats.dataThrough) out.push(`cutoff mismatch: goalie-stats.json ends at ${String(goalieStats.dataThrough ?? 'no date')}, skater-stats.json at ${String(stats.dataThrough ?? 'no date')}.`);
  if (goalieStats.season !== rater.season) out.push(`season mismatch: goalie-stats.json is ${goalieStats.season}, player-rater.json is ${rater.season}.`);
  if (goalieStats.snapshotId !== undefined && rater.snapshotId !== undefined && goalieStats.snapshotId !== rater.snapshotId) out.push(`snapshot mismatch: goalie-stats.json is ${goalieStats.snapshotId}, player-rater.json is ${rater.snapshotId}.`);
  if ((goalieStats.snapshotId === undefined) !== (rater.snapshotId === undefined)) out.push('goalie-stats.json and player-rater.json do not both carry a snapshotId.');
  if (rater.statsFetchedAt !== undefined && rater.statsFetchedAt !== goalieStats.fetchedAt) out.push(`goalie-stats.json was fetched ${goalieStats.fetchedAt}, but player-rater.json was built from the snapshot fetched ${rater.statsFetchedAt}.`);
  const rated = new Map(Object.entries(rater.goalies).flatMap(([id, e]) => (e.s ? [[id, e.s] as const] : [])));
  const filed = new Map(goalieStats.goalies.filter((g) => g.gamesPlayed >= 1).map((g) => [`nhl-${g.nhlId}` as string, g] as const));
  const missing = [...filed.keys()].filter((id) => !rated.has(id));
  const extra = [...rated.keys()].filter((id) => !filed.has(id as string));
  if (missing.length) out.push(`${missing.length} goalies are in goalie-stats.json but not player-rater.json (e.g. ${missing.slice(0, 3).join(', ')}).`);
  if (extra.length) out.push(`${extra.length} goalies are in player-rater.json but not goalie-stats.json (e.g. ${extra.slice(0, 3).join(', ')}).`);
  let goalieDiffs = 0;
  for (const [id, g] of filed) {
    const have = rated.get(id as `nhl-${number}`);
    if (!have) continue;
    const want = goalieSeasonRow(g);
    const i = want.findIndex((v, k) => v !== (have[k] ?? null));
    if (i >= 0 && goalieDiffs++ < 3) out.push(`goalie ${g.name} (${g.nhlId}): the Player Rater season value ${i} is ${String(have[i])}, goalie-stats.json says ${String(want[i])}.`);
  }
  if (goalieDiffs > 3) out.push(`${goalieDiffs} goalies in all differ between player-rater.json and goalie-stats.json.`);
  return out;
}
