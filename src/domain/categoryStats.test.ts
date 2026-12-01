import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { withCategoryStat, withCategoryStats } from './categoryStats.ts';
import { CATEGORY_STATS, evaluateSubject, rankPlayers, statValue, type Benchmark } from './evaluator.ts';
import { periodFromFile, ratePeriod } from './playerRater.ts';
import { SKATER_CATEGORIES } from './scoring.ts';

const line = (o: Partial<SkaterStatLine> = {}): SkaterStatLine => ({
  nhlId: 1, name: 'A', teams: ['EDM'], position: 'C', gamesPlayed: 20, goals: 10, assists: 20, points: 30, plusMinus: 0, penaltyMinutes: 0, ppPoints: 8, shPoints: 2, shots: 50, hits: 0, blockedShots: 0,
  faceoffWins: 0, shootingPct: 0.2, faceoffWinPct: null, toiPerGame: 1000, ppGoals: 3, shGoals: 1, gameWinningGoals: 2, faceoffLosses: 5, ...o,
});

describe('category columns (League Settings categories without a column before 2026-12-01)', () => {
  it('derives every column with the Player Rater definitions', () => {
    const s = withCategoryStat(line(), () => 2);
    expect({ ppg: s.ppGoals, ppa: s.ppAssists, shg: s.shGoals, sha: s.shAssists, stpg: s.stGoals, stpa: s.stAssists, stp: s.stPoints, gwg: s.gameWinningGoals, hat: s.hatTricks, fol: s.faceoffLosses }).toEqual({
      ppg: 3, ppa: 5, shg: 1, sha: 1, stpg: 4, stpa: 6, stp: 10, gwg: 2, hat: 2, fol: 5,
    });
  });
  it('DEF is a defenseman\'s points; forwards count 0', () => {
    expect(withCategoryStat(line({ position: 'D', points: 30 })).defPoints).toBe(30);
    expect(withCategoryStat(line({ position: 'C', points: 30 })).defPoints).toBe(0);
    expect(withCategoryStat(line({ position: 'L' })).defPoints).toBe(0);
  });
  it('a number that cannot be known is null, never a guess (completed seasons, no Player Rater data)', () => {
    const old = line({ ppGoals: undefined, shGoals: undefined, gameWinningGoals: undefined, faceoffLosses: undefined });
    const s = withCategoryStat(old);
    expect([s.ppAssists, s.shAssists, s.stGoals, s.stAssists, s.hatTricks, statValue(s, 'ppGoals'), statValue(s, 'gameWinningGoals'), statValue(s, 'faceoffLosses')]).toEqual([null, null, null, null, null, null, null, null]);
    // still derivable from the published totals:
    expect([s.stPoints, s.defPoints]).toEqual([10, 0]);
    expect(withCategoryStat(line(), () => undefined).hatTricks).toBeNull();
  });
  it('keeps the published fields and does not mutate its input', () => {
    const base = line();
    const copy = structuredClone(base);
    const s = withCategoryStat(base);
    expect(base).toEqual(copy);
    expect(s).toMatchObject(copy);
    expect(withCategoryStats([base, base]).length).toBe(2);
  });
  it('the new columns normalize like every counting stat, and have no value where the number is unavailable', () => {
    const bm: Benchmark = { available: true, gamesPlayed: 40, choice: { kind: 'league-max' }, basis: 'league-max' };
    const ok = evaluateSubject({ source: 'comparison', nhlId: 1, name: 'A', status: 'ok', stats: withCategoryStat(line({ position: 'D' }), () => 1) }, bm);
    expect(ok.adjusted!.defPoints).toBe(60);
    expect(ok.adjusted!.ppGoals).toBe(6);
    expect(ok.adjusted!.hatTricks).toBe(2);
    const none = evaluateSubject({ source: 'comparison', nhlId: 1, name: 'A', status: 'ok', stats: withCategoryStat(line({ ppGoals: undefined })) }, bm);
    expect(none.adjusted!.ppGoals).toBeUndefined();
    expect(none.adjusted!.points).toBe(60);
    const full: Benchmark = { ...bm, basis: 'full-season' };
    expect(evaluateSubject({ source: 'comparison', nhlId: 1, name: 'A', status: 'ok', stats: withCategoryStat(line({ position: 'D' })) }, full).adjusted!.defPoints).toBe(30);
  });
  it('every column can be ranked on, in both directions', () => {
    const rows = [line({ nhlId: 1, position: 'D', points: 10 }), line({ nhlId: 2, position: 'D', points: 40 }), line({ nhlId: 3, position: 'C', points: 50 })].map((s) => withCategoryStat(s));
    const order = (dir: 'desc' | 'asc') => rankPlayers(rows, { stat: 'defPoints', benchmarkGp: 'own', direction: dir, sortBy: 'actual', minGamesPlayed: 0 }).map((r) => r.nhlId);
    expect(order('desc')).toEqual([2, 1, 3]);
    expect(order('asc')).toEqual([3, 1, 2]);
    for (const k of CATEGORY_STATS) expect(() => rankPlayers(rows, { stat: k, benchmarkGp: 'own', minGamesPlayed: 0 })).not.toThrow();
  });
});

describe('category columns against the committed data and the Player Rater', () => {
  const stats = JSON.parse(readFileSync('public/data/skater-stats.json', 'utf8')) as SkaterStatsFile;
  const rater = JSON.parse(readFileSync('public/data/player-rater.json', 'utf8')) as PlayerRaterFile;
  const hat = (id: number) => rater.skaters[`nhl-${id}`]?.s?.[17] ?? null;
  const enriched = withCategoryStats(stats.skaters, hat);

  it('each column equals the number the Player Rater scored that category on (same season, same players)', () => {
    const cats = SKATER_CATEGORIES.map((c) => c.id).filter((c) => c !== 'atoi');
    const season = periodFromFile(rater, 's');
    const res = ratePeriod(season, { skater: cats, goalie: [] });
    const col = { ppg: 'ppGoals', ppa: 'ppAssists', shg: 'shGoals', sha: 'shAssists', stpg: 'stGoals', stpa: 'stAssists', stp: 'stPoints', gwg: 'gameWinningGoals', hat: 'hatTricks', def: 'defPoints', fol: 'faceoffLosses' } as const;
    let compared = 0;
    for (const s of enriched) {
      const r = res.byId.get(`nhl-${s.nhlId}`);
      // The two files are refreshed separately and can be a day apart: compare only players with the same games in both.
      if (!r || season.skaters[`nhl-${s.nhlId}`]?.gp !== s.gamesPlayed) continue;
      for (const [cat, key] of Object.entries(col) as [keyof typeof col, (typeof col)[keyof typeof col]][]) {
        const shown = statValue(s, key);
        const scored = r.inputs[cat];
        if (shown === null || scored === undefined) continue;
        expect(cat === 'fol' ? -scored : scored, `${s.name} ${cat}`).toBe(shown);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(5000);
  });
  it('the published stats leave no selected category without a number for the current season', () => {
    for (const k of CATEGORY_STATS) expect(enriched.some((s) => statValue(s, k) !== null), k).toBe(true);
  });
});
