import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING, INSIGHTS_SKATER_CATEGORIES, isInsightsCategory, loadScoring, SKATER_CATEGORIES } from './scoring.ts';

describe('scoring categories (2026-11-29: STP, DEF, ATOI added)', () => {
  it('keeps settings saved before the new categories: same selection, still confirmed, new ones unselected', () => {
    const saved = { skater: ['g', 'a', 'pts', 'ppp', 'sog', 'hit'], goalie: ['w', 'svpct'], confirmed: true };
    expect(loadScoring(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
  it('saves and loads the new categories, in League Settings order', () => {
    const s = loadScoring({ skater: ['atoi', 'g', 'def', 'stp'], goalie: ['gaa', 'w'], confirmed: true });
    expect(s).toEqual({ skater: ['g', 'stp', 'def', 'atoi'], goalie: ['w', 'gaa'], confirmed: true });
  });
  it('the owner league validates as-is (G, A, PTS, STP, DEF, ATOI, PIM, HIT, SOG; GAA, SV%, W, SV)', () => {
    const s = loadScoring({ skater: ['g', 'a', 'pts', 'stp', 'def', 'atoi', 'pim', 'hit', 'sog'], goalie: ['gaa', 'svpct', 'w', 'sv'], confirmed: true });
    expect(s.confirmed).toBe(true);
    expect(s.skater).toHaveLength(9);
  });
  it('new users get every category preselected (unconfirmed); Insights models only its own subset', () => {
    expect(DEFAULT_SCORING.skater).toEqual(SKATER_CATEGORIES.map((c) => c.id));
    expect(DEFAULT_SCORING.confirmed).toBe(false);
    expect(SKATER_CATEGORIES.filter((c) => isInsightsCategory(c.id)).map((c) => c.id).sort()).toEqual(INSIGHTS_SKATER_CATEGORIES.map((c) => c.id).sort());
    expect(['stp', 'def', 'atoi'].some((c) => isInsightsCategory(c as never))).toBe(false);
  });
  it('unknown ids are dropped and unconfirm the settings (unchanged rule)', () => {
    expect(loadScoring({ skater: ['g', 'xyz'], goalie: [], confirmed: true })).toEqual({ skater: ['g'], goalie: [], confirmed: false });
  });
});
