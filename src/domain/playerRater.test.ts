import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { parsePlayerRater } from '../data/load.ts';
import { validatePlayerRater } from '../data/validate.ts';
import { raterNotes } from '../ui/usePlayerRater.ts';
import { GOALIE_PRIOR_GAMES, PACE_MIN_GP, periodFromFile, rateLeague, ratePeriod, type GoalieTotals, type RaterPeriod, type SkaterTotals } from './playerRater.ts';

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
  it('a missing number leaves only that player out of the category; mostly missing makes it unavailable (e.g. faceoffs in a rolling window)', () => {
    const p: RaterPeriod = { skaters: { a: sk({ fow: null, g: 3 }), b: sk({ fow: 5, g: 1 }), c: sk({ fow: 9, g: 0 }), d: sk({ fow: 1, g: 2 }) }, goalies: {} };
    const r = ratePeriod(p, { skater: ['fow', 'g'], goalie: [] });
    expect(r.unavailable).toEqual([]);
    expect(r.byId.get('a')!.cats.fow).toBeUndefined();
    expect(r.byId.get('b')!.cats.fow).toBeCloseTo(z([5, 9, 1], 5), 10);
    const rolling: RaterPeriod = { skaters: { a: sk({ fow: null, g: 3 }), b: sk({ fow: null, g: 1 }), c: sk({ fow: 2, g: 0 }) }, goalies: {} };
    const rr = ratePeriod(rolling, { skater: ['fow', 'g'], goalie: [] });
    expect(rr.unavailable).toEqual(['fow']);
    expect(rr.byId.get('c')!.total).toBeCloseTo(rr.byId.get('c')!.cats.g!, 10);
  });
  it('rolling periods pool every season player, counting 0 for one who did not play, but rate only those who played', () => {
    const season: RaterPeriod = { skaters: { a: sk({ pts: 20 }), b: sk({ pts: 10 }), idle: sk({ pts: 15 }) }, goalies: { g1: gl({}), g2: gl({}) } };
    const week: RaterPeriod = { skaters: { a: sk({ gp: 3, pts: 4, toi: 3 * 1200 }), b: sk({ gp: 3, pts: 1, toi: 3 * 900 }) }, goalies: { g1: gl({ gp: 2, w: 2 }) } };
    const r = ratePeriod(week, { skater: ['pts', 'atoi'], goalie: ['w'] }, { seasonPool: season });
    expect(r.pools).toEqual({ skaters: 3, goalies: 2 });
    expect(r.byId.has('idle')).toBe(false);
    expect(r.byId.get('a')!.cats.pts).toBeCloseTo(z([4, 1, 0], 4), 10);
    // ATOI is a per-game rate: only players with games in the period set its scale.
    const lg = (3 * 1200 + 3 * 900) / 6 / 60;
    expect(r.byId.get('a')!.cats.atoi).toBeCloseTo((20 - lg) / Math.sqrt(((20 - lg) ** 2 + (15 - lg) ** 2) / 2), 10);
    expect(r.byId.get('g1')!.cats.w).toBeCloseTo(z([2, 0], 2) * Math.sqrt(3 / 2), 10);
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

describe('ratePeriod: categories added 2026-11-29', () => {
  const period: RaterPeriod = {
    skaters: {
      a: sk({ ppp: 6, ppg: 2, shp: 2, shg: 1, gwg: 3, hat: 1, fow: 100, fol: 80 }),
      b: sk({ ppp: 2, ppg: 2, shp: 0, shg: 0, gwg: 0, hat: 0, fow: 10, fol: 30 }),
      c: sk({ ppp: 1, ppg: 0, shp: 1, shg: 0, gwg: 1, hat: 0, fow: 0, fol: 0 }),
    },
    goalies: {},
  };
  it('derives PPA, SHA, STPG and STPA and scores them independently of PPP, SHP and STP', () => {
    const r = ratePeriod(period, { skater: ['ppa', 'sha', 'stpg', 'stpa', 'ppg', 'shg', 'gwg', 'hat'], goalie: [] });
    const a = r.byId.get('a')!.cats;
    expect(a.ppa).toBeCloseTo(z([4, 0, 1], 4), 10);
    expect(a.sha).toBeCloseTo(z([1, 0, 1], 1), 10);
    expect(a.stpg).toBeCloseTo(z([3, 2, 0], 3), 10);
    expect(a.stpa).toBeCloseTo(z([5, 0, 2], 5), 10);
    expect(a.gwg).toBeCloseTo(z([3, 0, 1], 3), 10);
    expect(a.hat).toBeCloseTo(z([1, 0, 0], 1), 10);
    expect(Object.keys(a)).toHaveLength(8);
  });
  it('faceoffs lost is a fewer-is-better category: the fewest losses rate highest', () => {
    const r = ratePeriod(period, { skater: ['fol'], goalie: [] });
    expect(r.byId.get('c')!.cats.fol).toBeGreaterThan(r.byId.get('a')!.cats.fol!);
    expect(r.byId.get('a')!.cats.fol).toBeCloseTo(z([-80, -30, 0], -80), 10);
  });
  it('a category missing from older inputs (no PPG field) is reported, not silently zero', () => {
    const noPpg: RaterPeriod = { skaters: { a: sk({ ppg: undefined }), b: sk({ ppg: undefined }) }, goalies: {} };
    expect(ratePeriod(noPpg, { skater: ['ppg', 'ppa', 'g'], goalie: [] }).unavailable).toEqual(['ppg', 'ppa']);
  });
  it('goalie losses, OT losses and goals against are fewer-is-better; games started counts up', () => {
    const goalies = { x: gl({ gs: 20, l: 3, otl: 1, ga: 40 }), y: gl({ gs: 10, l: 8, otl: 3, ga: 30 }) };
    const r = ratePeriod({ skaters: { s: sk({}) }, goalies }, { skater: [], goalie: ['gs', 'l', 'otl', 'ga'] });
    const x = r.byId.get('x')!.cats, y = r.byId.get('y')!.cats;
    expect(x.gs!).toBeGreaterThan(y.gs!);
    expect(x.l!).toBeGreaterThan(y.l!);
    expect(x.otl!).toBeGreaterThan(y.otl!);
    expect(x.ga!).toBeLessThan(y.ga!); // more goals against (with more games) rates lower, as ESPN's reverse category does
  });
});

describe('availability with the season-wide pool and the published file', () => {
  it('a category missing for most players who played is unavailable, however many idle players are zero-filled', () => {
    const season: RaterPeriod = { skaters: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, sk({})])), goalies: {} };
    const week: RaterPeriod = { skaters: Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`p${i}`, sk({ gp: 2, fow: null })])), goalies: {} };
    expect(ratePeriod(week, { skater: ['fow'], goalie: [] }, { seasonPool: season }).unavailable).toEqual(['fow']);
  });
  it('reads a version-1 file (13/8 values) end to end: newer categories are reported unavailable, never zero', () => {
    const v1: PlayerRaterFile = {
      version: 1, season: '20262027', generatedAt: '2026-11-29T00:00:00Z', gamesThrough: '2026-11-27',
      periods: { d30: null, d15: null, d7: { from: '2026-11-21', to: '2026-11-27' }, seasonFetchedAt: '' },
      skaters: { 'nhl-1': { pos: 'F', s: [20, 10, 12, 22, 6, 1, 60, 15, 9, 8, 3, 150, 22000], d7: [3, 1, 2, 3, 1, 0, 8, 2, 1, 0, 1, null, 3300] }, 'nhl-2': { pos: 'D', s: [18, 2, 10, 12, 4, 0, 30, 20, 30, 4, -1, 0, 25000] } },
      goalies: { 'nhl-50': { s: [15, 15, 9, 400, 440, 40, 54000, 2] } },
    };
    expect(validatePlayerRater(v1, { season: '20262027' }).errors).toEqual([]);
    expect(parsePlayerRater(v1, '20262027')).toBe(v1);
    expect(periodFromFile(v1, 's').skaters['nhl-1']).toMatchObject({ ppg: null, hat: null, fow: 150 });
    const r = rateLeague(v1, { skater: ['pts', 'ppg', 'hat'], goalie: ['w', 'l'] });
    expect(r.unavailable.s).toEqual(['ppg', 'hat', 'l']);
    expect(r.byId.get('nhl-1')!.pr).toBeCloseTo(z([22, 12], 22), 10);
    expect(r.byId.get('nhl-1')!.pace).not.toBeNull();
    expect(r.byId.get('nhl-2')!.pr7).toBeNull(); // no games in the period
    expect(raterNotes(r)[0]).toMatch(/PR leaves out PPG, HAT, L/);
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
  it('rates GAA and SV% as shrunk, √volume-weighted gaps to the league rate, so one great game is not elite (and no minutes is not NaN)', () => {
    const r = ratePeriod(period, { skater: [], goalie: ['gaa', 'svpct'] });
    const lgGaa = 120 / 48; // all GA / all hours
    const ev = (ga: number, h: number) => (lgGaa - (ga + lgGaa * GOALIE_PRIOR_GAMES) / (h + GOALIE_PRIOR_GAMES)) * Math.sqrt(h);
    const vals = { ace: ev(40, 20), mid: ev(40, 15), one: ev(0, 1), low: ev(40, 12) };
    expect(r.byId.get('ace')!.cats.gaa).toBeCloseTo(z(Object.values(vals), vals.ace) * 2, 10);
    // 0.00 GAA and 1.000 SV% in one game still rate below a workhorse with a good season.
    expect(r.byId.get('one')!.cats.gaa!).toBeLessThan(r.byId.get('ace')!.cats.gaa!);
    expect(r.byId.get('one')!.cats.svpct!).toBeLessThan(r.byId.get('ace')!.cats.svpct!);
    const blank = ratePeriod({ skaters, goalies: { ...goalies, none: gl({ gp: 1, w: 0, sv: 0, sa: 0, ga: 0, toi: 0 }) } }, { skater: [], goalie: ['gaa', 'svpct'] });
    expect(Number.isFinite(blank.byId.get('none')!.total)).toBe(true);
  });
  it('goalies get nothing for skater categories and skaters nothing for goalie categories', () => {
    const r = ratePeriod(period, { skater: ['g', 'def'], goalie: ['w', 'so'] });
    expect(Object.keys(r.byId.get('ace')!.cats).sort()).toEqual(['so', 'w']);
    expect(Object.keys(r.byId.get('s3')!.cats).sort()).toEqual(['def', 'g']);
  });
});

