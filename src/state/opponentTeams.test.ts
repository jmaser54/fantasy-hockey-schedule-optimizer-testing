import { describe, expect, it } from 'vitest';
import { claimedPlayerIds, deserialize, initialState, reducer, serialize, teamNameIssue, OPPONENT_TEAMS_MAX, type AppState } from './appState.ts';
import { activePool, fantasyOwnerOf, opponentPool } from '../domain/teamOwnership.ts';
import { parseEvaluatorPrefs, serializeEvaluatorPrefs, defaultEvaluatorPrefs } from './evaluatorPrefs.ts';
import type { Player } from '../domain/types.ts';

const mine = (): AppState => {
  let s: AppState = { ...initialState(), teamName: 'The Mighty Ducks' };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  return s;
};
const create = (s: AppState, id: string, name: string) => reducer(s, { type: 'opponentCreate', id, name });
const add = (s: AppState, id: string, ids: string[]) => reducer(s, { type: 'opponentRoster', id, action: { type: 'addPlayers', source: 'import', ids } });

describe('persistent Opponent Teams: the team list', () => {
  it('creates a team with a name that keeps spaces and ordinary punctuation (single-spaced, trimmed)', () => {
    let s = create(initialState(), 't1', "  Dave's   Dynamos & Co. (A-team)!  ");
    s = create(s, 't2', 'Team #2: The “Rematch”');
    expect(s.opponents.map((t) => t.name)).toEqual(["Dave's Dynamos & Co. (A-team)!", 'Team #2: The “Rematch”']);
    expect(s.opponents.every((t) => t.roster.length === 0)).toBe(true);
  });
  it('refuses an empty name, a repeated name (any case) and the name of My Team; the list stays as it was', () => {
    let s = create(mine(), 't1', 'Rivals');
    for (const name of ['   ', 'rivals', 'RIVALS ', 'the mighty ducks']) expect(create(s, 'x', name), name).toBe(s);
    expect(teamNameIssue(s, '')).toBe('empty');
    expect(teamNameIssue(s, 'Rivals')).toBe('taken');
    expect(teamNameIssue(s, 'Rivals', 't1')).toBeNull(); // renaming a team to its own name is not a clash
    s = reducer(initialState(), { type: 'opponentCreate', id: 'z', name: 'My Team' });
    expect(s.opponents).toEqual([]); // the unnamed user's team is shown as "My Team"
  });
  it('renames a team; refuses a clash; deleting removes only that team', () => {
    let s = create(create(create(mine(), 't1', 'Alpha'), 't2', 'Beta'), 't3', 'Gamma');
    s = add(s, 't2', ['c']);
    const renamed = reducer(s, { type: 'opponentRename', id: 't2', name: 'Beta Prime' });
    expect(renamed.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta Prime', 'Gamma']);
    expect(renamed.opponents[1]!.roster).toEqual(s.opponents[1]!.roster); // the roster is untouched by a rename
    expect(reducer(s, { type: 'opponentRename', id: 't2', name: 'alpha' })).toBe(s);
    const deleted = reducer(s, { type: 'opponentDelete', id: 't2' });
    expect(deleted.opponents.map((t) => t.id)).toEqual(['t1', 't3']);
    expect(deleted.roster).toBe(s.roster);
    expect(reducer(s, { type: 'opponentDelete', id: 'nope' })).toBe(s);
  });
  it('keeps at most OPPONENT_TEAMS_MAX teams', () => {
    let s = initialState();
    for (let i = 0; i < OPPONENT_TEAMS_MAX + 3; i++) s = create(s, `t${i}`, `Team ${i}`);
    expect(s.opponents).toHaveLength(OPPONENT_TEAMS_MAX);
  });
});

describe('persistent Opponent Teams: rosters are independent', () => {
  it('adds, stars, moves to IR and removes players on one team without touching My Team, other teams or the Matchup Planner pool', () => {
    let s = create(create(mine(), 't1', 'Alpha'), 't2', 'Beta');
    s = { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: [{ playerId: 'q', onIr: false }] } } };
    const before = { roster: s.roster, events: s.rosterEvents, manual: s.manual, txLog: s.txLog, matchup: s.matchup, scenario: s.scenario };
    s = add(s, 't1', ['c', 'd']);
    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'updateEntry', id: 'c', patch: { onIr: true, preferred: true } } });
    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'removePlayer', id: 'd' } });
    expect(s.opponents[0]!.roster).toEqual([{ playerId: 'c', onIr: true, preferred: true }]);
    expect(s.opponents[1]!.roster).toEqual([]);
    expect(s.roster).toBe(before.roster);
    expect(s.rosterEvents).toBe(before.events);
    expect(s.manual).toBe(before.manual);
    expect(s.txLog).toBe(before.txLog);
    expect(s.matchup).toBe(before.matchup);
    expect(s.scenario).toBe(before.scenario);
  });
  it('editing My Team never changes an Opponent Team', () => {
    let s = add(create(mine(), 't1', 'Alpha'), 't1', ['c']);
    const opponents = s.opponents;
    s = reducer(s, { type: 'removePlayer', id: 'a' });
    s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['d'] });
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
    s = reducer(s, { type: 'clearRoster' });
    expect(s.opponents).toBe(opponents);
  });
  it('a player on My Team or another Opponent Team is not added to a team (no accidental duplicates)', () => {
    let s = create(create(mine(), 't1', 'Alpha'), 't2', 'Beta');
    s = add(s, 't1', ['c']);
    const same = add(s, 't2', ['a', 'c']); // a is on My Team, c on Alpha
    expect(same).toBe(s);
    const some = add(s, 't2', ['a', 'd']);
    expect(some.opponents[1]!.roster.map((e) => e.playerId)).toEqual(['d']);
    expect(claimedPlayerIds(some, '2027-03-01', 't2')).toEqual(new Set(['a', 'b', 'c']));
  });
  it('the Matchup Planner opponent pool may hold a player that an Opponent Team has (a scenario, not ownership)', () => {
    let s = add(create(mine(), 't1', 'Alpha'), 't1', ['c']);
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['c'] } });
    expect(s.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['c']);
    expect(s.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['c']);
    const p = (id: string, n: number): Player => ({ id, name: id, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId: n });
    const resolve = (id: string) => ({ a: p('a', 1), c: p('c', 3), q: p('q', 9) })[id];
    // Ownership reads only the saved teams: the scenario pool never counts.
    expect(fantasyOwnerOf(3, { name: 'Mine', roster: s.roster }, s.opponents, resolve)).toEqual({ kind: 'opponent', teamId: 't1', name: 'Alpha' });
    expect(fantasyOwnerOf(1, { name: 'Mine', roster: s.roster }, s.opponents, resolve)).toEqual({ kind: 'me', name: 'Mine' });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['q'] } });
    expect(fantasyOwnerOf(9, { name: 'Mine', roster: s.roster }, s.opponents, resolve)).toBeNull();
  });
  it('an id that now resolves under another id is migrated inside the team only', () => {
    let s = add(create(mine(), 't1', 'Alpha'), 't1', ['espn-1']);
    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'replacePlayer', from: 'espn-1', to: 'nhl-1' } });
    expect(s.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['nhl-1']);
    expect(s.roster.map((e) => e.playerId)).toEqual(['a', 'b']);
  });
});

