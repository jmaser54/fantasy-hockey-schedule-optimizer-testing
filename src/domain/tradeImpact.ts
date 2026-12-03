/**
 * Trade Lab category impact (2026-12-03): how a tested trade changes the user's production in each League Settings category over the selected period.
 * Pure: players' statistics and scheduled games in, numbers out. The Trade Lab view (`src/ui/TradeImpact.tsx`) only loads and formats.
 *
 * Sources (the same ones every other surface uses, nothing new):
 *   season   the Player Rater file's season row (`s`), a copy of the canonical season statistics (skater-stats.json / goalie-stats.json of one snapshot);
 *   last 20 / 10 / 5 games   the player's game log (`public/data/gamelogs/<nhlId>.json`): the most recent games he appeared in, summed from the raw game values.
 * Everything is kept as raw components (goals, shots against, time on ice ...) so that a category is always computed from its parts: counting categories are totals,
 * percentage and ratio categories (SV%, GAA) come from their numerator and denominator, and ATOI is an average. Nothing is derived from another percentage.
 *
 * Projection (the baseline is always the season rate; recent form is context only and never substituted):
 *   projected games = the player's REMAINING scheduled games in the period (Games Optimizer schedule; games already played never count, see `remainingFrom`); a goalie's are scaled by the share of his team's games he has appeared in this season;
 *   counting category: per-game rate x projected games, summed over the players on a side;
 *   SV% / GAA: the side's projected components added first (saves / shots against, goals against x 3600 / minutes), then divided, never a rate times games;
 *   ATOI: an average with no total, so it has a per-game comparison only.
 * A category a side's data cannot support is null ("n/a" on screen), never a guess and never 0.
 */
import type { GameLogFile, PlayerRaterFile } from '../data/format.ts';
import { addDays } from './dates.ts';
import { goalieFromRow, skaterFromRow } from './playerRater.ts';
import type { ISODate } from './types.ts';
import { CATEGORY_SHORT, GOALIE_CATEGORIES, SKATER_CATEGORIES } from './scoring.ts';

type N = number | null;
export type Comps = Record<string, N | undefined>;
const get = (c: Comps, k: string): N => c[k] ?? null;
const add = (a: N, b: N): N => (a === null || b === null ? null : a + b);
const sub = (a: N, b: N): N => (a === null || b === null ? null : a - b);

/** A player's production over a sample of games: raw components, and how many games they cover. */
export interface Sample {
  games: number;
  c: Comps;
}
export type RecentBasis = 'l20' | 'l10' | 'l5';
export type Basis = 'season' | RecentBasis;
export const RECENT_BASES: { id: RecentBasis; games: number; label: string }[] = [
  { id: 'l20', games: 20, label: 'Last 20' },
  { id: 'l10', games: 10, label: 'Last 10' },
  { id: 'l5', games: 5, label: 'Last 5' },
];
export const BASES: { id: Basis; label: string }[] = [{ id: 'season', label: 'Season' }, ...RECENT_BASES.map(({ id, label }) => ({ id, label }))];

export interface ImpactPlayer {
  id: string;
  name: string;
  kind: 'S' | 'G';
  /** A defenseman (the DEF category). */
  defenseman: boolean;
  /** The player's team games still to be played in the selected period (Games Optimizer schedule; completed games are never counted). */
  scheduled: number;
  /** All of his team's games in the period, played or not (display only; the projection uses `scheduled`). */
  periodGames?: number;
  /**
   * Share of projected games he is expected to play: 1 for a skater; a goalie's is the share of his team's games he has appeared in this season (null: unknown, so no
   * projection for him).
   */
  share: N;
  season?: Sample;
  recent: Partial<Record<RecentBasis, Sample>>;
}

// ----- remaining games -----

/**
 * The first date whose games still count (2026-12-03): the current Eastern date, or the day after the latest complete game night when that is today or later (the
 * data has already counted every game of that night as played). The schedule carries no tip-off times or results, so a game earlier today that the data has not yet
 * reported complete is still counted: the day is the finest granularity there is.
 */
