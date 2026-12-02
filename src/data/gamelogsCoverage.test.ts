import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogManifest, PlayerRaterFile, SkaterStatsFile } from './format.ts';

// The published Player Card game logs against the published season totals (2026-12-02): a full-season log adds up to the stats file. Tolerant of the small, temporary
// differences a late stat correction or a night in progress can cause, strict about the structure.
const dir = new URL('../../public/data/', import.meta.url);
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, dir), 'utf8')) as T;
const stats = read<SkaterStatsFile>('skater-stats.json');
const rater = read<PlayerRaterFile>('player-rater.json');
const manifest = read<GameLogManifest>('gamelogs/manifest.json');
const files = readdirSync(new URL('gamelogs/', dir)).filter((f) => /^\d+\.json$/.test(f)).map((f) => read<GameLogFile>(`gamelogs/${f}`));

describe('published game logs', () => {
  it('are one snapshot with the stats and the Player Rater, one file per player', () => {
    expect(manifest.snapshotId).toBe(stats.snapshotId);
    expect(manifest.snapshotId).toBe(rater.snapshotId);
    expect(manifest.players).toBe(files.length);
    expect(files.every((f) => f.snapshotId === manifest.snapshotId)).toBe(true);
  });
  it('every skater with stats has a log whose played games are the season GP', () => {
    const byId = new Map(files.map((f) => [f.nhlId, f]));
    const bad = stats.skaters.filter((s) => (byId.get(s.nhlId)?.games.filter((g) => g[4] === 'p').length ?? -1) !== s.gamesPlayed);
    expect(bad.length / stats.skaters.length).toBeLessThan(0.01);
  });
  it('a log adds up to the season totals (G A PPP PPG SHG SHP SOG HIT BLK PIM +/- GWG FOW FOL)', () => {
    const byId = new Map(files.map((f) => [f.nhlId, f]));
    const fields: [number, keyof SkaterStatsFile['skaters'][number]][] = [[0, 'goals'], [1, 'assists'], [2, 'ppPoints'], [3, 'ppGoals'], [4, 'shGoals'], [5, 'shPoints'], [6, 'shots'], [7, 'hits'], [8, 'blockedShots'], [9, 'penaltyMinutes'], [10, 'plusMinus'], [11, 'gameWinningGoals'], [12, 'faceoffWins'], [13, 'faceoffLosses']];
    for (const [i, key] of fields) {
      let compared = 0;
      let equal = 0;
      for (const s of stats.skaters) {
        const f = byId.get(s.nhlId);
        const total = s[key];
        if (!f || typeof total !== 'number') continue;
        compared++;
        if (f.games.filter((g) => g[4] === 'p').reduce((a, g) => a + (g[5 + i] as number), 0) === total) equal++;
      }
      expect(compared, String(key)).toBeGreaterThan(500);
      expect(equal / compared, String(key)).toBeGreaterThan(0.99);
    }
  });
  it('goalie shutouts and losses add up to the season report', () => {
    let compared = 0;
    let equal = 0;
    for (const f of files.filter((x) => x.kind === 'G')) {
      const row = rater.goalies[`nhl-${f.nhlId}`]?.s;
      if (!row) continue;
      compared++;
      const played = f.games.filter((g) => g[4] === 'p');
      if (played.reduce((a, g) => a + (g[13] as number), 0) === row[7] && played.reduce((a, g) => a + (g[7] as number), 0) === row[8]) equal++;
    }
    expect(compared).toBeGreaterThan(30);
    expect(equal / compared).toBeGreaterThan(0.97);
  });
  it('have every number for the games played, and no unavailable games, once the season has been upgraded', () => {
    let rows = 0;
    let missing = 0;
    let unavailable = 0;
    for (const f of files) for (const g of f.games) {
      if (g[4] === 'u') unavailable++;
      if (g[4] !== 'p') continue;
      rows++;
      if (g.slice(5).some((v) => v === null)) missing++;
    }
    expect(rows).toBeGreaterThan(10000);
    expect(missing / rows).toBeLessThan(0.01);
    expect(unavailable / rows).toBeLessThan(0.01);
  });
});
