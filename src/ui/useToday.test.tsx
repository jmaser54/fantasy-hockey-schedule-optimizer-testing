// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToday } from './useToday.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));

function Show({ log }: { log: string[] }) {
  log.push(useToday());
  return null;
}

describe('useToday', () => {
  it('is today in US Eastern (not UTC), read on each render', () => {
    vi.setSystemTime(new Date('2027-03-02T03:30:00Z')); // still the 1st in New York
    const log: string[] = [];
    render(<Show log={log} />);
    expect(log.at(-1)).toBe('2027-03-01');
  });

  it('catches up when the window regains focus or becomes visible, with no timer', () => {
    vi.setSystemTime(new Date('2027-03-01T20:00:00-05:00'));
    const log: string[] = [];
    render(<Show log={log} />);
    expect(log.at(-1)).toBe('2027-03-01');
    vi.setSystemTime(new Date('2027-03-02T09:00:00-05:00')); // the tab sat open overnight
    expect(log.at(-1)).toBe('2027-03-01'); // nothing re-rendered it yet
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(log.at(-1)).toBe('2027-03-02');
    vi.setSystemTime(new Date('2027-03-03T09:00:00-05:00'));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(log.at(-1)).toBe('2027-03-03');
  });
});
