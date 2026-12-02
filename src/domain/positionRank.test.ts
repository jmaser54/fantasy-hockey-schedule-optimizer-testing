import { describe, expect, it } from 'vitest';
import { describePosRank, formatPosRank, posRankAt, positionRanks, type RankInput } from './positionRank.ts';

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
  it('explains every rank in the tooltip', () => {
    expect(describePosRank(m.get('x')!)).toBe('Position rank by the season Player Rater (your League Settings categories): C 2 of 2 · LW 1 of 2');
  });
});
