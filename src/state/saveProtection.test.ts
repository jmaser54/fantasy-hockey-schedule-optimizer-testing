import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { STATE_VERSION, STORAGE_KEY, initialState, loadFromStorage, readSave, reducer, releaseStored, saveToStorage, serialize, storedIssue, type Action, type AppState } from './appState.ts';
import { keptCopies } from './saveProtection.ts';

class Store {
  data = new Map<string, string>();
  full = false;
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.full) throw new Error('QuotaExceededError'); this.data.set(k, v); }
}
let store: Store;
beforeEach(() => vi.stubGlobal('localStorage', (store = new Store())));

const run = (s: AppState, ...actions: Action[]) => actions.reduce(reducer, s);
const RATE = { basis: 'days' as const, customDays: 14 };
/** A save with something in every durable place. */
function full(): AppState {
  let s = run(
    { ...initialState(), league: structuredClone(DEFAULT_LEAGUE) },
    { type: 'addPlayers', ids: ['a', 'b'], source: 'import' },
    { type: 'updateEntry', id: 'a', patch: { preferred: true } },
    { type: 'setTeamName', name: 'Icemen' },
    { type: 'setManual', date: '2027-03-01', override: { start: ['a'], sit: ['b'] } },
    { type: 'addCustomPlayer', player: { id: 'custom-1', name: 'New Guy', team: 'BOS', positions: ['C'], eligibilitySource: 'user' } },
    { type: 'opponentCreate', id: 'o1', name: 'Rivals' },
    { type: 'opponentRoster', id: 'o1', action: { type: 'addPlayers', ids: ['x'], source: 'import' } },
    { type: 'matchupCopyMyTeam' },
    { type: 'matchupUseSavedTeam', teamId: 'o1' },
    { type: 'matchupSetOverride', team: 'opponent', date: '2027-03-01', override: { start: ['x'], sit: [] } },
    { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'S1', savedAt: '2026-12-26T00:00:00.000Z', rate: RATE },
  );
  s = { ...s, injuryOverrides: { 'nhl-9': 'OUT' }, rosterEvents: [{ playerId: 'a', date: null, status: 'active' }, { playerId: 'a', date: '2027-03-05', status: 'ir' }] };
  return s;
}
const text = (patch: object = {}) => JSON.stringify({ ...JSON.parse(serialize(full())), ...patch });
const seed = (raw: string) => store.data.set(STORAGE_KEY, raw);
const copies = () => keptCopies(STORAGE_KEY).map((k) => store.getItem(k));

describe('valid saves', () => {
  it('load and save as before, with no copy and no notice', () => {
    for (const s of [initialState(), full()]) {
      seed(serialize(s));
      const loaded = loadFromStorage();
      expect(loaded).toEqual({ state: expect.anything() });
      expect(serialize(loaded.state)).toBe(serialize(readSave(serialize(s)).state));
      expect(saveToStorage(reducer(loaded.state, { type: 'setTeamName', name: 'New' }))).toBe(true);
      expect(readSave(store.getItem(STORAGE_KEY)).state.teamName).toBe('New');
    }
    expect(copies()).toEqual([]);
  });

  it('supported older saves convert without being held or copied', () => {
    const scenarios = JSON.parse(text()).matchupScenarios.items;
    const { version: _v, ...unversioned } = JSON.parse(text());
    for (const old of [
      '{}',
      JSON.stringify({ version: 1, league: { ...DEFAULT_LEAGUE, irEligibility: 'any' }, roster: [{ playerId: 'a', onIr: false }], manual: { '2027-03-05': { 'C#0': 'a', 'G#0': null } } }),
      text({ matchupScenarios: scenarios }), // before the collection had a version
      text({ pendingImport: { ids: ['p'] }, opponents: [{ id: 'o1', name: 'Rivals', roster: [{ playerId: 'x', onIr: false }], pendingImport: { ids: ['q'] } }] }),
      JSON.stringify(unversioned),
    ]) expect(readSave(old).protect, old.slice(0, 80)).toBeUndefined();
    expect(readSave(text({ pendingImport: { ids: ['p'] } })).state.roster.map((e) => e.playerId)).toContain('p');
  });
});

describe('unreadable saves', () => {
  it.each([['an empty text', ''], ['spaces', '  '], ['broken JSON', '{"roster":[{"playerId":"a"'], ['a number', '42'], ['a list', '[1]'], ['a string', '"hello"'], ['null', 'null']])('%s: never replaced until the user goes on, and then copied', (_n, raw) => {
    seed(raw);
    const { state, protect } = loadFromStorage();
    expect(protect).toEqual({ reason: 'unreadable', raw });
    expect(saveToStorage(state)).toBe(false);
    expect(saveToStorage(full())).toBe(false);
    expect([store.getItem(STORAGE_KEY), copies()]).toEqual([raw, []]);
    expect(releaseStored(raw)).toBe(true);
    expect(saveToStorage(full())).toBe(true);
    expect(copies()).toEqual([raw]);
    expect(loadFromStorage().protect).toBeUndefined(); // the app is usable again
  });

  it('with no room for a copy nothing is replaced, unless the user goes on without one', () => {
    seed('{bad');
    store.full = true;
    expect(releaseStored('{bad')).toBe(false);
    store.full = false;
    expect(saveToStorage(full())).toBe(false);
    expect(store.getItem(STORAGE_KEY)).toBe('{bad');
    expect(releaseStored('{bad', true)).toBe(true);
    expect(saveToStorage(full())).toBe(true);
  });
});