export function remainingFrom(today: ISODate, gamesThrough: ISODate | null | undefined): ISODate {
  return gamesThrough && gamesThrough >= today ? addDays(gamesThrough, 1) : today;
}

/** The dates of a player's games that are still to come, from `from` on (an entirely future period keeps all of them; an entirely past one keeps none). */
export const remainingGameDates = (dates: readonly ISODate[], from: ISODate): ISODate[] => dates.filter((d) => d >= from);

// ----- components -----

const SKATER_GAME = ['g', 'a', 'ppp', 'ppg', 'shg', 'shp', 'sog', 'hit', 'blk', 'pim', 'pm', 'gwg', 'fow', 'fol', 'toi'] as const;
const GOALIE_GAME = ['gs', 'w', 'l', 'otl', 'sv', 'sa', 'ga', 'toi', 'so'] as const;

/** The season sample from the Player Rater file's season row; undefined when the player has none. */
export function seasonSample(file: PlayerRaterFile | undefined, nhlId: number | undefined, kind: 'S' | 'G'): Sample | undefined {
  if (!file || nhlId === undefined) return undefined;
  const key = `nhl-${nhlId}`;
  const n = (x: number | null | undefined): N => (x === undefined ? null : x);
  if (kind === 'S') {
    const e = file.skaters[key];
    if (!e?.s) return undefined;
    const t = skaterFromRow(e.pos, e.s);
    return {
      games: t.gp,
      c: { g: t.g, a: t.a, ppp: t.ppp, ppg: n(t.ppg), shg: n(t.shg), shp: t.shp, sog: t.sog, hit: t.hit, blk: t.blk, pim: t.pim, pm: t.pm, gwg: n(t.gwg), fow: t.fow, fol: n(t.fol), toi: t.toi, hat: n(t.hat) },
    };
  }
  const row = file.goalies[key]?.s;
  if (!row) return undefined;
  const t = goalieFromRow(row);
  return { games: t.gp, c: { gs: n(t.gs), w: t.w, l: n(t.l), otl: n(t.otl), sv: t.sv, sa: t.sa, ga: t.ga, toi: t.toi, so: t.so } };
}

/**
 * The player's last `n` games he appeared in (a game his team played without him does not count), newest first from the log; summed from the raw game values.
 * A component with a missing value in any of those games is null. Undefined when he has no appearance.
 */
export function recentSample(log: GameLogFile | undefined, n: number): Sample | undefined {
  if (!log) return undefined;
  const played = log.games.filter((g) => g[4] === 'p').slice(-n);
  if (played.length === 0) return undefined;
  const keys: readonly string[] = log.kind === 'S' ? SKATER_GAME : GOALIE_GAME;
  const c: Comps = {};
  keys.forEach((k, i) => {
    let sum: N = 0;
    for (const g of played) sum = add(sum, (g[5 + i] ?? null) as N);
    c[k] = sum;
  });
  if (log.kind === 'S') {
    let hats: N = 0;
    for (const g of played) hats = add(hats, g[5] === null || g[5] === undefined ? null : g[5] >= 3 ? 1 : 0);
    c.hat = hats;
  }
  return { games: played.length, c };
}

/** Share of his team's games a player has appeared in (the log holds one row per team game): null without a log. */
export function appearanceShare(log: GameLogFile | undefined): N {
  if (!log || log.games.length === 0) return null;
  return log.games.filter((g) => g[4] === 'p').length / log.games.length;
}

// ----- categories -----

