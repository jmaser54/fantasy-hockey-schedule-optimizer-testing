// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { GuidedAdd } from './GuidedAdd.tsx';
import { GuidedAddCtx } from './guidedAddContext.ts';
import { PlayerCardHost, PlayerName } from './PlayerCard.tsx';
import { D1, Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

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
function mount(s: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ALL_OUT} initial={s} box={box}><Shell /></Host>);
  return box as HarnessBox;
}
const startGuided = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Dmitri Dale' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }));
};
const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
const pick = (name: string, label: 'Drop' | 'Move to IR') => fireEvent.click(within(row(name)).getByRole('button', { name: label }));
const update = () => screen.getByRole('button', { name: 'Update Roster' }) as HTMLButtonElement;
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
    expect(screen.getByText('Roster is full. Drop or move a player to IR.')).toBeTruthy();
    expect(screen.getByText('Adding Dmitri Dale')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/would have|limit is/i);
    // active players only (b is on IR), each with Drop and Move to IR; nothing else
    for (const n of ['Aaron Able', 'Carl Cole']) expect(within(row(n)).getAllByRole('button').map((b) => b.textContent)).toEqual(['Drop', 'Move to IR']);
    expect(screen.queryByText('Bruno Baker')).toBeNull();
    expect(update().disabled).toBe(true);
    expect(box.state).toBe(s0);
  });
});

describe('selecting changes', () => {
  it('Drop and Move to IR toggle, never contradict, and commit nothing', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    pick('Carl Cole', 'Drop');
    expect(within(row('Carl Cole')).getByRole('button', { name: 'Drop' }).getAttribute('aria-pressed')).toBe('true');
    pick('Carl Cole', 'Move to IR');
    expect(within(row('Carl Cole')).getByRole('button', { name: 'Drop' }).getAttribute('aria-pressed')).toBe('false');
    expect(within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }).getAttribute('aria-pressed')).toBe('true');
    pick('Carl Cole', 'Move to IR');
    expect(within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }).getAttribute('aria-pressed')).toBe('false');
    expect(box.state).toBe(s0);
  });
  it('Update Roster follows the planner: disabled until the combination is valid, disabled again when it stops being valid', () => {
    mount(team());
    startGuided();
    expect(update().disabled).toBe(true);
    pick('Carl Cole', 'Drop');
    expect(update().disabled).toBe(false);
    pick('Carl Cole', 'Drop');
    expect(update().disabled).toBe(true);
  });
  it('Move to IR is disabled (and does nothing) when the IR slots are full', () => {
    const s0 = team(3, 1); // b already fills the one IR slot
    const box = mount(s0);
    startGuided();
    const btn = within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(update().disabled).toBe(true);
    pick('Carl Cole', 'Drop'); // Drop still works
    expect(update().disabled).toBe(false);
    expect(box.state).toBe(s0);
  });
  it('IR slots are counted across selections: with one free slot, a second Move to IR is disabled', () => {
    mount(team(3, 2));
    startGuided();
    pick('Carl Cole', 'Move to IR');
    expect((within(row('Aaron Able')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement).disabled).toBe(false); // his own selection can be undone
  });
});

describe('final confirmation and atomic commit', () => {
  const toConfirm = () => {
    pick('Carl Cole', 'Drop');
    pick('Aaron Able', 'Move to IR');
    fireEvent.click(update());
  };
  const region = () => screen.getByRole('region', { name: 'Confirm roster changes' });
  it('Update Roster commits nothing and shows one summary of every change', () => {
    const s0 = reducer(team(3, 2), { type: 'setTeamName', name: 'The Podfather II' });
    const box = mount(s0);
    startGuided();
    toConfirm();
    expect(box.state).toBe(s0);
    expect(region().textContent).toBe('Make these changes to The Podfather II?Add Dmitri DaleDrop Carl ColeMove Aaron Able to IRConfirmCancel');
    expect(document.body.textContent).not.toMatch(/Active roster|limit|Mar \d|seat/i);
  });
  it('Cancel at either stage leaves the roster unchanged and returns to My Team', () => {
    const s0 = team();
    const box = mount(s0);
    startGuided();
    pick('Carl Cole', 'Drop');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('my-team')).toBeTruthy();
    startGuided();
    toConfirm();
    fireEvent.click(within(region()).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('my-team')).toBeTruthy();
    expect(box.state).toBe(s0);
  });
  it('Confirm commits the add, the drop and the IR move together, as one transaction with dated events; history and the lineup protections stay', () => {
    const s0 = team(3, 2);
    const box = mount(s0);
    startGuided();
    toConfirm();
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(screen.getByTestId('my-team')).toBeTruthy(); // back to My Team
    const last = (id: string) => box.state.rosterEvents.filter((e) => e.playerId === id).at(-1);
    expect(last('d')).toMatchObject({ date: TODAY, status: 'active' });
    expect(last('c')).toMatchObject({ date: TODAY, status: 'out' });
    expect(last('a')).toMatchObject({ date: TODAY, status: 'ir' });
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1); // one transaction record covers the three operations
    expect(box.state.txLog.txs.at(-1)!.ops.length).toBe(3);
    for (const e of s0.rosterEvents) expect(box.state.rosterEvents).toContainEqual(e);
    expect(ids(box.state)).toEqual(expect.arrayContaining(['a', 'b', 'c', 'd', 'gk'])); // entries (history) are kept
    expect(box.toast).not.toHaveBeenCalled(); // the roster change is visible: no success toast
  });
  it('a double click on Confirm commits once', () => {
    const box = mount(team());
    startGuided();
    toConfirm();
    const btn = within(region()).getByRole('button', { name: 'Confirm' });
    const seq = box.state.txLog.seq;
    act(() => {
      btn.click();
      btn.click();
    });
    expect(box.state.txLog.seq).toBe(seq + 1);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toHaveLength(1);
  });
  it('a change under the open confirmation is not committed: it asks again, then commits the refreshed plan', () => {
    const box = mount(team(3, 3));
    startGuided();
    toConfirm();
    dispatchExternal(box, [{ kind: 'drop', playerId: 'gk', date: TODAY }]); // My Team moves while the confirmation is open
    const before = box.state;
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(box.state).toBe(before);
    expect(region().textContent).toMatch(/Your roster changed\. Please confirm again\./);
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd').at(-1)).toMatchObject({ status: 'active' });
  });
  it('a combination that became invalid is refused with nothing committed (no partial update)', () => {
    const box = mount(team(3, 3));
    startGuided();
    toConfirm();
    dispatchExternal(box, [{ kind: 'drop', playerId: 'c', date: TODAY }]); // c, chosen to be dropped, is already gone
    const before = box.state;
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(box.state).toBe(before);
    expect(within(region()).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(within(region()).getByRole('alert')).toBeTruthy();
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toHaveLength(0);
  });
});
