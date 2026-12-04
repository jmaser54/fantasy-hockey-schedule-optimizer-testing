import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogManifest, GoalieStatsFile, PlayerRaterFile, SkaterStatsFile } from './format.ts';
import { assess, findGoalieMismatches, findMismatches } from './pipeline/totalsReconcile.ts';

// The published Player Card game logs against the published season totals (2026-12-02): a full-season log adds up to the stats file. Tolerant of the small, temporary
// differences a late stat correction or a night in progress can cause, strict about the structure.
const dir = new URL('../../public/data/', import.meta.url);
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, dir), 'utf8')) as T;
const stats = read<SkaterStatsFile>('skater-stats.json');
const goalieStats = read<GoalieStatsFile>('goalie-stats.json');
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
  it('every additive statistic adds up to its season total, except differences the pipeline has declared as pending NHL corrections', () => {
    // Exact for all 14 statistics (2026-12-04; it was a 99% share of players per statistic). The NHL revises official scoring 12 to 30 hours after a game, so the
    // refresh tracks a difference until the revision reaches the per-game rows (src/data/pipeline/totalsReconcile.ts) and declares it in the manifest while it
    // does: every difference found here must be declared with exactly these numbers, and nothing declared may have stopped differing.
    const byId = new Map(files.map((f) => [f.nhlId, f]));
    const found = [...findMismatches(stats.skaters, byId), ...findGoalieMismatches(goalieStats.goalies, byId)]; // skaters and goalies (2026-12-04), exact
    const declared = manifest.pending ?? [];
    const key = (x: { nhlId: number; kind?: string; stat: string; total: number; logSum: number }) => `${x.kind ?? 'S'}:${x.nhlId}:${x.stat}:${x.total}:${x.logSum}`;
    expect(found.map(key).sort(), 'differences the manifest does not declare (or declares with other numbers)').toEqual(declared.map(key).sort());
    expect(stats.skaters.filter((s) => byId.has(s.nhlId)).length).toBeGreaterThan(500);
    // A declared difference is within the rules: at most a few days old, not widespread, no larger than a scorer's correction.
    const day = manifest.generatedAt.slice(0, 10);
    const pending = Object.fromEntries(declared.map((d) => [`${d.nhlId}:${d.stat}`, { ...d, firstSeenAt: d.firstSeenDayEt, firstAbsDiff: Math.abs(d.total - d.logSum), maxAbsDiff: Math.abs(d.total - d.logSum), nights: [] }])) as never;
    expect(assess(pending, stats.skaters.length, day).level, 'declared differences').not.toBe('block');
  });
  it('every goalie statistic and the games played add up exactly to the goalie season report, except declared pending corrections', () => {
    // Exact for all nine goalie statistics and the season games played (2026-12-04; it was shutouts and losses for 97% of goalies). Declared goalie differences are checked with the skaters' above.
    const byId = new Map(files.map((f) => [f.nhlId, f]));
    const found = findGoalieMismatches(goalieStats.goalies, byId);
    const declared = (manifest.pending ?? []).filter((d) => d.kind === 'G');
    const key = (x: { nhlId: number; stat: string; total: number; logSum: number }) => `${x.nhlId}:${x.stat}:${x.total}:${x.logSum}`;
    expect(found.map(key).sort(), 'goalie differences the manifest does not declare').toEqual(declared.map(key).sort());
    expect(goalieStats.goalies.filter((g) => byId.has(g.nhlId)).length).toBeGreaterThan(30);
    expect(goalieStats.snapshotId).toBe(manifest.snapshotId);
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
