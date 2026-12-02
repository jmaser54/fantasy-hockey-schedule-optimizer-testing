import { describe, expect, it } from 'vitest';
import { describePosRank, formatPosRank, posRankAt, positionRanks, ranksInOrder, sortRank, type RankInput } from './positionRank.ts';

const sk = (id: string, positions: RankInput['positions'], value: number | null | undefined, defaultPosition?: RankInput['defaultPosition']): RankInput => ({ id, kind: 'skater', positions, value, ...(defaultPosition ? { defaultPosition } : {}) });
const gl = (id: string, value: number | null, positions: RankInput['positions'] = ['G']): RankInput => ({ id, kind: 'goalie', positions, value });
const rk = (m: ReturnType<typeof positionRanks>, id: string) => m.get(id)?.primary;

describe('positionRanks', () => {
  const field = [sk('c1', ['C'], 10), sk('c2', ['C'], 8), sk('c3', ['C'], 6), sk('lw1', ['LW'], 9), sk('lw2', ['LW'], 7), sk('rw1', ['RW'], 5), sk('d1', ['D'], 4), sk('d2', ['D'], 3), gl('g1', 12), gl('g2', 2)];
  it('ranks within each position, best first', () => {
    const m = positionRanks(field);
    expect(['c1', 'c2', 'c3'].map((id) => rk(m, id)!.rank)).toEqual([1, 2, 3]);
    expect(['lw1', 'lw2'].map((id) => rk(m, id)!.rank)).toEqual([1, 2]);
    expect(rk(m, 'rw1')).toEqual({ pos: 'RW', rank: 1, of: 1 });
    expect(['d1', 'd2'].map((id) => rk(m, id)!.rank)).toEqual([1, 2]);
  });
  it('keeps skaters and goalies apart: a goalie with a better rating than every skater does not change a skater rank, and goalies rank among goalies', () => {
    const m = positionRanks(field);
    expect(rk(m, 'g1')).toEqual({ pos: 'G', rank: 1, of: 2 });
    expect(rk(m, 'g2')).toEqual({ pos: 'G', rank: 2, of: 2 });
    expect(rk(m, 'c1')!.rank).toBe(1);
    expect(rk(m, 'c1')!.of).toBe(3);
    expect(positionRanks([...field, gl('g3', 99)]).get('c1')!.primary).toEqual(rk(m, 'c1'));
  });
  it('a goalie without G eligibility and a skater with only G are not ranked', () => {
    const m = positionRanks([gl('g1', 5, ['C']), sk('s1', ['G'], 5)]);
    expect(m.size).toBe(0);
  });
  it('a multi-position player is ranked at every eligible position, against everyone eligible there', () => {
    const m = positionRanks([sk('both', ['C', 'LW'], 7), sk('c', ['C'], 9), sk('c2', ['C'], 5), sk('lw', ['LW'], 4), sk('lw2', ['LW'], 8)]);
    const both = m.get('both')!;
    expect(both.all).toEqual([{ pos: 'C', rank: 2, of: 3 }, { pos: 'LW', rank: 2, of: 3 }]);
  });
  it('the rank shown is the one at the ESPN default position, else the best (C, LW, RW, D order on equal ranks)', () => {
    const base = [sk('x', ['C', 'LW'], 7, 'C'), sk('c1', ['C'], 9), sk('c2', ['C'], 8), sk('lw1', ['LW'], 3)];
    expect(positionRanks(base).get('x')!.primary).toEqual({ pos: 'C', rank: 3, of: 3 }); // default C although he is better at LW
    const noDefault = [sk('x', ['C', 'LW'], 7), sk('c1', ['C'], 9), sk('c2', ['C'], 8), sk('lw1', ['LW'], 3)];
    expect(positionRanks(noDefault).get('x')!.primary).toEqual({ pos: 'LW', rank: 1, of: 2 });
    const tie = [sk('x', ['LW', 'RW'], 5), sk('a', ['LW'], 9), sk('b', ['RW'], 9)];
    expect(positionRanks(tie).get('x')!.primary.pos).toBe('LW');
    const badDefault = [sk('x', ['C'], 5, 'D')];
    expect(positionRanks(badDefault).get('x')!.primary.pos).toBe('C'); // a default the player is not eligible for is ignored
  });
  it('ties share a rank and the next rank skips', () => {
    const m = positionRanks([sk('a', ['C'], 9), sk('b', ['C'], 7), sk('c', ['C'], 7), sk('d', ['C'], 5)]);
    expect(['a', 'b', 'c', 'd'].map((id) => rk(m, id)!.rank)).toEqual([1, 2, 2, 4]);
    expect(positionRanks([sk('a', ['C'], 1.0000000001), sk('b', ['C'], 1)]).get('a')!.primary.rank).toBe(1); // float noise is a tie
    expect(positionRanks([sk('a', ['C'], 1.0000000001), sk('b', ['C'], 1)]).get('b')!.primary.rank).toBe(1);
  });
  it('a player without a rating gets no rank and is not counted; a rating of 0 is a rating', () => {
    const m = positionRanks([sk('a', ['C'], 3), sk('none', ['C'], null), sk('nan', ['C'], Number.NaN), sk('undef', ['C'], undefined), sk('zero', ['C'], 0)]);
    expect(m.has('none') || m.has('nan') || m.has('undef')).toBe(false);
    expect(rk(m, 'a')).toEqual({ pos: 'C', rank: 1, of: 2 });
    expect(rk(m, 'zero')).toEqual({ pos: 'C', rank: 2, of: 2 });
  });
  it('a skater with no usable position gets no rank', () => {
    expect(positionRanks([sk('a', [], 3), sk('b', ['C'], 2)]).has('a')).toBe(false);
  });
  it('does not depend on the order of the inputs', () => {
    const a = positionRanks(field);
    const b = positionRanks([...field].reverse());
    for (const i of field) expect(b.get(i.id)).toEqual(a.get(i.id));
  });
  it('follows the ratings: change a value and the ranks move; a smaller or larger table changes nothing (the population is the input)', () => {
    const before = positionRanks(field);
    const after = positionRanks(field.map((i) => (i.id === 'c3' ? { ...i, value: 99 } : i)));
    expect(rk(after, 'c3')!.rank).toBe(1);
    expect(rk(after, 'c1')!.rank).toBe(2);
    expect(rk(before, 'c3')!.rank).toBe(3);
  });
});