type Kind = 'count' | 'ratio' | 'average';
interface CatDef {
  id: string;
  kind: Kind;
  /** Fewer is better (a decrease is the favorable direction). */
  lower: boolean;
  needs: (defenseman: boolean) => string[];
  /** Counting categories: the total from the components. */
  total?: (c: Comps, defenseman: boolean) => N;
  /** Ratio categories: the value, and the denominator it rests on. */
  ratio?: (c: Comps) => N;
  den?: (c: Comps) => N;
  denLabel?: string;
}
const one = (k: string, lower = false): CatDef => ({ id: k, kind: 'count', lower, needs: () => [k], total: (c) => get(c, k) });
const pts = (c: Comps) => add(get(c, 'g'), get(c, 'a'));
const ppa = (c: Comps) => sub(get(c, 'ppp'), get(c, 'ppg'));
const sha = (c: Comps) => sub(get(c, 'shp'), get(c, 'shg'));
const derived = (id: string, needs: string[], total: (c: Comps, d: boolean) => N): CatDef => ({ id, kind: 'count', lower: false, needs: () => needs, total });

const SKATER_DEFS: CatDef[] = [
  one('g'), one('a'), derived('pts', ['g', 'a'], pts), one('ppg'), derived('ppa', ['ppp', 'ppg'], ppa), one('ppp'), one('shg'), derived('sha', ['shp', 'shg'], sha), one('shp'),
  derived('stpg', ['ppg', 'shg'], (c) => add(get(c, 'ppg'), get(c, 'shg'))), derived('stpa', ['ppp', 'ppg', 'shp', 'shg'], (c) => add(ppa(c), sha(c))), derived('stp', ['ppp', 'shp'], (c) => add(get(c, 'ppp'), get(c, 'shp'))),
  one('gwg'), one('hat'),
  { id: 'def', kind: 'count', lower: false, needs: (d) => (d ? ['g', 'a'] : []), total: (c, d) => (d ? pts(c) : 0) },
  one('sog'), one('hit'), one('blk'), one('pim'), one('pm'), one('fow'), one('fol', true),
  { id: 'atoi', kind: 'average', lower: false, needs: () => ['toi'] },
];
const GOALIE_DEFS: CatDef[] = [
  one('gs'), one('w'), one('l', true), one('otl', true), one('sv'), one('ga', true),
  {
    id: 'svpct', kind: 'ratio', lower: false, needs: () => ['sv', 'sa'], denLabel: 'SA',
    ratio: (c) => (get(c, 'sv') === null || !get(c, 'sa') ? null : get(c, 'sv')! / get(c, 'sa')!), den: (c) => get(c, 'sa'),
  },
  {
    id: 'gaa', kind: 'ratio', lower: true, needs: () => ['ga', 'toi'], denLabel: 'GP',
    ratio: (c) => (get(c, 'ga') === null || !get(c, 'toi') ? null : (get(c, 'ga')! * 3600) / get(c, 'toi')!), den: (c) => (get(c, 'toi') === null ? null : get(c, 'toi')! / 3600),
  },
  one('so'),
];
const DEFS = { S: new Map(SKATER_DEFS.map((d) => [d.id, d])), G: new Map(GOALIE_DEFS.map((d) => [d.id, d])) };
const LABELS = new Map<string, string>([...SKATER_CATEGORIES, ...GOALIE_CATEGORIES].map((c) => [c.id, c.label]));

const available = (d: CatDef, c: Comps, defenseman: boolean) => d.needs(defenseman).every((k) => c[k] !== null && c[k] !== undefined);

/** The category's per-game value from a sample: a counting category's rate per game, ATOI in seconds, or the ratio itself (SV%, GAA). Null when unsupported. */
export function perGameValue(kind: 'S' | 'G', id: string, s: Sample | undefined, defenseman: boolean): N {
  const d = DEFS[kind].get(id);
  if (!d || !s || s.games <= 0 || !available(d, s.c, defenseman)) return null;
  if (d.kind === 'ratio') return d.ratio!(s.c);
  if (d.kind === 'average') return get(s.c, 'toi')! / s.games;
  const t = d.total!(s.c, defenseman);
  return t === null ? null : t / s.games;
}

