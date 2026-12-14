import { describe, expect, it } from 'vitest';
import { actionsFor, CARD_ACTION_LABEL, confirmQuestion, planErrors, requestFor, resolveCardTarget } from './cardActions.ts';
import type { TransactionPlan } from './rosterTransactions.ts';

describe('resolveCardTarget: My Team only from an unscoped, writable, unambiguous opening place', () => {
  it('a normal application name targets My Team', () => {
    expect(resolveCardTarget(undefined, undefined)).toBe('my-team');
    expect(resolveCardTarget('me', undefined)).toBe('my-team');
  });
  it('read-only surfaces (Matchup Results, Trade Lab) have no target', () => {
    expect(resolveCardTarget(undefined, undefined, true)).toBeNull();
    expect(resolveCardTarget('me', undefined, true)).toBeNull();
    expect(resolveCardTarget('opponent', undefined, true)).toBeNull();
  });
  it('any Matchup Planner view, on either side, has no target', () => {
    expect(resolveCardTarget(undefined, 'me')).toBeNull();
    expect(resolveCardTarget(undefined, 'opponent')).toBeNull();
    expect(resolveCardTarget('me', 'me')).toBeNull();
    expect(resolveCardTarget('opponent', 'opponent')).toBeNull();
  });
  it('an opponent name, a conflict or an unrecognized value fails closed', () => {
    expect(resolveCardTarget('opponent', undefined)).toBeNull();
    expect(resolveCardTarget('opponent', 'me')).toBeNull();
    expect(resolveCardTarget('me', 'opponent')).toBeNull();
    expect(resolveCardTarget('Opponent' as never, undefined)).toBeNull();
    expect(resolveCardTarget('them' as never, 'them' as never)).toBeNull();
  });
});

describe('actionsFor: only actions that fit the status', () => {
  it('active: Drop and Move to IR; IR: Activate; not on the roster: Add', () => {
    expect(actionsFor('active')).toEqual(['drop', 'ir']);
    expect(actionsFor('ir')).toEqual(['activate']);
    expect(actionsFor('out')).toEqual(['add']);
  });
  it('labels', () => expect(Object.values(CARD_ACTION_LABEL)).toEqual(['Add', 'Drop', 'Move to IR', 'Activate']));
});

describe('requestFor', () => {
  it('is one dated operation with limits enforced', () => {
    expect(requestFor('ir', 'p1', '2027-03-10')).toEqual({ type: 'apply', ops: [{ kind: 'toIr', playerId: 'p1', date: '2027-03-10' }], enforceLimits: true });
    expect(requestFor('add', 'p1', '2027-03-10').type).toBe('apply');
  });
});

describe('confirmQuestion: one short question naming the team', () => {
  it('words each action', () => {
    expect(confirmQuestion('add', 'John Carlson', 'The Podfather II')).toBe('Add John Carlson to The Podfather II?');
    expect(confirmQuestion('drop', 'Darren Raddysh', 'The Podfather II')).toBe('Drop Darren Raddysh from The Podfather II?');
    expect(confirmQuestion('ir', 'Darren Raddysh', 'Your Team')).toBe('Move Darren Raddysh to IR on Your Team?');
    expect(confirmQuestion('activate', 'Darren Raddysh', 'Your Team')).toBe('Activate Darren Raddysh on Your Team?');
  });
});

describe('planErrors: only the planner’s own refusal reasons', () => {
  it('a valid plan has none; an invalid one carries its messages or a generic line', () => {
    expect(planErrors({ valid: true, errors: [] } as unknown as TransactionPlan)).toEqual([]);
    expect(planErrors({ valid: false, errors: [{ code: 'over-roster', message: 'Too many.' }] } as unknown as TransactionPlan)).toEqual(['Too many.']);
    expect(planErrors({ valid: false, errors: [] } as unknown as TransactionPlan)).toEqual(['This change is not allowed.']);
  });
});
