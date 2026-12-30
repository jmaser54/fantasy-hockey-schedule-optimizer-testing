// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { DOUBLE_TAP_MS, GuidedAdd } from './GuidedAdd.tsx';
import { GuidedAddCtx } from './guidedAddContext.ts';
import { PlayerCardHost, PlayerName } from './PlayerCard.tsx';
import { answer, D1, Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

/** The clock of the double-tap guard: every tap below is a second after the one before, unless a test says otherwise. */
let now = 0;
let step = 1000;
beforeEach(() => {
  step = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += step));
  window.scrollTo = vi.fn() as never;
});
afterEach(cleanup);
/** Fantasy IR needs an explicit injury designation (injuryIrEligibility.test.ts covers the rule): these tests are about limits and confirmations, so every player is reported OUT. */
const ALL_OUT = Object.fromEntries(players.map((q) => [q.id, 'OUT']));

const TODAY = easternToday();
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => { const p = players.find((q) => q.id === id); return p && { ...p, injuryStatus: 'OUT' }; } };

/** My Team: a, c, gk active; b on IR; a saved lineup for D1 seating a (C#0) and gk. `roster`/`ir` are the league limits. */
function team(roster = 3, ir = 2): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: roster, irSlots: ir } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c', 'gk', 'b'] });
  s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
  return reducer(s, { type: 'setManual', date: D1, override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': null, 'G#0': 'gk' } } });
}

/** The app's wiring in miniature: the card starts the guided Add; the guided screen replaces My Team until it ends. */
function Shell() {
  const [gid, setGid] = useState<string | null>(null);
  return (
    <GuidedAddCtx.Provider value={{ start: setGid }}>
      {gid ? <GuidedAdd incomingId={gid} onDone={() => setGid(null)} onCancel={() => setGid(null)} /> : <div data-testid="my-team"><PlayerName nhlId={4} name="Dmitri Dale" /><PlayerName nhlId={1} name="Aaron Able" /></div>}
      <PlayerCardHost />
    </GuidedAddCtx.Provider>
  );
}
function mount(s: AppState, espn: Record<string, string> = ALL_OUT) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={espn} initial={s} box={box}><Shell /></Host>);
  return box as HarnessBox;
}
const startGuided = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Dmitri Dale' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }));
};
const row = (name: string) => screen.getByText(name, { selector: '.guided-name' }).closest('li') as HTMLElement;
const buttonsOf = (name: string) => within(row(name)).queryAllByRole('button').map((b) => b.textContent);
const tap = (name: string, label: 'Drop' | 'Move to IR' | 'Activate') => fireEvent.click(within(row(name)).getByRole('button', { name: label }));
const dialog = () => screen.getByRole('alertdialog');
const FULL = 'Roster is full. Drop or move a player to IR.';
const IR_FULL = 'IR is full. Select a player to activate from IR.';
const dispatchExternal = (box: HarnessBox, ops: { kind: 'add' | 'drop' | 'toIr' | 'activate'; playerId: string; date: string }[]) =>
  act(() => box.dispatch({ type: 'rosterTransaction', plan: planFor(box.state, 'me', env, { type: 'apply', ops, enforceLimits: false }) }));
const ids = (s: AppState) => s.roster.map((e) => e.playerId);

describe('entry', () => {
  it('with roster space, Add keeps the concise confirmation (no guided screen)', () => {
    const box = mount(team(9, 2));
    startGuided();
    expect(screen.getByText('Add Dmitri Dale to Your Team?')).toBeTruthy();
    expect(screen.queryByText(/Roster is (already )?full/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(ids(box.state)).toContain('d');
  });
  it('a full roster opens the guided screen, keeps the incoming player and shows no raw planner error', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(FULL)).toBeTruthy();
    expect(screen.getByText('Adding Dmitri Dale')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/would have|limit is/i);
    expect(screen.queryByRole('button', { name: 'Update Roster' })).toBeNull(); // nothing is staged
    expect(box.state).toBe(s0);
  });
});