describe('nothing saved yet is not an unreadable save', () => {
  it('no stored text opens fresh and saves at once', () => {
    const { state, protect } = loadFromStorage();
    expect(protect).toBeUndefined();
    expect(saveToStorage(state)).toBe(true);
    expect(copies()).toEqual([]);
  });
});

describe('fields this version does not know, holding nothing much', () => {
  const VALUES: [string, unknown][] = [['false', false], ['null', null], ['an empty text', ''], ['an empty list', []], ['an empty object', {}], ['zero', 0], ['an object holding false', { enabled: false }], ['a list holding null', [null]]];
  const PLACES: [string, (save: any, v: unknown) => void][] = [
    ['at the top', (s, v) => (s.futureFeature = v)],
    ['in a roster entry', (s, v) => (s.roster[0].futureFeature = v)],
    ['in League Settings', (s, v) => (s.league.futureFeature = v)],
    ['in an Opponent Team', (s, v) => (s.opponents[0].futureFeature = v)],
    ['in a day of lineup choices', (s, v) => (s.manual['2027-03-01'].futureFeature = v)],
    ['in the working matchup', (s, v) => (s.matchup.opponent.futureFeature = v)],
    ['in a saved scenario', (s, v) => (s.matchupScenarios.items[0].futureFeature = v)],
    ['under a name used elsewhere', (s, v) => (s.notes = v)],
    ['inside a known field that is otherwise empty', (s, v) => (s.matchup.period = { futureFeature: v })],
  ];
  it.each(PLACES.flatMap(([where, put]) => VALUES.map(([what, v]) => [what, where, put, v] as const)))('%s %s: the original is copied before it is replaced', (_what, _where, put, v) => {
    const save = JSON.parse(text());
    put(save, v);
    const raw = JSON.stringify(save);
    seed(raw);
    const loaded = loadFromStorage();
    expect(loaded.state.teamName).toBe('Icemen');
    expect([store.getItem(STORAGE_KEY), copies()]).toEqual([raw, [raw]]);
    expect(saveToStorage(loaded.state)).toBe(true);
    expect(store.getItem(STORAGE_KEY)).not.toContain('futureFeature');
    expect(copies()).toEqual([raw]);
  });

  it('is held when the copy cannot be kept', () => {
    const raw = JSON.stringify({ ...JSON.parse(text()), futureFeature: { enabled: false } });
    seed(raw);
    store.full = true;
    expect(loadFromStorage().protect).toEqual({ reason: 'partial', raw });
  });
});

describe('blank fields this version leaves out itself are no loss', () => {
  it('known optional fields, blank', () => {
    const save = JSON.parse(text());
    Object.assign(save, { resolveImport: false });
    Object.assign(save.roster[0], { preferred: false, positionsOverride: [] });
    save.manual['2027-03-09'] = { start: [], sit: [], notes: [] };
    Object.assign(save.opponents[0], { resolveImport: false });
    Object.assign(save.matchup, { period: null, sim: null, projections: {}, playerRates: { me: {}, opponent: {} }, draftId: '' });
    Object.assign(save.matchup.opponent, { name: ' ', events: [], source: null, txLog: { seq: 0, txs: [], userSet: {}, review: [] } });
    expect(readSave(JSON.stringify(save)).protect).toBeUndefined();
  });

  it('a matchup lineup set by hand and reset again leaves an empty log in the save, and no copy', () => {
    const s = run(full(), { type: 'matchupSetOverride', team: 'opponent', date: '2027-03-02', override: { start: [], sit: [], lineup: { 'C#0': 'x' } } }, { type: 'matchupClearOverrides', team: 'opponent' });
    expect(s.matchup.opponent.txLog).toEqual({ seq: 0, txs: [], userSet: {}, review: [] });
    expect(readSave(serialize(s)).protect).toBeUndefined();
  });

  it('fields and shapes earlier versions wrote and later ones dropped on purpose', () => {
    const old = { version: 1, league: { ...DEFAULT_LEAGUE, irEligibility: 'injured' }, roster: [{ playerId: 'a', onIr: true, markedInjured: true }], scenario: { drops: [], adds: ['z'] }, scenarioHistory: [{ drops: [], adds: ['y'] }], manual: { '2027-03-05': { 'C#0': 'a', 'G#0': null }, '2027-03-06': { 'C#0': null } } };
    expect(readSave(JSON.stringify(old)).protect).toBeUndefined();
  });
});

