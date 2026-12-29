// @vitest-environment jsdom
// Saving in the real app shell: changes are kept through a reopening and shared with other tabs, and nothing about "earlier saved data" is ever shown (removed 2026-12-29, owner request).
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { STORAGE_KEY, initialState, serialize } from '../state/appState.ts';
import { App } from './App.tsx';

const good = (teamName: string, extra: object = {}) => JSON.stringify({ ...JSON.parse(serialize({ ...initialState(), teamName })), ...extra });
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY)!);
const nothingShown = () => {
  expect(document.querySelector('main .notice')).toBeNull();
  expect(document.body.textContent).not.toMatch(/saved data|Saving is paused|Restore|Download Copy|Dismiss/i);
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

it('data that is not a save at all: the app says once that it started fresh, and saves from then on', () => {
  localStorage.setItem(STORAGE_KEY, '{broken');
  render(<App />);
  screen.getByText('Your saved data couldn’t be read, so the app started fresh.');
  expect(document.querySelector('main .notice')).toBeNull();
  expect(stored().version).toBe(1);
  cleanup();
  render(<App />);
  nothingShown();
});
