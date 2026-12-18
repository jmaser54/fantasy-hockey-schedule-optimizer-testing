import { describe, expect, it } from 'vitest';
import { effectivePicks, livePending, pendingRequest, pendingSummary, roomFacts, stillNeeded } from './pendingAdds.ts';
import type { Player, RosterEntry } from './types.ts';

const P = (id: string, injuryStatus?: string): Player => ({ id, name: id.toUpperCase(), team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', injuryStatus });
const roster = (active: string[], ir: string[] = []): RosterEntry[] => [...active.map((playerId) => ({ playerId, onIr: false })), ...ir.map((playerId) => ({ playerId, onIr: true }))];
const statuses: Record<string, string> = { a: 'OUT', b: 'INJURY_RESERVE', c: 'SUSPENSION', d: 'DAY_TO_DAY', e: 'QUESTIONABLE', f: 'ACTIVE' };
const resolve = (id: string) => P(id, statuses[id]);

describe('bulk-add roster room (2026-12-18)', () => {
  it('needed spots, IR capacity and the eligible players (Out, NHL IR, Suspended only)', () => {
    const r = roster(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['h']);
    const f = roomFacts(r, { rosterSize: 7, irSlots: 3 }, 2, resolve);
    expect(f).toMatchObject({ needed: 2, irUsed: 1, irSlots: 3, irOpen: 2, irCandidates: ['a', 'b', 'c'], irCanFree: 2, dropsNeeded: false });
  });
  it('IR capacity below the need asks for drops; a league without IR offers no IR candidates', () => {
    expect(roomFacts(roster(['a', 'b', 'g']), { rosterSize: 3, irSlots: 1 }, 2, resolve)).toMatchObject({ needed: 2, irCanFree: 1, dropsNeeded: true });
    expect(roomFacts(roster(['a', 'b', 'g']), { rosterSize: 3, irSlots: 0 }, 1, resolve)).toMatchObject({ irCandidates: [], irCanFree: 0, dropsNeeded: true });
  });
  it('a blank league setting is no limit', () => {
    expect(roomFacts(roster(['a', 'g']), { rosterSize: NaN, irSlots: NaN }, 5, resolve)).toMatchObject({ needed: 0, irOpen: null, irSlots: null, dropsNeeded: false });
  });
  it('the pending list drops duplicates, players already on the roster and players another team has', () => {
    expect(livePending(['x', 'y', 'x', 'a', 'z'], roster(['a']), (id) => (id === 'z' ? 'Beta' : null))).toEqual(['x', 'y']);
  });
  it('drop choices count only when drops are needed, and only for players still active', () => {
    const picks = { a: 'ir', g: 'drop', h: 'drop' } as const;
    expect(effectivePicks(picks, roster(['a', 'g'], ['h']), false)).toEqual({ a: 'ir' });
    expect(effectivePicks(picks, roster(['a', 'g'], ['h']), true)).toEqual({ a: 'ir', g: 'drop' });
    expect(stillNeeded(2, { a: 'ir' })).toBe(1);
    expect(stillNeeded(1, { a: 'ir', g: 'drop' })).toBe(0);
  });
  it('one planner request: drops, IR moves, then every pending add, all today with limits enforced; the confirmation names each change', () => {
    expect(pendingRequest(['x', 'y'], { a: 'ir', g: 'drop' }, '2027-03-01')).toEqual({
      type: 'apply',
      enforceLimits: true,
      ops: [
        { kind: 'drop', playerId: 'g', date: '2027-03-01' },
        { kind: 'toIr', playerId: 'a', date: '2027-03-01' },
        { kind: 'add', playerId: 'x', date: '2027-03-01' },
        { kind: 'add', playerId: 'y', date: '2027-03-01' },
      ],
    });
    expect(pendingSummary(['x'], { a: 'ir', g: 'drop' }, (id) => id.toUpperCase(), 'Alpha')).toEqual({ title: 'Make these changes to Alpha?', lines: ['Move A to IR', 'Drop G', 'Add X'] });
  });
});
