import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isPlainEnter, nextInOrder } from './enterNext.ts';

describe('nextInOrder', () => {
  const fields = ['name', 'count', 'name2', 'count2'];
  it('returns the following field', () => {
    expect(nextInOrder(fields, 'name')).toBe('count');
    expect(nextInOrder(fields, 'count')).toBe('name2');
  });
  it('returns nothing after the last field, so Enter keeps its default there', () => {
    expect(nextInOrder(fields, 'count2')).toBeUndefined();
    expect(nextInOrder(fields, 'other')).toBeUndefined();
  });
});

describe('isPlainEnter', () => {
  const k = (key: string, mod = {}) => ({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mod });
  it('accepts Enter and rejects other keys and modified Enter', () => {
    expect(isPlainEnter(k('Enter'))).toBe(true);
    expect(isPlainEnter(k('a'))).toBe(false);
    expect(isPlainEnter({ ...k('Unidentified'), keyCode: 13 })).toBe(true);
    expect(isPlainEnter({ ...k('Unidentified'), keyCode: 229 })).toBe(false);
    expect(isPlainEnter(k('Enter', { shiftKey: true }))).toBe(false);
    expect(isPlainEnter(k('Enter', { metaKey: true }))).toBe(false);
  });
});

describe('touch-device text size (no iOS focus zoom, 2026-12-01)', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  const block = css.slice(css.lastIndexOf('@media (pointer: coarse)'));
  it('sets 16px on text inputs, selects and textareas for touch devices only', () => {
    expect(block).toMatch(/select,\s*textarea \{\s*font-size: 16px !important;/);
  });
  it('does not restrict pinch zoom', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).not.toMatch(/maximum-scale|user-scalable/);
  });
});
