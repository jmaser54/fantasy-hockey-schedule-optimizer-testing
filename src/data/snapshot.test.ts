import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile, SkaterStatsFile } from './format.ts';
import { newSnapshotId, pairProblems, SNAPSHOT_ID_PATTERN, SNAPSHOT_IDS_REQUIRED, snapshotMismatch } from './snapshot.ts';
import { validatePlayerRater, validateSkaterStats } from './validate.ts';

const ID = '20261201T061112Z-a3f9c2e1';
const ID2 = '20261201T121112Z-0b1c2d3e';
const stats = (o: Partial<SkaterStatsFile> = {}, gp: Record<number, number> = { 1: 20, 2: 18, 3: 5 }): SkaterStatsFile =>
  ({ version: 1, season: '20262027', gameType: 2, fetchedAt: '2026-12-01T06:11:12.554Z', source: 's', snapshotId: ID, skaters: Object.entries(gp).map(([id, g]) => ({ nhlId: Number(id), gamesPlayed: g })), ...o }) as unknown as SkaterStatsFile;
const rater = (o: Partial<PlayerRaterFile> = {}, gp: Record<number, number> = { 1: 20, 2: 18, 3: 5 }): PlayerRaterFile =>
  ({ version: 2, season: '20262027', generatedAt: '2026-12-01T06:11:45.000Z', gamesThrough: '2026-11-30', snapshotId: ID, statsFetchedAt: '2026-12-01T06:11:12.554Z', periods: { d30: null, d15: null, d7: null, seasonFetchedAt: 'x' }, goalies: {}, skaters: Object.fromEntries(Object.entries(gp).map(([id, g]) => [`nhl-${id}`, { pos: 'F', s: [g] }])), ...o }) as unknown as PlayerRaterFile;

describe('snapshot ids', () => {
  it('are unique, time-stamped and well formed', () => {
    const a = newSnapshotId(new Date('2026-12-01T06:11:12.554Z'), 'A3F9C2E1');
    expect(a).toBe(ID);
    expect(SNAPSHOT_ID_PATTERN.test(a)).toBe(true);
    const many = new Set(Array.from({ length: 500 }, () => newSnapshotId(new Date('2026-12-01T06:11:12Z'))));
    expect(many.size).toBe(500); // the same second still gives a different id
    for (const id of many) expect(SNAPSHOT_ID_PATTERN.test(id)).toBe(true);
    expect(SNAPSHOT_ID_PATTERN.test('20261201T061112Z-xyz')).toBe(false);
  });
});

describe('pairProblems', () => {
  it('a pair built from one snapshot has no problems (ids required or not)', () => {
    expect(pairProblems(stats(), rater(), { requireIds: true })).toEqual([]);
    expect(pairProblems(stats(), rater(), { requireIds: false })).toEqual([]);
  });
  it('the snapshot id is the primary proof: different ids fail even when every GP agrees', () => {
    const p = pairProblems(stats(), rater({ snapshotId: ID2 }), { requireIds: true });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/snapshot mismatch/);
  });
  it('the same id does not hide different content: GP, missing and extra skaters are caught independently', () => {
    expect(pairProblems(stats(), rater({}, { 1: 20, 2: 17, 3: 5 }), { requireIds: true }).join()).toMatch(/1 skaters have different season GP.*nhl-2: stats 18, rater 17/);
    expect(pairProblems(stats(), rater({}, { 1: 20, 2: 18 }), { requireIds: true }).join()).toMatch(/1 skaters with games are in skater-stats.json but not player-rater.json/);
    expect(pairProblems(stats(), rater({}, { 1: 20, 2: 18, 3: 5, 4: 9 }), { requireIds: true }).join()).toMatch(/1 skaters are in player-rater.json but not skater-stats.json/);
  });
  it('the stats time the rater was built from must be the stats file\'s own fetchedAt', () => {
    expect(pairProblems(stats(), rater({ statsFetchedAt: '2026-12-01T05:55:05.672Z' }), { requireIds: true }).join()).toMatch(/built from stats fetched 2026-12-01T05:55:05.672Z/);
  });
  it('season must agree', () => {
    expect(pairProblems(stats(), rater({ season: '20252026' }), { requireIds: true }).join()).toMatch(/season mismatch/);
  });
  it('requireIds: a file without ids fails; before it, legacy files pass but a half-migrated pair never does', () => {
    const legacyStats = stats({ snapshotId: undefined });
    const legacyRater = rater({ snapshotId: undefined, statsFetchedAt: undefined });
    expect(pairProblems(legacyStats, legacyRater, { requireIds: false })).toEqual([]);
    expect(pairProblems(legacyStats, legacyRater, { requireIds: true }).join()).toMatch(/no snapshotId[\s\S]*no snapshotId[\s\S]*no statsFetchedAt/);
    expect(pairProblems(stats(), legacyRater, { requireIds: false }).join()).toMatch(/only skater-stats.json has a snapshotId/);
    expect(pairProblems(legacyStats, rater(), { requireIds: false }).join()).toMatch(/only player-rater.json has a snapshotId/);
  });
  it('a malformed id is an error; players with no games are ignored', () => {
    expect(pairProblems(stats({ snapshotId: 'abc' }), rater(), { requireIds: true }).join()).toMatch(/malformed snapshotId/);
    expect(pairProblems(stats({}, { 1: 20, 2: 0 }), rater({}, { 1: 20 }), { requireIds: true })).toEqual([]);
  });
  it('the committed files are one snapshot, with ids (required since the first coordinated publication)', () => {
    expect(SNAPSHOT_IDS_REQUIRED).toBe(true);
    const s = JSON.parse(readFileSync('public/data/skater-stats.json', 'utf8'));
    const r = JSON.parse(readFileSync('public/data/player-rater.json', 'utf8'));
    expect(pairProblems(s, r)).toEqual([]);
    expect(s.snapshotId).toBe(r.snapshotId);
    expect(r.statsFetchedAt).toBe(s.fetchedAt);
  });
});

