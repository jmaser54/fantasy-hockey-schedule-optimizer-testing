import { describe, expect, it } from 'vitest';
import type { GoalieStatLine, GoalieStatsFile, PlayersFile, SkaterStatsFile } from '../format.ts';
import { validatePlayerRater } from '../validate.ts';
import type { GameRecord, SkaterLine } from './gamelog.ts';
import { emptyWindow } from './insightsWindow.ts';
import { pairProblems } from '../snapshot.ts';
import { goalieLabel } from './insightsInputs.ts';
import { DEFAULT_CONFIG } from './insightsWindow.ts';
import { RATER_UPGRADE_DAYS, buildPlayerRater, keepStoredFaceoffs, nightsNeedingUpgrade, playerRaterProblems, sameRaterContent, updateHatTricks } from './playerRater.ts';

// team, g, a, a1, a2, pts, evPts, ppp, sog, hit, blk, pim, pm, toi, evToi, ppToi, shToi, evG, ppG, shp, gwg, fow, fol
const sl = (o: { g?: number; a?: number; ppG?: number; shG?: number; ppp?: number; shp?: number; toi?: number; gwg?: number; fow?: number; fol?: number }): SkaterLine => {
  const { g = 0, a = 0, ppG = 0, shG = 0, ppp = 0, shp = 0, toi = 1000, gwg = 0, fow = 0, fol = 0 } = o;
  return ['BOS', g, a, a, 0, g + a, g + a - ppp - shp, ppp, 3, 2, 1, 2, 1, toi, toi - 60, 60, 0, g - ppG - shG, ppG, shp, gwg, fow, fol];
};
const old = (line: SkaterLine): SkaterLine => line.slice(0, 20) as SkaterLine; // stored before gwg/fow/fol existed
const game = (date: string, skaters: Record<string, SkaterLine>, goalies: GameRecord['goalies'] = {}): GameRecord => ({ date, teamIds: {}, teams: {}, skaters, goalies });

function windowWith(nights: Record<string, GameRecord[]>) {
  const state = emptyWindow('20262027');
  for (const [d, games] of Object.entries(nights)) {
    state.nights[d] = Object.fromEntries(games.map((g, i) => [`${d}-${i}`, g]));
    state.meta.nights[d] = { status: 'complete', expected: games.length, stored: games.length, firstFetchedAt: '', fetchedAt: '', lastFetchDayEt: d, fetchCount: 1 };
  }
  return state;
}
const stats = (): SkaterStatsFile => ({
  version: 1, season: '20262027', gameType: 2, fetchedAt: '2026-11-28T12:00:00Z', source: 'test',
  skaters: [
    { nhlId: 1, name: 'Forward', teams: ['BOS'], position: 'C', gamesPlayed: 20, goals: 10, assists: 12, points: 22, plusMinus: 3, penaltyMinutes: 8, ppPoints: 6, shPoints: 1, shots: 60, hits: 15, blockedShots: 9, faceoffWins: 150, shootingPct: 0.16, faceoffWinPct: 0.52, toiPerGame: 1100.4, ppGoals: 3, shGoals: 1, gameWinningGoals: 2, faceoffLosses: 140 },
    { nhlId: 2, name: 'Defense', teams: ['BOS'], position: 'D', gamesPlayed: 18, goals: 2, assists: 10, points: 12, plusMinus: -1, penaltyMinutes: 4, ppPoints: 4, shPoints: 0, shots: 30, hits: 20, blockedShots: 30, faceoffWins: 0, shootingPct: 0.06, faceoffWinPct: null, toiPerGame: 1400 },
  ],
});
const gl = (o: Partial<GoalieStatLine> & { nhlId: number }): GoalieStatLine => ({ name: `Goalie ${o.nhlId}`, team: 'BOS', gamesPlayed: 0, gamesStarted: 0, wins: 0, losses: 0, otLosses: 0, saves: 0, shotsAgainst: 0, goalsAgainst: 0, timeOnIce: 0, shutouts: 0, ...o });
const goalieStatsOf = (goalies: GoalieStatLine[]): GoalieStatsFile => ({ version: 1, season: '20262027', gameType: 2, fetchedAt: '2026-11-28T12:00:00Z', source: 'test', goalies });
const goalieStats = goalieStatsOf([gl({ nhlId: 50, gamesPlayed: 15, gamesStarted: 15, saves: 400, shotsAgainst: 440, goalsAgainst: 40, timeOnIce: 54000, wins: 9, losses: 4, otLosses: 2, shutouts: 2 }), gl({ nhlId: 51 })]);
const players = { players: [{ id: 'nhl-3', name: 'New D', team: 'BOS', positions: ['D'], nhlId: 3 }] } as unknown as PlayersFile;

