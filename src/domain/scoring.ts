/**
 * Scoring categories (owner decisions 2026-11-27): separate skater and goalie categories, supported
 * categories only, all preselected, and the user must confirm them (League Settings shows the amber mark
 * until then). No weights or points scoring. Used by the Player Rater (all of them) and Custom Insights
 * (the categories Insights models; 2026-11-29: STP, DEF and ATOI are Player Rater only for now).
 */

/** The skater categories Custom Insights models (its valuation keys). */
export const INSIGHTS_SKATER_CATEGORIES = [
  { id: 'g', label: 'Goals' },
  { id: 'a', label: 'Assists' },
  { id: 'pts', label: 'Points' },
  { id: 'ppp', label: 'Power-play points' },
  { id: 'shp', label: 'Short-handed points' },
  { id: 'sog', label: 'Shots on goal' },
  { id: 'hit', label: 'Hits' },
  { id: 'blk', label: 'Blocked shots' },
  { id: 'pim', label: 'Penalty minutes' },
  { id: 'pm', label: 'Plus/minus' },
  { id: 'fow', label: 'Faceoffs won' },
] as const;
/** Every selectable skater category, in League Settings order (2026-11-29: STP, DEF, ATOI added). */
export const SKATER_CATEGORIES = [
  { id: 'g', label: 'Goals' },
  { id: 'a', label: 'Assists' },
  { id: 'pts', label: 'Points' },
  { id: 'ppp', label: 'Power-play points' },
  { id: 'shp', label: 'Short-handed points' },
  { id: 'stp', label: 'Special teams points (PPP + SHP)' },
  { id: 'def', label: 'Defensemen points' },
  { id: 'sog', label: 'Shots on goal' },
  { id: 'hit', label: 'Hits' },
  { id: 'blk', label: 'Blocked shots' },
  { id: 'pim', label: 'Penalty minutes' },
  { id: 'pm', label: 'Plus/minus' },
  { id: 'fow', label: 'Faceoffs won' },
  { id: 'atoi', label: 'Average time on ice' },
] as const;
export const GOALIE_CATEGORIES = [
  { id: 'w', label: 'Wins' },
  { id: 'sv', label: 'Saves' },
  { id: 'svpct', label: 'Save percentage' },
  { id: 'gaa', label: 'Goals-against average' },
  { id: 'so', label: 'Shutouts' },
] as const;

/** A category Custom Insights models. */
export type SkaterCategory = (typeof INSIGHTS_SKATER_CATEGORIES)[number]['id'];
/** Any selectable skater category. */
export type ScoringSkaterCategory = (typeof SKATER_CATEGORIES)[number]['id'];
const INSIGHTS_IDS = new Set<string>(INSIGHTS_SKATER_CATEGORIES.map((c) => c.id));
export const isInsightsCategory = (c: ScoringSkaterCategory): c is SkaterCategory => INSIGHTS_IDS.has(c);
export type GoalieCategory = (typeof GOALIE_CATEGORIES)[number]['id'];

export interface ScoringSettings {
  skater: ScoringSkaterCategory[];
  goalie: GoalieCategory[];
  /** The user reviewed and saved these categories. Until then League Settings is incomplete. */
  confirmed: boolean;
}

/** Everything preselected and not yet confirmed (new and existing users alike). */
export const DEFAULT_SCORING: ScoringSettings = {
  skater: SKATER_CATEGORIES.map((c) => c.id),
  goalie: GOALIE_CATEGORIES.map((c) => c.id),
  confirmed: false,
};

const SKATER_IDS = new Set<string>(SKATER_CATEGORIES.map((c) => c.id));
const GOALIE_IDS = new Set<string>(GOALIE_CATEGORIES.map((c) => c.id));

/**
 * Saved scoring, tolerant: unknown categories are dropped; anything malformed is the unconfirmed default.
 * Categories added later (STP, DEF, ATOI) start unselected for saved settings, which stay confirmed.
 */
export function loadScoring(v: unknown): ScoringSettings {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return structuredClone(DEFAULT_SCORING);
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.skater) || !Array.isArray(o.goalie)) return structuredClone(DEFAULT_SCORING);
  const skater = SKATER_CATEGORIES.map((c) => c.id).filter((id) => (o.skater as unknown[]).includes(id));
  const goalie = GOALIE_CATEGORIES.map((c) => c.id).filter((id) => (o.goalie as unknown[]).includes(id));
  const clean = (o.skater as unknown[]).every((x) => SKATER_IDS.has(x as string)) && (o.goalie as unknown[]).every((x) => GOALIE_IDS.has(x as string));
  return { skater, goalie, confirmed: o.confirmed === true && clean && skater.length > 0 };
}

/** Scoring is complete when confirmed with at least one skater category. */
export const isScoringComplete = (s: ScoringSettings): boolean => s.confirmed && s.skater.length > 0;
