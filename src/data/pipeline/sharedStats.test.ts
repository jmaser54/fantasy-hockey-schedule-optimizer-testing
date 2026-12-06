import { describe, expect, it } from 'vitest';
import type { GoalieStatsFile, SkaterStatsFile } from '../format.ts';
import { pairProblems } from '../snapshot.ts';
import { validateGoalieStats } from '../validate.ts';
import { buildGoalieStats, goalieSeasonRow } from './goalieStats.ts';
import { buildHistoricalRater } from './historicalRater.ts';
import { sharedStatProblems } from './sharedStats.ts';

const ID = '20261203T060000Z-a3f9c2e1';
const skater = (nhlId: number, gp: number, goals: number) => ({
  nhlId, name: `S${nhlId}`, teams: ['BOS'], position: 'C' as const, gamesPlayed: gp, goals, assists: 5, points: goals + 5, plusMinus: 1, penaltyMinutes: 4, ppPoints: 2, shPoints: 0,
  shots: 50, hits: 10, blockedShots: 5, faceoffWins: 20, shootingPct: goals / 50, faceoffWinPct: 0.5, toiPerGame: 1000, ppGoals: 1, shGoals: 0, gameWinningGoals: 1, faceoffLosses: 18,
});
const row = (id: number, gp: number, so: number | null) => ({ playerId: id, goalieFullName: `Goalie ${id}`, teamAbbrevs: 'NYR,BOS', gamesPlayed: gp, gamesStarted: gp, saves: 100 * gp, shotsAgainst: 110 * gp, goalsAgainst: 10 * gp, timeOnIce: 3600 * gp, wins: gp - 2, losses: 1, otLosses: 1, shutouts: so });
const skaters = (): SkaterStatsFile => ({ version: 1, season: '20262027', gameType: 2, fetchedAt: '2026-12-03T06:00:00.000Z', snapshotId: ID, source: 'test', skaters: [skater(1, 20, 10), skater(2, 18, 4)] });
const goalies = (g = [row(50, 15, 2), row(51, 5, 0)]): GoalieStatsFile => buildGoalieStats(g, { season: '20262027', fetchedAt: '2026-12-03T06:00:00.000Z', snapshotId: ID });

/** A Player Rater built the way the refresh builds it: its season rows are copies of the stats files. */
const raterFrom = (s: SkaterStatsFile, g: GoalieStatsFile) => {
  const r = buildHistoricalRater({ skaterStats: s, goalieStats: g, nowIso: '2026-12-03T06:05:00Z' });
  return { ...r, snapshotId: ID, statsFetchedAt: s.fetchedAt };
};

describe('goalie-stats.json', () => {
  it('is built from the NHL goalie season report: every goalie with games, named, with the team he finished with', () => {
    const g = buildGoalieStats([row(50, 15, 2), row(51, 0, 0)], { season: '20262027', fetchedAt: 'x', snapshotId: ID });
    expect(g.goalies.map((x) => x.nhlId)).toEqual([50]);
    expect(g.goalies[0]).toMatchObject({ name: 'Goalie 50', team: 'BOS', gamesPlayed: 15, shutouts: 2 });
    expect(goalieSeasonRow(g.goalies[0]!)).toEqual([15, 15, 13, 1500, 1650, 150, 54000, 2, 1, 1]);
  });
  it('a malformed report row fails the build instead of publishing a guess', () => {
    expect(() => buildGoalieStats([row(50, 15, null)], { season: '20262027', fetchedAt: 'x' })).toThrow(/no shutouts/);
    expect(() => buildGoalieStats([{ ...row(50, 15, 1), goalieFullName: '' }], { season: '20262027', fetchedAt: 'x' })).toThrow(/no name/);
  });
  it('validation catches impossible lines, wrong seasons, and a file that lost goalies or went backwards', () => {
    const g = goalies();
    expect(validateGoalieStats(g, { season: '20262027' }).errors).toEqual([]);
    expect(validateGoalieStats(g, { season: '20252026' }).errors.join()).toMatch(/expected 20252026/);
    const bad = structuredClone(g);
    bad.goalies[0]!.saves = bad.goalies[0]!.shotsAgainst + 1;
    bad.goalies[1]!.gamesStarted = 99;
    expect(validateGoalieStats(bad).errors).toHaveLength(2);
    const older = structuredClone(g);
    older.goalies[0]!.gamesPlayed += 1;
    expect(validateGoalieStats(g, { previous: older }).errors.join()).toMatch(/fewer games played than the previous/);
    expect(validateGoalieStats({ ...g, goalies: g.goalies.slice(0, 1) }, { previous: { ...g, goalies: [...g.goalies, ...g.goalies.map((x) => ({ ...x, nhlId: x.nhlId + 100 }))] } }).errors.join()).toMatch(/previous snapshot had/);
  });
});