// ----- per-game comparison -----

export interface PerGameCell {
  /** The outgoing and incoming per-game values, and incoming minus outgoing (null when either is unavailable). */
  out: N;
  incoming: N;
  delta: N;
  /** Games behind each value (fewer than the basis names when the player has not played that many). */
  outGames: number;
  inGames: number;
  short: boolean;
}
export interface PerGameRow {
  id: string;
  label: string;
  title: string;
  kind: Kind;
  lower: boolean;
  cells: Record<Basis, PerGameCell>;
}
const sampleFor = (p: ImpactPlayer, b: Basis): Sample | undefined => (b === 'season' ? p.season : p.recent[b]);
const basisGames = (b: Basis) => RECENT_BASES.find((r) => r.id === b)?.games ?? 0; // the season has no window, so it is never short

/** The categories (League Settings order) as definitions for a player kind; unknown ids are skipped. */
const defsFor = (kind: 'S' | 'G', ids: readonly string[]) => ids.map((id) => DEFS[kind].get(id)).filter((d): d is CatDef => d !== undefined);

/** One outgoing and one incoming player of the same kind compared per game, for the season and each recent basis. */
export function perGameComparison(out: ImpactPlayer, incoming: ImpactPlayer, ids: readonly string[]): PerGameRow[] {
  return defsFor(out.kind, ids).map((d) => {
    const cells = {} as Record<Basis, PerGameCell>;
    for (const b of BASES.map((x) => x.id)) {
      const so = sampleFor(out, b), si = sampleFor(incoming, b);
      const o = perGameValue(out.kind, d.id, so, out.defenseman), i = perGameValue(incoming.kind, d.id, si, incoming.defenseman);
      cells[b] = {
        out: o, incoming: i, delta: o === null || i === null ? null : i - o, outGames: so?.games ?? 0, inGames: si?.games ?? 0,
        short: (so !== undefined && so.games < basisGames(b)) || (si !== undefined && si.games < basisGames(b)),
      };
    }
    return { id: d.id, label: CATEGORY_SHORT[d.id as keyof typeof CATEGORY_SHORT], title: LABELS.get(d.id) ?? d.id, kind: d.kind, lower: d.lower, cells };
  });
}

// ----- projection over the selected period -----

export interface ProjectedRow {
  id: string;
  label: string;
  title: string;
  kind: Kind;
  lower: boolean;
  /** Projected value for the outgoing and incoming sides, and incoming minus outgoing. Null: not supported by the data (see `missing`) or, for ATOI, not a total. */
  out: N;
  incoming: N;
  net: N;
  /** Ratio categories: what the ratio rests on (shots against; 60-minute games), and its label. */
  outDen?: N;
  inDen?: N;
  denLabel?: string;
  /** Names of players whose data does not support this category (their side is null). */
  missing: string[];
}
export interface ProjectedImpact {
  skater: ProjectedRow[];
  goalie: ProjectedRow[];
}

/** A player's projected games: scheduled games, times a goalie's appearance share. Null when a goalie's share is unknown. */
export const projectedGames = (p: ImpactPlayer): N => (p.kind === 'S' ? p.scheduled : p.share === null ? null : p.scheduled * p.share);

const scale = (s: Sample, games: number): Comps => {
  const out: Comps = {};
  for (const [k, v] of Object.entries(s.c)) out[k] = v === null || v === undefined || s.games <= 0 ? null : (v / s.games) * games;
  return out;
};

