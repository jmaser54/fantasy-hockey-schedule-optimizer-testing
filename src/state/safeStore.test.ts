// Saved work is never lost by the app (2026-12-29, owner requirement): each case checks what is in the browser's storage afterwards.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { defaultEvaluatorPrefs, EVALUATOR_PREFS_KEY, openEvaluatorPrefs, pinPlayer } from './evaluatorPrefs.ts';
import { OLD_STORAGE_KEY, STORAGE_KEY, deserialize, initialState, openSavedState, reducer, serialize, type Action, type AppState } from './appState.ts';
import { easternToday } from '../domain/dates.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import type { TxKind } from '../domain/txLog.ts';
import type { Player } from '../domain/types.ts';
import { planFor } from './rosterRouting.ts';
import { complete, mergeSaves, same, type OldWrite } from './safeStore.ts';

let data: Map<string, string>;
let fail: { get?: boolean; set?: boolean };
beforeEach(() => {
  data = new Map();
  fail = {};
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => { if (fail.get) throw new Error('blocked'); return data.get(k) ?? null; },
    setItem: (k: string, v: string) => { if (fail.set) throw new Error('full'); data.set(k, v); },
  });
});

const RATE = { basis: 'days' as const, customDays: 14 };
const run = (s: AppState, ...actions: Action[]) => actions.reduce(reducer, s);
/** A save with something in every durable place, as one text. */
const FULL = serialize(run(
  { ...initialState(), league: structuredClone(DEFAULT_LEAGUE), injuryOverrides: { 'nhl-9': 'OUT' }, eligibility: { 'nhl-9': ['C'] } },
  { type: 'addPlayers', ids: ['a', 'b'], source: 'import' },
  { type: 'setTeamName', name: 'Icemen' },
  { type: 'setManual', date: '2027-03-01', override: { start: ['a'], sit: ['b'] } },
  { type: 'addCustomPlayer', player: { id: 'custom-1', name: 'New Guy', team: 'BOS', positions: ['C'], eligibilitySource: 'user' } },
  { type: 'opponentCreate', id: 'o1', name: 'Rivals' },
  { type: 'opponentRoster', id: 'o1', action: { type: 'addPlayers', ids: ['x'], source: 'import' } },
  { type: 'matchupCopyMyTeam' },
  { type: 'matchupUseSavedTeam', teamId: 'o1' },
  { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'S1', savedAt: '2026-12-26T00:00:00.000Z', rate: RATE },
));
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const edit = (change: (d: Loose) => void, from = FULL): string => { const d = JSON.parse(from) as Loose; change(d); return JSON.stringify(d); };
const put = (text: string, key = STORAGE_KEY) => void data.set(key, text);
const now = (key = STORAGE_KEY): Loose => JSON.parse(data.get(key)!) as Loose;
/** A page of the app: opened (which saves), then used. */
function page() {
  const store = openSavedState();
  let state = store.initial;
  const save = () => { const r = store.save(state); if (r.value) state = r.value; store.tell(); return r.problem; };
  const opened = save();
  return {
    opened,
    get state() { return state; },
    do: (...actions: Action[]) => { state = run(state, ...actions); return save(); },
    refresh: (oldWrite?: OldWrite) => { const r = store.refresh(state, oldWrite); if (r.value) state = r.value; store.tell(); return r.problem; },
  };
}
const rename = (name: string): Action => ({ type: 'setTeamName', name });
const add = (id: string): Action => ({ type: 'addPlayers', ids: [id], source: 'import' });

describe('opening the app', () => {
  it('valid data loads, and opening changes nothing in it', () => {
    put(FULL);
    const p = page();
    expect([p.opened, p.state.teamName, p.state.matchupScenarios[0]!.rate]).toEqual([undefined, 'Icemen', RATE]);
    expect(now()).toEqual(JSON.parse(FULL));
  });

  it('nothing saved is a new user', () => {
    const p = page();
    expect([p.opened, p.state]).toEqual([undefined, initialState()]);
    expect(p.do(rename('T'))).toBeUndefined();
    expect(page().state.teamName).toBe('T');
  });

  it('data that cannot be read, in whole or in a main section, is never written over, whatever is done on the page; once it can be read, both are there', () => {
    const bad = ['', '{broken', FULL.slice(0, FULL.length / 2), 'null', '[]', '"x"', ...['league', 'periods', 'roster', 'scoring', 'manual', 'matchup', 'matchupScenarios', 'opponents', 'tradeSim', 'txLog', 'rosterEvents', 'eligibility', 'injuryOverrides', 'customPlayers', 'scenario', 'teamName', 'custom'].map((k) => edit((d) => { d[k] = 7; })), edit((d) => { d.league.rosterSize = -4; }), edit((d) => { d.periods[0].start = 'soon'; })];
    for (const text of bad) {
      put(text);
      const p = page();
      expect([text.slice(0, 60), p.opened, p.do(add('new'), rename('Mine')), p.refresh()]).toEqual([text.slice(0, 60), 'unreadable', 'unreadable', 'unreadable']);
      expect([data.size, data.get(STORAGE_KEY)]).toEqual([1, text]);
      put(FULL);
      expect(p.do({ type: 'select', selection: 'all' })).toBeUndefined();
      expect(p.state.roster.map((e) => e.playerId).sort()).toEqual(['a', 'b', 'new']);
      expect(p.state.matchupScenarios).toHaveLength(1);
      expect(now().teamName).toBe('Mine');
      data.clear();
    }
  });

  it('a read that fails is not a new user: nothing is written, and the saved data comes back with the changes made meanwhile', () => {
    put(FULL);
    fail.get = true;
    const p = page();
    expect([p.opened, p.do(add('new'))]).toEqual(['storage', 'storage']);
    expect(data.get(STORAGE_KEY)).toBe(FULL);
    fail.get = false;
    expect(p.do(rename('Mine'))).toBeUndefined();
    expect(now()).toMatchObject({ teamName: 'Mine', opponents: [{ id: 'o1' }], matchupScenarios: { items: [{ id: 'sc1' }] } });
    expect(p.state.roster.map((e) => e.playerId).sort()).toEqual(['a', 'b', 'new']);
  });

  it('a browser without storage never reports a save', () => {
    vi.stubGlobal('localStorage', null);
    expect([page().opened, page().do(rename('T'))]).toEqual(['storage', 'storage']);
  });
});

