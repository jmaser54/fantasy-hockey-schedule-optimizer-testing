import { describe, expect, it } from 'vitest';
import { DEFAULT_PERIOD_MODE, PERIOD_MODES } from './periodModes.ts';

describe('period modes (2026-12-07)', () => {
  it('a visit starts on Next Week', () => {
    expect(DEFAULT_PERIOD_MODE).toBe('week');
    expect(PERIOD_MODES.some((m) => m.id === DEFAULT_PERIOD_MODE)).toBe(true);
  });
  it('the selector options and their order are unchanged', () => {
    expect(PERIOD_MODES.map((m) => [m.id, m.label])).toEqual([
      ['thisWeek', 'This Week'],
      ['week', 'Next Week'],
      ['playoffs', 'Playoffs'],
      ['custom', 'Custom'],
    ]);
  });
});
