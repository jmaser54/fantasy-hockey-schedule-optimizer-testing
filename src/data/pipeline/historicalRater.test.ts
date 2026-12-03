import { describe, expect, it } from 'vitest';
import type { GoalieStatsFile, SkaterStatsFile } from '../format.ts';
import { buildGoalieStats } from './goalieStats.ts';
import { validatePlayerRater } from '../validate.ts';
import { buildHistoricalRater, historicalRaterProblems } from './historicalRater.ts';
import { rateLeague } from '../../domain/playerRater.ts';

const skater = (nhlId: number, position: 'C' | 'D', gp: number, goals: number) => ({
  nhlId, name: `S${nhlId}`, teams: ['BOS'], position, gamesPlayed: gp, goals, assists: 10, points: goals + 10, plusMinus: 2, penaltyMinutes: 6, ppPoints: 4, shPoints: 0,
  shots: 100, hits: 30, blockedShots: 20, faceoffWins: 0, shootingPct: 0.1, faceoffWinPct: null, toiPerGame: 1000,
});
const stats = (): SkaterStatsFile => ({
  version: 1, season: '20252026', gameType: 2, fetchedAt: '2026-06-01T00:00:00Z', source: 'test',
  skaters: [skater(1, 'C', 82, 40), skater(2, 'D', 60, 8), skater(3, 'C', 0, 0)],
});
const goalie = (id: number, gp: number, so: number | null) => ({ playerId: id, goalieFullName: `Goalie ${id}`, teamAbbrevs: 'NYR,BOS', gamesPlayed: gp, gamesStarted: gp, saves: 1000, shotsAgainst: 1100, goalsAgainst: 100, savePct: 0.909, timeOnIce: gp * 3600, wins: 30, losses: 10, otLosses: 3, goalsAgainstAverage: 2.5, shutouts: so });

const gstats = (rows: ReturnType<typeof goalie>[]): GoalieStatsFile => buildGoalieStats(rows, { season: '20252026', fetchedAt: '2026-06-01T00:00:00Z' });

describe('buildHistoricalRater', () => {
  const file = buildHistoricalRater({ skaterStats: stats(), goalieStats: gstats([goalie(50, 55, 4), goalie(51, 0, 0)]), nowIso: '2026-06-02T00:00:00Z' });
  it('is a valid Player Rater file of season totals only', () => {
    expect(validatePlayerRater(file, { season: '20252026' }).errors).toEqual([]);
    expect(file.periods).toMatchObject({ d30: null, d15: null, d7: null });
    expect(file.gamesThrough).toBeNull();
    expect(Object.keys(file.skaters)).toEqual(['nhl-1', 'nhl-2']); // no games, no row
    expect(file.skaters['nhl-2']?.pos).toBe('D');
  });
  it('keeps the goalie statistics and the name and last team from the report; a goalie with no games is left out', () => {
    expect(Object.keys(file.goalies)).toEqual(['nhl-50']);
    expect(file.goalies['nhl-50']?.s).toEqual([55, 55, 30, 1000, 1100, 100, 55 * 3600, 4, 10, 3]);
    expect(file.goalieNames?.['nhl-50']).toEqual(['Goalie 50', 'BOS']);
  });
  it('rates skaters and goalies with the existing methodology and the chosen categories', () => {
    const r = rateLeague(file, { skater: ['g', 'a'], goalie: ['w', 'sv'] });
    expect(r.byId.get('nhl-1')?.pr).not.toBeNull();
    expect(r.byId.get('nhl-1')?.pr7).toBeNull(); // no rolling period for a finished season
    expect(r.byId.get('nhl-50')?.kind).toBe('goalie');
  });
  it('is flagged when thin: a finished season with few players is a bad fetch', () => {
    expect(historicalRaterProblems(file).length).toBeGreaterThan(0);
  });
  it('passes when complete', () => {
    const skaters = Array.from({ length: 700 }, (_, i) => skater(1000 + i, i % 3 ? 'C' : 'D', 40, 5));
    const goalies = Array.from({ length: 70 }, (_, i) => goalie(5000 + i, 10 + i, i === 0 ? 3 : 0));
    const full = buildHistoricalRater({ skaterStats: { ...stats(), skaters }, goalieStats: gstats(goalies), nowIso: '2026-06-02T00:00:00Z' });
    expect(historicalRaterProblems(full)).toEqual([]);
  });
});
