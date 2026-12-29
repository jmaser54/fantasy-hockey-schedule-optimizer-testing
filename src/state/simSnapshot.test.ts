import { loadSavedRate } from './matchupScenarios.ts';
import { describe, expect, it } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from './appState.ts';
import { matchupIdMigrations, migrateMatchupId } from './matchupState.ts';
import { loadMatchupSim, loadSavedPeriod, loadTradeSim, samePeriod, sameTradeInputs, type MatchupSim, type SavedPeriod, type TradeSim } from './simSnapshot.ts';

const period: SavedPeriod = { mode: 'thisWeek', round: null, start: '2027-03-01', end: '2027-03-07', name: 'This Week' };
const sim = (over: Partial<TradeSim> = {}): TradeSim => ({ roster: [{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: true }], adds: ['x'], drops: ['a'], period, ...over });
const base = (): AppState => reducer(reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] }), { type: 'scenario', scenario: { drops: ['a'], adds: ['x'] } });
const mSim: MatchupSim = {
  opponentName: 'Rivals', period,
  me: { entries: [{ playerId: 'a', onIr: false }], days: { '2027-03-01': { 'C#0': 'a', 'G#0': null } } },
  opponent: { entries: [{ playerId: 'x', onIr: false }], days: { '2027-03-01': { 'C#0': 'x', 'G#0': null } } },
};

describe('Trade Lab saved simulation', () => {
  it('Simulate Trade saves the trade; editing the draft afterwards leaves the saved one alone, and the two compare as different', () => {
    let s = base();
    const simulated = sim({ roster: s.roster });
    s = reducer(s, { type: 'tradeSimulate', sim: simulated });
    expect(s.tradeSim).toEqual(simulated);
    const live = () => ({ roster: s.roster, adds: s.scenario.adds, drops: s.scenario.drops });
    expect(sameTradeInputs(s.tradeSim!, live())).toBe(true);
    s = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: [] } });
    expect(s.tradeSim).toEqual(simulated); // untouched by the edit
    expect(sameTradeInputs(s.tradeSim!, live())).toBe(false);
    s = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: ['x'] } });
    expect(sameTradeInputs(s.tradeSim!, live())).toBe(true); // changing it back is no change
  });
  it('a roster change counts as a change of the trade; the order of adds and drops does not', () => {
    const a = sim({ adds: ['x', 'y'], drops: ['a', 'b'] });
    expect(sameTradeInputs(a, { roster: a.roster, adds: ['y', 'x'], drops: ['b', 'a'] })).toBe(true);
    expect(sameTradeInputs(a, { roster: [...a.roster, { playerId: 'c', onIr: false }], adds: a.adds, drops: a.drops })).toBe(false);
    expect(sameTradeInputs(a, { roster: [{ playerId: 'a', onIr: true }, a.roster[1]!], adds: a.adds, drops: a.drops })).toBe(false);
  });
  it('applying the trade (Update Roster) clears the saved simulation; the period follows the bar and is saved only while a simulation exists', () => {
    let s = reducer(base(), { type: 'tradeSimulate', sim: sim() });
    s = reducer(s, { type: 'tradeSimPeriod', period: { ...period, mode: 'week', name: 'Next Week' } });
    expect(s.tradeSim!.period?.name).toBe('Next Week');
    expect(reducer(initialState(), { type: 'tradeSimPeriod', period }).tradeSim).toBeNull();
    s = reducer(s, { type: 'scenarioApply' });
    expect(s.tradeSim).toBeNull();
    expect(s.scenario).toEqual({ drops: [], adds: [] });
  });
  it('survives a reload (serialize and deserialize) and is dropped when malformed', () => {
    const s = reducer(base(), { type: 'tradeSimulate', sim: sim() });
    expect(deserialize(serialize(s)).state.tradeSim).toEqual(sim());
    for (const bad of [null, 'x', { roster: 'no', adds: ['x'], drops: ['a'] }, { roster: [], adds: [], drops: ['a'] }, { roster: [], adds: ['x'], drops: [] }]) {
      const raw = JSON.parse(serialize(s));
      raw.tradeSim = bad;
      expect(deserialize(JSON.stringify(raw)).state.tradeSim).toBeNull();
    }
    expect(loadTradeSim({ ...sim(), period: { mode: 'nope' } }, (v) => (Array.isArray(v) ? [] : undefined), loadSavedRate)?.period).toBeNull();
  });
  it('does not touch the roster, lineups or Matchup Planner state', () => {
    const s = base();
    const t = reducer(s, { type: 'tradeSimulate', sim: sim() });
    expect({ ...t, tradeSim: null }).toEqual(s);
  });
});

