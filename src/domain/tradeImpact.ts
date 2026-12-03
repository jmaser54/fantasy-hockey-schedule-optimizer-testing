/**
 * Trade Lab category impact (2026-12-03): how a tested trade changes the user's production in each League Settings category over the remaining games of the selected
 * period. Pure: players' statistics and games in, numbers out. The Trade Lab view (`src/ui/TradeImpact.tsx`) only loads and formats.
 *
 * Production rates come from the Player Rater file (the same published totals every other surface uses, nothing new), for one calendar-day rate window the user picks:
 *   Season (`s`), or the last 30 / 15 / 7 CALENDAR DAYS ending at the latest complete game night (`d30`, `d15`, `d7`, the windows behind PR30, PR15 and PR7), never the last N games.
 * A rate is the window's total divided by the games the player actually played in it (the per-game form of the Normalized Player Rater's measurement, which multiplies the same
 * per-game amounts by the period's baseline). A player with no game in the window has no rate there: it is unavailable (null), never zero and never another window's.
 * Everything is kept as raw components (goals, shots against, time on ice ...) so that a category is always computed from its parts: counting categories are totals,
 * percentage and ratio categories (SV%, GAA) come from their numerator and denominator, and ATOI is an average. Nothing is derived from another percentage.
 *
 * Projection:
 *   projected games = the player's REMAINING scheduled games in the period (Games Optimizer schedule; games already played never count, see `remainingFrom`); the rate window
 *   never changes this number. A goalie's are scaled by the share of his team's games he has appeared in this season (an estimate, see `appearanceShare`);
 *   counting category: per-game rate x projected games, summed over the players on a side;
 *   SV% / GAA: the side's projected components added first (saves / shots against, goals against x 3600 / seconds), then divided, never a rate times games;
 *   ATOI: an average with no total, so it is shown per game only.
 * A category a side's data cannot support is null ("n/a" on screen), never a guess and never 0.
 */
import type { GameLogFile, PlayerRaterFile, RaterPeriodKey } from '../data/format.ts';
import { addDays } from './dates.ts';
import { goalieFromRow, skaterFromRow } from './playerRater.ts';
import type { ISODate } from './types.ts';
import { CATEGORY_SHORT, GOALIE_CATEGORIES, SKATER_CATEGORIES } from './scoring.ts';

type N = number | null;
export type Comps = Record<string, N | undefined>;
const get = (c: Comps, k: string): N => c[k] ?? null;
const add = (a: N, b: N): N => (a === null || b === null ? null : a + b);
const sub = (a: N, b: N): N => (a === null || b === null ? null : a - b);

/** A player's production over a window: raw components, and how many games he played in it. */
export interface Sample {
  games: number;
  c: Comps;
}
/** The production-rate window: the whole season, or the last 30 / 15 / 7 calendar days (PR30 / PR15 / PR7). */
export type RateWindow = RaterPeriodKey;
export const RATE_WINDOWS: { id: RateWindow; label: string; days?: number }[] = [
  { id: 'd7', label: '7D', days: 7 },
  { id: 'd15', label: '15D', days: 15 },
  { id: 'd30', label: '30D', days: 30 },
  { id: 's', label: 'Season' },
];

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
  /** The player's production in the selected rate window; undefined when he played no game in it (or has no row). */
  rate?: Sample;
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


/**
 * The player's production in one rate window, from the Player Rater file's row for it (`s` season, or `d30` / `d15` / `d7`, the calendar-day windows ending at the
 * latest complete game night). Undefined when he has no row or played no game in the window: the window's rate is then unavailable, never zero.
 */
