/**
 * Scoring categories (owner decisions 2026-11-27): separate skater and goalie categories, supported
 * categories only, preselected, and the user must confirm them: League Settings shows the amber mark until then, so player
 * evaluation reflects the user's league rather than the unconfirmed defaults. No weights or points scoring. Used by the Stats
 * Normalizer, Player Rankings and Player Rater (all categories). The Insights Engine, not currently shipped, models only the
 * 11 in INSIGHTS_SKATER_CATEGORIES.
 */

/** The skater categories the Insights Engine models (its valuation keys); not used by the current UI. */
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
/**
 * Every selectable skater category, in League Settings order (2026-11-29: ESPN's full category set that our
 * data supports; all are native ESPN categories). `lower`: fewer is better (scored on the negative).
 */
export const SKATER_CATEGORIES = [
  { id: 'g', label: 'Goals' },
  { id: 'a', label: 'Assists' },
  { id: 'pts', label: 'Points' },
  { id: 'ppg', label: 'Power-play goals' },
  { id: 'ppa', label: 'Power-play assists' },
  { id: 'ppp', label: 'Power-play points' },
  { id: 'shg', label: 'Short-handed goals' },
  { id: 'sha', label: 'Short-handed assists' },
  { id: 'shp', label: 'Short-handed points' },
  { id: 'stpg', label: 'Special teams goals (PPG + SHG)' },
  { id: 'stpa', label: 'Special teams assists (PPA + SHA)' },
  { id: 'stp', label: 'Special teams points (PPP + SHP)' },
  { id: 'gwg', label: 'Game-winning goals' },
  { id: 'hat', label: 'Hat tricks' },
  { id: 'def', label: 'Defensemen points' },
  { id: 'sog', label: 'Shots on goal' },
  { id: 'hit', label: 'Hits' },
  { id: 'blk', label: 'Blocked shots' },
  { id: 'pim', label: 'Penalty minutes' },
  { id: 'pm', label: 'Plus/minus' },
  { id: 'fow', label: 'Faceoffs won' },
  { id: 'fol', label: 'Faceoffs lost', lower: true },
  { id: 'atoi', label: 'Average time on ice' },
] as const;
export const GOALIE_CATEGORIES = [
  { id: 'gs', label: 'Games started' },
  { id: 'w', label: 'Wins' },
  { id: 'l', label: 'Losses', lower: true },
  { id: 'otl', label: 'Overtime losses', lower: true },
  { id: 'sv', label: 'Saves' },
  { id: 'ga', label: 'Goals against', lower: true },
  { id: 'svpct', label: 'Save percentage' },
  { id: 'gaa', label: 'Goals-against average' },
  { id: 'so', label: 'Shutouts' },
] as const;
/** Short names, as the rater columns and ESPN show them. */
export const CATEGORY_SHORT: Record<ScoringSkaterCategory | GoalieCategory, string> = {
  g: 'G', a: 'A', pts: 'PTS', ppg: 'PPG', ppa: 'PPA', ppp: 'PPP', shg: 'SHG', sha: 'SHA', shp: 'SHP', stpg: 'STPG', stpa: 'STPA', stp: 'STP', gwg: 'GWG', hat: 'HAT', def: 'DEF',
  sog: 'SOG', hit: 'HIT', blk: 'BLK', pim: 'PIM', pm: '+/-', fow: 'FOW', fol: 'FOL', atoi: 'ATOI',
  gs: 'GS', w: 'W', l: 'L', otl: 'OTL', sv: 'SV', ga: 'GA', svpct: 'SV%', gaa: 'GAA', so: 'SO',
};
/**
 * Categories preselected for new users (owner decision 2026-11-30): Playoff Planner's own recommended starting set,
 * 7 skater and 4 goalie categories. Not ESPN's official defaults. Everything else is opt-in. Settings a user has
 * already saved are never changed (`loadScoring` returns them as saved).
 */
const DEFAULT_SKATER = ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'] as const;
const DEFAULT_GOALIE = ['w', 'svpct', 'gaa', 'so'] as const; // League Settings order, so a save and reload keeps them as they are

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

/** The recommended starting categories, preselected and not yet confirmed (for anyone with no saved scoring). */
export const DEFAULT_SCORING: ScoringSettings = {
  skater: [...DEFAULT_SKATER],
  goalie: [...DEFAULT_GOALIE],
  confirmed: false,
};

const SKATER_IDS = new Set<string>(SKATER_CATEGORIES.map((c) => c.id));
const GOALIE_IDS = new Set<string>(GOALIE_CATEGORIES.map((c) => c.id));

/**
 * Saved scoring, tolerant: unknown categories are dropped; anything malformed is the unconfirmed default.
 * Categories added later (2026-11-29) start unselected for saved settings, which stay confirmed.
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
