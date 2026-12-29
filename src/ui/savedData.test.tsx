// @vitest-environment jsdom
// Saving in the real app shell: changes are kept through a reopening and shared with other tabs, and nothing about "earlier saved data" is ever shown (removed 2026-12-29, owner request).
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SAVE_PROBLEM_NOTICE, STORAGE_KEY, initialState, serialize } from '../state/appState.ts';
import { App } from './App.tsx';

const good = (teamName: string, extra: object = {}) => JSON.stringify({ ...JSON.parse(serialize({ ...initialState(), teamName })), ...extra });
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
const nothingShown = () => {
  expect(document.querySelector('main .notice')).toBeNull();
  expect(document.body.textContent).not.toMatch(/saved data|Changes made here|Restore|Download Copy|Dismiss/i);
};

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('a copy an earlier version kept is neither shown nor touched, and the saved data is used as it is', () => {
  const key = `${STORAGE_KEY}:kept:2026-12-29T03:40:00.000Z`;
  localStorage.setItem(STORAGE_KEY, good('Icemen'));
  localStorage.setItem(key, good('Earlier'));
  for (let visit = 0; visit < 2; visit++) {
    render(<App />);
    nothingShown();
    expect([stored().teamName, localStorage.getItem(key)]).toEqual(['Icemen', good('Earlier')]);
    cleanup();
  }
});

it('a save with a field this build does not know (a tab left open across an update) is used without a message or a copy', () => {
  localStorage.setItem(STORAGE_KEY, good('Icemen', { futureFeature: { enabled: true } }));
  render(<App />);
  nothingShown();
  expect([stored().teamName, localStorage.length]).toEqual(['Icemen', 1]);
  act(() => {
    const raw = good('Theirs', { futureFeature: { enabled: true } });
    localStorage.setItem(STORAGE_KEY, raw);
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: raw }));
  });
  nothingShown();
  // Another tab's save is shown here and not written back.
  expect([stored().teamName, stored().futureFeature, localStorage.length]).toEqual(['Theirs', { enabled: true }, 1]);
});

it('data that cannot be read stays as it is: the app says that nothing is being saved, for as long as that is so, and goes on by itself once it can be read', () => {
  for (const bad of ['{broken', good('Icemen', { roster: { 0: 'x' } }), good('Icemen', { league: { slots: 'x' } })]) {
    localStorage.setItem(STORAGE_KEY, bad);
    render(<App />);
    expect(document.querySelector('main .notice')!.textContent).toBe(SAVE_PROBLEM_NOTICE.unreadable);
    act(() => void window.dispatchEvent(new Event('pageshow')));
    expect(localStorage.getItem(STORAGE_KEY)).toBe(bad);
    localStorage.setItem(STORAGE_KEY, good('Back'));
    act(() => void window.dispatchEvent(new Event('pageshow')));
    nothingShown();
    expect(stored().teamName).toBe('Back');
    cleanup();
  }
});

it('a newer version’s data is not touched, and the page asks for a reload', () => {
  const newer = good('Icemen', { version: 2, roster: 'another format' });
  localStorage.setItem(STORAGE_KEY, good('Icemen'));
  render(<App />);
  nothingShown();
  act(() => {
    localStorage.setItem(STORAGE_KEY, newer);
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: newer }));
  });
  expect(document.querySelector('main .notice')!.textContent).toBe(SAVE_PROBLEM_NOTICE.newer);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(newer);
});

it('a blocked or full storage is said at once, and the message goes when saving works again', () => {
  localStorage.setItem(STORAGE_KEY, good('Icemen'));
  const before = localStorage.getItem(STORAGE_KEY);
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
  render(<App />);
  expect(document.querySelector('main .notice')!.textContent).toBe(SAVE_PROBLEM_NOTICE.storage);
  set.mockRestore();
  expect(localStorage.getItem(STORAGE_KEY)).toBe(before);
  cleanup();
  render(<App />);
  nothingShown();
});
