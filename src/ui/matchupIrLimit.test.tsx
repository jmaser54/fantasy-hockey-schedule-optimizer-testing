// @vitest-environment jsdom
/**
 * The league's IR slots hold on both Matchup Planner working rosters (My Team's copy and the opponent's), however a player is moved to IR (2026-12-21 regression: the working rosters let three or more
 * players onto a two-slot IR). A full IR asks the user to activate an IR player first (the existing swap); nothing here touches the saved roster.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IR_FULL_MESSAGE } from '../domain/irSwap.ts';
import { easternToday } from '../domain/dates.ts';
import { reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { Host, league, players, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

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

const OUT = Object.fromEntries(players.map((p) => [p.id, 'OUT']));
const TWO_IR = (s: AppState): AppState => ({ ...s, league: { ...league, irSlots: 2 } });
const start = () => {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={TWO_IR(seeded((s) => reducer(reducer(s, { type: 'addPlayers', source: 'import', ids: ['d'] }), { type: 'addPlayers', source: 'import', ids: [] })))} box={box} espn={OUT}><MatchupView onGoSettings={vi.fn()} /></Host>);
  act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z', 'w'] } }));
  return box;
};
const irIds = (roster: { playerId: string; onIr: boolean }[] | undefined) => (roster ?? []).filter((e) => e.onIr).map((e) => e.playerId).sort();
const saved = (s: AppState) => JSON.stringify({ roster: s.roster, events: s.rosterEvents, opponents: s.opponents, manual: s.manual });
const rowOf = (name: string) => screen.getByText(name).closest('li')!;
const toIr = (name: string) => fireEvent.click(within(rowOf(name)).getByRole('button', { name: /IR/ }));
const activate = (name: string) => fireEvent.click(within(rowOf(name)).getByRole('button', { name: /Activate/ }));
const SIDES = [
  { side: 'me' as const, label: 'My Team', names: ['Aaron Able', 'Bruno Baker', 'Carl Cole'], ids: ['a', 'b', 'c'], roster: (s: AppState) => s.matchup.me.roster },
  { side: 'opponent' as const, label: 'Opponent', names: ['Xavier Xu', 'Yuri Young', 'Zane Zed'], ids: ['x', 'y', 'z'], roster: (s: AppState) => s.matchup.opponent.roster },
];

describe.each(SIDES)('IR slots on the $label working roster', ({ side, label, names, ids, roster }) => {
  const open = () => {
    const box = start();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}$`) }));
    return box;
  };

  it('a third Move to IR is not accepted: the user is asked to activate an IR player first, and nothing is added to IR', () => {
    const box = open();
    const before = saved(box.state!);
    toIr(names[0]!);
    toIr(names[1]!);
    expect(irIds(roster(box.state!))).toEqual([ids[0], ids[1]]);
    toIr(names[2]!);
    expect(irIds(roster(box.state!))).toEqual([ids[0], ids[1]]); // still two
    expect(screen.getByText(IR_FULL_MESSAGE)).toBeTruthy();
    expect(saved(box.state!)).toBe(before); // the saved teams never change
  });

  it('activating an IR player completes the swap in one step: the waiting player takes the slot, the count stays at the limit', () => {
    const box = open();
    toIr(names[0]!);
    toIr(names[1]!);
    toIr(names[2]!);
    activate(names[0]!);
    expect(irIds(roster(box.state!))).toEqual([ids[1], ids[2]].sort());
    expect(screen.queryByText(IR_FULL_MESSAGE)).toBeNull();
  });

  it('activating without a swap in progress frees a slot, which another player can then use', () => {
    const box = open();
    toIr(names[0]!);
    toIr(names[1]!);
    activate(names[0]!);
    toIr(names[2]!);
    expect(irIds(roster(box.state!))).toEqual([ids[1], ids[2]].sort());
  });

  it('the planner refuses a third IR move (as a full IR), and so does a direct roster edit', () => {
    const box = open();
    const planSide = side === 'me' ? 'mine' : 'opponent';
    const move = (id: string) => {
      const plan = planFor(box.state!, planSide, { today: easternToday(), schedule, slots: league.slots, resolve: (i) => players.find((p) => p.id === i) && { ...players.find((p) => p.id === i)!, injuryStatus: 'OUT' } }, { type: 'apply', ops: [{ kind: 'toIr', playerId: id, date: easternToday() }] });
      if (plan.valid) act(() => box.dispatch!({ type: 'rosterTransaction', plan }));
      return plan;
    };
    expect(move(ids[0]!).valid).toBe(true);
    expect(move(ids[1]!).valid).toBe(true);
    expect(move(ids[2]!).valid).toBe(false);
    expect(irIds(roster(box.state!))).toHaveLength(2);
    // the legacy edit (what an unplanned path would dispatch) cannot exceed the slots either
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', ...(side === 'me' ? { team: 'me' as const } : {}), action: { type: 'updateEntry', id: ids[2]!, patch: { onIr: true } } }));
    expect(irIds(roster(box.state!))).toHaveLength(2);
  });

  it('a league with no IR slots offers no Move to IR on the working roster', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={{ ...seeded(), league: { ...league, irSlots: 0 } }} box={box} espn={OUT}><MatchupView onGoSettings={vi.fn()} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x'] } }));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}$`) }));
    expect(screen.queryByRole('button', { name: /Move to IR/ })).toBeNull();
  });
});