describe('older formats', () => {
  it('a conversion that fails leaves the original', () => {
    const text = edit((d) => { d.pendingImport = { ids: ['p'] }; });
    put(text);
    const parse = JSON.parse;
    const spy = vi.spyOn(JSON, 'parse').mockImplementation((t, r) => { const v = parse(t, r) as Loose; if (v?.pendingImport) Object.defineProperty(v, 'pendingImport', { get: () => { throw new Error('conversion'); } }); return v; });
    const p = page();
    expect([p.opened, p.do(rename('T'))]).toEqual(['unreadable', 'unreadable']);
    spy.mockRestore();
    expect(data.get(STORAGE_KEY)).toBe(text);
  });

  it('a conversion happens once: a player taken over from the old import list and then dropped does not come back', () => {
    put(edit((d) => { d.pendingImport = { ids: ['p'] }; }));
    const p = page();
    expect(p.state.roster.map((e) => e.playerId)).toEqual(['a', 'b', 'p']);
    expect(now()).not.toHaveProperty('pendingImport');
    p.do({ type: 'removePlayer', id: 'p' });
    expect(page().state.roster.map((e) => e.playerId)).toEqual(['a', 'b']);
  });

  it('a number replaced because the league counts it another way does not come back', () => {
    const stat = { n1: { g1: { g: 3 } } };
    put(edit((d) => { d.matchup.projections = stat; d.matchup.projections.n1.g1.ppg = 1; }));
    page();
    expect(now().matchup.projections.n1.g1).toEqual({ 'old:g': 3, ppg: 1 });
  });

  it('old daily choices are converted and can be edited', () => {
    put(edit((d) => { d.manual = { '2027-03-05': { 'C#0': 'a' } }; }));
    const p = page();
    p.do({ type: 'setManual', date: '2027-03-05', override: { start: ['a'], sit: ['b'] } });
    expect(page().state.manual).toEqual({ '2027-03-05': { start: ['a'], sit: ['b'] } });
  });
});

describe('what this version does not know', () => {
  /** A later version's save: something new at every level, in the same format. */
  const FUTURE = edit((d) => {
    d.newTop = { a: [1, { b: 2 }] };
    d.roster[0].note = 'keep';
    d.opponents[0].colour = 'red';
    d.opponents[0].roster[0].note = 'keep';
    d.matchup.newPart = { z: 1 };
    d.matchupScenarios.items[0].tags = ['t'];
    d.matchupScenarios.items[0].matchup.newPart = { z: 2 };
    d.matchupScenarios.items[0].rate = { basis: 'last-10', customDays: 14 };
    d.scoring.skater = [...d.scoring.skater, 'newStat'];
  });

  it('stays through every ordinary edit, also inside the records that are edited', () => {
    put(FUTURE);
    const p = page();
    expect(now()).toEqual(JSON.parse(FUTURE));
    p.do(
      add('c'), rename('New'), { type: 'updateEntry', id: 'a', patch: { preferred: true } }, { type: 'opponentRename', id: 'o1', name: 'Foes' }, { type: 'matchupScenarioRename', id: 'sc1', name: 'S2' },
      { type: 'setScoring', scoring: { ...p.state.scoring, skater: p.state.scoring.skater.filter((x) => x !== 'g') } }, { type: 'matchupSetRate', rate: { basis: 'season', customDays: 14 } },
    );
    const want = JSON.parse(FUTURE) as Loose;
    const d = now();
    expect(d.newTop).toEqual(want.newTop);
    expect(d.roster).toEqual([{ ...want.roster[0], preferred: true }, want.roster[1], { playerId: 'c', onIr: false }]);
    expect(d.opponents).toEqual([{ ...want.opponents[0], name: 'Foes' }]);
    expect(d.matchup.newPart).toEqual({ z: 1 });
    expect(d.matchupScenarios.items).toEqual([{ ...want.matchupScenarios.items[0], name: 'S2' }]);
    expect(d.scoring.skater).toContain('newStat');
    expect(d.scoring.skater).not.toContain('g');
  });

  it('a record it cannot read stays when others are added, changed or deleted, and what the user deletes is gone', () => {
    put(edit((d) => {
      d.matchupScenarios.items.push({ id: 'q', name: 'Broken', matchup: 'x' });
      d.opponents.push({ id: 'o9', name: 7 }, 'odd');
      d.roster.push({ odd: true });
    }));
    const p = page();
    p.do({ type: 'matchupScenarioSaveNew', id: 'sc2', name: 'S2', savedAt: '2026-12-27T00:00:00.000Z' }, { type: 'matchupScenarioDelete', id: 'sc1' }, { type: 'opponentDelete', id: 'o1' }, add('c'));
    expect(now().matchupScenarios.items.map((s: Loose) => s.id)).toEqual(['sc2', 'q']);
    expect(now().opponents).toEqual([{ id: 'o9', name: 7 }, 'odd']);
    expect(now().roster.at(-1)).toEqual({ odd: true });
    expect(page().state.matchupScenarios.map((s) => s.id)).toEqual(['sc2']);
  });

  it('a newer format is not touched: the page says it is out of date', () => {
    for (const text of [edit((d) => { d.version = 2; d.roster = 'other'; }), edit((d) => { d.matchupScenarios = { v: 2, items: {} }; })]) {
      put(FULL);
      const open = page();
      put(text);
      expect([open.refresh(), open.do(rename('Old tab')), page().opened]).toEqual(['newer', 'newer', 'newer']);
      expect(data.get(STORAGE_KEY)).toBe(text);
    }
  });
});

