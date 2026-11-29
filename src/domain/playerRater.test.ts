import { describe, expect, it } from 'vitest';
import { GOALIE_PRIOR_GAMES, PACE_MIN_GP, ratePeriod, type GoalieTotals, type RaterPeriod, type SkaterTotals } from './playerRater.ts';

const sk = (o: Partial<SkaterTotals>): SkaterTotals => ({ pos: 'F', gp: 20, g: 0, a: 0, pts: 0, ppp: 0, shp: 0, sog: 0, hit: 0, blk: 0, pim: 0, pm: 0, fow: 0, toi: 20 * 900, ...o });
const gl = (o: Partial<GoalieTotals>): GoalieTotals => ({ gp: 10, w: 5, sv: 250, sa: 275, ga: 25, toi: 10 * 3600, so: 0, ...o });
const z = (vals: number[], x: number) => {
  const m = vals.reduce((a, v) => a + v, 0) / vals.length;
  return (x - m) / Math.sqrt(vals.reduce((a, v) => a + (v - m) ** 2, 0) / vals.length);
};

describe('ratePeriod: skaters', () => {
  const period: RaterPeriod = {
    skaters: {
      a: sk({ g: 10, a: 20, pts: 30, ppp: 8, shp: 1 }),
      b: sk({ g: 5, a: 5, pts: 10, ppp: 2, shp: 0, pos: 'D' }),
      c: sk({ g: 0, a: 2, pts: 2, ppp: 0, shp: 0, pos: 'D' }),
      d: sk({ g: 1, a: 1, pts: 2, ppp: 0, shp: 0 }),
      bench: sk({ gp: 0 }),
    },
    goalies: {},
  };
  it('scores each category as a z-score over skaters who played (population SD)', () => {
    const r = ratePeriod(period, { skater: ['pts'], goalie: [] });
    expect(r.byId.get('a')!.cats.pts).toBeCloseTo(z([30, 10, 2, 2], 30), 10);
    expect(r.byId.has('bench')).toBe(false);
    expect(r.pools.skaters).toBe(4);
  });
  it('DEF counts forwards as 0 (all forwards share the same below-average value); STP is PPP + SHP', () => {
    const r = ratePeriod(period, { skater: ['def', 'stp'], goalie: [] });
    expect(r.byId.get('a')!.cats.def).toBeCloseTo(z([0, 10, 2, 0], 0), 10);
    expect(r.byId.get('a')!.cats.def).toBe(r.byId.get('d')!.cats.def);
    expect(r.byId.get('b')!.cats.def).toBeCloseTo(z([0, 10, 2, 0], 10), 10);
    expect(r.byId.get('a')!.cats.stp).toBeCloseTo(z([9, 2, 0, 0], 9), 10);
  });
  it('the total is the sum over the selected categories only', () => {
    const one = ratePeriod(period, { skater: ['g'], goalie: [] }).byId.get('a')!;
    const two = ratePeriod(period, { skater: ['g', 'a'], goalie: [] }).byId.get('a')!;
    expect(one.total).toBeCloseTo(one.cats.g!, 10);
    expect(two.total).toBeCloseTo(two.cats.g! + two.cats.a!, 10);
    expect(Object.keys(two.cats).sort()).toEqual(['a', 'g']);
  });
  it('ATOI is centered on the league ATOI (all time / all games) with the RMS distance from it', () => {
    const p: RaterPeriod = { skaters: { x: sk({ gp: 30, toi: 30 * 1200 }), y: sk({ gp: 10, toi: 10 * 600 }) }, goalies: {} };
    const r = ratePeriod(p, { skater: ['atoi'], goalie: [] });
    const lg = (30 * 1200 + 10 * 600) / 40 / 60; // 17.5 minutes
    const spread = Math.sqrt(((20 - lg) ** 2 + (10 - lg) ** 2) / 2);
    expect(r.byId.get('x')!.cats.atoi).toBeCloseTo((20 - lg) / spread, 10);
    expect(r.byId.get('y')!.cats.atoi).toBeCloseTo((10 - lg) / spread, 10);
  });
  it('a category missing for any pooled player counts 0 for everyone and is reported (e.g. faceoffs in a rolling window)', () => {
    const p: RaterPeriod = { skaters: { a: sk({ fow: null, g: 3 }), b: sk({ fow: 5, g: 1 }) }, goalies: {} };
    const r = ratePeriod(p, { skater: ['fow', 'g'], goalie: [] });
    expect(r.unavailable).toEqual(['fow']);
    expect(r.byId.get('b')!.cats.fow).toBeUndefined();
    expect(r.byId.get('b')!.total).toBeCloseTo(r.byId.get('b')!.cats.g!, 10);
  });
  it('pace rating uses per-game amounts, pooled over skaters with enough games, and rates everyone', () => {
    const p: RaterPeriod = {
      skaters: { full: sk({ gp: 20, pts: 20 }), half: sk({ gp: 10, pts: 20 }), short: sk({ gp: PACE_MIN_GP - 1, pts: 9 }) },
      goalies: { g1: gl({}) },
    };
    const r = ratePeriod(p, { skater: ['pts'], goalie: ['w'] }, { perGame: true });
    expect(r.pools.skaters).toBe(2);
    expect(r.byId.get('half')!.cats.pts).toBeCloseTo(z([1, 2], 2), 10);
    expect(r.byId.get('short')!.cats.pts).toBeCloseTo(z([1, 2], 1), 10);
    expect(r.byId.has('g1')).toBe(false);
  });
});

