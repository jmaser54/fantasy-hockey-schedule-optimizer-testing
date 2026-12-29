import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initialState, openSavedState, reducer, serialize, storageKeyFor, STORAGE_KEY } from './appState.ts';
import {
  clearPinned,
  pinPlayer,
  defaultEvaluatorPrefs,
  EVALUATOR_PREFS_KEY,
  evaluatorPrefsKeyFor,
  loadEvaluatorPrefs,
  parseEvaluatorPrefs,
  saveEvaluatorPrefs,
  serializeEvaluatorPrefs,
  togglePin,
} from './evaluatorPrefs.ts';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('evaluator preference keys', () => {
  it('are per site and never the saved-roster key', () => {
    expect(evaluatorPrefsKeyFor('/fantasy-hockey-schedule-optimizer-testing/')).toBe('playoff-evaluator-testing:v2');
    expect(evaluatorPrefsKeyFor('/fantasy-hockey-schedule-optimizer/')).toBe('playoff-evaluator:v2');
    expect(evaluatorPrefsKeyFor('/')).toBe('playoff-evaluator:v2');
    for (const base of ['/', '/fantasy-hockey-schedule-optimizer/', '/fantasy-hockey-schedule-optimizer-testing/']) {
      expect(evaluatorPrefsKeyFor(base)).not.toBe(storageKeyFor(base));
    }
    expect(EVALUATOR_PREFS_KEY).not.toBe(STORAGE_KEY);
  });
});

describe('parseEvaluatorPrefs', () => {
  it('defaults to no pinned players and the league-max benchmark', () => {
    expect(parseEvaluatorPrefs(null)).toEqual({ version: 3, pinned: [], benchmark: { kind: 'league-max' }, minGamesPlayed: 0, season: null, historicalBasis: 'full-season', window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
    expect(parseEvaluatorPrefs('not json')).toEqual(defaultEvaluatorPrefs());
    expect(parseEvaluatorPrefs('[1,2]')).toEqual(defaultEvaluatorPrefs());
  });

  it('round-trips pinned players and each benchmark choice', () => {
    for (const benchmark of [{ kind: 'league-max' as const }, { kind: 'roster-max' as const }, { kind: 'per-game' as const }, { kind: 'none' as const }, { kind: 'player' as const, nhlId: 8478402 }, { kind: 'custom' as const, gamesPlayed: 60 }]) {
      const prefs = { version: 3, pinned: [8478402, 8471675], benchmark, minGamesPlayed: 5, season: null, historicalBasis: 'full-season' as const, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const };
      expect(parseEvaluatorPrefs(serializeEvaluatorPrefs(prefs))).toEqual(prefs);
    }
  });

  it('remembers the selected season and completed-season benchmark; 2026-27 (null) stays the default', () => {
    const prefs = { ...defaultEvaluatorPrefs(), season: '20242025', historicalBasis: 'per-game' as const };
    expect(parseEvaluatorPrefs(serializeEvaluatorPrefs(prefs))).toEqual(prefs);
    expect(defaultEvaluatorPrefs()).toMatchObject({ season: null, historicalBasis: 'full-season', window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
    // A season no longer offered, or junk, falls back to the current season and Full season.
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 2, season: '19992000', historicalBasis: 'league-max' }))).toMatchObject({ season: null, historicalBasis: 'full-season', window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
    // Saves from before this change have neither field.
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 2, pinned: [], benchmark: { kind: 'per-game' } }))).toMatchObject({ season: null, historicalBasis: 'full-season', benchmark: { kind: 'per-game' } });
  });

  it('stores benchmark choices, never a GP number, so they follow the data', () => {
    expect(JSON.parse(serializeEvaluatorPrefs(defaultEvaluatorPrefs())).benchmark).toEqual({ kind: 'league-max' });
    expect(JSON.parse(serializeEvaluatorPrefs({ ...defaultEvaluatorPrefs(), benchmark: { kind: 'roster-max' } }))).toMatchObject({ version: 3, benchmark: { kind: 'roster-max' } });
  });

  it('loads a version-1 roster-max (the old auto-saved default) as league max, and keeps explicit choices', () => {
    // The saved Min GP of a version-1 or -2 save is the old default (10) or a stale choice: the rankings' default is now 0.
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 1, comparisons: [7], pinned: [], benchmark: { kind: 'roster-max' }, minGamesPlayed: 12 }))).toEqual({
      version: 3,
      pinned: [7],
      benchmark: { kind: 'league-max' },
      minGamesPlayed: 0,
      season: null,
      historicalBasis: 'full-season',
      window: null,
      windowDays: 30,
      windowFrom: '',
      windowTo: '',
      pool: 'all',
      positions: [],
      filters: { team: null, conditions: [] },
      sortBasis: 'actual',
      statDisplay: 'both',
    });
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 1, benchmark: { kind: 'custom', gamesPlayed: 60 } })).benchmark).toEqual({ kind: 'custom', gamesPlayed: 60 });
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 1, benchmark: { kind: 'player', nhlId: 7 } })).benchmark).toEqual({ kind: 'player', nhlId: 7 });
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 2, benchmark: { kind: 'roster-max' } })).benchmark).toEqual({ kind: 'roster-max' });
  });

  it('drops bad values field by field', () => {
    const p = parseEvaluatorPrefs(JSON.stringify({ pinned: [5, 5, 'x', -1, 2.5, 7], benchmark: { kind: 'custom', gamesPlayed: 0 } }));
    expect(p).toEqual({ version: 3, pinned: [5, 7], benchmark: { kind: 'league-max' }, minGamesPlayed: 0, season: null, historicalBasis: 'full-season', window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
    for (const bad of [-1, 85, 2.5, '5']) expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, minGamesPlayed: bad })).minGamesPlayed).toBe(0);
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, minGamesPlayed: 1 })).minGamesPlayed).toBe(1);
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, minGamesPlayed: 0 })).minGamesPlayed).toBe(0); // 0 is a valid Min GP (everyone)
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, minGamesPlayed: 84 })).minGamesPlayed).toBe(84);
    // A version-2 save always carried the old default 10, so it is read as no choice (the new default 0), not as a chosen 10.
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 2, minGamesPlayed: 10 })).minGamesPlayed).toBe(0);
    expect(parseEvaluatorPrefs(JSON.stringify({ minGamesPlayed: 12 })).minGamesPlayed).toBe(0);
    expect(parseEvaluatorPrefs(JSON.stringify({ pinned: 'x', benchmark: { kind: 'player' } }))).toEqual(defaultEvaluatorPrefs());
  });
});

