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

describe('Matchup scenario availability is local to the matchup', () => {
  it('setting it touches only matchup.available; persistent injury status, rosters and IR stay as they were', () => {
    const before = world();
    const after = reducer(before, { type: 'matchupSetAvailable', team: 'me', playerId: 'nhl-9', available: true });
    expect(after.matchup.me.available).toEqual(['nhl-9']);
    expect({ ...after, matchup: before.matchup }).toEqual(before);
    expect(after.injuryOverrides).toEqual({});
    const opp = reducer(after, { type: 'matchupSetAvailable', team: 'opponent', playerId: 'nhl-8', available: true });
    expect(opp.matchup.opponent.available).toEqual(['nhl-8']);
    expect(opp.matchup.me.available).toEqual(['nhl-9']); // each team’s assumptions are its own
  });
  it('can be cleared, persists, and a new matchup starts without any', () => {
    let s = reducer(world(), { type: 'matchupSetAvailable', team: 'me', playerId: 'nhl-9', available: true });
    expect(deserialize(serialize(s)).state.matchup.me.available).toEqual(['nhl-9']);
    expect(reducer(s, { type: 'matchupSetAvailable', team: 'me', playerId: 'nhl-9', available: false }).matchup.me.available).toBeUndefined();
    s = reducer(s, { type: 'matchupNew' });
    expect(s.matchup.me.available).toBeUndefined();
    expect(s.matchup.opponent.available).toBeUndefined();
  });
});
