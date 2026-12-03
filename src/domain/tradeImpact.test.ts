import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { formatDelta, formatValue, perGameValue, projectedImpact, rateSample, RATE_WINDOWS, remainingFrom, remainingGameDates, type ImpactPlayer, type Sample } from './tradeImpact.ts';

const ALL_S = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'gwg', 'hat', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'fol', 'atoi'];

const sample = (games: number, c: Record<string, number | null>): Sample => ({ games, c });
const player = (id: string, scheduled: number, rate: Sample | undefined, extra: Partial<ImpactPlayer> = {}): ImpactPlayer => ({ id, name: id, defenseman: false, scheduled, rate, ...extra });
const row = (r: ReturnType<typeof projectedImpact>, id: string) => r.rows.find((x) => x.id === id)!;

// The spec's example: McDavid 1.5 A/G over 3 games, Hughes 1.3 A/G over 4 games.
const mcdavid = (games: number) => player('mcdavid', games, sample(20, { g: 12, a: 30, ppp: 14, ppg: 5, shg: 0, shp: 0, sog: 80, hit: 10, blk: 8, pim: 6, pm: 9, gwg: 2, fow: 200, fol: 180, toi: 20 * 1250, hat: 1 }));
const hughes = (games: number) => player('hughes', games, sample(20, { g: 10, a: 26, ppp: 8, ppg: 3, shg: 1, shp: 1, sog: 60, hit: 14, blk: 12, pim: 10, pm: 4, gwg: 1, fow: 0, fol: 0, toi: 20 * 1150, hat: 0 }));

describe('projected production: rate x scheduled games', () => {
  it('the spec example: 1.5 A/G x 3 games = 4.5 against 1.3 A/G x 4 games = 5.2, a gain of 0.7', () => {
    const a = row(projectedImpact([hughes(4)], [mcdavid(3)], ['a']), 'a');
    expect(a.out).toBeCloseTo(4.5, 10);
    expect(a.incoming).toBeCloseTo(5.2, 10);
    expect(a.net).toBeCloseTo(0.7, 10);
    expect(formatDelta('a', a.net!, false, 'total')).toEqual({ text: '+0.7', tone: 'good' });
  });
  it('the same players flip with different periods (different game counts)', () => {
    const lose = row(projectedImpact([hughes(2)], [mcdavid(4)], ['a']), 'a');
    expect(lose.net).toBeCloseTo(-3.4, 10);
    expect(formatDelta('a', lose.net!, false, 'total')).toEqual({ text: '\u22123.4', tone: 'bad' });
  });
  it('fewer-is-better categories are reversed (FOL)', () => {
    const p = projectedImpact([hughes(3)], [mcdavid(3)], ALL_S);
    const tone = (id: string) => formatDelta(id, row(p, id).net!, row(p, id).lower, 'total').tone;
    expect(row(p, 'fol').net).toBeCloseTo(-27, 10);
    expect(tone('fol')).toBe('good');
    expect(tone('fow')).toBe('bad');
  });
  it('every skater category is projected from its parts; derived ones follow the normalizer definitions', () => {
    const p = projectedImpact([hughes(4)], [], ALL_S);
    expect(p.rows.map((r) => r.id)).toEqual(ALL_S);
    const inc = (id: string) => row(p, id).incoming!;
    expect(inc('pts')).toBeCloseTo((36 / 20) * 4, 10);
    expect(inc('ppa')).toBeCloseTo(((8 - 3) / 20) * 4, 10);
    expect(inc('stp')).toBeCloseTo(((8 + 1) / 20) * 4, 10);
    expect(inc('def')).toBe(0); // a forward
    expect(row(p, 'atoi').incoming).toBeNull(); // an average has no projected total, and is never multiplied by games
    expect(row(p, 'atoi').inLines[0]!.rate).toBeCloseTo(1150, 10);
    expect(row(p, 'atoi').inLines[0]!.value).toBeNull();
  });
  it('DEF counts only a defenseman\'s points', () => {
    const d = player('d', 3, sample(10, { g: 2, a: 8 }), { defenseman: true });
    const f = player('f', 3, sample(10, { g: 5, a: 5 }));
    expect(row(projectedImpact([d, f], [], ['def']), 'def').incoming).toBeCloseTo(3, 10);
  });
  it('a pure add (nothing dropped) is the incoming production against zero; categories follow the given order and skip unknown ids', () => {
    const p = projectedImpact([hughes(3)], [], ['hit', 'a', 'nope']);
    expect(p.rows.map((r) => r.id)).toEqual(['hit', 'a']);
    expect(row(p, 'a').out).toBe(0);
    expect(row(p, 'a').net).toBeCloseTo(3.9, 10);
  });
  it('nobody involved gives no rows', () => {
    expect(projectedImpact([], [], ['g']).rows).toEqual([]);
  });
});