describe('clearPinned', () => {
  it('removes every pinned player, however it was pinned, and keeps the other preferences', () => {
    const prefs = { version: 3, pinned: [7, 8], benchmark: { kind: 'custom' as const, gamesPlayed: 40 }, minGamesPlayed: 5, season: null, historicalBasis: 'full-season' as const, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const };
    expect(clearPinned(prefs)).toEqual({ ...prefs, pinned: [] });
    expect(prefs.pinned).toEqual([7, 8]); // input untouched
    for (const benchmark of [{ kind: 'league-max' as const }, { kind: 'roster-max' as const }]) expect(clearPinned({ ...prefs, benchmark }).benchmark).toEqual(benchmark);
  });

  it('returns a benchmark player to the default, league max', () => {
    expect(clearPinned({ version: 3, pinned: [7], benchmark: { kind: 'player', nhlId: 7 }, minGamesPlayed: 10, season: null, historicalBasis: 'full-season' as const, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const }).benchmark).toEqual({ kind: 'league-max' });
  });
});

describe('saving and loading evaluator preferences', () => {
  let storage: MemoryStorage;
  beforeEach(() => {
    storage = new MemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = storage;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('remembers selections between visits under their own key and leaves the saved roster untouched', () => {
    const state = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['nhl-1', 'nhl-2'] });
    expect(openSavedState().save(state)).toEqual({});
    const rosterBefore = storage.getItem(STORAGE_KEY);
    expect(rosterBefore).toBe(serialize(state));

    const prefs = { version: 3, pinned: [7], benchmark: { kind: 'custom' as const, gamesPlayed: 40 }, minGamesPlayed: 3, season: null, historicalBasis: 'full-season' as const, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const };
    expect(saveEvaluatorPrefs(prefs)).toBe(true);
    expect(loadEvaluatorPrefs()).toEqual(prefs);
    expect(storage.getItem(STORAGE_KEY)).toBe(rosterBefore);
    expect([...storage.data.keys()].sort()).toEqual([EVALUATOR_PREFS_KEY, STORAGE_KEY, ...[EVALUATOR_PREFS_KEY, STORAGE_KEY].map((k) => `${k.replace(/2$/, '1')}:taken`)].sort());
  });

  it('falls back to defaults when storage is missing or throws', () => {
    expect(loadEvaluatorPrefs()).toEqual(defaultEvaluatorPrefs());
    storage.getItem = () => {
      throw new Error('blocked');
    };
    storage.setItem = () => {
      throw new Error('blocked');
    };
    expect(loadEvaluatorPrefs()).toEqual(defaultEvaluatorPrefs());
    expect(saveEvaluatorPrefs(defaultEvaluatorPrefs())).toBe(false);
  });
});

