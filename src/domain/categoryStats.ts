/**
 * League Settings category columns (2026-12-01): the numbers behind the scoring categories that the published skater stats don't
 * carry as columns (PPG, PPA, SHG, SHA, STPG, STPA, STP, GWG, HAT, DEF, FOL). Derived with the same definitions the Player Rater
 * uses (`SKATER_VALUE` in playerRater.ts), so a column and the rating always count the same thing. A number that can't be known
 * is null, never a guess: completed seasons' files don't have power-play / short-handed goals, game-winners or faceoff losses,
 * and hat tricks exist only in the Player Rater totals (current season).
 */
import type { SkaterStatLine } from '../data/format.ts';

/** Hat tricks by NHL id (the season totals of player-rater.json), or undefined when there is no Player Rater data. */
export type HatTricks = (nhlId: number) => number | null | undefined;

const sub = (a: number | null | undefined, b: number | null | undefined): number | null => (a === null || a === undefined || b === null || b === undefined ? null : a - b);
const add = (a: number | null | undefined, b: number | null | undefined): number | null => (a === null || a === undefined || b === null || b === undefined ? null : a + b);

/** One skater's line with the category columns filled in. The published fields are untouched. */
export function withCategoryStat(s: SkaterStatLine, hat?: HatTricks): SkaterStatLine {
  const ppAssists = sub(s.ppPoints, s.ppGoals);
  const shAssists = sub(s.shPoints, s.shGoals);
  const hatTricks = hat?.(s.nhlId);
  return {
    ...s,
    ppAssists,
    shAssists,
    stGoals: add(s.ppGoals, s.shGoals),
    stAssists: add(ppAssists, shAssists),
    stPoints: s.ppPoints + s.shPoints,
    defPoints: s.position === 'D' ? s.points : 0, // forwards count 0, as in the Player Rater
    hatTricks: hatTricks === undefined ? null : hatTricks,
  };
}

export const withCategoryStats = (skaters: readonly SkaterStatLine[], hat?: HatTricks): SkaterStatLine[] => skaters.map((s) => withCategoryStat(s, hat));