describe('persistent Opponent Teams: persistence', () => {
  it('teams and rosters survive a save and a reload, in the same single saved state', () => {
    let s = create(create(mine(), 't1', "Dave's Dynamos"), 't2', 'Beta');
    s = add(s, 't1', ['c', 'd']);
    s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'updateEntry', id: 'd', patch: { onIr: true } } });
    const back = deserialize(serialize(s)).state;
    expect(back.opponents).toEqual(s.opponents);
    expect(back.opponents[0]!.roster).toEqual([{ playerId: 'c', onIr: false }, { playerId: 'd', onIr: true }]);
    expect(back.roster).toEqual(s.roster);
  });
  it('a save from before Opponent Teams loads with none, and nothing else changes', () => {
    const old = JSON.parse(serialize(mine()));
    delete old.opponents;
    const back = deserialize(JSON.stringify(old)).state;
    expect(back.opponents).toEqual([]);
    expect(back.roster.map((e) => e.playerId)).toEqual(['a', 'b']);
    expect(back.teamName).toBe('The Mighty Ducks');
  });
  it('loads tolerantly: malformed teams are skipped, repeated names and repeated players are dropped', () => {
    const raw = JSON.parse(serialize(mine()));
    raw.opponents = [
      { id: 't1', name: 'Alpha', roster: [{ playerId: 'c', onIr: false }, { playerId: 'c', onIr: true }] },
      { id: 't2', name: 'alpha', roster: [] },
      { id: 't3', name: 'Gamma', roster: [{ playerId: 'c', onIr: false }, { playerId: 'd', onIr: false }] },
      { id: 't1', name: 'Dup id', roster: [] },
      { name: 'No id', roster: [] },
      'junk',
      { id: 't4', name: '   ', roster: [] },
    ];
    const back = deserialize(JSON.stringify(raw)).state;
    expect(back.opponents.map((t) => [t.id, t.name, t.roster.map((e) => e.playerId)])).toEqual([['t1', 'Alpha', ['c']], ['t3', 'Gamma', ['d']]]);
    raw.opponents = 'nonsense';
    expect(deserialize(JSON.stringify(raw)).state.opponents).toEqual([]);
  });
});

describe('the Stats Normalizer pool preference', () => {
  it('defaults to All Players, is saved and read back, and a deleted team reads as All Players', () => {
    expect(defaultEvaluatorPrefs().pool).toBe('all');
    expect(parseEvaluatorPrefs(null).pool).toBe('all');
    const saved = parseEvaluatorPrefs(serializeEvaluatorPrefs({ ...defaultEvaluatorPrefs(), pool: opponentPool('t1') }));
    expect(saved.pool).toBe('opp:t1');
    expect(parseEvaluatorPrefs(serializeEvaluatorPrefs({ ...defaultEvaluatorPrefs(), pool: 'me' })).pool).toBe('me');
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, pool: 'banana' })).pool).toBe('all');
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 3, pool: 'opp:' })).pool).toBe('all');
    expect(activePool('opp:t1', [{ id: 't1' }])).toBe('opp:t1');
    expect(activePool('opp:t1', [])).toBe('all');
    expect(activePool('me', [])).toBe('me');
  });
});