describe('the whole roster with every health status', () => {
  const badge = (name: string) => row(name).querySelector('.inj-badge');
  it('lists every player, players on IR included, with team and positions, in the roster list’s order', () => {
    mount(team(3, 2));
    startGuided();
    expect([...document.querySelectorAll('.guided-list > li')].map((l) => l.querySelector('.guided-name')?.textContent ?? l.textContent)).toEqual(['Aaron Able', 'Carl Cole', 'Gus Keeper', 'On IR', 'Bruno Baker']);
    expect(row('Aaron Able').querySelector('.guided-meta')!.textContent).toBe('AAA · C[O]');
    expect(row('Gus Keeper').querySelector('.guided-meta')!.textContent).toBe('GKA · G[O]');
    expect(buttonsOf('Aaron Able')).toEqual(['Drop', 'Move to IR']);
    expect(buttonsOf('Bruno Baker')).toEqual(['Drop', 'Activate']);
  });
  it('shows a player’s own positions when the user changed them', () => {
    mount(reducer(team(), { type: 'updateEntry', id: 'c', patch: { positionsOverride: ['LW', 'RW'] } }));
    startGuided();
    expect(row('Carl Cole').querySelector('.guided-meta')!.textContent).toMatch(/^CCC · LW, RW/);
  });
  it('an injured player on IR and a healthy player with a custom IR status have the same [IR] label; other statuses keep theirs; a healthy player has none', () => {
    const s0 = { ...team(3, 2), injuryOverrides: { 'nhl-3': 'INJURY_RESERVE' } }; // Carl is healthy by ESPN; the user says IR
    mount(s0, { b: 'INJURY_RESERVE', a: 'DAY_TO_DAY' });
    startGuided();
    for (const n of ['Bruno Baker', 'Carl Cole']) expect(badge(n)!.outerHTML).toBe('<span class="inj-badge" data-out="true" title="IR">[IR]</span>');
    expect(badge('Aaron Able')!.outerHTML).toBe('<span class="inj-badge" data-out="false" title="Day-to-day">[DTD]</span>');
    expect(badge('Gus Keeper')).toBeNull();
  });
  it('fantasy IR placement is not a health status: a healthy player on IR is listed there with no label, and a suspended active player is not', () => {
    mount({ ...team(3, 2), injuryOverrides: { 'nhl-1': 'SUSPENSION' } }, {});
    startGuided();
    expect(badge('Bruno Baker')).toBeNull();
    expect(row('Bruno Baker').previousElementSibling!.textContent).toBe('On IR');
    expect(badge('Aaron Able')!.textContent).toBe('[SSPD]');
    expect(row('Aaron Able').previousElementSibling).toBeNull();
  });
});

