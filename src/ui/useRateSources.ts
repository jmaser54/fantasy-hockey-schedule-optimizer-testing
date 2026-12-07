import { useEffect, useMemo, useState } from 'react';
import { HISTORICAL_SEASONS, type GameLogFile, type PlayerRaterFile } from '../data/format.ts';
import { loadGameLog, loadPlayerRater } from '../data/load.ts';
import type { RateSelection, RateSources } from '../domain/productionRate.ts';
import { useApp } from './context.ts';

/** The completed season before `current` (Last Season), if the app has a snapshot of it. */
export const lastSeasonOf = (current: string): string | undefined => HISTORICAL_SEASONS.find((h) => h.season < current)?.season;

const lastCache = new Map<string, Promise<PlayerRaterFile | undefined>>();
const logCache = new Map<number, Promise<GameLogFile | null>>();

/**
 * What the selected production basis reads from (2026-12-07): the current Player Rater file (already loaded by the page), Last Season's file only while Last Season is the basis, and
 * the game logs of the given players only while Custom is. Loaded once per visit and cached; a file that cannot be loaded just leaves those players without a rate (n/a).
 */
export function useRateSources(sel: RateSelection, current: PlayerRaterFile | undefined, nhlIds: number[]): { ready: boolean; sources: RateSources; lastSeason: string | undefined } {
  const { data } = useApp();
  const lastSeason = lastSeasonOf(data.season);
  const [last, setLast] = useState<{ season: string; file: PlayerRaterFile | undefined }>();
  const [logs, setLogs] = useState<Map<number, GameLogFile | null>>(new Map());
  const idKey = [...new Set(nhlIds)].sort((a, b) => a - b).join(',');

  useEffect(() => {
    if (sel.basis !== 'last-season' || !lastSeason) return;
    let live = true;
    let p = lastCache.get(lastSeason);
    if (!p) {
      p = loadPlayerRater(lastSeason, undefined, { historical: true });
      lastCache.set(lastSeason, p);
    }
    void p.then((file) => {
      if (!file) lastCache.delete(lastSeason); // retried on the next visit
      if (live) setLast({ season: lastSeason, file });
    });
    return () => {
      live = false;
    };
  }, [sel.basis, lastSeason]);

  useEffect(() => {
    if (sel.basis !== 'custom' || !idKey) return;
    let live = true;
    for (const id of idKey.split(',').map(Number)) {
      let p = logCache.get(id);
      if (!p) {
        p = loadGameLog(id).then((r) => (r.status === 'ok' ? r.file : null));
        logCache.set(id, p);
      }
      void p.then((file) => {
        if (!file && logCache.get(id) === p) logCache.delete(id);
        if (live) setLogs((m) => (m.get(id) === file ? m : new Map(m).set(id, file)));
      });
    }
    return () => {
      live = false;
    };
  }, [sel.basis, idKey]);

  return useMemo(() => {
    const ids = idKey ? idKey.split(',').map(Number) : [];
    const ready = sel.basis === 'season' ? true : sel.basis === 'last-season' ? !lastSeason || last?.season === lastSeason : ids.every((id) => logs.has(id));
    return { ready, lastSeason, sources: { current, last: last?.season === lastSeason ? last?.file : undefined, gameLog: (id: number) => logs.get(id) ?? undefined } };
  }, [sel.basis, current, last, logs, idKey, lastSeason]);
}
