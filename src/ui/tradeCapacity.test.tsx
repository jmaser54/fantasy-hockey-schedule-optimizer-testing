// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeTradeCapacity, tradeCapacity, validateRoster } from '../domain/roster.ts';
import { initialState, proposedRoster, reducer, type AppState } from '../state/appState.ts';
import { Host, league, players, seeded, type HarnessBox } from './simHarness.tsx';
import { TradesView } from './Trades.tsx';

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

const map = new Map(players.map((p) => [p.id, p]));
/** My Team a, b, c, gk with the given active limit and IR slots (the roster is full when the limit is 4). */
const team = (rosterSize: number, irSlots: number, trade?: { adds: string[]; drops: string[] }, irIds: string[] = []): AppState => {
  let s = seeded((x) => ({ ...x, league: { ...league, rosterSize, irSlots }, ...(trade ? { scenario: trade } : {}) }));
  for (const id of irIds) s = { ...s, roster: s.roster.map((e) => (e.playerId === id ? { ...e, onIr: true } : e)) };
  return s;
};
function mount(initial: AppState, espn: Record<string, string> = { x: 'OUT' }) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box} espn={espn}><TradesView onGoRoster={() => {}} /></Host>);
  return box as HarnessBox;
}
const simulate = () => screen.getByRole('button', { name: 'Simulate Trade' }) as HTMLButtonElement;
const apply = (s: AppState) => reducer(s, { type: 'scenarioApply' });
const ids = (s: AppState) => s.roster.map((e) => e.playerId).sort();

describe('tradeCapacity: the whole trade must fit on the active roster', () => {
  const entries = (active: string[], ir: string[] = []) => [...active.map((playerId) => ({ playerId, onIr: false })), ...ir.map((playerId) => ({ playerId, onIr: true }))];
  it('counts active players after every drop and add; incoming players are never IR', () => {
    const now = entries(['a', 'b', 'c', 'd']);
    const next = proposedRoster({ roster: now, scenario: { adds: ['x', 'y'], drops: ['a'] } });
    expect(tradeCapacity(now, next, { rosterSize: 4 })).toEqual({ before: 4, after: 5, limit: 4, over: 1 });
    expect(next.filter((e) => e.playerId === 'x' || e.playerId === 'y').every((e) => !e.onIr)).toBe(true);
  });
  it('a dropped IR player frees an IR slot but no active spot', () => {
    const now = entries(['a', 'b', 'c'], ['d']);
    const next = proposedRoster({ roster: now, scenario: { adds: ['x'], drops: ['d'] } });
    expect(tradeCapacity(now, next, { rosterSize: 3 }).over).toBe(1);
  });
  it('an even trade fits; a smaller roster has room; a roster already over its limit is not blocked by an even trade', () => {
    const now = entries(['a', 'b', 'c', 'd']);
    expect(tradeCapacity(now, proposedRoster({ roster: now, scenario: { adds: ['x'], drops: ['a'] } }), { rosterSize: 4 }).over).toBe(0);
    expect(tradeCapacity(now, proposedRoster({ roster: now, scenario: { adds: ['x', 'y'], drops: ['a'] } }), { rosterSize: 5 }).over).toBe(0);
    const over = entries(['a', 'b', 'c', 'd', 'e']);
    expect(tradeCapacity(over, proposedRoster({ roster: over, scenario: { adds: ['x'], drops: ['a'] } }), { rosterSize: 4 }).over).toBe(0);
    expect(tradeCapacity(over, proposedRoster({ roster: over, scenario: { adds: ['x', 'y'], drops: ['a'] } }), { rosterSize: 4 }).over).toBe(1);
  });
});

