import { describe, expect, it } from 'vitest';
import type { PlayersFile } from '../format.ts';
import type { GameRecord, SkaterLine } from './gamelog.ts';
import { buildGameLogs } from './gamelogs.ts';
import { applyFetched, emptyWindow } from './insightsWindow.ts';
import { assess, findMismatches, planRepair, pendingKey, RECONCILE_RULES, RECONCILED_STATS, updatePending, type Mismatch, type PendingMap } from './totalsReconcile.ts';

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
