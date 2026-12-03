/**
 * Player Rater (2026-11-29; docs/PROJECT_SOURCE_OF_TRUTH.md §K): a league-specific rating from the
 * user's own scoring categories. Pure functions over per-player totals for one period (season or the
 * last 30 / 15 / 7 days); nothing here is cached or stored.
 *
 * Method (validated against ESPN's Player Rater, §K):
 * - Each skater category is a z-score over every skater who played in the period: (player − pool mean)
 *   ÷ pool standard deviation (population), on period totals. DEF is points by defensemen; forwards
 *   count as 0, so they sit slightly below average. STP is PPP + SHP.
 * - ATOI (a per-game rate) is centered on the league ATOI (all time ÷ all games) and scaled by the
 *   players' RMS distance from it.
 * - Goalie counting categories (W, SV, SO) are z-scores over every goalie who played. GAA and SV% are
 *   scored as evidence, not raw rates: the gap to the league rate is weighted by √volume (√hours for
 *   GAA, √shots against for SV%; the form that matches ESPN's values, §K), which already keeps a game or
 *   two from rating as elite. The rate is first shrunk toward the league rate by GOALIE_PRIOR_GAMES
 *   league-average games, which mainly keeps one blow-up game from reading as a huge negative.
 * - Goalie categories are then multiplied by √(skaters ÷ goalies in the pools), so each category has
 *   the same total weight across all rated players whether it applies to ~800 skaters or ~90 goalies.
 * - A player's rating is the sum over the league's selected categories; categories of the other kind
 *   (goalie categories for a skater and vice versa) count 0.
 * - Rolling periods (last 30 / 15 / 7 days) pool every player who played this season, counting 0 for
 *   one who didn't play in the period (opts.seasonPool; ESPN agreement and a scale comparable with the
 *   season rating, so PR7 vs PR reads as hot or cold). Only players who played in the period are rated.
 * - Normalized rating (2026-12-01; docs §K): the same population, categories, availability rules and z-scores as the regular
 *   rating, measured differently. Per period: the baseline is the most games any pool player played in that period; each
 *   player who played has every counting category taken per game and multiplied by the baseline (a player at the baseline
 *   keeps his actual numbers), a pool player with no game in the period stays at zero, and the rating is scored on the
 *   normalized pool's own mean and spread. ATOI is already a per-game rate, so it is unchanged. Skaters only (goalies are
 *   not normalized). Nothing is excluded, capped or dampened.
 * - A missing number (null) leaves that player out of that category only; a category missing for more than
 *   half of the players who played in the period counts 0 for everyone there and is reported as unavailable
 *   (e.g. a field an older data file doesn't have, or faceoffs if the faceoff report failed).
 */
import type { PlayerRaterFile, RaterGoalieRow, RaterPeriodKey, RaterSkaterRow } from '../data/format.ts';
import type { GoalieCategory, ScoringSkaterCategory } from './scoring.ts';

export interface SkaterTotals {
  /** 'D' for defensemen (DEF), 'F' otherwise. */
  pos: 'F' | 'D';
  gp: number;
  g: number | null;
  a: number | null;
  pts: number | null;
  ppp: number | null;
  shp: number | null;
  sog: number | null;
  hit: number | null;
  blk: number | null;
  pim: number | null;
  pm: number | null;
  fow: number | null;
  /** Total time on ice, seconds. */
  toi: number | null;
  /** 2026-11-29: power-play goals, short-handed goals, game-winning goals, faceoffs lost, hat tricks (optional: older inputs). */
  ppg?: number | null;
  shg?: number | null;
  gwg?: number | null;
  fol?: number | null;
  hat?: number | null;
}
export interface GoalieTotals {
  gp: number;
  w: number | null;
  sv: number | null;
  sa: number | null;
  ga: number | null;
  /** Total time on ice, seconds. */
  toi: number | null;
  so: number | null;
  /** 2026-11-29: games started, losses, overtime losses (optional: older inputs). */
  gs?: number | null;
  l?: number | null;
  otl?: number | null;
}
export interface RaterPeriod {
  skaters: Record<string, SkaterTotals>;
  goalies: Record<string, GoalieTotals>;
}
export interface RaterCategories {
  skater: readonly ScoringSkaterCategory[];
  goalie: readonly GoalieCategory[];
}
export interface PlayerRating {
  total: number;
  /** Contribution per selected category of the player's kind. */
  cats: Partial<Record<ScoringSkaterCategory | GoalieCategory, number>>;
  /**
   * Skaters: the production each category was scored on: the actual period amounts in the regular rating, those per game times the
   * period's baseline in the normalized one (identical for a player at the baseline); ATOI in minutes per game in both.
   */
  inputs: Partial<Record<ScoringSkaterCategory, number>>;
  kind: 'skater' | 'goalie';
}
export interface PeriodRating {
  byId: Map<string, PlayerRating>;
  /** Selected categories with no data in this period (e.g. faceoffs in a rolling window): they count 0 for everyone. */
  unavailable: (ScoringSkaterCategory | GoalieCategory)[];
  goalieScale: number;
  pools: { skaters: number; goalies: number };
  /** The most games any skater in the pool played in this period (the normalization baseline). */
  maxGp: number;
}

