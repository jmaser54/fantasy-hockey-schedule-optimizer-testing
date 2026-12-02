import { useEffect, useMemo, useState } from 'react';
import type { PlayerRaterFile } from '../data/format.ts';
import { loadOwnership, loadPlayerRater, type OwnershipData } from '../data/load.ts';
import { rateLeague, type LeagueRatings, type PlayerRaterValues } from '../domain/playerRater.ts';
import { positionRanks, type PositionRank, type RankInput } from '../domain/positionRank.ts';
import { CATEGORY_SHORT } from '../domain/scoring.ts';
import { useApp } from './context.ts';

type Loaded = { file?: PlayerRaterFile; ownership?: OwnershipData };
let cache: Promise<Loaded> | undefined;
/** A completed season's Player Rater inputs, loaded once per season (2026-12-02). */
const historicalCache = new Map<string, Promise<Loaded>>();
let bustNext = false;

/** Forget the loaded Player Rater so the next use fetches it again, cache-busted (the Stats Normalizer's one refetch on a snapshot id mismatch). Nothing else is cleared. */
export function resetPlayerRaterCache(): void {
  cache = undefined;
  bustNext = true;
}

export interface RaterView {
  /** False until the files have loaded (columns show "…" until then). */
  ready: boolean;
  /** Ratings with the user's saved scoring categories, by NHL id. */
  of: (nhlId: number | undefined) => PlayerRaterValues | undefined;
  /** A completed season (2026-12-02): season totals only, no PR7/PR15/PR30 and no %ROST. */
  historical: boolean;
  /** ESPN % rostered, by NHL id (null: unknown). */
  rostered: (nhlId: number | undefined) => number | null;
  ratings?: LeagueRatings;
  file?: PlayerRaterFile;
  /**
   * POS RK (2026-12-02): the player's rank at his position among every rated player (not the rows of any table), by the season Player Rater value, or by
   * the last 15 / 30 / 7 days' when `period` says so. Undefined: no rating or no usable eligibility. One source for every surface, the Player Card included.
   */
  posRank: (nhlId: number | undefined, period?: RankPeriod) => PositionRank | undefined;
}
/** 'norm': ranked by the normalized season rating (skaters only; a goalie has no normalized rating and so no normalized rank). */
export type RankPeriod = 'pr' | 'pr30' | 'pr15' | 'pr7' | 'norm';
const RANK_PERIODS: RankPeriod[] = ['pr', 'pr30', 'pr15', 'pr7', 'norm'];

/**
 * Player Rater for the current league (2026-11-29): the published period totals and ESPN ownership are
 * loaded once per visit, and rated with the saved scoring categories (recomputed when they change).
 */
export function usePlayerRater(historicalSeason?: string): RaterView {
  const { data, state } = useApp();
  const [loaded, setLoaded] = useState<Loaded>();
  useEffect(() => {
    let live = true;
    if (historicalSeason) {
      setLoaded(undefined);
      let p = historicalCache.get(historicalSeason);
      if (!p) {
        p = loadPlayerRater(historicalSeason, undefined, { historical: true }).then((file) => ({ file }));
        historicalCache.set(historicalSeason, p);
      }
      void p.then((d) => {
        if (!d.file) historicalCache.delete(historicalSeason); // retried on the next visit
        if (live) setLoaded(d);
      });
      return () => {
        live = false;
      };
    }
    const cacheBust = bustNext;
    bustNext = false;
    cache ??= Promise.all([loadPlayerRater(data.season, undefined, { cacheBust }), loadOwnership(data.season)]).then(([file, ownership]) => ({ file, ownership }));
    void cache.then((d) => {
      if (!d.file) cache = undefined; // a failed or missing load is tried again on the next page that needs it
      if (live) setLoaded(d);
    });
    return () => {
      live = false;
    };
  }, [data.season, historicalSeason]);
  const { skater, goalie } = state.scoring;
  const eligibility = useMemo(() => new Map(data.players.flatMap((p) => (p.nhlId === undefined ? [] : [[p.nhlId, { positions: p.positions, defaultPosition: p.defaultPosition }] as const]))), [data.players]);
  const ratings = useMemo(() => (loaded?.file ? rateLeague(loaded.file, { skater, goalie }) : undefined), [loaded?.file, skater, goalie]);
  // POS RK: ranked once per rating change over the whole rated population, whatever any table shows. Goalies are always G; a skater needs directory eligibility.
  const posRanks = useMemo(() => {
    if (!ratings) return undefined;
    const out = {} as Record<RankPeriod, Map<string, PositionRank>>;
    for (const period of RANK_PERIODS) {
      const inputs: RankInput[] = [];
      for (const [key, v] of ratings.byId) {
        const el = eligibility.get(Number(key.slice(4)));
        inputs.push({ id: key, kind: v.kind, positions: v.kind === 'goalie' ? ['G'] : (el?.positions ?? []), ...(el?.defaultPosition ? { defaultPosition: el.defaultPosition } : {}), value: v[period] });
      }
      out[period] = positionRanks(inputs);
    }
    return out;
  }, [ratings, eligibility]);
  // One stable object per loaded data and ratings, so tables memoizing on it don't recompute on every render.
  return useMemo(
    () => ({
      ready: !!loaded,
      historical: !!historicalSeason,
      ratings,
      file: loaded?.file,
      of: (id: number | undefined) => (id === undefined ? undefined : ratings?.byId.get(`nhl-${id}`)),
      rostered: (id: number | undefined) => (id === undefined ? null : (loaded?.ownership?.byPlayerId.get(`nhl-${id}`)?.pct ?? null)),
      posRank: (id: number | undefined, period: RankPeriod = 'pr') => (id === undefined ? undefined : posRanks?.[period].get(`nhl-${id}`)),
    }),
    [loaded, ratings, posRanks, historicalSeason],
  );
}

/** Two decimals like ESPN; "—" for no games in the period. */
export const formatRating = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : v.toFixed(2));
export const formatRostered = (v: number | null): string => (v === null ? '—' : v.toFixed(1));

const SHORT: Record<string, string> = CATEGORY_SHORT;

/** What the ratings leave out (so it is never silent): e.g. an older data file's newer categories, or faceoffs if the faceoff report failed. */
export function raterNotes(ratings: LeagueRatings | undefined): string[] {
  if (!ratings) return [];
  const out: string[] = [];
  const season = ratings.unavailable.s ?? [];
  if (season.length) out.push(`PR leaves out ${season.map((c) => SHORT[c] ?? c).join(', ')} for now (no season data yet).`);
  const rolling = (['d7', 'd15', 'd30'] as const).flatMap((k) => ratings.unavailable[k] ?? []).filter((c, i, a) => a.indexOf(c) === i && !season.includes(c));
  if (rolling.length) out.push(`PR7, PR15 and PR30 leave out ${rolling.map((c) => SHORT[c] ?? c).join(', ')} for now (not in the recent game data yet).`);
  return out;
}