describe('several tabs', () => {
  it('a tab that was not told of another tab’s changes does not undo them, and then shows them', () => {
    put(FULL);
    const [a, b] = [page(), page()];
    b.do(add('new'), { type: 'opponentCreate', id: 'o2', name: 'Foes' }, { type: 'matchupScenarioSaveNew', id: 'sc2', name: 'S2', savedAt: '2026-12-27T00:00:00.000Z' }, { type: 'setManual', date: '2027-03-02', override: { start: ['b'], sit: [] } }, { type: 'removePlayer', id: 'b' });
    const theirs = now();
    expect(a.do(rename('From A'))).toBeUndefined();
    expect(now()).toEqual({ ...theirs, teamName: 'From A' });
    expect(serialize(a.state)).toBe(serialize(deserialize(data.get(STORAGE_KEY)!).state));
    b.refresh();
    expect(b.state.teamName).toBe('From A');
  });

  it('showing another tab’s changes keeps one that could not be saved yet', () => {
    put(FULL);
    const [a, b] = [page(), page()];
    fail.set = true;
    expect(a.do(add('mine'))).toBe('storage');
    fail.set = false;
    b.do(add('theirs'));
    a.refresh();
    expect(a.state.roster.map((e) => e.playerId).sort()).toEqual(['a', 'b', 'mine', 'theirs']);
    a.do({ type: 'select', selection: 'all' });
    expect(now().roster).toHaveLength(4);
  });

  it('work on the screen is not thrown away when the storage is emptied', () => {
    put(FULL);
    const p = page();
    data.clear();
    p.refresh();
    p.do(rename('T'));
    expect(now()).toMatchObject({ teamName: 'T', roster: [{ playerId: 'a' }, { playerId: 'b' }] });
  });
});

describe('writes that fail', () => {
  it('leave what was stored, are reported, and are made up for by the next one that works', () => {
    put(FULL);
    const p = page();
    const before = data.get(STORAGE_KEY);
    fail.set = true;
    expect([p.do(add('c')), p.do(rename('T'))]).toEqual(['storage', 'storage']);
    expect(data.get(STORAGE_KEY)).toBe(before);
    fail.set = false;
    expect(p.do({ type: 'select', selection: 'all' })).toBeUndefined();
    expect(now()).toMatchObject({ teamName: 'T', roster: [{ playerId: 'a' }, { playerId: 'b' }, { playerId: 'c' }] });
  });

  it('a write the browser silently does not keep is reported too', () => {
    put(FULL);
    const p = page();
    (globalThis.localStorage as unknown as { setItem: () => void }).setItem = () => undefined;
    expect(p.do(rename('T'))).toBe('storage');
  });

  it('a first save under the new key that stops halfway leaves the old one, and the next opening starts from it', () => {
    put(FULL, OLD_STORAGE_KEY);
    fail.set = true;
    expect(page().opened).toBe('storage');
    expect([...data]).toEqual([[OLD_STORAGE_KEY, FULL]]);
    fail.set = false;
    // Stopped at either of its two writes: there is no new save yet, and a change made meanwhile in an old tab is in the one that follows.
    const setItem = globalThis.localStorage.setItem;
    for (const stop of [1, 2]) {
      let n = 0;
      globalThis.localStorage.setItem = (k, v) => { if (++n === stop) throw new Error('closed'); setItem(k, v); };
      expect(page().opened).toBe('storage');
      globalThis.localStorage.setItem = setItem;
      expect([data.has(STORAGE_KEY), data.get(OLD_STORAGE_KEY)]).toEqual([false, FULL]);
    }
    put(edit((d) => { d.teamName = 'Later'; }), OLD_STORAGE_KEY);
    expect(page().state.teamName).toBe('Later');
    data.clear();
    put(FULL, OLD_STORAGE_KEY);
    page();
    expect([now(), data.get(OLD_STORAGE_KEY)]).toEqual([JSON.parse(FULL), FULL]);
    expect(page().state.teamName).toBe('Icemen');
  });
});

