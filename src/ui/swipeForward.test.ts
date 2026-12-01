import { afterEach, describe, expect, it, vi } from 'vitest';
import { forwardSwipe, swipeAxis } from './swipeForward.ts';

type Handler = (e: unknown) => void;
const fakeSource = () => {
  const handlers = new Map<string, Handler[]>();
  return {
    addEventListener: (type: string, fn: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    removeEventListener: (type: string, fn: Handler) => handlers.set(type, (handlers.get(type) ?? []).filter((h) => h !== fn)),
    fire: (type: string, e: object = {}) => {
      const ev = { preventDefault: vi.fn(), stopPropagation: vi.fn(), ...e };
      for (const h of handlers.get(type) ?? []) h(ev);
      return ev;
    },
    count: () => [...handlers.values()].reduce((n, l) => n + l.length, 0),
  };
};
const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }] });

afterEach(() => vi.useRealTimers());

describe('swipeAxis', () => {
  it('stays undecided within the slop, then follows the dominant direction; a mostly vertical drag is the browser\'s', () => {
    expect(swipeAxis(5, 3)).toBe('none');
    expect(swipeAxis(-30, 4)).toBe('x');
    expect(swipeAxis(30, -20)).toBe('x');
    expect(swipeAxis(10, 40)).toBe('y');
    expect(swipeAxis(20, 20)).toBe('y'); // a diagonal drag is not treated as sideways
  });
});

describe('forwardSwipe', () => {
  const setup = () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const source = fakeSource();
    const target = { scrollLeft: 100 } as HTMLElement;
    const off = forwardSwipe(source as unknown as HTMLElement, target);
    return { source, target, off };
  };

  it('a sideways drag over the strip scrolls the table with the finger (drag left = scroll right)', () => {
    const { source, target } = setup();
    source.fire('touchstart', touch(200, 50));
    source.fire('touchmove', touch(180, 52));
    expect(target.scrollLeft).toBe(120);
    source.fire('touchmove', touch(120, 55));
    expect(target.scrollLeft).toBe(180);
    source.fire('touchmove', touch(260, 55)); // and back
    expect(target.scrollLeft).toBe(40);
  });
  it('a vertical drag is left alone: the table does not move', () => {
    const { source, target } = setup();
    source.fire('touchstart', touch(200, 50));
    source.fire('touchmove', touch(204, 90));
    source.fire('touchmove', touch(190, 160));
    expect(target.scrollLeft).toBe(100);
  });
  it('a multi-touch gesture is ignored', () => {
    const { source, target } = setup();
    source.fire('touchstart', { touches: [{ clientX: 200, clientY: 50 }, { clientX: 220, clientY: 50 }] });
    source.fire('touchmove', { touches: [{ clientX: 100, clientY: 50 }, { clientX: 120, clientY: 50 }] });
    expect(target.scrollLeft).toBe(100);
  });
  it('the click that follows a swipe is dropped, a plain tap is not, and clicks work again afterwards', () => {
    const { source } = setup();
    // tap: no movement
    source.fire('touchstart', touch(200, 50));
    source.fire('touchend');
    let click = source.fire('click');
    expect(click.preventDefault).not.toHaveBeenCalled();
    // swipe, then the click some browsers still send
    source.fire('touchstart', touch(200, 50));
    source.fire('touchmove', touch(120, 50));
    source.fire('touchend');
    click = source.fire('click');
    expect(click.preventDefault).toHaveBeenCalled();
    expect(click.stopPropagation).toHaveBeenCalled();
    // a later tap works
    vi.advanceTimersByTime(1000);
    click = source.fire('click');
    expect(click.preventDefault).not.toHaveBeenCalled();
  });
  it('a sideways wheel or trackpad scroll over the strip scrolls the table; a vertical wheel scrolls the page', () => {
    const { source, target } = setup();
    const side = source.fire('wheel', { deltaX: 40, deltaY: 5, ctrlKey: false });
    expect(target.scrollLeft).toBe(140);
    expect(side.preventDefault).toHaveBeenCalled();
    const vertical = source.fire('wheel', { deltaX: 2, deltaY: 60, ctrlKey: false });
    expect(target.scrollLeft).toBe(140);
    expect(vertical.preventDefault).not.toHaveBeenCalled();
    const pinch = source.fire('wheel', { deltaX: 50, deltaY: 1, ctrlKey: true });
    expect(pinch.preventDefault).not.toHaveBeenCalled();
  });
  it('the cleanup removes every listener', () => {
    const { source, off } = setup();
    expect(source.count()).toBe(6);
    off();
    expect(source.count()).toBe(0);
  });
});
