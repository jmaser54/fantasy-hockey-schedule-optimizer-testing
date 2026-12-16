// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { IR_FULL_MESSAGE, irSwapRequest, refusedOnlyForFullIr } from '../domain/irSwap.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { Ctx, useApp } from './context.ts';
import { IrSwapCtx, type IrSwapApi } from './guidedAddContext.ts';
import { opponentTeamCtx } from './opponentTeamScope.ts';
import { useIrSwapFlow } from './guidedAddFlow.ts';
import { PlayerSheet } from './Lineup.tsx';
import { PlayerCardHost } from './PlayerCard.tsx';
import { RosterView } from './Roster.tsx';
import { D1, Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

afterEach(cleanup);

const TODAY = easternToday();
/** Fantasy IR needs an explicit designation: Aaron, Bruno, Dmitri and Gus are Out; Carl is Day-to-day (cannot move to IR). */
const ESPN = { a: 'OUT', b: 'OUT', c: 'DAY_TO_DAY', d: 'OUT', gk: 'OUT' };
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => { const p = players.find((q) => q.id === id); return p && { ...p, ...(ESPN[id as keyof typeof ESPN] ? { injuryStatus: ESPN[id as keyof typeof ESPN] } : {}) }; } };

/** My Team: a, c, gk active; b (Bruno Baker) on IR, plus d (Dmitri Dale) on IR when `ir` is 2. */
function team(ir = 1, roster = 22): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: roster, irSlots: ir } };
  const onIr = ir >= 2 ? ['b', 'd'] : ['b'];
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c', 'gk', ...onIr] });
  for (const id of onIr) s = reducer(s, { type: 'updateEntry', id, patch: { onIr: true } });
  return s;
}

/** The app's wiring in miniature: the swap's state lives above My Team, as in App. */
function Shell({ end }: { end?: () => void }) {
  const [out, setOut] = useState<string | null>(null);
  const api: IrSwapApi = { outgoingId: out, start: setOut, end: () => { setOut(null); end?.(); } };
  return (
    <IrSwapCtx.Provider value={api}>
      <RosterView />
      <PlayerCardHost />
    </IrSwapCtx.Provider>
  );
}
function mount(s: AppState, end?: () => void) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ESPN} initial={s} box={box}><Shell end={end} /></Host>);
  return box as HarnessBox;
}
const row = (name: string) => screen.getAllByText(name).map((n) => n.closest('li')).find((li) => li?.classList.contains('rrow')) as HTMLElement;
const moveToIr = (name: string) => fireEvent.click(within(row(name)).getByRole('button', { name: 'Move to IR' }));
const onIr = (s: AppState, id: string) => s.roster.find((e) => e.playerId === id)?.onIr;

describe('the swap request (planner)', () => {
  it('a Move to IR into a full IR is refused only for the IR limit; activating a player on IR in the same request fits', () => {
    const s = team(1);
    const single = planFor(s, 'me', env, { type: 'apply', ops: [{ kind: 'toIr', playerId: 'a', date: TODAY }], enforceLimits: true });
    expect(refusedOnlyForFullIr(single)).toBe(true);
    const swap = planFor(s, 'me', env, irSwapRequest('a', 'b', TODAY));
    expect(swap.valid).toBe(true);
    expect(swap.ops.map((o) => o.kind).sort()).toEqual(['activate', 'toIr']);
  });
  it('a player without a qualifying designation is still refused (not an IR-full refusal)', () => {
    const s = team(1);
    const plan = planFor(s, 'me', env, { type: 'apply', ops: [{ kind: 'toIr', playerId: 'c', date: TODAY }], enforceLimits: true });
    expect(refusedOnlyForFullIr(plan)).toBe(false);
    expect(planFor(s, 'me', env, irSwapRequest('c', 'b', TODAY)).valid).toBe(false);
  });
  it('a full active roster stays valid: the swap changes no active count', () => {
    expect(planFor(team(1, 3), 'me', env, irSwapRequest('a', 'b', TODAY)).valid).toBe(true);
  });
});