describe('display helpers', () => {
  const m = positionRanks([sk('x', ['C', 'LW'], 7, 'C'), sk('c', ['C'], 9), sk('lw', ['LW'], 4)]);
  it('formats the primary rank and the rank at a filtered position', () => {
    const r = m.get('x')!;
    expect(formatPosRank(r.primary)).toBe('C2');
    expect(formatPosRank(posRankAt(r, 'LW')!)).toBe('LW1');
    expect(formatPosRank(posRankAt(r, 'D') ?? r.primary)).toBe('C2'); // not ranked there: his own
    expect(posRankAt(undefined, 'C')).toBeUndefined();
  });
  it('explains every rank in the tooltip, the normalized ranks apart', () => {
    expect(describePosRank(m.get('x')!)).toBe('Position rank by the season Player Rater (your League Settings categories): C 2 of 2 · LW 1 of 2');
    expect(describePosRank(m.get('x')!, m.get('x')!)).toMatch(/\. Normalized position rank, beneath: C 2 of 2 · LW 1 of 2$/);
  });
});

describe('POS RK per position, in the order of the positions next to the name', () => {
  // One, two and three eligible positions, with ranks that differ between positions.
  const field = [
    sk('one', ['D'], 5), sk('d2', ['D'], 9),
    sk('two', ['C', 'LW'], 7), sk('c1', ['C'], 9), sk('c2', ['C'], 8), sk('lw1', ['LW'], 3),
    sk('three', ['C', 'LW', 'RW'], 6), sk('rw1', ['RW'], 8), sk('rw2', ['RW'], 7), sk('rw3', ['RW'], 6.5), sk('lw2', ['LW'], 6.5),
  ];
  const m = positionRanks(field);
  it('a one-position player has one rank', () => {
    expect(ranksInOrder(m.get('one'), ['D'])).toEqual([2]);
  });
  it('a two-position player has two ranks that can differ: C, LW with ranks 3 and 1 shows 3, 1', () => {
    expect(ranksInOrder(m.get('two'), ['C', 'LW'])).toEqual([3, 1]);
  });
  it('a three-position player has three ranks, one per listed position, in the listed order', () => {
    expect(ranksInOrder(m.get('three'), ['C', 'LW', 'RW'])).toEqual([4, 3, 4]);
    expect(ranksInOrder(m.get('three'), ['RW', 'C', 'LW'])).toEqual([4, 4, 3]); // the order follows the list, not the position names
  });
  it('a listed position with no population gives null, so every line has one slot per position; no player gives all nulls', () => {
    expect(ranksInOrder(m.get('two'), ['C', 'LW', 'D'])).toEqual([3, 1, null]);
    expect(ranksInOrder(undefined, ['C', 'LW'])).toEqual([null, null]);
  });
  it('the regular and the normalized ranks are separate populations (a normalized rating can reorder the players)', () => {
    const regular = positionRanks([sk('a', ['C'], 9), sk('b', ['C'], 5)]);
    const normalized = positionRanks([sk('a', ['C'], 2), sk('b', ['C'], 6)]);
    expect(ranksInOrder(regular.get('a'), ['C'])).toEqual([1]);
    expect(ranksInOrder(normalized.get('a'), ['C'])).toEqual([2]);
    expect(positionRanks([gl('g', null)]).size).toBe(0); // a goalie has no normalized rating, so no normalized rank
  });
  it('the sort rank is the first listed position, or the position the table is filtered to, even when that is not the first', () => {
    const r = m.get('two')!;
    expect(sortRank(r, ['C', 'LW'])).toBe(3);
    expect(sortRank(r, ['C', 'LW'], 'LW')).toBe(1);
    expect(sortRank(r, ['C', 'LW'], 'C')).toBe(3);
    expect(sortRank(r, ['C', 'LW'], 'D')).toBeNull(); // not ranked at the filtered position
    expect(sortRank(r, [])).toBeNull();
  });
});

