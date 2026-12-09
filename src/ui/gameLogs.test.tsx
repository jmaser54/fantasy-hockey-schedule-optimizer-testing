// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile } from '../data/format.ts';

const loadGameLog = vi.fn();
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: (...a: unknown[]) => loadGameLog(...a) }));
const { loadCachedGameLog, resetGameLogCache, useGameLogs } = await import('./gameLogs.ts');

const file = (nhlId: number): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-12-08', nhlId, kind: 'S', games: [] });

beforeEach(() => {
  loadGameLog.mockReset();
  resetGameLogCache();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('shared game-log cache', () => {
  it('loads a player once however many callers ask, and shares the result', async () => {
    loadGameLog.mockResolvedValue({ status: 'ok', file: file(1) });
    const [a, b] = await Promise.all([loadCachedGameLog(1), loadCachedGameLog(1)]);
    await loadCachedGameLog(1);
    expect(loadGameLog).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });
  it('a failed load resolves to null and is retried on the next request', async () => {
    loadGameLog.mockResolvedValueOnce({ status: 'error', message: 'x' }).mockResolvedValueOnce({ status: 'ok', file: file(2) });
    expect(await loadCachedGameLog(2)).toBeNull();
    await Promise.resolve();
    expect((await loadCachedGameLog(2))?.nhlId).toBe(2);
    expect(loadGameLog).toHaveBeenCalledTimes(2);
  });
  it('useGameLogs requests nothing while disabled or for an empty list, and is ready once every log has settled', async () => {
    loadGameLog.mockImplementation(async (id: number) => (id === 9 ? { status: 'error', message: 'x' } : { status: 'ok', file: file(id) }));
    const off = renderHook(() => useGameLogs([1, 2], false));
    const none = renderHook(() => useGameLogs([]));
    expect(off.result.current.ready).toBe(true);
    expect(none.result.current.ready).toBe(true);
    expect(loadGameLog).not.toHaveBeenCalled();
    const on = renderHook(() => useGameLogs([1, 9, 1]));
    expect(on.result.current.ready).toBe(false);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(on.result.current.ready).toBe(true);
    expect(on.result.current.logOf(1)?.nhlId).toBe(1);
    expect(on.result.current.logOf(9)).toBeUndefined();
    expect(loadGameLog).toHaveBeenCalledTimes(2); // ids are de-duplicated
  });
});
