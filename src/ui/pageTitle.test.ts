import { describe, expect, it } from 'vitest';
import { pageTitle } from './pageTitle.ts';

describe('pageTitle', () => {
  it('puts the destination first', () => {
    expect(pageTitle('Lineup')).toBe('Lineup · Playoff Planner');
    expect(pageTitle('About')).toBe('About · Playoff Planner');
  });
});
