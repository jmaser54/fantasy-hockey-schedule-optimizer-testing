// @vitest-environment jsdom
// Manual projection edits (PP-001; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"): exact scenario ownership, calculation, and the Matchup Projections view.
import type { LeaveGuard } from './useLeaveGuard.ts';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { deserialize, reducer, serialize, type Action, type AppState } from '../state/appState.ts';
import { scenarioChanged } from '../state/matchupScenarios.ts';
import { matchupOwner, projectionEdit, type ProjectionEdits } from '../state/projectionEdits.ts';
import { answer, Host, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { readProjection } from './MatchupProjections.tsx';
import { PlayerCardHost } from './PlayerCard.tsx';

// gp g a pts ppp shp sog hit blk pim pm fow toi ppg shg gwg fol hat: Aaron scores 1 a game, Bruno and Xavier 2.
const row = (g: number): [number, ...number[]] => [10, g, 5, g + 5, 0, 0, 30, 0, 0, 0, 0, 0, 12000, 0, 0, 0, 0, 0];
const FILE = { gamesThrough: '2027-02-28', skaters: { 'nhl-1': { pos: 'F', s: row(10) }, 'nhl-2': { pos: 'F', s: row(20) }, 'nhl-3': { pos: 'F', s: row(30) }, 'nhl-4': { pos: 'F', s: row(40) }, 'nhl-11': { pos: 'F', s: row(20) }, 'nhl-12': { pos: 'F', s: row(10) }, 'nhl-13': { pos: 'F', s: row(10) }, 'nhl-14': { pos: 'F', s: row(10) } }, goalies: {} } as unknown as PlayerRaterFile;
const LAST = { ...FILE, skaters: { 'nhl-1': { pos: 'F', s: row(50) }, 'nhl-2': { pos: 'F', s: row(20) }, 'nhl-11': { pos: 'F', s: row(20) } } } as unknown as PlayerRaterFile;
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: FILE }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => '20252026', useRateSources: () => ({ ready: true, lastSeason: '20252026', sources: { current: FILE, last: LAST } }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const [G1, G2] = schedule.games.filter((g) => g.home === 'AAA').map((g) => g.id) as [string, string]; // Aaron's two games
const run = (s: AppState, ...actions: Action[]) => actions.reduce(reducer, s);
const at = '2026-12-23T12:00:00.000Z';
const draft = (id: string): Action => ({ type: 'matchupDraft', id });
const save = (id: string, name = id): Action => ({ type: 'matchupScenarioSaveNew', id, name, savedAt: at });
const resave: Action = { type: 'matchupScenarioSave', savedAt: at };
const open = (id: string): Action => ({ type: 'matchupScenarioOpen', id });
/** An edit made from the working matchup as it is now. */
const edit = (s: AppState, value: number | null, gameId = G1, category = 'g', playerId = 'a') => run(s, { type: 'matchupSetProjection', owner: matchupOwner(s.matchup)!, playerId, gameId, category, value });
/** A league without special-teams categories: Goals and Assists are edited directly. */
const PLAIN = ['g', 'a', 'sog', 'hit', 'blk'] as AppState['scoring']['skater'];
const base = (skater: AppState['scoring']['skater'] = PLAIN) => seeded((s) => run({ ...s, scoring: { ...s.scoring, skater } }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } }, { type: 'matchupCopyMyTeam' }));
const of = (s: AppState, id: string) => s.matchupScenarios.find((x) => x.id === id)!.matchup.projections;
const only = (v: number): ProjectionEdits => ({ a: { [G1]: { g: v } } });
/** Everything in the app but the working matchup and the saved scenarios. */
const outside = (s: AppState) => JSON.stringify({ ...s, matchup: 0, matchupScenarios: 0 });

describe('ownership: an edit belongs to one scenario instance', () => {
  it('changes one player, game and category value of the working matchup and nothing else in the app', () => {
    const s = run(base(), draft('d1'));
    const next = edit(s, 1.25);
    expect(next.matchup.projections).toEqual(only(1.25));
    expect({ ...next.matchup, projections: undefined }).toEqual({ ...s.matchup, projections: undefined });
    expect(outside(next)).toBe(outside(s));
    expect(next.matchupScenarios).toBe(s.matchupScenarios);
    expect(projectionEdit(next.matchup.projections, 'a', G2, 'g')).toBeUndefined();
    expect(projectionEdit(next.matchup.projections, 'a', G1, 'a')).toBeUndefined();
    expect(projectionEdit(next.matchup.projections, 'b', G1, 'g')).toBeUndefined();
  });

  it('an edit from another scenario instance, or with no owner, is refused', () => {
    const s = run(base(), draft('d1'));
    for (const owner of ['draft:other', 'scenario:d1', '', 'null']) expect(run(s, { type: 'matchupSetProjection', owner, playerId: 'a', gameId: G1, category: 'g', value: 9 })).toBe(s);
    const none = base(); // never opened: no identity yet
    expect(run(none, { type: 'matchupSetProjection', owner: 'null', playerId: 'a', gameId: G1, category: 'g', value: 9 })).toBe(none);
    expect(run(s, draft('d2'))).toBe(s); // an identity is given once
    expect(edit(s, Number.NaN)).toBe(s);
  });

  it('saving an edited unsaved scenario moves its edits to the saved one; reopening shows them', () => {
    let s = run(edit(run(base(), draft('d1')), 1.25), save('A'));
    expect(matchupOwner(s.matchup)).toBe('scenario:A');
    expect(s.matchup.draftId).toBeUndefined();
    expect(of(s, 'A')).toEqual(only(1.25));
    expect(s.matchupScenarios[0]!.matchup.draftId).toBeUndefined();
    s = run(s, { type: 'matchupNew' });
    expect(s.matchup.projections).toBeUndefined();
    s = run(s, open('A'));
    expect(s.matchup.projections).toEqual(only(1.25));
    // the old draft identity can no longer write anywhere
    expect(run(s, { type: 'matchupSetProjection', owner: 'draft:d1', playerId: 'a', gameId: G1, category: 'g', value: 9 })).toBe(s);
  });

  it('abandoning an unsaved scenario drops its edits; the next unsaved one starts clean with its own identity', () => {
    const first = edit(run(base(), draft('d1')), 1.25);
    const next = run(first, { type: 'matchupNew' });
    expect(next.matchup.projections).toBeUndefined();
    expect(matchupOwner(next.matchup)).toBeNull();
    const second = edit(run(next, draft('d2')), 3);
    expect(second.matchup.projections).toEqual(only(3));
    expect(first.matchup.projections).toEqual(only(1.25));
    expect(JSON.stringify(outside(second))).not.toContain(G1 + '":{"g"');
    // opening a saved scenario abandons the unsaved one the same way
    const opened = run(edit(run(run(base(), save('A')), { type: 'matchupNew' }, draft('d3')), 7), open('A'));
    expect(opened.matchup.projections).toBeUndefined();
    expect(of(opened, 'A')).toBeUndefined();
  });

  it('two saved scenarios with the same player and games stay independent through edit, save, switch, rename and delete', () => {
    let s = run(base(), save('A'), save('B')); // B is a copy of A
    s = run(edit(run(s, open('A')), 1.25), resave);
    expect([of(s, 'A'), of(s, 'B')]).toEqual([only(1.25), undefined]);
    s = run(s, open('B'));
    expect(s.matchup.projections).toBeUndefined();
    s = run(edit(s, 4), resave);
    expect([of(s, 'A'), of(s, 'B')]).toEqual([only(1.25), only(4)]);
    s = run(s, { type: 'matchupScenarioRename', id: 'A', name: 'Renamed' }, open('A'));
    expect(s.matchup.projections).toEqual(only(1.25));
    expect(matchupOwner(s.matchup)).toBe('scenario:A');
    s = run(s, { type: 'matchupScenarioDelete', id: 'A' });
    expect(of(s, 'B')).toEqual(only(4));
    expect(s.matchup.projections).toEqual(only(1.25)); // the matchup on screen stays, as an unsaved one
    expect(matchupOwner(s.matchup)).toBeNull();
    expect(of(edit(run(s, draft('d9')), 8), 'B')).toEqual(only(4));
  });

  it('a duplicate starts with its source\'s values and shares no object with it: later edits on either side stay there', () => {
    let s = run(edit(run(base(), save('A')), 1.25), resave, save('B', 'Copy of A'));
    expect(of(s, 'B')).toEqual(only(1.25));
    expect(of(s, 'B')!.a).not.toBe(of(s, 'A')!.a);
    expect(of(s, 'B')!.a![G1]).not.toBe(s.matchup.projections!.a![G1]);
    s = run(edit(s, 2.5), resave);
    expect([of(s, 'A'), of(s, 'B')]).toEqual([only(1.25), only(2.5)]);
    s = run(edit(run(s, open('A')), null), resave);
    expect([of(s, 'A'), of(s, 'B')]).toEqual([undefined, only(2.5)]);
  });

  it('an unsaved edit of an open scenario is an unsaved change: the saved one keeps its value until Save, and restoring the original leaves nothing changed', () => {
    const s = run(base(), save('A'));
    const changed = edit(s, 1.25);
    expect(of(changed, 'A')).toBeUndefined();
    expect(scenarioChanged(changed.matchup, undefined, changed.matchupScenarios[0]!)).toBe(true);
    const back = edit(changed, null);
    expect(back.matchup.projections).toBeUndefined();
    expect(scenarioChanged(back.matchup, undefined, back.matchupScenarios[0]!)).toBe(false);
  });

  it('refuses a manual value for a derived or goalie category, and drops one saved before they were read-only', () => {
    const s = edit(run(base(), draft('d1')), 1.25);
    for (const c of ['pts', 'ppp', 'shp', 'stpg', 'stpa', 'stp', 'def', 'w', 'svpct', 'gaa', 'so', 'nope']) expect(edit(s, 3, G1, c)).toBe(s);
    const raw = JSON.parse(serialize(s));
    raw.matchup.projections.a[G1].pts = 9;
    raw.matchup.projections.a[G2] = { ppp: 4 };
    expect(deserialize(JSON.stringify(raw)).state.matchup.projections).toEqual(only(1.25));
  });

  it('survives a reload with its owner, tolerates malformed data, and follows a player id change in each scenario separately', () => {
    let s = run(edit(run(base(), save('A')), 1.25), resave, { type: 'matchupNew' }, draft('d1'));
    s = edit(s, 0.333);
    const { state } = deserialize(serialize(s));
    expect(state.matchup.projections).toEqual(only(0.333));
    expect(matchupOwner(state.matchup)).toBe('draft:d1');
    expect(of(state, 'A')).toEqual(only(1.25));
    const raw = JSON.parse(serialize(s));
    raw.matchup.projections = { a: { [G1]: { g: 'x', a: 2, pts: null }, [G2]: 5 }, b: [] };
    expect(deserialize(JSON.stringify(raw)).state.matchup.projections).toEqual({ a: { [G1]: { a: 2 } } });
    const moved = run(s, { type: 'matchupReplaceId', from: 'a', to: 'a2' });
    expect(moved.matchup.projections).toEqual({ a2: { [G1]: { g: 0.333 } } });
    expect(of(moved, 'A')).toEqual(only(1.25));
  });
});