describe('Move to IR with a full IR on My Team', () => {
  it('shows the exact message directly above the IR players, with nothing changed yet', () => {
    const s0 = team(1);
    const box = mount(s0);
    moveToIr('Aaron Able');
    const notice = screen.getByText(IR_FULL_MESSAGE);
    expect(IR_FULL_MESSAGE).toBe('IR is full. Select a player to activate from IR.');
    expect(notice.closest('li')!.nextElementSibling).toBe(row('Bruno Baker')); // the first IR player follows the message
    expect(document.body.textContent).not.toMatch(/IR would have|limit is/i); // no planner error
    expect(box.state).toBe(s0);
  });
  it('scrolls the IR players into view', () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    mount(team(1));
    moveToIr('Aaron Able');
    expect(spy).toHaveBeenCalled();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
  it('selecting a player on IR completes ONE transaction: he is activated and the original player goes to IR', () => {
    const s0 = team(1);
    const end = vi.fn();
    const box = mount(s0, end);
    moveToIr('Aaron Able');
    fireEvent.click(within(row('Bruno Baker')).getByRole('button', { name: 'Activate' }));
    expect(onIr(box.state, 'a')).toBe(true);
    expect(onIr(box.state, 'b')).toBe(false);
    expect(box.state.roster).toHaveLength(s0.roster.length); // nobody dropped or added
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
    expect(box.state.txLog.txs.at(-1)!.ops.map((o) => o.kind).sort()).toEqual(['activate', 'toIr']);
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull(); // no extra confirmation or manual step
    expect(box.toast).toHaveBeenLastCalledWith('Activated Bruno Baker. Aaron Able moved to IR.');
    expect(end).toHaveBeenCalledTimes(1);
  });
  it('with two players on IR the user chooses which one is activated', () => {
    const box = mount(team(2));
    moveToIr('Aaron Able');
    fireEvent.click(within(row('Dmitri Dale')).getByRole('button', { name: 'Activate' }));
    expect(onIr(box.state, 'd')).toBe(false);
    expect(onIr(box.state, 'b')).toBe(true);
    expect(onIr(box.state, 'a')).toBe(true);
  });
  it('Cancel changes nothing and the IR players are back to their normal Activate', () => {
    const s0 = team(1);
    const box = mount(s0);
    moveToIr('Aaron Able');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(box.state).toBe(s0);
    fireEvent.click(within(row('Bruno Baker')).getByRole('button', { name: 'Activate' }));
    expect(screen.getByText('Activate Bruno Baker on Your Team?')).toBeTruthy(); // the ordinary confirmation, unchanged
  });
  it('with an IR slot free, Move to IR keeps its ordinary confirmation', () => {
    const s0 = reducer(team(1), { type: 'updateEntry', id: 'b', patch: { onIr: false } });
    mount(s0);
    moveToIr('Aaron Able');
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(screen.getByText('Move Aaron Able to IR on Your Team?')).toBeTruthy();
  });
  it('from the Player Card: the card closes and the swap starts on My Team', () => {
    const box = mount(team(1));
    fireEvent.click(within(row('Aaron Able')).getByRole('button', { name: 'Aaron Able' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move to IR' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(IR_FULL_MESSAGE)).toBeTruthy();
    fireEvent.click(within(row('Bruno Baker')).getByRole('button', { name: 'Activate' }));
    expect(onIr(box.state, 'a')).toBe(true);
    expect(onIr(box.state, 'b')).toBe(false);
  });
});

describe('Move to IR with a full IR from the Lineup player sheet', () => {
  it('is enabled and starts the swap (closing the sheet) instead of being disabled', () => {
    const start = vi.fn();
    const close = vi.fn();
    const box: Partial<HarnessBox> = {};
    render(
      <Host espn={ESPN} initial={team(1)} box={box}>
        <IrSwapCtx.Provider value={{ outgoingId: null, start, end: () => {} }}>
          <PlayerSheet playerId="a" date={D1} onClose={close} />
        </IrSwapCtx.Provider>
      </Host>,
    );
    const btn = screen.getByRole('button', { name: /Move to IR/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(start).toHaveBeenCalledWith('a');
    expect(close).toHaveBeenCalled();
  });
});

describe('the page flow', () => {
  it('started elsewhere: opens My Team, then returns to the original page when the swap ends', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    let tab = 'lineup';
    const go = vi.fn((t: string) => { tab = t; });
    const { result, rerender } = renderHook(() => useIrSwapFlow<string>(tab, false, go, 'roster'));
    act(() => result.current.start('a'));
    rerender();
    expect(tab).toBe('roster');
    expect(result.current.outgoingId).toBe('a');
    act(() => result.current.end());
    rerender();
    expect(tab).toBe('lineup');
    expect(result.current.outgoingId).toBeNull();
    vi.unstubAllGlobals();
  });
  it('started on My Team: stays there', () => {
    const go = vi.fn();
    const { result } = renderHook(() => useIrSwapFlow<string>('roster', false, go, 'roster'));
    act(() => result.current.start('a'));
    act(() => result.current.end());
    expect(go.mock.calls.map((c) => c[0])).toEqual(['roster']);
  });
  it('leaving My Team ends the swap', () => {
    let tab = 'roster';
    const { result, rerender } = renderHook(() => useIrSwapFlow<string>(tab, false, () => {}, 'roster'));
    act(() => result.current.start('a'));
    tab = 'lineup';
    rerender();
    expect(result.current.outgoingId).toBeNull();
  });
});

describe('Move to IR with a full IR on a persistent Opponent Team (its own roster page)', () => {
  /** My Team as above; Alpha: x, y active, w (Walt West) on IR; the league has `ir` IR slots. */
  const ALL_OUT = { ...ESPN, x: 'OUT', y: 'OUT', w: 'OUT', z: 'OUT' };
  function world(ir = 1): AppState {
    let s = team(ir);
    s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'w'] } });
    return reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'updateEntry', id: 'w', patch: { onIr: true } } });
  }
  /** The Opponent Team page's own scoping (`opponentTeamCtx`), with My Team's app-level swap present as in the app, to prove the two never mix. */
  function Pane({ appSwap }: { appSwap: IrSwapApi }) {
    const root = useApp();
    const t = root.state.opponents.find((o) => o.id === 'alpha')!;
    return (
      <IrSwapCtx.Provider value={appSwap}>
        <Ctx.Provider value={opponentTeamCtx(root, t)}><RosterView /></Ctx.Provider>
      </IrSwapCtx.Provider>
    );
  }
  function mountTeam(s: AppState) {
    const box: Partial<HarnessBox> = {};
    const appSwap = { outgoingId: null, start: vi.fn(), end: vi.fn() };
    render(<Host espn={ALL_OUT} initial={s} box={box}><Pane appSwap={appSwap} /></Host>);
    return { box: box as HarnessBox, appSwap };
  }
  const alpha = (s: AppState) => s.opponents.find((t) => t.id === 'alpha')!.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`).sort();

  it('shows the same message above the team’s IR players; selecting one swaps both in ONE transaction on that team only', () => {
    const s0 = world(1);
    const { box, appSwap } = mountTeam(s0);
    moveToIr('Xavier Xu');
    expect(screen.getByText(IR_FULL_MESSAGE).closest('li')!.nextElementSibling).toBe(row('Walt West'));
    expect(appSwap.start).not.toHaveBeenCalled(); // never My Team's swap, never a page change
    expect(box.state).toBe(s0);
    fireEvent.click(within(row('Walt West')).getByRole('button', { name: 'Activate' }));
    expect(alpha(box.state)).toEqual(['w', 'x*', 'y']);
    expect(box.state.roster).toEqual(s0.roster); // My Team untouched
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(box.toast).toHaveBeenLastCalledWith('Activated Walt West. Xavier Xu moved to IR.');
  });
  it('Cancel changes nothing; with an IR slot free the ordinary confirmation is kept', () => {
    const s0 = world(1);
    const { box } = mountTeam(s0);
    moveToIr('Xavier Xu');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(box.state).toBe(s0);
    cleanup();
    mountTeam(world(2));
    moveToIr('Xavier Xu');
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
    expect(screen.getByText(/Move Xavier Xu to IR/)).toBeTruthy();
  });
});
