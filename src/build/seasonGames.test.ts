import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile } from '../data/format.ts';
import { buildSeasonGames, buildSeasonGamesFromDisk, seasonGamesExpected } from './seasonGames.ts';
import { playerGameLog, seasonGamesMismatch, seasonGamesProblems, type SeasonGamesFile } from './seasonGamesFormat.ts';

// The real committed snapshot (the same data the coverage test and the deploy build check): derive, then try to break the input in every way that must be refused.
const root = new URL('../../', import.meta.url).pathname;
const read = () => {
  const dir = `${root}public/data`;
  const names = ['schedule.json', 'players.json', 'skater-stats.json', 'goalie-stats.json', 'ownership.json', 'player-rater.json', 'gamelogs/manifest.json'];
  const files: Record<string, string> = Object.fromEntries(names.map((n) => [n, readFileSync(`${dir}/${n}`, 'utf8')]));
  const stats = JSON.parse(files['skater-stats.json']!) as { skaters: { nhlId: number }[] };
  for (const s of stats.skaters) if (existsSync(`${dir}/gamelogs/${s.nhlId}.json`)) files[`gamelogs/${s.nhlId}.json`] = readFileSync(`${dir}/gamelogs/${s.nhlId}.json`, 'utf8');
  const goalies = JSON.parse(files['goalie-stats.json']!) as { goalies: { nhlId: number }[] };
  for (const g of goalies.goalies) if (existsSync(`${dir}/gamelogs/${g.nhlId}.json`)) files[`gamelogs/${g.nhlId}.json`] = readFileSync(`${dir}/gamelogs/${g.nhlId}.json`, 'utf8');
  return { release: readFileSync(`${root}data/release.json`, 'utf8'), files };
};
const input = () => structuredClone(read());
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const firstLog = (files: Record<string, string>, kind: 'S' | 'G') => Object.keys(files).find((p) => /^gamelogs\/\d+\.json$/.test(p) && (JSON.parse(files[p]!) as GameLogFile).kind === kind)!;
/** Rewrites one file and its release entry, so only the cross-checks (not the hash) can catch it. */
const rewrite = (i: ReturnType<typeof input>, path: string, change: (j: any) => void) => {
  const j = JSON.parse(i.files[path]!);
  change(j);
  i.files[path] = JSON.stringify(j);
  const rel = JSON.parse(i.release);
  rel.files[path] = { sha256: sha(i.files[path]!), bytes: Buffer.byteLength(i.files[path]!) };
  i.release = JSON.stringify(rel);
};

