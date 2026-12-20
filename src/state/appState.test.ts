import { describe, expect, it } from 'vitest';
import { expandSeats, optimizeRange } from '../domain/optimizer.ts';
import { toLineupPlayers, validateRoster } from '../domain/roster.ts';
import { DEFAULT_LEAGUE, DEFAULT_PERIODS, isLeagueComplete, validateLeague } from '../domain/league.ts';
import { player as lp, sched, slots } from '../domain/testUtils.ts';
import type { LeagueConfig, Player } from '../domain/types.ts';
import { DEFAULT_SCORING } from '../domain/scoring.ts';
import { STORAGE_KEY, customInsightsReady, deserialize, effectiveState, initialState, proposedRoster, reducer, serialize, setupNeeds, storageKeyFor, type AppState } from './appState.ts';
import { evaluateSavedRoster } from '../data/evaluatorData.ts';
import { statusOn, type RosterEvent } from '../domain/rosterTimeline.ts';

const CONFIRMED = { ...DEFAULT_SCORING, confirmed: true };

const P = (id: string, team: string, positions: Player['positions'] = ['C']): Player => ({ id, name: id, team, positions, eligibilitySource: 'nhl' });

describe('hypothetical transactions (spec case 11)', () => {
  const players = new Map([
    ['a', P('a', 'AAA')],
    ['b', P('b', 'BBB')],
    ['c', P('c', 'CCC')],
  ]);
  const schedule = sched([
    ['2027-03-01', 'AAA', 'XXX'],
    ['2027-03-02', 'BBB', 'YYY'],
    ['2027-03-03', 'CCC', 'ZZZ'],
    ['2027-03-04', 'CCC', 'XXX'],
  ]);
  const league = { slots: slots({ C: ['C'] }) };
  const usable = (entries: AppState['roster']) =>
    optimizeRange('2027-03-01', '2027-03-07', toLineupPlayers(entries, players), league, schedule).usable;

  it('dropping b for c updates the proposal without touching the saved roster', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    const before = s.roster;
    s = reducer(s, { type: 'scenario', scenario: { drops: ['b'], adds: ['c'] } });
    expect(s.roster).toBe(before);
    expect(usable(s.roster)).toBe(2);
    expect(usable(proposedRoster(s))).toBe(3);

    // Removing the drop and the add individually returns the proposal to the current roster.
    s = reducer(s, { type: 'scenario', scenario: { drops: [], adds: [] } });
    expect(proposedRoster(s)).toEqual(before);

    // Update Roster makes the proposal the roster and clears the scenario.
    s = reducer(s, { type: 'scenario', scenario: { drops: ['b'], adds: ['c'] } });
    s = reducer(s, { type: 'scenarioApply' });
    expect(s.roster.map((e) => e.playerId)).toEqual(['a', 'c']);
    expect(s.scenario).toEqual({ drops: [], adds: [] });
  });

  it('daily choices survive unrelated edits and are cleared per date on reset', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: ['b'], sit: [] } });
    s = reducer(s, { type: 'setManual', date: '2027-03-20', override: { start: [], sit: ['a'] } });
    s = reducer(s, { type: 'updateEntry', id: 'a', patch: { preferred: true } });
    s = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: [] } });
    expect(Object.keys(s.manual)).toEqual(['2027-03-01', '2027-03-20']);
    // Period and custom-range changes keep choices on their own dates; they only apply when a window includes that date.
    s = reducer(s, { type: 'setPeriods', periods: [{ id: 'r1', name: 'Round 1', start: '2027-03-10', end: '2027-03-15' }] });
    s = reducer(s, { type: 'setCustom', start: '2027-03-02', end: '2027-03-03' });
    expect(s.manual).toEqual({ '2027-03-01': { start: ['b'], sit: [] }, '2027-03-20': { start: [], sit: ['a'] } });
    s = reducer(s, { type: 'clearManual', dates: ['2027-03-01'] });
    expect(Object.keys(s.manual)).toEqual(['2027-03-20']);
  });

  it('Trade Lab: a proposed roster keeps IR players valid without any injury mark', () => {
    const roster = [
      { playerId: 'a', onIr: false },
      { playerId: 'b', onIr: true },
      { playerId: 'c', onIr: true },
    ];
    const ps = new Map([['a', P('a', 'AAA')], ['b', P('b', 'BBB')], ['c', P('c', 'CCC')], ['d', P('d', 'AAA')]]);
    const proposed = proposedRoster({ roster, scenario: { drops: ['a'], adds: ['d'] } });
    expect(proposed).toEqual([{ playerId: 'b', onIr: true }, { playerId: 'c', onIr: true }, { playerId: 'd', onIr: false }]);
    expect(validateRoster(proposed, ps, DEFAULT_LEAGUE)).toEqual([]);
    // The IR slot limit still applies.
    expect(validateRoster(proposed, ps, { ...DEFAULT_LEAGUE, irSlots: 1 })).toEqual([{ kind: 'over-ir', count: 2, limit: 1 }]);
  });
});

