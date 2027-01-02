import { describe, expect, it } from 'vitest';
import { activeExcess, correctFirstText, irExcess, leaveText, limitWarnings, overLimit } from './rosterResolve.ts';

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
  it('gives the exact warnings, one per limit, both when both are exceeded, none at exactly the limits', () => {
    const OVER = 'Roster is over the limit. Drop or move a player to IR.';
    const IR = 'Too many players are on IR. Activate a player from IR.';
    expect(limitWarnings(e(22, 2), league)).toEqual([]);
    expect(limitWarnings(e(23, 2), league)).toEqual([OVER]);
    expect(limitWarnings(e(30, 2), league)).toEqual(['Roster is over the limit. Drop or move 8 players to IR.']);
    expect(limitWarnings(e(22, 3), league)).toEqual([IR]);
    expect(limitWarnings(e(23, 3), league)).toEqual([OVER, IR]);
    // IR players are never part of the roster count, and an open IR slot never makes room: 20 + 4 is only over on IR.
    expect(limitWarnings(e(20, 4), league)).toEqual([IR]);
    expect(limitWarnings(e(23, 0), league)).toEqual([OVER]);
    expect(limitWarnings(e(1, 1), { rosterSize: 22, irSlots: 0 })).toEqual([IR]);
    expect(limitWarnings(e(40, 9), { rosterSize: NaN, irSlots: NaN })).toEqual([]);
    expect(leaveText(e(23), league)).toBe(`Finish your roster before leaving. ${OVER}`);
  });
  it('names the teams to correct', () => {
    expect(correctFirstText(['My Team'])).toBe('My Team’s roster doesn’t fit your league settings. Correct it before continuing.');
    expect(correctFirstText(['My Team', 'Alpha'])).toBe('The rosters of My Team and Alpha don’t fit your league settings. Correct them before continuing.');
  });
});