describe('versions released before this one', () => {
  /** What the first public version writes: its own sections, and nothing else. */
  const v1 = (text: string, change: (d: Loose) => void = () => {}) => edit((d) => { for (const k of ['teamName', 'rosterEvents', 'txLog', 'injuryOverrides', 'tradeSim', 'matchup', 'opponents', 'matchupScenarios']) delete d[k]; change(d); }, text);

  it('their save is taken over and never changed', () => {
    const old = v1(FULL);
    put(old, OLD_STORAGE_KEY);
    const p = page();
    expect(p.state.roster).toHaveLength(2);
    p.do(rename('T'));
    expect(data.get(OLD_STORAGE_KEY)).toBe(old);
    expect(now().teamName).toBe('T');
  });

  it('a tab of theirs left open cannot remove anything made since; its own changes are taken over, once', () => {
    put(v1(FULL), OLD_STORAGE_KEY);
    const p = page();
    p.do(add('since'), { type: 'opponentCreate', id: 'o1', name: 'Rivals' }, { type: 'matchupUseSavedTeam', teamId: 'o1' }, { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'S1', savedAt: '2026-12-29T00:00:00.000Z', rate: RATE });
    const before = now();
    put(v1(FULL, (d) => { d.roster = [d.roster[0], { playerId: 'fromOld', onIr: false }]; d.league.rosterSize = 21; }), OLD_STORAGE_KEY);
    p.refresh();
    expect(p.state.roster.map((e) => e.playerId).sort()).toEqual(['a', 'fromOld', 'since']);
    expect(p.state.league.rosterSize).toBe(21);
    for (const k of ['opponents', 'matchup', 'matchupScenarios', 'customPlayers', 'manual']) expect(now()[k]).toEqual(before[k]);
    p.do({ type: 'removePlayer', id: 'fromOld' });
    expect(page().state.roster.map((e) => e.playerId).sort()).toEqual(['a', 'since']);
  });

  it('also when the save taken over already had sections the old tab does not know', () => {
    put(FULL, OLD_STORAGE_KEY);
    const p = page();
    p.do(add('since'));
    put(v1(FULL, (d) => { d.league.rosterSize = 21; }), OLD_STORAGE_KEY);
    p.refresh();
    const want = JSON.parse(FULL) as Loose;
    expect(now()).toMatchObject({ teamName: 'Icemen', injuryOverrides: want.injuryOverrides, opponents: want.opponents, matchup: want.matchup, matchupScenarios: want.matchupScenarios, league: { rosterSize: 21 } });
    expect(now().roster).toHaveLength(3);
  });

  it('nonsense from one changes nothing', () => {
    put(v1(FULL), OLD_STORAGE_KEY);
    const p = page();
    p.do(rename('T'));
    const before = data.get(STORAGE_KEY);
    for (const junk of ['{x', '7', '{"roster":4}']) {
      put(junk, OLD_STORAGE_KEY);
      p.refresh();
      expect([page().state.teamName, now()]).toEqual(['T', JSON.parse(before!)]);
    }
  });
});

describe('scenarios, production rates and corrections', () => {
  it('Trade Lab’s and the Matchup Planner’s stay as they are, each its own, through edits elsewhere and in another tab', () => {
    const trade = { roster: [{ playerId: 'a', onIr: false }], adds: ['x'], drops: ['a'], period: null, rate: RATE, playerRates: { x: { basis: 'season', customDays: 14 } }, projections: { x: { g1: { hit: 2 } } } };
    put(edit((d) => {
      d.tradeSim = trade;
      d.matchup.projections = { x: { g1: { hit: 5 } } };
      d.matchup.playerRates = { opponent: { x: { basis: 'last-season', customDays: 14 } } };
      d.matchupScenarios.items[0].matchup.projections = { x: { g1: { hit: 9 } } };
    }));
    const [a, b] = [page(), page()];
    a.do(add('c'), rename('T'), { type: 'matchupSetRate', rate: { basis: 'season', customDays: 7 } });
    b.do({ type: 'setCustom', start: '2027-03-01', end: '2027-03-02' });
    const s = page().state;
    expect(s.tradeSim).toEqual(trade);
    expect(s.matchup.projections).toEqual({ x: { g1: { hit: 5 } } });
    expect(s.matchup.playerRates).toEqual({ opponent: { x: { basis: 'last-season', customDays: 14 } } });
    expect(s.matchup.rate).toEqual({ basis: 'season', customDays: 7 });
    expect(s.matchupScenarios[0]).toMatchObject({ rate: RATE, matchup: { projections: { x: { g1: { hit: 9 } } } } });
    expect([s.custom, s.teamName, s.roster.length]).toEqual([{ start: '2027-03-01', end: '2027-03-02' }, 'T', 3]);
  });
});

describe('Stats Normalizer preferences', () => {
  const K = EVALUATOR_PREFS_KEY;
  const saved = (extra: object = {}) => JSON.stringify({ ...defaultEvaluatorPrefs(), pinned: [5, 6], pool: 'me', ...extra });

  it('are not written over when unreadable, newer or unread', () => {
    for (const [text, why] of [['{x', 'unreadable'], ['[]', 'unreadable'], [saved({ version: 4 }), 'newer']] as const) {
      put(text, K);
      const p = openEvaluatorPrefs();
      expect(p.save(pinPlayer(p.initial, 9)).problem).toBe(why);
      expect(data.get(K)).toBe(text);
    }
    put(saved(), K);
    fail.get = true;
    const p = openEvaluatorPrefs();
    expect(p.save(p.initial).problem).toBe('storage');
    fail.get = false;
    expect(p.save(pinPlayer(p.initial, 9)).value!.pinned).toEqual([9, 5, 6]);
  });

  it('keep what this version does not know and what another tab saved', () => {
    put(saved({ newPref: 1, season: '20402041' }), K);
    const [a, b] = [openEvaluatorPrefs(), openEvaluatorPrefs()];
    b.save(pinPlayer(b.initial, 7));
    expect(a.save({ ...a.initial, minGamesPlayed: 10 }).value!.pinned).toEqual([5, 6, 7]);
    expect(now(K)).toMatchObject({ newPref: 1, season: '20402041', pinned: [5, 6, 7], minGamesPlayed: 10, pool: 'me' });
  });

  it('from an older format are converted once, and the converted choice can be made again', () => {
    put(JSON.stringify({ version: 2, comparisons: [7], pinned: [5], benchmark: { kind: 'league-max' }, minGamesPlayed: 10 }), K);
    const p = openEvaluatorPrefs();
    expect([p.initial.pinned, p.initial.minGamesPlayed]).toEqual([[5, 7], 0]);
    expect(p.save({ ...p.initial, pinned: [5], minGamesPlayed: 10 })).toEqual({});
    expect([openEvaluatorPrefs().initial.pinned, openEvaluatorPrefs().initial.minGamesPlayed]).toEqual([[5], 10]);
  });
});

