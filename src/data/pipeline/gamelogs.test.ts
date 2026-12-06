import { describe, expect, it } from 'vitest';
import type { PlayersFile } from '../format.ts';
import { validateGameLogs } from '../validate.ts';
import type { GameRecord, GoalieLine, SkaterLine } from './gamelog.ts';
import { buildGameLogs, goalieValues, skaterValues } from './gamelogs.ts';
import { emptyWindow } from './insightsWindow.ts';

// team, g, a, a1, a2, pts, evPts, ppp, sog, hit, blk, pim, pm, toi, evToi, ppToi, shToi, evG, ppG, shp, gwg, fow, fol
const sk = (team: string, o: { g?: number; a?: number; evG?: number; ppG?: number; ppp?: number; shp?: number; sog?: number; toi?: number; gwg?: number; fow?: number | null; fol?: number | null } = {}): SkaterLine => {
  const { g = 0, a = 0, evG = g, ppG = 0, ppp = ppG, shp = 0, sog = 2, toi = 1000, gwg = 0, fow = 0, fol = 0 } = o;
  return [team, g, a, a, 0, g + a, g + a - ppp - shp, ppp, sog, 3, 2, 4, -1, toi, toi - 100, 60, 40, evG, ppG, shp, gwg, fow, fol];
};
const gl = (team: string, o: { gs?: number; sv?: number; sa?: number; ga?: number; toi?: number; result?: 'W' | 'L' | 'OTL' | null; so?: number | null | 'none' } = {}): GoalieLine => {
  const { gs = 1, sv = 20, sa = 22, ga = 2, toi = 3600, result = 'W', so = 0 } = o;
  return so === 'none' ? [team, gs, sv, sa, ga, toi, result] : [team, gs, sv, sa, ga, toi, result, so];
};
const rec = (date: string, home: string, away: string, skaters: Record<string, SkaterLine>, goalies: Record<string, GoalieLine>): GameRecord => ({
  date, teamIds: {}, teams: { [home]: { home: true, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null }, [away]: { home: false, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null } }, skaters, goalies,
});
const SCHEDULE = {
  games: [
    { id: '2026020001', date: '2026-11-01', home: 'AAA', away: 'BBB' },
    { id: '2026020002', date: '2026-11-02', home: 'CCC', away: 'AAA' },
    { id: '2026020003', date: '2026-11-03', home: 'BBB', away: 'AAA' },
    { id: '2026020004', date: '2026-11-04', home: 'CCC', away: 'BBB' },
    { id: '2026020005', date: '2026-11-05', home: 'AAA', away: 'CCC' }, // not stored: missing game data
    { id: '2026020006', date: '2026-11-09', home: 'AAA', away: 'CCC' }, // after gamesThrough
  ],
};
const PLAYERS = {
  players: [
    { id: 'nhl-1', name: 'Stays', team: 'AAA', positions: ['C'], nhlId: 1 },
    { id: 'nhl-2', name: 'Traded', team: 'BBB', positions: ['LW'], nhlId: 2 },
    { id: 'nhl-3', name: 'Defense', team: 'AAA', positions: ['D'], nhlId: 3 },
    { id: 'nhl-4', name: 'Gone', team: 'CCC', positions: ['RW'], nhlId: 4 }, // appeared for AAA, now elsewhere in the directory
    { id: 'nhl-10', name: 'Starter', team: 'AAA', positions: ['G'], nhlId: 10 },
    { id: 'nhl-11', name: 'Backup', team: 'AAA', positions: ['G'], nhlId: 11 },
  ],
} as unknown as PlayersFile;
const state = emptyWindow('20262027');
state.nights['2026-11-01'] = { '2026020001': rec('2026-11-01', 'AAA', 'BBB', { 1: sk('AAA', { g: 2, evG: 1, ppG: 1, a: 1 }), 2: sk('AAA', { g: 0 }), 3: sk('AAA', { a: 2 }), 4: sk('AAA') }, { 10: gl('AAA', { so: 1, ga: 0, sa: 25, sv: 25 }) }) };
state.nights['2026-11-02'] = { '2026020002': rec('2026-11-02', 'CCC', 'AAA', { 3: sk('AAA', { g: 3, evG: 1, ppG: 1 }) }, { 10: gl('AAA', { ga: 4, sv: 18, sa: 22, result: 'L' }) }) };
state.nights['2026-11-03'] = { '2026020003': rec('2026-11-03', 'BBB', 'AAA', { 1: [...sk('AAA', { g: 1 }).slice(0, 20)] as unknown as SkaterLine, 3: sk('AAA') }, { 10: gl('AAA', { gs: 1, ga: 3, sv: 10, sa: 13, toi: 1500, result: null, so: 0 }), 11: gl('AAA', { gs: 0, sv: 8, sa: 8, ga: 0, toi: 2100, result: 'W', so: 0 }) }) };
state.nights['2026-11-04'] = { '2026020004': rec('2026-11-04', 'CCC', 'BBB', { 2: sk('BBB', { a: 1 }), 4: sk('CCC', { g: 1 }) }, { 12: gl('CCC') }) };
const build = (extra: Partial<Parameters<typeof buildGameLogs>[0]> = {}) => buildGameLogs({ state, schedule: SCHEDULE, players: PLAYERS, season: '20262027', snapshotId: '20261202T044822Z-c9e9af75', statsFetchedAt: '2026-12-02T04:48:22.561Z', gamesThrough: '2026-11-05', ...extra });

