/**
 * Snapshot consistency between skater-stats.json and player-rater.json (2026-12-01; docs/PROJECT_SOURCE_OF_TRUTH.md §K).
 *
 * One refresh makes one snapshot: the fetch job gives it a unique `snapshotId`, writes it into skater-stats.json, and the publish job copies the
 * same id (and the stats file's `fetchedAt`, as `statsFetchedAt`) into player-rater.json, so the two files prove they belong together. The season
 * GP of every skater is compared as an independent check. Both are hard gates before a commit, in CI, before a deploy, and on the live site.
 * Pure and dependency-free so the pipeline, scripts, the smoke test and the app can all use it.
 */
import type { PlayerRaterFile, SkaterStatsFile } from './format.ts';

/**
 * Whether files without a snapshot id are errors. True since the first coordinated publication (2026-12-01, snapshot 20261201T171728Z-cf6f3042): from then on a
 * missing id fails the publish job, CI, the deploy gate and the smoke test. Do not turn it off.
 */
export const SNAPSHOT_IDS_REQUIRED = true;

/**
 * Whether goalie-stats.json must exist (2026-12-03). True since the first coordinated publication of it (snapshot 20261203T011253Z-92bb5e2d, run after f059fc4): a missing or mismatched goalie file fails the publish job, CI and the deploy gate. Do not turn it off.
 */
export const GOALIE_STATS_REQUIRED = true;

/** `<UTC time of the fetch, compact>-<8 random hex>`, e.g. 20261201T061112Z-a3f9c2e1. */
export const SNAPSHOT_ID_PATTERN = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;

/** A new, never reused id: the fetch time plus 32 bits from a random UUID. Generated once per fetch; every later step copies it. */
export function newSnapshotId(now: Date = new Date(), random: string = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 8)): string {
  const t = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${t}-${random.toLowerCase()}`;
}

type StatsLike = Pick<SkaterStatsFile, 'season' | 'fetchedAt' | 'skaters'> & { snapshotId?: string; dataThrough?: string };
type RaterLike = Pick<PlayerRaterFile, 'season' | 'skaters'> & { snapshotId?: string; statsFetchedAt?: string; gamesThrough?: string | null };

/**
 * Why a stats file and a Player Rater file are not one snapshot (empty = consistent). Checks, in order of authority:
 * the snapshot ids (primary proof), the stats timestamp the rater was built from, the season, and, independently, the set of skaters with games and each
 * one's season GP.
 */
export function pairProblems(stats: StatsLike, rater: RaterLike, opts: { requireIds?: boolean } = {}): string[] {
  const out: string[] = [];
  const requireIds = opts.requireIds ?? SNAPSHOT_IDS_REQUIRED;
  const sId = stats.snapshotId;
  const rId = rater.snapshotId;
  if (sId !== undefined && !SNAPSHOT_ID_PATTERN.test(sId)) out.push(`skater-stats.json has a malformed snapshotId ${JSON.stringify(sId)}.`);
  if (rId !== undefined && !SNAPSHOT_ID_PATTERN.test(rId)) out.push(`player-rater.json has a malformed snapshotId ${JSON.stringify(rId)}.`);
  if (requireIds && sId === undefined) out.push('skater-stats.json has no snapshotId.');
  if (requireIds && rId === undefined) out.push('player-rater.json has no snapshotId.');
  if (sId !== undefined && rId !== undefined && sId !== rId) out.push(`snapshot mismatch: skater-stats.json is ${sId}, player-rater.json is ${rId}.`);
  // Only one of the two carrying an id is a half-migrated pair, whatever the requirement says.
  if ((sId === undefined) !== (rId === undefined) && !requireIds) out.push(`only ${sId === undefined ? 'player-rater.json' : 'skater-stats.json'} has a snapshotId.`);
  if (requireIds && rater.statsFetchedAt === undefined) out.push('player-rater.json has no statsFetchedAt.');
  if (rater.statsFetchedAt !== undefined && rater.statsFetchedAt !== stats.fetchedAt) out.push(`player-rater.json was built from stats fetched ${rater.statsFetchedAt}, but skater-stats.json is from ${stats.fetchedAt}.`);
  if (stats.season !== rater.season) out.push(`season mismatch: skater-stats.json is ${stats.season}, player-rater.json is ${rater.season}.`);
  // The completed-night cutoff (cutoff.ts): the season totals and the Player Rater end at one date.
  if (stats.dataThrough !== undefined && rater.gamesThrough !== stats.dataThrough) out.push(`cutoff mismatch: skater-stats.json ends at ${stats.dataThrough}, player-rater.json at ${String(rater.gamesThrough ?? 'no date')}.`);

  const statsGp = new Map<string, number>();
  for (const s of stats.skaters) if (s.gamesPlayed >= 1) statsGp.set(`nhl-${s.nhlId}`, s.gamesPlayed);
  const raterGp = new Map<string, number>();
  for (const [id, e] of Object.entries(rater.skaters)) {
    const row = (e as { s?: readonly (number | null)[] }).s;
    if (row) raterGp.set(id, Number(row[0]));
  }
  const onlyStats = [...statsGp.keys()].filter((id) => !raterGp.has(id));
  const onlyRater = [...raterGp.keys()].filter((id) => !statsGp.has(id));
  const differ = [...statsGp].filter(([id, gp]) => raterGp.has(id) && raterGp.get(id) !== gp);
  if (onlyStats.length) out.push(`${onlyStats.length} skaters with games are in skater-stats.json but not player-rater.json (e.g. ${onlyStats.slice(0, 3).join(', ')}).`);
  if (onlyRater.length) out.push(`${onlyRater.length} skaters are in player-rater.json but not skater-stats.json (e.g. ${onlyRater.slice(0, 3).join(', ')}).`);
  if (differ.length) out.push(`${differ.length} skaters have different season GP in the two files (e.g. ${differ.slice(0, 3).map(([id, gp]) => `${id}: stats ${gp}, rater ${raterGp.get(id)}`).join('; ')}).`);
  return out;
}

/**
 * The app's check where both files are in use together (the Stats Normalizer): true when both carry an id and the ids differ. A file without an id
 * (an older publication) is not compared.
 */
export const snapshotMismatch = (statsId: string | undefined, raterId: string | undefined): boolean => statsId !== undefined && raterId !== undefined && statsId !== raterId;