describe('two changes that do not go together (found in review, 2026-12-29)', () => {
  type League = AppState['league'];
  const slots = (l: League, extra: number): League => ({ ...l, slots: l.slots.map((s, i) => (i ? s : { ...s, count: s.count + extra })) });
  const active = (l: League) => l.slots.reduce((n, s) => n + s.count, 0);

  it('fewer roster spots in one tab and more lineup slots in the other: the later league whole, everything else merged, and saving goes on', () => {
    const L = DEFAULT_LEAGUE;
    const room = L.rosterSize - active(L);
    for (const other of ['new', 'old'] as const) {
      data.clear();
      put(FULL, OLD_STORAGE_KEY);
      const [a, b] = [page(), page()];
      a.do({ type: 'setLeague', league: slots(L, room) }, add('c'));
      if (other === 'new') b.do({ type: 'setLeague', league: { ...L, rosterSize: L.rosterSize - 1 } }, rename('B'));
      else put(edit((d) => { d.league.rosterSize = L.rosterSize - 1; d.teamName = 'B'; }), OLD_STORAGE_KEY);
      a.refresh();
      expect([a.state.league.rosterSize, active(a.state.league), a.state.teamName, a.state.roster.length]).toEqual([L.rosterSize - 1, active(L), 'B', 3]);
      expect(a.do(rename('After'))).toBeUndefined();
      const again = page();
      expect([again.opened, again.state.teamName, again.state.matchupScenarios.length]).toEqual([undefined, 'After', 1]);
    }
  });

  it('dates, a day’s lineup, a player’s positions and a timeframe are taken whole from the later change', () => {
    put(edit((d) => { d.custom = { start: '2027-03-01', end: '2027-03-10' }; d.manual = { '2027-03-01': { start: [], sit: [], lineup: { C0: 'a', U0: null, D0: null } } }; }));
    const [a, b] = [page(), page()];
    a.do({ type: 'setCustom', start: '2027-03-08', end: '2027-03-10' }, { type: 'setManual', date: '2027-03-01', override: { start: [], sit: [], lineup: { C0: null, U0: 'a', D0: null } } }, { type: 'setPeriods', periods: a.state.periods.map((p, i) => (i ? p : { ...p, start: p.end })) }, { type: 'matchupSetRate', rate: { basis: 'range', customDays: 14, from: '2027-01-01', to: '2027-01-05' } }, { type: 'setEligibility', eligibility: { 'nhl-9': ['C', 'D'], 'nhl-1': ['G'] } });
    b.do({ type: 'setCustom', start: '2027-03-01', end: '2027-03-05' }, { type: 'setManual', date: '2027-03-01', override: { start: [], sit: [], lineup: { C0: null, U0: null, D0: 'a' } } }, { type: 'setPeriods', periods: b.state.periods.map((p, i) => (i ? p : { ...p, end: p.start })) }, { type: 'matchupSetRate', rate: { basis: 'days', customDays: 7 } }, { type: 'setEligibility', eligibility: { 'nhl-9': ['LW'] } });
    const s = page().state;
    expect(s.custom).toEqual({ start: '2027-03-01', end: '2027-03-05' });
    expect(s.manual['2027-03-01']!.lineup).toEqual({ C0: null, U0: null, D0: 'a' });
    expect(s.periods[0]!.end).toBe(s.periods[0]!.start);
    expect(s.matchup.rate).toEqual({ basis: 'days', customDays: 7 });
    expect(s.eligibility).toEqual({ 'nhl-9': ['LW'], 'nhl-1': ['G'] });
  });

  it('the first corrections made in two tabs are both kept', () => {
    put(FULL);
    const [a, b] = [openSavedState(), openSavedState()];
    const fix = (s: AppState, p: string): AppState => ({ ...s, matchup: { ...s.matchup, projections: { [p]: { g1: { hit: 1 } } } } });
    a.save(fix(a.initial, 'p1'));
    b.save(fix(b.initial, 'p2'));
    expect(now().matchup.projections).toEqual({ p1: { g1: { hit: 1 } }, p2: { g1: { hit: 1 } } });
  });

  it('an old tab’s first save of its kind, after the new version’s, is taken over', () => {
    const p = openEvaluatorPrefs();
    p.save(p.initial);
    const oldKey = EVALUATOR_PREFS_KEY.replace(/2$/, '1');
    put(JSON.stringify({ version: 3, pinned: [5], benchmark: { kind: 'league-max' }, minGamesPlayed: 0, season: null, historicalBasis: 'full-season' }), oldKey);
    expect(openEvaluatorPrefs().initial.pinned).toEqual([5]);
  });

  it('a takeover that cannot be noted is undone and tried again, never half done', () => {
    put(FULL, OLD_STORAGE_KEY);
    page();
    const before = data.get(STORAGE_KEY);
    put(edit((d) => { d.teamName = 'Old tab'; }), OLD_STORAGE_KEY);
    const setItem = globalThis.localStorage.setItem;
    globalThis.localStorage.setItem = (k, v) => { if (k.endsWith(':taken')) throw new Error('full'); setItem(k, v); };
    expect(page().state.teamName).toBe('Icemen');
    expect(data.get(STORAGE_KEY)).toBe(before);
    globalThis.localStorage.setItem = setItem;
    expect(page().state.teamName).toBe('Old tab');
  });
});