describe('skater and goalie game values', () => {
  it('skaterValues: G A PPP PPG SHG SHP SOG HIT BLK PIM +/- GWG FOW FOL TOI, with SHG = G - EVG - PPG', () => {
    expect(skaterValues(sk('AAA', { g: 3, evG: 1, ppG: 1, a: 2, ppp: 2, shp: 1, sog: 5, toi: 1234, gwg: 1, fow: 7, fol: 4 }))).toEqual([3, 2, 2, 1, 1, 1, 5, 3, 2, 4, -1, 1, 7, 4, 1234]);
    expect(skaterValues(sk('AAA', { g: 2, evG: 1, ppG: 1 }))[4]).toBe(0);
  });
  it('a line stored before GWG / FOW / FOL existed has those as null, never 0', () => {
    const v = skaterValues(sk('AAA', { g: 1 }).slice(0, 20) as unknown as SkaterLine);
    expect(v.slice(11, 14)).toEqual([null, null, null]);
    expect(v[0]).toBe(1);
  });
  it('a faceoff report that was missing leaves FOW / FOL null', () => {
    expect(skaterValues(sk('AAA', { fow: null, fol: null })).slice(12, 14)).toEqual([null, null]);
  });
  it('goalieValues: GS W L OTL SV SA GA TOI SO, W / L / OTL only from the official result', () => {
    expect(goalieValues(gl('AAA', { result: 'W', so: 1, ga: 0 }))).toEqual([1, 1, 0, 0, 20, 22, 0, 3600, 1]);
    expect(goalieValues(gl('AAA', { result: 'OTL' }))).toEqual([1, 0, 0, 1, 20, 22, 2, 3600, 0]);
    expect(goalieValues(gl('AAA', { gs: 0, result: null }))).toEqual([0, 0, 0, 0, 20, 22, 2, 3600, 0]); // a relief appearance without a decision
    expect(goalieValues(gl('AAA', { so: 'none' })).at(-1)).toBeNull(); // stored before the official shutout was kept
  });
});

describe('buildGameLogs', () => {
  const { files, manifest } = build();
  const rows = (id: number) => files.get(id)!.games.map((r) => `${r[0].slice(5)} ${r[3]}${r[2] ? ' vs ' : ' @ '}${r[1]} ${r[4]}`);

  it('lists every team game from the first appearance on: played, missed (a stored game without the player), and unavailable (a game not stored)', () => {
    expect(rows(1)).toEqual(['11-01 AAA vs BBB p', '11-02 AAA @ CCC m', '11-03 AAA @ BBB p', '11-05 AAA vs CCC u']);
  });
  it('a missed game is a genuine non-appearance and an unstored game is never called missed', () => {
    const r = files.get(1)!.games;
    expect(r[1]).toHaveLength(5); // no values
    expect(r[3]![4]).toBe('u');
    expect(r.filter((x) => x[4] === 'm')).toHaveLength(1);
  });
  it('an actual zero stays 0 for a player who appeared', () => {
    const second = files.get(2)!.games[0]!;
    expect(second[4]).toBe('p');
    expect(second.slice(5, 7)).toEqual([0, 0]); // G, A
  });
  it('a traded player: AAA games up to the last AAA appearance, BBB games from the first BBB appearance, none from the gap', () => {
    expect(rows(2)).toEqual(['11-01 AAA vs BBB p', '11-04 BBB @ CCC p']);
    // no AAA games after he left (11-02, 11-03), no BBB game before he joined (11-01 as BBB, 11-03 as BBB)
  });
  it('the stint of the current team runs to the latest game night; a player who is elsewhere ends at the last appearance', () => {
    expect(files.get(1)!.games.at(-1)![0]).toBe('2026-11-05'); // current team AAA: affiliated after the last appearance
    expect(rows(4)).toEqual(['11-01 AAA vs BBB p', '11-04 CCC vs BBB p', '11-05 CCC @ AAA u']); // AAA ends at the last AAA appearance; CCC is his team now
    expect(rows(12)).toEqual(['11-04 CCC vs BBB p']); // a goalie no longer in the directory ends at his last appearance
  });
  it('games after gamesThrough are not listed', () => {
    expect(files.get(1)!.games.some((r) => r[0] > '2026-11-05')).toBe(false);
  });
  it('a goalie log: the starter, a relief appearance without a decision, and the backup who did not play every game', () => {
    expect(rows(10)).toEqual(['11-01 AAA vs BBB p', '11-02 AAA @ CCC p', '11-03 AAA @ BBB p', '11-05 AAA vs CCC u']);
    const g1 = files.get(10)!.games[0]!;
    expect(g1.slice(5)).toEqual([1, 1, 0, 0, 25, 25, 0, 3600, 1]); // shutout
    expect(files.get(10)!.games[1]!.slice(5)[2]).toBe(1); // a loss
    expect(files.get(10)!.games[2]!.slice(5)).toEqual([1, 0, 0, 0, 10, 13, 3, 1500, 0]); // pulled: no result, no shutout
    expect(rows(11)).toEqual(['11-03 AAA @ BBB p', '11-05 AAA vs CCC u']);
    expect(files.get(11)!.games[0]!.slice(5)).toEqual([0, 1, 0, 0, 8, 8, 0, 2100, 0]); // relief appearance with the official win: a win, not a shutout
    expect(files.get(11)!.kind).toBe('G');
  });
  it('a defenseman is marked for the DEF category', () => {
    expect(files.get(3)!.d).toBe(true);
    expect(files.get(1)!.d).toBeUndefined();
  });
  it('carries only the documented fields and the snapshot id', () => {
    const f = files.get(1)!;
    expect(Object.keys(f).sort()).toEqual(['games', 'gamesThrough', 'kind', 'nhlId', 'season', 'snapshotId', 'statsFetchedAt', 'version']);
    expect(f.snapshotId).toBe(manifest.snapshotId);
    expect(manifest.players).toBe(files.size);
  });
});