/** League-average games added to each goalie's GAA and SV% before scoring (small-sample shrinkage, §K). */
export const GOALIE_PRIOR_GAMES = 1;

const SKATER_VALUE: Record<Exclude<ScoringSkaterCategory, 'atoi'>, (s: SkaterTotals) => number | null> = {
  g: (s) => s.g,
  a: (s) => s.a,
  pts: (s) => s.pts,
  ppp: (s) => s.ppp,
  shp: (s) => s.shp,
  stp: (s) => (s.ppp === null || s.shp === null ? null : s.ppp + s.shp),
  def: (s) => (s.pos === 'D' ? s.pts : 0),
  sog: (s) => s.sog,
  hit: (s) => s.hit,
  blk: (s) => s.blk,
  pim: (s) => s.pim,
  pm: (s) => s.pm,
  fow: (s) => s.fow,
  ppg: (s) => s.ppg ?? null,
  ppa: (s) => (s.ppp === null || s.ppg === null || s.ppg === undefined ? null : s.ppp - s.ppg),
  shg: (s) => s.shg ?? null,
  sha: (s) => (s.shp === null || s.shg === null || s.shg === undefined ? null : s.shp - s.shg),
  stpg: (s) => (s.ppg === null || s.ppg === undefined || s.shg === null || s.shg === undefined ? null : s.ppg + s.shg),
  stpa: (s) => (s.ppp === null || s.shp === null || s.ppg === null || s.ppg === undefined || s.shg === null || s.shg === undefined ? null : s.ppp - s.ppg + (s.shp - s.shg)),
  gwg: (s) => s.gwg ?? null,
  hat: (s) => s.hat ?? null,
  // Fewer is better: scored on the negative, so the fewest faceoffs lost rate highest.
  fol: (s) => (s.fol === null || s.fol === undefined ? null : -s.fol),
};

/** Center and spread for a list of values; spread 0 means the category can't separate players. */
function zScale(values: number[], center?: number): { center: number; spread: number } {
  const c = center ?? values.reduce((a, v) => a + v, 0) / values.length;
  const spread = Math.sqrt(values.reduce((a, v) => a + (v - c) ** 2, 0) / values.length);
  return { center: c, spread };
}

const ZERO_SKATER = (pos: 'F' | 'D'): SkaterTotals => ({ pos, gp: 0, g: 0, a: 0, pts: 0, ppp: 0, shp: 0, sog: 0, hit: 0, blk: 0, pim: 0, pm: 0, fow: 0, toi: 0, ppg: 0, shg: 0, gwg: 0, fol: 0, hat: 0 });
const ZERO_GOALIE: GoalieTotals = { gp: 0, gs: 0, w: 0, sv: 0, sa: 0, ga: 0, toi: 0, so: 0, l: 0, otl: 0 };

/**
 * Rate one period with the league's categories. Who is rated: players with at least one game in the period. The comparison
 * pool: those players, plus (`seasonPool`, rolling periods) every player of the season period absent from this one, counting
 * zero. `normalize` measures production differently, never over a different pool (module comment): per-game amounts times the
 * most games any pool player played in the period; skaters only, so goalies are not rated.
 */