describe('buildPlayerRater', () => {
  const state = windowWith({
    '2026-10-07': [game('2026-10-07', { '1': sl({ g: 3, gwg: 1, fow: 10, fol: 8 }) })],
    '2026-11-14': [game('2026-11-14', { '1': sl({ g: 2, ppG: 1, ppp: 1, fow: 12, fol: 9 }), '3': sl({ a: 1, toi: 1300 }) }, { '50': ['BOS', 1, 30, 30, 0, 3600, 'W', 0] })],
    '2026-11-25': [game('2026-11-25', { '1': sl({ g: 1, a: 2, shG: 1, shp: 1, ppp: 1, gwg: 1, toi: 1200, fow: 9, fol: 11 }) }, { '50': ['BOS', 1, 25, 28, 3, 3500, 'L', 0] })],
  });
  updateHatTricks(state);
  const target = ['2026-10-07', '2026-11-14', '2026-11-25'];
  const build = (s = state, seasonNights: string[] = target) => buildPlayerRater({ state: s, goalieStats, skaterStats: stats(), players, target, nowIso: '2026-11-29T00:00:00Z', seasonNights });
  const file = build();

  it('season skaters come from skater-stats.json, with PPG, SHG, GWG, FOL and the season hat-trick tally', () => {
    expect(file.skaters['nhl-1']!.s).toEqual([20, 10, 12, 22, 6, 1, 60, 15, 9, 8, 3, 150, Math.round(1100.4 * 20), 3, 1, 2, 140, 1]);
    // An older snapshot without the newer fields: those stay missing, never 0.
    expect(file.skaters['nhl-2']!.s!.slice(13)).toEqual([null, null, null, null, 0]);
    expect(file.goalies['nhl-50']!.s).toEqual([15, 15, 9, 400, 440, 40, 54000, 2, 4, 2]);
    expect(file.goalies['nhl-51']).toBeUndefined();
  });
  it('copies the stats file\'s snapshot id and fetch time (never generates them), and the pair check agrees', () => {
    const id = '20261201T061112Z-a3f9c2e1';
    const st = { ...stats(), snapshotId: id };
    const f = buildPlayerRater({ state, goalieStats, skaterStats: st, players, target, nowIso: '2026-11-29T00:00:00Z', seasonNights: target });
    expect(f.snapshotId).toBe(id);
    expect(f.statsFetchedAt).toBe(st.fetchedAt);
    expect(pairProblems(st, f, { requireIds: true })).toEqual([]);
    // Another snapshot's stats beside this rater is a hard mismatch, even with identical GP.
    expect(pairProblems({ ...st, snapshotId: '20261201T121112Z-0b1c2d3e' }, f, { requireIds: true }).join()).toMatch(/snapshot mismatch/);
    // A stats file without an id yields a rater without one (a legacy publication), still carrying the fetch time.
    expect(file.snapshotId).toBeUndefined();
    expect(file.statsFetchedAt).toBe(stats().fetchedAt);
    // sameRaterContent treats a new snapshot as new content, so every refresh rewrites the pair.
    expect(sameRaterContent(f, { ...f, snapshotId: '20261201T121112Z-0b1c2d3e' })).toBe(false);
  });
  it('season HAT is published only when the tally holds every game night so far (start or a gap in the middle)', () => {
    expect(build(state, ['2026-10-01', ...target]).skaters['nhl-1']!.s![17]).toBeNull(); // an earlier night not tallied
    expect(build(state, ['2026-10-07', '2026-11-01', '2026-11-14', '2026-11-25']).skaters['nhl-1']!.s![17]).toBeNull(); // a gap
    expect(build(state, [...target, '2026-11-28']).skaters['nhl-1']!.s![17]).toBe(1); // nights after gamesThrough don't count yet
  });
  it('rolling periods: calendar days ending at the latest complete night; SHG derived, FOW/FOL/GWG summed, HAT counted', () => {
    expect(file.gamesThrough).toBe('2026-11-25');
    expect(file.periods.d7).toEqual({ from: '2026-11-19', to: '2026-11-25' });
    // gp, g, a, pts, ppp, shp, sog, hit, blk, pim, pm, fow, toi, ppg, shg, gwg, fol, hat
    expect(file.skaters['nhl-1']!.d7).toEqual([1, 1, 2, 3, 1, 1, 3, 2, 1, 2, 1, 9, 1200, 0, 1, 1, 11, 0]);
    expect(file.skaters['nhl-1']!.d15).toEqual([2, 3, 2, 5, 2, 1, 6, 4, 2, 4, 2, 21, 2200, 1, 1, 1, 20, 0]);
    expect(file.skaters['nhl-1']!.d30![17]).toBe(0); // the October hat trick is outside 30 days
    expect(file.goalies['nhl-50']!.d15).toEqual([2, 2, 1, 55, 58, 3, 7100, 1, 1, 0]);
  });
  it('a game line stored before the newer fields makes only those totals missing; such nights are re-fetch candidates', () => {
    const s2 = windowWith({ '2026-11-24': [game('2026-11-24', { '1': old(sl({ g: 1, fow: 5 })) })], '2026-11-25': [game('2026-11-25', { '1': sl({ g: 1, fow: 7 }) })] });
    const f2 = build(s2);
    expect(f2.skaters['nhl-1']!.d7!.slice(11, 13)).toEqual([null, 2000]);
    expect(f2.skaters['nhl-1']!.d7!.slice(13)).toEqual([0, 0, null, null, 0]);
    expect(nightsNeedingUpgrade(s2, 31)).toEqual(['2026-11-24']);
    expect(nightsNeedingUpgrade(state, 31)).toEqual([]);
  });
  it('a failed faceoff report never wipes stored faceoffs, and nights with missing faceoffs are re-fetch candidates', () => {
    const s4 = windowWith({ '2026-11-25': [game('2026-11-25', { '1': sl({ g: 1, fow: 7, fol: 5 }) })] });
    const refetched = new Map([['2026-11-25-0', game('2026-11-25', { '1': [...sl({ g: 2 }).slice(0, 21), null, null] as unknown as SkaterLine })]]);
    expect(keepStoredFaceoffs(s4, refetched)).toBe(1);
    expect(refetched.get('2026-11-25-0')!.skaters['1']!.slice(20)).toEqual([0, 7, 5]);
    expect(refetched.get('2026-11-25-0')!.skaters['1']![1]).toBe(2); // the rest of the new line is kept
    const s5 = windowWith({ '2026-11-25': [game('2026-11-25', { '1': [...sl({ g: 1 }).slice(0, 21), null, null] as unknown as SkaterLine })] });
    expect(nightsNeedingUpgrade(s5, 31)).toEqual(['2026-11-25']);
  });
  it('the hat-trick tally keeps nights that left the window', () => {
    const s3 = windowWith({ '2026-11-25': [game('2026-11-25', { '7': sl({ g: 4 }) })] });
    s3.meta.hatTricks = { '2026-10-07': ['1'] };
    expect(updateHatTricks(s3)).toBe(true);
    expect(s3.meta.hatTricks).toEqual({ '2026-10-07': ['1'], '2026-11-25': ['7'] });
    expect(updateHatTricks(s3)).toBe(false);
  });
  it('season hat tricks count only nights up to the cutoff, even when the tally holds a later night (a fallback left it out of the totals)', () => {
    const s4 = windowWith({ '2026-11-14': [game('2026-11-14', { '1': sl({ g: 3 }) })], '2026-11-25': [game('2026-11-25', { '1': sl({ g: 1 }) })] });
    s4.meta.hatTricks = { '2026-11-14': ['1'], '2026-11-25': [], '2026-11-26': ['1'] }; // Nov 26 was stored by an earlier run; this run's cutoff is Nov 25
    const f = buildPlayerRater({ state: s4, goalieStats, skaterStats: stats(), players, target: ['2026-11-14', '2026-11-25'], nowIso: '2026-11-29T00:00:00Z', seasonNights: ['2026-11-14', '2026-11-25'] });
    expect(f.gamesThrough).toBe('2026-11-25');
    expect(f.skaters['nhl-1']!.s![17]).toBe(1);
  });
  it('validates, checks coverage, flags missing shutouts and compares content without the build time', () => {
    expect(validatePlayerRater(file, { season: '20262027' }).errors).toEqual([]);
    expect(playerRaterProblems(file)).toHaveLength(2); // a toy file is far below the coverage floors
    expect(sameRaterContent(file, { ...file, generatedAt: 'later' })).toBe(true);
    expect(validatePlayerRater({ ...file, skaters: { 'nhl-1': { pos: 'X', s: [0] } } }).errors.length).toBeGreaterThan(0);
    const stale = structuredClone(file);
    stale.goalies['nhl-50']!.s![7] = null;
    expect(validatePlayerRater(stale).warnings.join(' ')).toMatch(/no season shutouts/);
    // Missing values and impossible relations are warned about (not errors).
    const broken = structuredClone(file);
    broken.skaters['nhl-1']!.d7![15] = 31; // GWG above goals
    broken.skaters['nhl-1']!.d7![1] = 30; // a week with more goals than the season
    broken.skaters['nhl-1']!.d15![11] = null;
    const w = validatePlayerRater(broken).warnings.join(' ');
    expect(validatePlayerRater(broken).errors).toEqual([]);
    expect(w).toMatch(/break PPG ≤ PPP, SHG ≤ SHP, GWG ≤ G/);
    expect(w).toMatch(/shorter period with more/);
    expect(w).toMatch(/missing values: d15 FOW ×1/);
  });
});

