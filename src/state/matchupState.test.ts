import { describe, expect, it } from 'vitest';
import { baseReducer, deserialize, initialState, reducer, serialize, type Action, type AppState } from './appState.ts';
import { emptyMatchup, normalizePlayerIntervals, pruneVacated } from './matchupState.ts';

const D1 = '2027-03-01';
const D2 = '2027-03-02';
const run = (s: AppState, ...actions: Action[]) => actions.reduce((acc, a) => reducer(acc, a), s);
const withLineup = (s: AppState, date: string, lineup: Record<string, string | null>) =>
  reducer(s, { type: 'setManual', date, override: { start: [], sit: [], lineup } });
const base = () => run(initialState(), { type: 'addPlayers', ids: ['a', 'b', 'c'] });
const vac = (s: AppState) => s.matchup.me.vacated;

describe('matchup state: intervals', () => {
  it('merges overlapping and adjacent intervals, keeps gaps, drops invalid, honors open ends and estimated', () => {
    const out = normalizePlayerIntervals([
      { playerId: 'a', from: '2027-03-03', to: '2027-03-04' },
      { playerId: 'a', from: '2027-03-01', to: '2027-03-02', estimated: true },
      { playerId: 'a', from: '2027-03-10', to: '2027-03-12' },
      { playerId: 'a', from: '2027-03-09', to: '2027-03-01' },
      { playerId: 'a', from: 'nope', to: null },
    ]);
    expect(out).toEqual([
      { playerId: 'a', from: '2027-03-01', to: '2027-03-04', estimated: true },
      { playerId: 'a', from: '2027-03-10', to: '2027-03-12' },
    ]);
    const open = normalizePlayerIntervals([
      { playerId: 'a', from: '2027-03-05', to: null },
      { playerId: 'a', from: '2027-03-08', to: '2027-03-09' },
    ]);
    expect(open).toEqual([{ playerId: 'a', from: '2027-03-05', to: null }]);
  });

  it('sets and clears intervals per team and player', () => {
    let s = run(initialState(), { type: 'matchupSetIntervals', team: 'me', playerId: 'a', intervals: [{ from: D1, to: D2 }, { from: '2027-03-10', to: null }] });
    expect(s.matchup.me.intervals).toHaveLength(2);
    expect(s.matchup.opponent.intervals).toEqual([]);
    s = run(s, { type: 'matchupSetIntervals', team: 'me', playerId: 'a', intervals: [] });
    expect(s.matchup.me.intervals).toEqual([]);
  });
});

describe('vacancy provenance (seat-level)', () => {
  it('removing a seated player records exactly their seats; an unseated player records nothing', () => {
    let s = withLineup(base(), D1, { C1: 'a', C2: 'b' });
    s = run(s, { type: 'removePlayer', id: 'c' });
    expect(vac(s)).toEqual([]);
    s = run(s, { type: 'removePlayer', id: 'a' });
    expect(vac(s)).toEqual([{ date: D1, seat: 'C1', playerId: 'a' }]);
  });

  it('bench moves, replacePlayer, clearRoster record nothing', () => {
    let s = withLineup(base(), D1, { C1: 'a', C2: 'b' });
    s = withLineup(s, D1, { C1: null, C2: 'b' });
    expect(vac(s)).toEqual([]);
    s = run(withLineup(base(), D1, { C1: 'a' }), { type: 'replacePlayer', from: 'a', to: 'z' });
    expect(vac(s)).toEqual([]);
    s = run(withLineup(base(), D1, { C1: 'a' }), { type: 'clearRoster' });
    expect(vac(s)).toEqual([]);
  });

  it('scenarioApply records dropped seats', () => {
    let s = withLineup(base(), D1, { C1: 'a', C2: 'b' });
    s = run(s, { type: 'scenario', scenario: { drops: ['b'], adds: [] } }, { type: 'scenarioApply' });
    expect(vac(s)).toEqual([{ date: D1, seat: 'C2', playerId: 'b' }]);
  });

  it('keeps unrelated records, drops only the filled seat, and ignores other dates', () => {
    let s = withLineup(base(), D1, { C1: 'a', C2: 'b', C3: 'c' });
    s = withLineup(s, D2, { C1: 'a' });
    s = run(s, { type: 'removePlayer', id: 'a' });
    expect(vac(s).map((v) => `${v.date}${v.seat}`).sort()).toEqual([`${D1}C1`, `${D2}C1`]);
    s = run(s, { type: 'removePlayer', id: 'b' });
    expect(vac(s)).toHaveLength(3);
    // Fill C1 on D1 only
    s = withLineup(s, D1, { C1: 'c', C2: null, C3: null });
    expect(vac(s).map((v) => `${v.date}${v.seat}`).sort()).toEqual([`${D1}C2`, `${D2}C1`]);
  });

  it('reset/clear for a date drops its records for good', () => {
    let s = withLineup(base(), D1, { C1: 'a' });
    s = run(s, { type: 'removePlayer', id: 'a' });
    expect(vac(s)).toHaveLength(1);
    s = run(s, { type: 'clearManual', dates: [D1] });
    expect(vac(s)).toEqual([]);
    s = withLineup(s, D1, { C1: null });
    expect(vac(s)).toEqual([]);
  });

  it('an unrelated edit leaves records; a loaded stale record is pruned', () => {
    let s = withLineup(base(), D1, { C1: 'a', C2: 'b' });
    s = run(s, { type: 'removePlayer', id: 'a' }, { type: 'updateEntry', id: 'b', patch: { preferred: true } });
    expect(vac(s)).toHaveLength(1);
    expect(pruneVacated([{ date: D1, seat: 'C1', playerId: 'a' }, { date: D1, seat: 'C9', playerId: 'q' }], { [D1]: { start: [], sit: [], lineup: { C1: null, C9: 'x' } } })).toEqual([{ date: D1, seat: 'C1', playerId: 'a' }]);
  });
});

