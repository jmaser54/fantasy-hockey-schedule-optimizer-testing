// @vitest-environment jsdom
// Manual projection edits (PP-001; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"): exact scenario ownership, calculation, and the Matchup Projections view.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { deserialize, reducer, serialize, type Action, type AppState } from '../state/appState.ts';
import { scenarioChanged } from '../state/matchupScenarios.ts';
import { matchupOwner, projectionEdit, type ProjectionEdits } from '../state/projectionEdits.ts';
import { Host, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { parseProjection } from './MatchupProjections.tsx';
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
const base = () => seeded((s) => run(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } }, { type: 'matchupCopyMyTeam' }));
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
    expect(['1.375', '.5', '0,25', '7', ' 2. '].map((t) => parseProjection('g', t))).toEqual([1.375, 0.5, 0.25, 7, 2]);
    expect(['', 'abc', '-1', '1e5', '1.2.3', 'Infinity'].map((t) => parseProjection('g', t))).toEqual([null, null, null, null, null, null]);
    expect(parseProjection('pm', '-0.5')).toBe(-0.5);
    expect(['18:30', '18.5', '18:75'].map((t) => parseProjection('atoi', t))).toEqual([1110, 1110, null]);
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
const saveTile = (cat: string, game = 0) => fireEvent.click(within(tile(cat, game)).getByRole('button', { name: 'Save' }));
const AARON = 'Projected games for Aaron Able';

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

  it('Cancel, Escape and an unchanged Save change nothing; a value that is not a number cannot be saved', () => {
    const { box } = mount();
    click(AARON);
    const s = box.state!.matchup;
    type('g', '9');
    fireEvent.click(within(tile('g')).getByRole('button', { name: 'Cancel' }));
    type('g', '9');
    fireEvent.keyDown(tile('g').querySelector('input')!, { key: 'Escape' });
    type('g', '1.00');
    saveTile('g');
    type('g', 'abc');
    expect((within(tile('g')).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(tile('g'));
    expect(box.state!.matchup).toBe(s);
  });

  it('Restore puts the original projection back', () => {
    const { box } = mount();
    click(AARON);
    type('g', '2.5');
    saveTile('g');
    click('Restore Goals to 1.00');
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
    click('Restore Goals to 5.00');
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
    fireEvent.click(bd().querySelector<HTMLElement>('.mp-cats button:last-child')!);
    expect(bd().querySelector('.mp-open')).toBeNull();
  });
});

describe('players outside the lineup', () => {
  /** Carl (c) is on my bench, Dmitri (d) on my fantasy IR; the opponent has Walt (w) on the bench and Zane (z) on IR. Two C seats a team. */
  const full = () => {
    const s = seeded((x) => run(x, { type: 'addPlayers', source: 'import', ids: ['d'] }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'w', 'z', 'gx'] } }));
    const ir = (id: string) => (e: AppState['roster'][number]) => (e.playerId === id ? { ...e, onIr: true } : e);
    return run({ ...s, roster: s.roster.map(ir('d')), matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: s.matchup.opponent.roster.map(ir('z')) } } }, { type: 'matchupCopyMyTeam' });
  };
  const off = (side: 'in' | 'out') => [...bd().querySelectorAll(`.pp-${side} .mp-off li`)].map((li) => `${li.querySelector('.name-link')!.textContent}: ${li.querySelector('.mp-open')!.textContent}`);
  /** Everything the matchup holds except the edits and the draft identity: rosters, IR, lineups, period, simulation. */
  const rest = (s: AppState) => {
    const { projections: _edits, draftId: _draft, ...matchup } = s.matchup;
    return JSON.stringify({ ...s, matchup });
  };

  it('lists each team\'s bench and IR skaters with projected games, apart from the lineup, and no goalie', () => {
    mount(full());
    expect(off('in')).toEqual(['Carl Cole: Bench', 'Dmitri Dale: IR']);
    expect(off('out')).toEqual(['Walt West: Bench', 'Zane Zed: IR']);
    expect(total('in')).toBe('6.0'); // Aaron and Bruno only, as before
    expect(bd().querySelector('[data-projections="gk"], [data-projections="gx"]')).toBeNull();
  });

  it.each([['Carl Cole', 'c', 'Bench', '3.00'], ['Dmitri Dale', 'd', 'IR', '4.00']])('%s: every projected game can be edited; no total, lineup, roster or IR placement changes', (name, id, tag, rate) => {
    const { box } = mount(full());
    const before = rest(box.state!);
    click(`Projected games for ${name}`);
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
    expect(screen.getByRole('button', { name: `Projected games for ${name}` }).textContent).toBe(tag);
  });

  it('a bench player\'s edit counts once the user puts him in the lineup and simulates again', () => {
    const { box } = mount(full());
    click('Projected games for Carl Cole');
    type('g', '7.5');
    saveTile('g');
    click(/Back/);
    act(() => box.dispatch!({ type: 'matchupSetOverride', team: 'me', date: '2027-03-01', override: { start: [], sit: [], lineup: { 'C#0': 'c', 'C#1': 'b', 'G#0': 'gk' } } }));
    expect(total('in')).toBe('6.0');
    click('Simulate Again');
    expect(total('in')).toBe('12.5'); // Mar 1: 7.5 + 2; Mar 2: 1 + 2
    click('Projected games for Aaron Able'); // in the lineup for one game, on the bench for the other: both are listed
    expect([...document.querySelectorAll('.mpj-game-head')].map((h) => h.querySelector('.mpj-spot')?.textContent ?? 'lineup')).toEqual(['Bench', 'lineup']);
  });

  it('bench and IR edits stay in their own saved, copied and unsaved scenarios', () => {
    let s = run(edit(edit(run(full(), draft('d1')), 7.5, G1, 'g', 'c'), 2, G1, 'g', 'd'), save('A'), save('B'));
    s = run(edit(s, 1, G1, 'g', 'd'), resave);
    expect([of(s, 'A')!.d![G1]!.g, of(s, 'B')!.d![G1]!.g, of(s, 'A')!.c, of(s, 'B')!.c]).toEqual([2, 1, { [G1]: { g: 7.5 } }, { [G1]: { g: 7.5 } }]);
    expect(run(s, { type: 'matchupNew' }).matchup.projections).toBeUndefined();
  });
});

describe('derived statistics', () => {
  const DERIVED = ['pts', 'ppp', 'shp', 'stp'];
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
    expect(document.querySelectorAll('.mpj-game.open .mpj-open')).toHaveLength(5); // G, A, PPG, PPA, SOG
    type('g', '2.5');
    saveTile('g');
    expect([valueOf('pts'), valueOf('pts', 1), valueOf('a')]).toEqual(['3.00', '1.50', '0.50']);
    type('ppg', '1');
    saveTile('ppg');
    expect([valueOf('ppp'), valueOf('stp'), valueOf('ppa'), valueOf('shp')]).toEqual(['1.00', '1.00', '0.00', '0.00']);
    expect(games()[0]!.querySelector('.mpj-count')!.textContent).toBe('2 edited'); // only what the user edited
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { g: 2.5, ppg: 1 } } });
    click(/Back/);
    expect([cell('in', 'G'), cell('in', 'PTS'), cell('in', 'PPP')].map((x) => x!.slice(0, 3))).toEqual(['7.5', '9.5', '1.0']);
    click('Show how Points is calculated');
    expect(total('in')).toBe('9.5');
    expect(bd().textContent).toContain('1.50 × 1 + 3.00 = 4.5');
    click(AARON);
    click('Restore Goals to 1.00');
    expect(valueOf('pts')).toBe('1.50');
  });
});
