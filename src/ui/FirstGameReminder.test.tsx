// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FirstGameReminder } from './FirstGameReminder.tsx';

// Times are built in the machine's local zone so the test means the same thing wherever it runs.
const local = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).getTime();
const game = (date: string, ms: number) => ({ id: `${date}-${ms}`, date, home: 'AAA', away: 'BBB', start: new Date(ms).toISOString().replace('.000Z', 'Z') });
const text = () => screen.queryByTestId('first-game')?.textContent ?? null;

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('FirstGameReminder (header)', () => {
  it('shows today\'s first game, then switches to tomorrow\'s when it starts, without a reload', () => {
    vi.setSystemTime(local(12, 9, 0));
    const games = [game('2027-01-12', local(12, 10, 0)), game('2027-01-12', local(12, 19, 0)), game('2027-01-13', local(13, 8, 0))];
    render(<FirstGameReminder games={games} />);
    expect(text()).toBe('First game today · 10:00 AM');
    act(() => { vi.advanceTimersByTime(59 * 60_000); }); // 9:59: still upcoming
    expect(text()).toBe('First game today · 10:00 AM');
    act(() => { vi.advanceTimersByTime(90_000); }); // past 10:00; the 7 PM game does not keep "today"
    expect(text()).toBe('First game tomorrow · 8:00 AM');
  });

  it('shows tomorrow\'s game when today has none, and moves it to "today" after local midnight', () => {
    vi.setSystemTime(local(12, 23, 58));
    render(<FirstGameReminder games={[game('2027-01-13', local(13, 12, 30))]} />);
    expect(text()).toBe('First game tomorrow · 12:30 PM');
    for (let i = 0; i < 3; i++) act(() => { vi.advanceTimersByTime(60_000); }); // the minute re-check carries it over midnight
    expect(text()).toBe('First game today · 12:30 PM');
  });

  it('is hidden with no game today or tomorrow, and with a schedule that has no start times', () => {
    vi.setSystemTime(local(12, 9, 0));
    const { unmount } = render(<FirstGameReminder games={[game('2027-01-20', local(20, 19))]} />);
    expect(text()).toBeNull();
    unmount();
    render(<FirstGameReminder games={[{ id: '1', date: '2027-01-12', home: 'AAA', away: 'BBB' }]} />);
    expect(text()).toBeNull();
  });
});