export function ratePeriod(period: RaterPeriod, cats: RaterCategories, opts: { seasonPool?: RaterPeriod; normalize?: boolean } = {}): PeriodRating {
  const normalize = !!opts.normalize;
  const skaters = Object.entries(period.skaters).filter(([, s]) => s.gp >= 1);
  const goalies = normalize ? [] : Object.entries(period.goalies).filter(([, g]) => g.gp >= 1);
  const absent = <T,>(season: Record<string, T> | undefined, here: Record<string, unknown>, keep: (v: T) => boolean) =>
    Object.entries(season ?? {}).filter(([id, v]) => keep(v) && !(id in here && (here[id] as { gp: number }).gp >= 1));
  const skaterPool: [string, SkaterTotals][] = [...skaters, ...absent(opts.seasonPool?.skaters, period.skaters, (s) => s.gp >= 1).map(([id, s]): [string, SkaterTotals] => [id, ZERO_SKATER(s.pos)])];
  /** The normalization baseline: the most games any pool player played in this period. */
  const maxGp = skaterPool.reduce((m, [, s]) => Math.max(m, s.gp), 0);
  const goaliePool: [string, GoalieTotals][] = normalize ? [] : [...goalies, ...absent(opts.seasonPool?.goalies, period.goalies, (g) => g.gp >= 1).map(([id]): [string, GoalieTotals] => [id, ZERO_GOALIE])];
  const byId = new Map<string, PlayerRating>();
  for (const [id] of skaters) byId.set(id, { total: 0, cats: {}, inputs: {}, kind: 'skater' });
  for (const [id] of goalies) byId.set(id, { total: 0, cats: {}, inputs: {}, kind: 'goalie' });
  const unavailable: PeriodRating['unavailable'] = [];
  const add = (id: string, cat: ScoringSkaterCategory | GoalieCategory, v: number) => {
    const r = byId.get(id)!;
    r.cats[cat] = v;
    r.total += v;
  };
  /**
   * Pool values without nulls, or undefined when the category is unavailable: more than half of the players who
   * played in the period lack the number. Zero-filled players (season pool, absent from the period) are always
   * known, so they count in the pool but not in that test.
   */
  const known = <T,>(pool: [string, T][], value: (t: T) => number | null, playedIds: Set<string>) => {
    const vals: number[] = [];
    let played = 0;
    let missing = 0;
    for (const [id, t] of pool) {
      const v = value(t);
      if (playedIds.has(id)) {
        played++;
        if (v === null || !Number.isFinite(v)) missing++;
      }
      if (v !== null && Number.isFinite(v)) vals.push(v);
    }
    return vals.length && missing * 2 <= played ? vals : undefined;
  };
  const playedSkaters = new Set(skaters.map(([id]) => id));
  const playedGoalies = new Set(goalies.map(([id]) => id));

  for (const cat of cats.skater) {
    if (!skaterPool.length) break;
    let value: (s: SkaterTotals) => number | null;
    let pool = skaterPool;
    let center: number | undefined;
    if (cat === 'atoi') {
      // A per-game rate: only players with games (and ice time) in the period set its center and spread.
      pool = skaterPool.filter(([, s]) => s.gp >= 1 && s.toi !== null);
      value = (s) => (s.toi === null || s.gp < 1 ? null : s.toi / s.gp / 60);
      const games = pool.reduce((a, [, s]) => a + s.gp, 0);
      center = games ? pool.reduce((a, [, s]) => a + s.toi!, 0) / games / 60 : undefined;
    } else {
      const base = SKATER_VALUE[cat];
      // Normalized: per game x the period's baseline for a player who played; a pool player with no game has 0 and stays 0.
      value = normalize ? (s) => { const v = base(s); return v === null || s.gp < 1 ? v : (v / s.gp) * maxGp; } : base;
    }
    const vals = pool.length ? known(pool, value, playedSkaters) : undefined;
    if (!vals || (cat === 'atoi' && center === undefined)) {
      unavailable.push(cat);
      continue;
    }
    const { center: c, spread } = zScale(vals, center);
    for (const [id, s] of skaters) {
      const v = value(s);
      if (v !== null) {
        add(id, cat, spread === 0 ? 0 : (v - c) / spread);
        byId.get(id)!.inputs[cat] = v;
      }
    }
  }

  const goalieScale = goaliePool.length && skaterPool.length && !normalize ? Math.sqrt(skaterPool.length / goaliePool.length) : 1;
  if (goaliePool.length) {
    const sum = (k: keyof GoalieTotals) => goaliePool.reduce((a, [, g]) => a + ((g[k] as number | null) ?? 0), 0);
    const hours = sum('toi') / 3600;
    for (const cat of cats.goalie) {
      let value: (g: GoalieTotals) => number | null;
      if (cat === 'gaa') {
        const lg = hours ? sum('ga') / hours : 0;
        value = (g) => {
          if (g.toi === null || g.ga === null) return null;
          const h = g.toi / 3600;
          return h + GOALIE_PRIOR_GAMES === 0 ? 0 : (lg - (g.ga + lg * GOALIE_PRIOR_GAMES) / (h + GOALIE_PRIOR_GAMES)) * Math.sqrt(h);
        };
      } else if (cat === 'svpct') {
        const sa = sum('sa');
        const lg = sa ? sum('sv') / sa : 0;
        const priorShots = GOALIE_PRIOR_GAMES * (hours ? sa / hours : 0);
        value = (g) => (g.sv === null || g.sa === null ? null : g.sa + priorShots === 0 ? 0 : ((g.sv + lg * priorShots) / (g.sa + priorShots) - lg) * Math.sqrt(g.sa));
      } else if (cat === 'l' || cat === 'otl' || cat === 'ga') {
        // Fewer is better: scored on the negative count, as a head-to-head league counts it (ESPN's rater method for these is unverified).
        value = (g) => { const x = g[cat]; return x === null || x === undefined ? null : -x; };
      } else {
        value = (g) => g[cat] ?? null;
      }
      const vals = known(goaliePool, value, playedGoalies);
      if (!vals) {
        unavailable.push(cat);
        continue;
      }
      const { center: c, spread } = zScale(vals);
      for (const [id, g] of goalies) {
        const v = value(g);
        if (v !== null) add(id, cat, spread === 0 ? 0 : ((v - c) / spread) * goalieScale);
      }
    }
  }
  return { byId, unavailable, goalieScale, pools: { skaters: skaterPool.length, goalies: goaliePool.length }, maxGp };
}