describe('typed values', () => {
  it('any decimal is accepted; ice time is m:ss or minutes; only Plus/Minus may be negative', () => {
    expect(['1.375', '.5', '0,25', '7', ' 2. ', '0', '250'].map((t) => readProjection('g', t))).toEqual([1.375, 0.5, 0.25, 7, 2, 0, 250]);
    expect([readProjection('pm', '-0.5'), readProjection('pm', '−1,5')]).toEqual([-0.5, -1.5]);
    expect(['18:30', '18.5', '18,5', '0'].map((t) => readProjection('atoi', t))).toEqual([1110, 1110, 1110, 0]);
  });

  it('says exactly what is wrong (owner wording 2026-12-25)', () => {
    expect(['', '  '].flatMap((t) => ['g', 'pm', 'atoi'].map((id) => readProjection(id, t)))).toEqual(Array(6).fill('Enter a value.'));
    expect(['abc', '1e5', '1.2.3', 'Infinity', '-'].map((t) => readProjection('g', t))).toEqual(Array(5).fill('Enter a valid number.'));
    expect(['g', 'gwg', 'hat', 'atoi'].map((id) => readProjection(id, '-1'))).toEqual(Array(4).fill('Enter 0 or a positive number.'));
    expect(['18:75', '18:3', 'abc'].map((t) => readProjection('atoi', t))).toEqual(Array(3).fill('Enter minutes:seconds (e.g., 24:30) or decimal minutes.'));
  });
});

// ---------------------------------------------------------------------------
// The view

function mount(initial = base()) {
  const box: Partial<HarnessBox> = {};
  const view = render(<Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} /><PlayerCardHost /></Host>);
  if (!initial.matchup.sim) {
    click('Lineups');
    click('Simulate Matchup');
  }
  return { box, view };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const bd = () => document.getElementById('mp-breakdown')!;
const total = (side: 'in' | 'out') => bd().querySelector(`.pp-${side} .pp-total b`)!.textContent;
const cell = (side: 'in' | 'out', cat: string) => document.querySelector(`.tcs-table tbody tr[data-side="${side}"] td[data-cat="${cat}"]`)!.textContent;
const games = () => [...document.querySelectorAll<HTMLElement>('.mpj-game')];
const tile = (cat: string, game = 0) => games()[game]!.querySelector<HTMLElement>(`.mpj-tile[data-cat="${cat}"]`)!;
const valueOf = (cat: string, game = 0) => tile(cat, game).querySelector('.mpj-value')!.textContent;
const type = (cat: string, text: string, game = 0) => {
  fireEvent.click(tile(cat, game).querySelector('.mpj-open')!);
  fireEvent.change(tile(cat, game).querySelector('input')!, { target: { value: text } });
};
/** Enter closes the editor, keeping what was typed; the page's one Save writes it (off when nothing changed). */
const done = (cat: string, game = 0) => fireEvent.submit(tile(cat, game));
const saveTile = (cat: string, game = 0) => {
  done(cat, game);
  click('Save');
};
const restore = (name: string) => {
  click(name);
  click('Save');
};
const errors = () => [...document.querySelectorAll('.mpj-errors li')].map((li) => li.textContent);
const AARON = 'Edit Projections for Aaron Able';