describe('matchup actions are isolated', () => {
  it('opponent actions leave roster, manual and scenario alone, and keep ids in overrides', () => {
    let s = withLineup(base(), D1, { C1: 'a' });
    const { roster, manual, scenario } = s;
    s = run(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x', 'y'] } }, { type: 'matchupSetOverride', team: 'opponent', date: D1, override: { start: [], sit: [], lineup: { C1: 'x' } } });
    s = run(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } });
    expect(s.roster).toBe(roster);
    expect(s.manual).toBe(manual);
    expect(s.scenario).toBe(scenario);
    expect(s.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['y']);
    expect(s.matchup.opponent.overrides[D1]?.lineup).toEqual({ C1: 'x' });
  });

  it('Games Optimizer actions leave the opponent alone; matchup overrides are separate from manual', () => {
    let s = run(base(), { type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x'] } }, { type: 'matchupSetOverride', team: 'me', date: D1, override: { start: ['a'], sit: [] } });
    const opp = s.matchup.opponent;
    s = run(s, { type: 'removePlayer', id: 'a' });
    expect(s.matchup.opponent).toBe(opp);
    expect(s.manual).toEqual({});
    expect(s.matchup.me.overrides[D1]).toBeDefined();
  });

  it('wrapper equals baseReducer for roster, manual, scenario', () => {
    const actions: Action[] = [
      { type: 'addPlayers', ids: ['a', 'b', 'c'] },
      { type: 'setManual', date: D1, override: { start: [], sit: [], lineup: { C1: 'a', C2: 'b' } } },
      { type: 'removePlayer', id: 'a' },
      { type: 'replacePlayer', from: 'b', to: 'c' },
      { type: 'scenario', scenario: { drops: ['c'], adds: [] } },
      { type: 'scenarioApply' },
      { type: 'clearRoster' },
    ];
    let w = initialState();
    let b = initialState();
    for (const a of actions) {
      w = reducer(w, a);
      b = baseReducer(b, a);
      expect(w.roster).toEqual(b.roster);
      expect(w.manual).toEqual(b.manual);
      expect(w.scenario).toEqual(b.scenario);
    }
  });

  it('replacePlayer and matchupReplaceId migrate ids inside the matchup', () => {
    let s = run(base(), { type: 'matchupSetIntervals', team: 'me', playerId: 'a', intervals: [{ from: D1, to: null }] }, { type: 'matchupSetOverride', team: 'me', date: D1, override: { start: ['a'], sit: [] } });
    s = run(s, { type: 'matchupReplaceId', from: 'a', to: 'a2' });
    expect(s.matchup.me.intervals[0]?.playerId).toBe('a2');
    expect(s.matchup.me.overrides[D1]?.start).toEqual(['a2']);
  });
});

describe('matchup persistence', () => {
  it('round-trips', () => {
    let s = withLineup(base(), D1, { C1: 'a' });
    s = run(s, { type: 'removePlayer', id: 'a' }, { type: 'matchupOpponentName', name: 'Rivals' }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x'] } }, { type: 'matchupSetIntervals', team: 'opponent', playerId: 'x', intervals: [{ from: D1, to: D2, estimated: true }] });
    const back = deserialize(serialize(s)).state;
    expect(back.matchup).toEqual(s.matchup);
  });

  it('tolerates malformed or missing matchup data', () => {
    const good = JSON.parse(serialize(initialState()));
    for (const bad of [undefined, null, 5, 'x', [], { me: 3, opponent: [] }, { me: { intervals: 'x', overrides: 9, vacated: {} }, opponent: { roster: 'x', intervals: [{}], overrides: null } }]) {
      const back = deserialize(JSON.stringify({ ...good, matchup: bad })).state;
      expect(back.matchup).toEqual(emptyMatchup());
    }
  });
});