describe('persistence (spec case 12)', () => {
  it('round-trips the saved state', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
    s = reducer(s, { type: 'setLeague', league: { ...s.league, rosterSize: 18, irSlots: 3 } });
    s = reducer(s, { type: 'setCustom', start: '2027-03-01', end: '2027-03-10' });
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: ['a'], sit: ['b'] } });
    s = reducer(s, { type: 'updateEntry', id: 'a', patch: { preferred: true } });
    s = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: ['c'] } });
    const { state, notice } = deserialize(serialize(s));
    expect(notice).toBeUndefined();
    expect(state).toEqual(s);
  });

  it('recovers from malformed or partial data without losing valid parts', () => {
    expect(deserialize('{not json').notice).toBe('Your saved data couldn’t be read, so the app started fresh.');
    const bad = JSON.stringify({ roster: [{ playerId: 'x', onIr: true }, { nope: 1 }, { playerId: 'x' }], league: { slots: 'broken' }, periods: [{ id: 'r1', name: 'R1', start: '2027-02-30', end: '2027-03-01' }] });
    const { state, notice } = deserialize(bad);
    expect(state.roster).toEqual([{ playerId: 'x', onIr: true }]);
    // Saved data = an existing user: an unreadable league falls back to the standard defaults, not to blank.
    expect(state.league).toEqual(DEFAULT_LEAGUE);
    expect(state.periods).toEqual(initialState().periods);
    expect(notice).toMatch(/league settings and playoff dates/);
  });

  it('restores priorities and daily choices after a reload, and upgrades older saved lineups', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { preferred: true } });
    s = reducer(s, { type: 'setManual', date: '2027-03-05', override: { start: ['a'], sit: ['b'] } });
    const reloaded = deserialize(serialize(s)).state;
    expect(reloaded.roster).toEqual([{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: false, preferred: true }]);
    expect(reloaded.manual).toEqual({ '2027-03-05': { start: ['a'], sit: ['b'] } });
    // Old format: a full lineup per date (seat → player). Its players become that date's starts.
    const old = JSON.stringify({ roster: [{ playerId: 'a', onIr: false }], manual: { '2027-03-05': { 'C#0': 'a', 'G#0': 'g' }, '2027-03-06': {}, bad: { x: 'a' } } });
    expect(deserialize(old).state.manual).toEqual({ '2027-03-05': { start: ['a', 'g'], sit: [] } });
  });

  it('loads saves from before IR simplification: the old injured mark and IR rule are dropped, everything else is kept', () => {
    const legacy = {
      version: 1,
      league: { rosterSize: 18, irSlots: 3, irEligibility: 'injured', slots: DEFAULT_LEAGUE.slots },
      selection: 'all',
      roster: [
        { playerId: 'a', onIr: false, preferred: true, positionsOverride: ['C', 'LW'] },
        { playerId: 'b', onIr: true, markedInjured: true },
        { playerId: 'c', onIr: true }, // on IR without the old mark (previously warned)
        { playerId: 'd', onIr: false, markedInjured: true }, // active with a leftover mark
      ],
      manual: { '2027-03-05': { start: ['a'], sit: ['d'] } },
      scenario: { drops: ['d'], adds: ['e'] },
    };
    const { state, notice } = deserialize(JSON.stringify(legacy));
    expect(notice).toBeUndefined();
    expect(state.league).toEqual({ rosterSize: 18, irSlots: 3, slots: DEFAULT_LEAGUE.slots });
    expect(state.roster).toEqual([
      { playerId: 'a', onIr: false, preferred: true, positionsOverride: ['C', 'LW'] },
      { playerId: 'b', onIr: true },
      { playerId: 'c', onIr: true },
      { playerId: 'd', onIr: false },
    ]);
    expect(state.manual).toEqual(legacy.manual);
    expect(state.scenario).toEqual(legacy.scenario);
    // Saving again writes no legacy fields.
    expect(serialize(state)).not.toMatch(/markedInjured|irEligibility/);
    // 'Any Player' saves load the same way.
    expect(deserialize(JSON.stringify({ ...legacy, league: { ...legacy.league, irEligibility: 'any' } })).state.league).toEqual(state.league);
  });

  it('starts fresh with nothing saved', () => {
    expect(deserialize(null)).toEqual({ state: initialState() });
  });
});

