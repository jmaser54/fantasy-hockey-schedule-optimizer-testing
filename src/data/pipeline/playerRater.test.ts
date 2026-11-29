import { describe, expect, it } from 'vitest';
import type { PlayersFile, SkaterStatsFile } from '../format.ts';
import { validatePlayerRater } from '../validate.ts';
import type { GameRecord, SkaterLine } from './gamelog.ts';
import type { SeasonData } from './insightsInputs.ts';
import { emptyWindow } from './insightsWindow.ts';
import { buildPlayerRater, playerRaterProblems, sameRaterContent } from './playerRater.ts';

// team, g, a, a1, a2, pts, evPts, ppp, sog, hit, blk, pim, pm, toi, evToi, ppToi, shToi, evG, ppG, shp
const sl = (g: number, a: number, ppp: number, shp: number, toi: number): SkaterLine => ['BOS', g, a, a, 0, g + a, g + a - ppp - shp, ppp, 3, 2, 1, 2, 1, toi, toi - 60, 60, 0, g, 0, shp];
const game = (date: string, skaters: Record<string, SkaterLine>, goalies: GameRecord['goalies']): GameRecord => ({ date, teamIds: {}, teams: {}, skaters, goalies });

function windowWith(nights: Record<string, GameRecord[]>) {
  const state = emptyWindow('20262027');
  for (const [d, games] of Object.entries(nights)) {
    state.nights[d] = Object.fromEntries(games.map((g, i) => [`${d}-${i}`, g]));
    state.meta.nights[d] = { status: 'complete', expected: games.length, stored: games.length, firstFetchedAt: '', fetchedAt: '', lastFetchDayEt: d, fetchCount: 1 };
  }
  return state;
}
const stats = (season = '20262027'): SkaterStatsFile => ({
  version: 1, season, gameType: 2, fetchedAt: '2026-11-28T12:00:00Z', source: 'test',
  skaters: [
    { nhlId: 1, name: 'Forward', teams: ['BOS'], position: 'C', gamesPlayed: 20, goals: 10, assists: 12, points: 22, plusMinus: 3, penaltyMinutes: 8, ppPoints: 6, shPoints: 1, shots: 60, hits: 15, blockedShots: 9, faceoffWins: 150, shootingPct: 0.16, faceoffWinPct: 0.52, toiPerGame: 1100.4 },
    { nhlId: 2, name: 'Defense', teams: ['BOS'], position: 'D', gamesPlayed: 18, goals: 2, assists: 10, points: 12, plusMinus: -1, penaltyMinutes: 4, ppPoints: 4, shPoints: 0, shots: 30, hits: 20, blockedShots: 30, faceoffWins: 0, shootingPct: 0.06, faceoffWinPct: null, toiPerGame: 1400 },
  ],
} as unknown as SkaterStatsFile);
const season: SeasonData = {
  fetchedAt: '2026-11-28T12:00:00Z', skaters: {}, teams: {},
  goalies: { '50': { gp: 15, gs: 15, sv: 400, sa: 440, ga: 40, svPct: 0.909, toi: 54000, w: 9, l: 4, otl: 2, gaa: 2.67, so: 2 }, '51': { gp: 0, gs: 0, sv: 0, sa: 0, ga: 0, svPct: null, toi: 0, w: 0, l: 0, otl: 0, gaa: null } },
};
const players = { players: [{ id: 'nhl-3', name: 'New D', team: 'BOS', positions: ['D'], nhlId: 3 }] } as unknown as PlayersFile;

describe('buildPlayerRater', () => {
  const state = windowWith({
    '2026-10-20': [game('2026-10-20', { '1': sl(1, 1, 0, 0, 1000) }, {})],
    '2026-11-14': [game('2026-11-14', { '1': sl(2, 0, 1, 0, 1100), '3': sl(0, 1, 0, 0, 1300) }, { '50': ['BOS', 1, 30, 30, 0, 3600, 'W'] })],
    '2026-11-25': [game('2026-11-25', { '1': sl(0, 2, 1, 1, 1200) }, { '50': ['BOS', 1, 25, 28, 3, 3500, 'L'] })],
  });
  const target = ['2026-10-20', '2026-11-14', '2026-11-25'];
  const file = buildPlayerRater({ state, season, skaterStats: stats(), players, target, nowIso: '2026-11-29T00:00:00Z' });

  it('season skaters come from skater-stats.json (TOI = TOI/GP × GP); season goalies from the goalie report, with shutouts', () => {
    expect(file.skaters['nhl-1']!.s).toEqual([20, 10, 12, 22, 6, 1, 60, 15, 9, 8, 3, 150, Math.round(1100.4 * 20)]);
    expect(file.skaters['nhl-2']!.pos).toBe('D');
    expect(file.goalies['nhl-50']!.s).toEqual([15, 15, 9, 400, 440, 40, 54000, 2]);
    expect(file.goalies['nhl-51']).toBeUndefined(); // no games
  });
  it('rolling periods are calendar days ending at the latest complete night; faceoffs are null there', () => {
    expect(file.gamesThrough).toBe('2026-11-25');
    expect(file.periods.d7).toEqual({ from: '2026-11-19', to: '2026-11-25' });
    expect(file.skaters['nhl-1']!.d7).toEqual([1, 0, 2, 2, 1, 1, 3, 2, 1, 2, 1, null, 1200]);
    expect(file.skaters['nhl-1']!.d15![0]).toBe(2);
    expect(file.skaters['nhl-1']!.d30![1]).toBe(2); // the October game is outside 30 days
  });
  it('a player only in the window gets his position from the directory; goalie wins and shutouts are counted', () => {
    expect(file.skaters['nhl-3']).toMatchObject({ pos: 'D', d15: [1, 0, 1, 1, 0, 0, 3, 2, 1, 2, 1, null, 1300] });
    expect(file.skaters['nhl-3']!.s).toBeUndefined();
    expect(file.goalies['nhl-50']!.d15).toEqual([2, 2, 1, 55, 58, 3, 7100, 1]);
  });
  it('validates, checks coverage and compares content without the build time', () => {
    expect(validatePlayerRater(file, { season: '20262027' }).errors).toEqual([]);
    expect(playerRaterProblems(file)).toHaveLength(2); // a toy file is far below the coverage floors
    expect(sameRaterContent(file, { ...file, generatedAt: 'later' })).toBe(true);
    expect(validatePlayerRater({ ...file, skaters: { 'nhl-1': { pos: 'X', s: [0] } } }).errors.length).toBeGreaterThan(0);
    // Season data stored before shutouts existed: published as null and flagged.
    const stale = buildPlayerRater({ state, season: { ...season, goalies: { '50': { ...season.goalies['50']!, so: undefined } } }, skaterStats: stats(), players, target, nowIso: '' });
    expect(stale.goalies['nhl-50']!.s![7]).toBeNull();
    expect(validatePlayerRater(stale).warnings.join(' ')).toMatch(/no season shutouts/);
  });
});