function side(d: CatDef, players: ImpactPlayer[]): { value: N; den: N; missing: string[] } {
  if (players.length === 0) return { value: d.kind === 'count' ? 0 : null, den: null, missing: [] };
  const missing: string[] = [];
  const parts: { p: ImpactPlayer; c: Comps }[] = [];
  for (const p of players) {
    const g = projectedGames(p);
    if (!p.season || p.season.games <= 0 || g === null || !available(d, p.season.c, p.defenseman)) missing.push(p.name);
    else parts.push({ p, c: scale(p.season, g) });
  }
  if (missing.length > 0) return { value: null, den: null, missing };
  if (d.kind === 'count') {
    let sum: N = 0;
    for (const { p, c } of parts) sum = add(sum, d.total!(c, p.defenseman));
    return { value: sum, den: null, missing };
  }
  // Ratio: add the projected components first, then divide.
  const total: Comps = {};
  for (const k of d.needs(false)) {
    let sum: N = 0;
    for (const { c } of parts) sum = add(sum, get(c, k));
    total[k] = sum;
  }
  return { value: d.ratio!(total), den: d.den!(total), missing };
}

/**
 * Projected production of the outgoing and incoming players over the period, category by category (League Settings categories; skater rows only when a skater is
 * involved, goalie rows only when a goalie is). `skaterIds` / `goalieIds` are the user's selected categories.
 */
export function projectedImpact(incoming: ImpactPlayer[], outgoing: ImpactPlayer[], skaterIds: readonly string[], goalieIds: readonly string[]): ProjectedImpact {
  const build = (kind: 'S' | 'G', ids: readonly string[]): ProjectedRow[] => {
    const ins = incoming.filter((p) => p.kind === kind), outs = outgoing.filter((p) => p.kind === kind);
    if (ins.length === 0 && outs.length === 0) return [];
    return defsFor(kind, ids).map((d) => {
      const base = { id: d.id, label: CATEGORY_SHORT[d.id as keyof typeof CATEGORY_SHORT], title: LABELS.get(d.id) ?? d.id, kind: d.kind, lower: d.lower, denLabel: d.denLabel };
      if (d.kind === 'average') return { ...base, out: null, incoming: null, net: null, missing: [] };
      const o = side(d, outs), i = side(d, ins);
      return { ...base, out: o.value, incoming: i.value, net: o.value === null || i.value === null ? null : i.value - o.value, outDen: o.den, inDen: i.den, missing: [...o.missing, ...i.missing] };
    });
  };
  return { skater: build('S', skaterIds), goalie: build('G', goalieIds) };
}

// ----- formatting -----

const MINUS = '−';
const signed = (r: number, text: string) => (r > 0 ? `+${text}` : r < 0 ? `${MINUS}${text}` : text);
export type Tone = 'good' | 'bad' | 'even';

/** `mode` 'rate': a per-game value; 'total': a projected total. */
export function formatValue(id: string, x: number, mode: 'rate' | 'total'): string {
  if (id === 'atoi') {
    const s = Math.round(x);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  if (id === 'svpct') return x.toFixed(3).replace(/^0/, '');
  if (id === 'gaa') return x.toFixed(2);
  const dp = mode === 'rate' ? 2 : 1;
  const r = Number(x.toFixed(dp));
  return id === 'pm' ? signed(r, Math.abs(r).toFixed(dp)) : Math.abs(r) === 0 ? (0).toFixed(dp) : r.toFixed(dp);
}

/** A difference as signed text, and whether it is favorable (a rise, or a fall for fewer-is-better categories), unfavorable or rounds to no change. */
export function formatDelta(id: string, x: number, lower: boolean, mode: 'rate' | 'total'): { text: string; tone: Tone } {
  let r: number, text: string;
  if (id === 'atoi') {
    r = Math.round(x);
    const a = Math.abs(r);
    text = `${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
  } else if (id === 'svpct') {
    r = Number(x.toFixed(3));
    text = Math.abs(r).toFixed(3).replace(/^0/, '');
  } else {
    const dp = id === 'gaa' || mode === 'rate' ? 2 : 1;
    r = Number(x.toFixed(dp));
    text = Math.abs(r).toFixed(dp);
  }
  return { text: signed(r, text), tone: r === 0 ? 'even' : r > 0 !== lower ? 'good' : 'bad' };
}
