/**
 * The statistical model behind manual projection edits (PP-001; owner decisions 2026-12-23; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"). Pure.
 *
 * Source facts: every goal is exactly one of even-strength, power-play or short-handed (the NHL's evGoals + ppGoals + shGoals = goals; empty-net and penalty-shot goals are inside those three), and
 * so is every assist (evPoints + ppPoints + shPoints = points). Even strength is therefore exactly total - PP - SH, never an estimate.
 *
 * The league's scored categories decide what is an input (`editPlan`):
 *  - Goals (and, separately, Assists) is an input itself when no category that needs its special-teams parts is scored.
 *  - Otherwise its even-strength, power-play and short-handed parts are the inputs and the total is calculated. An aggregate and its parts are never inputs together.
 *  - Only an input that some scored category is calculated from is offered. PTS, PPP, SHP, STPG, STPA, STP and DEF are always calculated.
 *  - Game-winning goals and hat tricks (games with three or more goals) are inputs capped by the game's Goals: an average does not determine them, so these are bounds, never a prediction.
 * Every other category is independent. `derivedStats.test.ts` checks the relations against the app's own definitions (`categoryTotal`, tradeImpact.ts).
 */
import { SKATER_CATEGORIES } from './scoring.ts';

const DERIVED: Readonly<Record<string, readonly string[]>> = {
  pts: ['g', 'a'],
  ppp: ['ppg', 'ppa'],
  shp: ['shg', 'sha'],
  stpg: ['ppg', 'shg'],
  stpa: ['ppa', 'sha'],
  stp: ['ppg', 'ppa', 'shg', 'sha'],
  def: ['g', 'a'], // a defenseman's points; always 0 for a forward
};
/** Goals and Assists by game situation. EVG and EVA exist only here: they are not league categories. */
export const SPLIT: Readonly<Record<string, readonly string[]>> = { g: ['evg', 'ppg', 'shg'], a: ['eva', 'ppa', 'sha'] };
const PARTS = [...SPLIT.g!, ...SPLIT.a!];

/** The categories one is always the sum of; null when it can be an input. */
export const derivedParts = (id: string): readonly string[] | null => (Object.hasOwn(DERIVED, id) ? DERIVED[id]! : null);
/** What a calculated statistic is the sum of, Goals and Assists included. */
export const partsOf = (id: string): readonly string[] | null => derivedParts(id) ?? (Object.hasOwn(SPLIT, id) ? SPLIT[id]! : null);

const EDITABLE = new Set<string>([...SKATER_CATEGORIES.map((c) => c.id).filter((id) => !derivedParts(id)), 'evg', 'eva']);
/** Whether a statistic can ever hold a manual projection (in some league). Never an always-derived one, never a goalie one. */
export const isEditableCategory = (id: string): boolean => EDITABLE.has(id);

export interface EditPlan {
  /** The statistics that take a manual value in this league. */
  inputs: ReadonlySet<string>;
  /** Whether Goals / Assists are calculated from their parts. */
  split: { g: boolean; a: boolean };
  /** The statistics to show, in order: the situational parts, any other input the league does not score, then the scored categories. */
  shown: readonly string[];
}

/** What can be edited in a league that scores these skater categories. A forward's DEF is always 0, so it asks for no input. */
export function editPlan(scored: readonly string[], defenseman: boolean): EditPlan {
  const counted = scored.filter((id) => id !== 'def' || defenseman);
  const needs = (total: 'g' | 'a') => counted.some((id) => [id, ...(derivedParts(id) ?? [])].some((p) => SPLIT[total]!.includes(p)));
  const split = { g: needs('g'), a: needs('a') };
  const inputs = new Set<string>();
  const add = (id: string): void => {
    const parts = id === 'g' || id === 'a' ? (split[id] ? SPLIT[id]! : null) : derivedParts(id);
    if (parts) parts.forEach(add);
    else if (isEditableCategory(id)) inputs.add(id);
  };
  counted.forEach(add);
  return { inputs, split, shown: [...new Set([...PARTS.filter((p) => inputs.has(p)), ...['g', 'a'].filter((p) => inputs.has(p) && !scored.includes(p)), ...scored])] };
}

/**
 * One game's value of a calculated statistic after changes to its parts, or undefined when none of them changed (the original projection stands, exactly as before). The sum of the parts; if a part has
 * no data, the original moved by what the edits changed; if that is unknown too, the original.
 */
export function derivedValue(id: string, original: (id: string) => number | null, edited: (id: string) => number | undefined, defenseman: boolean): number | undefined {
  const parts = id === 'def' && !defenseman ? null : partsOf(id);
  if (!parts || parts.every((p) => edited(p) === undefined)) return undefined;
  const values = parts.map((p) => edited(p) ?? original(p));
  if (values.every((v) => v !== null)) return values.reduce<number>((t, v) => t + v!, 0);
  const base = original(id);
  if (base === null) return undefined;
  const moves = parts.map((p) => (edited(p) === undefined ? 0 : original(p) === null ? null : edited(p)! - original(p)!));
  return moves.every((v) => v !== null) ? moves.reduce<number>((t, v) => t + v!, base) : undefined;
}

/** Below this, a difference is floating-point noise, not a value. */
export const EPS = 1e-9;

/** The statistics capped by a game's Goals: at most one a game each, and a hat trick takes three goals. */
export const GOAL_CAPPED = ['gwg', 'hat'] as const;
/** The most a capped statistic can be in one game with these projected Goals (unknown: the one-a-game bound alone). Undefined for a statistic without a cap. */
export function goalCap(id: string, goals: number | null): number | undefined {
  if (id !== 'gwg' && id !== 'hat') return undefined;
  return goals === null ? 1 : Math.min(1, id === 'hat' ? goals / 3 : goals);
}

/** Even-strength value of a total: exact when all three are known, else null (never a guess). */
export function evenStrength(total: number | null, pp: number | null, sh: number | null): number | null {
  if (total === null || pp === null || sh === null) return null;
  const v = total - pp - sh;
  return v < -EPS ? null : v < EPS ? 0 : v;
}

/**
 * One game's value of any statistic with the user's edits applied, or undefined when they do not change it. `original` is the unedited projection (EVG / EVA included); `edited` the stored value.
 * A stored value counts when it belongs to the league's model: Goals (Assists) itself, or its parts, never both. That includes a part the league does not show (EVG in a league that scores only PPP):
 * the total behind the GWG / HAT limits is always the sum of the parts as edited.
 */
export function gameValue(id: string, plan: EditPlan, original: (id: string) => number | null, edited: (id: string) => number | undefined, defenseman: boolean): number | undefined {
  const split = id === 'g' || id === 'a' ? plan.split[id] : false;
  if (split || derivedParts(id)) return derivedValue(id, original, (p) => gameValue(p, plan, original, edited, defenseman), defenseman);
  const outside = (!plan.split.g && SPLIT.g!.includes(id)) || (!plan.split.a && SPLIT.a!.includes(id));
  const own = outside ? undefined : edited(id);
  if (id !== 'gwg' && id !== 'hat') return own;
  const goals = gameValue('g', plan, original, edited, defenseman);
  const v = own ?? original(id);
  if ((own === undefined && goals === undefined) || v === null) return own;
  const cap = goalCap(id, goals ?? original('g'))!;
  return v > cap + EPS ? cap : own;
}
