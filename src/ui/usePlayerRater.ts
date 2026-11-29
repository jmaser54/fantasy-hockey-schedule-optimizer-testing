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

const SHORT: Record<string, string> = {
  g: 'G', a: 'A', pts: 'PTS', ppg: 'PPG', ppa: 'PPA', ppp: 'PPP', shg: 'SHG', sha: 'SHA', shp: 'SHP', stpg: 'STPG', stpa: 'STPA', stp: 'STP', gwg: 'GWG', hat: 'HAT', def: 'DEF',
  sog: 'SOG', hit: 'HIT', blk: 'BLK', pim: 'PIM', pm: '+/-', fow: 'FOW', fol: 'FOL', atoi: 'ATOI',
  gs: 'GS', w: 'W', l: 'L', otl: 'OTL', sv: 'SV', ga: 'GA', svpct: 'SV%', gaa: 'GAA', so: 'SO',
};

/** What the ratings leave out (2026-11-29, so it is never silent): e.g. FOW in PR7/15/30, season SO before it is refreshed. */
export function raterNotes(ratings: LeagueRatings | undefined): string[] {
  if (!ratings) return [];
  const out: string[] = [];
  const season = ratings.unavailable.s ?? [];
  if (season.length) out.push(`PR leaves out ${season.map((c) => SHORT[c] ?? c).join(', ')} for now (no season data yet).`);
  const rolling = (['d7', 'd15', 'd30'] as const).flatMap((k) => ratings.unavailable[k] ?? []).filter((c, i, a) => a.indexOf(c) === i && !season.includes(c));
  if (rolling.length) out.push(`PR7, PR15 and PR30 leave out ${rolling.map((c) => SHORT[c] ?? c).join(', ')} for now (not in the recent game data yet).`);
  return out;
}