describe('multi-player trades: each player on his own rate and games, summed', () => {
  // goals per game: A 0.4, B 0.3, C 0 (no goals), D 0.5
  const A = (games: number) => player('A', games, sample(10, { g: 4, a: 5 }));
  const B = (games: number) => player('B', games, sample(20, { g: 6, a: 2 }));
  const C = (games: number) => player('C', games, sample(10, { g: 0, a: 9 }));
  const D = (games: number) => player('D', games, sample(10, { g: 5, a: 1 }));
  it('two incoming skaters with goals: the total is the sum of 0.4 x 2 and 0.3 x 3, with a line per player', () => {
    const g = row(projectedImpact([A(2), B(3)], [], ['g']), 'g');
    expect(g.incoming).toBeCloseTo(1.7, 10);
    expect(g.inLines.map((l) => [l.name, l.rate, l.games, l.value])).toEqual([['A', 0.4, 2, 0.8], ['B', 0.3, 3, expect.closeTo(0.9, 10)]]);
    expect(g.net).toBeCloseTo(1.7, 10);
  });
  it('different rates and different remaining games are never averaged: (0.4 + 0.3) / 2 x 5 games would be wrong', () => {
    const g = row(projectedImpact([A(1), B(4)], [], ['g']), 'g');
    expect(g.incoming).toBeCloseTo(0.4 + 1.2, 10);
    expect(g.incoming).not.toBeCloseTo(((0.4 + 0.3) / 2) * 5, 3);
  });
  it('a player with zero in a category never erases another player\'s production', () => {
    const p = projectedImpact([C(3), A(2)], [], ['g', 'a']);
    expect(row(p, 'g').incoming).toBeCloseTo(0.8, 10); // C 0 x 3 + A 0.4 x 2
    expect(row(p, 'g').inLines[0]!.value).toBe(0);
    expect(row(p, 'a').incoming).toBeCloseTo(0.9 * 3 + 0.5 * 2, 10);
  });
  it('several outgoing skaters are summed the same way', () => {
    const g = row(projectedImpact([], [A(2), B(3), D(1)], ['g']), 'g');
    expect(g.out).toBeCloseTo(0.8 + 0.9 + 0.5, 10);
    expect(g.outLines).toHaveLength(3);
    expect(g.net).toBeCloseTo(-2.2, 10);
  });
  it('several players on both sides: net = sum in - sum out, with lines on each side', () => {
    const g = row(projectedImpact([A(2), B(3)], [C(4), D(2)], ['g']), 'g');
    expect(g.incoming).toBeCloseTo(1.7, 10);
    expect(g.out).toBeCloseTo(0 + 1, 10);
    expect(g.net).toBeCloseTo(0.7, 10);
    expect(g.inLines).toHaveLength(2);
    expect(g.outLines).toHaveLength(2);
  });
  it('works for any number of skaters', () => {
    const many = Array.from({ length: 7 }, (_, i) => player(`p${i}`, i + 1, sample(10, { g: i })));
    const g = row(projectedImpact(many, [], ['g']), 'g');
    expect(g.incoming).toBeCloseTo(many.reduce((t, _, i) => t + (i / 10) * (i + 1), 0), 10);
    expect(g.inLines).toHaveLength(7);
  });
  it('a player without data for a category makes that side n/a, names him, and keeps the other players\' lines', () => {
    const hole = player('H', 2, sample(10, { g: null, a: 3 }));
    const p = projectedImpact([hole, A(2)], [], ['g', 'a']);
    expect(row(p, 'g').incoming).toBeNull();
    expect(row(p, 'g').net).toBeNull();
    expect(row(p, 'g').missing).toEqual(['H']);
    expect(row(p, 'g').inLines[1]!.value).toBeCloseTo(0.8, 10);
    expect(row(p, 'a').incoming).toBeCloseTo(0.6 + 1, 10);
  });
});

