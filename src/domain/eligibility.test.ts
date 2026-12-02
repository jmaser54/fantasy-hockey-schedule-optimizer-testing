import { describe, expect, it } from 'vitest';
import { applyEligibility, defaultPositionsOf, eligibilityKey, loadEligibility, setOverride, validEligibility, withEligibility } from './eligibility.ts';
import type { Player } from './types.ts';
import { effectivePositions, toLineupPlayers } from './roster.ts';

const tk = { id: 'nhl-8479314', name: 'Matthew Tkachuk', team: 'FLA', positions: ['RW'], defaultPosition: 'RW', eligibilitySource: 'espn', nhlId: 8479314, espnId: 4024854 } as Player;
const goalie = { id: 'nhl-1', name: 'G One', team: 'DAL', positions: ['G'], defaultPosition: 'G', eligibilitySource: 'espn', nhlId: 1 } as Player;
const espnOnly = { id: 'espn-77', name: 'Call Up', team: 'CAR', positions: ['D'], eligibilitySource: 'espn', espnId: 77 } as Player;

describe('league eligibility overrides', () => {
  it('adds a position, keeps the default position, and remembers the data default', () => {
    const p = withEligibility(tk, { 'nhl-8479314': ['LW', 'RW'] });
    expect(p.positions).toEqual(['LW', 'RW']);
    expect(p.defaultPosition).toBe('RW');
    expect(defaultPositionsOf(p)).toEqual(['RW']);
    expect(tk.positions).toEqual(['RW']); // the published player is untouched
  });
  it('removes a position and moves the default position when it is removed', () => {
    const two = { ...tk, positions: ['LW', 'RW'], defaultPosition: 'LW' } as Player;
    const p = withEligibility(two, { 'nhl-8479314': ['RW'] });
    expect(p.positions).toEqual(['RW']);
    expect(p.defaultPosition).toBe('RW');
  });
  it('an override equal to the default, or invalid for the player, changes nothing', () => {
    expect(withEligibility(tk, { 'nhl-8479314': ['RW'] })).toBe(tk);
    expect(withEligibility(tk, { 'nhl-8479314': ['G'] })).toBe(tk);
    expect(withEligibility(tk, { 'nhl-8479314': [] })).toBe(tk);
    expect(withEligibility(goalie, { 'nhl-1': ['C'] })).toBe(goalie);
  });
  it('rejects nonsensical combinations: a skater never gets G, a goalie is only G, nothing empty or unknown', () => {
    expect(validEligibility(['RW'], ['RW', 'G'])).toBeNull();
    expect(validEligibility(['RW'], [])).toBeNull();
    expect(validEligibility(['G'], ['G', 'C'])).toBeNull();
    expect(validEligibility(['G'], ['G'])).toEqual(['G']);
    expect(validEligibility(['RW'], ['XX' as never])).toBeNull();
    expect(validEligibility(['RW'], ['RW', 'C', 'RW'])).toEqual(['C', 'RW']);
  });
  it('is keyed by the NHL id, and also reaches an ESPN-only player by its directory id or espn alias', () => {
    expect(eligibilityKey(tk)).toBe('nhl-8479314');
    expect(withEligibility(espnOnly, { 'espn-77': ['C', 'D'] }).positions).toEqual(['C', 'D']);
    expect(withEligibility({ ...espnOnly, nhlId: 5 } as Player, { 'espn-77': ['C'] }).positions).toEqual(['C']); // linked later: the saved espn key still applies
  });
  it('a stale id matches nobody; no overrides returns the same directory', () => {
    const dir = [tk, goalie];
    expect(applyEligibility(dir, {})).toBe(dir);
    const out = applyEligibility(dir, { 'nhl-999999': ['C'], 'bogus': ['LW'] });
    expect(out.map((p) => p.positions)).toEqual([['RW'], ['G']]);
  });
  it('setOverride saves, resets (restoring the latest default) and drops an override equal to the default', () => {
    const saved = setOverride({}, tk, ['LW', 'RW']);
    expect(saved).toEqual({ 'nhl-8479314': ['LW', 'RW'] });
    const applied = withEligibility(tk, saved);
    expect(setOverride(saved, applied, null)).toEqual({});
    expect(setOverride(saved, applied, ['RW'])).toEqual({}); // equals the data default
    expect(setOverride({}, tk, ['RW', 'G'])).toEqual({}); // invalid: unchanged
    // after a data refresh changes the default, the saved override still applies and Reset restores the new default
    const refreshed = { ...tk, positions: ['LW'], defaultPosition: 'LW' } as Player;
    expect(withEligibility(refreshed, saved).positions).toEqual(['LW', 'RW']);
    expect(withEligibility(refreshed, {}).positions).toEqual(['LW']);
  });
  it('loadEligibility keeps well-formed entries only', () => {
    expect(loadEligibility({ a: ['RW', 'LW'], b: [], c: ['G', 'C'], d: ['Z'], e: 'x', f: ['G'] })).toEqual({ a: ['LW', 'RW'], f: ['G'] });
    expect(loadEligibility(null)).toEqual({});
    expect(loadEligibility([1])).toEqual({});
  });
  it('reaches the lineup optimizer input; a roster entry\'s own override still wins for that entry', () => {
    const [p] = applyEligibility([tk], { 'nhl-8479314': ['LW', 'RW'] });
    const map = new Map([[p!.id, p!]]);
    expect(toLineupPlayers([{ playerId: p!.id, onIr: false }], map)[0]!.positions).toEqual(['LW', 'RW']);
    expect(effectivePositions({ playerId: p!.id, onIr: false, positionsOverride: ['C'] }, p!)).toEqual(['C']);
  });
});