export function rateSample(file: PlayerRaterFile | undefined, nhlId: number | undefined, kind: 'S' | 'G', window: RateWindow): Sample | undefined {
  if (!file || nhlId === undefined) return undefined;
  const key = `nhl-${nhlId}`;
  const n = (x: number | null | undefined): N => (x === undefined ? null : x);
  if (kind === 'S') {
    const e = file.skaters[key];
    const row = e?.[window];
    if (!e || !row || !(row[0] >= 1)) return undefined;
    const t = skaterFromRow(e.pos, row);
    return {
      games: t.gp,
      c: { g: t.g, a: t.a, ppp: t.ppp, ppg: n(t.ppg), shg: n(t.shg), shp: t.shp, sog: t.sog, hit: t.hit, blk: t.blk, pim: t.pim, pm: t.pm, gwg: n(t.gwg), fow: t.fow, fol: n(t.fol), toi: t.toi, hat: n(t.hat) },
    };
  }
  const row = file.goalies[key]?.[window];
  if (!row || !(row[0] >= 1)) return undefined;
  const t = goalieFromRow(row);
  return { games: t.gp, c: { gs: n(t.gs), w: t.w, l: n(t.l), otl: n(t.otl), sv: t.sv, sa: t.sa, ga: t.ga, toi: t.toi, so: t.so } };
}

/**
 * Share of his team's games a goalie has appeared in this season: appearances ('p' rows) / team games (every row of the log, one per team game); null without a log.
 * Used only to estimate a goalie's remaining games (remaining team games x this share). An estimate, not a known start schedule.
 */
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

/** The categories (League Settings order) as definitions for a player kind; unknown ids are skipped. */
const defsFor = (kind: 'S' | 'G', ids: readonly string[]) => ids.map((id) => DEFS[kind].get(id)).filter((d): d is CatDef => d !== undefined);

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
  /** A side with a single player: the per-game rate and the projected games it is multiplied by (counting categories), for display. */
  outBasis?: { rate: number; games: number };
  inBasis?: { rate: number; games: number };
  /** Names of players whose data does not support this category (their side is null). */
  missing: string[];
}
export interface ProjectedImpact {
  skater: ProjectedRow[];
  goalie: ProjectedRow[];
  /** Players with no production rate in the selected window (no game in it): their categories are unavailable. */
  noRate: string[];
}

/** A player's projected games: scheduled games, times a goalie's appearance share. Null when a goalie's share is unknown. */
export const projectedGames = (p: ImpactPlayer): N => (p.kind === 'S' ? p.scheduled : p.share === null ? null : p.scheduled * p.share);

const scale = (s: Sample, games: number): Comps => {
  const out: Comps = {};
  for (const [k, v] of Object.entries(s.c)) out[k] = v === null || v === undefined || s.games <= 0 ? null : (v / s.games) * games;
  return out;
};

function side(d: CatDef, players: ImpactPlayer[]): { value: N; den: N; missing: string[]; basis?: { rate: number; games: number } } {
  if (players.length === 0) return { value: d.kind === 'count' ? 0 : null, den: null, missing: [] };
  const missing: string[] = [];
  const parts: { p: ImpactPlayer; c: Comps }[] = [];
  for (const p of players) {
    const g = projectedGames(p);
    if (!p.rate || p.rate.games <= 0 || g === null || !available(d, p.rate.c, p.defenseman)) missing.push(p.name);
    else parts.push({ p, c: scale(p.rate, g) });
  }
  if (missing.length > 0) return { value: null, den: null, missing };
  const only = parts.length === 1 ? parts[0]! : undefined;
  const basis = only && d.kind === 'count' ? (() => { const r = perGameValue(only.p.kind, d.id, only.p.rate, only.p.defenseman); return r === null ? undefined : { rate: r, games: projectedGames(only.p)! }; })() : undefined;
  if (d.kind === 'count') {
    let sum: N = 0;
    for (const { p, c } of parts) sum = add(sum, d.total!(c, p.defenseman));
    return { value: sum, den: null, missing, basis };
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
      return { ...base, out: o.value, incoming: i.value, net: o.value === null || i.value === null ? null : i.value - o.value, outDen: o.den, inDen: i.den, outBasis: o.basis, inBasis: i.basis, missing: [...o.missing, ...i.missing] };
    });
  };
  const noRate = [...new Set([...incoming, ...outgoing].filter((p) => !p.rate).map((p) => p.name))];
  return { skater: build('S', skaterIds), goalie: build('G', goalieIds), noRate };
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