describe('roster operations', () => {
  it('clear roster removes every player and nothing else, and stays cleared after reload', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] });
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
    s = reducer(s, { type: 'setLeague', league: { ...s.league, rosterSize: 18, irSlots: 3 } });
    s = reducer(s, { type: 'setCustom', start: '2027-03-01', end: '2027-03-10' });
    s = reducer(s, { type: 'addCustomPlayer', player: { id: 'custom-1', name: 'New Guy', team: 'TOR', positions: ['C'], eligibilitySource: 'user' } });
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: ['a'], sit: [] } });
    s = reducer(s, { type: 'scenario', scenario: { drops: ['a'], adds: ['z'] } });

    const cleared = reducer(s, { type: 'clearRoster' });
    expect(cleared.roster).toEqual([]);
    expect(cleared.manual).toEqual({});
    expect(cleared.scenario).toEqual({ drops: [], adds: ['z'] });
    // Unrelated data is untouched.
    expect(cleared.league).toBe(s.league);
    expect(cleared.periods).toBe(s.periods);
    expect(cleared.custom).toBe(s.custom);
    expect(cleared.selection).toBe(s.selection);
    expect(cleared.customPlayers).toBe(s.customPlayers);
    // Persisted state reloads empty.
    expect(deserialize(serialize(cleared)).state.roster).toEqual([]);
  });


  it('roster changes keep daily choices consistent; league changes keep the roster', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'a'] });
    expect(s.roster).toHaveLength(3);
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: ['a', 'b'], sit: [] } });
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: ['c'], sit: [] } });
    // IR keeps the choice (the optimizer reports it as not applying while the player is on IR).
    s = reducer(s, { type: 'updateEntry', id: 'a', patch: { onIr: true } });
    expect(s.manual['2027-03-01']).toEqual({ start: ['a', 'b'], sit: [] });
    // Removing a player removes their choices; a date left with none becomes automatic again.
    s = reducer(s, { type: 'removePlayer', id: 'c' });
    expect(s.manual['2027-03-02']).toBeUndefined();
    // A player id migration carries choices and priority to the new id.
    s = reducer(s, { type: 'updateEntry', id: 'b', patch: { preferred: true } });
    s = reducer(s, { type: 'replacePlayer', from: 'b', to: 'b2' });
    expect(s.manual['2027-03-01']).toEqual({ start: ['a', 'b2'], sit: [] });
    expect(s.roster.find((e) => e.playerId === 'b2')).toEqual({ playerId: 'b2', onIr: false, preferred: true });
    // Un-preferring stores nothing.
    s = reducer(s, { type: 'updateEntry', id: 'b2', patch: { preferred: false } });
    expect(s.roster.find((e) => e.playerId === 'b2')).toEqual({ playerId: 'b2', onIr: false });
    // An empty choice set clears the date.
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: [], sit: [] } });
    expect(s.manual).toEqual({});
    s = reducer(s, { type: 'setLeague', league: { ...s.league, rosterSize: 1 } });
    expect(s.roster).toHaveLength(2); // conflicts are reported, never auto-removed
  });

  it('IR players never add active capacity in the optimizer', () => {
    const players = new Map([['a', P('a', 'AAA')], ['b', P('b', 'AAA')]]);
    const r = optimizeRange(
      '2027-03-01',
      '2027-03-01',
      toLineupPlayers([{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: true }], players),
      { slots: slots({ C: [2, ['C']] }) },
      sched([['2027-03-01', 'AAA', 'BBB']]),
    );
    expect(r.usable).toBe(1);
    expect(lp('x', 'AAA', ['C']).onIr).toBe(false);
  });
});

describe('exact daily lineups in saved state', () => {
  it('survive a reload, and a removed player leaves their seat empty', () => {
    let s = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    s = reducer(s, { type: 'setManual', date: '2027-03-01', override: { start: ['b'], sit: [], lineup: { 'C#0': 'b', 'G#0': null } } });
    expect(deserialize(serialize(s)).state.manual['2027-03-01']!.lineup).toEqual({ 'C#0': 'b', 'G#0': null });
    s = reducer(s, { type: 'removePlayer', id: 'b' });
    expect(s.manual['2027-03-01']!.lineup).toEqual({ 'C#0': null, 'G#0': null });
  });
});

describe('changes saved by another tab', () => {
  it('load replaces this tab’s state with the saved one (e.g. a reset made in another tab)', () => {
    let here = reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
    here = reducer(here, { type: 'setManual', date: '2027-03-01', override: { start: ['a'], sit: [], lineup: { 'C#0': 'a' } } });
    const saved = deserialize(serialize(reducer(here, { type: 'clearManual', dates: ['2027-03-01'] }))).state;
    const next = reducer(here, { type: 'load', state: saved });
    expect(next.manual).toEqual({});
    expect(next.roster).toEqual(here.roster);
  });
});

describe('storage key per site', () => {
  it('the live site and local runs keep the original key; the testing site has its own', () => {
    expect(storageKeyFor('/fantasy-hockey-schedule-optimizer/')).toBe('playoff-optimizer:v1');
    expect(storageKeyFor('/')).toBe('playoff-optimizer:v1');
    expect(storageKeyFor('/fantasy-hockey-schedule-optimizer-testing/')).toBe('playoff-optimizer-testing:v1');
    expect(STORAGE_KEY).toBe('playoff-optimizer:v1'); // tests run with the default base
  });
});

