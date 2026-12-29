// The saved data in the browser (localStorage): what is written comes back the same, and older saves still load.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { STORAGE_KEY, deserialize, initialState, loadFromStorage, reducer, saveToStorage, serialize, type Action, type AppState } from './appState.ts';

let data: Map<string, string>;
beforeEach(() => {
  data = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
});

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

describe('saving and loading', () => {
  it('everything written comes back the same, and nothing else is stored', () => {
    for (const s of [initialState(), full()]) {
      expect(saveToStorage(s)).toBe(true);
      const loaded = loadFromStorage();
      expect(loaded.notice).toBeUndefined();
      expect(serialize(loaded.state)).toBe(serialize(deserialize(serialize(s)).state));
      expect(saveToStorage(reducer(loaded.state, { type: 'setTeamName', name: 'New' }))).toBe(true);
      expect(loadFromStorage().state.teamName).toBe('New');
      expect([...data.keys()]).toEqual([STORAGE_KEY]);
    }
  });

  it('older saves load with their data', () => {
    const { version: _v, ...unversioned } = JSON.parse(text());
    for (const old of [JSON.stringify(unversioned), text({ matchupScenarios: JSON.parse(text()).matchupScenarios.items })]) {
      const { state, notice } = deserialize(old);
      expect([notice, state.teamName, state.roster.map((e) => e.playerId), state.matchupScenarios.length]).toEqual([undefined, 'Icemen', ['a', 'b'], 1]);
    }
    expect(deserialize(text({ pendingImport: { ids: ['p'] } })).state.roster.map((e) => e.playerId)).toContain('p');
  });

  it('a field this version does not know changes nothing else, with no notice and no copy', () => {
    data.set(STORAGE_KEY, text({ futureFeature: { enabled: true } }));
    const { state, notice } = loadFromStorage();
    expect(notice).toBeUndefined();
    expect(saveToStorage(state)).toBe(true);
    expect(data.get(STORAGE_KEY)).toBe(serialize(deserialize(text()).state));
    expect([...data.keys()]).toEqual([STORAGE_KEY]);
  });
});

describe('the production rate of an open saved scenario', () => {
  const reload = (s: AppState) => deserialize(serialize(s)).state;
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
    expect(deserialize(JSON.stringify(old)).state.matchup.rate).toEqual(RATE);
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
