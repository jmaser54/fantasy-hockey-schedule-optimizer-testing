// Integration of two 2026-12-18 additions that share AppState (docs/PROJECT_SOURCE_OF_TRUTH.md §B "Bulk-add roster room", §P "Saved Matchup scenarios"):
// a team's pending import and saved Matchup scenarios must persist together and never leak into each other.
import { describe, expect, it } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from './appState.ts';

function seeded(): AppState {
  let s = initialState();
  s = reducer(s, { type: 'opponentCreate', id: 'r', name: 'Rivals' });
  s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  s = reducer(s, { type: 'setPendingImport', team: 'r', value: { ids: ['p1', 'p2'], picks: { x: 'drop' } } });
  s = reducer(s, { type: 'setPendingImport', value: { ids: ['m1'], picks: {} } });
  return s;
}

describe('pending imports with saved Matchup scenarios', () => {
  it('starting a matchup from a saved team copies its roster only, not its pending import', () => {
    const s = reducer(seeded(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    expect(s.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(JSON.stringify(s.matchup)).not.toContain('p1');
    expect(s.opponents[0]?.pendingImport).toEqual({ ids: ['p1', 'p2'], picks: { x: 'drop' } });
  });

  it('scenario save / open / delete leave both pending imports untouched', () => {
    let s = reducer(seeded(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    s = reducer(s, { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'vs Rivals', savedAt: '2026-12-18T00:00:00Z' });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } });
    s = reducer(s, { type: 'matchupScenarioOpen', id: 'sc1' });
    expect(s.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    s = reducer(s, { type: 'matchupScenarioDelete', id: 'sc1' });
    expect(s.pendingImport).toEqual({ ids: ['m1'], picks: {} });
    expect(s.opponents[0]?.pendingImport).toEqual({ ids: ['p1', 'p2'], picks: { x: 'drop' } });
    expect(s.opponents[0]?.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
  });

  it('a reload restores the scenarios and both pending imports together', () => {
    let s = reducer(seeded(), { type: 'matchupUseSavedTeam', teamId: 'r' });
    s = reducer(s, { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'vs Rivals', savedAt: '2026-12-18T00:00:00Z' });
    const back = deserialize(serialize(s)).state;
    expect(back.matchupScenarios.map((x) => x.name)).toEqual(['vs Rivals']);
    expect(back.matchup.scenarioId).toBe('sc1');
    expect(back.pendingImport).toEqual({ ids: ['m1'], picks: {} });
    expect(back.opponents[0]?.pendingImport).toEqual({ ids: ['p1', 'p2'], picks: { x: 'drop' } });
  });
});
