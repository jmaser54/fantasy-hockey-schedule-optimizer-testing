import { describe, expect, it } from 'vitest';
import { cardLabels, ownershipLabels, ownershipOf, persistentOwnerOf, resolveCardContext } from './cardOwnership.ts';
import type { RosterEvent } from './rosterTimeline.ts';
import type { Player, RosterEntry } from './types.ts';

const P = (id: string, nhlId: number, extra: Partial<Player> = {}): Player => ({ id, name: id, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId, ...extra });
const dir = [P('nhl-1', 1), P('nhl-2', 2), P('nhl-3', 3, { espnId: 903 })];
const resolve = (id: string) => dir.find((p) => p.id === id || `nhl-${p.nhlId}` === id || (p.espnId !== undefined && `espn-${p.espnId}` === id));
const entry = (playerId: string, onIr = false): RosterEntry => ({ playerId, onIr });
const TODAY = '2027-03-10';
const ev = (playerId: string, date: string | null, status: RosterEvent['status']): RosterEvent => ({ playerId, date, status });

describe('resolveCardContext: the user’s team is the default', () => {
  it('nothing named: the user’s team, manageable', () => expect(resolveCardContext(undefined, undefined)).toEqual({ team: 'me', readOnly: false }));
  it('the opponent only when a source names it', () => {
    expect(resolveCardContext('opponent', undefined)).toEqual({ team: 'opponent', readOnly: false });
    expect(resolveCardContext(undefined, 'opponent')).toEqual({ team: 'opponent', readOnly: false });
    expect(resolveCardContext('opponent', 'opponent').team).toBe('opponent');
  });
  it('conflicting sources are ambiguous: the user’s team and nothing can be changed', () => {
    expect(resolveCardContext('opponent', 'me')).toEqual({ team: 'me', readOnly: true });
    expect(resolveCardContext('me', 'opponent')).toEqual({ team: 'me', readOnly: true });
  });
  it('an unrecognized team value is never the opponent', () => {
    expect(resolveCardContext('Opponent' as never, 'them' as never)).toEqual({ team: 'me', readOnly: false });
  });
  it('read-only is kept, and does not change the team', () => {
    expect(resolveCardContext('opponent', undefined, true)).toEqual({ team: 'opponent', readOnly: true });
    expect(resolveCardContext(undefined, undefined, true)).toEqual({ team: 'me', readOnly: true });
  });
});

describe('ownershipOf', () => {
  it('active, IR and unowned players of a roster with no timeline (the entry flag decides)', () => {
    const book = [entry('nhl-1'), entry('nhl-2', true)];
    expect(ownershipOf(book, [], 1, resolve, TODAY)).toMatchObject({ status: 'active', scheduled: null });
    expect(ownershipOf(book, [], 2, resolve, TODAY)).toMatchObject({ status: 'ir', scheduled: null });
    expect(ownershipOf(book, [], 3, resolve, TODAY)).toMatchObject({ status: 'out', scheduled: null, entry: undefined });
  });
  it('the timeline, not the entry flag, decides once there are events', () => {
    const book = [entry('nhl-1', true), entry('nhl-2', false)];
    const events = [ev('nhl-1', null, 'ir'), ev('nhl-1', '2027-03-05', 'active'), ev('nhl-2', null, 'active'), ev('nhl-2', '2027-03-09', 'out')];
    expect(ownershipOf(book, events, 1, resolve, TODAY).status).toBe('active'); // flag says IR, the timeline says active since the 5th
    expect(ownershipOf(book, events, 2, resolve, TODAY).status).toBe('out'); // dropped on the 9th
  });
  it('a scheduled addition: not on the roster yet, with the date', () => {
    const o = ownershipOf([entry('nhl-3')], [ev('nhl-3', '2027-03-15', 'active')], 3, resolve, TODAY);
    expect(o).toMatchObject({ status: 'out', scheduled: { kind: 'add', date: '2027-03-15' } });
    expect(ownershipLabels(o)).toEqual({ current: 'Not on roster', scheduled: 'Add scheduled Mar 15' });
  });
  it('a scheduled drop: still on the roster today, with the date', () => {
    const o = ownershipOf([entry('nhl-1')], [ev('nhl-1', null, 'active'), ev('nhl-1', '2027-03-20', 'out')], 1, resolve, TODAY);
    expect(o).toMatchObject({ status: 'active', scheduled: { kind: 'drop', date: '2027-03-20' } });
    expect(ownershipLabels(o)).toEqual({ current: 'On roster', scheduled: 'Drop scheduled Mar 20' });
  });
  it('scheduled IR moves and activations are named too; an event dated today is the current status, not scheduled', () => {
    const ir = ownershipOf([entry('nhl-1')], [ev('nhl-1', null, 'active'), ev('nhl-1', '2027-03-12', 'ir')], 1, resolve, TODAY);
    expect(ir.scheduled).toEqual({ kind: 'ir', date: '2027-03-12' });
    const act = ownershipOf([entry('nhl-1', true)], [ev('nhl-1', null, 'ir'), ev('nhl-1', '2027-03-12', 'active')], 1, resolve, TODAY);
    expect(act).toMatchObject({ status: 'ir', scheduled: { kind: 'activate', date: '2027-03-12' } });
    const now = ownershipOf([entry('nhl-1')], [ev('nhl-1', null, 'active'), ev('nhl-1', TODAY, 'out')], 1, resolve, TODAY);
    expect(now).toMatchObject({ status: 'out', scheduled: null });
  });
  it('a later event that repeats the status in force is not a scheduled change; the next real change is', () => {
    const o = ownershipOf([entry('nhl-1')], [ev('nhl-1', null, 'active'), ev('nhl-1', '2027-03-12', 'active'), ev('nhl-1', '2027-03-18', 'out')], 1, resolve, TODAY);
    expect(o.scheduled).toEqual({ kind: 'drop', date: '2027-03-18' });
  });
  it('a player saved under an older id is the same player (legacy / replaced ids), found by identity', () => {
    const book = [entry('espn-903', true)]; // saved before the player gained an NHL match: resolves to nhl-3
    expect(ownershipOf(book, [], 3, resolve, TODAY)).toMatchObject({ status: 'ir', entry: { playerId: 'espn-903' } });
    const withEvents = ownershipOf(book, [ev('espn-903', null, 'ir'), ev('espn-903', '2027-03-20', 'out')], 3, resolve, TODAY);
    expect(withEvents).toMatchObject({ status: 'ir', scheduled: { kind: 'drop', date: '2027-03-20' } });
  });
  it('an entry that does not resolve to this player never matches it', () => {
    expect(ownershipOf([entry('custom-9'), entry('nhl-2')], [], 1, resolve, TODAY).status).toBe('out');
  });
  it('is a function of the roster it is given: another team’s roster is a different answer', () => {
    const mine = [entry('nhl-1')];
    const theirs = [entry('nhl-2', true)];
    expect(ownershipOf(mine, [], 1, resolve, TODAY).status).toBe('active');
    expect(ownershipOf(theirs, [], 1, resolve, TODAY).status).toBe('out');
    expect(ownershipOf(theirs, [], 2, resolve, TODAY).status).toBe('ir');
    expect(ownershipOf(mine, [], 2, resolve, TODAY).status).toBe('out');
  });
});

