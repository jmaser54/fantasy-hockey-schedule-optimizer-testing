import { describe, expect, it } from 'vitest';
import { guidedRequest, guidedSummary, otherErrors, togglePick } from './guidedAdd.ts';
import type { TransactionPlan } from './rosterTransactions.ts';

describe('togglePick: one choice per player', () => {
  it('selects, clears on the same choice, and replaces on the other (no contradictory pair)', () => {
    let p = togglePick({}, 'a', 'drop');
    expect(p).toEqual({ a: 'drop' });
    p = togglePick(p, 'a', 'ir');
    expect(p).toEqual({ a: 'ir' });
    p = togglePick(p, 'a', 'ir');
    expect(p).toEqual({});
  });
});

describe('guidedRequest: one planner request, limits enforced', () => {
  it('drops, then IR moves, then the add, all on the same date', () => {
    expect(guidedRequest('n', { a: 'ir', b: 'drop', c: 'drop' }, '2027-03-10')).toEqual({
      type: 'apply',
      enforceLimits: true,
      ops: [
        { kind: 'drop', playerId: 'b', date: '2027-03-10' },
        { kind: 'drop', playerId: 'c', date: '2027-03-10' },
        { kind: 'toIr', playerId: 'a', date: '2027-03-10' },
        { kind: 'add', playerId: 'n', date: '2027-03-10' },
      ],
    });
  });
});

describe('guidedSummary', () => {
  it('names the incoming player and every change, and nothing else', () => {
    const names: Record<string, string> = { a: 'Aaron Able', b: 'Bruno Baker' };
    expect(guidedSummary('Nick New', { a: 'ir', b: 'drop' }, (id) => names[id]!, 'The Podfather II')).toEqual({
      title: 'Make these changes to The Podfather II?',
      lines: ['Add Nick New', 'Drop Bruno Baker', 'Move Aaron Able to IR'],
    });
  });
});

describe('otherErrors', () => {
  it('leaves out the two limits the guided screen resolves', () => {
    const plan = { errors: [{ code: 'over-roster', message: 'full' }, { code: 'already-rostered', message: 'He is here.' }] } as unknown as TransactionPlan;
    expect(otherErrors(plan)).toEqual(['He is here.']);
  });
});