describe('partly readable saves', () => {
  const bad: [string, object][] = [
    ['a league that is not valid', { league: 'x' }],
    ['a roster that is not a list', { roster: { a: 1 } }],
    ['a malformed roster entry', { roster: [{ playerId: 'a', onIr: false }, { nope: 1 }] }],
    ['a malformed team', { opponents: [{ id: 'o1', name: 'Rivals', roster: [] }, { name: 7, roster: [{ playerId: 'z' }] }] }],
    ['a malformed scenario', { matchupScenarios: { v: 1, items: [{ id: 'x' }] } }],
    ['a matchup that is not an object', { matchup: 'x' }],
    ['a field this version does not know', { draftBoard: { picks: ['a'] } }],
  ];
  it.each(bad)('%s: the original is copied before the first save, once, and the rest loads', (_n, patch) => {
    const raw = text(patch);
    seed(raw);
    const loaded = loadFromStorage();
    expect(loaded.protect).toBeUndefined();
    expect(loaded.state.teamName).toBe('Icemen');
    expect(copies()).toEqual([raw]);
    loadFromStorage();
    expect(saveToStorage(loaded.state)).toBe(true);
    expect(loadFromStorage().protect).toBeUndefined();
    expect(copies()).toEqual([raw]);
  });

  it('is held, not replaced, when the copy cannot be kept', () => {
    const raw = text({ league: 'x' });
    seed(raw);
    store.full = true;
    const { state, protect } = loadFromStorage();
    expect(protect).toEqual({ reason: 'partial', raw });
    store.full = false;
    expect(saveToStorage(state)).toBe(true); // there is room now: copied first
    expect(copies()).toEqual([raw]);
  });
});

describe('saves from a newer version', () => {
  const newer: [string, string][] = [
    ['a higher save version', text({ version: STATE_VERSION + 1, draftBoard: { picks: ['a'] } })],
    ['a higher version written as text', text({ version: '2' })],
    ['a higher scenario version', text({ matchupScenarios: { v: 2, items: [{ kind: 'new' }] } })],
    ['shapes the loaders have never seen', JSON.stringify({ version: 9, roster: 5, matchup: { me: 1 }, opponents: { a: [] } })],
  ];
  it.each(newer)('%s: never replaced by this version', (_n, raw) => {
    seed(raw);
    const { state, protect } = loadFromStorage();
    expect(protect).toEqual({ reason: 'newer', raw });
    expect(saveToStorage(reducer(state, { type: 'setTeamName', name: 'Old app' }))).toBe(false);
    expect([store.getItem(STORAGE_KEY), copies()]).toEqual([raw, []]);
  });

  it('written by another tab while this one is open: the next save here is refused too', () => {
    seed(serialize(full()));
    const { state } = loadFromStorage();
    expect(saveToStorage(state)).toBe(true);
    const raw = text({ version: 2 });
    seed(raw);
    expect(saveToStorage(reducer(state, { type: 'setTeamName', name: 'Old tab' }))).toBe(false);
    expect(store.getItem(STORAGE_KEY)).toBe(raw);
    expect(storedIssue()?.reason).toBe('newer');
  });
});

describe('the production rate of an open saved scenario', () => {
  const reload = (s: AppState) => readSave(serialize(s)).state;
  it('survives a reload, also changed and not yet saved; the scenario keeps its own until Save', () => {
    let s = reload(full());
    expect(s.matchup.rate).toEqual(RATE);
    s = reload(reducer(s, { type: 'matchupSetRate', rate: { basis: 'season', customDays: 14 } }));
    expect([s.matchup.rate!.basis, s.matchupScenarios[0]!.rate]).toEqual(['season', RATE]);
    s = reload(reducer(s, { type: 'matchupSetRate', rate: { basis: null, customDays: 30 } })); // back to the default on purpose
    expect(s.matchup.rate).toEqual({ basis: null, customDays: 30 });
    s = reducer(s, { type: 'matchupScenarioOpen', id: 'sc1' });
    expect(s.matchup.rate).toEqual(RATE);
  });

  it('a save from before this takes the scenario’s own rate', () => {
    const old = JSON.parse(serialize(full()));
    delete old.matchup.rate;
    expect(readSave(JSON.stringify(old)).state.matchup.rate).toEqual(RATE);
  });

  it('is not kept for an unsaved matchup, and never becomes part of the scenario’s matchup', () => {
    const s = full();
    expect(s.matchupScenarios[0]!.matchup).not.toHaveProperty('rate');
    for (const a of [{ type: 'matchupNew' }, { type: 'matchupScenarioDelete', id: 'sc1' }] as Action[]) {
      const after = reducer(reducer(s, a), { type: 'matchupSetRate', rate: RATE });
      expect(reload(after).matchup).not.toHaveProperty('rate');
    }
  });
});