describe('new-user league setup and completion marks (2026-11-26)', () => {
  const complete = (l: LeagueConfig) => validateLeague(l).length === 0;

  it('a new user starts with blank roster size, IR slots and slot counts, but the default playoff rounds', () => {
    const s = initialState();
    expect(Number.isNaN(s.league.rosterSize)).toBe(true);
    expect(Number.isNaN(s.league.irSlots)).toBe(true);
    expect(s.league.slots.map((x) => x.id)).toEqual(DEFAULT_LEAGUE.slots.map((x) => x.id));
    expect(s.league.slots.every((x) => Number.isNaN(x.count))).toBe(true);
    expect(s.league.slots.map((x) => x.accepts)).toEqual(DEFAULT_LEAGUE.slots.map((x) => x.accepts));
    expect(s.periods).toEqual(DEFAULT_PERIODS);
    expect(s.selection).toBe(DEFAULT_PERIODS[0]!.id);
    expect(isLeagueComplete(s.league)).toBe(false);
    expect(validateLeague(s.league, { allowBlank: true })).toEqual([]);
  });

  it('a blank or partly filled league survives a reload as is, with no reset notice', () => {
    let s = initialState();
    s = reducer(s, { type: 'setLeague', league: { ...s.league, rosterSize: 18, slots: s.league.slots.map((x) => (x.id === 'C' ? { ...x, count: 3 } : x)) } });
    const raw = serialize(s);
    expect(raw).toContain('"irSlots":null');
    const { state, notice } = deserialize(raw);
    expect(notice).toBeUndefined();
    expect(state.league.rosterSize).toBe(18);
    expect(Number.isNaN(state.league.irSlots)).toBe(true);
    expect(state.league.slots.find((x) => x.id === 'C')!.count).toBe(3);
    expect(Number.isNaN(state.league.slots.find((x) => x.id === 'G')!.count)).toBe(true);
  });

  it("an existing user's saved league and roster load untouched (never replaced by the blank league)", () => {
    const saved = {
      version: 1,
      league: { rosterSize: 16, irSlots: 1, slots: [{ id: 'F', label: 'F', count: 6, accepts: ['C', 'LW', 'RW'] }, { id: 'G', label: 'G', count: 1, accepts: ['G'] }] },
      periods: [{ id: 'p1', name: 'Week A', start: '2027-03-01', end: '2027-03-07' }],
      selection: 'p1',
      roster: [{ playerId: 'a', onIr: false }],
    };
    const { state, notice } = deserialize(JSON.stringify(saved));
    expect(notice).toBeUndefined();
    expect(state.league).toEqual(saved.league);
    expect(state.periods).toEqual(saved.periods);
    expect(state.roster).toEqual(saved.roster);
    // Saved before scoring categories existed: preselected, unconfirmed, so League Settings is marked.
    expect(state.scoring).toEqual(DEFAULT_SCORING);
    expect(setupNeeds(state)).toEqual({ league: true, roster: false });
    expect(setupNeeds({ ...state, scoring: CONFIRMED })).toEqual({ league: false, roster: false });
    // A save made before this change (standard defaults) stays the standard defaults.
    const old = deserialize(JSON.stringify({ league: DEFAULT_LEAGUE, roster: [], scoring: CONFIRMED })).state;
    expect(old.league).toEqual(DEFAULT_LEAGUE);
    expect(setupNeeds(old)).toEqual({ league: false, roster: true });
  });

  it('invalid saved values are still rejected (a missing field is not treated as blank)', () => {
    const { rosterSize: _omit, ...noSize } = DEFAULT_LEAGUE;
    expect(deserialize(JSON.stringify({ league: noSize })).state.league).toEqual(DEFAULT_LEAGUE);
    expect(deserialize(JSON.stringify({ league: { ...DEFAULT_LEAGUE, irSlots: -1 } })).notice).toMatch(/league settings/);
  });

  it('the two marks clear independently, only by completing their own section', () => {
    let s = reducer(initialState(), { type: 'setScoring', scoring: CONFIRMED });
    expect(setupNeeds(s)).toEqual({ league: true, roster: true });
    s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a'] });
    expect(setupNeeds(s)).toEqual({ league: true, roster: false });
    // Partly filled is not complete.
    s = reducer(s, { type: 'setLeague', league: { ...s.league, rosterSize: 20, irSlots: 2 } });
    expect(setupNeeds(s).league).toBe(true);
    s = reducer(s, { type: 'setLeague', league: DEFAULT_LEAGUE });
    expect(setupNeeds(s)).toEqual({ league: false, roster: false });
    // League first, roster still marked.
    let t = reducer(reducer(initialState(), { type: 'setScoring', scoring: CONFIRMED }), { type: 'setLeague', league: DEFAULT_LEAGUE });
    expect(setupNeeds(t)).toEqual({ league: false, roster: true });
    t = reducer(t, { type: 'addPlayers', source: 'import', ids: ['a'] });
    t = reducer(t, { type: 'clearRoster' });
    expect(setupNeeds(t)).toEqual({ league: false, roster: true });
    expect(complete(t.league)).toBe(true);
  });

  it('scoring categories: preselected, confirmed only by saving, and required for Custom Insights', () => {
    const s = initialState();
    expect(s.scoring.confirmed).toBe(false);
    expect(s.scoring.skater).toContain('shp');
    let ready = reducer(reducer(s, { type: 'setLeague', league: DEFAULT_LEAGUE }), { type: 'addPlayers', source: 'import', ids: ['a'] });
    expect(customInsightsReady(ready)).toBe(false); // categories not confirmed
    ready = reducer(ready, { type: 'setScoring', scoring: { ...CONFIRMED, skater: ['g', 'hit'] } });
    expect(customInsightsReady(ready)).toBe(true);
    expect(customInsightsReady(reducer(ready, { type: 'clearRoster' }))).toBe(false);
    // Round trip, and tolerant loading of odd saved values.
    expect(deserialize(serialize(ready)).state.scoring).toEqual({ skater: ['g', 'hit'], goalie: DEFAULT_SCORING.goalie, confirmed: true });
    expect(deserialize(JSON.stringify({ scoring: { skater: [], goalie: [], confirmed: true } })).state.scoring.confirmed).toBe(false);
    expect(deserialize(JSON.stringify({ scoring: 'x' })).state.scoring).toEqual(DEFAULT_SCORING);
    expect(deserialize(JSON.stringify({ scoring: { skater: ['g', 'nope'], goalie: [], confirmed: true } })).state.scoring).toEqual({ skater: ['g'], goalie: [], confirmed: false });
  });

  it('an incomplete league yields no lineup seats and no roster-limit warnings', () => {
    const s = initialState();
    expect(expandSeats(s.league.slots)).toEqual([]);
    expect(validateRoster([{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: true }], new Map([['a', P('a', 'TOR')], ['b', P('b', 'TOR')]]), s.league)).toEqual([]);
  });
});

