import { useEffect, useMemo, useState } from 'react';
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