describe('ratePeriod: goalies', () => {
  const skaters = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`s${i}`, sk({ g: i })]));
  const goalies = {
    ace: gl({ gp: 20, w: 14, sv: 560, sa: 600, ga: 40, toi: 20 * 3600, so: 2 }),
    mid: gl({ gp: 15, w: 7, sv: 380, sa: 420, ga: 40, toi: 15 * 3600, so: 0 }),
    one: gl({ gp: 1, w: 1, sv: 30, sa: 30, ga: 0, toi: 3600, so: 1 }),
    low: gl({ gp: 12, w: 3, sv: 280, sa: 320, ga: 40, toi: 12 * 3600, so: 0 }),
  };
  const period: RaterPeriod = { skaters, goalies };
  it('scales goalie categories by √(skaters ÷ goalies) so each category carries equal total weight', () => {
    const r = ratePeriod(period, { skater: ['g'], goalie: ['w'] });
    expect(r.goalieScale).toBeCloseTo(Math.sqrt(16 / 4), 10);
    expect(r.byId.get('ace')!.cats.w).toBeCloseTo(z([14, 7, 1, 3], 14) * 2, 10);
    const sumSq = (kind: 'g' | 'w') => [...r.byId.values()].reduce((a, p) => a + (p.cats[kind] ?? 0) ** 2, 0);
    expect(sumSq('w')).toBeCloseTo(sumSq('g'), 8);
  });
  it('rates GAA and SV% as shrunk, √volume-weighted gaps to the league rate, so one great game is not elite', () => {
    const r = ratePeriod(period, { skater: [], goalie: ['gaa', 'svpct'] });
    const lgGaa = 120 / 48; // all GA / all hours
    const ev = (ga: number, h: number) => (lgGaa - (ga + lgGaa * GOALIE_PRIOR_GAMES) / (h + GOALIE_PRIOR_GAMES)) * Math.sqrt(h);
    const vals = { ace: ev(40, 20), mid: ev(40, 15), one: ev(0, 1), low: ev(40, 12) };
    expect(r.byId.get('ace')!.cats.gaa).toBeCloseTo(z(Object.values(vals), vals.ace) * 2, 10);
    // 0.00 GAA and 1.000 SV% in one game still rate below a workhorse with a good season.
    expect(r.byId.get('one')!.cats.gaa!).toBeLessThan(r.byId.get('ace')!.cats.gaa!);
    expect(r.byId.get('one')!.cats.svpct!).toBeLessThan(r.byId.get('ace')!.cats.svpct!);
  });
  it('goalies get nothing for skater categories and skaters nothing for goalie categories', () => {
    const r = ratePeriod(period, { skater: ['g', 'def'], goalie: ['w', 'so'] });
    expect(Object.keys(r.byId.get('ace')!.cats).sort()).toEqual(['so', 'w']);
    expect(Object.keys(r.byId.get('s3')!.cats).sort()).toEqual(['def', 'g']);
  });
});