describe('Drop: one question, one transaction with the addition', () => {
  it('asks at once with the exact wording, Cancel on the left; Cancel changes nothing and stays on the screen', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    tap('Carl Cole', 'Drop');
    expect(dialog().querySelector('h2')!.textContent).toBe('Drop player?');
    expect(dialog().querySelector('p')!.textContent).toBe('Drop Carl Cole for Dmitri Dale?');
    expect(within(dialog()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Confirm']);
    answer('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('Adding Dmitri Dale')).toBeTruthy();
    expect(box.state).toBe(s0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); // leaving the screen
    expect(screen.getByTestId('my-team')).toBeTruthy();
    expect(box.state).toBe(s0);
  });
  it('Confirm commits exactly one drop and one addition, as one transaction with dated events; history and everyone else stay', () => {
    const s0 = team(3, 2);
    const box = mount(s0);
    startGuided();
    tap('Carl Cole', 'Drop');
    answer('Confirm');
    expect(screen.getByTestId('my-team')).toBeTruthy(); // back to My Team
    const last = (id: string) => box.state.rosterEvents.filter((e) => e.playerId === id).at(-1);
    expect(last('d')).toMatchObject({ date: TODAY, status: 'active' });
    expect(last('c')).toMatchObject({ date: TODAY, status: 'out' });
    expect(last('a')).toEqual(s0.rosterEvents.filter((e) => e.playerId === 'a').at(-1)); // nobody else is touched
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['add', 'drop']);
    for (const e of s0.rosterEvents) expect(box.state.rosterEvents).toContainEqual(e);
    expect(ids(box.state)).toEqual(expect.arrayContaining(['a', 'b', 'c', 'd', 'gk'])); // entries (history) are kept
    expect(box.toast).not.toHaveBeenCalled(); // the roster change is visible: no success toast
  });
  it('a roster already over its limit takes the player for one drop', () => {
    const box = mount(team(2, 2)); // three active, limit two
    startGuided();
    tap('Carl Cole', 'Drop');
    answer('Confirm');
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['add', 'drop']);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd').at(-1)).toMatchObject({ status: 'active' });
  });
  it('a player on IR would open no spot: the reason is given and nothing is dropped', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    tap('Bruno Baker', 'Drop');
    expect(dialog().textContent).toBe('Roster not changedBruno Baker is on IR, so dropping this player would not open a roster spot for Dmitri Dale.Close');
    answer('Close');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state).toBe(s0);
  });
  it('a double click on Confirm commits once', () => {
    const box = mount(team());
    startGuided();
    tap('Carl Cole', 'Drop');
    const btn = within(dialog()).getByRole('button', { name: 'Confirm' });
    const seq = box.state.txLog.seq;
    act(() => {
      btn.click();
      btn.click();
    });
    expect(box.state.txLog.seq).toBe(seq + 1);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toHaveLength(1);
  });
  it('a double tap on Drop neither confirms nor dismisses the question that appeared under the finger', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    step = DOUBLE_TAP_MS / 10;
    tap('Carl Cole', 'Drop');
    answer('Confirm');
    fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!);
    expect(dialog()).toBeTruthy();
    expect(box.state).toBe(s0);
    step = 1000;
    answer('Confirm');
    expect(box.state).not.toBe(s0);
  });
  it('a change under the open question is not committed: it asks again, then commits the refreshed plan', () => {
    const box = mount(team(3, 3));
    startGuided();
    tap('Carl Cole', 'Drop');
    dispatchExternal(box, [{ kind: 'toIr', playerId: 'gk', date: TODAY }]); // My Team moves while the question is open (another tab)
    const before = box.state;
    answer('Confirm');
    expect(box.state).toBe(before);
    expect(dialog().textContent).toMatch(/Your roster changed\. Please confirm again\.\nDrop Carl Cole for Dmitri Dale\?/);
    answer('Confirm');
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd').at(-1)).toMatchObject({ status: 'active' });
  });
  it('a change that became invalid is refused with the reason and nothing committed (no partial update)', () => {
    const box = mount(team(3, 3));
    startGuided();
    tap('Carl Cole', 'Drop');
    dispatchExternal(box, [{ kind: 'drop', playerId: 'c', date: TODAY }]); // c is already gone
    const before = box.state;
    answer('Confirm');
    expect(box.state).toBe(before);
    expect(within(dialog()).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(dialog().textContent).toBe('Roster not changedThat player is not on the roster on that date.Close');
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toHaveLength(0);
  });
  it('room that appeared meanwhile: the player can be added alone, after a question', () => {
    const box = mount(team(3, 3));
    startGuided();
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    dispatchExternal(box, [{ kind: 'drop', playerId: 'c', date: TODAY }]);
    expect(screen.queryByText(FULL)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(dialog().textContent).toBe('Add player?Add Dmitri Dale?CancelConfirm');
    answer('Confirm');
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind)).toEqual(['add']);
  });
});

