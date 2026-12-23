/**
 * Which skater categories are wholly calculated from others (PP-001 corrections, owner request 2026-12-24; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"). Pure.
 *
 * A derived category never takes a manual value: it is the sum of its parts, and follows an edit to any of them. The parts are the finest categories the app has, so no two of them determine
 * another. `derivedStats.test.ts` checks every row against the app's own definitions (`categoryTotal`, tradeImpact.ts): PPA is stored there as PPP - PPG, which is the same relation.
 * Not derived, so editable: every other counting category, hat tricks included (projected from their own rate; an average number of goals does not determine them), and ice time.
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

/** The categories a derived one is the sum of; null when the category is not derived. */
export const derivedParts = (id: string): readonly string[] | null => (Object.hasOwn(DERIVED, id) ? DERIVED[id]! : null);

const EDITABLE = new Set<string>(SKATER_CATEGORIES.map((c) => c.id).filter((id) => !derivedParts(id)));
/** Whether a category takes a manual projection: an independently projected skater category. Never a derived one, never a goalie one. */
export const isEditableCategory = (id: string): boolean => EDITABLE.has(id);

/**
 * One game's value of a derived category after edits to its parts, or undefined when none of them is edited (the original projection stands, exactly as before). The sum of the parts; if a part has
 * no data, the original moved by what the edits changed; if that is unknown too, the original.
 */
export function derivedValue(id: string, original: (id: string) => number | null, edited: (id: string) => number | undefined, defenseman: boolean): number | undefined {
  const parts = id === 'def' && !defenseman ? null : derivedParts(id);
  if (!parts || parts.every((p) => edited(p) === undefined)) return undefined;
  const values = parts.map((p) => edited(p) ?? original(p));
  if (values.every((v) => v !== null)) return values.reduce<number>((t, v) => t + v!, 0);
  const base = original(id);
  if (base === null) return undefined;
  const moves = parts.map((p) => (edited(p) === undefined ? 0 : original(p) === null ? null : edited(p)! - original(p)!));
  return moves.every((v) => v !== null) ? moves.reduce<number>((t, v) => t + v!, base) : undefined;
}