describe('the app check', () => {
  it('compares only when both files carry an id', () => {
    expect(snapshotMismatch(ID, ID)).toBe(false);
    expect(snapshotMismatch(ID, ID2)).toBe(true);
    expect(snapshotMismatch(undefined, ID)).toBe(false);
    expect(snapshotMismatch(ID, undefined)).toBe(false);
  });
});

describe('validators accept the new fields and reject malformed ones', () => {
  it('stats and rater snapshotId / statsFetchedAt', () => {
    expect(validatePlayerRater(rater(), {}).errors.filter((e) => /snapshot|statsFetchedAt/.test(e))).toEqual([]);
    expect(validatePlayerRater(rater({ snapshotId: 'nope' }), {}).errors.join()).toMatch(/malformed snapshotId/);
    expect(validatePlayerRater(rater({ statsFetchedAt: 'nope' }), {}).errors.join()).toMatch(/statsFetchedAt/);
    expect(validateSkaterStats(stats({ snapshotId: 'nope' }), {}).errors.join()).toMatch(/malformed snapshotId/);
  });
});

describe('the completed-night cutoff (dataThrough), 2026-12-06', () => {
  it('the stats and the Player Rater must end at the same date; a file from before the cutoff is not compared', () => {
    expect(pairProblems(stats({ dataThrough: '2026-11-30' }), rater(), { requireIds: true })).toEqual([]);
    expect(pairProblems(stats({ dataThrough: '2026-12-01' }), rater(), { requireIds: true }).join()).toMatch(/cutoff mismatch/);
    expect(pairProblems(stats({ dataThrough: '2026-11-30' }), rater({ gamesThrough: null }), { requireIds: true }).join()).toMatch(/no date/);
    expect(pairProblems(stats(), rater({ gamesThrough: '2026-11-29' }), { requireIds: true })).toEqual([]);
  });
  it('validators: a malformed date, a cutoff that moves back, and a file that drops the cutoff are errors', () => {
    const file = (o: Record<string, unknown>) => ({ ...stats(), skaters: [], ...o });
    expect(validateSkaterStats(file({ dataThrough: 'yesterday' })).errors.join()).toMatch(/malformed dataThrough/);
    expect(validateSkaterStats(file({ dataThrough: '2026-12-04' }), { previous: file({ dataThrough: '2026-12-05' }) as never }).errors.join()).toMatch(/moved back from 2026-12-05 to 2026-12-04/);
    expect(validateSkaterStats(file({}), { previous: file({ dataThrough: '2026-12-05' }) as never }).errors.join()).toMatch(/none/);
    expect(validateSkaterStats(file({ dataThrough: '2026-12-05' }), { previous: file({ dataThrough: '2026-12-05' }) as never }).errors.join()).not.toMatch(/cutoff/);
    expect(validateSkaterStats(file({ dataThrough: '2026-12-06' }), { previous: file({ dataThrough: '2026-12-05' }) as never }).errors.join()).not.toMatch(/cutoff/);
    expect(validateSkaterStats(file({}), { previous: file({}) as never }).errors.join()).not.toMatch(/cutoff/);
  });
});
