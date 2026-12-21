import { describe, expect, it } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from './appState.ts';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { setInjuryOverride } from '../domain/injury.ts';
import type { Player } from '../domain/types.ts';

const league = { ...DEFAULT_LEAGUE, irSlots: 1 };
const star: Player = { id: 'nhl-9', name: 'Star', team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId: 9, injuryStatus: 'OUT' };

/** The same player, nhl-9, on My Team, on Opponent Team t1 and in the Matchup Planner's pool, all not on IR. */
function world(): AppState {
  let s: AppState = { ...initialState(), league };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['nhl-9', 'nhl-1'] });
  s = reducer(s, { type: 'opponentCreate', id: 't1', name: 'One' });
  s = reducer(s, { type: 'opponentCreate', id: 't2', name: 'Two' });
  s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'addPlayers', source: 'import', ids: ['nhl-5', 'nhl-6'] } });
  s = reducer(s, { type: 'opponentRoster', id: 't2', action: { type: 'addPlayers', source: 'import', ids: ['nhl-7'] } });
  return reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['nhl-9', 'nhl-8'] } });
}
const irOf = (roster: readonly { playerId: string; onIr: boolean }[]) => roster.filter((e) => e.onIr).map((e) => e.playerId);

describe('manual injury status persists', () => {
  it('survives a save and reload; unknown or malformed saved values are dropped', () => {
    const s = reducer(world(), { type: 'setInjuryOverrides', overrides: setInjuryOverride({}, star, 'ACTIVE') });
    const back = deserialize(serialize(s)).state;
    expect(back.injuryOverrides).toEqual({ 'nhl-9': 'ACTIVE' });
    const raw = JSON.parse(serialize(s));
    raw.injuryOverrides = { 'nhl-9': 'OUT', bad: 3 };
    expect(deserialize(JSON.stringify(raw)).state.injuryOverrides).toEqual({ 'nhl-9': 'OUT' });
    const old = JSON.parse(serialize(s));
    delete old.injuryOverrides;
    expect(deserialize(JSON.stringify(old)).state.injuryOverrides).toEqual({}); // a save from before this existed
  });
});

describe('IR placement is its own decision in each context', () => {
  it('a global injury status change never moves anyone to IR, on any team or in the matchup', () => {
    const before = world();
    const after = reducer(before, { type: 'setInjuryOverrides', overrides: setInjuryOverride({}, star, 'INJURY_RESERVE') });
    expect(irOf(after.roster)).toEqual([]);
    expect(after.opponents.flatMap((t) => irOf(t.roster))).toEqual([]);
    expect(irOf(after.matchup.opponent.roster)).toEqual([]);
    expect({ ...after, injuryOverrides: before.injuryOverrides }).toEqual(before);
  });
  it('IR on My Team does not touch an Opponent Team or the matchup, and the reverse', () => {
    let s = world();
    s = reducer(s, { type: 'updateEntry', id: 'nhl-9', patch: { onIr: true } });
    expect(irOf(s.roster)).toEqual(['nhl-9']);
    expect(s.opponents.flatMap((t) => irOf(t.roster))).toEqual([]);
    expect(irOf(s.matchup.opponent.roster)).toEqual([]);

    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'updateEntry', id: 'nhl-5', patch: { onIr: true } } });
    expect(irOf(s.opponents[0]!.roster)).toEqual(['nhl-5']);
    expect(irOf(s.opponents[1]!.roster)).toEqual([]); // each Opponent Team keeps its own
    expect(irOf(s.roster)).toEqual(['nhl-9']);
    expect(irOf(s.matchup.opponent.roster)).toEqual([]);

    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 'nhl-9', patch: { onIr: true } } });
    expect(irOf(s.matchup.opponent.roster)).toEqual(['nhl-9']);
    expect(irOf(s.roster)).toEqual(['nhl-9']);
    expect(irOf(s.opponents[0]!.roster)).toEqual(['nhl-5']);

    s = reducer(s, { type: 'updateEntry', id: 'nhl-9', patch: { onIr: false } }); // My Team back to active
    expect(irOf(s.matchup.opponent.roster)).toEqual(['nhl-9']);
    expect(irOf(s.opponents[0]!.roster)).toEqual(['nhl-5']);
  });
  it('a player held by My Team cannot also be added to an Opponent Team, so IR state is only ever per roster', () => {
    let s = reducer(world(), { type: 'opponentRoster', id: 't2', action: { type: 'addPlayers', source: 'import', ids: ['nhl-9'] } });
    // a player already on My Team cannot be added to a team (ownership rule), so IR state is only ever per roster
    expect(s.opponents[1]!.roster.map((e) => e.playerId)).toEqual(['nhl-7']);
    s = reducer(s, { type: 'updateEntry', id: 'nhl-9', patch: { onIr: true } });
    expect(irOf(s.matchup.opponent.roster)).toEqual([]);
  });
});

describe('the removed Matchup "treat as available" assumption (2026-12-21)', () => {
  it('an older save that still carries it loads without it, nothing else in the matchup changes, and it is not written back', () => {
    const clean = world();
    const raw = JSON.parse(serialize(clean)) as { matchup: { me: Record<string, unknown>; opponent: Record<string, unknown> } };
    raw.matchup.me.available = ['nhl-9'];
    raw.matchup.opponent.available = ['nhl-8'];
    const loaded = deserialize(JSON.stringify(raw)).state;
    expect('available' in loaded.matchup.me).toBe(false);
    expect('available' in loaded.matchup.opponent).toBe(false);
    expect(loaded.matchup).toEqual(clean.matchup);
    expect(serialize(loaded)).not.toContain('available');
  });
});
