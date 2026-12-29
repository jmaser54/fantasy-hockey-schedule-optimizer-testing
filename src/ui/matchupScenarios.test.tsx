// @vitest-environment jsdom
// Saved Matchup Planner scenarios (2026-12-18; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Saved Matchup scenarios"): persistence, restoration, editing, deletion and isolation.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { createdFromId, scenarioChanged, SCENARIOS_MAX, sortScenarios, type MatchupScenario } from '../state/matchupScenarios.ts';
import { answer, D1, Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { suggestName } from './MatchupScenarios.tsx';
import { SCENARIO_SORT_KEY } from '../state/scenarioSortPref.ts';
import type { SavedPeriod } from '../state/simSnapshot.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WEEK: SavedPeriod = { mode: 'thisWeek', round: null, start: '2027-03-01', end: '2027-03-02', name: 'This Week' };
const LATER: SavedPeriod = { mode: 'custom', round: null, start: '2027-03-08', end: '2027-03-14', name: 'Week 21' };

/** The user's team, two saved Opponent Teams (Rivals: x, y, z with z on IR; Sharks: w) and a working matchup started from Rivals for This Week. */
function base(): AppState {
  return seeded((s0) => {
    let s = s0;
    s = reducer(s, { type: 'opponentCreate', id: 'r', name: 'Rivals' });
    s = reducer(s, { type: 'opponentCreate', id: 's', name: 'Sharks' });
    s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
    s = { ...s, opponents: s.opponents.map((t) => (t.id === 'r' ? { ...t, roster: t.roster.map((e) => (e.playerId === 'z' ? { ...e, onIr: true } : e)) } : t)) };
    s = reducer(s, { type: 'opponentRoster', id: 's', action: { type: 'addPlayers', source: 'import', ids: ['w'] } });
    s = reducer(s, { type: 'matchupUseSavedTeam', teamId: 'r' });
    s = reducer(s, { type: 'matchupSetPeriod', period: WEEK });
    return reducer(s, { type: 'matchupCopyMyTeam' }); // the planner copies My Team when it opens
  });
}
const saveNew = (s: AppState, id: string, name: string) => reducer(s, { type: 'matchupScenarioSaveNew', id, name, savedAt: '2026-12-18T12:00:00.000Z' });
const sc = (s: AppState, id: string) => s.matchupScenarios.find((x) => x.id === id)!;
const ids = (m: { opponent: { roster: { playerId: string }[] } }) => m.opponent.roster.map((e) => e.playerId);
const lineup = { start: [], sit: [], lineup: { C1: 'y' } };
/** Every field outside the scenarios and the working matchup, which no scenario action may touch. */
const OUTSIDE = ['roster', 'rosterEvents', 'manual', 'scenario', 'tradeSim', 'league', 'opponents', 'txLog', 'injuryOverrides'] as const;

describe('reducer: saving a scenario', () => {
  it('Save as new stores a deep copy of the working matchup under the name and links the matchup to it; nothing else changes', () => {
    const s = base();
    const next = saveNew(s, 'a', '  Rivals   week ');
    const a = sc(next, 'a');
    expect(a.name).toBe('Rivals week');
    expect(a.savedAt).toBe('2026-12-18T12:00:00.000Z');
    expect(ids(a.matchup)).toEqual(['x', 'y', 'z']);
    expect(a.matchup.opponent.source?.teamId).toBe('r'); // the saved-team link and change detection travel with the scenario
    expect(a.matchup.period).toEqual(WEEK);
    expect(a.matchup.opponent).not.toBe(s.matchup.opponent);
    expect(a.matchup.opponent.roster[0]).not.toBe(s.matchup.opponent.roster[0]);
    expect(a.matchup.scenarioId).toBeUndefined();
    expect(next.matchup.scenarioId).toBe('a');
    for (const k of OUTSIDE) expect(next[k]).toBe(s[k]);
    expect(scenarioChanged(next.matchup, undefined, a)).toBe(false);
  });
  it('refuses an empty or taken name (any case), a reused id and a full list', () => {
    let s = saveNew(base(), 'a', 'Rivals');
    expect(saveNew(s, 'b', '   ')).toBe(s);
    expect(saveNew(s, 'b', 'rIVALS')).toBe(s);
    expect(saveNew(s, 'a', 'Other')).toBe(s);
    for (let i = 1; i < SCENARIOS_MAX; i++) s = saveNew(s, `n${i}`, `S${i}`);
    expect(s.matchupScenarios).toHaveLength(SCENARIOS_MAX);
    expect(saveNew(s, 'more', 'One more')).toBe(s);
  });
  it('edits to the working matchup leave the saved scenario alone until Save, which writes them into that scenario only', () => {
    let s = saveNew(base(), 'a', 'A');
    s = saveNew(s, 'b', 'B'); // now linked to B
    const a = sc(s, 'a');
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } });
    s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: D1, override: lineup });
    expect(ids(sc(s, 'b').matchup)).toEqual(['x', 'y', 'z']);
    expect(scenarioChanged(s.matchup, undefined, sc(s, 'b'))).toBe(true);
    s = reducer(s, { type: 'matchupScenarioSave', savedAt: '2026-12-19T09:00:00.000Z' });
    const b = sc(s, 'b');
    expect(ids(b.matchup)).toEqual(['y', 'z']);
    expect(b.matchup.opponent.overrides[D1]).toEqual(lineup);
    expect(b.savedAt).toBe('2026-12-19T09:00:00.000Z');
    expect(b.name).toBe('B');
    expect(sc(s, 'a')).toBe(a);
    expect(scenarioChanged(s.matchup, undefined, b)).toBe(false);
  });
  it('Save with no linked scenario changes nothing', () => {
    const s = base();
    expect(reducer(s, { type: 'matchupScenarioSave', savedAt: 'x' })).toBe(s);
  });
  it('saves the Results production basis with the scenario; a different basis counts as an unsaved change', () => {
    let s = reducer(base(), { type: 'matchupScenarioSaveNew', id: 'a', name: 'A', savedAt: 't', rate: { basis: 'days', customDays: 14 } });
    expect(sc(s, 'a').rate).toEqual({ basis: 'days', customDays: 14 });
    expect(scenarioChanged(s.matchup, { basis: 'days', customDays: 14 }, sc(s, 'a'))).toBe(false);
    expect(scenarioChanged(s.matchup, { basis: 'season', customDays: 14 }, sc(s, 'a'))).toBe(true);
    s = reducer(s, { type: 'matchupScenarioSave', savedAt: 't2', rate: { basis: 'season', customDays: 30 } });
    expect(sc(s, 'a').rate).toEqual({ basis: 'season', customDays: 30 });
  });
  it('the same dates under another period mode (This Week has moved on and comes back as Custom) are not a change', () => {
    let s = saveNew(base(), 'a', 'A');
    s = reducer(s, { type: 'matchupSetPeriod', period: { ...WEEK, mode: 'custom', name: 'Saved' } });
    expect(scenarioChanged(s.matchup, undefined, sc(s, 'a'))).toBe(false);
    s = reducer(s, { type: 'matchupSetPeriod', period: LATER });
    expect(scenarioChanged(s.matchup, undefined, sc(s, 'a'))).toBe(true);
  });
});

