// @vitest-environment jsdom
/**
 * Matchup Planner: an individual Add to a full working roster is the same guided transaction as on Teams (owner request 2027-01-02, source of truth §B "Full-roster Add"). Before, it only showed a
 * warning: the drop then went through at once, without a question and without the requested player. Every test drives the real planner page and its own clicks.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import type { TransactionRequest } from '../domain/rosterTransactions.ts';
import type { Player } from '../domain/types.ts';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { Ctx, useApp } from './context.ts';
import { MatchupView } from './Matchup.tsx';
import { D1, answer, Host, league, schedule, settle, type HarnessBox } from './simHarness.tsx';
import type { ReactNode } from 'react';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const FULL = 'Roster is full. Drop or move a player to IR.';
// "Today" is the matchup's first day: a Lineups Add is dated on the day being viewed, and these tests read the rosters of that day.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${D1}T17:00:00Z`) }); window.scrollTo = vi.fn() as never; sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

type Side = 'me' | 'opponent';
/** What the app's context has and the harness lacks: teams for the custom-player form, and custom players in every lookup. */
function AppLike({ children }: { children: ReactNode }) {
  const root = useApp();
  const resolve = (id: string): Player | undefined => root.resolve(id) ?? root.state.customPlayers.find((p) => p.id === id);
  const via = (side: 'mine' | 'opponent') => (req: TransactionRequest, extra?: readonly Player[]) => planFor(root.state, side, { today: easternToday(), schedule, slots: root.state.league.slots, resolve }, req, extra);
  return <Ctx.Provider value={{ ...root, teams: new Map([['AAA', { id: 'AAA', name: 'Team A' } as never]]), resolve, transactMine: via('mine'), transactOpponent: via('opponent') }}>{children}</Ctx.Provider>;
}
/** My Team filled to the league's roster size (a, b, gk of 3); the opponent's working roster full too (x, y, c). */
function full(): AppState {
  const s = reducer({ ...initialState(), league: { ...league, rosterSize: 3, irSlots: 1 } }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
  return { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: ['x', 'y', 'c'].map((playerId) => ({ playerId, onIr: false })) } } };
}
function mount(initial: AppState = full()) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box} espn={{ b: 'OUT', y: 'OUT' }}><AppLike><MatchupView onGoSettings={() => {}} /></AppLike></Host>);
  return box as HarnessBox;
}
const ids = (s: AppState, side: Side) => {
  const t = s.matchup[side];
  return entriesOn(t.roster ?? [], t.events ?? [], easternToday()).map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
};
const type = (placeholder: string, name: string) => {
  const input = screen.getByPlaceholderText(placeholder);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
};
const show = (side: Side, stage: 'Rosters' | 'Lineups') => {
  fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: side === 'me' ? 'My Team' : 'Opponent' }));
  fireEvent.click(screen.getByRole('button', { name: stage }));
};
const openTools = () => { if (!screen.queryByRole('tab', { name: 'Search Players' })) fireEvent.click(screen.getByRole('button', { name: 'Add Players' })); };
const rosterAdd = (name: string) => { openTools(); fireEvent.click(screen.getByRole('tab', { name: 'Search Players' })); type('Add a player by name…', name); };
const guided = (name: string) => screen.getByText(name, { selector: '.guided-name' }).closest('li') as HTMLElement;
const tap = (name: string, label: string) => fireEvent.click(within(guided(name)).getByRole('button', { name: label }));
const reply = (label: string) => { settle(); answer(label); };
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!;

const OUTGOING = { me: ['a', 'Aaron Able'], opponent: ['x', 'Xavier Xu'] } as const;
const ENTRIES = (['me', 'opponent'] as const).flatMap((side) => [
  { entry: `${side}, Rosters search`, side, add: () => { show(side, 'Rosters'); rosterAdd('Walt West'); } },
  { entry: `${side}, Lineups Add Player`, side, add: () => { show(side, 'Lineups'); type('Find a player to add…', 'Walt West'); } },
]);

