/**
 * Trade Lab projected production (2026-12-03): how a tested trade changes the user's SKATER production in each League Settings category over the remaining games of the
 * selected period. Pure: players' statistics and games in, numbers out. The view (`src/ui/TradeImpact.tsx`) only loads and formats.
 *
 * Goalies are deliberately excluded (owner decision 2026-12-03): no goalie games, appearances, rates or categories are calculated here.
 *
 * Rates come from the production basis the user picks (productionRate.ts, 2026-12-07): Season, Last Season (both from a Player Rater file's `s` row) or Custom (the last N
 * CALENDAR DAYS ending at the latest complete game night, from the game log), never the last N games. A rate is the basis's total divided by the games the player played in
 * it. A player with no game in the basis has no rate there: unavailable (null), never zero and never another basis's.
 *
 * Projection, per player and per category, independently of every other player:
 *   value = the player's own per-game rate x the player's own REMAINING scheduled games in the period.
 * A side's total is the SUM of its players' values (never an average of rates times a combined game count), and the net is incoming minus outgoing. Games are the NHL
 * schedule only: the user's lineup capacity never reduces them (that is the separate Games in Your Lineup comparison). Games already played never count (`remainingFrom`),
 * and the rate window never changes the games.
 * Every skater category is a counting category (derived ones such as points are computed from their components per player); ATOI is an average with no total. There are no
 * skater ratio categories, so nothing here multiplies a percentage by games.
 * A category a player's data cannot support is null for that player and makes the side's total null ("n/a"), with the other players' lines still shown; never a guess, never 0.
 */
import type { PlayerRaterFile, RaterPeriodKey } from '../data/format.ts';
import { addDays } from './dates.ts';
import { skaterFromRow } from './playerRater.ts';
import type { ISODate } from './types.ts';
import { CATEGORY_SHORT, SKATER_CATEGORIES } from './scoring.ts';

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
/** The Player Rater file's rolling windows a sample can be read from (`rateSample`); Trade Lab's production basis (Season / Last Season / Custom) is chosen in productionRate.ts. */
export type RateWindow = RaterPeriodKey;