describe('shared player-season statistics (2026-12-03)', () => {
  it('a Player Rater built from the two stats files agrees with both, for skaters and goalies', () => {
    const s = skaters();
    const g = goalies();
    const r = raterFrom(s, g);
    expect(sharedStatProblems(s, g, r, { requireGoalies: true })).toEqual([]);
    expect(pairProblems(s, r, { requireIds: true })).toEqual([]);
  });
  it('the skater and goalie files must end at the same cutoff date (2026-12-06)', () => {
    const s = { ...skaters(), dataThrough: '2026-12-05' };
    const g = { ...goalies(), dataThrough: '2026-12-05' };
    const r = raterFrom(s, g);
    expect(sharedStatProblems(s, g, r, { requireGoalies: true })).toEqual([]);
    expect(sharedStatProblems(s, { ...g, dataThrough: '2026-12-04' }, r, { requireGoalies: true }).join()).toMatch(/cutoff mismatch: goalie-stats.json ends at 2026-12-04, skater-stats.json at 2026-12-05/);
    expect(sharedStatProblems(s, { ...g, dataThrough: undefined }, r, { requireGoalies: true }).join()).toMatch(/cutoff mismatch/);
  });
  it('catches a skater whose rated value differs from skater-stats.json, even when GP agrees', () => {
    const s = skaters();
    const g = goalies();
    const r = raterFrom(s, g);
    r.skaters['nhl-1']!.s![1] = 11; // goals
    expect(pairProblems(s, r, { requireIds: true })).toEqual([]); // the GP-only pair check cannot see it
    expect(sharedStatProblems(s, g, r).join()).toMatch(/skater S1 \(1\).*season value 1 is 11.*says 10/);
  });
  it('catches a goalie total from an older fetch (the once-a-day season report lagging the snapshot)', () => {
    const s = skaters();
    const g = goalies();
    const r = raterFrom(s, g);
    const lagging = goalies([row(50, 14, 2), row(51, 5, 0)]); // yesterday's report: one game behind
    expect(sharedStatProblems(s, lagging, r).join()).toMatch(/goalie Goalie 50 \(50\).*season value 0 is 14.*says 15|season value 0 is 15.*says 14/);
    const otherFetch = { ...g, fetchedAt: '2026-12-02T05:52:43.000Z' };
    expect(sharedStatProblems(s, otherFetch, r).join()).toMatch(/was fetched 2026-12-02/);
    expect(sharedStatProblems(s, { ...g, snapshotId: '20261202T055243Z-00000000' }, r).join()).toMatch(/snapshot mismatch: goalie-stats\.json/);
  });
  it('catches goalies or skaters present in only one of the files, and a missing goalie file when required', () => {
    const s = skaters();
    const g = goalies();
    const r = raterFrom(s, g);
    delete r.goalies['nhl-51'];
    expect(sharedStatProblems(s, g, r).join()).toMatch(/1 goalies are in goalie-stats\.json but not player-rater\.json/);
    expect(sharedStatProblems(s, undefined, r, { requireGoalies: true })).toEqual(['goalie-stats.json is missing.']);
    expect(sharedStatProblems(s, undefined, r)).toEqual([]);
  });
  it('a completed season is held to the same standard (skaters and goalies from one fetch)', () => {
    const s = { ...skaters(), season: '20252026', snapshotId: undefined } as SkaterStatsFile;
    const g = { ...goalies(), season: '20252026', snapshotId: undefined } as GoalieStatsFile;
    const r = buildHistoricalRater({ skaterStats: s, goalieStats: g, nowIso: 'x' });
    expect(pairProblems(s, r, { requireIds: false })).toEqual([]);
    expect(sharedStatProblems(s, g, r)).toEqual([]);
    r.goalies['nhl-50']!.s![2] = 0;
    expect(sharedStatProblems(s, g, r)).not.toEqual([]);
  });
});