describe('the Matchup Projections view', () => {
  it('opens from a skater\'s row with his projected games: the first open, any number open together, no inputs until a value is chosen', () => {
    mount();
    click(AARON);
    expect(screen.getByRole('heading', { name: 'Matchup Projections' })).toBeTruthy();
    expect(document.querySelector('.mpj-player')!.textContent).toBe('Aaron Able');
    const heads = () => [...document.querySelectorAll('.mpj-game-head')];
    const opened = () => heads().map((h) => h.getAttribute('aria-expanded'));
    expect(heads().map((h) => h.textContent)).toEqual(['Mon, Mar 1vs ZZZ', 'Tue, Mar 2vs ZZZ']);
    expect(opened()).toEqual(['true', 'false']);
    fireEvent.click(heads()[1]!);
    expect(opened()).toEqual(['true', 'true']);
    fireEvent.click(heads()[0]!);
    expect(opened()).toEqual(['false', 'true']);
    const cats = [...games()[0]!.querySelectorAll<HTMLElement>('.mpj-tile')].map((t) => t.dataset.cat);
    expect(cats).toEqual(base().scoring.skater); // every category of the league, in its order
    expect(document.querySelector('.mpj input')).toBeNull();
    expect(valueOf('g')).toBe('1.00');
  });

  it('a saved decimal recalculates the player, both totals and the scoreboard at once, for that game and category only', () => {
    const { box } = mount();
    const before = { a: cell('in', 'A'), out: cell('out', 'G') };
    expect(total('in')).toBe('6.0'); // Aaron 1 x 2 + Bruno 2 x 2
    click(AARON);
    type('g', '2.375');
    saveTile('g');
    expect(valueOf('g')).toBe('2.38');
    expect(valueOf('g', 1)).toBe('1.00');
    expect(valueOf('a')).toBe('0.50');
    expect(tile('g').classList.contains('edited')).toBe(true);
    expect(box.state!.matchup.projections).toEqual(only(2.375));
    expect(matchupOwner(box.state!.matchup)).toMatch(/^draft:/);
    click(/Back/);
    expect(total('in')).toBe('7.4'); // 2.375 + 1 + 4
    expect(cell('in', 'G')).toContain('7.4');
    expect(bd().textContent).toContain('1.00 × 1 + 2.38 = 3.4');
    expect({ a: cell('in', 'A'), out: cell('out', 'G') }).toEqual(before);
  });

  it('nothing is written until Save; Escape and Enter only close the editor; the value it opened with is no change', () => {
    const { box } = mount();
    click(AARON);
    const s = box.state!.matchup;
    const save_ = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save_().disabled).toBe(true);
    type('g', '1.00');
    done('g');
    type('g', '1');
    done('g');
    expect([save_().disabled, document.querySelector('.mpj-tile.edited')]).toEqual([true, null]);
    type('g', '9');
    fireEvent.keyDown(tile('g').querySelector('input')!, { key: 'Escape' });
    expect(document.querySelector('.mpj input')).toBeNull();
    expect([valueOf('g'), save_().disabled, box.state!.matchup]).toEqual(['9.00', false, s]);
    click('Save');
    expect([box.state!.matchup.projections, save_().disabled]).toEqual([only(9), true]);
  });

  it('Restore puts the original projection back', () => {
    const { box } = mount();
    click(AARON);
    type('g', '2.5');
    saveTile('g');
    restore('Restore Goals to 1.00');
    expect(valueOf('g')).toBe('1.00');
    expect(box.state!.matchup.projections).toBeUndefined();
    click(/Back/);
    expect(total('in')).toBe('6.0');
  });

  it('an edit is kept when the production rate changes; the other games follow the new rate and Restore returns to it', () => {
    mount();
    click(AARON);
    type('g', '2.5');
    saveTile('g');
    click(/Back/);
    click('Last Season'); // Aaron 5 a game
    expect(total('in')).toBe('11.5'); // 2.5 + 5 + Bruno 4
    click(AARON);
    expect([valueOf('g'), valueOf('g', 1)]).toEqual(['2.50', '5.00']);
    restore('Restore Goals to 5.00');
    expect(valueOf('g')).toBe('5.00');
  });

  it('ice time is edited as minutes and seconds and pooled per game', () => {
    mount(seeded((s) => run({ ...s, scoring: { ...s.scoring, skater: ['g', 'atoi'] } }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } }, { type: 'matchupCopyMyTeam' })));
    click(AARON);
    type('atoi', '24:00');
    saveTile('atoi');
    expect([valueOf('atoi'), valueOf('atoi', 1)]).toEqual(['24:00', '20:00']);
    click(/Back/);
    click('Show how Average Time on Ice is calculated');
    expect(total('in')).toBe('21:00'); // (24 + 20 + 20 + 20) / 4
    expect(bd().textContent).toContain('22:00 per game');
  });

  it('only the pencil opens the projections: the calculation, the games and the row itself do nothing', () => {
    mount();
    const li = screen.getByRole('button', { name: AARON }).closest('li')!;
    for (const el of [li, li.querySelector('.pp-calc')!, li.querySelector('.pp-name')!, li.querySelector('.pp-name .small')!, bd().querySelector('.pp-total b')!]) fireEvent.click(el);
    expect(document.querySelector('.mpj, [role="dialog"]')).toBeNull();
    // The controls come last; everything before them is the original row: the name and games, then the calculation.
    expect([...li.children].map((c) => c.className)).toEqual(['pp-name', 'pp-calc', 'mp-tools']);
    click(AARON);
    expect(document.querySelector('.mpj-player')!.textContent).toBe('Aaron Able');
  });

  it('the name in the row still opens the Player Card, not the projections', async () => {
    mount();
    fireEvent.click(within(bd()).getByRole('button', { name: 'Aaron Able' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(document.querySelector('.mpj')).toBeNull();
  });

  it('the view closes when the working matchup becomes another scenario, and that scenario is untouched', () => {
    const { box } = mount();
    act(() => box.dispatch!(save('A')));
    click(AARON);
    type('g', '9');
    saveTile('g');
    act(() => box.dispatch!(save('B')));
    expect(document.querySelector('.mpj')).toBeNull();
    act(() => box.dispatch!(open('A')));
    expect(total('in')).toBe('6.0');
    act(() => box.dispatch!(open('B')));
    expect(total('in')).toBe('14.0');
  });

  it('reads back after a reload', () => {
    const { box, view } = mount();
    click(AARON);
    type('g', '2.375');
    saveTile('g');
    const { state } = deserialize(serialize(box.state!));
    view.unmount();
    sessionStorage.clear();
    mount(state);
    expect(total('in')).toBe('7.4');
  });

  it('goalie rows, which are not projected, do not open it', () => {
    mount();
    fireEvent.click(document.querySelector<HTMLElement>('.tcs-ref button.tcs-cat')!);
    expect(bd().querySelector('.mp-open')).toBeNull();
  });
});

describe('staged editing: one editor, one Save (owner 2026-12-25)', () => {
  const expand = (n: number) => fireEvent.click(document.querySelectorAll('.mpj-game-head')[n]!);
  const inputs = () => [...document.querySelectorAll<HTMLInputElement>('.mpj input')].map((i) => i.value);
  const invalid = () => [...document.querySelectorAll<HTMLElement>('.mpj-tile.invalid')].map((t) => `${t.dataset.cat}@${games().indexOf(t.closest('.mpj-game')!)}`);
  const dialog = () => screen.queryByRole('alertdialog');
  const change = (text: string) => fireEvent.change(document.querySelector('.mpj input')!, { target: { value: text } });
  const FULL = ['g', 'a', 'pm', 'gwg', 'hat', 'atoi'] as AppState['scoring']['skater'];

  it('opening another editor, in any game, closes the last one and keeps its change; one Save writes them all', () => {
    const { box } = mount();
    click(AARON);
    expand(1);
    const s = box.state!.matchup;
    type('g', '2');
    expect(document.querySelectorAll('.mpj-tile button:not(.mpj-open):not(.mpj-restore)')).toHaveLength(0); // no Save or Cancel in a tile
    type('a', '3');
    type('sog', '4,5', 1);
    expect(inputs()).toEqual(['4,5']);
    expect([valueOf('g'), valueOf('a')]).toEqual(['2.00', '3.00']);
    expect([...document.querySelectorAll('.mpj-count')].map((c) => c.textContent)).toEqual(['2 edited', '1 edited']);
    expect(box.state!.matchup).toBe(s);
    click('Save');
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { g: 2, a: 3 }, [G2]: { sog: 4.5 } } });
    expect(inputs()).toEqual([]);
    expect(document.querySelector('.mpj')).not.toBeNull(); // Save stays on the page
    click(/Back/);
    expect(dialog()).toBeNull();
    expect(total('in')).toBe('7.0');
  });

  it('Back with unsaved changes: Cancel keeps everything, Discard writes nothing, Save writes and leaves', () => {
    const { box } = mount();
    click(AARON);
    const s = box.state!.matchup;
    type('g', '2');
    type('a', '3', 1);
    click(/Back/);
    expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Discard', 'Save']);
    click('Cancel');
    expect([valueOf('g'), inputs()]).toEqual(['2.00', ['3']]);
    click(/Back/);
    click('Discard');
    expect([document.querySelector('.mpj'), box.state!.matchup]).toEqual([null, s]);
    click(AARON);
    expect([valueOf('g'), valueOf('a', 1)]).toEqual(['1.00', '0.50']);
    type('g', '2');
    click(/Back/);
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Save' }));
    expect([document.querySelector('.mpj'), box.state!.matchup.projections]).toEqual([null, only(2)]);
  });

  it('an unusable value stops Save and Back\'s Save, is kept as typed, and is never read as zero or as no change', () => {
    const { box } = mount(run(base(), draft('d1')));
    click(AARON);
    type('g', '');
    done('g');
    expect([errors(), invalid()]).toEqual([[], []]); // nothing is called wrong before Save
    type('a', 'abc');
    const s = box.state!;
    click(/Back/);
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Save' }));
    expect([dialog(), box.state]).toEqual([null, s]);
    expect(errors()).toEqual(['Goals, Mon, Mar 1 vs ZZZ: Enter a value.', 'Assists, Mon, Mar 1 vs ZZZ: Enter a valid number.']);
    expect(document.activeElement).toBe(tile('g').querySelector('input'));
    expect(valueOf('a')).toBe('abc');
    click(/Back/);
    click('Cancel');
    expect([valueOf('a'), errors().length]).toEqual(['abc', 2]);
    click(/Back/);
    click('Discard');
    expect(box.state).toBe(s);
  });

  it('every problem is listed once under the heading with its statistic and game; Save opens the first one, wherever it is', () => {
    const { box } = mount(base(FULL));
    click(AARON);
    expand(1);
    type('a', '-1', 1);
    type('pm', '-2'); // the one statistic that may be negative
    type('gwg', '1.5', 1);
    type('hat', '0.9', 1);
    type('atoi', '24:75', 1);
    type('g', 'x', 1);
    expand(1); // closed again
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const s = box.state;
    click('Save');
    const at = 'Tue, Mar 2 vs ZZZ';
    expect(errors()).toEqual([
      `Goals, ${at}: Enter a valid number.`,
      `Assists, ${at}: Enter 0 or a positive number.`,
      `Game-Winning Goals, ${at}: Maximum for this game is 1.`,
      `Hat Tricks, ${at}: Maximum for this game is 0.33.`,
      `Time on Ice, ${at}: Enter minutes:seconds (e.g., 24:30) or decimal minutes.`,
    ]);
    expect(box.state).toBe(s);
    expect(document.querySelector('.mpj-head')!.nextElementSibling!.className).toBe('mpj-errors');
    expect(document.querySelectorAll('.mpj-game .mpj-errors, .mpj-tile [role="alert"]')).toHaveLength(0);
    expect(games()[1]!.classList.contains('open')).toBe(true);
    expect(document.activeElement).toBe(tile('g', 1).querySelector('input'));
    expect(scrolled.mock.contexts.at(-1)).toBe(tile('g', 1));
    expect(invalid()).toEqual(['g@1', 'a@1', 'gwg@1', 'hat@1', 'atoi@1']);
    expect(document.querySelectorAll('.mpj-tile.invalid .mpj-alert')).toHaveLength(5); // not color alone
    // Correcting one clears only that one, at once; Save goes to the first that is left.
    change('1.2');
    expect([errors().length, invalid()]).toEqual([4, ['a@1', 'gwg@1', 'hat@1', 'atoi@1']]);
    click('Save');
    expect(document.activeElement).toBe(tile('a', 1).querySelector('input'));
    expect(box.state).toBe(s);
    change('1');
    type('gwg', '1', 1);
    type('hat', '0.4', 1);
    type('atoi', '24:30', 1);
    expect([document.querySelector('.mpj-errors'), invalid()]).toEqual([null, []]);
    click('Save');
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { pm: -2 }, [G2]: { g: 1.2, a: 1, gwg: 1, hat: 0.4, atoi: 1470 } } });
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('a limit follows the staged Goals of its own game: lowering them makes a typed value a problem, raising them clears it', () => {
    const { box } = mount(base(FULL));
    click(AARON);
    type('gwg', '0.8');
    type('g', '0.5');
    click('Save');
    expect(errors()).toEqual(['Game-Winning Goals, Mon, Mar 1 vs ZZZ: Maximum for this game is 0.5.']);
    expect(valueOf('g')).toBe('0.50');
    type('g', '0.9');
    expect(errors()).toEqual([]);
    click('Save');
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { g: 0.9, gwg: 0.8 } } });
  });

  it('Restore is the way to remove a change: it is staged like the rest, and clears an unusable value and its mark', () => {
    const { box } = mount(edit(run(base(), draft('d1')), 5));
    click(AARON);
    type('g', '');
    click('Save');
    expect(errors()).toHaveLength(1);
    click('Restore Goals to 1.00');
    expect([errors(), inputs(), valueOf('g'), tile('g').className]).toEqual([[], [], '1.00', 'mpj-tile']);
    expect(box.state!.matchup.projections).toEqual(only(5));
    click('Save');
    expect(box.state!.matchup.projections).toBeUndefined();
  });

  it('leaving some other way asks too, but only while something is unsaved', () => {
    const guard: LeaveGuard = { current: null };
    render(<Host initial={base()} box={{}}><MatchupView onGoSettings={() => {}} leaveGuard={guard} /></Host>);
    click('Lineups');
    click('Simulate Matchup');
    click(AARON);
    expect(guard.current).toBeNull();
    type('g', '');
    const leave = vi.fn();
    act(() => guard.current!(leave));
    expect(screen.getByRole('alertdialog').querySelector('p')!.textContent).toBe('Your manual stat adjustments have not been saved.');
    answer('Save'); // the blank value cannot be saved, so the user stays with it
    expect([leave.mock.calls.length, screen.queryByRole('alertdialog')]).toEqual([0, null]);
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false);
    change('2');
    click('Save');
    expect(guard.current).toBeNull();
  });

  it('the red is a soft one: none of the site\'s alert colors', () => {
    const css = readFileSync('src/styles.css', 'utf8').match(/^\.mpj[^\n]*(invalid|errors|alert|--fix)[^\n]*$/gm)!.join('\n');
    expect(css).toContain('--fix-line: #cb8f8a');
    expect(css).not.toMatch(/var\(--bad|\bred\b/);
  });
});