export interface ImpactPlayer {
  id: string;
  name: string;
  /** A defenseman (the DEF category). */
  defenseman: boolean;
  /** The player's team games still to be played in the selected period (NHL schedule; completed games are never counted; independent of the user's lineup capacity). */
  scheduled: number;
  /** All of his team's games in the period, played or not (display only; the projection uses `scheduled`). */
  periodGames?: number;
  /** The player's production in the selected rate window; undefined when he played no game in it (or has no row). */
  rate?: Sample;
  /** The values of his remaining games that the user's corrections change, for a category (PP-003); none: every game keeps the rate. */
  edited?: (category: string) => readonly number[];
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
 * A skater's production in one rate window, from the Player Rater file's row for it (`s` season, or `d30` / `d15` / `d7`, the calendar-day windows ending at the latest
 * complete game night). Undefined when he has no row or played no game in the window: the window's rate is then unavailable, never zero.
 */
export function rateSample(file: PlayerRaterFile | undefined, nhlId: number | undefined, window: RateWindow): Sample | undefined {
  if (!file || nhlId === undefined) return undefined;
  const e = file.skaters[`nhl-${nhlId}`];
  const row = e?.[window];
  if (!e || !row || !(row[0] >= 1)) return undefined;
  const n = (x: number | null | undefined): N => (x === undefined ? null : x);
  const t = skaterFromRow(e.pos, row);
  return {
    games: t.gp,
    c: { g: t.g, a: t.a, ppp: t.ppp, ppg: n(t.ppg), shg: n(t.shg), shp: t.shp, sog: t.sog, hit: t.hit, blk: t.blk, pim: t.pim, pm: t.pm, gwg: n(t.gwg), fow: t.fow, fol: n(t.fol), toi: t.toi, hat: n(t.hat) },
  };
}

// ----- categories -----

type Kind = 'count' | 'average';
interface CatDef {
  id: string;
  kind: Kind;
  /** Fewer is better (a decrease is the favorable direction). */
  lower: boolean;
  needs: (defenseman: boolean) => string[];
  /** Counting categories: the total from the components. */
  total?: (c: Comps, defenseman: boolean) => N;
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
const DEFS = new Map(SKATER_DEFS.map((d) => [d.id, d]));
const LABELS = new Map<string, string>(SKATER_CATEGORIES.map((c) => [c.id, c.label]));

const available = (d: CatDef, c: Comps, defenseman: boolean) => d.needs(defenseman).every((k) => c[k] !== null && c[k] !== undefined);

/**
 * A counting category's total from summed components (a window's totals, or the sum of game-log rows), by the same definitions the projection uses (PTS, PPA, SHA, STP*, DEF, HAT, ...).
 * Null when a needed component is missing (never a guess) and for ATOI, an average that has no total. Exported for the Matchup Planner's actual-to-date totals (2026-12-09).
 */
export function categoryTotal(id: string, c: Comps, defenseman: boolean): N {
  const d = DEFS.get(id);
  if (!d || d.kind === 'average' || !available(d, c, defenseman)) return null;
  return d.total!(c, defenseman);
}

/** Whether a skater category is an average (ATOI) and whether fewer is better, by the same definitions as the projection. Undefined for an unknown id. */
export function categoryTraits(id: string): { average: boolean; lower: boolean } | undefined {
  const d = DEFS.get(id);
  return d ? { average: d.kind === 'average', lower: d.lower } : undefined;
}

/** One player's per-game value in a category: a counting category's total / games, or ATOI in seconds. Null when the data does not support it. */
export function perGameValue(id: string, s: Sample | undefined, defenseman: boolean): N {
  const d = DEFS.get(id);
  if (!d || !s || s.games <= 0 || !available(d, s.c, defenseman)) return null;
  if (d.kind === 'average') return get(s.c, 'toi')! / s.games;
  const t = d.total!(s.c, defenseman);
  return t === null ? null : t / s.games;
}

// ----- projection over the selected period -----

/** One player's contribution to a category: his rate, his own remaining games, and their product (null when his data does not support the category). */
export interface PlayerLine {
  id: string;
  name: string;
  /** Per-game rate in the selected window (ATOI: seconds per game). */
  rate: N;
  games: number;
  /** rate x games; null when the rate is unavailable, and always null for ATOI (an average has no total). */
  value: N;
  /** His corrected games: how many, and the sum of their values. The other games keep the rate. For ATOI `rate` is then already the average over all of his games. */
  edited?: { games: number; sum: number };
}
export interface ProjectedRow {
  id: string;
  label: string;
  title: string;
  kind: Kind;
  lower: boolean;
  /** Projected totals: the sum of each side's player values. Null: a player's data does not support it (see `missing`), or ATOI. */
  out: N;
  incoming: N;
  net: N;
  /** Each player's own calculation, in the order given. */
  outLines: PlayerLine[];
  inLines: PlayerLine[];
  /** Names of players whose data does not support this category. */
  missing: string[];
}
export interface ProjectedImpact {
  rows: ProjectedRow[];
  /** Players with no production rate in the selected window (no game in it): their categories are unavailable. */
  noRate: string[];
}

const line = (d: CatDef, p: ImpactPlayer): PlayerLine => {
  const rate = perGameValue(d.id, p.rate, p.defenseman);
  const own = p.edited?.(d.id) ?? [];
  if (own.length > 0) {
    // Corrected games count their own values and the rest keep the rate; without a rate, only a player whose every game is corrected has a value.
    const edited = { games: own.length, sum: own.reduce((t, v) => t + v, 0) };
    const rest = p.scheduled - edited.games;
    const value = rest === 0 ? edited.sum : rate === null ? null : rate * rest + edited.sum;
    return { id: p.id, name: p.name, games: p.scheduled, edited, ...(d.kind === 'average' ? { rate: value === null ? null : value / p.scheduled, value: null } : { rate, value }) };
  }
  return { id: p.id, name: p.name, rate, games: p.scheduled, value: d.kind === 'average' || rate === null ? null : rate * p.scheduled };
};
/** A side's total: the sum of its players' own values, null if any player's is unavailable; nobody on the side is 0. */
const sum = (lines: PlayerLine[]): N => {
  let t: N = 0;
  for (const l of lines) t = add(t, l.value);
  return t;
};

/**
 * Projected production of the outgoing and incoming skaters, category by category (the user's League Settings skater categories, in order). Each player is projected on his
 * own rate and own remaining games; a side is the sum of those.
 */
export function projectedImpact(incoming: ImpactPlayer[], outgoing: ImpactPlayer[], skaterIds: readonly string[]): ProjectedImpact {
  const rows: ProjectedRow[] = [];
  if (incoming.length > 0 || outgoing.length > 0) {
    for (const id of skaterIds) {
      const d = DEFS.get(id);
      if (!d) continue;
      const outLines = outgoing.map((p) => line(d, p)), inLines = incoming.map((p) => line(d, p));
      const base = { id: d.id, label: CATEGORY_SHORT[d.id as keyof typeof CATEGORY_SHORT], title: LABELS.get(d.id) ?? d.id, kind: d.kind, lower: d.lower, outLines, inLines };
      if (d.kind === 'average') {
        rows.push({ ...base, out: null, incoming: null, net: null, missing: [...outLines, ...inLines].filter((l) => l.rate === null).map((l) => l.name) });
        continue;
      }
      const out = sum(outLines), inc = sum(inLines);
      rows.push({ ...base, out, incoming: inc, net: out === null || inc === null ? null : inc - out, missing: [...outLines, ...inLines].filter((l) => l.value === null).map((l) => l.name) });
    }
  }
  const noRate = [...new Set([...incoming, ...outgoing].filter((p) => !p.rate).map((p) => p.name))];
  return { rows, noRate };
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
  const dp = mode === 'rate' ? 2 : 1;
  const r = Number(x.toFixed(dp));
  return id === 'pm' ? signed(r, Math.abs(r).toFixed(dp)) : Math.abs(r) === 0 ? (0).toFixed(dp) : r.toFixed(dp);
}

/** Differences at or below this are floating-point noise (about 1e-15 from summing rate x games), not a real change: they are an exact tie. Far below any digit a user could want to see. */
const TIE_EPSILON = 1e-9;
/** The most decimals a real difference is ever shown with (anything smaller than a billionth is the noise above). */
const MAX_DECIMALS = 9;

/** The decimals needed to show `abs` (> 0) as something other than zero, starting from `dp`: a real difference is never displayed as a zero. */
function visibleDecimals(abs: number, dp: number): number {
  let d = dp;
  while (d < MAX_DECIMALS && Number(abs.toFixed(d)) === 0) d++;
  return d;
}

/**
 * A difference as signed text, and whether it is favorable (a rise, or a fall for fewer-is-better categories), unfavorable or no change at all.
 *
 * Sign, tone and the text all come from the UNROUNDED difference `x`, never from the rounded display (owner requirement 2026-12-22, Confirmed):
 * - A genuine tie (exactly zero, or floating-point noise) shows as an unsigned, neutral "0.0" ("0.00" for a rate, "0:00" for ATOI): never "+0.0" or "−0.0".
 * - A real difference that would round to zero at the usual precision (1 decimal for a total, 2 for a rate, whole seconds for ATOI) is shown with as many extra digits as it takes to be
 *   visibly nonzero ("−0.06", "+0.004", "+0:00.4"), and keeps its sign and its favorable / unfavorable tone.
 */
export function formatDelta(id: string, x: number, lower: boolean, mode: 'rate' | 'total'): { text: string; tone: Tone } {
  const abs = Math.abs(x);
  const dp = mode === 'rate' ? 2 : 1;
  if (!(abs > TIE_EPSILON)) return { text: id === 'atoi' ? '0:00' : (0).toFixed(dp), tone: 'even' };
  let text: string;
  if (id === 'atoi') {
    const whole = Math.round(abs);
    if (whole > 0) text = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
    else {
      // Under half a second: show tenths (and further digits if it takes them) so the difference is not "0:00".
      const d = visibleDecimals(abs, 1);
      text = `0:${abs.toFixed(d).padStart(3 + d, '0')}`;
    }
  } else text = abs.toFixed(visibleDecimals(abs, dp));
  return { text: signed(x, text), tone: x > 0 !== lower ? 'good' : 'bad' };
}

// ----- category comparison summary (2026-12-08) -----

/** One category of the summary: both sides' projected totals and the change, all read from a `ProjectedRow` (no calculation of its own). */
export interface SummaryColumn {
  id: string;
  label: string;
  title: string;
  /** Each side's projected total (null: not available, shown "n/a"). */
  out: N;
  incoming: N;
  /** The change in the user's projected total, `net` (incoming minus outgoing, from the unrounded totals). `tone` is decided from that unrounded change (reversed for fewer-is-better categories); `text` is only its display, signed from the unrounded change, so a small real change shows the extra digits it needs (never "+0.0" or "−0.0") and keeps its color; an exact tie is an unsigned "0.0". Null when a total is n/a. */
  delta: { text: string; tone: Tone } | null;
  /** The side with the better total, decided from the unrounded totals (the same change as `delta.tone`); null only for a genuine tie or when a total is n/a. */
  winner: 'out' | 'in' | null;
}
export interface CategorySummary {
  columns: SummaryColumn[];
  /** Categories the trade improves ('in' wins) / worsens ('out' wins) / leaves unchanged, among the categories with both totals. */
  record: { wins: number; losses: number; ties: number };
}

/**
 * A side's ATOI as one rate: its players' per-game rates weighted by each one's own remaining games (total projected ice time / total projected games), never a sum of rates and never multiplied
 * into a total. One player is his own ATOI. Null when the side has no players or any player has no ATOI (n/a, never a guess). With no remaining games on the side, the plain mean of the rates.
 */
export function packageRate(lines: readonly PlayerLine[]): N {
  if (lines.length === 0 || lines.some((l) => l.rate === null)) return null;
  const games = lines.reduce((t, l) => t + l.games, 0);
  return games > 0 ? lines.reduce((t, l) => t + l.rate! * l.games, 0) / games : lines.reduce((t, l) => t + l.rate!, 0) / lines.length;
}

/**
 * The category comparison of a projected trade, from the existing rows' unrounded totals and net (ATOI, which has no projected total, from its package rate). Winner, tone, record and sign
 * are decided on the unrounded change; rounding (`formatDelta`) only produces the text afterwards.
 */
export function categorySummary(rows: readonly ProjectedRow[]): CategorySummary {
  const columns: SummaryColumn[] = [];
  const record = { wins: 0, losses: 0, ties: 0 };
  for (const r0 of rows) {
    // ATOI is a rate: each side shows its package ATOI (`packageRate`, seconds per game, never a projected total) and the higher one wins, decided like every other category.
    const r = r0.kind === 'average' ? { ...r0, out: packageRate(r0.outLines), incoming: packageRate(r0.inLines) } : r0;
    if (r.kind === 'average') r.net = r.out === null || r.incoming === null ? null : r.incoming - r.out;
    let delta: SummaryColumn['delta'] = null;
    let winner: SummaryColumn['winner'] = null;
    if (r.net !== null) {
      // Sign, tone and text are all decided from the unrounded change (`formatDelta`): a real change too small for the usual precision shows extra digits, never "+0.0" or "−0.0".
      const { text, tone } = formatDelta(r.id, r.net, r.lower, 'total');
      delta = { text, tone };
      winner = tone === 'good' ? 'in' : tone === 'bad' ? 'out' : null;
      if (tone === 'good') record.wins++;
      else if (tone === 'bad') record.losses++;
      else record.ties++;
    }
    columns.push({ id: r.id, label: r.label, title: r.title, out: r.out, incoming: r.incoming, delta, winner });
  }
  return { columns, record };
}
