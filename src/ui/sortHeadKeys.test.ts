import { describe, expect, it, vi } from 'vitest';
import { sortHeadKeys } from './common.tsx';

const press = (key: string, sameTarget = true) => {
  const click = vi.fn();
  const preventDefault = vi.fn();
  const el = { click };
  sortHeadKeys.onKeyDown({ key, target: sameTarget ? el : {}, currentTarget: el, preventDefault } as never);
  return { click, preventDefault };
};

describe('sortHeadKeys', () => {
  it('is a Tab stop', () => expect(sortHeadKeys.tabIndex).toBe(0));
  it('sorts on Enter and Space exactly like a click, without scrolling the page', () => {
    for (const key of ['Enter', ' ']) {
      const r = press(key);
      expect(r.click).toHaveBeenCalledTimes(1);
      expect(r.preventDefault).toHaveBeenCalled();
    }
  });
  it('ignores other keys and keys from inside the header', () => {
    expect(press('a').click).not.toHaveBeenCalled();
    expect(press('Tab').click).not.toHaveBeenCalled();
    expect(press('Enter', false).click).not.toHaveBeenCalled();
  });
});
