import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { buildWindowedStatsFile, windowedSkaterLine } from './windowStats.ts';

const base: SkaterStatLine = { nhlId: 1, name: 'A Player', teams: ['AAA'], position: 'C', gamesPlayed: 50, goals: 99, assists: 99, points: 198, plusMinus: 9, penaltyMinutes: 9, ppPoints: 9, shPoints: 9, shots: 999, hits: 9, blockedShots: 9, faceoffWins: 9, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1, ppGoals: 9, shGoals: 9, gameWinningGoals: 9, faceoffLosses: 9 };
// date, opp, home, team, status, g,a,ppp,ppg,shg,shp,sog,hit,blk,pim,pm,gwg,fow,fol,toi
const row = (date: string, v: Partial<Record<'g' | 'a' | 'sog' | 'fow' | 'fol' | 'toi', number | null>> = {}, status: 'p' | 'm' | 'u' = 'p', team = 'AAA'): GameLogRow =>
  status === 'p'
    ? [date, 'BBB', 1, team, 'p', v.g ?? 0, v.a ?? 0, 0, 0, 0, 0, ('sog' in v ? v.sog : 0) as number, 1, 1, 2, -1, 0, v.fow ?? 0, v.fol ?? 0, v.toi ?? 1200]
    : [date, 'BBB', 1, team, status];
const log = (games: GameLogRow[], kind: 'S' | 'G' = 'S'): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-11-10', nhlId: 1, kind, games });

describe('windowedSkaterLine', () => {
  const l = log([row('2026-11-01', { g: 1, a: 1, sog: 3 }), row('2026-11-03', { g: 3, a: 0, sog: 4, fow: 5, fol: 5 }), row('2026-11-05', {}, 'm'), row('2026-11-07', { a: 2, sog: 1 }, 'p', 'CCC'), row('2026-11-09', { g: 1, sog: 2 })]);
  it('sums played games in an inclusive window and derives the same columns as a season line', () => {
    const s = windowedSkaterLine(base, l, '2026-11-03', '2026-11-07')!;
    expect(s.gamesPlayed).toBe(2); // the missed game does not count
    expect([s.goals, s.assists, s.points, s.shots]).toEqual([3, 2, 5, 5]);
    expect(s.shootingPct).toBeCloseTo(3 / 5);
    expect(s.faceoffWinPct).toBeCloseTo(0.5);
    expect(s.toiPerGame).toBe(1200);
    expect(s.teams).toEqual(['AAA', 'CCC']);
    expect(s.hatTricks).toBe(1); // 3 goals on the 3rd
    expect(s.stPoints).toBe(0);
    expect(s.name).toBe('A Player'); // identity from the season row
  });
  it('includes both endpoints, and a single-night window works', () => {
    expect(windowedSkaterLine(base, l, '2026-11-01', '2026-11-01')!.gamesPlayed).toBe(1);
    expect(windowedSkaterLine(base, l, '2026-11-09', '2026-11-09')!.goals).toBe(1);
    expect(windowedSkaterLine(base, l, '2026-11-02', '2026-11-02')).toBeUndefined();
  });
  it('full-log window equals the sum of every played game', () => {
    const s = windowedSkaterLine(base, l, '2026-10-01', '2026-11-10')!;
    expect(s.gamesPlayed).toBe(4);
    expect(s.goals).toBe(5);
  });
  it('null shooting / faceoff percentages when nothing was taken', () => {
    const s = windowedSkaterLine(base, log([row('2026-11-01')]), '2026-11-01', '2026-11-01')!;
    expect(s.shootingPct).toBeNull();
    expect(s.faceoffWinPct).toBeNull();
  });
  it('no line for a goalie log or no log; null (incomplete) when a played game lacks a component', () => {
    expect(windowedSkaterLine(base, undefined, '2026-11-01', '2026-11-09')).toBeUndefined();
    expect(windowedSkaterLine(base, log([row('2026-11-01')], 'G'), '2026-11-01', '2026-11-09')).toBeUndefined();
    expect(windowedSkaterLine(base, log([row('2026-11-01', { sog: null })]), '2026-11-01', '2026-11-09')).toBeNull();
  });
});

describe('buildWindowedStatsFile', () => {
  const season = { version: 1, season: '20262027', gameType: 2, fetchedAt: '', source: '', skaters: [base, { ...base, nhlId: 2, name: 'B' }, { ...base, nhlId: 3, name: 'C' }, { ...base, nhlId: 4, name: 'D' }] } as unknown as SkaterStatsFile;
  it('keeps players with games in the window, reports missing and incomplete logs, leaves everyone else out', () => {
    const logs: Record<number, GameLogFile> = {
      1: log([row('2026-11-01', { g: 1 })]),
      2: log([row('2026-10-01')]), // no game in the window
      4: log([row('2026-11-01', { sog: null })]), // incomplete
    };
    const r = buildWindowedStatsFile(season, [1, 2, 3, 4, 99], (id) => logs[id], '2026-11-01', '2026-11-05');
    expect(r.file.skaters.map((s) => s.nhlId)).toEqual([1]);
    expect(r.missing).toEqual([3, 4]);
    expect(r.file.season).toBe('20262027');
  });
});