describe.each(ENTRIES)('a full roster: $entry', ({ entry, side, add }) => {
  const [outId, outName] = OUTGOING[side];
  const other: Side = side === 'me' ? 'opponent' : 'me';

  it('asks with both names; Cancel changes nothing; Confirm drops one and adds the requested player together, and a reload keeps it', () => {
    const box = mount();
    const before = box.state;
    add();
    expect(screen.getByRole('heading', { name: 'Adding Walt West' })).toBeTruthy();
    expect(screen.getByText(FULL).classList.contains('notice')).toBe(true);
    expect(box.toast).not.toHaveBeenCalled();
    tap(outName, 'Drop');
    expect(screen.getByRole('alertdialog').textContent).toBe(`Drop player?Drop ${outName} for Walt West?${entry.includes('Lineups') ? '\nEffective Mon Mar 1.' : ''}CancelConfirm`);
    expect(box.state).toBe(before);
    reply('Cancel');
    expect(box.state).toBe(before);
    expect(screen.getByRole('heading', { name: 'Adding Walt West' })).toBeTruthy(); // still waiting: no second search
    tap(outName, 'Drop');
    const seen: AppState[] = [];
    let latest = box.state;
    Object.defineProperty(box, 'state', { configurable: true, get: () => latest, set: (s: AppState) => { if (s !== latest) seen.push(s); latest = s; } });
    reply('Confirm');
    expect(seen).toHaveLength(1); // one step: there never was a state with only the drop
    const want = [...ids(before, side).filter((id) => id !== outId), 'w'].sort();
    expect(ids(box.state, side).sort()).toEqual(want);
    expect(want).toHaveLength(3); // exactly the roster size
    expect(ids(box.state, other)).toEqual(ids(before, other));
    expect(box.state.roster).toBe(before.roster); // the saved My Team is never written
    expect(screen.queryByRole('heading', { name: /^Adding/ })).toBeNull();
    const saved = deserialize(serialize(box.state)).state;
    cleanup();
    expect(ids(mount(saved).state, side).sort()).toEqual(want);
  });

  it('if the addition can no longer go through at Confirm, the drop is not applied either', () => {
    const box = mount();
    add();
    tap(outName, 'Drop');
    act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['w'] }, ...(side === 'me' ? { team: 'me' as const } : {}) }));
    const changed = box.state;
    reply('Confirm');
    expect(box.state).toBe(changed);
    expect(ids(box.state, side)).toContain(outId);
    expect(screen.getByRole('alertdialog').textContent).toMatch(/^Roster not changed/);
  });

  it('a cancelled Add is forgotten: a later ordinary Drop (confirmed) drops only that player, and a later Add names its own player', () => {
    const box = mount();
    const before = ids(box.state, side);
    add();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(FULL)).toBeNull();
    show(side, 'Rosters');
    fireEvent.click(within(row(outName)).getByRole('button', { name: 'Drop' }));
    expect(ids(box.state, side)).toEqual(before); // nothing changes before Confirm
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(ids(box.state, side)).toEqual(before.filter((id) => id !== outId));
    rosterAdd('Dmitri Dale'); // room now: added directly
    expect(ids(box.state, side)).toContain('d');
    rosterAdd('Zane Zed');
    expect(screen.getByRole('heading', { name: 'Adding Zane Zed' })).toBeTruthy();
  });
});

describe('the other ways in and out', () => {
  it('Move to IR makes room in the same transaction', () => {
    const box = mount();
    show('opponent', 'Rosters');
    rosterAdd('Walt West');
    expect(within(guided('Xavier Xu')).queryByRole('button', { name: 'Move to IR' })).toBeNull(); // healthy
    tap('Yuri Young', 'Move to IR');
    expect(screen.getByText('Move Yuri Young to IR and add Walt West?')).toBeTruthy();
    reply('Confirm');
    expect(ids(box.state, 'opponent').sort()).toEqual(['c', 'w', 'x', 'y*']);
  });

  it.each(['me', 'opponent'] as const)('a custom player created from an import review (%s) waits in the guided Add too', (side) => {
    const box = mount();
    show(side, 'Rosters');
    openTools();
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Zork Quux' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: /Add as New Player/ }));
    fireEvent.change(document.querySelector('.import-result select')!, { target: { value: 'AAA' } });
    fireEvent.click(document.querySelector('.import-result .pos-toggles button')!);
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    const made = box.state.customPlayers[0]!;
    expect(screen.getByRole('heading', { name: `Adding ${made.name}` })).toBeTruthy();
    const before = ids(box.state, side);
    tap(OUTGOING[side][1], 'Drop');
    expect(ids(box.state, side)).toEqual(before);
    reply('Confirm');
    expect(ids(box.state, side).sort()).toEqual([...before.filter((id) => id !== OUTGOING[side][0]), made.id].sort());
  });

  it('leaving the planner ends the waiting Add', () => {
    const box = mount();
    show('me', 'Rosters');
    rosterAdd('Walt West');
    const s = box.state;
    cleanup();
    mount(s);
    expect(screen.queryByRole('heading', { name: /^Adding/ })).toBeNull();
  });

  it('a pasted import still adds everyone over the limit and never opens the guided Add', () => {
    const box = mount();
    show('opponent', 'Rosters');
    openTools();
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Walt West' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    expect(ids(box.state, 'opponent')).toEqual(['x', 'y', 'c', 'w']);
    expect(screen.queryByRole('heading', { name: /^Adding/ })).toBeNull();
    expect(screen.getByText('Roster is over the limit. Drop or move a player to IR.')).toBeTruthy();
  });
});
