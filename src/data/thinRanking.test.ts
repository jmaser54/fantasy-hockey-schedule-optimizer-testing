import { describe, expect, it } from 'vitest';
import { THIN_MAX, THIN_MIN, thinRankingFilter, type ThinSkater } from '../../scripts/thinRanking.ts';

/** `n` skaters with `gp` games and distinct ice times. Fixtures only: the outcome must not depend on the published snapshot. */
const group = (n: number, gp: number, toi = 900): ThinSkater[] => Array.from({ length: n }, (_, i) => ({ gamesPlayed: gp, toiPerGame: toi + i * 7 }));
const shown = (s: readonly ThinSkater[], f: { minGp: number; minToi: number | null }) =>
  s.filter((x) => x.gamesPlayed >= f.minGp && (f.minToi === null || (x.toiPerGame !== null && Math.round((x.toiPerGame / 60) * 100) / 100 >= f.minToi))).length;

describe('thinRankingFilter: the smoke test\'s thin Player Rankings list', () => {
  it('Min GP alone when it leaves few enough skaters (2026-12-20: 15 at 39 GP, 67 at 38+)', () => {
    expect(thinRankingFilter([...group(15, 39), ...group(52, 38), ...group(5, 3)], 3)).toEqual({ minGp: 39, minToi: null, count: 15 });
  });
  it('35 skaters tied at the highest GP (2026-12-21, Refresh run 51017154007): still a Min GP, narrowed by ice time', () => {
    const s = [...group(35, 39), ...group(52, 38), ...group(5, 3)];
    const f = thinRankingFilter(s, 3)!;
    expect(f).toMatchObject({ minGp: 39, count: THIN_MAX });
    expect(f.minToi).not.toBeNull();
    expect(shown(s, f)).toBe(f.count);
  });
  it('one or two skaters ahead of a large tie are not a list: the tie is narrowed instead', () => {
    const s = [...group(1, 41), ...group(60, 39), ...group(100, 38)];
    const f = thinRankingFilter(s, 3)!;
    expect(f.minGp).toBe(39);
    expect(f.count).toBeGreaterThanOrEqual(THIN_MIN);
    expect(f.count).toBeLessThanOrEqual(THIN_MAX);
    expect(shown(s, f)).toBe(f.count);
  });
  it('the compared player stays outside the list, and data that cannot give one is reported, not worked around', () => {
    expect(thinRankingFilter(group(20, 3), 3)).toBeNull(); // nobody above his GP
    expect(thinRankingFilter([], 0)).toBeNull();
    expect(thinRankingFilter(Array.from({ length: 40 }, () => ({ gamesPlayed: 39, toiPerGame: null })), 3)).toBeNull(); // no ice times
  });
});
