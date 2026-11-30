import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING, GOALIE_CATEGORIES, INSIGHTS_SKATER_CATEGORIES, isInsightsCategory, loadScoring, SKATER_CATEGORIES } from './scoring.ts';

describe('scoring categories (2026-11-29: STP, DEF, ATOI added)', () => {
  it('keeps settings saved before the new categories: same selection, still confirmed, new ones unselected', () => {
    const saved = { skater: ['g', 'a', 'pts', 'ppp', 'sog', 'hit'], goalie: ['w', 'svpct'], confirmed: true };
    expect(loadScoring(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
  it('saves and loads the new categories, in League Settings order', () => {
    const s = loadScoring({ skater: ['atoi', 'g', 'def', 'stp'], goalie: ['gaa', 'w'], confirmed: true });
    expect(s).toEqual({ skater: ['g', 'stp', 'def', 'atoi'], goalie: ['w', 'gaa'], confirmed: true });
  });
  it('the owner league validates as-is (G, A, PTS, STP, DEF, ATOI, PIM, HIT, SOG, FOW; GAA, SV%, W, SV)', () => {
    const s = loadScoring({ skater: ['g', 'a', 'pts', 'stp', 'def', 'atoi', 'pim', 'hit', 'sog', 'fow'], goalie: ['gaa', 'svpct', 'w', 'sv'], confirmed: true });
    expect(s.confirmed).toBe(true);
    expect(s.skater).toHaveLength(10);
  });
  it('every ESPN category added on 2026-11-29 saves and loads', () => {
    const all = { skater: SKATER_CATEGORIES.map((c) => c.id), goalie: ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'], confirmed: true };
    expect(loadScoring(JSON.parse(JSON.stringify(all)))).toEqual(all);
  });
  it('new users get the recommended 7 skater and 4 goalie categories (unconfirmed); Insights models only its own subset', () => {
    expect(DEFAULT_SCORING.skater).toEqual(['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk']);
    expect(DEFAULT_SCORING.goalie).toEqual(['w', 'svpct', 'gaa', 'so']);
    expect(DEFAULT_SCORING.skater.length + DEFAULT_SCORING.goalie.length).toBe(11);
    expect(DEFAULT_SCORING.skater.every((c) => SKATER_CATEGORIES.some((x) => x.id === c))).toBe(true);
    expect(DEFAULT_SCORING.goalie.every((c) => GOALIE_CATEGORIES.some((x) => x.id === c))).toBe(true);
    expect(DEFAULT_SCORING.confirmed).toBe(false);
    expect(DEFAULT_SCORING.skater.every((c) => isInsightsCategory(c))).toBe(true);
    expect(SKATER_CATEGORIES.filter((c) => isInsightsCategory(c.id)).map((c) => c.id).sort()).toEqual(INSIGHTS_SKATER_CATEGORIES.map((c) => c.id).sort());
    expect(['stp', 'def', 'atoi'].some((c) => isInsightsCategory(c as never))).toBe(false);
  });
  it('the default labels are the existing category labels, with no duplicates', () => {
    const label = (list: readonly { id: string; label: string }[], id: string) => list.find((c) => c.id === id)!.label;
    expect(DEFAULT_SCORING.skater.map((c) => label(SKATER_CATEGORIES, c))).toEqual(['Goals', 'Assists', 'Power-play points', 'Short-handed points', 'Shots on goal', 'Hits', 'Blocked shots']);
    expect(DEFAULT_SCORING.goalie.map((c) => label(GOALIE_CATEGORIES, c))).toEqual(['Wins', 'Save percentage', 'Goals-against average', 'Shutouts']);
    expect(new Set(DEFAULT_SCORING.skater).size).toBe(7);
    expect(new Set(DEFAULT_SCORING.goalie).size).toBe(4);
  });
  it('saved scoring is never replaced by the new defaults: the old 14/5 selection, confirmed or not, loads exactly as saved', () => {
    const OLD_SKATER = ['g', 'a', 'pts', 'ppp', 'shp', 'stp', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'atoi'];
    const OLD_GOALIE = ['w', 'sv', 'svpct', 'gaa', 'so'];
    for (const confirmed of [true, false]) {
      expect(loadScoring({ skater: OLD_SKATER, goalie: OLD_GOALIE, confirmed })).toEqual({ skater: OLD_SKATER, goalie: OLD_GOALIE, confirmed });
    }
    expect(loadScoring({ skater: ['g'], goalie: [], confirmed: true })).toEqual({ skater: ['g'], goalie: [], confirmed: true });
  });
  it('unknown ids are dropped and unconfirm the settings (unchanged rule)', () => {
    expect(loadScoring({ skater: ['g', 'xyz'], goalie: [], confirmed: true })).toEqual({ skater: ['g'], goalie: [], confirmed: false });
  });
});