describe('goalie names (2026-12-02: goalies the player directory lacks)', () => {
  it('goalieLabel takes the full name and the last team, and nothing from a row without both', () => {
    expect(goalieLabel({ goalieFullName: 'Jake Oettinger', teamAbbrevs: 'DAL' })).toEqual(['Jake Oettinger', 'DAL']);
    expect(goalieLabel({ goalieFullName: ' Alex Lyon ', teamAbbrevs: 'BUF,DET' })).toEqual(['Alex Lyon', 'DET']);
    expect(goalieLabel({ teamAbbrevs: 'DAL' })).toBeUndefined();
    expect(goalieLabel({ goalieFullName: 'No Team' })).toBeUndefined();
    expect(goalieLabel({ goalieFullName: '', teamAbbrevs: 'DAL' })).toBeUndefined();
  });
  const base = goalieStatsOf([gl({ nhlId: 50, name: 'Callup Goalie', gamesPlayed: 3, gamesStarted: 3, saves: 80, shotsAgainst: 90, goalsAgainst: 10, timeOnIce: 10000, wins: 1, losses: 2 }), gl({ nhlId: 52, name: 'No Games' })]);
  const build = (g: GoalieStatsFile) => buildPlayerRater({ state: emptyWindow('20262027'), goalieStats: g, skaterStats: { version: 1, season: '20262027', gameType: 2, fetchedAt: '2026-11-28T12:00:00Z', source: 'test', skaters: [] }, players: { players: [] } as unknown as PlayersFile, target: [], nowIso: '2026-11-29T00:00:00Z', seasonNights: [] });
  it('the Player Rater file carries a name and team for each goalie it lists, and only those', () => {
    const f = build(base);
    expect(f.goalieNames).toEqual({ 'nhl-50': ['Callup Goalie', 'BOS'] });
    expect(validatePlayerRater(f, { season: '20262027' }).errors).toEqual([]);
  });
  it('a goalie with no team writes no name entry, and a malformed list is rejected', () => {
    expect(build(goalieStatsOf(base.goalies.map((g) => ({ ...g, team: '' })))).goalieNames).toBeUndefined();
    const bad = { ...build(base), goalieNames: { 'nhl-50': ['Only a name'] } };
    expect(validatePlayerRater(bad, { season: '20262027' }).errors.join()).toMatch(/goalieNames/);
  });
});

