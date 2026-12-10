import { describe, expect, it } from 'vitest';
import { optimizeDates } from './optimizer.ts';
import { groupCapacity } from './capacity.ts';
import { DEFAULT_LEAGUE, NEW_USER_LEAGUE, activeSlotCount, hasNoPositionSlots, isLeagueComplete, isPositionSlot, validateLeague } from './league.ts';
import { leagueGaps } from './setupGaps.ts';
import { DEFAULT_SCORING } from './scoring.ts';
import { player, sched } from './testUtils.ts';
import type { LeagueConfig } from './types.ts';

const withCounts = (counts: Record<string, number>): LeagueConfig => ({
  ...structuredClone(DEFAULT_LEAGUE),
  slots: DEFAULT_LEAGUE.slots.map((s) => ({ ...s, count: counts[s.id] ?? NaN })),
});

describe('blank slot counts are zero (2026-12-10)', () => {
  it('a blank count adds no seat and is not an error in a complete league', () => {
    const l = withCounts({ C: 2, G: 1 });
    expect(activeSlotCount(l)).toBe(3);
    expect(validateLeague(l)).toEqual([]);
    expect(isLeagueComplete(l)).toBe(true);
    expect(groupCapacity(l.slots)).toEqual({ skaters: 2, goalies: 1 });
  });
  it('a flex-only league (UTIL only) is valid and has no position-specific slot', () => {
    const l = withCounts({ UTIL: 3 });
    expect(isLeagueComplete(l)).toBe(true);
    expect(hasNoPositionSlots(l)).toBe(true);
    expect(isPositionSlot(l.slots.find((s) => s.id === 'UTIL')!)).toBe(false);
    expect(isPositionSlot(l.slots.find((s) => s.id === 'G')!)).toBe(true);
  });
  it('position slots entered: not flex-only; an explicit 0 counts as none', () => {
    expect(hasNoPositionSlots(withCounts({ UTIL: 1, D: 2 }))).toBe(false);
    expect(hasNoPositionSlots(withCounts({ UTIL: 1, D: 0, G: 0 }))).toBe(true);
  });
  it('zero active seats is never a usable league, whether blank or explicit zeros', () => {
    for (const l of [withCounts({}), withCounts({ C: 0, UTIL: 0 })]) {
      expect(validateLeague(l)).toContain('Add at least one active lineup slot.');
      expect(isLeagueComplete(l)).toBe(false);
    }
    // ... but a draft that is still being set up (blanks allowed) can be saved, as before.
    expect(validateLeague(withCounts({}), { allowBlank: true })).toEqual([]);
  });
  it('a new user starts incomplete; filling roster size, IR and one seat completes the league', () => {
    expect(isLeagueComplete(NEW_USER_LEAGUE)).toBe(false);
    expect(isLeagueComplete({ ...NEW_USER_LEAGUE, rosterSize: 10, irSlots: 0 })).toBe(false);
    const l = { ...NEW_USER_LEAGUE, rosterSize: 10, irSlots: 0, slots: NEW_USER_LEAGUE.slots.map((s) => (s.id === 'UTIL' ? { ...s, count: 2 } : s)) };
    expect(isLeagueComplete(l)).toBe(true);
    expect(leagueGaps(l, { ...DEFAULT_SCORING, confirmed: true })).toEqual([]);
  });
  it('wrong numbers are still rejected; seats still cannot exceed the roster size', () => {
    expect(validateLeague({ ...withCounts({ C: 1 }), slots: withCounts({ C: 1 }).slots.map((s) => (s.id === 'D' ? { ...s, count: -1 } : s)) }).join()).toMatch(/count must be 0 or more/);
    expect(validateLeague({ ...withCounts({ UTIL: 5 }), rosterSize: 3 })).toContain('Active lineup slots exceed roster size.');
  });
  it('the optimizer seats a flex-only league, and a goalie slot is still optional for the manager', () => {
    const l = withCounts({ UTIL: 2, G: 2 });
    const schedule = sched([['2027-03-01', 'AAA', 'ZZZ']]);
    const roster = [
      { ...player('a', 'AAA', ['C']) },
      { ...player('b', 'AAA', ['D']) },
      { ...player('gk', 'AAA', ['G']) },
    ];
    const day = optimizeDates(['2027-03-01'], roster, l, schedule).get('2027-03-01')!;
    expect(day.usable).toBe(3);
    // The same league with no goalie slot at all leaves the goalie on the bench.
    const noG = optimizeDates(['2027-03-01'], roster, withCounts({ UTIL: 2 }), schedule).get('2027-03-01')!;
    expect(noG.usable).toBe(2);
  });
});