describe('combined season game file, derived at build time', () => {
  it('derives from the committed snapshot: skaters and goalies, one snapshot, provenance from the release', () => {
    const { file, stats } = buildSeasonGames(read());
    const rel = JSON.parse(read().release) as { snapshotId: string };
    expect(file.snapshotId).toBe(rel.snapshotId);
    expect(file.source.releaseSnapshotId).toBe(rel.snapshotId);
    expect(file.source.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(stats.skaters).toBeGreaterThan(100);
    expect(stats.goalies).toBeGreaterThan(10);
    expect(Object.keys(file.players).length).toBe(stats.players);
    expect(seasonGamesProblems(file)).toEqual([]);
  });

  it('is deterministic: the same files give the same bytes', () => {
    expect(buildSeasonGames(read()).text).toBe(buildSeasonGames(read()).text);
  });

  it('reproduces every source record: each player’s played games come back exactly', () => {
    const i = read();
    const { file } = buildSeasonGames(i);
    for (const [p, text] of Object.entries(i.files)) {
      if (!/^gamelogs\/\d+\.json$/.test(p)) continue;
      const src = JSON.parse(text) as GameLogFile;
      const back = playerGameLog(file, src.nhlId)!;
      expect(back.kind).toBe(src.kind);
      expect(back.games.map((g) => [g[0], g[3], ...g.slice(5)])).toEqual(src.games.filter((g) => g[4] === 'p').map((g) => [g[0], g[3], ...g.slice(5)]));
    }
  });

  it('carries the manifest’s declared pending corrections unchanged', () => {
    const i = read();
    const m = JSON.parse(i.files['gamelogs/manifest.json']!) as { pending?: unknown };
    const { file } = buildSeasonGames(i);
    expect(file.pending ?? null).toEqual(m.pending ?? null);
  });

  it('is expected exactly when the checkout has game logs, and the disk reader agrees with the in-memory one', () => {
    expect(seasonGamesExpected(root)).toBe(true);
    expect(seasonGamesExpected('/nonexistent')).toBe(false);
    expect(buildSeasonGamesFromDisk(root).text).toBe(buildSeasonGames(read()).text);
  });

  describe('refuses', () => {
    it('a game log changed after the release was made (hash mismatch)', () => {
      const i = input();
      const p = firstLog(i.files, 'S');
      i.files[p] = i.files[p]!.replace(/"games":\[\[/, '"games":[[').replace(/\b(\d+)\]/, (_m, d) => `${Number(d) + 1}]`);
      expect(() => buildSeasonGames(i)).toThrow(/release|match/i);
    });
    it('a game log removed from the set', () => {
      const i = input();
      delete i.files[firstLog(i.files, 'S')];
      expect(() => buildSeasonGames(i)).toThrow();
    });
    it('an extra game log the release does not list', () => {
      const i = input();
      i.files['gamelogs/999999999.json'] = i.files[firstLog(i.files, 'S')]!;
      expect(() => buildSeasonGames(i)).toThrow();
    });
    it('a skater log altered with its hash updated to match (so only the totals can catch it)', () => {
      const i = input();
      rewrite(i, firstLog(i.files, 'S'), (j) => { const g = j.games.find((r: unknown[]) => r[4] === 'p'); g[5] = (g[5] as number) + 1; });
      expect(() => buildSeasonGames(i)).toThrow(/declared|differ|total|reconcil/i);
    });
    it('a goalie log altered with its hash updated to match', () => {
      const i = input();
      rewrite(i, firstLog(i.files, 'G'), (j) => { const g = j.games.find((r: unknown[]) => r[4] === 'p'); g[9] = (g[9] as number) + 1; });
      expect(() => buildSeasonGames(i)).toThrow(/declared|differ|total|reconcil/i);
    });
    it('a game log from another snapshot', () => {
      const i = input();
      rewrite(i, firstLog(i.files, 'S'), (j) => { j.snapshotId = '20200101T000000Z-deadbeef'; });
      expect(() => buildSeasonGames(i)).toThrow();
    });
    it('a release manifest that is missing or unreadable', () => {
      expect(() => buildSeasonGames({ ...read(), release: '' })).toThrow(/release/i);
      expect(() => buildSeasonGames({ ...read(), release: '{}' })).toThrow();
    });
  });

  describe('structure and runtime checks', () => {
    const good = () => structuredClone(buildSeasonGames(read()).file) as SeasonGamesFile;
    const firstId = (f: SeasonGamesFile) => Object.keys(f.players)[0]!;
    it('rejects a bad date index, row width, ordering, team index or value', () => {
      let f = good(); f.players[firstId(f)]!.r[0]![0] = 99999; expect(seasonGamesProblems(f).join()).toMatch(/date index/);
      f = good(); f.players[firstId(f)]!.r[0]!.pop(); expect(seasonGamesProblems(f).join()).toMatch(/width/);
      f = good(); f.dates.reverse(); expect(seasonGamesProblems(f).join()).toMatch(/ascending/);
      f = good(); f.players[firstId(f)]!.r[0]![1] = 9999; expect(seasonGamesProblems(f).join()).toMatch(/team index/);
      f = good(); f.players[firstId(f)]!.r[0]![3] = Number.NaN; expect(seasonGamesProblems(f).join()).toMatch(/not a number/);
      f = good(); f.gamesThrough = '2000-01-01'; expect(seasonGamesProblems(f).join()).toMatch(/after gamesThrough/);
    });
    it('the runtime check refuses a file that is not the loaded stats’ snapshot, fetch time, season or night', () => {
      const f = good();
      const ok = { snapshotId: f.snapshotId, fetchedAt: f.statsFetchedAt, gamesThrough: f.gamesThrough, season: f.season };
      expect(seasonGamesMismatch(f, ok)).toEqual([]);
      expect(seasonGamesMismatch(f, { ...ok, snapshotId: 'other' }).length).toBe(1);
      expect(seasonGamesMismatch(f, { ...ok, snapshotId: undefined }).length).toBe(1);
      expect(seasonGamesMismatch(f, { ...ok, fetchedAt: '2020-01-01T00:00:00Z' }).length).toBe(1);
      expect(seasonGamesMismatch(f, { ...ok, gamesThrough: '1999-01-01' }).length).toBe(1);
      expect(seasonGamesMismatch(f, { ...ok, season: '19991999' }).length).toBe(1);
    });
  });
});