/** Carl (c) is on my bench, Dmitri (d) on my fantasy IR; the opponent has Walt (w) on the bench and Zane (z) on IR. Two C seats a team. */
const full = () => {
  const s = seeded((x) => run({ ...x, scoring: { ...x.scoring, skater: PLAIN } }, { type: 'addPlayers', source: 'import', ids: ['d'] }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'w', 'z', 'gx'] } }));
  const ir = (id: string) => (e: AppState['roster'][number]) => (e.playerId === id ? { ...e, onIr: true } : e);
  return run({ ...s, roster: s.roster.map(ir('d')), matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: s.matchup.opponent.roster.map(ir('z')) } } }, { type: 'matchupCopyMyTeam' });
};

describe('players outside the lineup', () => {
  const off = (side: 'in' | 'out') => [...bd().querySelectorAll(`.pp-${side} .mp-off li`)].map((li) => `${li.querySelector('.name-link')!.textContent}: ${li.querySelector('.pp-calc')?.textContent ?? li.querySelector('.mp-ir')!.textContent}`);
  /** Everything the matchup holds except the edits and the draft identity: rosters, IR, lineups, period, simulation. */
  const rest = (s: AppState) => {
    const { projections: _edits, draftId: _draft, ...matchup } = s.matchup;
    return JSON.stringify({ ...s, matchup });
  };

  it('lists each team\'s bench and IR skaters with projected games, apart from the lineup, and no goalie', () => {
    mount(full());
    expect(off('in')).toEqual(['Carl Cole: Bench', 'Dmitri Dale: [IR]']);
    expect(off('out')).toEqual(['Walt West: Bench', 'Zane Zed: [IR]']);
    // IR is the same plain red text on both teams, between the name and the games, not the site's health badge; no header over the list (2026-12-24).
    expect(bd().querySelector('.inj-badge')).toBeNull();
    expect(readFileSync('src/styles.css', 'utf8').match(/^.*\.mp-ir\b.*$/gm)).toEqual([expect.not.stringMatching(/background/)]);
    expect([...bd().querySelectorAll('.mp-off li .pp-name')].filter((n) => n.querySelector('.mp-ir')).map((n) => n.textContent)).toEqual(['Dmitri Dale[IR] 2 to play', 'Zane Zed[IR] 2 to play']);
    expect(bd().textContent).not.toContain('Not in the lineup');
    expect(total('in')).toBe('6.0'); // Aaron and Bruno only, as before
    expect(bd().querySelector('[data-projections="gk"], [data-projections="gx"]')).toBeNull();
  });

  it.each([['Carl Cole', 'c', 'Bench', '3.00'], ['Dmitri Dale', 'd', 'IR', '4.00']])('%s: every projected game can be edited; no total, lineup, roster or IR placement changes', (name, id, tag, rate) => {
    const { box } = mount(full());
    const before = rest(box.state!);
    click(`Edit Projections for ${name}`);
    expect(games()).toHaveLength(2);
    expect([...document.querySelectorAll('.mpj-spot')].map((e) => e.textContent)).toEqual([tag, tag]);
    expect(valueOf('g')).toBe(rate);
    type('g', '7.5');
    saveTile('g');
    expect(valueOf('g')).toBe('7.50');
    expect(Object.keys(box.state!.matchup.projections!)).toEqual([id]);
    expect(rest(box.state!)).toBe(before);
    click(/Back/);
    expect(total('in')).toBe('6.0');
    const shown = screen.getByRole('button', { name: `Edit Projections for ${name}` }).closest('li')!.querySelector('.pp-calc, .mp-ir')!;
    expect([shown.textContent, shown.className]).toEqual(tag === 'IR' ? ['[IR]', 'mp-ir'] : [tag, 'pp-calc']); // looks like everyone else's: the edited colour is for figures only
  });

  it('a bench player\'s edit counts once the user puts him in the lineup and simulates again', () => {
    const { box } = mount(full());
    click('Edit Projections for Carl Cole');
    type('g', '7.5');
    saveTile('g');
    click(/Back/);
    act(() => box.dispatch!({ type: 'matchupSetOverride', team: 'me', date: '2027-03-01', override: { start: [], sit: [], lineup: { 'C#0': 'c', 'C#1': 'b', 'G#0': 'gk' } } }));
    expect(total('in')).toBe('6.0');
    click('Simulate Again');
    expect(total('in')).toBe('12.5'); // Mar 1: 7.5 + 2; Mar 2: 1 + 2
    click('Edit Projections for Aaron Able'); // in the lineup for one game, on the bench for the other: both are listed
    expect([...document.querySelectorAll('.mpj-game-head')].map((h) => h.querySelector('.mpj-spot')?.textContent ?? 'lineup')).toEqual(['Bench', 'lineup']);
  });

  it('bench and IR edits stay in their own saved, copied and unsaved scenarios', () => {
    let s = run(edit(edit(run(full(), draft('d1')), 7.5, G1, 'g', 'c'), 2, G1, 'g', 'd'), save('A'), save('B'));
    s = run(edit(s, 1, G1, 'g', 'd'), resave);
    expect([of(s, 'A')!.d![G1]!.g, of(s, 'B')!.d![G1]!.g, of(s, 'A')!.c, of(s, 'B')!.c]).toEqual([2, 1, { [G1]: { g: 7.5 } }, { [G1]: { g: 7.5 } }]);
    expect(run(s, { type: 'matchupNew' }).matchup.projections).toBeUndefined();
  });
});

