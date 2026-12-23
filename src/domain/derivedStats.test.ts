import { describe, expect, it } from 'vitest';
import { derivedParts, derivedValue, editPlan, evenStrength, goalCap, isEditableCategory, partsOf } from './derivedStats.ts';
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
  it('no other scored category follows from the ones that can be edited: changing one component moves only that category among them', () => {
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

describe('even strength', () => {
  it('is the rest of the total, exactly, and Goals and Assists are the sum of their three parts', () => {
    const v = (id: string): number => (id === 'evg' ? evenStrength(total('g'), total('ppg'), total('shg'))! : id === 'eva' ? evenStrength(total('a'), total('ppa'), total('sha'))! : total(id)!);
    expect([v('evg'), v('eva')]).toEqual([1, 3]);
    for (const id of ['g', 'a']) expect(partsOf(id)!.reduce((t, p) => t + v(p), 0)).toBe(total(id));
  });
  it('is unknown, never a guess, when a part is missing or the numbers contradict each other', () => {
    expect([evenStrength(1, null, 0), evenStrength(null, 0, 0), evenStrength(1, 0.8, 0.5)]).toEqual([null, null, null]);
    expect(evenStrength(0.3, 0.1, 0.2)).toBe(0); // floating-point noise is not a value
  });
});

describe('editPlan over every combination of the goal and assist categories', () => {
  const ids = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'def'];
  const leaves = (id: string, split: { g: boolean; a: boolean }): string[] => ((id === 'g' || id === 'a') && !split[id] ? [id] : partsOf(id)?.flatMap((p) => leaves(p, split)) ?? [id]);
  it('never offers a total with one of its parts, offers exactly what the scored categories are made of, and shows every scored category once', () => {
    for (let bits = 1; bits < 1 << ids.length; bits++) {
      const scored = ids.filter((_, i) => bits & (1 << i));
      const { inputs, split, shown } = editPlan(scored, true);
      if (inputs.has('g') && ['evg', 'ppg', 'shg'].some((p) => inputs.has(p))) throw new Error(`Goals and a part: ${scored}`);
      if (inputs.has('a') && ['eva', 'ppa', 'sha'].some((p) => inputs.has(p))) throw new Error(`Assists and a part: ${scored}`);
      const need = new Set(scored.flatMap((id) => leaves(id, split)));
      if (need.size !== inputs.size || [...need].some((x) => !inputs.has(x))) throw new Error(`${scored}: ${[...inputs]}`);
      if (new Set(shown).size !== shown.length || [...scored, ...inputs].some((x) => !shown.includes(x)) || shown.length !== new Set([...scored, ...inputs]).size) throw new Error(`shown ${scored}: ${shown}`);
    }
  });
});

it('goalCap: one a game, and three goals for a hat trick', () => {
  expect([0, 0.6, 3, 7, null].map((g) => goalCap('hat', g))).toEqual([0, 0.6 / 3, 1, 1, 1]);
  expect([0, 0.6, 3, null].map((g) => goalCap('gwg', g))).toEqual([0, 0.6, 1, 1]);
  expect(goalCap('sog', 1)).toBeUndefined();
});
