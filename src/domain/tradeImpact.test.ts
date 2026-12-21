import { describe, expect, it } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { categorySummary, categoryTotal, categoryTraits, packageRate, formatDelta, formatValue, perGameValue, projectedImpact, rateSample, remainingFrom, remainingGameDates, type ImpactPlayer, type Sample } from './tradeImpact.ts';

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
  });
  // Signed zero never shows (owner requirement 2026-12-22): sign and tone come from the unrounded difference, and a real difference too small for the usual precision gets the digits it needs.
  it('a nonzero difference that would round to zero is shown with more digits, with its sign and tone', () => {
    expect(formatDelta('g', 0.004, false, 'rate')).toEqual({ text: '+0.004', tone: 'good' });
    expect(formatDelta('g', -0.004, false, 'rate')).toEqual({ text: '−0.004', tone: 'bad' });
    expect(formatDelta('g', -0.06, false, 'total')).toEqual({ text: '−0.1', tone: 'bad' }); // already visible at one decimal: ordinary rounding, no extra digits
    expect(formatDelta('g', -0.04, false, 'total')).toEqual({ text: '−0.04', tone: 'bad' }); // would round to −0.0: shown with the extra digit
    expect(formatDelta('g', 0.04, false, 'total')).toEqual({ text: '+0.04', tone: 'good' });
    expect(formatDelta('g', -0.0004, false, 'total')).toEqual({ text: '−0.0004', tone: 'bad' }); // one extra digit is not always enough: there is no fixed limit
    expect(formatDelta('g', 0.0000032, false, 'total')).toEqual({ text: '+0.000003', tone: 'good' });
    expect(formatDelta('fol', 0.04, true, 'total')).toEqual({ text: '+0.04', tone: 'bad' }); // fewer is better: a rise is unfavorable
    expect(formatDelta('fol', -0.04, true, 'total')).toEqual({ text: '−0.04', tone: 'good' });
    expect(formatDelta('atoi', 0.4, false, 'total')).toEqual({ text: '+0:00.4', tone: 'good' }); // under half a second
    expect(formatDelta('atoi', -26, false, 'total')).toEqual({ text: '−0:26', tone: 'bad' });
  });
  it('a difference that rounds to the first visible digit is not mistaken for zero: -0.04 rounds to -0.0 at one decimal but is not a tie', () => {
    for (const x of [0.04, -0.04, 0.049, -0.049]) {
      const d = formatDelta('g', x, false, 'total');
      expect(d.text).not.toMatch(/^[+−]?0\.0$/);
      expect(d.tone).not.toBe('even');
    }
  });
  it('an exact zero (and floating-point noise) is an unsigned, neutral zero in every mode: never +0.0 or −0.0', () => {
    for (const zero of [0, -0, 1e-12, -1e-12, 0.1 + 0.2 - 0.3]) {
      expect(formatDelta('g', zero, false, 'total')).toEqual({ text: '0.0', tone: 'even' });
      expect(formatDelta('g', zero, true, 'total')).toEqual({ text: '0.0', tone: 'even' });
      expect(formatDelta('g', zero, false, 'rate')).toEqual({ text: '0.00', tone: 'even' });
    }
    expect(formatDelta('atoi', 0, false, 'total')).toEqual({ text: '0:00', tone: 'even' });
  });
  it('no formatted difference is ever a signed zero, whatever the input', () => {
    for (const x of [0, -0, 0.04, -0.04, 0.0049, -0.0049, 1e-7, -1e-7, 1e-10, 0.049999, 0.05, -0.05, 0.94, 2, -2.2])
      for (const lower of [false, true])
        for (const mode of ['rate', 'total'] as const) expect(formatDelta('g', x, lower, mode).text).not.toMatch(/^[+−]0(\.0+)?$/);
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

describe('category comparison summary', () => {
  const sum = (inc: ImpactPlayer[], out: ImpactPlayer[], ids: string[]) => categorySummary(projectedImpact(inc, out, ids).rows);
  const col = (r: ReturnType<typeof categorySummary>, id: string) => r.columns.find((c) => c.id === id)!;

  it('higher-is-better: the larger total wins, and the impact is incoming minus outgoing from the unrounded totals', () => {
    const r = sum([hughes(4)], [mcdavid(3)], ['a', 'g']);
    expect(col(r, 'a')).toMatchObject({ winner: 'in', delta: { text: '+0.7', tone: 'good' } }); // 5.2 vs 4.5
    expect(col(r, 'g')).toMatchObject({ winner: 'in', delta: { text: '+0.2', tone: 'good' } }); // Hughes 10/20 x 4 = 2.0 against McDavid 12/20 x 3 = 1.8
    expect(col(sum([hughes(3)], [mcdavid(3)], ['g']), 'g').winner).toBe('out'); // 1.5 against 1.8
  });
  it('winner and impact follow the same totals as Projected Production (no separate calculation)', () => {
    const impact = projectedImpact([hughes(4)], [mcdavid(3)], ALL_S);
    const r = categorySummary(impact.rows);
    for (const c of r.columns.filter((x) => x.id !== 'atoi')) {
      const src = row(impact, c.id);
      expect(c.out).toBe(src.out);
      expect(c.incoming).toBe(src.incoming);
      expect(c.delta).toEqual(formatDelta(c.id, src.net!, src.lower, 'total'));
    }
  });
  it('inverse category (FOL, fewer is better): the lower total wins and a rise is the unfavorable tone', () => {
    const lowFol = player('lo', 3, sample(10, { fol: 10 })), highFol = player('hi', 3, sample(10, { fol: 40 }));
    const better = col(sum([lowFol], [highFol], ['fol']), 'fol'); // incoming 3, outgoing 12
    expect(better).toMatchObject({ winner: 'in', delta: { text: '\u22129.0', tone: 'good' } });
    const worse = col(sum([highFol], [lowFol], ['fol']), 'fol');
    expect(worse).toMatchObject({ winner: 'out', delta: { text: '+9.0', tone: 'bad' } });
  });
  it('a genuine tie (equal totals) has no winner, a neutral impact and counts as a tie, even through floating-point noise', () => {
    const a = player('a', 2, sample(10, { g: 5 })), b = player('b', 2, sample(10, { g: 5 }));
    const r = sum([a], [b], ['g']);
    expect(col(r, 'g')).toMatchObject({ winner: null, delta: { text: '0.0', tone: 'even' } });
    expect(r.record).toEqual({ wins: 0, losses: 0, ties: 1 });
    // 0.1 x 3 and 0.3 are not bit-identical in floating point, but are the same projection
    const x = player('x', 3, sample(10, { g: 1 })), y = player('y', 1, sample(10, { g: 3 }));
    expect(projectedImpact([x], [y], ['g']).rows[0]!.net).not.toBe(0);
    expect(col(sum([x], [y], ['g']), 'g')).toMatchObject({ winner: null, delta: { tone: 'even' } });
    expect(sum([x], [y], ['g']).record).toEqual({ wins: 0, losses: 0, ties: 1 });
  });
  it('a small real change that would display as 0.0 is NOT a tie: it has a winner, a signed colored impact with the digits it needs, and counts in the record', () => {
    const up = player('up', 1, sample(100, { g: 50.4 })), base = player('base', 1, sample(100, { g: 50 })); // +0.004 per game
    const better = sum([up], [base], ['g']);
    expect(col(better, 'g')).toMatchObject({ winner: 'in', delta: { text: '+0.004', tone: 'good' } });
    expect(better.record).toEqual({ wins: 1, losses: 0, ties: 0 });
    const worse = sum([base], [up], ['g']);
    expect(col(worse, 'g')).toMatchObject({ winner: 'out', delta: { text: '\u22120.004', tone: 'bad' } });
    expect(worse.record).toEqual({ wins: 0, losses: 1, ties: 0 });
  });
  it('small changes follow the direction of inverse categories (FOL): a tiny fall is favorable, a tiny rise unfavorable', () => {
    const lo = player('lo', 1, sample(100, { fol: 50 })), hi = player('hi', 1, sample(100, { fol: 50.4 }));
    const fell = sum([lo], [hi], ['fol']); // FOL fell by 0.004
    expect(col(fell, 'fol')).toMatchObject({ winner: 'in', delta: { text: '\u22120.004', tone: 'good' } });
    expect(fell.record).toEqual({ wins: 1, losses: 0, ties: 0 });
    const rose = sum([hi], [lo], ['fol']);
    expect(col(rose, 'fol')).toMatchObject({ winner: 'out', delta: { text: '+0.004', tone: 'bad' } });
    expect(rose.record).toEqual({ wins: 0, losses: 1, ties: 0 });
  });
  it('the record counts better / worse / unchanged categories; n/a categories (here FOW, and ATOI with no ice time) are not counted', () => {
    const noFow = player('x', 3, sample(10, { g: 4, a: 1, fol: 5 })); // no fow component -> n/a
    const r = sum([hughes(3)], [noFow], ['g', 'a', 'fow', 'fol', 'atoi']);
    expect(r.columns.map((c) => c.id)).toEqual(['g', 'a', 'fow', 'fol', 'atoi']);
    expect(col(r, 'atoi').delta).toBeNull(); // neither sample has ice time
    expect(col(r, 'fow').delta).toBeNull();
    expect(col(r, 'fow').winner).toBeNull();
    const { wins, losses, ties } = r.record;
    expect(wins + losses + ties).toBe(3);
    const tones = r.columns.flatMap((c) => (c.delta ? [c.delta.tone] : []));
    expect(wins).toBe(tones.filter((t) => t === 'good').length);
    expect(losses).toBe(tones.filter((t) => t === 'bad').length);
  });
  it('a worked record: three better, two worse, one unchanged', () => {
    const out = player('o', 1, sample(1, { g: 1, a: 3, sog: 4, hit: 5, blk: 2, pim: 7 }));
    const inn = player('i', 1, sample(1, { g: 2, a: 1, sog: 6, hit: 1, blk: 3, pim: 7 }));
    const r = sum([inn], [out], ['g', 'a', 'sog', 'hit', 'blk', 'pim']);
    expect(r.record).toEqual({ wins: 3, losses: 2, ties: 1 });
    expect(r.columns.map((c) => c.winner)).toEqual(['in', 'out', 'in', 'out', 'in', null]);
  });
  it('positive, negative and zero impacts keep their signs', () => {
    const r = sum([hughes(4)], [mcdavid(4)], ['g', 'a', 'pim']);
    expect(col(r, 'g').delta!.text.startsWith('\u2212')).toBe(true);
    expect(col(r, 'pim').delta!.text.startsWith('+')).toBe(true);
    expect(col(sum([hughes(4)], [hughes(4)], ['g']), 'g').delta).toEqual({ text: '0.0', tone: 'even' }); // identical players: a genuine zero
  });
  it('several players on either side are summed per side; changing the period (games) changes totals, impact and record together', () => {
    const outs = [mcdavid(3), hughes(3)], ins = [player('p', 3, sample(10, { g: 10, a: 10 })), player('q', 3, sample(10, { g: 10, a: 10 }))];
    const wide = sum(ins, outs, ['g']); // in = 2 x 3 = 6 + 6 = 12, out = 1.8 + 1.5
    expect(col(wide, 'g').incoming).toBeCloseTo(6, 10);
    expect(col(wide, 'g').out).toBeCloseTo(3.3, 10);
    const short = sum([{ ...ins[0]!, scheduled: 0 }, { ...ins[1]!, scheduled: 0 }], outs, ['g']);
    expect(col(short, 'g').incoming).toBe(0);
    expect(col(short, 'g').winner).toBe('out');
    expect(short.record).toEqual({ wins: 0, losses: 1, ties: 0 });
    expect(wide.record).toEqual({ wins: 1, losses: 0, ties: 0 });
  });
  it('no unrounded subtraction of displayed values: 0.14 and 0.06 display as 0.1 each, but the change shows +0.1', () => {
    const a = player('a', 1, sample(100, { g: 14 })), b = player('b', 1, sample(100, { g: 6 }));
    const c = col(sum([a], [b], ['g']), 'g');
    expect(c.delta).toEqual({ text: '+0.1', tone: 'good' }); // 0.08 rounds to 0.1; 0.1 - 0.1 would have shown 0
    expect(c.winner).toBe('in');
  });

  describe('ATOI (a rate: higher wins, no projected total)', () => {
    const toi = (mins: number, games = 10) => sample(games, { toi: mins * 60 * games });
    it('shows each side\'s ATOI in seconds per game; the higher ATOI wins, compared unrounded, and counts in the record', () => {
      const r = sum([player('i', 3, toi(21))], [player('o', 3, toi(19))], ['atoi']);
      expect(col(r, 'atoi')).toMatchObject({ out: 19 * 60, incoming: 21 * 60, winner: 'in', delta: { text: '+2:00', tone: 'good' } });
      expect(r.record).toEqual({ wins: 1, losses: 0, ties: 0 });
      const lost = sum([player('i', 3, toi(19))], [player('o', 3, toi(21))], ['atoi']);
      expect(col(lost, 'atoi')).toMatchObject({ winner: 'out', delta: { text: '\u22122:00', tone: 'bad' } });
      expect(lost.record).toEqual({ wins: 0, losses: 1, ties: 0 });
    });
    it('is never multiplied by games: the games remaining do not change it', () => {
      const a = col(sum([player('i', 1, toi(20))], [player('o', 9, toi(18))], ['atoi']), 'atoi');
      const b = col(sum([player('i', 9, toi(20))], [player('o', 1, toi(18))], ['atoi']), 'atoi');
      expect(a).toEqual(b);
    });
    it('a difference under one second that displays 0:00 still has a winner (decided from the unrounded values); equal values tie', () => {
      const up = col(sum([player('i', 3, sample(10, { toi: 12004 }))], [player('o', 3, sample(10, { toi: 12000 }))], ['atoi']), 'atoi'); // 1200.4 vs 1200 s
      expect(up).toMatchObject({ winner: 'in', delta: { text: '+0:00.4', tone: 'good' } });
      const tie = sum([player('i', 3, toi(20))], [player('o', 3, toi(20))], ['atoi']);
      expect(col(tie, 'atoi')).toMatchObject({ winner: null, delta: { text: '0:00', tone: 'even' } });
      expect(tie.record).toEqual({ wins: 0, losses: 0, ties: 1 });
    });
    it('a package is one rate: its players weighted by their own remaining games, never a sum of the players\' rates', () => {
      const r = sum([player('a', 4, toi(24)), player('b', 1, toi(14))], [player('o', 2, toi(20))], ['atoi']);
      expect(col(r, 'atoi').incoming).toBeCloseTo((24 * 4 + 14 * 1) / 5 * 60, 9); // 22:00
      expect(col(r, 'atoi').out).toBe(20 * 60);
      expect(packageRate([])).toBeNull();
    });
    it('a side with a player who has no ice time (or no games) is n/a: no winner, no fabricated value, not counted', () => {
      const r = sum([player('i', 3, sample(10, { g: 3 }))], [player('o', 3, toi(20))], ['atoi']);
      expect(col(r, 'atoi')).toMatchObject({ incoming: null, winner: null, delta: null });
      expect(r.record).toEqual({ wins: 0, losses: 0, ties: 0 });
    });
    it('does not add an ATOI total to the Projected Production rows', () => {
      const row = projectedImpact([player('i', 3, toi(21))], [player('o', 3, toi(19))], ['atoi']).rows[0]!;
      expect([row.out, row.incoming, row.net]).toEqual([null, null, null]);
    });
  });
});

describe('categoryTotal (summed components, same definitions as the projection)', () => {
  const c = { g: 4, a: 6, ppp: 5, ppg: 2, shg: 1, shp: 1, hat: 1, toi: 3600 };
  it('derives PTS, PPA, SHA, STP* and DEF exactly as the projection does', () => {
    expect(categoryTotal('pts', c, false)).toBe(10);
    expect(categoryTotal('ppa', c, false)).toBe(3);
    expect(categoryTotal('sha', c, false)).toBe(0);
    expect(categoryTotal('stpg', c, false)).toBe(3);
    expect(categoryTotal('stpa', c, false)).toBe(3);
    expect(categoryTotal('stp', c, false)).toBe(6);
    expect(categoryTotal('def', c, true)).toBe(10);
    expect(categoryTotal('def', c, false)).toBe(0); // forwards have no DEF
    expect(categoryTotal('hat', c, false)).toBe(1);
  });
  it('is null when a needed component is missing, for an average (ATOI) and for an unknown id: never a guess', () => {
    expect(categoryTotal('pts', { g: 4 }, false)).toBeNull();
    expect(categoryTotal('ppa', { ppp: 5, ppg: null }, false)).toBeNull();
    expect(categoryTotal('atoi', c, false)).toBeNull();
    expect(categoryTotal('nope', c, false)).toBeNull();
  });
  it('agrees with the per-game value: total / games for every counting category the projection supports', () => {
    for (const id of ALL_S.filter((x) => x !== 'atoi')) {
      const comps = { g: 8, a: 12, ppp: 6, ppg: 3, shg: 1, shp: 2, sog: 40, hit: 20, blk: 10, pim: 4, pm: 2, gwg: 1, fow: 30, fol: 25, hat: 1, toi: 4000 };
      const total = categoryTotal(id, comps, id === 'def');
      expect(perGameValue(id, { games: 4, c: comps }, id === 'def')).toBeCloseTo((total ?? NaN) / 4, 12);
    }
  });
  it('reports which categories are averages and which are inverse', () => {
    expect(categoryTraits('atoi')).toEqual({ average: true, lower: false });
    expect(categoryTraits('fol')).toEqual({ average: false, lower: true });
    expect(categoryTraits('g')).toEqual({ average: false, lower: false });
    expect(categoryTraits('zzz')).toBeUndefined();
  });
});

// Math audit (2026-12-22): the supplied Matchup table (You vs The Engine Stealer) reads G 18.0 vs 18.1 shown as −0.0, A 28.4 vs 30.7 as −2.2, PTS 46.5 vs 48.8 as −2.3, STP 14.9 vs 16.4 as −1.4, SOG 111.5 vs 121.7
// as −10.2, HIT 51.0 vs 56.1 as −5.1, PIM 21.7 vs 37.8 as −16.1, ATOI 19:52 vs 19:26 as +0:26. Those numbers are reproduced here from unrounded totals that display exactly so: every apparent
// inconsistency (PTS 46.5 ≠ 18.0 + 28.4, A 30.7 − 28.4 = 2.3 shown as 2.2) is the rounding of separately displayed totals, while the underlying arithmetic is exact.
describe('math audit: displayed totals and differences against the unrounded values', () => {
  const U = { g: 18.04, a: 28.44, ppp: 14.5, shp: 0.44, sog: 111.46, hit: 50.96, pim: 21.66, toi: 1192 }; // You
  const O = { g: 18.08, a: 30.68, ppp: 16, shp: 0.36, sog: 121.66, hit: 56.06, pim: 37.76, toi: 1166 }; // The Engine Stealer
  const side = (c: Record<string, number>) => [player('p', 1, sample(1, { ...c, ppg: 0, shg: 0, blk: 0, pm: 0, gwg: 0, fow: 0, fol: 0, hat: 0 }))];
  const ids = ['g', 'a', 'pts', 'stp', 'sog', 'hit', 'pim', 'atoi'];
  const rows = projectedImpact(side(U), side(O), ids).rows;
  const r = (id: string) => rows.find((x) => x.id === id)!;
  const shown = (id: string, x: number | null) => formatValue(id, x!, 'total');

  it('the displayed totals are the supplied ones', () => {
    expect([['g', 'incoming'], ['a', 'incoming'], ['pts', 'incoming'], ['stp', 'incoming'], ['sog', 'incoming'], ['hit', 'incoming'], ['pim', 'incoming']].map(([id, k]) => shown(id!, (r(id!) as never)[k!]))).toEqual(['18.0', '28.4', '46.5', '14.9', '111.5', '51.0', '21.7']);
    expect([['g', 'out'], ['a', 'out'], ['pts', 'out'], ['stp', 'out'], ['sog', 'out'], ['hit', 'out'], ['pim', 'out']].map(([id, k]) => shown(id!, (r(id!) as never)[k!]))).toEqual(['18.1', '30.7', '48.8', '16.4', '121.7', '56.1', '37.8']);
  });

  it('PTS is exactly G + A on both sides, from the unrounded totals (46.48 = 18.04 + 28.44), although the displayed 18.0 + 28.4 = 46.4', () => {
    expect(r('pts').incoming!).toBeCloseTo(r('g').incoming! + r('a').incoming!, 10);
    expect(r('pts').out!).toBeCloseTo(r('g').out! + r('a').out!, 10);
    expect(r('pts').incoming!).toBeCloseTo(46.48, 10);
    expect(Number(shown('g', r('g').incoming)) + Number(shown('a', r('a').incoming))).toBeCloseTo(46.4, 10); // the rounded parts do not add up; that is display rounding, not a calculation error
  });

  it('every difference is the unrounded totals subtracted, not the displayed numbers: A 30.7 − 28.4 shows as 2.2 because the totals are 30.68 and 28.44', () => {
    const text = (id: string) => categorySummary(rows).columns.find((c) => c.id === id)!.delta!.text;
    expect(r('a').net!).toBeCloseTo(-2.24, 10);
    expect(Number(shown('a', r('a').out)) - Number(shown('a', r('a').incoming))).toBeCloseTo(2.3, 10); // subtracting the displayed values would say 2.3
    expect(text('a')).toBe('−2.2');
    expect(text('pts')).toBe('−2.3'); // 48.76 − 46.48 = 2.28
    expect(text('stp')).toBe('−1.4'); // 16.36 − 14.94 = 1.42
    expect(text('sog')).toBe('−10.2');
    expect(text('hit')).toBe('−5.1');
    expect(text('pim')).toBe('−16.1');
  });

  it('G: the unrounded difference of −0.04 is shown as −0.04 (it was the −0.0 of the report), neither a tie nor a signed zero', () => {
    const g = categorySummary(rows).columns.find((c) => c.id === 'g')!;
    expect(g.delta).toEqual({ text: '−0.04', tone: 'bad' });
    expect(g.winner).toBe('out');
  });

  it('ATOI is compared as seconds per game and shown as minutes:seconds: 19:52 against 19:26 is +0:26 (26 seconds)', () => {
    const atoi = categorySummary(rows).columns.find((c) => c.id === 'atoi')!;
    expect(atoi.incoming).toBe(1192);
    expect(atoi.out).toBe(1166);
    expect(formatValue('atoi', atoi.incoming!, 'total')).toBe('19:52');
    expect(formatValue('atoi', atoi.out!, 'total')).toBe('19:26');
    expect(atoi.delta).toEqual({ text: '+0:26', tone: 'good' });
  });
});
