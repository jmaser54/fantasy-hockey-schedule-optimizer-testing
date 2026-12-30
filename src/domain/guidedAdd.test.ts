import { describe, expect, it } from 'vitest';
import { guidedQuestion, guidedRequest, otherErrors } from './guidedAdd.ts';
import type { TransactionPlan } from './rosterTransactions.ts';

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

describe('guidedQuestion', () => {
  it('Drop has the owner’s exact wording, for an Add and an Activate alike', () => {
    expect(guidedQuestion('drop', 'Aaron Able', 'Nick New', 'add')).toEqual({ title: 'Drop player?', message: 'Drop Aaron Able for Nick New?' });
    expect(guidedQuestion('drop', 'Aaron Able', 'Nick New', 'activate').message).toBe('Drop Aaron Able for Nick New?');
  });
  it('Move to IR and Activate name every player whose place changes', () => {
    expect(guidedQuestion('ir', 'Aaron Able', 'Nick New', 'add')).toEqual({ title: 'Move player to IR?', message: 'Move Aaron Able to IR and add Nick New?' });
    expect(guidedQuestion('ir', 'Aaron Able', 'Nick New', 'activate').message).toBe('Move Aaron Able to IR and activate Nick New?');
    expect(guidedQuestion('activate', 'Bruno Baker', 'Nick New', 'add', 'Aaron Able')).toEqual({ title: 'Activate player?', message: 'Activate Bruno Baker and move Aaron Able to IR?\nThe roster will still be full, so Nick New is not added yet.' });
    expect(guidedQuestion('activate', 'Bruno Baker', 'Nick New', 'add').message).toBe('Activate Bruno Baker?');
  });
});

describe('otherErrors', () => {
  it('leaves out the two limits the guided screen resolves', () => {
    const plan = { errors: [{ code: 'over-roster', message: 'full' }, { code: 'already-rostered', message: 'He is here.' }] } as unknown as TransactionPlan;
    expect(otherErrors(plan)).toEqual(['He is here.']);
  });
});