describe('Move to IR and Activate', () => {
  const irButton = (name: string) => within(row(name)).queryByRole('button', { name: 'Move to IR' }) as HTMLButtonElement | null;
  it('an eligible player’s button has the highlighted look and is enabled whether a slot is free or IR is full; an ineligible player has no such button', () => {
    for (const ir of [2, 1]) {
      mount(team(3, ir), { a: 'OUT', b: 'OUT', gk: 'DAY_TO_DAY' });
      startGuided();
      expect(irButton('Aaron Able')!.className).toBe('btn small act-ir'); // the Player Card's and the roster list's amber
      expect(irButton('Aaron Able')!.disabled).toBe(false);
      for (const n of ['Carl Cole', 'Gus Keeper']) expect(irButton(n)).toBeNull(); // healthy, day-to-day
      cleanup();
    }
  });
  it('with a free slot: asks, then the IR move and the addition commit together', () => {
    const s0 = team(3, 2);
    const box = mount(s0);
    startGuided();
    tap('Aaron Able', 'Move to IR');
    expect(dialog().textContent).toBe('Move player to IR?Move Aaron Able to IR and add Dmitri Dale?CancelConfirm');
    expect(box.state).toBe(s0);
    answer('Confirm');
    expect(screen.getByTestId('my-team')).toBeTruthy();
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['add', 'toIr']);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'a').at(-1)).toMatchObject({ date: TODAY, status: 'ir' });
  });
  it('with a full IR: the exact message, nothing written; Activate then swaps the two in one transaction and the incoming player still waits', () => {
    const s0 = team(3, 1); // b already fills the one IR slot
    const box = mount(s0);
    startGuided();
    tap('Aaron Able', 'Move to IR');
    expect(screen.getByText(IR_FULL)).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state).toBe(s0);
    tap('Bruno Baker', 'Activate');
    expect(dialog().textContent).toBe('Activate player?Activate Bruno Baker and move Aaron Able to IR?\nThe roster will still be full, so Dmitri Dale is not added yet.CancelConfirm');
    answer('Cancel');
    expect(screen.getByText(IR_FULL)).toBeTruthy(); // still waiting for the choice
    expect(box.state).toBe(s0);
    tap('Bruno Baker', 'Activate');
    answer('Confirm');
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['activate', 'toIr']);
    expect(box.state.roster.filter((e) => e.onIr).map((e) => e.playerId)).toEqual(['a']); // the IR limit holds
    expect(screen.queryByText(IR_FULL)).toBeNull();
    expect(screen.getByText('Adding Dmitri Dale')).toBeTruthy(); // the screen stays, with the new roster
    expect(screen.getByText(FULL)).toBeTruthy();
    expect(buttonsOf('Aaron Able')).toEqual(['Drop', 'Activate']);
    tap('Bruno Baker', 'Drop');
    answer('Confirm');
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd').at(-1)).toMatchObject({ status: 'active' });
  });
  it('the waiting Move to IR can be cancelled, and another action replaces it openly: only what is asked is committed', () => {
    const s0 = team(3, 1);
    const box = mount(s0);
    startGuided();
    tap('Aaron Able', 'Move to IR');
    fireEvent.click(within(screen.getByText(IR_FULL).closest('li')!).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(IR_FULL)).toBeNull();
    tap('Aaron Able', 'Move to IR');
    tap('Carl Cole', 'Drop');
    expect(screen.queryByText(IR_FULL)).toBeNull();
    answer('Confirm');
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => [o.kind, o.playerId]).sort()).toEqual([['add', 'd'], ['drop', 'c']]);
    expect(box.state.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
  });
  it('Activate with a full roster and nobody waiting says why, and changes nothing', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    tap('Bruno Baker', 'Activate');
    expect(dialog().textContent).toBe(`Roster not changed${FULL}Close`);
    expect(box.state).toBe(s0);
  });
  it('a swap whose player lost the designation meanwhile is refused whole, with the reason', () => {
    const box = mount({ ...team(3, 1), injuryOverrides: { 'nhl-1': 'OUT' } }, {});
    startGuided();
    tap('Aaron Able', 'Move to IR');
    tap('Bruno Baker', 'Activate');
    act(() => box.dispatch({ type: 'setInjuryOverrides', overrides: {} }));
    const before = box.state;
    answer('Confirm');
    expect(box.state).toBe(before);
    expect(dialog().textContent).toMatch(/Out, IR or Suspended/);
  });
});
