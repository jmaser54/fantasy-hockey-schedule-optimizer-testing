import { describe, expect, it } from 'vitest';
import { derivedParts, derivedValue, isEditableCategory } from './derivedStats.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES } from './scoring.ts';
import { categoryTotal } from './tradeImpact.ts';

// The derived list must be the app's own category definitions, not a second opinion: each derived category equals the sum of its parts for any components.
const comps = { g: 7, a: 11, ppp: 9, ppg: 4, shg: 2, shp: 5, sog: 60, hit: 13, blk: 17, pim: 8, pm: -3, gwg: 1, fow: 40, fol: 38, toi: 9000, hat: 1 };
const total = (id: string, d = true) => categoryTotal(id, comps, d);

describe('derived categories', () => {
  it('are exactly the points and special-teams totals; every one is the sum of its editable parts by the app\'s own definitions', () => {
    const derived = SKATER_CATEGORIES.map((c) => c.id).filter((id) => derivedParts(id));
    expect(derived).toEqual(['pts', 'ppp', 'shp', 'stpg', 'stpa', 'stp', 'def']);
    for (const id of derived) {
      expect(derivedParts(id)!.every(isEditableCategory)).toBe(true);
      expect(derivedParts(id)!.reduce((t, p) => t + total(p)!, 0)).toBe(total(id));
    }
    expect(total('def', false)).toBe(0);
  });
  it('no other category follows from the ones left editable: changing one component moves only that category among them', () => {
    // PPA / SHA are stored as PPP - PPG / SHP - SHG, so an assist-only change is a change of the stored total.
    const move: Record<string, object> = { g: { g: 8 }, a: { a: 12 }, ppg: { ppg: 5, ppp: 10 }, ppa: { ppp: 10 }, shg: { shg: 3, shp: 6 }, sha: { shp: 6 }, gwg: { gwg: 2 }, hat: { hat: 2 }, sog: { sog: 61 }, hit: { hit: 14 }, blk: { blk: 18 }, pim: { pim: 9 }, pm: { pm: -2 }, fow: { fow: 41 }, fol: { fol: 39 } };
    const editable = SKATER_CATEGORIES.map((c) => c.id).filter((id) => isEditableCategory(id) && id !== 'atoi');
    expect(Object.keys(move).sort()).toEqual([...editable].sort());
    for (const id of editable) expect(editable.filter((x) => categoryTotal(x, { ...comps, ...move[id] }, true) !== total(x))).toEqual([id]);
  });
  it('goalie categories and unknown ids are never editable', () => {
    expect([...GOALIE_CATEGORIES.map((c) => c.id as string), 'toString', ''].filter(isEditableCategory)).toEqual([]);
  });
  it('follow an edited part; without one the original stands; missing data is never read as zero', () => {
    const orig = (m: Record<string, number | null>) => (id: string) => m[id] ?? null;
    const edit = (m: Record<string, number>) => (id: string) => m[id];
    expect(derivedValue('pts', orig({ g: 0.5, a: 1, pts: 1.5 }), edit({}), false)).toBeUndefined();
    expect(derivedValue('pts', orig({ g: 0.5, a: 1, pts: 1.5 }), edit({ g: 2 }), false)).toBe(3);
    expect(derivedValue('ppp', orig({ ppg: null, ppa: null, ppp: 1 }), edit({ ppg: 2 }), false)).toBeUndefined();
    expect(derivedValue('stp', orig({ ppg: 0.25, ppa: 0.5, shg: null, sha: null, stp: 1 }), edit({ ppg: 1.25 }), false)).toBe(2);
    expect(derivedValue('def', orig({ g: 0.5, a: 1, def: 0 }), edit({ g: 2 }), false)).toBeUndefined(); // a forward's DEF stays 0
    expect(derivedValue('def', orig({ g: 0.5, a: 1, def: 1.5 }), edit({ g: 2 }), true)).toBe(3);
  });
});
