import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnershipFile, PlayerRaterFile } from '../format.ts';
import { httpGetJson, latestPastNight, ownershipSourceProblems, raterSourceProblems, syncPlayerRaterFiles, type SyncConfig } from './syncPlayerRater.ts';

const SEASON = '20262027';
const NOW = new Date('2026-11-29T15:00:00Z');

/** A valid version-2 file with enough players to pass the coverage check. */
function rater(over: Partial<PlayerRaterFile> = {}, tweak = 0): PlayerRaterFile {
  const skaters: PlayerRaterFile['skaters'] = {};
  for (let i = 1; i <= 320; i++) skaters[`nhl-${i}`] = { pos: 'F', s: [20, 10 + tweak, 12, 22, 6, 1, 60, 15, 9, 8, 3, 150, 22000, 3, 1, 2, 140, 0] };
  const goalies: PlayerRaterFile['goalies'] = {};
  for (let i = 1; i <= 35; i++) goalies[`nhl-${1000 + i}`] = { s: [15, 14, 8, 400, 430, 35, 50000, 1, 4, 2] };
  return { version: 2, season: SEASON, generatedAt: '2026-11-29T10:34:00Z', gamesThrough: '2026-11-28', periods: { d30: null, d15: null, d7: null, seasonFetchedAt: '2026-11-29T10:34:00Z' }, skaters, goalies, ...over };
}
function ownership(over: Partial<OwnershipFile> = {}, pct = 50): OwnershipFile {
  const players: OwnershipFile['players'] = {};
  for (let i = 1; i <= 320; i++) players[`nhl-${i}`] = { espnId: 5000 + i, pct };
  return { version: 1, season: SEASON, fetchedAt: '2026-11-29T10:20:00Z', source: 'test', players, ...over };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sync-rater-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const cfg = (sources: Record<string, unknown | Error>, over: Partial<SyncConfig> = {}): SyncConfig => ({
  raterUrl: 'https://src/player-rater.json',
  ownershipUrl: 'https://src/ownership.json',
  outDir: dir,
  season: SEASON,
  latestPastNight: '2026-11-28',
  now: NOW,
  getJson: async (url) => {
    const v = sources[url.endsWith('ownership.json') ? 'ownership' : 'rater'];
    if (v instanceof Error) throw v;
    return v;
  },
  ...over,
});
const read = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const exists = (name: string) => readFile(join(dir, name), 'utf8').then(() => true, () => false);
const by = (r: Awaited<ReturnType<typeof syncPlayerRaterFiles>>, f: string) => r.find((o) => o.file === f)!;

describe('sync player-rater.json and ownership.json', () => {
  it('writes both valid, current files when none exist', async () => {
    const r = await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    expect(r.map((o) => o.status)).toEqual(['updated', 'updated']);
    expect(r.some((o) => o.failed)).toBe(false);
    expect((await read('player-rater.json')).gamesThrough).toBe('2026-11-28');
    expect(Object.keys((await read('ownership.json')).players)).toHaveLength(320);
  });

  it('writes nothing when the content is unchanged, ignoring build and read times', async () => {
    await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    const again = await syncPlayerRaterFiles(cfg({ rater: rater({ generatedAt: '2026-11-29T14:00:00Z' }), ownership: ownership({ fetchedAt: '2026-11-29T14:00:00Z' }) }));
    expect(again.map((o) => o.status)).toEqual(['unchanged', 'unchanged']);
    expect((await read('player-rater.json')).generatedAt).toBe('2026-11-29T10:34:00Z'); // the file was not rewritten
    expect((await read('ownership.json')).fetchedAt).toBe('2026-11-29T10:20:00Z');
  });

  it('updates a file whose content changed', async () => {
    await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    const next = await syncPlayerRaterFiles(cfg({ rater: rater({ generatedAt: '2026-11-29T14:00:00Z' }, 1), ownership: ownership({ fetchedAt: '2026-11-29T14:00:00Z' }, 60) }));
    expect(next.map((o) => o.status)).toEqual(['updated', 'updated']);
    expect((await read('player-rater.json')).skaters['nhl-1'].s[1]).toBe(11);
    expect((await read('ownership.json')).players['nhl-1'].pct).toBe(60);
  });

  it('keeps existing files and reports failures on network errors', async () => {
    await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    const before = [await readFile(join(dir, 'player-rater.json'), 'utf8'), await readFile(join(dir, 'ownership.json'), 'utf8')];
    const r = await syncPlayerRaterFiles(cfg({ rater: new Error('HTTP 503'), ownership: new Error('download failed') }));
    expect(r.map((o) => [o.status, o.failed])).toEqual([['kept', true], ['kept', true]]);
    expect(by(r, 'player-rater.json').message).toContain('HTTP 503');
    expect([await readFile(join(dir, 'player-rater.json'), 'utf8'), await readFile(join(dir, 'ownership.json'), 'utf8')]).toEqual(before);
  });

  it('rejects unparseable, wrong-season, unsupported-version and thin files, keeping the old ones', async () => {
    await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    const before = await readFile(join(dir, 'player-rater.json'), 'utf8');
    for (const bad of [
      'not an object',
      rater({ season: '20252026' }),
      rater({ version: 99 }),
      { ...rater(), skaters: Object.fromEntries(Object.entries(rater().skaters).slice(0, 10)) }, // 10 skaters: below the coverage floor
    ]) {
      const r = await syncPlayerRaterFiles(cfg({ rater: bad, ownership: ownership() }));
      expect(by(r, 'player-rater.json')).toMatchObject({ status: 'kept', failed: true });
      expect(await readFile(join(dir, 'player-rater.json'), 'utf8')).toBe(before);
    }
    const o = await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership({ version: 7 }) }));
    expect(by(o, 'ownership.json')).toMatchObject({ status: 'kept', failed: true });
    expect(by(o, 'ownership.json').message).toMatch(/Unsupported ownership version/);
  });

  it('rejects a stale Player Rater source by gamesThrough, not generatedAt', async () => {
    // Built an hour ago but only through 11-24, while games were played on 11-28: stale.
    const stale = rater({ generatedAt: '2026-11-29T14:00:00Z', gamesThrough: '2026-11-24' });
    const r = await syncPlayerRaterFiles(cfg({ rater: stale, ownership: ownership() }));
    expect(by(r, 'player-rater.json')).toMatchObject({ status: 'kept', failed: true });
    expect(by(r, 'player-rater.json').message).toContain('stale: games through 2026-11-24');
    expect(await exists('player-rater.json')).toBe(false); // nothing existed, nothing was written
    // An old generatedAt is fine when gamesThrough is current (the build only rewrites on changes).
    const ok = await syncPlayerRaterFiles(cfg({ rater: rater({ generatedAt: '2026-11-20T00:00:00Z', gamesThrough: '2026-11-27' }), ownership: ownership() }));
    expect(by(ok, 'player-rater.json').status).toBe('updated'); // one night behind is inside the allowed lag
  });

  it('accepts a source with no game nights only before the first night, and honors the lag setting', () => {
    const base = { season: SEASON, latestPastNight: null as string | null };
    expect(raterSourceProblems(rater({ gamesThrough: null }), base)).toEqual([]);
    expect(raterSourceProblems(rater({ gamesThrough: null }), { ...base, latestPastNight: '2026-11-28' })[0]).toContain('no game nights yet');
    expect(raterSourceProblems(rater({ gamesThrough: '2026-11-26' }), { ...base, latestPastNight: '2026-11-28' })).toEqual([]);
    expect(raterSourceProblems(rater({ gamesThrough: '2026-11-26' }), { ...base, latestPastNight: '2026-11-28', maxLagDays: 1 })[0]).toContain('stale');
  });

  it('applies the ownership freshness rule (48 hours)', () => {
    const c = { season: SEASON, now: NOW };
    expect(ownershipSourceProblems(ownership({ fetchedAt: '2026-11-27T16:00:00Z' }), c)).toEqual([]);
    expect(ownershipSourceProblems(ownership({ fetchedAt: '2026-11-27T14:00:00Z' }), c)[0]).toContain('stale');
    expect(ownershipSourceProblems(ownership({ players: { 'nhl-1': { espnId: 1, pct: 5 } } }), c)[0]).toContain('only 1 players');
  });

  it('keeps a newer existing file instead of replacing it with an older source', async () => {
    await syncPlayerRaterFiles(cfg({ rater: rater({ gamesThrough: '2026-11-28' }, 1), ownership: ownership({ fetchedAt: '2026-11-29T12:00:00Z' }, 60) }));
    const r = await syncPlayerRaterFiles(cfg({ rater: rater({ gamesThrough: '2026-11-27' }, 2), ownership: ownership({ fetchedAt: '2026-11-29T09:00:00Z' }, 70) }));
    expect(r.map((o) => o.status)).toEqual(['kept', 'kept']);
    expect((await read('player-rater.json')).skaters['nhl-1'].s[1]).toBe(11);
    expect((await read('ownership.json')).players['nhl-1'].pct).toBe(60);
  });

  it('replaces an existing file that is invalid or for another season', async () => {
    await writeFile(join(dir, 'player-rater.json'), JSON.stringify(rater({ season: '20252026', gamesThrough: '2026-12-30' })));
    await writeFile(join(dir, 'ownership.json'), '{broken');
    const r = await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: ownership() }));
    expect(r.map((o) => o.status)).toEqual(['updated', 'updated']);
  });

  it('treats the two files independently: ownership failing never blocks the Player Rater', async () => {
    const r = await syncPlayerRaterFiles(cfg({ rater: rater(), ownership: new Error('HTTP 404') }));
    expect(by(r, 'player-rater.json').status).toBe('updated');
    expect(by(r, 'ownership.json')).toMatchObject({ status: 'kept', failed: true });
    expect(await exists('ownership.json')).toBe(false);
  });
});

describe('download and schedule helpers', () => {
  it('retries failed downloads and then reports the last error', async () => {
    const calls = vi.fn()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ a: 1 }) });
    expect(await httpGetJson({ delayMs: 0, fetchImpl: calls as unknown as typeof fetch })('https://x')).toEqual({ a: 1 });
    const bad = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    await expect(httpGetJson({ attempts: 2, delayMs: 0, fetchImpl: bad as unknown as typeof fetch })('https://x')).rejects.toThrow(/after 2 attempts: HTTP 503/);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it('finds the latest game night before today', () => {
    const games = [{ date: '2026-11-26' }, { date: '2026-11-28' }, { date: '2026-11-29' }, { date: '2026-12-01' }];
    expect(latestPastNight(games, '2026-11-29')).toBe('2026-11-28');
    expect(latestPastNight(games, '2026-11-26')).toBeNull();
  });
});