describe('lineup capacity never reduces projected production', () => {
  it('the projection uses the scheduled remaining games as given: two games project two games however few fit the lineup', () => {
    // The lineup comparison (usable games) is a different calculation; ImpactPlayer carries only the schedule count.
    const winger = player('w', 2, sample(10, { g: 5 }));
    expect(row(projectedImpact([winger], [], ['g']), 'g').incoming).toBeCloseTo(1, 10);
    expect(Object.keys(winger)).not.toContain('usable');
  });
});

describe('rate window', () => {
  const win = (w: Sample | undefined) => ({ ...mcdavid(3), rate: w });
  it('rateSample reads the chosen calendar-day window row; a player with no games in it has no rate (not zero)', () => {
    const file = {
      skaters: { 'nhl-1': { pos: 'F', s: [20, 12, 30, 42, 14, 0, 80, 10, 8, 6, 9, 200, 25000, 5, 0, 2, 180, 1], d7: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], d15: [4, 3, 5, 8, 2, 0, 12, 1, 1, 0, 1, 20, 4800, 1, 0, 0, 18, 0] } },
      goalies: { 'nhl-2': { s: [10, 9, 5, 250, 280, 30, 36000, 1, 4, 1] } },
    } as unknown as PlayerRaterFile;
    expect(rateSample(file, 1, 's')!.games).toBe(20);
    expect(rateSample(file, 1, 's')!.c).toMatchObject({ g: 12, a: 30, ppp: 14, ppg: 5, hat: 1, toi: 25000, fol: 180 });
    expect(rateSample(file, 1, 'd15')!.games).toBe(4);
    expect(rateSample(file, 1, 'd15')!.c.a).toBe(5);
    expect(rateSample(file, 1, 'd7')).toBeUndefined(); // row present, no games
    expect(rateSample(file, 1, 'd30')).toBeUndefined(); // no row
    expect(rateSample(file, 2, 's')).toBeUndefined(); // a goalie has no Trade Lab rate
    expect(rateSample(undefined, 1, 's')).toBeUndefined();
    expect(rateSample(file, undefined, 's')).toBeUndefined();
    expect(RATE_WINDOWS.map((w) => w.label)).toEqual(['7D', '15D', '30D', 'Season']);
  });
  it('the window changes the production but never the games it is multiplied by', () => {
    const l = row(projectedImpact([win(sample(5, { a: 10 }))], [], ['a']), 'a').inLines[0]!; // 2 A/G over the window
    expect(l.games).toBe(3);
    expect(l.value).toBeCloseTo(6, 10);
    expect(row(projectedImpact([mcdavid(3)], [], ['a']), 'a').inLines[0]!.games).toBe(3);
    expect(row(projectedImpact([mcdavid(3)], [], ['a']), 'a').incoming).toBeCloseTo(4.5, 10);
  });
  it('different windows per player data: a player with no games in the window is n/a and named, never zero or the season rate', () => {
    const r = projectedImpact([win(undefined)], [hughes(4)], ['a']);
    expect(row(r, 'a').incoming).toBeNull();
    expect(row(r, 'a').net).toBeNull();
    expect(row(r, 'a').missing).toEqual(['mcdavid']);
    expect(r.noRate).toEqual(['mcdavid']);
    expect(row(r, 'a').out).toBeCloseTo((26 / 20) * 4, 10);
  });
  it('perGameValue: counting totals / games, ATOI seconds per game, unavailable when the data or games are missing', () => {
    expect(perGameValue('a', mcdavid(3).rate, false)).toBeCloseTo(1.5, 10);
    expect(perGameValue('atoi', mcdavid(3).rate, false)).toBeCloseTo(1250, 10);
    expect(perGameValue('a', sample(0, { a: 0 }), false)).toBeNull();
    expect(perGameValue('a', undefined, false)).toBeNull();
    expect(perGameValue('svpct', mcdavid(3).rate, false)).toBeNull(); // goalie categories are not projected
  });
});