describe('league eligibility override and POS RK (2026-12-02)', () => {
  const base = [
    { id: 'tk', kind: 'skater' as const, positions: ['RW'] as const, value: 5 },
    { id: 'a', kind: 'skater' as const, positions: ['LW'] as const, value: 9 },
    { id: 'b', kind: 'skater' as const, positions: ['RW'] as const, value: 7 },
    { id: 'c', kind: 'skater' as const, positions: ['LW'] as const, value: 3 },
  ];
  it('adding a position ranks the player in that population too, and changes no rating', () => {
    const before = positionRanks(base);
    expect(before.get('tk')!.all).toEqual([{ pos: 'RW', rank: 2, of: 2 }]);
    const after = positionRanks(base.map((i) => (i.id === 'tk' ? { ...i, positions: ['LW', 'RW'] as const } : i)));
    expect(after.get('tk')!.all).toEqual([{ pos: 'LW', rank: 2, of: 3 }, { pos: 'RW', rank: 2, of: 2 }]);
    // others' ranks at LW now count him; values are inputs and never change
    expect(after.get('c')!.all).toEqual([{ pos: 'LW', rank: 3, of: 3 }]);
    expect(before.get('c')!.all).toEqual([{ pos: 'LW', rank: 2, of: 2 }]);
  });
  it('removing a position drops him from that population', () => {
    const two = positionRanks(base.map((i) => (i.id === 'tk' ? { ...i, positions: ['LW', 'RW'] as const } : i)));
    const one = positionRanks(base.map((i) => (i.id === 'tk' ? { ...i, positions: ['LW'] as const } : i)));
    expect(two.get('tk')!.all.map((e) => e.pos)).toEqual(['LW', 'RW']);
    expect(one.get('tk')!.all.map((e) => e.pos)).toEqual(['LW']);
    expect(one.get('b')!.all).toEqual([{ pos: 'RW', rank: 1, of: 1 }]);
  });
});