describe('reducer: opening, renaming and deleting', () => {
  /** A: Rivals for This Week with a lineup. B: Sharks for Week 21. The working matchup is then B. */
  function two(): AppState {
    let s = reducer(base(), { type: 'matchupSetOverride', team: 'opponent', date: D1, override: lineup });
    s = saveNew(s, 'a', 'A');
    s = reducer(s, { type: 'matchupUseSavedTeam', teamId: 's' });
    s = reducer(s, { type: 'matchupSetPeriod', period: LATER });
    return saveNew(s, 'b', 'B');
  }
  it('Open makes the working matchup a copy of the scenario (pool, lineups, period, saved-team source) linked to it', () => {
    const s = two();
    const next = reducer(s, { type: 'matchupScenarioOpen', id: 'a' });
    expect(next.matchup.scenarioId).toBe('a');
    expect(ids(next.matchup)).toEqual(['x', 'y', 'z']);
    expect(next.matchup.opponent.overrides[D1]).toEqual(lineup);
    expect(next.matchup.period).toEqual(WEEK);
    expect(next.matchup.opponent.source?.teamId).toBe('r');
    expect(next.matchup.opponent).not.toBe(sc(s, 'a').matchup.opponent);
    expect(next.matchupScenarios).toBe(s.matchupScenarios);
    for (const k of OUTSIDE) expect(next[k]).toBe(s[k]);
    expect(reducer(s, { type: 'matchupScenarioOpen', id: 'nope' })).toBe(s);
  });
  it('Open keeps the working matchup’s own vacancy records (they describe the user’s live lineups, not the scenario)', () => {
    let s = two();
    const vacated = [{ date: D1, seat: 'C1', playerId: 'a' }];
    s = { ...s, manual: { [D1]: { start: [], sit: [], lineup: { C1: null } } }, matchup: { ...s.matchup, me: { ...s.matchup.me, vacated } } }; // a seat Games Optimizer emptied
    expect(reducer(s, { type: 'matchupScenarioOpen', id: 'a' }).matchup.me.vacated).toBe(vacated);
    expect(saveNew(s, 'c', 'C').matchupScenarios.at(-1)!.matchup.me.vacated).toEqual([]);
  });
  it('editing an opened scenario never changes it or any other scenario until saved', () => {
    let s = reducer(two(), { type: 'matchupScenarioOpen', id: 'a' });
    const before = s.matchupScenarios;
    const frozen = JSON.stringify(before);
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'y' } });
    s = reducer(s, { type: 'matchupSetOverride', team: 'opponent', date: D1, override: null });
    s = reducer(s, { type: 'matchupOpponentName', name: 'Rivals what-if' });
    expect(s.matchupScenarios).toBe(before);
    expect(JSON.stringify(s.matchupScenarios)).toBe(frozen);
    s = reducer(s, { type: 'matchupScenarioSave', savedAt: 't' });
    expect(sc(s, 'b')).toBe(before[1]);
    expect(ids(sc(s, 'a').matchup)).toEqual(['x', 'z']);
  });
  it('the saved Opponent Team is never written, and later changes to it neither reach a scenario nor are overwritten by one', () => {
    let s = reducer(two(), { type: 'matchupScenarioOpen', id: 'a' });
    const team = s.opponents;
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } });
    s = reducer(s, { type: 'matchupScenarioSave', savedAt: 't' });
    expect(s.opponents).toBe(team);
    // The saved team changes afterwards: the scenario keeps its own pool.
    s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'removePlayer', id: 'x' } });
    expect(ids(sc(s, 'a').matchup)).toEqual(['x', 'y', 'z', 'gx']);
    // Reloading the saved team changes the working copy only; the scenario changes only on Save.
    s = reducer(s, { type: 'matchupUseSavedTeam', teamId: 'r' });
    expect(ids(s.matchup)).toEqual(['y', 'z']);
    expect(ids(sc(s, 'a').matchup)).toEqual(['x', 'y', 'z', 'gx']);
    expect(s.matchup.scenarioId).toBe('a');
    // Deleting the saved team leaves the scenario whole.
    s = reducer(s, { type: 'opponentDelete', id: 'r' });
    expect(ids(sc(s, 'a').matchup)).toEqual(['x', 'y', 'z', 'gx']);
    expect(sc(s, 'a').matchup.opponent.source).toEqual(expect.objectContaining({ teamId: 'r', name: 'Rivals' }));
  });
  it('Rename changes the name only; an empty or taken name changes nothing', () => {
    const s = two();
    const next = reducer(s, { type: 'matchupScenarioRename', id: 'a', name: 'Rivals, close' });
    expect(sc(next, 'a').name).toBe('Rivals, close');
    expect(sc(next, 'a').matchup).toBe(sc(s, 'a').matchup);
    expect(reducer(s, { type: 'matchupScenarioRename', id: 'a', name: 'b' })).toBe(s);
    expect(reducer(s, { type: 'matchupScenarioRename', id: 'a', name: ' ' })).toBe(s);
    expect(reducer(s, { type: 'matchupScenarioRename', id: 'a', name: 'A' })).toBe(s);
  });
  it('Delete removes only that scenario; the working matchup linked to it stays, unlinked', () => {
    const s = two(); // linked to B
    const delB = reducer(s, { type: 'matchupScenarioDelete', id: 'b' });
    expect(delB.matchupScenarios.map((x) => x.id)).toEqual(['a']);
    expect(sc(delB, 'a')).toBe(sc(s, 'a'));
    expect(delB.matchup.scenarioId).toBeUndefined();
    expect(ids(delB.matchup)).toEqual(['w']);
    const delA = reducer(s, { type: 'matchupScenarioDelete', id: 'a' });
    expect(delA.matchup).toBe(s.matchup);
    expect(reducer(s, { type: 'matchupScenarioDelete', id: 'nope' })).toBe(s);
  });
  it('New Matchup unlinks the working matchup and keeps every saved scenario', () => {
    const s = two();
    const next = reducer(s, { type: 'matchupNew' });
    expect(next.matchup.scenarioId).toBeUndefined();
    expect(next.matchupScenarios).toBe(s.matchupScenarios);
  });
  it('a player id that resolves under a new id is rewritten in saved scenarios too', () => {
    let s = two();
    s = reducer(s, { type: 'matchupScenarioReplaceId', id: 'a', from: 'y', to: 'y2' });
    expect(ids(sc(s, 'a').matchup)).toEqual(['x', 'y2', 'z']);
    expect(sc(s, 'a').matchup.opponent.overrides[D1]!.lineup).toEqual({ C1: 'y2' });
    s = reducer(s, { type: 'replacePlayer', from: 'w', to: 'w2' });
    expect(ids(sc(s, 'b').matchup)).toEqual(['w2']);
  });
});

