import { describe, expect, it } from 'vitest';
import type { PlayersFile } from '../format.ts';
import type { GameRecord, GoalieLine, SkaterLine } from './gamelog.ts';
import { buildGameLogs } from './gamelogs.ts';
import { applyFetched, emptyWindow } from './insightsWindow.ts';
import { assess, findGoalieMismatches, findMismatches, planRepair, pendingKey, RECONCILE_RULES, RECONCILED_GOALIE_STATS, RECONCILED_STATS, toDeclared, updatePending, type Mismatch, type PendingMap } from './totalsReconcile.ts';

const row = (date: string, v: (number | null)[], played = 'p') => [date, 'BBB', 1, 'AAA', played, ...v] as never;
const zeros = Array<number>(15).fill(0);
const withStat = (stat: string, n: number | null) => zeros.map((x, i) => (RECONCILED_STATS.find(([j, s]) => s === stat && j === i) ? n : x));
const skater = (nhlId: number, o: Record<string, number>) => ({ nhlId, name: `P${nhlId}`, ...Object.fromEntries(RECONCILED_STATS.map(([, s]) => [s, 0])), ...o }) as never;

describe('findMismatches', () => {
  it('compares every additive statistic, not just shots', () => {
    for (const [, stat] of RECONCILED_STATS) {
      const files = new Map([[1, { games: [row('2026-12-01', withStat(stat, 2)), row('2026-12-02', withStat(stat, 1))] }]]);
      expect(findMismatches([skater(1, { [stat]: 3 })], files), stat).toEqual([]);
      const m = findMismatches([skater(1, { [stat]: 4 })], files);
      expect(m.map((x) => [x.stat, x.total, x.logSum])).toEqual([[stat, 4, 3]]);
      expect(m[0]!.nights).toEqual(['2026-12-02', '2026-12-01']);
    }
  });
  it('counts only played games, skips players without a log and statistics a played game lacks', () => {
    const files = new Map([[1, { games: [row('2026-12-01', withStat('shots', 2)), row('2026-12-02', [], 'm'), row('2026-12-03', [], 'u')] }], [2, { games: [row('2026-12-01', withStat('shots', null))] }]]);
    expect(findMismatches([skater(1, { shots: 2 }), skater(2, { shots: 5 }), skater(3, { shots: 9 })], files)).toEqual([]);
  });
});

const meta = (nights: Record<string, string>) => ({ nights: Object.fromEntries(Object.entries(nights).map(([d, fetchedAt]) => [d, { status: 'complete', expected: 1, stored: 1, firstFetchedAt: fetchedAt, fetchedAt, lastFetchDayEt: fetchedAt.slice(0, 10), fetchCount: 1 }])) }) as never;
const mm = (nhlId: number, nights: string[], stat = 'shots'): Mismatch => ({ nhlId, name: `P${nhlId}`, stat: stat as never, total: 5, logSum: 4, nights });
const NIGHTS = ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
const NOW = '2026-12-04T15:00:00.000Z';

