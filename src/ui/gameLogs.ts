import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameLogFile } from '../data/format.ts';
import { loadGameLog } from '../data/load.ts';

/**
 * The per-player game logs (Player Cards, Custom production days, Matchup Planner actuals) are loaded once per visit and cached here, in one place. A file that cannot be loaded resolves to
 * null and is forgotten, so the next request tries again. Moved out of useRateSources.ts unchanged (2026-12-09) so the Matchup Planner can read the same logs without Custom being selected.
 */
const logCache = new Map<number, Promise<GameLogFile | null>>();

/** One player's game log (null when it cannot be loaded), shared by every caller. */
export function loadCachedGameLog(nhlId: number): Promise<GameLogFile | null> {
  let p = logCache.get(nhlId);
  if (!p) {
    p = loadGameLog(nhlId).then((r) => (r.status === 'ok' ? r.file : null));
    logCache.set(nhlId, p);
    // A failed load is forgotten (retried on the next request); only this attempt's entry is removed.
    void p.then((file) => {
      if (!file && logCache.get(nhlId) === p) logCache.delete(nhlId);
    });
  }
  return p;
}

/** Clears the cache (tests). */
export const resetGameLogCache = (): void => logCache.clear();

/**
 * The game logs of the given players. `ready` once every requested log has settled (loaded or failed); `logOf` is undefined for a player whose log is missing or failed.
 * Nothing is requested for an empty list or while `enabled` is false.
 */
export function useGameLogs(nhlIds: readonly number[], enabled = true): { ready: boolean; logOf: (nhlId: number) => GameLogFile | undefined } {
  const [logs, setLogs] = useState<Map<number, GameLogFile | null>>(new Map());
  const idKey = [...new Set(nhlIds)].sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!enabled || !idKey) return;
    let live = true;
    for (const id of idKey.split(',').map(Number)) {
      void loadCachedGameLog(id).then((file) => {
        if (live) setLogs((m) => (m.get(id) === file ? m : new Map(m).set(id, file)));
      });
    }
    return () => {
      live = false;
    };
  }, [enabled, idKey]);
  return useMemo(() => {
    const ids = enabled && idKey ? idKey.split(',').map(Number) : [];
    return { ready: ids.every((id) => logs.has(id)), logOf: (id: number) => logs.get(id) ?? undefined };
  }, [enabled, idKey, logs]);
}

/** How many log files are requested at once by `useGameLogBatch` (a modest number: the logs are small static files, and a browser only runs a handful of requests in parallel anyway). */
export const GAME_LOG_CONCURRENCY = 8;

export interface GameLogBatch {
  /** Every requested log has settled (loaded or failed). */
  ready: boolean;
  /** Requested, loaded, and failed (settled without a file) counts. */
  total: number;
  loaded: number;
  failed: number;
  /** Ids whose log could not be loaded. */
  failedIds: ReadonlySet<number>;
  logOf: (nhlId: number) => GameLogFile | undefined;
  /** Requests the failed logs again. */
  retry: () => void;
}

/**
 * Many players' game logs for the Stats Normalizer's windows (2026-12-10): the same shared cache as `useGameLogs` (`loadCachedGameLog`, so a file already fetched anywhere is reused), but
 * requested at most `GAME_LOG_CONCURRENCY` at a time and published to React in batches (about every 120 ms and at the end), because a whole league is hundreds of files and one render per
 * file would stall the page. Only the given ids are fetched; nothing is requested while `enabled` is false. A file that fails is counted and not retried on its own (a changed id list or `retry` asks again).
 */
export function useGameLogBatch(nhlIds: readonly number[], enabled = true): GameLogBatch {
  const idKey = [...new Set(nhlIds)].sort((a, b) => a - b).join(',');
  const [tick, setTick] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const store = useRef<{ logs: Map<number, GameLogFile | null> }>({ logs: new Map() });
  useEffect(() => {
    if (!enabled || !idKey) return;
    const ids = idKey.split(',').map(Number).filter((id) => !store.current.logs.has(id) || store.current.logs.get(id) === null);
    // What is already loaded is kept (this hook's store lives as long as the page); a changed id list or `retry` asks again for anything without a file.
    let live = true;
    let next = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (live) setTick((t) => t + 1);
    };
    const worker = async (): Promise<void> => {
      while (live && next < ids.length) {
        const id = ids[next++] as number;
        const file = await loadCachedGameLog(id);
        if (!live) return;
        store.current.logs.set(id, file);
        if (!timer) timer = setTimeout(flush, 120);
      }
    };
    void Promise.all(Array.from({ length: Math.min(GAME_LOG_CONCURRENCY, ids.length) }, worker)).then(() => {
      if (live) {
        if (timer) clearTimeout(timer);
        flush();
      }
    });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, idKey, attempt]);
  return useMemo(() => {
    const ids = enabled && idKey ? idKey.split(',').map(Number) : [];
    const logs = store.current.logs;
    const failedIds = new Set(ids.filter((id) => logs.has(id) && logs.get(id) === null));
    const loaded = ids.filter((id) => !!logs.get(id)).length;
    return {
      ready: ids.every((id) => logs.has(id)),
      total: ids.length,
      loaded,
      failed: failedIds.size,
      failedIds,
      logOf: (id: number) => logs.get(id) ?? undefined,
      retry: () => {
        for (const id of failedIds) logs.delete(id);
        setAttempt((a) => a + 1);
      },
    };
    // `tick` re-reads the shared store after a batch lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, idKey, tick, attempt]);
}