describe('rosters with dated changes, and dropped players (owner review, 2026-12-29)', () => {
  const T = easternToday();
  const env = { today: T, schedule: { seasonStart: '2026-10-01', seasonEnd: '2027-04-15', games: [] } as never, slots: DEFAULT_LEAGUE.slots, resolve: (id: string) => ({ id, name: id, team: 'BOS', positions: ['C'], injuryStatus: 'OUT' }) as unknown as Player };
  /** A roster change as the app makes it: a planned transaction. */
  const move = (p: ReturnType<typeof page>, kind: TxKind, playerId: string) => {
    const plan = planFor(p.state, 'me', env, { type: 'apply', ops: [{ kind, playerId, date: T }] });
    expect(plan.errors).toEqual([]);
    expect(p.do({ type: 'rosterTransaction', plan })).toBeUndefined();
  };
  const shown = (s: AppState = page().state) => entriesOn(s.roster, s.rosterEvents, T).map((e) => e.playerId + (e.onIr ? ' IR' : '') + (e.preferred ? '*' : ''));
  const start = (...ids: string[]) => {
    put(serialize(run(initialState(), { type: 'addPlayers', ids, source: 'import' })), OLD_STORAGE_KEY);
    return page();
  };
  type Entry = AppState['roster'][number];
  /** What an old tab saves: its own list, which knows nothing of the new version's changes. */
  const old = (roster: (list: Entry[]) => Entry[], change: (d: Loose) => void = () => {}) => put(edit((d) => { d.roster = roster(d.roster as Entry[]); change(d); }, data.get(OLD_STORAGE_KEY)), OLD_STORAGE_KEY);
  const ir = (id: string, onIr: boolean) => (l: Entry[]) => l.map((e) => (e.playerId === id ? { ...e, onIr } : e));
  const events = (s = now()) => (s.rosterEvents as { id: string; playerId: string; status: string; date: string | null }[]);

  it('an IR move in an old tab counts for a player who has dated changes, both ways, and a later one here wins', () => {
    const p = start('a', 'b');
    move(p, 'toIr', 'a');
    move(p, 'activate', 'a');
    old(ir('a', true));
    p.refresh();
    expect(shown(p.state)).toEqual(['a IR', 'b']);
    expect(events().at(-1)).toMatchObject({ playerId: 'a', status: 'ir', date: T });
    old(ir('a', false));
    p.refresh();
    expect(shown(p.state)).toEqual(['a', 'b']);
    old(ir('a', true));
    p.refresh();
    move(p, 'activate', 'a');
    expect([shown(p.state), shown()]).toEqual([['a', 'b'], ['a', 'b']]);
  });

  it('a drop in an old tab is a dated drop: nothing is left of the player who is gone, and they can be added again', () => {
    const p = start('a', 'b');
    move(p, 'toIr', 'a');
    p.do({ type: 'setManual', date: '2020-01-01', override: { start: ['a'], sit: [] } }, { type: 'setManual', date: T, override: { start: ['a', 'b'], sit: [] } });
    old((l) => l.filter((e) => e.playerId !== 'a'));
    p.refresh();
    expect(shown(p.state)).toEqual(['b']);
    expect(events().filter((e) => !(now().roster as Entry[]).some((r) => r.playerId === e.playerId))).toEqual([]);
    expect([p.state.manual['2020-01-01']!.start, p.state.manual[T]!.start]).toEqual([['a'], ['b']]);
    move(p, 'add', 'a');
    expect(shown()).toEqual(['a', 'b']);
  });

  it('a player added in an old tab after a drop here is back, with what was set there; a new player is added', () => {
    const p = start('a');
    move(p, 'add', 'p');
    move(p, 'drop', 'p');
    expect(shown(p.state)).toEqual(['a']);
    old((l) => [...l, { playerId: 'p', onIr: true, preferred: true }, { playerId: 'q', onIr: false }], (d) => { d.teamName = 'Both'; });
    p.refresh();
    expect([shown(p.state), p.state.teamName]).toEqual([['a', 'p IR*', 'q'], 'Both']);
  });

  it.each([false, true])('a player on IR here who is added in an old tab, which does not have them, stays on IR (dated changes: %s)', (dated) => {
    const p = start('a');
    if (dated) {
      move(p, 'add', 'p');
      move(p, 'toIr', 'p');
    } else p.do(add('p'), { type: 'updateEntry', id: 'p', patch: { onIr: true } });
    old((l) => [...l, { playerId: 'p', onIr: false }]);
    p.refresh();
    expect(shown(p.state)).toEqual(['a', 'p IR']);
  });

  it.each([['without', []], ['with', ['z']]])('a star, positions or an IR move in an old tab do not bring back a dropped player (%s dated changes)', (_n, dated) => {
    const p = start('a', 'b');
    for (const id of dated) move(p, 'add', id);
    if (dated.length) move(p, 'drop', 'b');
    else p.do({ type: 'removePlayer', id: 'b' });
    for (const change of [{ preferred: true }, { positionsOverride: ['D'] }, { onIr: true }]) {
      old((l) => l.map((e) => (e.playerId === 'b' ? ({ ...e, ...change } as Entry) : { ...e, ...(change.preferred && e.playerId === 'a' ? { preferred: true } : {}) })));
      p.refresh();
      expect(shown(p.state)).toEqual(['a*', ...dated]);
      expect(shown()).toEqual(['a*', ...dated]);
    }
  });

  // Old tabs (owner review, 2026-12-29): they show the roster written to their own save, so what is done there is done to the current one.
  const oldRoster = () => (JSON.parse(data.get(OLD_STORAGE_KEY)!) as Loose).roster.map((e: Entry) => e.playerId + (e.onIr ? ' IR' : ''));
  const again = (id: string) => (l: Entry[]) => [...l.filter((e) => e.playerId !== id), { playerId: id, onIr: false }];

  it('the first opening leaves the old save as it is; a roster change here is written there, and nothing else is', () => {
    const p = start('a', 'b');
    const before = data.get(OLD_STORAGE_KEY)!;
    p.do(rename('Icemen'), { type: 'setLeague', league: { ...DEFAULT_LEAGUE, rosterSize: 20 } });
    expect(data.get(OLD_STORAGE_KEY)).toBe(before);
    move(p, 'drop', 'b');
    move(p, 'toIr', 'a');
    move(p, 'add', 'c');
    expect(oldRoster()).toEqual(['a IR', 'c']);
    const [x, y] = [JSON.parse(before) as Loose, JSON.parse(data.get(OLD_STORAGE_KEY)!) as Loose];
    for (const k of Object.keys(x)) if (k !== 'roster' && k !== 'customPlayers') expect(y[k]).toEqual(x[k]);
    expect(Object.keys(y)).toEqual(Object.keys(x));
    // The mark an old tab carries is not one of this version's players.
    expect([y.customPlayers.length, now().customPlayers, page().state.customPlayers]).toEqual([1, [], []]);
  });

  it.each(['a', 'b', 'c'])('a player dropped here (%s) and added again in an old tab while this version was closed is back', (id) => {
    const p = start('a', 'b', 'c');
    move(p, 'drop', id);
    old((l) => again(id)(l));
    expect(shown().sort()).toEqual(['a', 'b', 'c']);
    // And dropped and added again there, over a player on the roster here: as they were set there.
    old((l) => again(id)(l));
    expect(shown().sort()).toEqual(['a', 'b', 'c']);
  });

  it.each([true, false])('an old tab that missed the update: dropped and added again there counts, a star does not (dated changes: %s)', (dated) => {
    const p = start('a', 'b', 'c');
    const missed = data.get(OLD_STORAGE_KEY)!;
    if (dated) move(p, 'drop', 'b');
    else p.do({ type: 'removePlayer', id: 'b' });
    move(p, 'add', 'd');
    const save = (roster: (l: Entry[]) => Entry[]) => put(edit((d) => { d.roster = roster(d.roster as Entry[]); }, missed), OLD_STORAGE_KEY);
    save((l) => l.map((e) => (e.playerId === 'b' ? { ...e, preferred: true } : e)));
    p.refresh();
    expect(shown(p.state)).toEqual(['a', 'c', 'd']);
    expect(oldRoster().sort()).toEqual(['a', 'c', 'd']);
    save(again('b'));
    p.refresh();
    expect(shown(p.state).sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a roster change here writes only the roster to the old save, every time: all else in it stays to the letter, known or not', () => {
    put(edit((d) => { d.later = { x: [1, { y: null }] }; d.customPlayers = [{ id: 'custom-1', name: 'My Guy', team: 'BOS', positions: ['C'], eligibilitySource: 'user' }]; }), OLD_STORAGE_KEY);
    const rest = () => { const { roster: _r, customPlayers, ...others } = JSON.parse(data.get(OLD_STORAGE_KEY)!) as Loose; return JSON.stringify([others, customPlayers.filter((c: Loose) => !c.id.startsWith('sent:'))]); };
    const before = rest();
    const p = page();
    for (let i = 0; i < 12; i++) {
      move(p, i % 2 ? 'activate' : 'toIr', 'a');
      expect([rest(), oldRoster()[0]]).toEqual([before, i % 2 ? 'a' : 'a IR']);
    }
    expect((JSON.parse(data.get(OLD_STORAGE_KEY)!) as Loose).customPlayers.length).toBe(2);
  });

  it('an old save is written only when the page is told to (`tell`), so what the old tab saved meanwhile is taken over, not written over', () => {
    start('a', 'b', 'c');
    const store = openSavedState();
    const was = data.get(OLD_STORAGE_KEY);
    let state = run(store.initial, rename('Icemen'), { type: 'rosterTransaction', plan: planFor(store.initial, 'me', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'b', date: T }] }) });
    store.save(state);
    expect([shown(state), data.get(OLD_STORAGE_KEY)]).toEqual([['a', 'c'], was]);
    old(ir('a', true));
    store.tell(); // that is not seen yet: not now
    expect(oldRoster()).toEqual(['a IR', 'b', 'c']);
    state = store.refresh(state).value!;
    store.tell();
    expect([shown(state), oldRoster(), state.teamName]).toEqual([['a IR', 'c'], ['a IR', 'c'], 'Icemen']);
    const given = data.get(OLD_STORAGE_KEY);
    store.tell(); // nothing new to tell
    expect(data.get(OLD_STORAGE_KEY)).toBe(given);
  });

  it('an old tab that saved in the moment this page wrote over its save, unseen: its changes are recovered from the notice of its writes', () => {
    const p = start('a', 'b', 'c');
    const was = data.get(OLD_STORAGE_KEY)!;
    // Two saves of the old tab, one over the other, both under this page's.
    const one = edit((d) => { d.roster = d.roster.filter((e: Entry) => e.playerId !== 'b'); }, was);
    const two = edit((d) => { d.roster.push({ playerId: 'd', onIr: false }); d.league = { ...DEFAULT_LEAGUE, rosterSize: 19 }; }, one);
    move(p, 'toIr', 'a');
    p.refresh({ oldValue: was, newValue: one });
    expect([shown(p.state), oldRoster()]).toEqual([['a IR', 'c'], ['a IR', 'c']]);
    p.refresh({ oldValue: one, newValue: two });
    expect([shown(p.state), shown(), oldRoster(), p.state.league.rosterSize]).toEqual([['a IR', 'c', 'd'], ['a IR', 'c', 'd'], ['a IR', 'c', 'd'], 19]);
    // The old tab shows its save again, so that has its own change back too.
    expect((JSON.parse(data.get(OLD_STORAGE_KEY)!) as Loose).league.rosterSize).toBe(19);
    // Told again, or of saves already seen: nothing.
    const now1 = data.get(STORAGE_KEY);
    p.refresh({ oldValue: was, newValue: one });
    p.refresh({ oldValue: one, newValue: two });
    old((l) => l.filter((e) => e.playerId !== 'c'));
    const seen = data.get(OLD_STORAGE_KEY)!;
    p.refresh({ oldValue: was, newValue: seen });
    expect([data.get(STORAGE_KEY) === now1, shown(p.state)]).toEqual([false, ['a IR', 'd']]);
  });

  it('stopped at any write while the old save is given the roster: the next opening has the same roster, and an old tab’s change still counts', () => {
    const setItem = globalThis.localStorage.setItem;
    for (let stop = 2; stop <= 4; stop++) {
      data.clear();
      const p = start('a', 'b', 'c');
      let n = 0;
      globalThis.localStorage.setItem = (k, v) => { if (++n >= stop) throw new Error('closed'); setItem(k, v); };
      const plan = planFor(p.state, 'me', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'b', date: T }] });
      expect(p.do({ type: 'rosterTransaction', plan })).toBeUndefined();
      globalThis.localStorage.setItem = setItem;
      expect(n).toBeGreaterThanOrEqual(stop);
      old((l) => l.filter((e) => e.playerId !== 'a'));
      expect(shown()).toEqual(['c']);
      expect(oldRoster()).toEqual(['c']);
      old(again('b'));
      expect(shown().sort()).toEqual(['b', 'c']);
    }
  });

  it('more players on IR in an old tab than the league allows: all of them stay, on IR, through later changes here', () => {
    for (const used of [false, true]) {
      data.clear();
      const p = start('a', 'b', 'c', 'd');
      if (used) {
        move(p, 'toIr', 'a');
        move(p, 'activate', 'a');
      }
      old((l) => l.map((e) => ({ ...e, onIr: e.playerId !== 'd' })), (d) => { d.league = { ...DEFAULT_LEAGUE, irSlots: 1 }; });
      const q = page();
      expect([q.opened, shown(q.state)]).toEqual([undefined, ['a IR', 'b IR', 'c IR', 'd']]);
      q.do(rename('Icemen'), { type: 'updateEntry', id: 'd', patch: { preferred: true } });
      move(q, 'activate', 'b');
      expect(shown()).toEqual(['a IR', 'b', 'c IR', 'd*']);
    }
  });

  it('nor does an edit in a second tab of this version; an addition does', () => {
    put(FULL);
    const [p, q] = [page(), page()];
    p.do({ type: 'removePlayer', id: 'b' });
    q.do({ type: 'updateEntry', id: 'b', patch: { preferred: true } });
    expect(now().roster.map((e: Entry) => e.playerId)).toEqual(['a']);
    q.do({ type: 'addPlayers', ids: ['b'], source: 'import' });
    expect(now().roster.map((e: Entry) => e.playerId)).toEqual(['a', 'b']);
  });

  it('two pages that make a transaction at the same moment both keep it: roster, events and history', () => {
    start('a', 'b', 'c');
    const [p, q] = [page(), page()];
    move(p, 'drop', 'a');
    move(p, 'toIr', 'c');
    move(q, 'drop', 'b');
    move(q, 'add', 'd');
    p.refresh();
    for (const s of [p.state, q.state, page().state]) expect(shown(s)).toEqual(['c IR', 'd']);
    const log = now().txLog as AppState['txLog'];
    expect([log.seq, log.txs.map((t) => [t.txId, t.ops[0]!.opId, t.ops[0]!.kind, t.ops[0]!.playerId])]).toEqual([4, [['t1', 't1.0', 'drop', 'a'], ['t2', 't2.0', 'toIr', 'c'], ['t3', 't3.0', 'drop', 'b'], ['t4', 't4.0', 'add', 'd']]]);
    const ids = events().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(log.txs.every((t) => t.ops.every((o) => o.eventIds.every((id) => ids.includes(id))))).toBe(true);
    move(p, 'add', 'a');
    expect([now().txLog.seq, shown()]).toEqual([5, ['a', 'c IR', 'd']]);
  });

  it('the same for a Matchup Planner opponent, and one player in both: the later change counts', () => {
    put(edit((d) => { d.matchup.opponent.roster = [{ playerId: 'x', onIr: false }, { playerId: 'y', onIr: false }]; }));
    const [p, q] = [page(), page()];
    const opp = (t: ReturnType<typeof page>, kind: TxKind, playerId: string) => t.do({ type: 'rosterTransaction', plan: planFor(t.state, 'opponent', env, { type: 'apply', ops: [{ kind, playerId, date: T }] }) });
    opp(p, 'drop', 'x');
    opp(q, 'drop', 'y');
    const o = page().state.matchup.opponent;
    expect([entriesOn(o.roster, o.events ?? [], T), o.txLog!.txs.length]).toEqual([[], 2]);
    put(FULL);
    const [r, s] = [page(), page()];
    move(r, 'toIr', 'a');
    move(s, 'drop', 'a');
    expect(shown()).toEqual(['b']);
  });
});

describe('merging', () => {
  it('is exact when nobody else saved, for any two states', () => {
    const read = (t: string) => JSON.parse(serialize(deserialize(t).state)) as Loose;
    const states = [serialize(initialState()), FULL, edit((d) => { d.roster.reverse(); d.opponents = []; d.manual = {}; d.league.slots.pop(); }), edit((d) => { d.matchupScenarios.items = []; d.matchup = { me: {}, opponent: {} }; d.rosterEvents = [{ playerId: 'a', date: null, status: 'active' }, { playerId: 'a', date: '2027-03-05', status: 'ir' }]; })].map(read);
    for (const a of states) for (const b of states) expect(mergeSaves(a, b, complete(a, a, false))).toEqual(b);
    expect(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(same({ a: undefined }, { b: undefined })).toBe(false);
  });
});
