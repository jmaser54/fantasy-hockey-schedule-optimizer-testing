import { describe, expect, it } from 'vitest';
import { effectivePicks, livePending, loadPendingImport, pendingDone, pendingRequest, pendingSummary, roomFacts, stillNeeded } from './pendingAdds.ts';
import { initialState, reducer } from '../state/appState.ts';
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

  it('a saved choice to move a player to IR no longer counts once the player is not IR-eligible', () => {
    expect(effectivePicks({ a: 'ir', f: 'ir' }, roster(['a', 'f']), false, resolve)).toEqual({ a: 'ir' });
  });
  it('the confirmation names the roster it leaves; the result names every change', () => {
    const s = pendingSummary(['x', 'y'], { a: 'ir', g: 'drop' }, (id) => id.toUpperCase(), 'Alpha', { active: 22, irUsed: 1, rosterSize: 22, irSlots: 3 });
    expect(s.after).toBe('After: 22 of 22 active · IR 2 of 3');
    expect(pendingSummary(['x'], {}, (id) => id, 'T', { active: 3, irUsed: 0, rosterSize: null, irSlots: 0 }).after).toBe('After: 4 active');
    expect(pendingDone(['x', 'y', 'z'], { a: 'ir', g: 'drop' }, (id) => id.toUpperCase())).toBe('Import complete: added X, Y and Z. Moved A to IR. Dropped G.');
  });
  it('loading a saved pending import keeps only valid ids (once each) and drop / ir choices; an empty list is none', () => {
    expect(loadPendingImport({ ids: ['a', 'a', 3, '', 'b'], picks: { c: 'ir', d: 'drop', e: 'bench', f: 1 } })).toEqual({ ids: ['a', 'b'], picks: { c: 'ir', d: 'drop' } });
    expect(loadPendingImport({ ids: [] })).toBeUndefined();
    expect(loadPendingImport('x')).toBeUndefined();
    expect(loadPendingImport(null)).toBeUndefined();
  });
  it('the reducer keeps My Team’s and each Opponent Team’s pending import apart', () => {
    let s = reducer(initialState(), { type: 'opponentCreate', id: 't1', name: 'One' });
    s = reducer(s, { type: 'opponentCreate', id: 't2', name: 'Two' });
    s = reducer(s, { type: 'setPendingImport', value: { ids: ['m'], picks: {} } });
    s = reducer(s, { type: 'setPendingImport', team: 't1', value: { ids: ['o'], picks: { a: 'ir' } } });
    expect(s.pendingImport).toEqual({ ids: ['m'], picks: {} });
    expect(s.opponents.map((t) => t.pendingImport)).toEqual([{ ids: ['o'], picks: { a: 'ir' } }, undefined]);
    const cleared = reducer(s, { type: 'setPendingImport', team: 't1', value: null });
    expect(cleared.opponents[0]!.pendingImport).toBeUndefined();
    expect(cleared.pendingImport).toEqual({ ids: ['m'], picks: {} });
    expect(reducer(cleared, { type: 'setPendingImport', value: { ids: [], picks: {} } }).pendingImport).toBeUndefined();
    expect(reducer(cleared, { type: 'setPendingImport', team: 'nope', value: { ids: ['x'], picks: {} } })).toBe(cleared);
  });
});
