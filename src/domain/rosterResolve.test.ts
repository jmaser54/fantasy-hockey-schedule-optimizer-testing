import { describe, expect, it } from 'vitest';
import { activeExcess, irExcess, overLimit, resolveText, rosterFullText } from './rosterResolve.ts';

const e = (n: number, ir = 0) => [...Array.from({ length: n }, (_, i) => ({ playerId: `a${i}`, onIr: false })), ...Array.from({ length: ir }, (_, i) => ({ playerId: `i${i}`, onIr: true }))];
const league = { rosterSize: 22, irSlots: 2 };

describe('rosterResolve', () => {
  it('counts the active players over the roster size and the IR players over the IR slots; a blank limit is no limit', () => {
    expect(activeExcess(e(24), league)).toBe(2);
    expect(activeExcess(e(22, 2), league)).toBe(0);
    expect(irExcess(e(10, 3), league)).toBe(1);
    expect(overLimit(e(22, 2), league)).toBe(false);
    expect(overLimit(e(23), league)).toBe(true);
    expect(overLimit(e(40, 9), { rosterSize: NaN, irSlots: NaN })).toBe(false);
  });
  it('words the warning like the established message, with the count when several players must be resolved', () => {
    expect(rosterFullText(1)).toBe('Roster is full. Drop or move a player to IR.');
    expect(rosterFullText(2)).toBe('Roster is full. Drop or move 2 players to IR.');
    expect(resolveText(e(24), league)).toBe('Roster is full. Drop or move 2 players to IR.');
    expect(resolveText(e(22, 2), league)).toBe('');
  });
});