// ---------------------------------------------------------------------------
// The published file (public/data/player-rater.json) → ratings for one league


export interface PlayerRaterValues {
  kind: 'skater' | 'goalie';
  /** null: no games in that period. */
  pr7: number | null;
  pr15: number | null;
  pr30: number | null;
  pr: number | null;
  /** The normalized ratings (skaters only; null: no games in that period): the same periods on production normalized to the period's most games. */
  norm7: number | null;
  norm15: number | null;
  norm30: number | null;
  norm: number | null;
}
export interface LeagueRatings {
  byId: Map<string, PlayerRaterValues>;
  /** Selected categories left out of a period for lack of data, per period. */
  unavailable: Partial<Record<RaterPeriodKey, PeriodRating['unavailable']>>;
  /** Per period: the skaters and goalies in the comparison pool (shared by the regular and normalized ratings) and the normalization baseline (most games by a pool skater). */
  periods: Record<RaterPeriodKey, { skaters: number; goalies: number; maxGp: number }>;
}

const n = (x: number | null | undefined): number | null => (x === undefined ? null : x);
export const skaterFromRow = (pos: 'F' | 'D', r: RaterSkaterRow): SkaterTotals => ({
  pos, gp: r[0], g: n(r[1]), a: n(r[2]), pts: n(r[3]), ppp: n(r[4]), shp: n(r[5]), sog: n(r[6]), hit: n(r[7]), blk: n(r[8]), pim: n(r[9]), pm: n(r[10]), fow: n(r[11]), toi: n(r[12]),
  ppg: n(r[13]), shg: n(r[14]), gwg: n(r[15]), fol: n(r[16]), hat: n(r[17]),
});
export const goalieFromRow = (r: RaterGoalieRow): GoalieTotals => ({ gp: r[0], gs: n(r[1]), w: n(r[2]), sv: n(r[3]), sa: n(r[4]), ga: n(r[5]), toi: n(r[6]), so: n(r[7]), l: n(r[8]), otl: n(r[9]) });

export function periodFromFile(file: PlayerRaterFile, key: RaterPeriodKey): RaterPeriod {
  const skaters: Record<string, SkaterTotals> = {};
  const goalies: Record<string, GoalieTotals> = {};
  for (const [id, e] of Object.entries(file.skaters)) {
    const row = e[key];
    if (row) skaters[id] = skaterFromRow(e.pos, row);
  }
  for (const [id, e] of Object.entries(file.goalies)) {
    const row = e[key];
    if (row) goalies[id] = goalieFromRow(row);
  }
  return { skaters, goalies };
}

/** Every period rated with the league's categories, regular and normalized; keyed like the file ("nhl-<nhlId>"). */
export function rateLeague(file: PlayerRaterFile, cats: RaterCategories): LeagueRatings {
  const byId = new Map<string, PlayerRaterValues>();
  const unavailable: LeagueRatings['unavailable'] = {};
  const periods = {} as LeagueRatings['periods'];
  const get = (id: string, kind: 'skater' | 'goalie') => {
    let v = byId.get(id);
    if (!v) byId.set(id, (v = { kind, pr7: null, pr15: null, pr30: null, pr: null, norm7: null, norm15: null, norm30: null, norm: null }));
    return v;
  };
  const field = { s: 'pr', d30: 'pr30', d15: 'pr15', d7: 'pr7' } as const;
  const normField = { s: 'norm', d30: 'norm30', d15: 'norm15', d7: 'norm7' } as const;
  const season = periodFromFile(file, 's');
  for (const key of ['s', 'd30', 'd15', 'd7'] as const) {
    const period = key === 's' ? season : periodFromFile(file, key);
    // One population per period: the regular and normalized ratings share the same pool, so they are the same eligible players.
    const opts = key === 's' ? {} : { seasonPool: season };
    const res = ratePeriod(period, cats, opts);
    const norm = ratePeriod(period, cats, { ...opts, normalize: true });
    if (res.unavailable.length) unavailable[key] = res.unavailable;
    periods[key] = { skaters: res.pools.skaters, goalies: res.pools.goalies, maxGp: norm.maxGp };
    for (const [id, r] of res.byId) get(id, r.kind)[field[key]] = r.total;
    for (const [id, r] of norm.byId) get(id, 'skater')[normField[key]] = r.total;
  }
  return { byId, unavailable, periods };
}
