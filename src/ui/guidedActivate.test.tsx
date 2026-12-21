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
import { Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

afterEach(cleanup);

const TODAY = easternToday();
/** Fantasy IR needs an explicit designation: everyone is Out except Carl (Day-to-day, so he cannot be moved to IR). */
const ESPN = { a: 'OUT', b: 'OUT', c: 'DAY_TO_DAY', gk: 'OUT', x: 'OUT' };
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => { const p = players.find((q) => q.id === id); return p && { ...p, ...(ESPN[id as keyof typeof ESPN] ? { injuryStatus: ESPN[id as keyof typeof ESPN] } : {}) }; } };

/** My Team: a, c, gk active; b (Bruno Baker) on IR. `roster`/`ir` are the league limits. */
function team(roster = 3, ir = 1): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: roster, irSlots: ir } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c', 'gk', 'b'] });
  return reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
}

/** The app's wiring in miniature: the card starts the guided screen; it replaces My Team until it ends. */
function Shell() {
  const [gid, setGid] = useState<string | null>(null);
  return (
    <GuidedAddCtx.Provider value={{ start: setGid }}>
      {gid ? <GuidedAdd incomingId={gid} onDone={() => setGid(null)} onCancel={() => setGid(null)} /> : <div data-testid="my-team"><PlayerName nhlId={2} name="Bruno Baker" /></div>}
      <PlayerCardHost />
    </GuidedAddCtx.Provider>
  );
}
function mount(s: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ESPN} initial={s} box={box}><Shell /></Host>);
  return box as HarnessBox;
}
const activate = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Bruno Baker' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Activate' }));
};
const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
const pick = (name: string, label: 'Drop' | 'Move to IR') => fireEvent.click(within(row(name)).getByRole('button', { name: label }));
const update = () => screen.getByRole('button', { name: 'Update Roster' }) as HTMLButtonElement;
const region = () => screen.getByRole('region', { name: 'Confirm roster changes' });
const last = (s: AppState, id: string) => s.rosterEvents.filter((e) => e.playerId === id).at(-1);
const onIr = (s: AppState, id: string) => s.roster.find((e) => e.playerId === id)!.onIr;

describe('Activate with a full active roster: the guided screen (My Team)', () => {
  it('with room, Activate keeps its concise confirmation and works as before', () => {
    const box = mount(team(4, 1));
    activate();
    expect(screen.getByText('Activate Bruno Baker on Your Team?')).toBeTruthy();
    expect(screen.queryByText(/Roster is (already )?full/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onIr(box.state, 'b')).toBe(false);
  });
  it('a full roster opens the guided screen with the activating player already chosen: he is not listed, and no planner error is shown', () => {
    const s0 = team();
    const box = mount(s0);
    activate();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Activating Bruno Baker')).toBeTruthy();
    expect(screen.getByText('Roster is full. Drop or move a player to IR.')).toBeTruthy();
    expect(screen.queryByText('Bruno Baker', { selector: '.guided-name' })).toBeNull(); // cannot be picked for Drop or Move to IR
    expect(document.body.textContent).not.toMatch(/would have|limit is/i);
    expect(update().disabled).toBe(true);
    expect(box.state).toBe(s0); // nothing activated first
  });
  it('a Drop resolves it: one confirmation, then the drop and the activation commit together as one transaction', () => {
    const s0 = reducer(team(), { type: 'setTeamName', name: 'The Podfather II' });
    const box = mount(s0);
    activate();
    pick('Carl Cole', 'Drop');
    fireEvent.click(update());
    expect(box.state).toBe(s0);
    expect(region().textContent).toBe('Make these changes to The Podfather II?Activate Bruno BakerDrop Carl ColeConfirmCancel');
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(screen.getByTestId('my-team')).toBeTruthy();
    expect(last(box.state, 'b')).toMatchObject({ date: TODAY, status: 'active' });
    expect(last(box.state, 'c')).toMatchObject({ date: TODAY, status: 'out' });
    expect(onIr(box.state, 'b')).toBe(false);
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['activate', 'drop']);
    expect(box.toast).not.toHaveBeenCalled(); // the roster change is visible: no success toast
  });
  it('a Move to IR resolves it using the slot the activation frees (IR limit 1, already full)', () => {
    const box = mount(team(3, 1));
    activate();
    const btn = within(row('Aaron Able')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false); // b leaves the one IR slot in the same transaction
    fireEvent.click(btn);
    fireEvent.click(update());
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(onIr(box.state, 'b')).toBe(false);
    expect(onIr(box.state, 'a')).toBe(true);
    expect(box.state.roster.filter((e) => e.onIr)).toHaveLength(1); // the IR limit holds on the final roster
    expect(last(box.state, 'a')).toMatchObject({ status: 'ir' });
  });
  it('a player without a designation cannot be moved to IR, and only one freed slot can be used', () => {
    mount(team(3, 1));
    activate();
    const carl = within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement;
    expect(carl.disabled).toBe(true); // Day-to-day: not eligible
    expect(carl.title).toMatch(/Out, NHL injured reserve or Suspended/);
    pick('Aaron Able', 'Move to IR');
    expect((within(row('Gus Keeper')).getByRole('button', { name: 'Move to IR' }) as HTMLButtonElement).disabled).toBe(true); // the one slot is taken
    expect((within(row('Gus Keeper')).getByRole('button', { name: 'Drop' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('Cancel at either stage leaves the roster unchanged and returns to My Team', () => {
    const s0 = team();
    const box = mount(s0);
    activate();
    pick('Carl Cole', 'Drop');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('my-team')).toBeTruthy();
    activate();
    pick('Carl Cole', 'Drop');
    fireEvent.click(update());
    fireEvent.click(within(region()).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('my-team')).toBeTruthy();
    expect(box.state).toBe(s0);
  });
  it('a change under the open confirmation is not committed (stale plan): it asks again; a combination that became invalid is refused whole', () => {
    const box = mount(team(3, 3));
    activate();
    pick('Aaron Able', 'Drop');
    fireEvent.click(update());
    act(() => box.dispatch({ type: 'rosterTransaction', plan: planFor(box.state, 'me', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'gk', date: TODAY }], enforceLimits: false }) }));
    const before = box.state;
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(box.state).toBe(before);
    expect(region().textContent).toMatch(/Your roster changed\. Please confirm again\./);
    act(() => box.dispatch({ type: 'rosterTransaction', plan: planFor(box.state, 'me', env, { type: 'apply', ops: [{ kind: 'drop', playerId: 'a', date: TODAY }], enforceLimits: false }) })); // the chosen player is gone
    const mid = box.state;
    fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
    expect(box.state).toBe(mid);
    expect(within(region()).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(onIr(box.state, 'b')).toBe(true);
  });
});