describe('pinned players', () => {
  it('default to none; comparison players saved by an older version become pins (after the existing pins, no duplicates)', () => {
    expect(defaultEvaluatorPrefs().pinned).toEqual([]);
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 2, comparisons: [7], benchmark: { kind: 'league-max' } })).pinned).toEqual([7]);
    const p = parseEvaluatorPrefs(JSON.stringify({ version: 3, comparisons: [4, 9, 'x'], pinned: [9, 2], benchmark: { kind: 'league-max' } }));
    expect(p.pinned).toEqual([9, 2, 4]);
    expect('comparisons' in p).toBe(false);
    expect('comparisons' in JSON.parse(serializeEvaluatorPrefs(p))).toBe(false);
  });
  it('round-trip in pin order and drop invalid or duplicate ids', () => {
    const prefs = { ...defaultEvaluatorPrefs(), pinned: [8478402, 8471675] };
    expect(parseEvaluatorPrefs(serializeEvaluatorPrefs(prefs)).pinned).toEqual([8478402, 8471675]);
    expect(parseEvaluatorPrefs(JSON.stringify({ pinned: [5, 5, 'x', -1, 2.5, 7] })).pinned).toEqual([5, 7]);
    expect(parseEvaluatorPrefs(JSON.stringify({ pinned: 'x' })).pinned).toEqual([]);
  });
  it('togglePin appends in order, unpins one player at a time, and leaves everything else alone', () => {
    let p = { ...defaultEvaluatorPrefs(), minGamesPlayed: 12 };
    p = togglePin(p, 1);
    p = togglePin(p, 2);
    p = togglePin(p, 3);
    expect(p.pinned).toEqual([1, 2, 3]);
    p = togglePin(p, 2);
    expect(p.pinned).toEqual([1, 3]);
    expect(p).toMatchObject({ minGamesPlayed: 12, benchmark: { kind: 'league-max' } });
  });
  it('the compare search pins (once, in order); unpinning the benchmark player returns the benchmark to league max', () => {
    let p = pinPlayer(defaultEvaluatorPrefs(), 5);
    p = pinPlayer(pinPlayer(p, 6), 5);
    expect(p.pinned).toEqual([5, 6]);
    const bm = { ...p, benchmark: { kind: 'player' as const, nhlId: 6 } };
    expect(togglePin(bm, 5).benchmark).toEqual({ kind: 'player', nhlId: 6 });
    expect(togglePin(bm, 6)).toMatchObject({ pinned: [5], benchmark: { kind: 'league-max' } });
  });
  it('persist in the evaluator key only', () => {
    const store = new MemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = store;
    saveEvaluatorPrefs({ ...defaultEvaluatorPrefs(), pinned: [11] });
    expect(loadEvaluatorPrefs().pinned).toEqual([11]);
    expect(store.getItem(STORAGE_KEY)).toBeNull();
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('saves and restores the window choice, and loads an older save (none of these fields) as the whole season', () => {
    const prefs = { ...parseEvaluatorPrefs(null), window: 'range' as const, windowDays: 14, windowFrom: '2026-11-01', windowTo: '2026-11-09' };
    expect(parseEvaluatorPrefs(serializeEvaluatorPrefs(prefs))).toEqual(prefs);
    const older = parseEvaluatorPrefs(JSON.stringify({ version: 3, pinned: [5], benchmark: { kind: 'per-game' }, minGamesPlayed: 4, season: null, historicalBasis: 'per-game' }));
    expect(older).toMatchObject({ pinned: [5], benchmark: { kind: 'per-game' }, minGamesPlayed: 4, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
  });

  it('tolerates unreadable window fields field by field without discarding the other preferences', () => {
    const p = parseEvaluatorPrefs(JSON.stringify({ version: 3, pinned: [5], benchmark: { kind: 'per-60' }, minGamesPlayed: 4, window: 'weekly', windowDays: 9999, windowFrom: 5, windowTo: null }));
    expect(p).toMatchObject({ pinned: [5], benchmark: { kind: 'per-60' }, minGamesPlayed: 4, window: null, windowDays: 30, windowFrom: '', windowTo: '', pool: 'all', positions: [], filters: { team: null, conditions: [] }, sortBasis: 'actual' as const, statDisplay: 'both' as const });
  });
});