describe('planRepair', () => {
  const m = [mm(1, ['2026-12-03', '2026-12-01', '2026-11-25']), mm(2, ['2026-12-02', '2026-12-01'])];
  const old = Object.fromEntries(NIGHTS.map((d) => [d, '2026-12-03T10:00:00.000Z']));
  it('re-fetches only nights a differing player played, newest first, never more than the cap', () => {
    expect(planRepair(m, {}, meta(old), NIGHTS, new Set(), NOW)).toEqual(['2026-11-25', '2026-12-01', '2026-12-02', '2026-12-03']);
    const many = [mm(1, [...NIGHTS].reverse())];
    expect(planRepair(many, {}, meta(old), NIGHTS, new Set(), NOW).length).toBe(RECONCILE_RULES.maxRepairNights);
  });
  it('skips nights fetched in this run or within the minimum interval, and nights outside the lookback', () => {
    const recent = { ...old, '2026-12-02': '2026-12-04T14:00:00.000Z' };
    expect(planRepair(m, {}, meta(recent), NIGHTS, new Set(['2026-12-03']), NOW)).toEqual(['2026-11-25', '2026-12-01']);
    expect(planRepair([mm(1, ['2026-10-01'])], {}, meta(old), NIGHTS, new Set(), NOW)).toEqual([]);
  });
  it('keeps retrying the newest nights and moves on to nights not yet tried since the difference was first seen', () => {
    const many = [mm(1, [...NIGHTS].reverse())];
    const first = planRepair(many, {}, meta(old), NIGHTS, new Set(), NOW);
    expect(first.slice(-3)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    const pend = updatePending({}, many, '2026-12-03T09:00:00.000Z', '2026-12-03');
    const tried = Object.fromEntries(NIGHTS.map((d) => [d, first.includes(d) ? '2026-12-04T00:00:00.000Z' : '2026-12-03T00:00:00.000Z']));
    const second = planRepair(many, pend, meta(tried), NIGHTS, new Set(), NOW);
    expect(second).toContain('2026-12-03'); // the newest are retried
    expect(second.some((d) => !first.includes(d))).toBe(true); // and an older, untried night is reached
  });
});

describe('updatePending and assess', () => {
  const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
  it('records the first sighting, keeps it while the difference remains, and drops it once resolved', () => {
    const a = updatePending(undefined, [mm(1, ['2026-12-01'])], '2026-12-02T08:00:00.000Z', day(2));
    const b = updatePending(a, [{ ...mm(1, ['2026-12-01']), total: 6 }], '2026-12-03T08:00:00.000Z', day(3));
    expect(b[pendingKey(1, 'shots')]).toMatchObject({ firstSeenDayEt: day(2), firstAbsDiff: 1, maxAbsDiff: 2 });
    expect(updatePending(b, [], '2026-12-04T08:00:00.000Z', day(4))).toEqual({});
  });
  const one = (firstDay: number, o: Partial<Mismatch> = {}): PendingMap => updatePending(undefined, [{ ...mm(1, ['2026-12-01']), ...o }], `${day(firstDay)}T08:00:00.000Z`, day(firstDay));
  it('no difference is ok; a recent one-shot difference is pending and published', () => {
    expect(assess({}, 800, day(4)).level).toBe('ok');
    expect(assess(one(3), 800, day(4)).level).toBe('pending');
    expect(assess(one(1), 800, day(4)).level).toBe('pending'); // exactly the grace period
  });
  it('a difference older than the grace period, or one that has grown, escalates (still published, the run fails loudly)', () => {
    const a = assess(one(1), 800, day(5));
    expect(a.level).toBe('escalate');
    expect(a.lines[0]).toContain('P1 (1) shots: season total 5, game sum 4');
    const grown = { ...one(3), [pendingKey(1, 'shots')]: { ...one(3)[pendingKey(1, 'shots')]!, maxAbsDiff: 2 } };
    expect(assess(grown, 800, day(4)).level).toBe('escalate');
  });
  it('a difference of 3 or more, or many players at once, is a pipeline fault: nothing is published', () => {
    expect(assess(one(4, { total: 8 }), 800, day(4)).level).toBe('block');
    const wide = updatePending(undefined, Array.from({ length: 41 }, (_, i) => mm(100 + i, ['2026-12-01'])), `${day(4)}T08:00:00.000Z`, day(4));
    expect(assess(wide, 800, day(4)).level).toBe('block');
    const burst = updatePending(undefined, Array.from({ length: 13 }, (_, i) => mm(100 + i, ['2026-12-01'])), `${day(4)}T08:00:00.000Z`, day(4)); // the real 2026-12-04 burst
    expect(assess(burst, 802, day(4)).level).toBe('pending');
  });
});

// The whole loop on a small window: the NHL revises a stored game after we fetched it, the next season total no longer equals the stored games, and one repair fetch of the right night reconciles it.
describe('detect, repair, reconcile', () => {
  const sk = (sog: number): SkaterLine => ['AAA', 0, 0, 0, 0, 0, 0, 0, sog, 0, 0, 0, 0, 1000, 900, 60, 40, 0, 0, 0, 0, 0, 0];
  const game = (date: string, sog: number): GameRecord => ({ date, teamIds: {}, teams: { AAA: { home: true, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null }, BBB: { home: false, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null } }, skaters: { 1: sk(sog) }, goalies: {} });
  const schedule = { games: [{ id: '2026020001', date: '2026-12-01', home: 'AAA', away: 'BBB' }, { id: '2026020002', date: '2026-12-02', home: 'AAA', away: 'BBB' }] };
  const players = { players: [{ id: 'nhl-1', name: 'P1', team: 'AAA', positions: ['C'], nhlId: 1 }] } as unknown as PlayersFile;
  it('repairs a revised game from a later fetch of its night and ends with nothing pending', () => {
    const state = emptyWindow('20262027');
    const nights = new Map([['2026-12-01', ['2026020001']], ['2026-12-02', ['2026020002']]]);
    applyFetched(state, new Map([['2026020001', game('2026-12-01', 1)], ['2026020002', game('2026-12-02', 2)]]), ['2026-12-01', '2026-12-02'], nights, [...nights.keys()], '2026-12-02T10:00:00.000Z', '2026-12-02');
    const build = () => buildGameLogs({ state, schedule, players, season: '20262027', statsFetchedAt: '2026-12-04T08:00:00.000Z', gamesThrough: '2026-12-02' }).files;
    const seasonNow = [skater(1, { shots: 4 })]; // the NHL revised the 2026-12-01 game from 1 to 2 shots after we fetched it: the season total is now 4, the stored games add up to 3
    const found = findMismatches(seasonNow, build());
    expect(found.map((x) => [x.stat, x.total, x.logSum])).toEqual([['shots', 4, 3]]);
    const pending = updatePending(undefined, found, '2026-12-04T08:00:00.000Z', '2026-12-04');
    expect(assess(pending, 800, '2026-12-04').level).toBe('pending');
    const repair = planRepair(found, pending, state.meta, [...nights.keys()], new Set(), '2026-12-04T08:05:00.000Z');
    expect(repair).toEqual(['2026-12-01', '2026-12-02']);
    const res = applyFetched(state, new Map([['2026020001', game('2026-12-01', 2)], ['2026020002', game('2026-12-02', 2)]]), repair, nights, [...nights.keys()], '2026-12-04T08:05:00.000Z', '2026-12-04');
    expect(res.corrected).toBe(1);
    expect(findMismatches(seasonNow, build())).toEqual([]);
    expect(updatePending(pending, [], '2026-12-04T08:05:00.000Z', '2026-12-04')).toEqual({});
  });
});

// Goalies (2026-12-04): the same system, nine statistics and the season games played, exact.
const gvals = Array<number>(9).fill(0);
const gWith = (stat: string, n: number | null) => gvals.map((x, i) => (RECONCILED_GOALIE_STATS.find(([j, s]) => s === stat && j === i) ? n : x));
const goalie = (nhlId: number, o: Record<string, number> = {}) => ({ nhlId, name: `G${nhlId}`, gamesPlayed: 2, ...Object.fromEntries(RECONCILED_GOALIE_STATS.map(([, s]) => [s, 0])), ...o }) as never;
const gm = (nhlId: number, nights: string[], stat = 'saves', total = 5, logSum = 4): Mismatch => ({ nhlId, name: `G${nhlId}`, stat: stat as never, kind: 'G', total, logSum, nights });

describe('findGoalieMismatches', () => {
  it('compares every one of the nine goalie statistics exactly', () => {
    for (const [, stat] of RECONCILED_GOALIE_STATS) {
      const files = new Map([[1, { games: [row('2026-12-01', gWith(stat, 2)), row('2026-12-02', gWith(stat, 1))] }]]);
      expect(findGoalieMismatches([goalie(1, { [stat]: 3 })], files), stat).toEqual([]);
      for (const off of [1, -1]) {
        const m = findGoalieMismatches([goalie(1, { [stat]: 3 + off })], files);
        expect(m.map((x) => [x.stat, x.kind, x.total, x.logSum]), `${stat} ${off}`).toEqual([[stat, 'G', 3 + off, 3]]);
        expect(m[0]!.nights).toEqual(['2026-12-02', '2026-12-01']);
      }
    }
  });
  it('compares season games played with the number of played games (not missed or unavailable ones)', () => {
    const files = new Map([[1, { games: [row('2026-12-01', gvals), row('2026-12-02', gvals), row('2026-12-03', [], 'm'), row('2026-12-04', [], 'u')] }]]);
    expect(findGoalieMismatches([goalie(1, { gamesPlayed: 2 })], files)).toEqual([]);
    expect(findGoalieMismatches([goalie(1, { gamesPlayed: 3 })], files).map((x) => [x.stat, x.total, x.logSum])).toEqual([['gamesPlayed', 3, 2]]);
    expect(findGoalieMismatches([goalie(1, { gamesPlayed: 1 })], files).map((x) => [x.stat, x.total, x.logSum])).toEqual([['gamesPlayed', 1, 2]]);
  });
  it('skips goalies without a log and statistics a played game lacks, and reports several differences of one goalie', () => {
    const files = new Map([[1, { games: [row('2026-12-01', gWith('saves', null))] }], [2, { games: [row('2026-12-01', gvals)] }]]);
    expect(findGoalieMismatches([goalie(1, { gamesPlayed: 1, saves: 9 }), goalie(3, { saves: 9 })], files)).toEqual([]);
    const m = findGoalieMismatches([goalie(2, { gamesPlayed: 1, saves: 3, shotsAgainst: 4 })], files);
    expect(m.map((x) => x.stat).sort()).toEqual(['saves', 'shotsAgainst']);
  });
});

describe('goalie differences in repair planning and the pending lifecycle', () => {
  const old = Object.fromEntries(NIGHTS.map((d) => [d, '2026-12-03T10:00:00.000Z']));
  const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
  it('plan the nights of the goalie that differs, with the same limits as for skaters', () => {
    expect(planRepair([gm(7, ['2026-12-03', '2026-12-01'])], {}, meta(old), NIGHTS, new Set(), NOW)).toEqual(['2026-12-01', '2026-12-03']);
    expect(planRepair([gm(7, [...NIGHTS].reverse())], {}, meta(old), NIGHTS, new Set(), NOW).length).toBe(RECONCILE_RULES.maxRepairNights);
    expect(planRepair([gm(7, ['2026-12-03'])], {}, meta(old), NIGHTS, new Set(['2026-12-03']), NOW)).toEqual([]);
    expect(planRepair([gm(7, ['2026-10-01'])], {}, meta(old), NIGHTS, new Set(), NOW)).toEqual([]);
  });
  it('are tracked, marked as goalies, and keep their first sighting across a save and load of the window state', () => {
    const a = updatePending(undefined, [gm(7, ['2026-12-01'])], '2026-12-02T08:00:00.000Z', day(2));
    expect(a[pendingKey(7, 'saves')]).toMatchObject({ kind: 'G', firstSeenDayEt: day(2), firstAbsDiff: 1 });
    expect(updatePending(undefined, [mm(1, ['2026-12-01'])], '2026-12-02T08:00:00.000Z', day(2))[pendingKey(1, 'shots')]).not.toHaveProperty('kind');
    const loaded = JSON.parse(JSON.stringify(a)) as PendingMap; // the private repository keeps it as JSON between runs
    const b = updatePending(loaded, [gm(7, ['2026-12-01'], 'saves', 6, 4)], '2026-12-03T08:00:00.000Z', day(3));
    expect(b[pendingKey(7, 'saves')]).toMatchObject({ kind: 'G', firstSeenDayEt: day(2), firstAbsDiff: 1, maxAbsDiff: 2 });
    expect(toDeclared(b)).toEqual([{ nhlId: 7, name: 'G7', stat: 'saves', kind: 'G', total: 6, logSum: 4, firstSeenDayEt: day(2) }]);
    expect(updatePending(b, [], '2026-12-04T08:00:00.000Z', day(4))).toEqual({});
  });
  it('are published as pending, escalate after the grace period or on growth, and block at a difference of 3 or more', () => {
    const one = (firstDay: number, o: Partial<Mismatch> = {}): PendingMap => updatePending(undefined, [{ ...gm(7, ['2026-12-01']), ...o }], `${day(firstDay)}T08:00:00.000Z`, day(firstDay));
    expect(assess(one(3), 800, day(4)).level).toBe('pending');
    expect(assess(one(1), 800, day(4)).level).toBe('pending');
    const old3 = assess(one(1), 800, day(5));
    expect(old3.level).toBe('escalate');
    expect(old3.lines[0]).toContain('goalie G7 (7) saves: season total 5, game sum 4');
    const grown = { ...one(3), [pendingKey(7, 'saves')]: { ...one(3)[pendingKey(7, 'saves')]!, maxAbsDiff: 2 } };
    expect(assess(grown, 800, day(4)).level).toBe('escalate');
    expect(assess(one(4, { total: 8 }), 800, day(4)).level).toBe('block');
    expect(assess(one(4, { stat: 'gamesPlayed', total: 10, logSum: 6 }), 800, day(4)).level).toBe('block');
  });
  it('count with the skaters toward the widespread limit', () => {
    const mixed = [...Array.from({ length: 21 }, (_, i) => mm(100 + i, ['2026-12-01'])), ...Array.from({ length: 21 }, (_, i) => gm(500 + i, ['2026-12-01']))];
    expect(assess(updatePending(undefined, mixed, `${day(4)}T08:00:00.000Z`, day(4)), 802, day(4)).level).toBe('block'); // 42 players > max(25, 41)
    expect(assess(updatePending(undefined, mixed.slice(0, 40), `${day(4)}T08:00:00.000Z`, day(4)), 802, day(4)).level).toBe('pending');
  });
});

// Goalies and skaters through the same loop. The goalie-only case is the one the skater comparison alone could never repair.
describe('goalie-only differences trigger detection and repair', () => {
  const sk = (sog: number): SkaterLine => ['AAA', 0, 0, 0, 0, 0, 0, 0, sog, 0, 0, 0, 0, 1000, 900, 60, 40, 0, 0, 0, 0, 0, 0];
  const gl = (sv: number, sa: number): GoalieLine => ['BBB', 1, sv, sa, sa - sv, 3600, 'W', 0];
  const game = (date: string, sog: number, sv: number, sa: number): GameRecord => ({ date, teamIds: {}, teams: { AAA: { home: true, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null }, BBB: { home: false, gf: null, sf: null, ppOpp: null, ppGoals: null, ppToi: null } }, skaters: { 1: sk(sog) }, goalies: { 9: gl(sv, sa) } });
  const schedule = { games: [{ id: '2026020001', date: '2026-12-01', home: 'AAA', away: 'BBB' }, { id: '2026020002', date: '2026-12-02', home: 'AAA', away: 'BBB' }] };
  const players = { players: [{ id: 'nhl-1', name: 'P1', team: 'AAA', positions: ['C'], nhlId: 1 }, { id: 'nhl-9', name: 'G9', team: 'BBB', positions: ['G'], nhlId: 9 }] } as unknown as PlayersFile;
  it('repairs a revised goalie game while every skater total equals its games', () => {
    const state = emptyWindow('20262027');
    const nights = new Map([['2026-12-01', ['2026020001']], ['2026-12-02', ['2026020002']]]);
    applyFetched(state, new Map([['2026020001', game('2026-12-01', 1, 20, 22)], ['2026020002', game('2026-12-02', 2, 18, 20)]]), ['2026-12-01', '2026-12-02'], nights, [...nights.keys()], '2026-12-02T10:00:00.000Z', '2026-12-02');
    const build = () => buildGameLogs({ state, schedule, players, season: '20262027', statsFetchedAt: '2026-12-04T08:00:00.000Z', gamesThrough: '2026-12-02' }).files;
    const skaters = [skater(1, { shots: 3 })]; // equals the stored games
    const goalies = [{ nhlId: 9, name: 'G9', team: 'BBB', gamesPlayed: 2, gamesStarted: 2, wins: 2, losses: 0, otLosses: 0, saves: 39, shotsAgainst: 43, goalsAgainst: 4, timeOnIce: 7200, shutouts: 0 }] as never; // the NHL moved a save and a shot against on 2026-12-01
    expect(findMismatches(skaters, build())).toEqual([]); // the skater comparison sees nothing
    const found = findGoalieMismatches(goalies, build());
    expect(found.map((x) => [x.stat, x.total, x.logSum])).toEqual([['saves', 39, 38], ['shotsAgainst', 43, 42]]);
    const pending = updatePending(undefined, found, '2026-12-04T08:00:00.000Z', '2026-12-04');
    expect(assess(pending, 800, '2026-12-04').level).toBe('pending');
    const repair = planRepair(found, pending, state.meta, [...nights.keys()], new Set(), '2026-12-04T08:05:00.000Z');
    expect(repair).toEqual(['2026-12-01', '2026-12-02']); // a goalie-only difference alone plans the repair
    const res = applyFetched(state, new Map([['2026020001', game('2026-12-01', 1, 21, 23)], ['2026020002', game('2026-12-02', 2, 18, 20)]]), repair, nights, [...nights.keys()], '2026-12-04T08:05:00.000Z', '2026-12-04');
    expect(res.corrected).toBe(1);
    expect(findGoalieMismatches(goalies, build())).toEqual([]);
    expect(findMismatches(skaters, build())).toEqual([]);
    expect(updatePending(pending, [], '2026-12-04T08:05:00.000Z', '2026-12-04')).toEqual({});
  });
});
