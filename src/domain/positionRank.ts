/**
 * POS RK (position rank, 2026-12-02; docs/PROJECT_SOURCE_OF_TRUTH.md §M): where a player stands among the players at the same position, by the
 * existing Player Rater value. It is a display metric, not a valuation: nothing here changes a rating.
 *
 * - Ranking basis: the Player Rater value of the period (the regular rating; season "pr" by default), computed with the user's own League Settings
 *   categories, exactly as the PR column shows it.
 * - Population: every rated player in the Player Rater file who has position eligibility (never the rows of a table, a search, the roster or the pins).
 *   Skaters are ranked at C, LW, RW and D, goalies at G; a goalie is never ranked with skaters.
 * - Eligibility: the player directory's fantasy positions (ESPN's). A multi-position player is ranked at each position he is eligible for, against
 *   everyone eligible there. The rank shown for him is the one at his ESPN default position when he has one, otherwise his best rank (then C, LW, RW, D order);
 *   all of his ranks are available.
 * - Ties: players with the same rating share a rank (1, 2, 2, 4).
 * - A player with no rating (no games in the period) or no usable eligibility gets no rank and is not counted: a rank is never made up.
 */
import type { Position } from './types.ts';

export type RankPosition = Position;
const SKATER_POSITIONS: readonly RankPosition[] = ['C', 'LW', 'RW', 'D'];
const ORDER: readonly RankPosition[] = ['C', 'LW', 'RW', 'D', 'G'];
/** Ratings closer than this are the same rating (floating-point noise only). */
const EPS = 1e-9;

export interface PosRankEntry {
  pos: RankPosition;
  /** 1 is the best; players with the same rating share a rank. */
  rank: number;
  /** Rated players at that position. */
  of: number;
}
export interface PositionRank {
  /** The rank shown for the player: at his ESPN default position when known, else his best. */
  primary: PosRankEntry;
  /** Every position he is ranked at, in C, LW, RW, D, G order. */
  all: PosRankEntry[];
}
export interface RankInput {
  id: string;
  kind: 'skater' | 'goalie';
  /** Fantasy-eligible positions (the player directory). */
  positions: readonly RankPosition[];
  /** ESPN's default position, when known (the position his rank is shown at). */
  defaultPosition?: RankPosition;
  /** The rating to rank by; null / undefined / non-finite: not rated. */
  value: number | null | undefined;
}

const rankedPositions = (i: RankInput): RankPosition[] => (i.kind === 'goalie' ? (i.positions.includes('G') ? ['G'] : []) : ORDER.filter((p) => SKATER_POSITIONS.includes(p) && i.positions.includes(p)));

/** Ranks for every input that has a rating and a ranked position, keyed by id. */
export function positionRanks(inputs: readonly RankInput[]): Map<string, PositionRank> {
  const pools = new Map<RankPosition, { id: string; v: number }[]>();
  for (const i of inputs) {
    if (typeof i.value !== 'number' || !Number.isFinite(i.value)) continue;
    for (const pos of rankedPositions(i)) (pools.get(pos) ?? pools.set(pos, []).get(pos)!).push({ id: i.id, v: i.value });
  }
  const ranks = new Map<RankPosition, Map<string, PosRankEntry>>();
  for (const [pos, pool] of pools) {
    const sorted = [...pool].sort((a, b) => b.v - a.v || (a.id < b.id ? -1 : 1));
    const m = new Map<string, PosRankEntry>();
    let rank = 0;
    sorted.forEach((x, k) => {
      if (k === 0 || Math.abs(sorted[k - 1]!.v - x.v) > EPS) rank = k + 1;
      m.set(x.id, { pos, rank, of: sorted.length });
    });
    ranks.set(pos, m);
  }
  const out = new Map<string, PositionRank>();
  for (const i of inputs) {
    const all = rankedPositions(i).flatMap((pos) => {
      const e = ranks.get(pos)?.get(i.id);
      return e ? [e] : [];
    });
    if (all.length === 0) continue;
    const dflt = i.defaultPosition ? all.find((e) => e.pos === i.defaultPosition) : undefined;
    const best = all.reduce((a, b) => (b.rank < a.rank ? b : a));
    out.set(i.id, { primary: dflt ?? best, all });
  }
  return out;
}

/** "C4", "LW12", "G2": the position and the rank at it. */
export const formatPosRank = (e: PosRankEntry): string => `${e.pos}${e.rank}`;

/** The entry to show: the one at `pos` when the player is ranked there (a position filter), else his primary. */
export const posRankAt = (r: PositionRank | undefined, pos?: RankPosition): PosRankEntry | undefined => (r ? (pos ? r.all.find((e) => e.pos === pos) : undefined) ?? r.primary : undefined);

/**
 * POS RK cell (2026-12-02): one rank per position, in the order the positions are listed next to the player's name ("C, LW" with ranks 10 and 11 shows 10, 11).
 * A listed position the player is not ranked at (no population there) is null, so the line always has one slot per position.
 */
export const ranksInOrder = (r: PositionRank | undefined, positions: readonly RankPosition[]): (number | null)[] => positions.map((p) => r?.all.find((e) => e.pos === p)?.rank ?? null);

/**
 * The rank POS RK sorts by: the rank at the position a table is filtered to, else at the first position listed next to the name. null: no rank there (sorted last).
 */
export function sortRank(r: PositionRank, positions: readonly RankPosition[], filterPos?: RankPosition): number | null {
  const pos = filterPos ?? positions[0];
  return pos ? (r.all.find((e) => e.pos === pos)?.rank ?? null) : null;
}

/** A short explanation for the cell's tooltip: every rank the player has, and how many rated players each is out of. */
export function describePosRank(r: PositionRank, norm?: PositionRank): string {
  const line = (x: PositionRank) => x.all.map((e) => `${e.pos} ${e.rank} of ${e.of}`).join(' · ');
  return `Position rank by the season Player Rater (your League Settings categories): ${line(r)}${norm ? `. Normalized position rank, beneath: ${line(norm)}` : ''}`;
}