describe('the needs-room instruction (owner wording 2026-12-24)', () => {
  const text = (n: string) => `Drop or move ${n} to IR to complete this trade.`;
  it.each([
    [1, 'a player'],
    [2, '2 players'],
    [3, '3 players'],
  ])('%i additional spot(s): says "%s", and that many moves make the trade fit', (need, who) => {
    const adds = ['x', 'y', 'z'].slice(0, need);
    const box = mount(team(4, 3, { adds, drops: [] })); // IR slots are open and make no difference
    expect(screen.getByRole('alert').querySelector('p')!.textContent).toBe(text(who));
    act(() => {
      for (const id of ['a', 'b', 'c'].slice(0, need - 1)) box.dispatch({ type: 'updateEntry', id, patch: { onIr: true } });
    });
    expect(screen.getByRole('alert')).toBeTruthy(); // one move short is still refused
    act(() => box.dispatch({ type: 'updateEntry', id: 'gk', patch: { onIr: true } }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('a roster already over its limit is told how many moves it really takes', () => {
    expect(describeTradeCapacity({ before: 6, after: 7, limit: 4, over: 1 })).toBe(text('3 players'));
    expect(describeTradeCapacity({ before: 4, after: 14, limit: 4, over: 10 })).toBe(text('10 players'));
  });
});

describe('Trade Lab: injured players are tradeable, but an IR slot never makes room', () => {
  it('a full roster with an open IR slot cannot take an injured player without a matching drop: the trade is refused, with a clear reason', () => {
    const box = mount(team(4, 1, { adds: ['x', 'y'], drops: ['a'] })); // x is injured (ESPN OUT): 1-for-2, net +1
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/needs room on your roster/);
    expect(alert.textContent).toBe('This trade needs room on your rosterDrop or move a player to IR to complete this trade.');
    expect(simulate().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Update Roster' }) as HTMLButtonElement).disabled).toBe(true);
    // The reducer refuses it too: nothing is applied, nobody is moved to IR, no roster is rearranged.
    const before = box.state;
    expect(apply(before)).toBe(before);
  });
  it('a one-for-one trade for an injured player fits and simulates; he joins the active roster, not IR', () => {
    const box = mount(team(4, 1, { adds: ['x'], drops: ['a'] }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(simulate().disabled).toBe(false);
    const done = apply(box.state);
    expect(ids(done)).toEqual(['b', 'c', 'gk', 'x']);
    expect(done.roster.find((e) => e.playerId === 'x')!.onIr).toBe(false); // never placed on IR for the user, even with a free IR slot
    expect(done.roster.every((e) => !e.onIr)).toBe(true); // and nobody else was rearranged
  });
  it('with an open active spot the injured player can be acquired (a pickup-style 1-for-2 into a roster of limit 5)', () => {
    const box = mount(team(5, 1, { adds: ['x', 'y'], drops: ['a'] }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(simulate().disabled).toBe(false);
    expect(ids(apply(box.state))).toEqual(['b', 'c', 'gk', 'x', 'y']);
  });
  it('after the trade the user can separately move him to IR while an IR slot is open; the roster then validates', () => {
    const box = mount(team(4, 1, { adds: ['x'], drops: ['a'] }));
    let s = apply(box.state);
    s = reducer(s, { type: 'updateEntry', id: 'x', patch: { onIr: true } });
    expect(s.roster.find((e) => e.playerId === 'x')!.onIr).toBe(true);
    expect(validateRoster(s.roster, map, s.league)).toEqual([]); // 3 active, 1 IR in a 4 + 1 league
  });
  it('the whole resulting roster is checked: a 2-for-3 trade nets +1 and is refused, a 2-for-2 or a 3-for-3 fits', () => {
    const refused = team(4, 2, { adds: ['x', 'y', 'z'], drops: ['a', 'b'] });
    expect(apply(refused)).toBe(refused);
    expect(ids(apply(team(4, 2, { adds: ['x', 'y'], drops: ['a', 'b'] })))).toEqual(['c', 'gk', 'x', 'y']);
    expect(ids(apply(team(4, 2, { adds: ['x', 'y', 'z'], drops: ['a', 'b', 'c'] })))).toEqual(['gk', 'x', 'y', 'z']);
  });
  it('a dropped IR player does not make room for an incoming player', () => {
    const s = team(3, 2, { adds: ['x'], drops: ['gk'] }, ['gk']);
    expect(apply(s)).toBe(s);
    mount(s);
    expect(screen.getByRole('alert').textContent).toMatch(/needs room/);
  });
  it('healthy players behave as before when the trade fits, and a trade that does not fit is judged the same way', () => {
    const fits = mount(team(4, 1, { adds: ['y'], drops: ['a'] }), {});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(simulate().disabled).toBe(false);
    fireEvent.click(simulate());
    expect(fits.state.tradeSim).toMatchObject({ adds: ['y'], drops: ['a'] });
  });
  it('the same rule applies to every incoming player: a healthy 1-for-2 into a full roster with an open IR slot is refused exactly like an injured one', () => {
    const s = team(4, 1, { adds: ['y', 'z'], drops: ['a'] }); // neither is injured
    const box = mount(s, {});
    expect(screen.getByRole('alert').textContent).toMatch(/needs room on your roster/);
    expect(simulate().disabled).toBe(true);
    expect(apply(box.state)).toBe(box.state);
  });
  it('players leaving in the same trade free active spots: the complete resulting roster decides, for healthy and injured players alike', () => {
    for (const [adds, espn] of [[['y', 'z'], {}], [['x', 'z'], { x: 'OUT' }], [['x', 'y', 'z'], { x: 'OUT', y: 'INJURY_RESERVE' }]] as const) {
      const drops = adds.length === 3 ? ['a', 'b', 'c'] : ['a', 'b'];
      const s = team(4, 1, { adds: [...adds], drops });
      expect(apply(s).roster.map((e) => e.playerId).sort()).toEqual(['gk', ...(adds.length === 3 ? [] : ['c']), ...adds].sort());
      cleanup();
      mount(s, { ...espn });
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
    }
  });
  it('an injured player can still be found and added to a trade (nothing filters him out)', () => {
    const box = mount(team(4, 1));
    const input = screen.getByPlaceholderText(/Find a player/i);
    fireEvent.change(input, { target: { value: 'Xavier' } });
    expect(screen.getByText(/Xavier Xu/)).toBeTruthy();
    act(() => box.dispatch({ type: 'scenario', scenario: { adds: ['x'], drops: ['a'] } }));
    expect(box.state.scenario.adds).toEqual(['x']);
  });
});

describe('initialState sanity', () => {
  it('an empty scenario applies as before', () => {
    const s = initialState();
    expect(apply(s).roster).toEqual([]);
  });
});
