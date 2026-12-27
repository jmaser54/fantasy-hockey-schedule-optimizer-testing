import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { parsePlayerRater } from '../data/load.ts';
import { validatePlayerRater } from '../data/validate.ts';
import { raterNotes } from '../ui/usePlayerRater.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES } from './scoring.ts';
import { periodFromFile, rateLeague, ratePeriod, type GoalieTotals, type RaterPeriod, type SkaterTotals } from './playerRater.ts';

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
  it('rolling periods compare only the players who played in the period; the goalie factor stays the season one', () => {
    const season: RaterPeriod = { skaters: { a: sk({ pts: 20 }), b: sk({ pts: 10 }), idle: sk({ pts: 15 }) }, goalies: { g1: gl({}), g2: gl({}) } };
    const week: RaterPeriod = { skaters: { a: sk({ gp: 3, pts: 4, toi: 3 * 1200 }), b: sk({ gp: 3, pts: 1, toi: 3 * 900 }) }, goalies: { g1: gl({ gp: 2, w: 2 }), g3: gl({ gp: 1, w: 0 }) } };
    const r = ratePeriod(week, { skater: ['pts', 'atoi'], goalie: ['w'] }, { season });
    expect(r.pools).toEqual({ skaters: 2, goalies: 2 });
    expect(r.byId.has('idle')).toBe(false);
    expect(r.byId.get('a')!.cats.pts).toBeCloseTo(z([4, 1], 4), 10);
    const lg = (3 * 1200 + 3 * 900) / 6 / 60;
    expect(r.byId.get('a')!.cats.atoi).toBeCloseTo((20 - lg) / Math.sqrt(((20 - lg) ** 2 + (15 - lg) ** 2) / 2), 10);
    // 3 skaters and 2 goalies played this season: √(3 ÷ 2), not the window's √(2 ÷ 2).
    expect(r.byId.get('g1')!.cats.w).toBeCloseTo(z([2, 0], 2) * Math.sqrt(3 / 2), 10);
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
  it('a category missing for most players who played in the window is unavailable, whatever the season says', () => {
    const season: RaterPeriod = { skaters: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, sk({})])), goalies: {} };
    const week: RaterPeriod = { skaters: Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`p${i}`, sk({ gp: 2, fow: null })])), goalies: {} };
    expect(ratePeriod(week, { skater: ['fow'], goalie: [] }, { season }).unavailable).toEqual(['fow']);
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
    expect(r.byId.get('nhl-1')!.norm).not.toBeNull();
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
  it('rates GAA and SV% as gaps to the league rate × volume ÷ (volume + average volume), centered on the league rate', () => {
    const r = ratePeriod(period, { skater: [], goalie: ['gaa', 'svpct'] });
    const lgGaa = 120 / 48; // all GA / all hours
    const meanHours = 48 / 4;
    const ev = (ga: number, h: number) => (lgGaa - ga / h) * (h / (h + meanHours));
    const vals = { ace: ev(40, 20), mid: ev(40, 15), one: ev(0, 1), low: ev(40, 12) };
    const rms = Math.sqrt(Object.values(vals).reduce((a, v) => a + v * v, 0) / 4); // from 0, not from the mean score
    expect(r.byId.get('ace')!.cats.gaa).toBeCloseTo((vals.ace / rms) * 2, 10);
    // 0.00 GAA and 1.000 SV% in one game still rate below a workhorse with a good season.
    expect(r.byId.get('one')!.cats.gaa!).toBeLessThan(r.byId.get('ace')!.cats.gaa!);
    expect(r.byId.get('one')!.cats.svpct!).toBeLessThan(r.byId.get('ace')!.cats.svpct!);
    const blank = ratePeriod({ skaters, goalies: { ...goalies, none: gl({ gp: 1, w: 0, sv: 0, sa: 0, ga: 0, toi: 0 }) } }, { skater: [], goalie: ['gaa', 'svpct'] });
    expect(blank.byId.get('none')!.total).toBe(0); // no minutes: neither good nor bad
  });
  it('goalies get nothing for skater categories and skaters nothing for goalie categories', () => {
    const r = ratePeriod(period, { skater: ['g', 'def'], goalie: ['w', 'so'] });
    expect(Object.keys(r.byId.get('ace')!.cats).sort()).toEqual(['so', 'w']);
    expect(Object.keys(r.byId.get('s3')!.cats).sort()).toEqual(['def', 'g']);
  });
});

