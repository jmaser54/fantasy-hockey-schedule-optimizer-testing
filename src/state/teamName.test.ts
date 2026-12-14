import { describe, expect, it } from 'vitest';
import { cleanTeamName, deserialize, displayTeamName, initialState, reducer, serialize, TEAM_NAME_MAX } from './appState.ts';

describe('team name (2026-12-14)', () => {
  it('defaults to empty and is displayed as "My Team"', () => {
    const s = initialState();
    expect(s.teamName).toBe('');
    expect(displayTeamName(s)).toBe('My Team');
  });
  it('is saved cleaned: trimmed, single-spaced and limited in length; blank returns to the default', () => {
    expect(cleanTeamName('  The   Zamboni  Drivers ')).toBe('The Zamboni Drivers');
    expect(cleanTeamName('x'.repeat(100))).toHaveLength(TEAM_NAME_MAX);
    const named = reducer(initialState(), { type: 'setTeamName', name: '  Icemen ' });
    expect(displayTeamName(named)).toBe('Icemen');
    expect(displayTeamName(reducer(named, { type: 'setTeamName', name: '   ' }))).toBe('My Team');
  });
  it('persists through serialize and deserialize', () => {
    const s = reducer(initialState(), { type: 'setTeamName', name: 'Icemen' });
    expect(deserialize(serialize(s)).state.teamName).toBe('Icemen');
  });
  it('an older save without a name loads, shown as "My Team"; a junk value is ignored', () => {
    const old = JSON.parse(serialize(initialState())) as Record<string, unknown>;
    delete old.teamName;
    expect(displayTeamName(deserialize(JSON.stringify(old)).state)).toBe('My Team');
    expect(deserialize(JSON.stringify({ ...old, teamName: 42 })).state.teamName).toBe('');
  });
  it('changes nothing but the name: roster, events, log, lineups, matchup and league are the same objects', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
    const next = reducer(s, { type: 'setTeamName', name: 'Icemen' });
    for (const k of ['roster', 'rosterEvents', 'txLog', 'manual', 'matchup', 'league', 'scoring', 'tradeSim', 'scenario', 'eligibility', 'customPlayers'] as const) expect(next[k]).toBe(s[k]);
    expect(reducer(next, { type: 'setTeamName', name: 'Icemen' })).toBe(next); // an unchanged name is not a change
  });
});
