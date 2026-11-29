import { useEffect, useMemo, useState } from 'react';
import type { PlayerRaterFile } from '../data/format.ts';
import { loadOwnership, loadPlayerRater, type OwnershipData } from '../data/load.ts';
import { rateLeague, type LeagueRatings, type PlayerRaterValues } from '../domain/playerRater.ts';
import { useApp } from './context.ts';

type Loaded = { file?: PlayerRaterFile; ownership?: OwnershipData };
let cache: Promise<Loaded> | undefined;

export interface RaterView {
  /** False until the files have loaded (columns show "…" until then). */
  ready: boolean;
  /** Ratings with the user's saved scoring categories, by NHL id. */
  of: (nhlId: number | undefined) => PlayerRaterValues | undefined;
  /** ESPN % rostered, by NHL id (null: unknown). */
  rostered: (nhlId: number | undefined) => number | null;
  ratings?: LeagueRatings;
  file?: PlayerRaterFile;
}

/**
 * Player Rater for the current league (2026-11-29): the published period totals and ESPN ownership are
 * loaded once per visit, and rated with the saved scoring categories (recomputed when they change).
 */
export function usePlayerRater(): RaterView {
  const { data, state } = useApp();
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    cache ??= Promise.all([loadPlayerRater(data.season), loadOwnership(data.season)]).then(([file, ownership]) => ({ file, ownership }));
    let live = true;
    void cache.then((d) => live && setLoaded(d));
    return () => {
      live = false;
    };
  }, [data.season]);
  const { skater, goalie } = state.scoring;
  const ratings = useMemo(() => (loaded?.file ? rateLeague(loaded.file, { skater, goalie }) : undefined), [loaded?.file, skater, goalie]);
  return {
    ready: !!loaded,
    ratings,
    file: loaded?.file,
    of: (id) => (id === undefined ? undefined : ratings?.byId.get(`nhl-${id}`)),
    rostered: (id) => (id === undefined ? null : (loaded?.ownership?.byPlayerId.get(`nhl-${id}`)?.pct ?? null)),
  };
}

/** Two decimals like ESPN; "—" for no games in the period. */
export const formatRating = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : v.toFixed(2));
export const formatRostered = (v: number | null): string => (v === null ? '—' : v.toFixed(1));
