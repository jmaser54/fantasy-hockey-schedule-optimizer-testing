import { describe, expect, it } from 'vitest';
import { actionsFor, CARD_ACTION_LABEL, requestFor, resolveCardTarget, reviewPlan } from './cardActions.ts';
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
  it('labels', () => expect(Object.values(CARD_ACTION_LABEL)).toEqual(['Add to My Team', 'Drop', 'Move to IR', 'Activate']));
});

describe('requestFor', () => {
  it('is one dated operation with limits enforced', () => {
    expect(requestFor('ir', 'p1', '2027-03-10')).toEqual({ type: 'apply', ops: [{ kind: 'toIr', playerId: 'p1', date: '2027-03-10' }], enforceLimits: true });
    expect(requestFor('add', 'p1', '2027-03-10').type).toBe('apply');
  });
});

describe('reviewPlan words the planner’s plan without recomputing it', () => {
  const base = { side: 'me', today: '2027-03-10', basis: 'b', valid: true, errors: [], warnings: [], advisories: ['An advisory.'], ops: [{ txId: 't1', opId: 't1.0', kind: 'drop', playerId: 'a', date: '2027-03-10', status: 'now', span: { from: '2027-03-10', to: null } }], counts: [{ date: '2027-03-10', before: { active: 3, ir: 1 }, after: { active: 2, ir: 1 }, limits: { roster: 3, ir: 1 }, blockedRoster: false, blockedIr: false }], review: [], rescoring: null,
    lineupChanges: [
      { date: '2027-03-12', seat: 'C#0', kind: 'remove', opId: 't1.0', playerId: 'a' },
      { date: '2027-03-12', seat: 'C#0', kind: 'fill', opId: 't1.0', playerId: 'a', replacement: 'c' },
      { date: '2027-03-13', seat: 'C#0', kind: 'remove', opId: 't1.0', playerId: 'a' },
      { date: '2027-03-01', seat: 'C#1', kind: 'remove', opId: 't1.0', playerId: 'a' },
      { date: '2027-03-01', seat: 'C#1', kind: 'review', opId: 't1.0', playerId: 'a' },
    ] } as unknown as TransactionPlan;
  const names: Record<string, string> = { a: 'Aaron Able', c: 'Carl Cole' };
  const r = reviewPlan(base, (id) => names[id] ?? id, (k) => k.split('#')[0]!);
  it('capacity, date and lineup consequences come from the plan', () => {
    expect(r.effective).toBe('Effective today (Mar 10)');
    expect(r.capacity).toEqual(['Active roster: 3 → 2 (limit 3)', 'IR: 1 → 1 (limit 1)']);
    expect(r.lineup).toEqual([
      'Mar 12, C: Aaron Able is replaced by Carl Cole.',
      'Mar 13, C: Aaron Able leaves the seat and nobody with a game can take it, so it is left empty.',
      'Mar 1, C: Aaron Able leaves this past lineup; the seat is left empty for your review.',
    ]);
    expect(r.notes).toContain('An advisory.');
  });
  it('a limit that League Settings has not set is said so, never NaN', () => {
    const p = { ...base, counts: [{ ...(base.counts[0] as object), limits: { roster: NaN, ir: Infinity } }] } as unknown as TransactionPlan;
    expect(reviewPlan(p, String, String).capacity).toEqual(['Active roster: 3 → 2 (limit not set in League Settings)', 'IR: 1 → 1 (limit not set in League Settings)']);
  });
  it('an invalid plan carries its errors', () => {
    const bad = { ...base, valid: false, errors: [{ code: 'over-roster', message: 'Too many.' }] } as unknown as TransactionPlan;
    expect(reviewPlan(bad, String, String)).toMatchObject({ valid: false, errors: ['Too many.'] });
  });
  it('past seats left for review are reported', () => {
    const p = { ...base, review: [{}, {}] } as unknown as TransactionPlan;
    const x = reviewPlan(p, String, String);
    expect(x.needsReview).toBe(true);
    expect(x.notes.at(-1)).toBe('2 seats in past lineups are left empty for you to review.');
  });
});
