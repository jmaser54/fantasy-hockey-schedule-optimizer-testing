/**
 * Which filter makes Player Rankings a thin list (3 to 25 skaters) for the smoke test's pinning check, whatever the snapshot's games played look like.
 * Min GP alone is used when it can. Late in a stretch many skaters are tied at the season's highest GP (35 at 39 GP on 2026-12-21, Refresh run 51017154007), and no Min GP is thin: the highest
 * usable Min GP is then combined with an Average Time on Ice condition, which is nearly unique per skater. Pure; tested in src/data/thinRanking.test.ts.
 */
export const THIN_MIN = 3;
export const THIN_MAX = 25;

export interface ThinSkater {
  gamesPlayed: number;
  /** Seconds per game. */
  toiPerGame: number | null;
}
export interface ThinFilter {
  minGp: number;
  /** Minutes, to two decimals as the filter compares them; null when Min GP alone is enough. */
  minToi: number | null;
  /** How many skaters the ranking must then show. */
  count: number;
}

/** Null when the skaters cannot give a thin list above `aboveGp` games (the compared player's GP, who must stay outside it). */
export function thinRankingFilter(skaters: readonly ThinSkater[], aboveGp: number): ThinFilter | null {
  const fits = (n: number) => n >= THIN_MIN && n <= THIN_MAX;
  const at = (gp: number) => skaters.filter((x) => x.gamesPlayed >= gp);
  const gps = [...new Set(skaters.map((x) => x.gamesPlayed))].filter((g) => g > aboveGp).sort((a, b) => a - b);
  const alone = gps.find((g) => fits(at(g).length));
  if (alone !== undefined) return { minGp: alone, minToi: null, count: at(alone).length };
  const minGp = gps.filter((g) => at(g).length > THIN_MAX).at(-1);
  if (minGp === undefined) return null;
  const toi = at(minGp).flatMap((x) => (x.toiPerGame === null ? [] : [Math.round((x.toiPerGame / 60) * 100) / 100]));
  for (const minToi of [...new Set(toi)].sort((a, b) => a - b)) {
    const count = toi.filter((t) => t >= minToi).length;
    if (fits(count)) return { minGp, minToi, count };
  }
  return null;
}