// A selected category must never be left out silently (2026-12-27): a rating short of one category ranks players plausibly but wrongly, and nothing on the page looks broken.
describe('every selectable category counts in the rating', () => {
  const full = { g: 9, a: 12, pts: 21, ppp: 7, shp: 2, sog: 80, hit: 30, blk: 15, pim: 12, pm: 4, fow: 100, ppg: 3, shg: 1, gwg: 2, fol: 60, hat: 1 };
  const period: RaterPeriod = {
    skaters: {
      a: sk({ ...full, pos: 'D', toi: 20 * 1200 }),
      b: sk({ g: 2, a: 3, pts: 5, ppp: 1, sog: 30, hit: 9, blk: 4, pim: 2, pm: -3, fow: 10, ppg: 0, shg: 0, gwg: 0, fol: 20, hat: 0 }),
    },
    goalies: { x: gl({ w: 8, sv: 300, sa: 320, ga: 20, so: 2, gs: 10, l: 1, otl: 1 }), y: gl({ w: 2, sv: 200, sa: 235, ga: 35, so: 0, gs: 6, l: 5, otl: 0 }) },
  };
  it.each(SKATER_CATEGORIES.map((c) => c.id))('skater category %s adds its own value to the total', (cat) => {
    const without = ratePeriod(period, { skater: cat === 'g' ? [] : ['g'], goalie: [] });
    const withIt = ratePeriod(period, { skater: cat === 'g' ? ['g'] : ['g', cat], goalie: [] });
    expect(withIt.unavailable).toEqual([]);
    const value = withIt.byId.get('a')!.cats[cat]!;
    expect(value).not.toBe(0);
    expect(withIt.byId.get('a')!.total - without.byId.get('a')!.total).toBeCloseTo(value, 10);
  });
  it.each(GOALIE_CATEGORIES.map((c) => c.id))('goalie category %s adds its own value to the total', (cat) => {
    const r = ratePeriod(period, { skater: [], goalie: [cat] });
    expect(r.unavailable).toEqual([]);
    expect(r.byId.get('x')!.cats[cat]).not.toBe(0);
    expect(r.byId.get('x')!.total).toBeCloseTo(r.byId.get('x')!.cats[cat]!, 10);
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

describe('normalized rating (methodology update 2026-12-01)', () => {
  // The comparison pool of every period is the regular rating's: those with a game in the period (2026-12-27, as ESPN). The normalized
  // rating measures production differently and nothing else: per game x the most games any pool player played; no minimum, cap or damping.
  const season: RaterPeriod = {
    skaters: {
      k: sk({ gp: 20, pts: 30 }), // plays the window maximum (4 games)
      a: sk({ gp: 20, pts: 10 }), b: sk({ gp: 20, pts: 20 }), c: sk({ gp: 20, pts: 40 }),
      short: sk({ gp: 5, pts: 6 }), // under 10 season games: part of the population (no 10-game requirement)
      idle: sk({ gp: 15, pts: 15 }), // a season game, none in the window: not in the window's pool
    },
    goalies: { g1: gl({ gp: 12, w: 6 }), g2: gl({ gp: 8, w: 4 }) },
  };
  const week: RaterPeriod = {
    skaters: { k: sk({ gp: 4, pts: 6 }), a: sk({ gp: 3, pts: 1 }), b: sk({ gp: 2, pts: 3 }), c: sk({ gp: 1, pts: 2 }), short: sk({ gp: 2, pts: 2 }) },
    goalies: { g1: gl({ gp: 3, w: 2 }) },
  };
  const cats = { skater: ['pts'] as ('pts')[], goalie: ['w'] as ('w')[] };
  const regular = (p: RaterPeriod, season?: RaterPeriod) => ratePeriod(p, cats, { season });
  const normalized = (p: RaterPeriod, season?: RaterPeriod) => ratePeriod(p, cats, { season, normalize: true });

  it('regular and normalized ratings use exactly the same eligible players (pool and rated set)', () => {
    for (const [p, pool] of [[week, season], [season, undefined]] as const) {
      const r = regular(p, pool);
      const n = normalized(p, pool);
      expect(n.pools.skaters).toBe(r.pools.skaters);
      const ratedSkaters = (m: typeof r.byId) => [...m].filter(([, v]) => v.kind === 'skater').map(([id]) => id).sort();
      expect(ratedSkaters(n.byId)).toEqual(ratedSkaters(r.byId));
    }
    // the window pool is the five skaters with a window game
    expect(regular(week, season).pools.skaters).toBe(5);
    expect([...regular(week, season).byId].filter(([, v]) => v.kind === 'skater')).toHaveLength(5);
  });
  it('holds independently for the season and each rolling period of the published file', () => {
    const row = (gp: number, pts: number) => [gp, 0, pts, pts, 0, 0, 0, 0, 0, 0, 0, 0, gp * 900, 0, 0, 0, 0, 0] as PlayerRaterFile['skaters'][string]['s'];
    const file: PlayerRaterFile = {
      version: 2, season: '20262027', generatedAt: '2026-12-01T00:00:00Z', gamesThrough: '2026-11-30',
      periods: { d30: { from: '', to: '' }, d15: { from: '', to: '' }, d7: { from: '', to: '' }, seasonFetchedAt: '' },
      skaters: {
        'nhl-1': { pos: 'F', s: row(29, 40), d30: row(14, 20), d15: row(8, 10), d7: row(4, 6) },
        'nhl-2': { pos: 'F', s: row(25, 20), d30: row(12, 8), d15: row(6, 3), d7: row(3, 1) },
        'nhl-3': { pos: 'D', s: row(5, 3), d30: row(5, 3), d15: row(2, 1) }, // under 10 season games; no d7
        'nhl-4': { pos: 'F', s: row(20, 12) }, // idle in every window
      },
      goalies: { 'nhl-50': { s: [15, 15, 9, 400, 440, 40, 54000, 2], d7: [2, 2, 1, 50, 55, 5, 7200, 0] } },
    };
    const r = rateLeague(file, { skater: ['pts'], goalie: ['w'] });
    for (const [, norm, reg] of [['s', 'norm', 'pr'], ['d30', 'norm30', 'pr30'], ['d15', 'norm15', 'pr15'], ['d7', 'norm7', 'pr7']] as const) {
      const ids = [...r.byId].filter(([, v]) => v.kind === 'skater');
      expect(ids.filter(([, v]) => v[norm] !== null).map(([id]) => id)).toEqual(ids.filter(([, v]) => v[reg] !== null).map(([id]) => id));
    }
    expect([r.periods.s, r.periods.d30, r.periods.d15, r.periods.d7].map((p) => p.skaters)).toEqual([4, 3, 3, 2]); // those who played
    expect(r.byId.get('nhl-4')!.pr7).toBeNull(); // idle: not rated
    expect(r.byId.get('nhl-4')!.norm7).toBeNull();
    expect(r.byId.get('nhl-4')!.pr).not.toBeNull();
  });
  it('keeps the skater and goalie populations apart: goalies are rated against goalies, and are not normalized', () => {
    const reg = regular(week, season);
    expect(reg.pools).toEqual({ skaters: 5, goalies: 1 }); // g2 has no window game
    expect(reg.byId.get('g1')!.kind).toBe('goalie');
    expect(reg.byId.has('idle')).toBe(false);
    const n = normalized(week, season);
    expect(n.byId.has('g1')).toBe(false); // goalies get no normalized rating (as before this update)
    expect(n.pools.skaters).toBe(reg.pools.skaters);
    // goalie scores come from the goalie pool only: removing a window skater doesn't change them
    const two: RaterPeriod = { skaters: { ...week.skaters }, goalies: { g1: gl({ gp: 3, w: 2 }), g2: gl({ gp: 1, w: 0 }) } };
    const before = regular(two, season).byId.get('g1')!.cats.w!;
    delete (two.skaters as Record<string, SkaterTotals>).short;
    expect(before).not.toBe(0);
    expect(regular(two, season).byId.get('g1')!.cats.w).toBeCloseTo(before, 10);
  });
  it('players who played zero games in the period are outside the population', () => {
    const n = normalized(week, season);
    expect(n.pools.skaters).toBe(5);
    // normalized production: per game x 4: k 6, a 1/3*4, b 3/2*4=6, c 2/1*4=8, short 2/2*4=4
    expect(n.byId.get('k')!.cats.pts).toBeCloseTo(z([6, 4 / 3, 6, 8, 4], 6), 10);
    expect(n.byId.has('idle')).toBe(false);
  });
  it('the normalization baseline is the most games any pool player played in that period', () => {
    expect(normalized(week, season).maxGp).toBe(4);
    expect(normalized(season).maxGp).toBe(20);
    // an idle player (0 games) never raises or lowers it; a window of one game has baseline 1
    const oneGame: RaterPeriod = { skaters: { a: sk({ gp: 1, pts: 2 }), b: sk({ gp: 1, pts: 0 }) }, goalies: {} };
    expect(normalized(oneGame, season).maxGp).toBe(1);
  });
  it('a player at the baseline has identical regular and normalized inputs; players below it are extrapolated to it', () => {
    const n = normalized(week, season);
    const reg = regular(week, season);
    // k plays the 4-game baseline: his normalized production is exactly his actual production
    expect(n.byId.get('k')!.inputs.pts).toBe(6);
    expect(reg.byId.get('k')!.inputs.pts).toBe(6);
    // below the baseline: per game x 4. c: 2 points in 1 game -> 8; b: 3 in 2 -> 6; a: 1 in 3 -> 4/3; short: 2 in 2 -> 4
    expect(n.byId.get('c')!.inputs.pts).toBeCloseTo(8, 10);
    expect(n.byId.get('b')!.inputs.pts).toBeCloseTo(6, 10);
    expect(n.byId.get('a')!.inputs.pts).toBeCloseTo(4 / 3, 10);
    expect(n.byId.get('short')!.inputs.pts).toBeCloseTo(4, 10);
    // the regular rating is scored on the actual amounts
    expect(reg.byId.get('c')!.inputs.pts).toBe(2);
    expect(reg.byId.get('a')!.inputs.pts).toBe(1);
    const zOf = (vals: number[], x: number) => z(vals, x);
    expect(n.byId.get('c')!.cats.pts).toBeCloseTo(zOf([6, 4 / 3, 6, 8, 4], 8), 10);
    expect(reg.byId.get('c')!.cats.pts).toBeCloseTo(zOf([6, 1, 3, 2, 2], 2), 10);
  });
  it('the baseline sets the scale of the normalized production, not the final rating: z-scores equal those of the plain per-game rates', () => {
    // every value is multiplied by the same baseline, so a z-score cannot change; the baseline shows in the inputs
    const n = normalized(week, season);
    const perGame = [6 / 4, 1 / 3, 3 / 2, 2 / 1, 2 / 2]; // k, a, b, c, short
    for (const [id, x] of [['k', 6 / 4], ['a', 1 / 3], ['b', 3 / 2], ['c', 2], ['short', 1]] as const) expect(n.byId.get(id)!.cats.pts).toBeCloseTo(z(perGame, x), 10);
    // and the baseline is the period's maximum: someone with 9 games moves it to 9 and scales every input, leaving the relative standing
    const wider: RaterPeriod = { skaters: { ...week.skaters, extra: sk({ gp: 9, pts: 0 }) }, goalies: {} };
    const seasonWider: RaterPeriod = { skaters: { ...season.skaters, extra: sk({ gp: 20, pts: 0 }) }, goalies: season.goalies };
    const alt = normalized(wider, seasonWider);
    expect(n.maxGp).toBe(4);
    expect(alt.maxGp).toBe(9);
    expect(alt.byId.get('c')!.inputs.pts).toBeCloseTo(18, 10); // 2 points per game x 9
    expect(alt.byId.get('c')!.inputs.pts).not.toBeCloseTo(n.byId.get('c')!.inputs.pts!, 3);
  });
  it('normalized ratings use the normalized population\'s own mean and standard deviation', () => {
    const n = normalized(week, season);
    const normalizedPool = [6, 4 / 3, 6, 8, 4];
    const regularPool = [6, 1, 3, 2, 2];
    for (const [id, x] of [['k', 6], ['a', 4 / 3], ['b', 6], ['c', 8], ['short', 4]] as const) expect(n.byId.get(id)!.cats.pts).toBeCloseTo(z(normalizedPool, x), 10);
    // not the regular pool's mean and spread applied to the normalized value
    expect(n.byId.get('c')!.cats.pts).not.toBeCloseTo(z(regularPool, 8), 3);
  });
  it('final ratings can differ even for a player at the baseline, and coincide when the populations coincide', () => {
    const reg = regular(week, season);
    const n = normalized(week, season);
    expect(n.byId.get('k')!.total).not.toBeCloseTo(reg.byId.get('k')!.total, 2); // k plays the maximum, yet the pool around him changes
    // everyone plays the same games: normalized production equals actual production, so the ratings are identical
    const all: RaterPeriod = { skaters: { a: sk({ gp: 4, pts: 1 }), b: sk({ gp: 4, pts: 5 }), c: sk({ gp: 4, pts: 9 }) }, goalies: {} };
    const sAll: RaterPeriod = { skaters: { a: sk({ gp: 20, pts: 5 }), b: sk({ gp: 20, pts: 25 }), c: sk({ gp: 20, pts: 45 }) }, goalies: {} };
    for (const id of ['a', 'b', 'c']) expect(normalized(all, sAll).byId.get(id)!.total).toBeCloseTo(regular(all, sAll).byId.get(id)!.total, 10);
  });
  it('the season rating has no separate eligibility: a skater with 5 season games is in the population', () => {
    const n = normalized(season);
    expect(n.pools.skaters).toBe(6);
    expect(n.byId.has('short')).toBe(true);
    expect(n.maxGp).toBe(20);
  });
  it('ATOI is already a per-game rate, so normalizing leaves it unchanged', () => {
    const a: RaterPeriod = { skaters: { a: sk({ gp: 4, toi: 4 * 1200 }), b: sk({ gp: 2, toi: 2 * 900 }), c: sk({ gp: 1, toi: 1000 }) }, goalies: {} };
    const s: RaterPeriod = { skaters: { a: sk({ gp: 20, toi: 20 * 1100 }), b: sk({ gp: 20, toi: 20 * 950 }), c: sk({ gp: 20, toi: 20 * 1000 }) }, goalies: {} };
    const reg = ratePeriod(a, { skater: ['atoi'], goalie: [] }, { season: s });
    const nor = ratePeriod(a, { skater: ['atoi'], goalie: [] }, { season: s, normalize: true });
    for (const id of ['a', 'b', 'c']) expect(nor.byId.get(id)!.total).toBeCloseTo(reg.byId.get(id)!.total, 10);
  });
  it('the normalize option does not touch the regular rating', () => {
    expect(regular(week, season).byId.get('k')!.cats.pts).toBeCloseTo(z([6, 1, 3, 2, 2], 6), 10);
    expect(regular(week, season).goalieScale).toBeCloseTo(Math.sqrt(6 / 2), 10);
  });
});

describe('the published player-rater.json satisfies the shared-population properties (holds as the data refreshes)', () => {
  const path = new URL('../../public/data/player-rater.json', import.meta.url);
  const file: PlayerRaterFile | undefined = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  it.skipIf(!file)('regular and normalized use the same players in every period, the baseline is the period\'s maximum, and baseline players keep their inputs', () => {
    const f = file!;
    const cats = { skater: ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'] as const, goalie: ['w'] as const };
    const r = rateLeague(f, { skater: [...cats.skater], goalie: [...cats.goalie] });
    for (const [key, norm, reg] of [['s', 'norm', 'pr'], ['d30', 'norm30', 'pr30'], ['d15', 'norm15', 'pr15'], ['d7', 'norm7', 'pr7']] as const) {
      expect(r.periods[key].skaters).toBe(Object.values(f.skaters).filter((e) => (e[key]?.[0] ?? 0) >= 1).length); // those who played
      const skaters = [...r.byId].filter(([, v]) => v.kind === 'skater');
      expect(skaters.filter(([, v]) => v[norm] !== null).length).toBe(skaters.filter(([, v]) => v[reg] !== null).length);
      const games = Object.values(f.skaters).flatMap((e) => (e[key]?.[0] ? [e[key]![0]] : []));
      expect(r.periods[key].maxGp).toBe(Math.max(...games));
      // a skater at the baseline: per game x baseline = his own totals (floating point aside)
      const top = Object.values(f.skaters).find((e) => e[key]?.[0] === r.periods[key].maxGp)!;
      expect(((top[key]![3]! / top[key]![0]) * r.periods[key].maxGp)).toBeCloseTo(top[key]![3]!, 9);
    }
  });
});

// The benchmark itself (2026-12-27): ESPN's own inputs and ratings for its public default categories, frozen. Skaters match to rounding;
// goalies to within the goalie factor (ours √(skaters ÷ goalies), ESPN's about 1% larger in this snapshot).
describe('agrees with ESPN’s published Player Rater on ESPN’s own inputs', () => {
  const fx = JSON.parse(readFileSync(new URL('./playerRater.espn.fixture.json', import.meta.url), 'utf8')) as { seasonSkaters: number; seasonGoalies: number[][]; last7Skaters: number[][]; last7Goalies: number[][] };
  const goalies = (rows: number[][]) => Object.fromEntries(rows.map(([gp, w, sv, sa, ga, toi], i) => [`g${i}`, gl({ gp: gp!, w: w!, sv: sv!, sa: sa!, ga: ga!, toi: toi! })]));
  const skaters = (rows: number[][]) => Object.fromEntries(rows.map(([d, gp, g, a, pm, pim, sog, ppp, toi], i) => [`s${i}`, sk({ pos: d ? 'D' : 'F', gp: gp!, g: g!, a: a!, pm: pm!, pim: pim!, sog: sog!, ppp: ppp!, toi: toi! })]));
  const season: RaterPeriod = { skaters: Object.fromEntries(Array.from({ length: fx.seasonSkaters }, (_, i) => [`x${i}`, sk({})])), goalies: goalies(fx.seasonGoalies) };
  const cats = { skater: ['g', 'a', 'pm', 'pim', 'atoi', 'sog', 'ppp'] as const, goalie: ['w', 'gaa', 'svpct'] as const };
  const worst = (r: ReturnType<typeof ratePeriod>, prefix: string, rows: number[][]) => Math.max(...rows.map((row, i) => Math.abs(r.byId.get(`${prefix}${i}`)!.total - row.at(-1)!)));

  it('season goalies', () => {
    const r = ratePeriod(season, { skater: [], goalie: [...cats.goalie] });
    expect(worst(r, 'g', fx.seasonGoalies)).toBeLessThan(0.31);
  });
  it('last 7 days: skaters and goalies who played', () => {
    const r = ratePeriod({ skaters: skaters(fx.last7Skaters), goalies: goalies(fx.last7Goalies) }, { skater: [...cats.skater], goalie: [...cats.goalie] }, { season });
    expect(worst(r, 's', fx.last7Skaters)).toBeLessThan(0.05);
    expect(worst(r, 'g', fx.last7Goalies)).toBeLessThan(0.5);
  });
});