describe('resetting manual stat adjustments (owner 2026-12-24, split in two 2026-12-25)', () => {
  const reset = (s: AppState) => run(s, { type: 'matchupResetProjections', owner: matchupOwner(s.matchup)! });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  const confirm = (name: string) => {
    click(name);
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Reset' }));
  };
  const dialog = () => screen.queryByRole('alertdialog');
  const without = (s: AppState) => {
    const { projections: _edits, ...matchup } = s.matchup;
    return JSON.stringify({ ...s, matchup });
  };
  /** Edits for my lineup, bench and IR and the opponent's lineup, bench and IR. */
  const everyone = (s: AppState) => ['a', 'c', 'd', 'x', 'w', 'z'].reduce((n, id) => edit(edit(n, 7, G1, 'g', id), 3, G2, 'a', id), s);

  it('removes every edit of both teams, lineup, bench and IR, and nothing else', () => {
    const start = run(full(), draft('d1'), { type: 'matchupSetPlayerRate', owner: 'draft:d1', team: 'me', playerId: 'a', rate: { basis: 'last-season', customDays: 30 } }, { type: 'matchupSetOverride', team: 'me', date: '2027-03-01', override: { start: [], sit: [], lineup: { 'C#0': 'c' } } });
    const s = everyone(start);
    expect(Object.keys(s.matchup.projections!)).toHaveLength(6);
    const after = reset(s);
    expect(after.matchup).toEqual(start.matchup);
    expect(without(after)).toBe(without(s));
  });

  it('is refused for another scenario and changes nothing without edits', () => {
    const s = everyone(run(full(), draft('d1')));
    for (const owner of ['draft:other', 'scenario:d1', '']) expect(run(s, { type: 'matchupResetProjections', owner })).toBe(s);
    const none = run(full(), draft('d1'));
    expect(reset(none)).toBe(none);
  });

  it('stays in its own scenario: the saved one keeps its edits until Save, copies always do, and both survive a reload and reopening', () => {
    let s = run(everyone(run(full(), draft('d1'))), save('A'), save('B'));
    const edits = of(s, 'A');
    s = reset(s); // B is open
    expect([of(s, 'A'), of(s, 'B')]).toEqual([edits, edits]);
    expect(scenarioChanged(s.matchup, undefined, s.matchupScenarios.find((x) => x.id === 'B')!)).toBe(true);
    expect(run(s, open('B')).matchup.projections).toEqual(edits); // reopened without saving
    s = deserialize(serialize(run(s, resave))).state;
    expect(s.matchup.projections).toBeUndefined();
    expect([of(s, 'A'), of(s, 'B')]).toEqual([edits, undefined]);
    expect(run(s, open('A')).matchup.projections).toEqual(edits);
    expect(run(s, open('A'), open('B')).matchup.projections).toBeUndefined();
  });

  const HIS = 'Reset Stat Adjustments';
  const ALL = 'Reset All Stat Adjustments';

  it.each([
    [HIS, 'Reset Aaron Able’s Stat Adjustments?', 'All manual stat changes for Aaron Able in this matchup will be cleared.'],
    [ALL, 'Reset All Manual Stat Adjustments?', 'All manual stat changes in this matchup will be cleared.'],
  ])('%s asks first, in the owner\'s words; Cancel, Escape and the backdrop change nothing', (name, title, body) => {
    const { box } = mount(everyone(run(full(), draft('d1'))));
    if (name === HIS) click(AARON);
    const s = box.state!;
    for (const leave of [() => click('Cancel'), () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }), () => fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!)]) {
      click(name);
      expect([within(dialog()!).getByRole('heading').textContent, dialog()!.querySelector('.confirm-msg')!.textContent]).toEqual([title, body]);
      expect(document.activeElement!.textContent).toBe('Cancel');
      leave();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(button(name));
      expect(box.state).toBe(s);
    }
  });

  it('a player\'s own reset clears his changes in every game, staged ones too, and nobody else\'s', () => {
    const { box } = mount(everyone(run(full(), draft('d1'))));
    click(AARON);
    expect(screen.queryByRole('button', { name: ALL })).toBeNull();
    const s = box.state!;
    type('g', 'abc'); // left unsaved, and not usable
    click('Save');
    expect(errors()).toHaveLength(1);
    confirm(HIS);
    const { a: _his, ...others } = s.matchup.projections!;
    expect(box.state!.matchup.projections).toEqual(others);
    expect(without(box.state!)).toBe(without(s));
    expect(document.querySelector('.mpj input, .mpj-restore, .mpj-count, .mpj-tile.edited, .mpj-errors, .mpj-tile.invalid')).toBeNull();
    expect([valueOf('g'), valueOf('a', 1), button(HIS).disabled]).toEqual(['1.00', '0.50', true]);
    click(/Back/); // nothing unsaved: no question
    click('Edit Projections for Carl Cole');
    expect(button(HIS).disabled).toBe(false);
  });

  it('with only staged changes his reset drops them and writes nothing; the reducer checks the owner and the player', () => {
    const { box } = mount(run(full(), draft('d1')));
    click(AARON);
    const s = box.state!.matchup;
    type('g', '9');
    confirm(HIS);
    expect([valueOf('g'), box.state!.matchup.projections]).toEqual(['1.00', undefined]);
    expect(box.state!.matchup).toEqual(s);
    const e = everyone(run(full(), draft('d1')));
    expect(run(e, { type: 'matchupResetProjections', owner: 'draft:other', playerId: 'a' })).toBe(e);
    expect(run(e, { type: 'matchupResetProjections', owner: 'draft:d1', playerId: 'b' })).toBe(e);
    const one = edit(run(full(), draft('d1')), 5);
    expect(run(one, { type: 'matchupResetProjections', owner: 'draft:d1', playerId: 'a' }).matchup).toEqual(run(full(), draft('d1')).matchup);
  });

  it('the main page\'s reset clears both teams, lineup, bench and IR', () => {
    const { box } = mount(everyone(run(full(), draft('d1'))));
    const s = box.state!;
    const edited = [total('in'), total('out')];
    confirm(ALL);
    expect(box.state!.matchup.projections).toBeUndefined();
    expect(without(box.state!)).toBe(without(s));
    expect([total('in'), total('out')]).not.toEqual(edited);
    expect([total('in'), button(ALL).disabled]).toEqual(['6.0', true]);
    for (const n of ['Aaron Able', 'Carl Cole', 'Dmitri Dale', 'Walt West', 'Zane Zed']) {
      click(`Edit Projections for ${n}`);
      expect(document.querySelector('.mpj-tile.edited, .mpj-count')).toBeNull();
      click(/Back/);
    }
  });

  it('both are off while there is nothing to reset, including when only archived numbers are left', () => {
    const s = run(base(), draft('d1'));
    for (const start of [full(), { ...s, matchup: { ...s.matchup, projections: { a: { [G1]: { 'old:g': 5 } } } } }]) {
      mount(start);
      expect(button(ALL).disabled).toBe(true);
      click(AARON);
      expect(button(HIS).disabled).toBe(true);
      fireEvent.click(button(HIS));
      expect(dialog()).toBeNull();
      cleanup();
      sessionStorage.clear();
    }
  });

  it('direct and calculated statistics return together', () => {
    const s = base(['g', 'a', 'pts', 'ppg', 'ppp', 'gwg', 'sog'] as AppState['scoring']['skater']);
    mount(s);
    const was = [cell('in', 'G'), cell('in', 'PTS'), cell('in', 'PPP')];
    click(AARON);
    const tiles = () => [...document.querySelectorAll('.mpj-value')].map((v) => v.textContent);
    const before = tiles();
    for (const [c, v] of [['evg', '3'], ['ppg', '2'], ['sog', '9']] as const) {
      type(c, v);
      saveTile(c);
    }
    expect([valueOf('g'), valueOf('pts'), valueOf('ppp')]).toEqual(['5.00', '5.50', '2.00']);
    confirm(HIS);
    expect(tiles()).toEqual(before);
    click(/Back/);
    expect([cell('in', 'G'), cell('in', 'PTS'), cell('in', 'PPP')]).toEqual(was);
  });
});

