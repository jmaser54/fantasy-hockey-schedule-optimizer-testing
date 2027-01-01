// @vitest-environment jsdom
/**
 * Regression guards for the 2027-01-01 roster incident (source of truth §G 40).
 * 1. A rostered player who left the player data could not be removed once the team had any dated roster change: the X went through the planner, which refused the drop without a word, so the
 *    warning stayed even with everyone else dropped. The other tests' host sends actions straight to the reducer; these go through the app's routing (`routeRosterAction`), where it failed.
 * 2. The Matchup Planner answered an add to a full working roster with a message that disappears instead of the yellow "Roster is full" warning.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { validateRoster } from '../domain/roster.ts';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { routeRosterAction } from '../state/rosterRouting.ts';
import { Ctx, useApp } from './context.ts';
import { GuidedAdd } from './GuidedAdd.tsx';
import { GuidedAddCtx } from './guidedAddContext.ts';
import { MatchupView } from './Matchup.tsx';
import { RosterView } from './Roster.tsx';
import { TeamsView } from './Teams.tsx';
import { answer, Host, league, players, schedule, settle, type HarnessBox } from './simHarness.tsx';
import { useState, type ReactNode } from 'react';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const UNKNOWN = /be found in the current player data/;
const FULL = 'Roster is full. Drop or move a player to IR.';
const OVER = 'Roster is over the limit. Drop or move a player to IR.';
const today = easternToday();
const dir = new Map(players.map((p) => [p.id, p]));

beforeEach(() => { window.scrollTo = vi.fn() as never; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** The app's own dispatch in miniature: a team with a timeline is changed by planner transactions, and the guided screen replaces the page. */
function Routed({ box, children }: { box: Partial<HarnessBox>; children: ReactNode }) {
  const root = useApp();
  const [gid, setGid] = useState<string | null>(null);
  const dispatch: typeof root.dispatch = (a) => {
    const routed = routeRosterAction(box.state!, a, { today, schedule, slots: box.state!.league.slots, resolve: (id) => dir.get(id) });
    for (const x of routed ?? [a]) root.dispatch(x);
  };
  return (
    <Ctx.Provider value={{ ...root, dispatch }}>
      <GuidedAddCtx.Provider value={{ start: setGid }}>{gid ? <GuidedAdd incomingId={gid} onDone={() => setGid(null)} onCancel={() => setGid(null)} /> : children}</GuidedAddCtx.Provider>
    </Ctx.Provider>
  );
}
function mount(initial: AppState, view: ReactNode = <RosterView />) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box} current espn={{ c: 'OUT' }}><Routed box={box}>{view}</Routed></Host>);
  return box as HarnessBox;
}
const base = (ids: string[], rosterSize = 9, irSlots = 1): AppState => reducer({ ...initialState(), league: { ...league, rosterSize, irSlots } }, { type: 'addPlayers', source: 'import', ids });
const rows = () => [...document.querySelectorAll<HTMLElement>('.rrow')];
const row = (name: string) => rows().find((r) => r.textContent!.includes(name))!;
const missing = () => document.querySelector<HTMLElement>('.rrow.missing');
const pressX = () => fireEvent.click(within(missing()!).getByRole('button', { name: 'Remove' }));
const drop = (name: string) => {
  fireEvent.click(within(row(name)).getByRole('button', { name: 'Drop' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
};
const searchAdd = (name: string, placeholder = 'Add a player by name…') => {
  if (!screen.queryByPlaceholderText(placeholder)) fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
  const input = screen.getByPlaceholderText(placeholder);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
};

describe('a rostered player missing from the player data', () => {
  it('empty and fully known rosters have no warning; an unknown player gives one warning and one Missing row', () => {
    expect(validateRoster([], new Map(), league)).toEqual([]);
    mount(base([]));
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    cleanup();
    mount(base(['a', 'b']));
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(missing()).toBeNull();
    cleanup();
    mount(base(['a', 'ghost']));
    expect(screen.getAllByText(UNKNOWN)).toHaveLength(1);
    expect(document.querySelectorAll('.rrow.missing')).toHaveLength(1);
  });

  it('the X removes the player after everyone else was dropped; the warning goes, and both stay gone after a reload', () => {
    const box = mount(base(['a', 'b', 'ghost']));
    drop('Aaron Able');
    drop('Bruno Baker');
    expect(box.state.rosterEvents.length).toBeGreaterThan(0); // the team now has a timeline: removals are planner transactions
    expect(rows()).toHaveLength(1);
    expect(screen.getByText(UNKNOWN)).toBeTruthy(); // correct while the entry is still there
    pressX();
    expect(rows()).toHaveLength(0);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(screen.getByText('No players yet')).toBeTruthy();
    const saved = deserialize(serialize(box.state)).state;
    cleanup();
    mount(saved);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
    expect(missing()).toBeNull();
  });

  it('the X removes only that player: the others, their IR status and their events stay', () => {
    const box = mount(base(['a', 'b', 'c', 'ghost']));
    fireEvent.click(within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const events = box.state.rosterEvents;
    pressX();
    expect(rows().map((r) => r.querySelector('.r-name-line')!.textContent)).toEqual(['Aaron Able', 'Bruno Baker', 'Carl Cole']);
    expect(row('Carl Cole').classList.contains('on-ir')).toBe(true);
    expect(box.state.rosterEvents.slice(0, events.length)).toEqual(events);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
  });

  it('a save without any dated change, and an Opponent Team, remove it too', () => {
    mount(base(['a', 'ghost']));
    pressX();
    expect(missing()).toBeNull();
    cleanup();
    let s = reducer(base(['a']), { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
    s = { ...s, opponents: s.opponents.map((t) => ({ ...t, roster: [{ playerId: 'x', onIr: false }, { playerId: 'ghost', onIr: false }] })) };
    const box = mount(s, <TeamsView onGoLineup={() => {}} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Team' }), { target: { value: 'alpha' } });
    pressX();
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['x']);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
  });

  it('the guided Add can drop it to make room; Cancel changes nothing', () => {
    const box = mount(base(['a', 'ghost'], 2));
    searchAdd('Dmitri');
    const before = box.state;
    settle();
    const ghostRow = () => [...document.querySelectorAll<HTMLElement>('.guided-row')].find((r) => r.textContent!.includes('ghost'))!;
    fireEvent.click(within(ghostRow()).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Cancel');
    expect(box.state).toBe(before);
    fireEvent.click(within(ghostRow()).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
    expect(rows().map((r) => r.querySelector('.r-name-line')?.textContent)).toEqual(['Aaron Able', 'Dmitri Dale']);
    expect(screen.queryByText(UNKNOWN)).toBeNull();
  });
});

describe('Matchup Planner: adding to a full working roster', () => {
  const pool = (ids: string[], me: string[] = ids, size = 3): AppState => {
    const s = base(me, size);
    return { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: ids.map((playerId) => ({ playerId, onIr: false })) } } };
  };
  const open = (s: AppState) => mount(s, <MatchupView onGoSettings={() => {}} />);
  const warnings = () => screen.queryAllByText(FULL);

  it('opponent: the yellow warning stays above the list, with no disappearing message and nothing changed, until a drop makes room', () => {
    const box = open(pool(['x', 'y', 'c'], ['a']));
    const before = box.state;
    searchAdd('Walt');
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]!.classList.contains('notice')).toBe(true);
    expect(warnings()[0]!.nextElementSibling!.classList.contains('roster-list')).toBe(true);
    expect(box.toast).not.toHaveBeenCalled();
    expect(box.state).toBe(before);
    fireEvent.click(within(row('Xavier Xu')).getByRole('button', { name: 'Drop' }));
    expect(warnings()).toHaveLength(0);
    searchAdd('Walt');
    expect(rows()).toHaveLength(3);
    expect(warnings()).toHaveLength(0); // full again, but nothing was refused
  });

  it('opponent: Move to IR makes room too', () => {
    open(pool(['x', 'y', 'c'], ['a']));
    searchAdd('Walt');
    fireEvent.click(within(row('Carl Cole')).getByRole('button', { name: 'Move to IR' }));
    expect(warnings()).toHaveLength(0);
  });

  it('my working roster behaves the same, and the saved My Team is not touched', () => {
    const box = open(pool(['x'], ['a', 'b', 'gk']));
    const saved = box.state.roster;
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    searchAdd('Walt');
    expect(warnings()).toHaveLength(1);
    expect(box.toast).not.toHaveBeenCalled();
    expect(box.state.roster).toEqual(saved);
    expect(rows()).toHaveLength(3);
  });

  it('the Lineups step’s Add Player shows it too', () => {
    const box = open(pool(['x', 'y', 'c'], ['a']));
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    searchAdd('Walt', 'Find a player to add…');
    expect(warnings()).toHaveLength(1);
    expect(box.toast).not.toHaveBeenCalled();
  });

  it('a pasted import still adds everyone and shows the over-limit warning instead', () => {
    const box = open(pool(['x', 'y', 'c'], ['a']));
    searchAdd('Walt');
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Walt West' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    expect(box.state.matchup.opponent.roster).toHaveLength(4);
    expect(screen.getByText(OVER)).toBeTruthy();
    expect(warnings()).toHaveLength(0);
  });
});
