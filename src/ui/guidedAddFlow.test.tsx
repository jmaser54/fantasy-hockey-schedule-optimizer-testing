// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGuidedAddFlow } from './guidedAddFlow.ts';

type Tab = 'roster' | 'player-rankings';
afterEach(() => vi.restoreAllMocks());

function setup(initial: Tab) {
  const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const go = vi.fn();
  const view = renderHook(({ tab }: { tab: Tab }) => useGuidedAddFlow<Tab>(tab, false, go, 'roster'), { initialProps: { tab: initial } });
  return { scrollTo, go, view };
}

describe('guided Add page flow', () => {
  it('opens at the very top, whichever page started it', () => {
    const { scrollTo, view } = setup('player-rankings');
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    act(() => view.result.current.start('d'));
    view.rerender({ tab: 'roster' }); // the app has moved to My Team
    expect(view.result.current.guidedId).toBe('d');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });
  it('Cancel returns to the page it came from and restores that page’s scroll position', async () => {
    const { scrollTo, go, view } = setup('player-rankings');
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    act(() => view.result.current.start('d'));
    expect(go).toHaveBeenLastCalledWith('roster');
    view.rerender({ tab: 'roster' });
    scrollTo.mockClear();
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockImplementation((_x, y) => { Object.defineProperty(window, 'scrollY', { value: y as number, configurable: true }); });
    act(() => view.result.current.end(true));
    expect(view.result.current.guidedId).toBeNull();
    expect(go).toHaveBeenLastCalledWith('player-rankings');
    await new Promise((r) => setTimeout(r, 60));
    expect(scrollTo).toHaveBeenCalledWith(0, 640);
  });
  it('started on My Team: nothing is recorded, Cancel stays there and restores nothing', async () => {
    const { scrollTo, go, view } = setup('roster');
    act(() => view.result.current.start('d'));
    scrollTo.mockClear();
    go.mockClear();
    act(() => view.result.current.end(true));
    expect(go).not.toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 60));
    expect(scrollTo).not.toHaveBeenCalled();
    expect(view.result.current.guidedId).toBeNull();
  });
  it('finishing an Add stays on My Team (no return to the earlier page)', () => {
    const { go, view } = setup('player-rankings');
    act(() => view.result.current.start('d'));
    go.mockClear();
    act(() => view.result.current.end(false));
    expect(go).not.toHaveBeenCalled();
    expect(view.result.current.guidedId).toBeNull();
  });
  it('leaving My Team ends the guided Add', () => {
    const { view } = setup('player-rankings');
    act(() => view.result.current.start('d'));
    view.rerender({ tab: 'roster' });
    expect(view.result.current.guidedId).toBe('d');
    view.rerender({ tab: 'player-rankings' });
    expect(view.result.current.guidedId).toBeNull();
  });
});