describe('persistence', () => {
  it('scenarios and the working matchup’s link survive a save and reload exactly', () => {
    let s = reducer(base(), { type: 'matchupSetOverride', team: 'opponent', date: D1, override: lineup });
    s = reducer(s, { type: 'matchupScenarioSaveNew', id: 'a', name: 'A', savedAt: 't', rate: { basis: 'range', customDays: 30, from: '2027-01-01', to: '2027-02-01' } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }); // an unsaved edit
    const back = deserialize(serialize(s)).state;
    expect(back.matchupScenarios).toEqual(s.matchupScenarios);
    expect(back.matchup.scenarioId).toBe('a');
    expect(ids(back.matchup)).toEqual(['y', 'z']);
    expect(scenarioChanged(back.matchup, sc(back, 'a').rate, sc(back, 'a'))).toBe(true);
  });
  it('a malformed scenario is dropped without losing the others; a link to a missing scenario is removed; older saves load with none', () => {
    const s = saveNew(saveNew(base(), 'a', 'A'), 'b', 'B');
    const raw = JSON.parse(serialize(s));
    expect(raw.matchupScenarios).toMatchObject({ v: 1 }); // its own versioned collection
    raw.matchupScenarios.items[0].matchup = 'broken';
    raw.matchupScenarios.items.push({ id: 'b', name: 'dup id', matchup: {} }, { id: 'c', name: 'b', matchup: {} }, 7);
    raw.matchupScenarios.items[1].rate = { basis: 'nonsense', customDays: 10 };
    const back = deserialize(JSON.stringify(raw)).state;
    expect(back.matchupScenarios.map((x) => x.id)).toEqual(['b']);
    expect(back.matchupScenarios[0]!.rate).toEqual({ basis: null, customDays: 10 });
    expect(back.matchup.scenarioId).toBe('b');
    raw.matchupScenarios = { v: 1, items: [] };
    expect(deserialize(JSON.stringify(raw)).state.matchup.scenarioId).toBeUndefined();
    delete raw.matchupScenarios;
    expect(deserialize(JSON.stringify(raw)).state.matchupScenarios).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The page

function mount(initial: AppState = base(), rate?: { rateChoice: { basis: null | 'season' | 'days'; customDays: number }; onRateChoice: ReturnType<typeof vi.fn> }) {
  const box: Partial<HarnessBox> = {};
  const view = <MatchupView onGoSettings={vi.fn()} {...(rate ?? {})} />;
  const r = render(<Host initial={initial} box={box}>{view}</Host>);
  const rerender = (show: boolean) => r.rerender(<Host initial={initial} box={box} show={show}>{view}</Host>);
  return { box, rerender };
}
const bar = () => screen.getByRole('region', { name: 'Saved scenarios' });
const now = () => bar().querySelector('.mp-sc-now')?.textContent ?? '';
const click = (name: string | RegExp) => fireEvent.click(within(bar()).getByRole('button', { name }));

/** The app's open question: its title and text. */
const question = () => [...screen.getByRole('alertdialog').querySelectorAll('h2, p')].map((e) => e.textContent).join(' ');

describe('Matchup Planner: the saved-scenario bar', () => {
  it('a new matchup is "Unsaved"; Save offers the opponent and period as the name and saves it', () => {
    const { box } = mount();
    expect(now()).toBe('ScenarioUnsaved matchup');
    expect(within(bar()).getByRole('button', { name: 'Saved Scenarios (0)' })).toHaveProperty('disabled', true);
    click('Save');
    const field = within(bar()).getByLabelText('Scenario name') as HTMLInputElement;
    expect(field.value).toBe('Rivals · This Week');
    fireEvent.change(field, { target: { value: 'Rivals, week 1' } });
    fireEvent.click(within(field.closest('form')!).getByRole('button', { name: 'Save' }));
    expect(box.state!.matchupScenarios.map((x) => x.name)).toEqual(['Rivals, week 1']);
    expect(box.state!.matchup.scenarioId).toBe(box.state!.matchupScenarios[0]!.id);
    expect(now()).toBe('ScenarioRivals, week 1Saved');
    expect(box.toast).not.toHaveBeenCalled(); // the bar itself says Saved; no toast
    expect(within(bar()).queryByLabelText('Scenario name')).toBeNull();
  });
  it('a taken name is refused with a message and the field stays open', () => {
    const { box } = mount(saveNew(base(), 'a', 'Rivals · This Week'));
    click('Save As');
    expect((within(bar()).getByLabelText('Scenario name') as HTMLInputElement).value).toBe('Rivals · This Week 2');
    fireEvent.change(within(bar()).getByLabelText('Scenario name'), { target: { value: 'rivals · this week' } });
    click('Save');
    expect(within(bar()).getByRole('alert').textContent).toBe('A scenario named “rivals · this week” already exists.');
    expect(box.state!.matchupScenarios).toHaveLength(1);
    expect(within(bar()).getByLabelText('Scenario name')).toBeTruthy();
  });
  it('an edit shows "Unsaved changes" and a Save button that writes it into the open scenario', () => {
    const { box } = mount(saveNew(base(), 'a', 'A'));
    expect(within(bar()).queryByRole('button', { name: 'Save' })).toBeNull();
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    expect(now()).toBe('ScenarioAUnsaved changes');
    // PP-007: Saved Scenarios, Save and Save As share one style.
    expect([...document.querySelectorAll('.mp-sc-actions button')].map((b) => b.className)).toEqual(['btn small', 'btn small', 'btn small']);
    click('Save');
    expect(ids(sc(box.state!, 'a').matchup)).toEqual(['y', 'z']);
    expect(now()).toBe('ScenarioASaved');
  });
  it('leaving the planner and coming back keeps the open scenario and its unsaved changes', () => {
    const { box, rerender } = mount(saveNew(base(), 'a', 'A'));
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
    rerender(false);
    expect(screen.queryByRole('region', { name: 'Saved scenarios' })).toBeNull();
    rerender(true);
    expect(now()).toBe('ScenarioAUnsaved changes');
    expect(ids(box.state!.matchup)).toEqual(['y', 'z']);
  });
  it('Open puts back the scenario, its period and its production basis, asking first when unsaved work would be lost', () => {
    let s = reducer(base(), { type: 'matchupScenarioSaveNew', id: 'a', name: 'A', savedAt: '2026-12-18T12:00:00.000Z', rate: { basis: 'days', customDays: 14 } });
    s = reducer(s, { type: 'matchupUseSavedTeam', teamId: 's' });
    s = reducer(s, { type: 'matchupSetPeriod', period: LATER });
    s = saveNew(s, 'b', 'B');
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } }); // B has unsaved changes
    const onRateChoice = vi.fn();
    const { box } = mount(s, { rateChoice: { basis: null, customDays: 30 }, onRateChoice });
    click('Saved Scenarios (2)');
    const list = screen.getByRole('list', { name: 'Saved scenarios list' });
    expect(within(list).getByRole('button', { name: 'Open A' }).textContent).toBe('ACreated Dec 18 · Saved Dec 18'); // no opponent, no matchup dates
    fireEvent.click(within(list).getByRole('button', { name: 'Open A' }));
    expect(question()).toBe('Open “A”? Unsaved changes to “B” will be lost.');
    answer('Cancel');
    expect(box.state!.matchup.scenarioId).toBe('b');
    fireEvent.click(within(list).getByRole('button', { name: 'Open A' }));
    answer('Open');
    expect(box.state!.matchup.scenarioId).toBe('a');
    expect(ids(box.state!.matchup)).toEqual(['x', 'y', 'z']);
    expect(box.restorePeriod).toHaveBeenCalledWith(WEEK);
    expect(onRateChoice).toHaveBeenCalledWith({ basis: 'days', customDays: 14 });
    expect(box.toast).not.toHaveBeenCalled();
    expect(ids(sc(box.state!, 'b').matchup)).toEqual(['w']); // B's unsaved edit was not written into B
    expect(document.querySelector('.mp-side-opp')!.textContent).toBe('Rivals');
  });
  it('opening over an unsaved matchup with work asks; over an empty one it does not', () => {
    const withA = reducer(saveNew(base(), 'a', 'A'), { type: 'matchupNew' });
    const { box } = mount(withA);
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state!.matchup.scenarioId).toBe('a');
    cleanup();
    const busy = reducer(withA, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } });
    const m2 = mount(busy);
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    expect(question()).toBe('Open “A”? The current matchup is not saved and will be replaced.');
    answer('Open');
    expect(m2.box.state!.matchup.scenarioId).toBe('a');
  });
  it('Rename from the list; Delete asks first and keeps the matchup on screen as unsaved', () => {
    const { box } = mount(saveNew(base(), 'a', 'A'));
    click('Saved Scenarios (1)');
    fireEvent.click(screen.getByRole('button', { name: 'Rename A' }));
    fireEvent.change(within(bar()).getByLabelText('Scenario name'), { target: { value: 'Rivals final' } });
    click('Save');
    expect(sc(box.state!, 'a').name).toBe('Rivals final');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Rivals final' }));
    expect(ask).toHaveBeenCalledWith('Delete the saved scenario “Rivals final”? This cannot be undone. The matchup on screen stays, as an unsaved matchup.');
    expect(box.state!.matchupScenarios).toHaveLength(1);
    ask.mockReturnValue(true);
    const matchupOpponent = box.state!.matchup.opponent;
    fireEvent.click(screen.getByRole('button', { name: 'Delete Rivals final' }));
    expect(box.state!.matchupScenarios).toEqual([]);
    expect(box.state!.matchup.opponent).toBe(matchupOpponent);
    expect(now()).toBe('ScenarioUnsaved matchup');
  });
  it('the saved-team picker is still there and separate: choosing a team does not save or change a scenario', () => {
    const { box } = mount(saveNew(base(), 'a', 'A'));
    const before = box.state!.matchupScenarios;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.change(screen.getByLabelText('Saved Opponent Team'), { target: { value: 's' } });
    expect(ids(box.state!.matchup)).toEqual(['w']);
    expect(box.state!.matchupScenarios).toBe(before);
    expect(now()).toBe('ScenarioAUnsaved changes');
  });
});