describe('the league decides what is edited (owner decisions 2026-12-23)', () => {
  type Cats = AppState['scoring']['skater'];
  /** gp 10 a player-game rate: Aaron G 1.0 = EV 0.6 + PP 0.3 + SH 0.1; A 1.5 = EV 0.8 + PP 0.5 + SH 0.2; GWG 0.2; HAT 0.1. */
  const SPLIT_ROW = [10, 10, 15, 25, 8, 3, 30, 0, 0, 0, 0, 0, 12000, 3, 1, 2, 0, 1];
  const rows = FILE.skaters as Record<string, { pos: string; s: number[] }>;
  const aaron = rows['nhl-1']!.s;
  beforeEach(() => { rows['nhl-1']!.s = SPLIT_ROW; });
  afterEach(() => { rows['nhl-1']!.s = aaron; });

  const openLeague = (...skater: string[]) => {
    const m = mount(base(skater as Cats));
    click(AARON);
    return m;
  };
  const score = (s: AppState, ...skater: string[]) => run(s, { type: 'setScoring', scoring: { ...s.scoring, skater: skater as Cats } });
  const shown = () => [...games()[0]!.querySelectorAll<HTMLElement>('.mpj-tile')].map((t) => `${t.dataset.cat}${t.querySelector('.mpj-open') ? '*' : ''}`).join(' ');
  const set = (cat: string, text: string, game = 0) => { type(cat, text, game); saveTile(cat, game); };
  const vals = (...cats: string[]) => cats.map((c) => valueOf(c)).join(' ');
  const stored = (b: Partial<HarnessBox>) => b.state!.matchup.projections?.a?.[G1];
  const totalOf = (cat: string) => cell('in', cat)!.match(/^-?[\d.]+/)![0];
  /** Save is refused, writes nothing and says why. */
  const refused = (b: Partial<HarnessBox>, message: string) => {
    const s = b.state;
    click('Save');
    expect(b.state).toBe(s);
    expect(errors()).toEqual([expect.stringContaining(message)]);
  };

  it.each([
    [['g', 'sog'], 'g* sog*'],
    [['g', 'ppg'], 'evg* ppg* shg* g ppg*'],
    [['g', 'ppg', 'shg'], 'evg* ppg* shg* g'],
    [['a', 'sog'], 'a* sog*'],
    [['a', 'ppa', 'sha'], 'eva* ppa* sha* a'],
    [['g', 'a', 'pts'], 'g* a* pts'],
    [['pts'], 'g* a* pts'], // Points alone: its parts are what is edited
    [['g', 'a', 'ppp', 'shp', 'sog'], 'evg* ppg* shg* eva* ppa* sha* g a ppp shp sog*'],
    [['g', 'a', 'ppp'], 'evg* ppg* shg* eva* ppa* sha* g a ppp'],
    [['ppp'], 'ppg* ppa* ppp'], // nothing scored needs the rest
    [['shp'], 'shg* sha* shp'],
    [['g', 'a', 'stpg'], 'evg* ppg* shg* g a* stpg'], // Assists has no scored part: edited directly
    [['g', 'a', 'stpa'], 'eva* ppa* sha* g* a stpa'],
    [['stp'], 'ppg* shg* ppa* sha* stp'],
    [['g', 'gwg', 'hat'], 'g* gwg* hat*'],
    [['def', 'sog'], 'def sog*'], // a forward's DEF is always 0
  ])('scoring %j shows %s (* editable)', (cats, want) => {
    openLeague(...cats);
    const w = want.split(' ');
    expect(shown().split(' ')).toEqual(w.filter((x, i) => w.indexOf(x) === i));
    fireEvent.click(tile(cats[0]!));
    expect(document.querySelector('.mpj input')).toBeNull();
  });

  it('default scoring: a part moves its total, every statistic that counts it, the scoreboard and nothing else', () => {
    const { box } = openLeague('g', 'a', 'pts', 'ppp', 'shp', 'stpg', 'stp', 'sog');
    expect(vals('evg', 'ppg', 'shg', 'g')).toBe('0.60 0.30 0.10 1.00');
    expect(vals('eva', 'ppa', 'sha', 'a')).toBe('0.80 0.50 0.20 1.50');
    expect(vals('pts', 'ppp', 'shp', 'stpg', 'stp')).toBe('2.50 0.80 0.30 0.40 1.10');
    set('ppg', '1.3');
    expect(vals('evg', 'ppg', 'shg', 'g', 'a', 'pts', 'ppp', 'shp', 'stpg', 'stp')).toBe('0.60 1.30 0.10 2.00 1.50 3.50 1.80 0.30 1.40 2.10');
    set('sha', '1.2');
    expect(vals('g', 'a', 'pts', 'ppp', 'shp', 'stp')).toBe('2.00 2.50 4.50 1.80 1.30 3.10');
    set('evg', '0');
    expect(vals('g', 'pts', 'ppp', 'stpg')).toBe('1.40 3.90 1.80 1.40');
    expect(vals('sog')).toBe('3.00');
    expect(valueOf('g', 1)).toBe('1.00'); // the other game
    expect(stored(box)).toEqual({ ppg: 1.3, sha: 1.2, evg: 0 });
    expect(games()[0]!.querySelector('.mpj-count')!.textContent).toBe('3 edited');
    expect(tile('g').getAttribute('title')).toBe('Calculated from Even-Strength Goals + Power-Play Goals + Short-Handed Goals');
    click(/Back/);
    // Aaron (edited game + original game) + Bruno (2 G, 0.5 A a game, none on special teams)
    expect(['G', 'A', 'PTS', 'PPP', 'SHP'].map(totalOf)).toEqual(['6.4', '5.0', '11.4', '2.6', '1.6']);
    click(AARON);
    for (const c of ['evg', 'ppg', 'shg', 'eva', 'ppa', 'sha']) if (tile(c).querySelector('.mpj-restore')) fireEvent.click(tile(c).querySelector('.mpj-restore')!);
    click('Save');
    expect(vals('g', 'a', 'pts', 'ppp', 'shp', 'stp')).toBe('1.00 1.50 2.50 0.80 0.30 1.10');
    expect(box.state!.matchup.projections).toBeUndefined();
  });

  it('a total and its parts are never both inputs: the reducer refuses the other', () => {
    const plain = edit(run(base(), draft('d1')), 5);
    for (const c of ['evg', 'ppg', 'ppp', 'gwg', 'old:g']) expect(edit(plain, 1, G1, c)).toBe(plain);
    const special = score(plain, 'g', 'a', 'ppp');
    expect(edit(special, 9)).toBe(special);
    expect(edit(special, 9, G1, 'a')).toBe(special);
  });

  describe('changing the scoring categories (owner 2026-12-23)', () => {
    it('a Goals or Assists edit the league now calculates is archived in every scenario and never comes back by itself', () => {
      let s = run(edit(edit(run(base(), draft('d1')), 5), 4, G1, 'a'), save('A'), { type: 'matchupNew' });
      s = score(run(s, open('A')), 'g', 'a', 'ppp');
      const kept = { a: { [G1]: { 'old:g': 5, 'old:a': 4 } } }; // the numbers are not discarded
      expect([s.matchup.projections, of(s, 'A')]).toEqual([kept, kept]);
      expect(scenarioChanged(s.matchup, undefined, s.matchupScenarios[0]!)).toBe(false);
      s = deserialize(serialize(s)).state;
      expect(s.matchup.projections).toEqual(kept);
      for (const cats of [['g', 'a', 'ppp'], ['g', 'a', 'sog'], ['g', 'ppg'], ['g', 'a', 'sog']]) {
        s = score(s, ...cats);
        cleanup();
        sessionStorage.clear();
        mount(s);
        expect(totalOf('G')).toBe('6.0'); // Aaron 1 x 2 + Bruno 2 x 2: the original projection
        click(AARON);
        expect(vals('g')).toBe('1.00');
        expect(document.querySelector('.mpj-count')).toBeNull();
      }
      expect(edit(s, 2).matchup.projections!.a![G1]).toEqual({ 'old:g': 5, 'old:a': 4, g: 2 }); // a new edit works as usual
    });

    it('part edits stay intact through any change and apply again when the parts are used', () => {
      const parts = { evg: 0, ppg: 1.3, sha: 1.2 };
      let s = score(run(base(), draft('d1')), 'g', 'a', 'ppp', 'shp');
      for (const [c, v] of Object.entries(parts)) s = edit(s, v, G1, c);
      s = run(s, save('A'));
      for (const cats of [['g', 'a'], ['sog'], ['g', 'ppg'], ['g', 'a', 'ppp', 'shp']]) {
        s = deserialize(serialize(score(s, ...cats))).state;
        expect([s.matchup.projections!.a![G1], of(s, 'A')!.a![G1]]).toEqual([parts, parts]);
      }
      mount(s);
      click(AARON);
      expect(vals('evg', 'ppg', 'shg', 'g', 'a', 'ppp', 'shp')).toBe('0.00 1.30 0.10 1.40 2.50 1.80 1.30');
    });

    it('while Goals is edited directly, part edits do not count; setting Goals replaces them for that game only', () => {
      let s = score(run(base(), draft('d1')), 'g', 'ppp');
      s = score(edit(edit(s, 3, G1, 'ppg'), 2, G2, 'ppg'), 'g', 'a');
      mount(s);
      expect(totalOf('G')).toBe('6.0');
      s = edit(s, 0.5);
      expect(s.matchup.projections).toEqual({ a: { [G1]: { 'old:ppg': 3, g: 0.5 }, [G2]: { ppg: 2 } } });
      s = score(s, 'g', 'ppp');
      expect(s.matchup.projections).toEqual({ a: { [G1]: { 'old:ppg': 3, 'old:g': 0.5 }, [G2]: { ppg: 2 } } });
    });

    it('a save from before this rule, holding both, keeps the parts and archives the total', () => {
      const raw = JSON.parse(serialize(edit(run(base(), draft('d1')), 5)));
      raw.matchup.projections.a[G1].ppg = 1;
      expect(deserialize(JSON.stringify(raw)).state.matchup.projections).toEqual({ a: { [G1]: { ppg: 1, 'old:g': 5 } } });
      delete raw.matchup.projections.a[G1].ppg;
      raw.scoring.skater = ['g', 'ppp'];
      expect(deserialize(JSON.stringify(raw)).state.matchup.projections).toEqual({ a: { [G1]: { 'old:g': 5 } } });
    });
  });

  describe('a league that scores Power-Play Points but not Goals', () => {
    it('shows GWG and Hat Tricks only when scored, limited by the hidden Goals: even-strength + edited power-play + short-handed', () => {
      openLeague('ppp');
      expect(shown()).toBe('ppg* ppa* ppp');
      cleanup();
      sessionStorage.clear();
      openLeague('ppp', 'gwg', 'hat');
      expect(shown()).toBe('ppg* ppa* ppp gwg* hat*');
      const max = (cat: string) => {
        fireEvent.click(tile(cat).querySelector('.mpj-open')!);
        const text = tile(cat).querySelector('.mpj-max')!.textContent;
        done(cat);
        return text;
      };
      expect([max('gwg'), max('hat')]).toEqual(['Max 1', 'Max 0.33']); // 0.6 + 0.3 + 0.1 = 1.0
      set('ppg', '1.4');
      set('ppa', '1');
      expect(vals('ppp')).toBe('2.40');
      expect([max('gwg'), max('hat')]).toEqual(['Max 1', 'Max 0.7']); // 0.6 + 1.4 + 0.1 = 2.1
      set('ppg', '0');
      expect([max('gwg'), max('hat')]).toEqual(['Max 0.7', 'Max 0.23']); // 0.6 + 0 + 0.1 = 0.7, not the original 1.0
    });

    it('a part edited while Goals was scored still counts in the hidden Goals after Goals is no longer scored', () => {
      let s = score(run(base(), draft('d1')), 'g', 'ppp', 'gwg');
      s = score(edit(edit(s, 0, G1, 'evg'), 0.05, G1, 'ppg'), 'ppp', 'gwg');
      mount(s);
      click(AARON);
      expect(vals('gwg')).toBe('0.15'); // 0 + 0.05 + 0.1; original 0.2
    });
  });

  it('missing special-teams data is never guessed: the parts are not offered and the known total stands', () => {
    rows['nhl-1']!.s = SPLIT_ROW.map((v, i) => (i === 13 || i === 14 ? null : v)) as number[];
    openLeague('g', 'a', 'ppp');
    expect(shown()).toBe('evg ppg shg eva ppa sha g a ppp');
    expect(vals('evg', 'ppg', 'g', 'ppp')).toBe('n/a n/a 1.00 0.80');
  });

  it('decimals and repeated edits do not drift, and leaving with Discard keeps the last saved value', () => {
    const { box } = openLeague('g', 'ppg', 'shg');
    for (const v of ['0.1', '0.7', '0.123456', '0.1', '0.2']) { set('evg', v); set('ppg', v); }
    set('evg', '0.1');
    type('evg', '9');
    click(/Back/);
    click('Discard');
    click(AARON);
    expect(stored(box)).toEqual({ evg: 0.1, ppg: 0.2 });
    restore('Restore Even-Strength Goals to 0.60');
    restore('Restore Power-Play Goals to 0.30');
    expect(vals('evg', 'ppg', 'shg', 'g')).toBe('0.60 0.30 0.10 1.00');
    expect(tile('g').classList.contains('changed')).toBe(false);
    click(/Back/);
    expect(totalOf('G')).toBe('6.0');
  });

  describe('Game-Winning Goals and Hat Tricks: capped by the goals of the same game', () => {
    it('Goals set to zero lowers both to zero at once, visibly, as edits of their own; raising Goals again raises neither', () => {
      const { box } = openLeague('g', 'gwg', 'hat');
      expect(vals('gwg', 'hat')).toBe('0.20 0.10');
      set('g', '0');
      expect(vals('g', 'gwg', 'hat')).toBe('0.00 0.00 0.00');
      expect(tile('gwg').classList.contains('edited')).toBe(true);
      expect(stored(box)).toEqual({ g: 0, gwg: 0, hat: 0 });
      expect(tile('gwg').querySelector('.mpj-restore')).toBeNull(); // nothing to restore to while Goals is 0
      expect([valueOf('gwg', 1), valueOf('hat', 1)]).toEqual(['0.20', '0.10']);
      set('g', '4');
      expect(vals('g', 'gwg', 'hat')).toBe('4.00 0.00 0.00');
      restore('Restore Goals to 1.00');
      expect(vals('g', 'gwg', 'hat')).toBe('1.00 0.00 0.00');
      restore('Restore Game-Winning Goals to 0.20');
      restore('Restore Hat Tricks to 0.10');
      expect(vals('gwg', 'hat')).toBe('0.20 0.10');
      expect(box.state!.matchup.projections).toBeUndefined();
    });

    it('only a value over the new limit is lowered, and only to the limit; a higher Goals changes neither', () => {
      const { box } = openLeague('g', 'gwg', 'hat');
      set('g', '0.5'); // GWG 0.2 and HAT 0.1 still fit
      expect(stored(box)).toEqual({ g: 0.5 });
      set('g', '0.27'); // HAT limit 0.09
      expect(vals('gwg', 'hat')).toBe('0.20 0.09');
      set('g', '0.15');
      expect(vals('gwg', 'hat')).toBe('0.15 0.05');
      set('g', '3.5');
      expect(vals('gwg', 'hat')).toBe('0.15 0.05');
      restore('Restore Hat Tricks to 0.10');
      expect(vals('hat')).toBe('0.10');
    });

    it.each([['2.7', '0.9', '0.91', '1', '1.01'], ['3', '1', '1.01', '1', '1.01'], ['5', '1', '1.2', '1', '2'], ['0.6', '0.2', '0.21', '0.6', '0.61'], ['0.3', '0.1', '0.11', '0.3', '0.31']])(
      '%s goals: hat tricks up to %s (not %s), game-winning goals up to %s (not %s)', (g, hat, overHat, gwg, overGwg) => {
        const { box } = openLeague('g', 'gwg', 'hat');
        set('g', g);
        for (const [cat, ok, over] of [['hat', hat, overHat], ['gwg', gwg, overGwg]] as const) {
          type(cat, over);
          expect(tile(cat).querySelector('.mpj-max')!.textContent).toBe(`Max ${ok}`);
          refused(box, `Maximum for this game is ${ok}.`);
          expect(stored(box)![cat]).toBeUndefined();
          fireEvent.change(tile(cat).querySelector('input')!, { target: { value: ok } });
          saveTile(cat);
          expect(valueOf(cat)).toBe(Number(ok).toFixed(2));
          expect(stored(box)![cat] ?? 0.1).toBe(Number(ok)); // 0.1 is the original hat-trick rate: no edit
        }
        expect(valueOf('g')).toBe(Number(g).toFixed(2)); // neither moves Goals
      });

    it('a lowered part of Goals lowers them the same way', () => {
      const { box } = openLeague('g', 'ppp', 'gwg', 'hat');
      set('evg', '0');
      set('shg', '0');
      expect(vals('g', 'gwg', 'hat')).toBe('0.30 0.20 0.10');
      set('ppg', '0.12');
      expect(vals('g', 'gwg', 'hat')).toBe('0.12 0.12 0.04');
      expect(stored(box)!.gwg).toBeCloseTo(0.12, 10);
    });

    it('each game has its own limit, and the matchup counts the sum of the games', () => {
      const { box } = openLeague('g', 'gwg', 'hat');
      fireEvent.click(document.querySelectorAll('.mpj-game-head')[1]!);
      set('g', '6'); // one hat trick at most, not two
      set('g', '0.9', 1);
      type('hat', '1.5');
      refused(box, 'Hat Tricks, Mon, Mar 1 vs ZZZ: Maximum for this game is 1.');
      fireEvent.change(tile('hat').querySelector('input')!, { target: { value: '1' } });
      saveTile('hat');
      set('gwg', '1');
      type('hat', '0.5', 1); // total Goals 6.9 would allow it; this game does not
      refused(box, 'Hat Tricks, Tue, Mar 2 vs ZZZ: Maximum for this game is 0.3.');
      fireEvent.change(tile('hat', 1).querySelector('input')!, { target: { value: '0.3' } });
      saveTile('hat', 1);
      set('gwg', '0.9', 1);
      click(/Back/);
      expect(['G', 'GWG', 'HAT'].map(totalOf)).toEqual(['10.9', '1.9', '1.3']); // Bruno adds 4 goals only
    });

    it('a new production rate cannot leave a value over the limit, and Goals raised later does not lift it', () => {
      const { box } = openLeague('g', 'gwg');
      set('g', '0.2');
      expect(stored(box)).toEqual({ g: 0.2 });
      rows['nhl-1']!.s = SPLIT_ROW.map((v, i) => (i === 15 ? 6 : v)); // GWG 0.6 a game after a refresh
      click(/Back/);
      act(() => box.dispatch!(save('A')));
      act(() => box.dispatch!({ type: 'matchupSetProjection', owner: 'scenario:A', playerId: 'a', gameId: G2, category: 'g', value: 0.9 }));
      click(AARON);
      expect(vals('gwg')).toBe('0.20');
      expect(tile('gwg').classList.contains('edited')).toBe(true); // shown as changed, without an edit to restore
      expect(tile('gwg').querySelector('.mpj-restore')).toBeNull();
      set('g', '0.8');
      expect(vals('gwg')).toBe('0.20');
      expect(stored(box)).toEqual({ g: 0.8, gwg: 0.2 });
    });

    it('an automatic reduction stays in the scenario it was made in', () => {
      const { box } = mount(base(['g', 'gwg', 'hat'] as Cats));
      act(() => box.dispatch!(save('A')));
      act(() => box.dispatch!(save('B')));
      click(AARON);
      set('g', '0');
      act(() => box.dispatch!(resave));
      expect(of(box.state!, 'B')).toEqual({ a: { [G1]: { g: 0, gwg: 0, hat: 0 } } });
      expect(of(box.state!, 'A')).toBeUndefined();
      act(() => box.dispatch!(open('A')));
      expect(['G', 'GWG', 'HAT'].map(totalOf)).toEqual(['6.0', '0.4', '0.2']);
    });
  });
});