describe('Matchup Planner saved simulation and period', () => {
  it('Simulate saves a snapshot that later edits to the opponent and lineups do not change', () => {
    let s = reducer(initialState(), { type: 'matchupSimulate', sim: mSim });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['y'] } });
    s = reducer(s, { type: 'matchupOpponentName', name: 'Other' });
    s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: '2027-03-01', override: { start: [], sit: [], lineup: { 'C#0': 'y' } } });
    expect(s.matchup.sim).toEqual(mSim);
    expect(s.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['y']);
  });
  it('the opponent name keeps spaces and ordinary characters as typed; a blank name is no name', () => {
    let s = reducer(initialState(), { type: 'matchupOpponentName', name: 'Team ' });
    expect(s.matchup.opponent.name).toBe('Team ');
    s = reducer(s, { type: 'matchupOpponentName', name: 'Team Rocket & Co. #1' });
    expect(s.matchup.opponent.name).toBe('Team Rocket & Co. #1');
    s = reducer(s, { type: 'matchupOpponentName', name: '   ' });
    expect(s.matchup.opponent.name).toBeUndefined();
    expect(deserialize(serialize(reducer(s, { type: 'matchupOpponentName', name: 'Los Gatos  FC' }))).state.matchup.opponent.name).toBe('Los Gatos  FC');
  });
  it('the planned period is saved and survives a reload', () => {
    const s = reducer(initialState(), { type: 'matchupSetPeriod', period });
    expect(deserialize(serialize(s)).state.matchup.period).toEqual(period);
  });
  it('New Matchup clears the opponent, their lineups, the saved simulation and the period, and keeps what belongs to Games Optimizer', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a'] });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } });
    s = reducer(s, { type: 'matchupOpponentName', name: 'Rivals' });
    s = reducer(s, { type: 'matchupSetPeriod', period });
    s = reducer(s, { type: 'matchupSimulate', sim: mSim });
    const kept = { ...s.matchup.me.vacated };
    const n = reducer(s, { type: 'matchupNew' });
    expect(n.matchup.opponent).toEqual({ roster: [], intervals: [], overrides: {} });
    expect(n.matchup.sim).toBeUndefined();
    expect(n.matchup.period).toBeUndefined();
    expect({ ...n.matchup.me.vacated }).toEqual(kept);
    expect(n.roster).toEqual(s.roster);
  });
  it('survives a reload and a malformed snapshot is dropped without losing the rest of the matchup', () => {
    let s = reducer(initialState(), { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } });
    s = reducer(s, { type: 'matchupSimulate', sim: mSim });
    expect(deserialize(serialize(s)).state.matchup.sim).toEqual(mSim);
    for (const bad of [null, 5, { ...mSim, period: null }, { ...mSim, me: { entries: [], days: {} } }, { ...mSim, opponent: 'x' }]) {
      const raw = JSON.parse(serialize(s));
      raw.matchup.sim = bad;
      const back = deserialize(JSON.stringify(raw)).state;
      expect(back.matchup.sim).toBeUndefined();
      expect(back.matchup.opponent.roster).toHaveLength(1);
    }
  });
  it('a player id that now resolves under another id is rewritten in the saved snapshot too', () => {
    const m = reducer(initialState(), { type: 'matchupSimulate', sim: mSim }).matchup;
    expect(matchupIdMigrations(m, (id) => (id === 'x' ? { id: 'nhl-1' } : { id })).map((x) => x.to)).toEqual(['nhl-1']);
    const moved = migrateMatchupId(m, 'x', 'nhl-1');
    expect(moved.sim!.opponent.entries[0]!.playerId).toBe('nhl-1');
    expect(moved.sim!.opponent.days['2027-03-01']).toEqual({ 'C#0': 'nhl-1', 'G#0': null });
    expect(moved.sim!.me).toEqual(mSim.me);
  });
});

describe('saved period loading', () => {
  it('accepts a valid period and rejects invalid modes and dates', () => {
    expect(loadSavedPeriod(period)).toEqual(period);
    expect(loadSavedPeriod({ ...period, mode: 'nope' })).toBeNull();
    expect(loadSavedPeriod({ ...period, start: '2027-03-09' })).toBeNull();
    expect(loadSavedPeriod({ ...period, end: 'x' })).toBeNull();
    expect(samePeriod(period, { ...period })).toBe(true);
    expect(samePeriod(period, { ...period, round: 'r1' })).toBe(false);
  });
  it('the matchup sim loader keeps only well-formed lineups', () => {
    const roster = (v: unknown) => (Array.isArray(v) ? (v as { playerId: string; onIr: boolean }[]) : undefined);
    const loaded = loadMatchupSim({ ...mSim, me: { entries: mSim.me.entries, days: { '2027-03-01': { 'C#0': 'a', 'G#0': 5 }, 'bad-date': { 'C#0': 'a' } } } }, roster);
    expect(loaded?.me.days).toEqual({ '2027-03-01': { 'C#0': 'a', 'G#0': null } });
  });
});