describe('default scoring categories (2026-11-30)', () => {
  const OLD = { skater: ['g', 'a', 'pts', 'ppp', 'shp', 'stp', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'atoi'], goalie: ['w', 'sv', 'svpct', 'gaa', 'so'] };
  it('a genuinely new user starts with the recommended 7 skater and 4 goalie categories, unconfirmed', () => {
    const s = initialState();
    expect(s.scoring).toEqual({ skater: ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'], goalie: ['w', 'svpct', 'gaa', 'so'], confirmed: false });
    expect(deserialize(null).state.scoring).toEqual(s.scoring);
  });
  it('categories already saved are kept exactly, confirmed or not (the old 14/5 selection included)', () => {
    for (const confirmed of [true, false]) {
      const { state } = deserialize(JSON.stringify({ league: DEFAULT_LEAGUE, roster: [], scoring: { ...OLD, confirmed } }));
      expect(state.scoring).toEqual({ ...OLD, confirmed });
    }
    const custom = { skater: ['g', 'pm'], goalie: ['w'], confirmed: true };
    expect(deserialize(JSON.stringify({ scoring: custom })).state.scoring).toEqual(custom);
  });
  it('customizing and saving still works and round-trips, without touching the league or rounds', () => {
    const s = initialState();
    const next = reducer(s, { type: 'setScoring', scoring: { skater: ['g', 'a', 'hit'], goalie: ['w', 'so'], confirmed: true } });
    expect(next.league).toEqual(s.league);
    expect(next.periods).toEqual(s.periods);
    expect(deserialize(serialize(next)).state.scoring).toEqual({ skater: ['g', 'a', 'hit'], goalie: ['w', 'so'], confirmed: true });
  });
});

describe('playoff dates review (2026-12-01)', () => {
  it('a new user has the default dates, unreviewed; that is a prompt, not a missing setting', () => {
    const s = initialState();
    expect(s.periods).toEqual(DEFAULT_PERIODS);
    expect(s.periodsReviewed).toBe(false);
    const done = { ...s, league: structuredClone(DEFAULT_LEAGUE), scoring: { ...DEFAULT_SCORING, confirmed: true }, roster: [{ playerId: 'x', onIr: false }] };
    expect(setupNeeds(done)).toEqual({ league: false, roster: false }); // unreviewed dates never set the amber mark
  });
  it('saving the playoff rounds (League Settings Save) confirms them, whether or not the dates changed', () => {
    const s = reducer(initialState(), { type: 'setPeriods', periods: structuredClone(DEFAULT_PERIODS) });
    expect(s.periodsReviewed).toBe(true);
    expect(s.periods).toEqual(DEFAULT_PERIODS); // the defaults are kept, never blanked
    expect(deserialize(serialize(s)).state.periodsReviewed).toBe(true);
    expect(deserialize(serialize(initialState())).state.periodsReviewed).toBe(false);
  });
  it('existing saves: reviewed only by an explicit confirmation or by dates that differ from the defaults, never inferred from other settings', () => {
    const base = { league: DEFAULT_LEAGUE, roster: [{ playerId: 'x', onIr: false }], periods: DEFAULT_PERIODS };
    const reviewed = (o: object) => deserialize(JSON.stringify({ ...base, ...o })).state.periodsReviewed;
    const custom = [{ id: 'p', name: 'W', start: '2027-03-01', end: '2027-03-07' }];
    // Confirmed categories, a saved league and a roster say nothing about the dates: the prompt shows.
    expect(reviewed({ scoring: { ...DEFAULT_SCORING, confirmed: true } })).toBe(false);
    expect(reviewed({ scoring: { ...DEFAULT_SCORING, confirmed: true }, periodsReviewed: false })).toBe(false);
    expect(reviewed({ scoring: DEFAULT_SCORING })).toBe(false);
    expect(deserialize(JSON.stringify({ ...base })).state.periodsReviewed).toBe(false); // no scoring saved at all
    // Dates that differ from the defaults are already customized, with or without the flag.
    expect(reviewed({ scoring: { ...DEFAULT_SCORING, confirmed: true }, periods: custom })).toBe(true);
    expect(reviewed({ scoring: DEFAULT_SCORING, periods: custom, periodsReviewed: false })).toBe(true);
    // An explicit confirmation, even with the default dates, stays.
    expect(reviewed({ scoring: DEFAULT_SCORING, periodsReviewed: true })).toBe(true);
    // The explicit confirmation is made by saving League Settings, and survives a reload.
    const saved = reducer(deserialize(JSON.stringify({ ...base, scoring: { ...DEFAULT_SCORING, confirmed: true } })).state, { type: 'setPeriods', periods: structuredClone(DEFAULT_PERIODS) });
    expect(saved.periodsReviewed).toBe(true);
    expect(deserialize(serialize(saved)).state.periodsReviewed).toBe(true);
  });
});

describe('league eligibility overrides persistence (2026-12-02)', () => {
  it('existing saves without overrides load with none', () => {
    expect(deserialize(JSON.stringify({ version: 1 })).state.eligibility).toEqual({});
    expect(initialState().eligibility).toEqual({});
  });
  it('overrides survive a save and reload, and a malformed block falls back without touching the rest', () => {
    const st = reducer(initialState(), { type: 'setEligibility', eligibility: { 'nhl-8479314': ['LW', 'RW'] } });
    expect(deserialize(serialize(st)).state.eligibility).toEqual({ 'nhl-8479314': ['LW', 'RW'] });
    const bad = JSON.parse(serialize(st));
    bad.eligibility = { 'nhl-1': ['G', 'C'], 'nhl-2': [], 'nhl-3': ['RW'], x: 'nope' };
    const loaded = deserialize(JSON.stringify(bad));
    expect(loaded.state.eligibility).toEqual({ 'nhl-3': ['RW'] });
    bad.eligibility = 'garbage';
    expect(deserialize(JSON.stringify(bad)).state.eligibility).toEqual({});
  });
  it('is independent of the roster, lineups and clearing the roster', () => {
    let st = reducer(initialState(), { type: 'setEligibility', eligibility: { 'nhl-1': ['C'] } });
    st = reducer(st, { type: 'addPlayers', source: 'import', ids: ['nhl-1'] });
    st = reducer(st, { type: 'clearRoster' });
    expect(st.eligibility).toEqual({ 'nhl-1': ['C'] });
  });
});

describe('roster events: the roster book, dated drops and migration (Matchup Planner 2.0, Batch 1)', () => {
  const ev = (playerId: string, date: string | null, status: RosterEvent['status']): RosterEvent => ({ playerId, date, status });
  const withEvents = (events: RosterEvent[], roster = ['a', 'b', 'c']): AppState => {
    const s = reducer({ ...initialState(), league: DEFAULT_LEAGUE }, { type: 'addPlayers', source: 'import', ids: roster });
    return { ...s, rosterEvents: events };
  };
  const ids = (s: AppState) => s.roster.map((e) => e.playerId);

  it('legacy saves have no events and load as before; events round-trip; malformed ones are skipped', () => {
    const legacy = JSON.parse(serialize(reducer(initialState(), { type: 'addPlayers', source: 'import', ids: ['a'] })));
    delete legacy.rosterEvents;
    const loaded = deserialize(JSON.stringify(legacy)).state;
    expect(loaded.rosterEvents).toEqual([]);
    expect(ids(loaded)).toEqual(['a']);
    const s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-09', 'out')]);
    expect(deserialize(serialize(s)).state.rosterEvents).toEqual(s.rosterEvents);
    const bad = JSON.parse(serialize(s));
    bad.rosterEvents = [ev('a', null, 'active'), { playerId: 'a', date: 'soon', status: 'out' }, 7, { playerId: 'b', date: '2027-03-09', status: 'ir' }];
    expect(deserialize(JSON.stringify(bad)).state.rosterEvents).toEqual([ev('a', null, 'active'), ev('b', '2027-03-09', 'ir')]);
    expect(initialState().rosterEvents).toEqual([]);
  });

  it('with no events nothing changes: removal still deletes, Clear Roster still clears, replacement still renames, and no events appear', () => {
    let s = reducer({ ...initialState(), league: DEFAULT_LEAGUE }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] });
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: [], sit: [], lineup: { C: 'a', X: 'b' } } });
    const removed = reducer(s, { type: 'removePlayer', id: 'a', date: '2027-03-05' });
    expect(ids(removed)).toEqual(['b', 'c']);
    expect(removed.manual['2027-03-02']!.lineup).toEqual({ C: null, X: 'b' });
    expect(removed.rosterEvents).toEqual([]);
    const cleared = reducer(s, { type: 'clearRoster', date: '2027-03-05' });
    expect(cleared.roster).toEqual([]);
    expect(cleared.manual).toEqual({});
    expect(cleared.rosterEvents).toEqual([]);
    const replaced = reducer(s, { type: 'replacePlayer', from: 'a', to: 'z' });
    expect(ids(replaced)).toEqual(['z', 'b', 'c']);
    expect(replaced.rosterEvents).toEqual([]);
    expect(effectiveState(s, '2027-03-05')).toBe(s); // the same object: nothing downstream sees a difference
  });

  it('the effective state is the roster of today: a scheduled change shows only when its date arrives', () => {
    const s = withEvents([ev('b', null, 'active'), ev('b', '2027-03-14', 'out'), ev('c', '2027-03-14', 'active'), ev('a', null, 'active'), ev('a', '2027-03-10', 'ir')]);
    expect(ids(effectiveState(s, '2027-03-09'))).toEqual(['a', 'b']);
    expect(effectiveState(s, '2027-03-09').roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
    expect(effectiveState(s, '2027-03-10').roster.find((e) => e.playerId === 'a')!.onIr).toBe(true);
    expect(ids(effectiveState(s, '2027-03-14'))).toEqual(['a', 'c']);
    expect(ids(s)).toEqual(['a', 'b', 'c']); // the stored book is untouched
    expect(setupNeeds(effectiveState(withEvents([ev('a', null, 'active'), ev('a', '2027-03-05', 'out')], ['a']), '2027-03-06')).roster).toBe(true); // everyone dropped: the roster is empty again
  });

  it('an ordinary drop is a dated "out" event: the book entry, earlier events, lineups and attributes all stay', () => {
    let s = withEvents([]);
    s = reducer(s, { type: 'updateEntry', id: 'a', patch: { preferred: true, positionsOverride: ['C'] } });
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: [], sit: [], lineup: { C: 'a' } } });
    const dropped = reducer({ ...s, rosterEvents: [ev('b', null, 'active')] }, { type: 'removePlayer', id: 'a', date: '2027-03-05' });
    expect(ids(dropped)).toEqual(['a', 'b', 'c']); // nothing deleted
    expect(dropped.roster[0]).toMatchObject({ playerId: 'a', preferred: true, positionsOverride: ['C'] });
    expect(dropped.manual).toEqual(s.manual); // past lineups untouched
    expect(dropped.rosterEvents).toEqual([ev('b', null, 'active'), ev('a', null, 'active'), ev('a', '2027-03-05', 'out')]); // a baseline keeps his past
    expect(statusOn(dropped.rosterEvents, dropped.roster[0], 'a', '2027-03-04')).toBe('active');
    expect(statusOn(dropped.rosterEvents, dropped.roster[0], 'a', '2027-03-05')).toBe('out');
    // dropping someone who is already out, or not in the book, adds nothing
    expect(reducer(dropped, { type: 'removePlayer', id: 'a', date: '2027-03-06' }).rosterEvents).toEqual(dropped.rosterEvents);
    expect(reducer(dropped, { type: 'removePlayer', id: 'zzz', date: '2027-03-06' }).rosterEvents).toEqual(dropped.rosterEvents);
    // and a trade-lab draft drop of the player is cleaned up as before
    const draft = reducer({ ...s, rosterEvents: [ev('b', null, 'active')] }, { type: 'scenario', scenario: { drops: ['a'], adds: [] } });
    expect(reducer(draft, { type: 'removePlayer', id: 'a', date: '2027-03-05' }).scenario.drops).toEqual([]);
  });

  it('adding a dropped player again makes them active from the date; a player already rostered, or new, adds no event', () => {
    const s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-05', 'out')]);
    const back = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'new'], date: '2027-03-09' });
    expect(ids(back)).toEqual(['a', 'b', 'c', 'new']);
    expect(back.rosterEvents).toEqual([...s.rosterEvents, ev('a', '2027-03-09', 'active')]);
    expect(statusOn(back.rosterEvents, back.roster[0], 'a', '2027-03-07')).toBe('out'); // the gap stays a gap
    expect(statusOn(back.rosterEvents, back.roster[0], 'a', '2027-03-09')).toBe('active');
  });

  it('an IR change of a player with events is a dated event, not a silently ignored flag', () => {
    const s = withEvents([ev('a', null, 'active')]);
    const ir = reducer(s, { type: 'updateEntry', id: 'a', patch: { onIr: true }, date: '2027-03-06' });
    expect(ir.rosterEvents).toEqual([ev('a', null, 'active'), ev('a', '2027-03-06', 'ir')]);
    expect(effectiveState(ir, '2027-03-05').roster[0]!.onIr).toBe(false);
    expect(effectiveState(ir, '2027-03-06').roster[0]!.onIr).toBe(true);
    // a player with no events keeps the legacy path (the flag itself)
    const legacy = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true }, date: '2027-03-06' });
    expect(legacy.rosterEvents).toEqual(s.rosterEvents);
    expect(legacy.roster.find((e) => e.playerId === 'b')!.onIr).toBe(true);
    // a star change is not an event
    expect(reducer(s, { type: 'updateEntry', id: 'a', patch: { preferred: true } }).rosterEvents).toEqual(s.rosterEvents);
  });

  it('Clear Roster with events keeps everything: the book, the events and the lineups; everyone is dropped from the date', () => {
    let s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-20', 'out')]);
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: [], sit: [], lineup: { C: 'a', X: 'b' } } });
    const cleared = reducer(s, { type: 'clearRoster', date: '2027-03-06' });
    expect(ids(cleared)).toEqual(['a', 'b', 'c']);
    expect(cleared.manual).toEqual(s.manual);
    expect(effectiveState(cleared, '2027-03-05').roster.map((e) => e.playerId)).toEqual(['a', 'b', 'c']); // history before the date is intact
    expect(effectiveState(cleared, '2027-03-06').roster).toEqual([]);
    expect(cleared.rosterEvents.slice(0, 2)).toEqual(s.rosterEvents); // earlier events kept in place
    expect(setupNeeds(effectiveState(cleared, '2027-03-06')).roster).toBe(true);
    // clearing twice adds nothing
    expect(reducer(cleared, { type: 'clearRoster', date: '2027-03-07' }).rosterEvents).toEqual(cleared.rosterEvents);
  });

  it('Applying a trade with events drops and adds by dated events; nothing is deleted and former players do not come back', () => {
    let s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-01', 'out')]);
    s = reducer(s, { type: 'scenario', scenario: { drops: ['b'], adds: ['d'] } });
    const applied = reducer(s, { type: 'scenarioApply' });
    expect(ids(applied)).toEqual(['a', 'b', 'c', 'd']); // b stays in the book
    const today = '2099-01-01';
    expect(effectiveState(applied, today).roster.map((e) => e.playerId)).toEqual(['c', 'd']); // a stays out, b is dropped, d is added
    expect(applied.scenario).toEqual({ drops: [], adds: [] });
    expect(applied.tradeSim).toBeNull();
    // the same trade without events is the legacy proposal
    const legacy = reducer(reducer({ ...initialState(), league: DEFAULT_LEAGUE }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c'] }), { type: 'scenario', scenario: { drops: ['b'], adds: ['d'] } });
    expect(ids(reducer(legacy, { type: 'scenarioApply' }))).toEqual(['a', 'c', 'd']);
    // the preview Trade Lab shows (built from the effective roster) is the roster the applied trade gives
    expect(proposedRoster({ roster: effectiveState(s, today).roster, scenario: s.scenario }).map((e) => e.playerId)).toEqual(effectiveState(applied, today).roster.map((e) => e.playerId));
  });

  it('an id that now resolves under another id keeps its events and lineups (a migration, not a drop)', () => {
    let s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-09', 'out'), ev('b', '2027-03-02', 'active')]);
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: [], sit: [], lineup: { C: 'a' } } });
    const renamed = reducer(s, { type: 'replacePlayer', from: 'a', to: 'nhl-1' });
    expect(ids(renamed)).toEqual(['nhl-1', 'b', 'c']);
    expect(renamed.rosterEvents).toEqual([ev('nhl-1', null, 'active'), ev('nhl-1', '2027-03-09', 'out'), ev('b', '2027-03-02', 'active')]);
    expect(renamed.manual['2027-03-02']!.lineup).toEqual({ C: 'nhl-1' });
    // the target already in the book: the old entry goes, its events and lineups move to the target
    const merged = reducer(renamed, { type: 'replacePlayer', from: 'b', to: 'c' });
    expect(ids(merged)).toEqual(['nhl-1', 'c']);
    expect(merged.rosterEvents.filter((e) => e.playerId === 'c')).toEqual([ev('c', '2027-03-02', 'active')]);
    expect(merged.rosterEvents.some((e) => e.playerId === 'b')).toBe(false);
  });

  it('the opponent\'s roster edits never read or change the user\'s roster events', () => {
    let s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-05', 'out')]);
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
    const events = s.rosterEvents;
    const after = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } });
    expect(after.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['y']); // the opponent's drop is a plain removal
    expect(after.rosterEvents).toEqual(events);
    expect(after.roster).toEqual(s.roster);
    const cleared = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'clearRoster' } });
    expect(cleared.matchup.opponent.roster).toEqual([]);
    expect(cleared.rosterEvents).toEqual(events);
  });

  it('New Matchup keeps the user\'s roster book, events and lineups', () => {
    let s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-05', 'out')]);
    s = reducer(s, { type: 'setManual', date: '2027-03-02', override: { start: [], sit: [], lineup: { C: 'a' } } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } });
    const fresh = reducer(s, { type: 'matchupNew' });
    expect(fresh.matchup.opponent.roster).toEqual([]);
    expect(fresh.roster).toEqual(s.roster);
    expect(fresh.rosterEvents).toEqual(s.rosterEvents);
    expect(fresh.manual).toEqual(s.manual);
  });

  it('the evaluator and the trade draft read the effective roster, not the book', () => {
    const s = withEvents([ev('a', null, 'active'), ev('a', '2027-03-05', 'out')]);
    const eff = effectiveState(s, '2027-03-06');
    const stats = { skaters: [], fetchedAt: '2027-03-06T00:00:00Z', season: '20262027' } as never;
    const books = evaluateSavedRoster(s, [P('a', 'AAA'), P('b', 'BBB'), P('c', 'CCC')], stats);
    const effective = evaluateSavedRoster(eff, [P('a', 'AAA'), P('b', 'BBB'), P('c', 'CCC')], stats);
    expect(books.evaluation.roster.length).toBe(3);
    expect(effective.evaluation.roster.length).toBe(2); // the dropped player is not evaluated as rostered
    expect(proposedRoster({ roster: eff.roster, scenario: { drops: ['b'], adds: [] } }).map((e) => e.playerId)).toEqual(['c']);
  });
});