describe('ownershipLabels', () => {
  it('names the three current statuses', () => {
    expect(ownershipLabels({ status: 'active', scheduled: null, entry: undefined }).current).toBe('On roster');
    expect(ownershipLabels({ status: 'ir', scheduled: null, entry: undefined }).current).toBe('IR');
    expect(ownershipLabels({ status: 'out', scheduled: null, entry: undefined })).toEqual({ current: 'Not on roster', scheduled: null });
  });
});

describe('cardLabels (2026-12-14): "Your Team" or nothing for the user’s card', () => {
  const own = (status: 'active' | 'ir' | 'out', scheduled: { kind: 'add' | 'drop' | 'ir' | 'activate'; date: string } | null = null) => ({ status, scheduled, entry: undefined });
  it('on the user’s roster, active or on IR: Your Team; never "On roster" or "Not on roster"', () => {
    expect(cardLabels('me', own('active')).current).toBe('Your Team');
    expect(cardLabels('me', own('ir')).current).toBe('Your Team');
  });
  it('shows the saved team name when one is given', () => {
    expect(cardLabels('me', own('active'), 'The Podfather II').current).toBe('The Podfather II');
    expect(cardLabels('me', own('out'), 'The Podfather II').current).toBeNull();
  });
  it('not on the user’s roster: no ownership label at all (the app cannot know he is a free agent)', () => {
    expect(cardLabels('me', own('out')).current).toBeNull();
  });
  it('a scheduled change is still shown', () => {
    expect(cardLabels('me', own('out', { kind: 'add', date: '2027-03-12' })).scheduled).toBe('Add scheduled Mar 12');
  });
  it('the Matchup Planner scenario opponent keeps its own status wording', () => {
    expect(cardLabels('opponent', own('active')).current).toBe('On roster');
    expect(cardLabels('opponent', own('out')).current).toBe('Not on roster');
  });
});

describe('persistentOwnerOf: the extension point for the future Trade action', () => {
  it('only the user’s own roster is a known persistent owner; nothing is ever an opponent today', () => {
    expect(persistentOwnerOf({ status: 'active', scheduled: null, entry: undefined })).toEqual({ kind: 'me' });
    expect(persistentOwnerOf({ status: 'ir', scheduled: null, entry: undefined })).toEqual({ kind: 'me' });
    expect(persistentOwnerOf({ status: 'out', scheduled: null, entry: undefined })).toBeNull();
  });
});