describe('goalies are excluded from Trade Lab projections', () => {
  it('goalie categories are never produced, even if asked for, and goalie data is never a rate', () => {
    const p = projectedImpact([hughes(3)], [mcdavid(3)], ['g', 'w', 'sv', 'svpct', 'gaa', 'ga', 'gs', 'so']);
    expect(p.rows.map((r) => r.id)).toEqual(['g']);
  });
});

describe('formatting', () => {
  it('values: per-game rates 2 decimals, totals 1, ATOI m:ss, +/- signed', () => {
    expect(formatValue('a', 1.5, 'rate')).toBe('1.50');
    expect(formatValue('a', 4.5, 'total')).toBe('4.5');
    expect(formatValue('atoi', 1250, 'rate')).toBe('20:50');
    expect(formatValue('pm', 2.25, 'total')).toBe('+2.3');
    expect(formatValue('pm', -0.4, 'rate')).toBe('−0.40');
    expect(formatValue('g', -0.001, 'total')).toBe('0.0');
  });
  it('differences: signed with a real minus, favorable / unfavorable by direction, rounding to nothing is even', () => {
    expect(formatDelta('g', 0.34, false, 'rate')).toEqual({ text: '+0.34', tone: 'good' });
    expect(formatDelta('g', -0.34, false, 'rate')).toEqual({ text: '−0.34', tone: 'bad' });
    expect(formatDelta('fol', 2, true, 'total')).toEqual({ text: '+2.0', tone: 'bad' });
    expect(formatDelta('ga', -1.2, true, 'total')).toEqual({ text: '−1.2', tone: 'good' });
    expect(formatDelta('g', 0.004, false, 'rate')).toEqual({ text: '0.00', tone: 'even' });
  });
});

describe('remaining games only (completed games never count)', () => {
  // A week Mon 2026-12-07 .. Sun 2026-12-13 in which the team plays Mon, Wed, Fri, Sat.
  const week = ['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-12'];
  it('the first counted date is today, or the day after the latest complete night when that is today or later', () => {
    expect(remainingFrom('2026-12-09', '2026-12-08')).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', null)).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', undefined)).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', '2026-12-09')).toBe('2026-12-10'); // tonight's games are already complete in the data
    expect(remainingFrom('2026-12-09', '2026-12-05')).toBe('2026-12-09'); // a stale file never moves the date back
  });
  it('a period overlapping the current week counts only the games from today to its end', () => {
    expect(remainingGameDates(week, '2026-12-09')).toEqual(['2026-12-09', '2026-12-11', '2026-12-12']); // today counts
    expect(remainingGameDates(week, '2026-12-10')).toEqual(['2026-12-11', '2026-12-12']);
  });
  it('a playoff round that has started counts only its remaining games; one entirely in the future counts all; one over counts none', () => {
    const round = ['2027-02-22', '2027-02-24', '2027-02-26', '2027-02-28', '2027-03-02', '2027-03-04', '2027-03-06'];
    expect(remainingGameDates(round, '2027-02-27')).toEqual(['2027-02-28', '2027-03-02', '2027-03-04', '2027-03-06']);
    expect(remainingGameDates(round, '2026-12-03')).toEqual(round);
    expect(remainingGameDates(round, '2027-03-07')).toEqual([]);
  });
  it('the projection follows the remaining count: the same two players flip or vanish as the period is played out', () => {
    const at = (from: string, games: string[]) => remainingGameDates(games, from).length;
    const outGames = ['2026-12-07', '2026-12-09', '2026-12-11'], inGames = ['2026-12-10', '2026-12-12', '2026-12-13', '2026-12-14'];
    const net = (from: string) => projectedImpact([hughes(at(from, inGames))], [mcdavid(at(from, outGames))], ['a']).rows[0]!;
    expect(net('2026-12-07').out).toBeCloseTo(4.5, 10); // the full period: 3 games vs 4
    expect(net('2026-12-07').incoming).toBeCloseTo(5.2, 10);
    expect(net('2026-12-10').out).toBeCloseTo(1.5, 10); // two of his games are already played: only one remains
    expect(net('2026-12-10').incoming).toBeCloseTo(5.2, 10);
    expect(net('2026-12-14').incoming).toBeCloseTo(1.3, 10);
    expect(net('2026-12-15').net).toBeCloseTo(0, 10); // nothing left to play on either side
  });
});