describe('ratePeriod with the recommended default categories (2026-11-30)', () => {
  it('rates on exactly the selected 7 skater and 4 goalie categories and nothing else', () => {
    const period: RaterPeriod = {
      skaters: { a: sk({ g: 10, a: 20, pts: 30, ppp: 8, shp: 1, sog: 90, hit: 40, blk: 20, pim: 9 }), b: sk({ g: 2, a: 3, pts: 5, ppp: 1, sog: 40, hit: 10, blk: 30, pim: 40 }), c: sk({ g: 5, a: 5, pts: 10, ppp: 3, sog: 60, hit: 25, blk: 12, pim: 2 }) },
      goalies: { x: gl({ w: 8, ga: 20, so: 2 }), y: gl({ w: 3, ga: 35, so: 0 }) },
    };
    const r = ratePeriod(period, { skater: ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'], goalie: ['w', 'gaa', 'svpct', 'so'] });
    expect(Object.keys(r.byId.get('a')!.cats).sort()).toEqual(['a', 'blk', 'g', 'hit', 'ppp', 'shp', 'sog']);
    expect(Object.keys(r.byId.get('x')!.cats).sort()).toEqual(['gaa', 'so', 'svpct', 'w']);
    // Points and PIM are not selected, so they add nothing: a's total is the sum of the seven.
    const a = r.byId.get('a')!;
    expect(a.total).toBeCloseTo(Object.values(a.cats).reduce((s, v) => s + (v ?? 0), 0), 10);
  });
});

describe('rolling pace ratings (PR7, PR15, PR30 normalized; 2026-11-30)', () => {
  // Season: a 1.0 and b 2.0 points per game set the pace scale (10+ GP); c has 9 GP, so it is rated but doesn't set it.
  const season: RaterPeriod = {
    skaters: { a: sk({ gp: 20, pts: 20 }), b: sk({ gp: 10, pts: 20 }), c: sk({ gp: PACE_MIN_GP - 1, pts: 27 }) },
    goalies: { g1: gl({}) },
  };
  const week: RaterPeriod = {
    skaters: { a: sk({ gp: 2, pts: 4 }), c: sk({ gp: 1, pts: 1 }) }, // a 2.0 per game; c 1.0; b has no game in the window
    goalies: { g1: gl({ gp: 2 }) },
  };
  const cats = { skater: ['pts'] as const, goalie: ['w'] as const };

  it('rates the window\'s per-game rates on the season pace scale, for every skater with a game in the window', () => {
    const r = ratePeriod(week, { skater: ['pts'], goalie: ['w'] }, { perGame: true, scale: season });
    const seasonRates = [1, 2]; // per game, skaters with PACE_MIN_GP+ season games only (c is excluded)
    expect(r.pools.skaters).toBe(2);
    expect(r.byId.get('a')!.cats.pts).toBeCloseTo(z(seasonRates, 2), 10);
    expect(r.byId.get('c')!.cats.pts).toBeCloseTo(z(seasonRates, 1), 10);
    expect(r.byId.has('b')).toBe(false); // no game in the window
    expect(r.byId.has('g1')).toBe(false); // goalies have no pace rating
  });
  it('is not the regular rating relabelled: it reads per game on a different scale', () => {
    const normalized = ratePeriod(week, { skater: ['pts'], goalie: [] }, { perGame: true, scale: season }).byId.get('a')!.total;
    const regular = ratePeriod(week, { skater: ['pts'], goalie: [] }, { seasonPool: season }).byId.get('a')!.total;
    expect(normalized).not.toBeCloseTo(regular, 3);
  });
  it('a player\'s pace does not depend on how many games the window holds, only on his rate', () => {
    const one: RaterPeriod = { skaters: { a: sk({ gp: 1, pts: 2 }) }, goalies: {} };
    const four: RaterPeriod = { skaters: { a: sk({ gp: 4, pts: 8 }) }, goalies: {} };
    const x = ratePeriod(one, { skater: ['pts'], goalie: [] }, { perGame: true, scale: season }).byId.get('a')!.total;
    const y = ratePeriod(four, { skater: ['pts'], goalie: [] }, { perGame: true, scale: season }).byId.get('a')!.total;
    expect(x).toBeCloseTo(y, 10);
  });
  it('a category missing for most players in the window is left out of the window\'s pace too', () => {
    const noFow: RaterPeriod = { skaters: { a: sk({ gp: 2, fow: null }), c: sk({ gp: 1, fow: null }) }, goalies: {} };
    const r = ratePeriod(noFow, { skater: ['fow'], goalie: [] }, { perGame: true, scale: season });
    expect(r.unavailable).toEqual(['fow']);
  });
  it('rateLeague adds pace7 / pace15 / pace30 from the published window totals; the existing values are unchanged', () => {
    const row = (gp: number, pts: number) => [gp, 0, pts, pts, 0, 0, 0, 0, 0, 0, 0, 0, gp * 900, 0, 0, 0, 0, 0] as PlayerRaterFile['skaters'][string]['s'];
    const file: PlayerRaterFile = {
      version: 2, season: '20262027', generatedAt: '2026-11-30T00:00:00Z', gamesThrough: '2026-11-29',
      periods: { d30: { from: '2026-10-31', to: '2026-11-29' }, d15: { from: '2026-11-15', to: '2026-11-29' }, d7: { from: '2026-11-23', to: '2026-11-29' }, seasonFetchedAt: '' },
      skaters: {
        'nhl-1': { pos: 'F', s: row(20, 20), d30: row(12, 12), d15: row(6, 12), d7: row(2, 4) },
        'nhl-2': { pos: 'D', s: row(10, 20), d30: row(10, 20), d15: row(5, 5) },
        'nhl-3': { pos: 'F', s: row(9, 27), d7: row(1, 1) },
      },
      goalies: { 'nhl-50': { s: [15, 15, 9, 400, 440, 40, 54000, 2], d7: [2, 2, 1, 50, 55, 5, 7200, 0] } },
    };
    const r = rateLeague(file, { skater: ['pts'], goalie: ['w'] });
    const a = r.byId.get('nhl-1')!;
    expect(a.pace7).toBeCloseTo(z([1, 2], 2), 10); // 4 points in 2 games on the season scale
    expect(a.pace15).toBeCloseTo(z([1, 2], 2), 10);
    expect(a.pace30).toBeCloseTo(z([1, 2], 1), 10);
    expect(a.pace).toBeCloseTo(z([1, 2], 1), 10);
    expect(a.pr7).not.toBeCloseTo(a.pace7!, 3);
    expect(r.byId.get('nhl-2')!.pace7).toBeNull(); // no games in the window
    expect(r.byId.get('nhl-3')!.pace7).toBeCloseTo(z([1, 2], 1), 10); // 9 season games: rated, but not setting the scale
    expect(r.byId.get('nhl-3')!.pace30).toBeNull();
    const g = r.byId.get('nhl-50')!;
    expect([g.pace, g.pace7, g.pace15, g.pace30]).toEqual([null, null, null, null]);
    expect(g.pr7).not.toBeNull(); // the goalie's regular ratings are unchanged
    // the regular ratings are exactly what they were
    expect(a.pr).toBeCloseTo(z([20, 20, 27], 20), 10);
    expect(cats.skater).toEqual(['pts']);
  });
});

describe('a skater at the window maximum (the Kirill Kaprizov PR7 case, 2026-12-01)', () => {
  // Kaprizov played 4 games in the 7-day window, the most any skater did, so his per-game amounts x 4 are exactly his totals.
  // His normalized PR7 still differs from his regular PR7: both are z-scores, and the two ratings are scored against different
  // distributions (7-day totals of everyone who played this season, idle skaters counting 0, versus the season's per-game rates
  // of skaters with 10+ games). No games-played benchmark is involved in either, so no benchmark could make them match.
  const season: RaterPeriod = {
    skaters: {
      k: sk({ gp: 20, pts: 30 }), // the max-GP skater of the window: 1.5 per game
      a: sk({ gp: 20, pts: 10 }), b: sk({ gp: 20, pts: 20 }), c: sk({ gp: 20, pts: 40 }), d: sk({ gp: 20, pts: 50 }),
      idle: sk({ gp: 15, pts: 15 }), // played this season, not in the window: counts 0 in the regular pool
    },
    goalies: {},
  };
  const week: RaterPeriod = {
    skaters: { k: sk({ gp: 4, pts: 6 }), a: sk({ gp: 3, pts: 1 }), b: sk({ gp: 3, pts: 3 }), c: sk({ gp: 2, pts: 4 }), d: sk({ gp: 1, pts: 2 }) },
    goalies: {},
  };
  const cats = { skater: ['pts'] as const, goalie: [] as const };
  const regular = (p: RaterPeriod) => ratePeriod(p, { skater: ['pts'], goalie: [] }, { seasonPool: season }).byId;
  const pace = (p: RaterPeriod) => ratePeriod(p, { skater: ['pts'], goalie: [] }, { perGame: true, scale: season }).byId;

  it('his normalized inputs equal his regular inputs: per game x the window maximum is his totals', () => {
    const k = week.skaters.k!;
    expect((k.pts! / k.gp) * 4).toBe(k.pts);
    expect(Math.max(...Object.values(week.skaters).map((s) => s.gp))).toBe(k.gp);
  });
  it('each rating is the z-score of his input on its own distribution, and the two differ', () => {
    const windowTotals = [6, 1, 3, 4, 2, 0]; // everyone who played this season: idle counts 0
    const seasonRates = [30, 10, 20, 40, 50].map((p) => p / 20); // per game, skaters with 10+ season GP (idle has 15 GP: included)
    const withIdle = [...seasonRates, 15 / 15];
    expect(regular(week).get('k')!.cats.pts).toBeCloseTo(z(windowTotals, 6), 10);
    expect(pace(week).get('k')!.cats.pts).toBeCloseTo(z(withIdle, 6 / 4), 10);
    expect(Math.abs(regular(week).get('k')!.total - pace(week).get('k')!.total)).toBeGreaterThan(0.1);
  });
  it('the two ratings coincide exactly when the two distributions coincide (nothing else separates them)', () => {
    // Everyone plays 4 games in the window at exactly his season per-game rate, so window totals = per-game x 4 for the whole pool.
    const s: RaterPeriod = { skaters: { a: sk({ gp: 20, pts: 20 }), b: sk({ gp: 20, pts: 40 }), c: sk({ gp: 20, pts: 60 }), d: sk({ gp: 20, pts: 80 }) }, goalies: {} };
    const w: RaterPeriod = { skaters: { a: sk({ gp: 4, pts: 4 }), b: sk({ gp: 4, pts: 8 }), c: sk({ gp: 4, pts: 12 }), d: sk({ gp: 4, pts: 16 }) }, goalies: {} };
    const reg = ratePeriod(w, { skater: ['pts'], goalie: [] }, { seasonPool: s }).byId;
    const pc = ratePeriod(w, { skater: ['pts'], goalie: [] }, { perGame: true, scale: s }).byId;
    for (const id of ['a', 'b', 'c', 'd']) expect(pc.get(id)!.total).toBeCloseTo(reg.get(id)!.total, 10);
    // Add one idle skater (nothing else changes for the normalized rating) and the regular rating moves while the normalized one does not.
    const s2: RaterPeriod = { skaters: { ...s.skaters, idle: sk({ gp: 20, pts: 20 }) }, goalies: {} };
    const reg2 = ratePeriod(w, { skater: ['pts'], goalie: [] }, { seasonPool: s2 }).byId;
    expect(reg2.get('d')!.total).not.toBeCloseTo(reg.get('d')!.total, 3);
  });
  it('there is no games-played benchmark: the same rate over 1, 2 or 4 games rates the same', () => {
    const w: RaterPeriod = { skaters: { one: sk({ gp: 1, pts: 2 }), two: sk({ gp: 2, pts: 4 }), four: sk({ gp: 4, pts: 8 }) }, goalies: {} };
    const r = pace(w);
    expect(r.get('one')!.total).toBeCloseTo(r.get('four')!.total, 10);
    expect(r.get('two')!.total).toBeCloseTo(r.get('four')!.total, 10);
    expect(cats.skater).toEqual(['pts']);
  });
});