describe('validateGameLogs', () => {
  const ok = () => { const b = build(); return { m: b.manifest, f: new Map<number, unknown>(b.files) }; };
  const opts = { season: '20262027', snapshotId: '20261202T044822Z-c9e9af75', statsFetchedAt: '2026-12-02T04:48:22.561Z' };
  it('accepts the built set', () => {
    const { m, f } = ok();
    expect(validateGameLogs(m, f, opts).errors).toEqual([]);
  });
  it('rejects game logs that do not end at the stats\' cutoff (2026-12-06)', () => {
    const { m, f } = ok();
    expect(validateGameLogs(m, f, { ...opts, dataThrough: '2026-11-05' }).errors).toEqual([]);
    expect(validateGameLogs(m, f, { ...opts, dataThrough: '2026-11-06' }).errors.join()).toMatch(/cutoff 2026-11-06/);
  });
  it('rejects logs of another snapshot than the stats, and a file that is not the manifest\'s', () => {
    const { m, f } = ok();
    expect(validateGameLogs(m, f, { ...opts, snapshotId: '20261202T000000Z-00000000' }).errors.join()).toMatch(/snapshot/);
    expect(validateGameLogs(m, f, { ...opts, statsFetchedAt: '2026-12-01T00:00:00Z' }).errors.join()).toMatch(/fetched/);
    f.set(1, { ...(f.get(1) as object), snapshotId: '20261201T000000Z-00000000' });
    expect(validateGameLogs(m, f, opts).errors.join()).toMatch(/does not belong/);
  });
  it('rejects extra fields, a wrong number of values, unordered rows and a missing file', () => {
    let { m, f } = ok();
    f.set(1, { ...(f.get(1) as object), roster: [1] });
    expect(validateGameLogs(m, f, opts).errors.join()).toMatch(/unexpected field roster/);
    ({ m, f } = ok());
    const file = f.get(1) as { games: unknown[][] };
    f.set(1, { ...file, games: [[...file.games[0]!.slice(0, 10)], ...file.games.slice(1)] });
    expect(validateGameLogs(m, f, opts).errors.join()).toMatch(/values/);
    ({ m, f } = ok());
    const g = f.get(1) as { games: unknown[] };
    f.set(1, { ...g, games: [...g.games].reverse() });
    expect(validateGameLogs(m, f, opts).errors.join()).toMatch(/date order/);
    ({ m, f } = ok());
    f.delete(2);
    expect(validateGameLogs(m, f, opts).errors.join()).toMatch(/manifest lists/);
  });
  it('compares played games with the stats\' season GP (a warning, never an invented difference)', () => {
    const { m, f } = ok();
    const r = validateGameLogs(m, f, { ...opts, seasonGp: new Map([[1, 2], [2, 2], [3, 3], [4, 2]]) });
    expect(r.playedMatchesSeasonGp).toBe(4);
    expect(r.playedDiffersFromSeasonGp).toBe(0);
    const d = validateGameLogs(m, f, { ...opts, seasonGp: new Map([[1, 5]]) });
    expect(d.playedDiffersFromSeasonGp).toBe(1);
    expect(d.errors).toEqual([]);
    expect(d.warnings.join()).toMatch(/differ/);
  });
});
