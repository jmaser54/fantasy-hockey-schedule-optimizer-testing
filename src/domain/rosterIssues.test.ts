import { describe, expect, it } from 'vitest';
import { describeTradeIssue, newOrWorseIssues, type RosterIssue } from './roster.ts';

const over = (count: number): RosterIssue => ({ kind: 'over-roster', count, limit: 22 });
const ir = (count: number): RosterIssue => ({ kind: 'over-ir', count, limit: 2 });
const none = (playerId: string): RosterIssue => ({ kind: 'no-positions', playerId, name: playerId });

describe('newOrWorseIssues', () => {
  it('keeps everything when the saved roster is clean', () => {
    expect(newOrWorseIssues([], [over(23), none('a')])).toEqual([over(23), none('a')]);
  });
  it('drops issues that are identical in the saved roster', () => {
    expect(newOrWorseIssues([over(23), ir(3), none('a')], [over(23), ir(3), none('a')])).toEqual([]);
  });
  it('keeps a count issue whose count the trade changes, worse or better', () => {
    expect(newOrWorseIssues([over(23)], [over(25)])).toEqual([over(25)]);
    expect(newOrWorseIssues([over(25)], [over(23)])).toEqual([over(23)]);
  });
  it('keeps an issue the trade introduces, even with other issues present', () => {
    expect(newOrWorseIssues([over(23)], [over(23), ir(3), none('b')])).toEqual([ir(3), none('b')]);
  });
  it('compares per-player issues by player', () => {
    expect(newOrWorseIssues([none('a')], [none('a'), none('b')])).toEqual([none('b')]);
    expect(newOrWorseIssues([{ kind: 'unknown-player', playerId: 'x' }], [{ kind: 'unknown-player', playerId: 'x' }, { kind: 'unknown-player', playerId: 'y' }])).toEqual([{ kind: 'unknown-player', playerId: 'y' }]);
  });
  it('drops a resolved issue (the trade fixes it) without reporting it', () => {
    expect(newOrWorseIssues([over(23), none('a')], [])).toEqual([]);
  });
});

describe('describeTradeIssue', () => {
  it('words count issues as the roster with the trade', () => {
    expect(describeTradeIssue(over(25))).toBe('With this trade your roster would have 25 players (limit 22).');
    expect(describeTradeIssue(ir(3))).toBe('With this trade 3 players would be on IR (limit 2).');
  });
  it('keeps the usual wording for per-player issues', () => {
    expect(describeTradeIssue(none('Sam'))).toBe('Sam has no eligible positions.');
  });
});