describe('derived statistics', () => {
  const DERIVED = ['g', 'a', 'pts', 'ppp', 'shp', 'stp'];
  const scored = () => {
    const s = base();
    return { ...s, scoring: { ...s.scoring, skater: ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shp', 'stp', 'sog'] as AppState['scoring']['skater'] } };
  };
  it('are shown without any way to edit them, and follow an edit of a part in the tile, the totals and the scoreboard', () => {
    const { box } = mount(scored());
    expect([cell('in', 'G'), cell('in', 'PTS'), cell('in', 'PPP')].map((x) => x!.slice(0, 3))).toEqual(['6.0', '8.0', '0.0']); // points: Aaron (1 + 0.5) x 2 + Bruno (2 + 0.5) x 2
    click(AARON);
    for (const c of DERIVED) {
      expect(tile(c).classList.contains('derived')).toBe(true);
      expect(tile(c).querySelector('button')).toBeNull();
      fireEvent.click(tile(c));
      fireEvent.click(tile(c).querySelector('.mpj-value')!);
      expect(tile(c).querySelector('input')).toBeNull();
    }
    expect(document.querySelectorAll('.mpj-game.open .mpj-open')).toHaveLength(7); // EV, PP and SH goals and assists, SOG
    type('evg', '2.5');
    saveTile('evg');
    expect([valueOf('pts'), valueOf('pts', 1), valueOf('a')]).toEqual(['3.00', '1.50', '0.50']);
    type('ppg', '1');
    saveTile('ppg');
    expect([valueOf('g'), valueOf('pts')]).toEqual(['3.50', '4.00']); // a power-play goal is a goal
    expect([valueOf('ppp'), valueOf('stp'), valueOf('ppa'), valueOf('shp')]).toEqual(['1.00', '1.00', '0.00', '0.00']);
    expect(games()[0]!.querySelector('.mpj-count')!.textContent).toBe('2 edited'); // only what the user edited
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { evg: 2.5, ppg: 1 } } });
    click(/Back/);
    expect([cell('in', 'G'), cell('in', 'PTS'), cell('in', 'PPP')].map((x) => x!.slice(0, 3))).toEqual(['8.5', '10.', '1.0']);
    click('Show how Points is calculated');
    expect(total('in')).toBe('10.5');
    expect(bd().textContent).toContain('1.50 × 1 + 4.00 = 5.5');
    click(AARON);
    restore('Restore Even-Strength Goals to 1.00');
    expect(valueOf('pts')).toBe('2.50');
  });
});