describe('suggestName', () => {
  it('uses the opponent and period, falls back to "Matchup", and numbers a taken name', () => {
    const m = base().matchup;
    expect(suggestName(m, [])).toBe('Rivals · This Week');
    expect(suggestName({ ...m, opponent: { ...m.opponent, name: undefined }, period: undefined }, [])).toBe('Matchup');
    const taken = [{ id: '1', name: 'Rivals · This Week' }, { id: '2', name: 'Rivals · This Week 2' }] as MatchupScenario[];
    expect(suggestName(m, taken)).toBe('Rivals · This Week 3');
  });
});

describe('sorting the saved list (PP-021)', () => {
  const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T12:00:00.000Z`;
  const named = (s: AppState, id: string, name: string, d: number) => reducer(s, { type: 'matchupScenarioSaveNew', id, name, savedAt: day(d) });
  /** Created in the order Week 10, alpha, Week 2; Week 10 (the oldest) saved again last. */
  const three = () => {
    let s = named(named(named(base(), 'a', 'Week 10', 1), 'b', 'alpha', 2), 'c', 'Week 2', 3);
    s = reducer(s, { type: 'matchupScenarioOpen', id: 'a' });
    return reducer(s, { type: 'matchupScenarioSave', savedAt: day(9) });
  };
  const names = (l: readonly MatchupScenario[]) => l.map((x) => x.name);
  /** A scenario as saved before creation times were recorded. */
  const old = ({ createdAt: _c, ...x }: MatchupScenario) => x;

  it('creating sets both times; saving again moves the last-saved time only; renaming moves neither', () => {
    let s = named(base(), 'a', 'A', 1);
    expect([sc(s, 'a').createdAt, sc(s, 'a').savedAt]).toEqual([day(1), day(1)]);
    s = reducer(s, { type: 'matchupScenarioSave', savedAt: day(5) });
    expect([sc(s, 'a').createdAt, sc(s, 'a').savedAt]).toEqual([day(1), day(5)]);
    s = reducer(s, { type: 'matchupScenarioRename', id: 'a', name: 'B' });
    expect([sc(s, 'a').createdAt, sc(s, 'a').savedAt]).toEqual([day(1), day(5)]);
    expect(deserialize(serialize(s)).state.matchupScenarios[0]).toMatchObject({ createdAt: day(1), savedAt: day(5) });
  });

  it('orders by last saved, by date created and by name, leaving the stored list and every record alone', () => {
    const list = three().matchupScenarios;
    const before = JSON.stringify(list);
    expect(names(sortScenarios(list, 'saved'))).toEqual(['Week 10', 'Week 2', 'alpha']);
    expect(names(sortScenarios(list, 'created'))).toEqual(['Week 2', 'alpha', 'Week 10']);
    expect(names(sortScenarios(list, 'name'))).toEqual(['alpha', 'Week 2', 'Week 10']);
    expect(JSON.stringify(list)).toBe(before);
    expect(names(list)).toEqual(['Week 10', 'alpha', 'Week 2']);
  });

  it('ties go to the one created later', () => {
    const list = named(named(base(), 'a', 'First', 1), 'b', 'Second', 1).matchupScenarios;
    expect(names(sortScenarios(list, 'saved'))).toEqual(['Second', 'First']);
    expect(names(sortScenarios(list, 'created'))).toEqual(['Second', 'First']);
  });

  it('older scenarios without times load, open and save; they sort below the dated ones, in the order they were added', () => {
    const s = three();
    const [a, b, c] = s.matchupScenarios as [MatchupScenario, MatchupScenario, MatchupScenario];
    const raw = JSON.parse(serialize(s));
    raw.matchupScenarios.items = [old(a), { ...old(b), savedAt: undefined }, c];
    let loaded = deserialize(JSON.stringify(raw)).state;
    expect(loaded.matchupScenarios.map((x) => [x.createdAt, x.savedAt])).toEqual([[undefined, day(9)], [undefined, ''], [day(3), day(3)]]);
    expect(names(sortScenarios(loaded.matchupScenarios, 'created'))).toEqual(['Week 2', 'alpha', 'Week 10']);
    expect(names(sortScenarios(loaded.matchupScenarios, 'saved'))).toEqual(['Week 10', 'Week 2', 'alpha']);
    loaded = reducer(reducer(loaded, { type: 'matchupScenarioOpen', id: 'b' }), { type: 'matchupScenarioSave', savedAt: day(11) });
    expect([sc(loaded, 'b').createdAt, sc(loaded, 'b').savedAt]).toEqual([undefined, day(11)]); // no creation time is made up
    expect(names(sortScenarios(loaded.matchupScenarios, 'saved'))[0]).toBe('alpha');
  });

  it('the dropdown sits between the button and the list, starts on Last Saved, keeps the choice and writes nothing to the scenarios', () => {
    const box: Partial<HarnessBox> = {};
    const view = () => render(<Host initial={three()} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
    view();
    const openList = () => fireEvent.click(screen.getByRole('button', { name: /^Saved Scenarios/ }));
    const select = () => screen.getByLabelText<HTMLSelectElement>('Sort by');
    const shown = () => [...document.querySelectorAll('.mp-sc-item-name')].map((e) => e.firstChild!.textContent);
    expect(screen.queryByLabelText('Sort by')).toBeNull(); // only with the list open
    openList();
    expect([...select().options].map((o) => o.text)).toEqual(['Last Saved', 'Date Created', 'Name (A–Z)']);
    const [bar, label, list] = [...document.querySelector('.mp-sc')!.children];
    expect([bar!.className, label!.className, list!.className]).toEqual(['mp-sc-bar', 'mp-sc-sort', 'mp-sc-list']);
    expect([select().value, shown()]).toEqual(['saved', ['Week 10', 'Week 2', 'alpha']]);
    const drawn = () => document.querySelector('.mp-sc-sort .ipa-rate-text')!.textContent; // what the dropdown shows
    expect(drawn()).toBe('Last Saved');
    const s = box.state!;
    fireEvent.change(select(), { target: { value: 'created' } });
    expect(shown()).toEqual(['Week 2', 'alpha', 'Week 10']);
    expect(drawn()).toBe('Date Created');
    fireEvent.change(select(), { target: { value: 'name' } });
    expect(drawn()).toBe('Name (A–Z)');
    expect(shown()).toEqual(['alpha', 'Week 2', 'Week 10']);
    expect(box.state).toBe(s); // same contents, same open scenario, nothing to persist
    expect(document.querySelector('.mp-sc-item.current .mp-sc-open')!.textContent).toBe('Week 10Created Dec 1 · Saved Dec 9Open');
    openList();
    openList();
    expect(select().value).toBe('name');
    cleanup();
    view();
    openList();
    expect([select().value, localStorage.getItem(SCENARIO_SORT_KEY)]).toEqual(['name', 'name']);
    localStorage.removeItem(SCENARIO_SORT_KEY);
  });

  it('a row is the name alone, then the days it was created and saved; no opponent or matchup dates; a creation time the record lacks is unknown, not guessed', () => {
    const s = three();
    const items = s.matchupScenarios.map((x) => (x.id === 'b' ? old(x) : x.id === 'c' ? { ...old(x), savedAt: '' } : x));
    render(<Host initial={{ ...s, matchupScenarios: items }} box={{}}><MatchupView onGoSettings={() => {}} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: /^Saved Scenarios/ }));
    const row = (name: string) => [...screen.getByRole('button', { name: `Open ${name}` }).children].map((e) => e.textContent);
    expect(row('Week 10')).toEqual(['Week 10', 'Created Dec 1 · Saved Dec 9', 'Open']); // the open one's tag is beside the two lines
    expect(row('alpha')).toEqual(['alpha', 'Created unknown · Saved Dec 2']);
    expect(row('Week 2')).toEqual(['Week 2', 'Created unknown · Saved unknown']);
    expect(document.querySelector('.mp-sc-list')!.textContent).not.toMatch(/vs |Rivals|Mar/);
  });

  it('through the buttons, with a reload after each step: created is set once, Save moves only the last-saved time, Rename moves neither, and an older record stays unknown', () => {
    const at = (d: number) => vi.setSystemTime(new Date(day(d)));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let s = named(base(), 'old', 'Older', 1);
      s = { ...s, matchupScenarios: s.matchupScenarios.map(old), matchup: { ...s.matchup, scenarioId: undefined } };
      const box: Partial<HarnessBox> = {};
      const show = (from: AppState) => {
        cleanup();
        render(<Host initial={from} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
      };
      const reload = () => show(deserialize(serialize(box.state!)).state);
      const bar = () => within(screen.getByRole('region', { name: 'Saved scenarios' }));
      const press = (name: string | RegExp) => fireEvent.click(bar().getByRole('button', { name }));
      const times = (name: string) => box.state!.matchupScenarios.filter((x) => x.name === name).map((x) => [x.createdAt, x.savedAt])[0];
      const submit = (label: string, name: string) => {
        const field = bar().getByLabelText(label);
        fireEvent.change(field, { target: { value: name } });
        fireEvent.submit(field.closest('form')!);
      };

      at(10);
      show(s);
      press('Save');
      submit('Scenario name', 'Mine');
      expect(times('Mine')).toEqual([day(10), day(10)]);
      reload();
      expect(times('Mine')).toEqual([day(10), day(10)]);

      at(12);
      act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'x' } }));
      press('Save');
      reload();
      expect(times('Mine')).toEqual([day(10), day(12)]);

      at(14);
      press(/^Saved Scenarios/);
      press('Rename Mine');
      submit('Scenario name', 'Renamed');
      reload();
      expect(times('Renamed')).toEqual([day(10), day(12)]);

      expect(times('Older')).toEqual([undefined, day(1)]); // loaded and written back three times, and still nothing made up
      press(/^Saved Scenarios/);
      expect(bar().getByRole('button', { name: 'Open Renamed' }).textContent).toContain('Created Dec 10 · Saved Dec 12');
      expect(bar().getByRole('button', { name: 'Open Older' }).textContent).toContain('Created unknown · Saved Dec 1');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('recovering a missing creation time from the scenario id (PP-021, 2026-12-26)', () => {
  const MADE = '2026-12-22T15:04:05.678Z';
  const SAVED = '2026-12-24T09:00:00.000Z';
  const NOW = Date.parse('2026-12-27T00:00:00.000Z');
  const idAt = (iso: string, tail = 'k3x9qz') => `sc-${Date.parse(iso).toString(36)}-${tail}`;

  it('reads the time only from an id of the exact form, to the millisecond', () => {
    expect(createdFromId(idAt(MADE), SAVED, NOW)).toBe(MADE);
    expect(createdFromId(idAt(MADE, 'k3'), SAVED, NOW)).toBe(MADE); // the random part can come out shorter
    expect(createdFromId(idAt(MADE), MADE, NOW)).toBe(MADE); // saved once, never again
    expect(createdFromId(idAt(MADE), '', NOW)).toBe(MADE); // no last-saved time to compare with
    const stamp = Date.parse(MADE).toString(36);
    for (const id of ['a', '', 'sc-', 'sc--k3x9qz', `sc-${stamp}`, stamp, `opp-${stamp}-k3x9qz`, `sc-${stamp}-k3x9qz-2`, `sc-${stamp}-k3x9qzz`, `sc-0${stamp}-k3x9qz`, `sc-${stamp.toUpperCase()}-k3x9qz`, `sc-${stamp}!-k3x9qz`, ` ${idAt(MADE)}`]) {
      expect(createdFromId(id, SAVED, NOW), id).toBeUndefined();
    }
  });

  it('refuses a time that cannot be the creation: before scenarios existed, in the future, or after the last save', () => {
    expect(createdFromId(idAt('2026-12-20T23:59:59.999Z'), SAVED, NOW)).toBeUndefined();
    expect(createdFromId('sc-zz-k3x9qz', SAVED, NOW)).toBeUndefined();
    expect(createdFromId('sc-zzzzzzzzzzzzzzzz-k3x9qz', '', NOW)).toBeUndefined();
    expect(createdFromId(idAt('2026-12-27T00:00:00.001Z'), '', NOW)).toBeUndefined();
    expect(createdFromId(idAt('2026-12-24T09:00:00.001Z'), SAVED, NOW)).toBeUndefined();
  });

  it('on loading: fills in a missing time only, changes nothing else, keeps it afterwards, and leaves the rest Unknown', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    try {
      const OWN = '2026-12-23T00:00:00.000Z';
      const rec = (id: string, name: string, x: Partial<MatchupScenario>) => ({ id, name, savedAt: SAVED, matchup: sc(saveNew(base(), 'a', 'A'), 'a').matchup, ...x });
      const items = [rec(idAt(MADE), 'Recovered', {}), rec(idAt(MADE, 'own111'), 'Has its own', { createdAt: OWN }), rec('custom-id', 'Unreadable', {}), rec(idAt('2026-12-25T00:00:00.000Z'), 'Impossible', {})];
      const raw = JSON.parse(serialize(base()));
      raw.matchupScenarios.items = items;
      const s = deserialize(JSON.stringify(raw)).state;
      expect(s.matchupScenarios.map((x) => x.createdAt)).toEqual([MADE, OWN, undefined, undefined]);
      // ids, names, last-saved times, contents and stored order as they were
      const plain = deserialize(JSON.stringify({ ...raw, matchupScenarios: { v: 1, items: items.map((x) => ({ ...x, createdAt: OWN })) } })).state;
      expect(s.matchupScenarios.map(({ createdAt: _c, ...x }) => x)).toEqual(plain.matchupScenarios.map(({ createdAt: _c, ...x }) => x));
      expect(s.matchupScenarios.map((x) => [x.id, x.savedAt])).toEqual(items.map((x) => [x.id, x.savedAt]));
      // saving and renaming afterwards keep the recovered time, through another reload
      const id = items[0]!.id;
      let after = reducer(reducer(s, { type: 'matchupScenarioOpen', id }), { type: 'matchupScenarioSave', savedAt: '2026-12-26T00:00:00.000Z' });
      after = deserialize(serialize(reducer(after, { type: 'matchupScenarioRename', id, name: 'Renamed' }))).state;
      expect(sc(after, id)).toMatchObject({ name: 'Renamed', createdAt: MADE, savedAt: '2026-12-26T00:00:00.000Z' });

      render(<Host initial={s} box={{}}><MatchupView onGoSettings={() => {}} /></Host>);
      fireEvent.click(screen.getByRole('button', { name: /^Saved Scenarios/ }));
      const meta = (name: string) => screen.getByRole('button', { name: `Open ${name}` }).querySelector('.mp-sc-meta')!.textContent;
      expect(['Recovered', 'Has its own', 'Unreadable', 'Impossible'].map(meta)).toEqual(['Created Dec 22 · Saved Dec 24', expect.stringMatching(/^Created Dec 2[23] · Saved Dec 24$/), 'Created unknown · Saved Dec 24', 'Created unknown · Saved Dec 24']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a scenario made by the Save button has an id that records its creation time', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={base()} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.submit(screen.getByLabelText('Scenario name').closest('form')!);
    const made = box.state!.matchupScenarios[0]!;
    const fromId = createdFromId(made.id, made.savedAt, Date.now());
    expect(Math.abs(Date.parse(fromId!) - Date.parse(made.createdAt!))).toBeLessThan(50);
  });
});
