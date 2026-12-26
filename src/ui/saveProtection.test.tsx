// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEY, initialState, serialize } from '../state/appState.ts';
import { keptCopies } from '../state/saveProtection.ts';
import { App } from './App.tsx';

/** The real app shell; the NHL data never arrives, which the saved data does not depend on. */
const open = () => render(<App />);
const stored = () => localStorage.getItem(STORAGE_KEY);
const good = (teamName: string) => serialize({ ...initialState(), teamName });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const copies = () => keptCopies(STORAGE_KEY).map((k) => localStorage.getItem(k));
const otherTab = (raw: string) => act(() => {
  localStorage.setItem(STORAGE_KEY, raw);
  window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY, newValue: raw }));
});
const NEWER = JSON.stringify({ ...JSON.parse(good('Future')), version: 2, extra: [1] });

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('saved data the app must not replace', () => {
  it('a readable save opens with no notice and is saved as before', () => {
    localStorage.setItem(STORAGE_KEY, good('Icemen'));
    open();
    expect(document.querySelector('main .notice')).toBeNull();
    expect(JSON.parse(stored()!).teamName).toBe('Icemen');
  });

  it('unreadable: opening leaves it alone, says so, and Keep a Copy and Continue starts saving again', () => {
    localStorage.setItem(STORAGE_KEY, '{broken');
    open();
    expect(screen.getByRole('alert').textContent).toMatch(/couldn’t be read. It hasn’t been changed or deleted. Saving is paused/);
    expect([stored(), copies()]).toEqual(['{broken', []]);
    click('Download Copy');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
    expect(stored()).toBe('{broken');
    click('Keep a Copy and Continue');
    expect(copies()).toEqual(['{broken']);
    expect(JSON.parse(stored()!).version).toBe(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull(); // still not readable
    click('Dismiss');
    cleanup();
    open();
    expect(document.querySelector('main .notice')).toBeNull();
    expect(copies()).toEqual(['{broken']); // dismissing deletes nothing
  });

  it('an empty text in storage is unreadable data, not a first visit: held through edits and refreshes until the user goes on', () => {
    localStorage.setItem(STORAGE_KEY, '');
    for (let visit = 0; visit < 2; visit++) {
      open();
      expect(screen.getByRole('alert').textContent).toMatch(/couldn’t be read/);
      expect([stored(), copies()]).toEqual(['', []]);
      if (visit === 0) cleanup();
    }
    click('Keep a Copy and Continue');
    expect(copies()).toEqual(['']);
    expect(JSON.parse(stored()!).version).toBe(1);
    screen.getByText(/a full copy of it is kept/);
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
    cleanup();
    open();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an empty text written by another tab is not replaced either', () => {
    localStorage.setItem(STORAGE_KEY, good('Mine'));
    open();
    otherTab('');
    expect(screen.getByRole('alert').textContent).toMatch(/couldn’t be read/);
    expect(stored()).toBe('');
  });

  it('an unknown field holding false: the original is kept as a copy and the app goes on', () => {
    const raw = JSON.stringify({ ...JSON.parse(good('Icemen')), futureFeature: { enabled: false } });
    localStorage.setItem(STORAGE_KEY, raw);
    open();
    expect(copies()).toEqual([raw]);
    expect(JSON.parse(stored()!).teamName).toBe('Icemen');
    screen.getByRole('button', { name: 'Download Copy' });
  });

  it('no room for a copy: continuing needs a download first', () => {
    localStorage.setItem(STORAGE_KEY, '{broken');
    open();
    const real = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.includes(':kept:')) throw new Error('QuotaExceededError');
      real.call(this, k, v);
    });
    click('Keep a Copy and Continue');
    expect(stored()).toBe('{broken');
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
    click('Download Copy');
    click('Continue');
    expect(JSON.parse(stored()!).version).toBe(1);
    full.mockRestore();
  });

  it('newer: held with a refresh offered; a copy kept from it can be put back once a version reads it', () => {
    localStorage.setItem(STORAGE_KEY, NEWER);
    open();
    expect(screen.getByRole('alert').textContent).toMatch(/from a newer version/);
    screen.getByRole('button', { name: 'Refresh Page' });
    expect(stored()).toBe(NEWER);
    click('Keep a Copy and Continue');
    expect(copies()).toEqual([NEWER]);
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
  });

  it('Restore puts a copy this version can read back, after keeping the current data', () => {
    localStorage.setItem(STORAGE_KEY, good('Now'));
    localStorage.setItem(`${STORAGE_KEY}:kept:2026-01-01T00:00:00.000Z`, good('Earlier'));
    open();
    const now = stored();
    click('Restore');
    expect(JSON.parse(stored()!).teamName).toBe('Earlier');
    expect(copies()).toContain(now);
  });

  it('newer data written by another tab is not replaced, and readable data from it resumes saving', () => {
    localStorage.setItem(STORAGE_KEY, good('Mine'));
    open();
    otherTab(NEWER);
    expect(screen.getByRole('alert').textContent).toMatch(/newer version/);
    expect(stored()).toBe(NEWER);
    otherTab(good('Theirs'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(JSON.parse(stored()!).teamName).toBe('Theirs');
  });
});