describe('full-season retention and upgrade (2026-12-02, Player Cards)', () => {
  it('keeps the whole season and upgrades stored nights anywhere in it', () => {
    expect(DEFAULT_CONFIG.windowNights).toBeGreaterThanOrEqual(200);
    expect(RATER_UPGRADE_DAYS).toBeGreaterThanOrEqual(200);
    const old = '2026-10-02';
    const st = windowWith({ [old]: [game(old, { '1': sl({ g: 1 }).slice(0, 20) as unknown as SkaterLine })], '2026-12-01': [game('2026-12-01', { '1': sl({ g: 1 }) })] });
    expect(nightsNeedingUpgrade(st, RATER_UPGRADE_DAYS)).toEqual([old]); // a night two months back still needs its GWG / FOW / FOL
  });
  it('a goalie line stored before the official shutout was kept makes the night an upgrade candidate', () => {
    const st = windowWith({ '2026-10-02': [game('2026-10-02', { '1': sl({ g: 1 }) }, { '50': ['BOS', 1, 30, 30, 0, 3600, 'W'] })], '2026-12-01': [game('2026-12-01', { '1': sl({ g: 1 }) }, { '50': ['BOS', 1, 30, 30, 0, 3600, 'W', 0] })] });
    expect(nightsNeedingUpgrade(st, RATER_UPGRADE_DAYS)).toEqual(['2026-10-02']);
  });
});
