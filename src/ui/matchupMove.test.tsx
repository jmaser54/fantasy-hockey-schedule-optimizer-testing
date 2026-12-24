// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { slots } from '../domain/testUtils.ts';
import type { Player } from '../domain/types.ts';
import { reducer, type Action, type AppState } from '../state/appState.ts';
import { DayLineup, FillSheet, PlayerSheet } from './Lineup.tsx';
import { MatchupView } from './Matchup.tsx';
import { PlayerCardHost } from './PlayerCard.tsx';
import { D1, D2, Host, players, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { planFor } from '../state/rosterRouting.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The matchup planner's move list (2026-12-22). Teams AAA, BBB and CCC play on both dates; NOG never does. */
const P = (id: string, name: string, team: string, nhlId: number, positions: Player['positions']): Player => ({ id, name, team, positions, eligibilitySource: 'nhl', nhlId });
const extra = [
  P('cc', 'Cy Center', 'AAA', 31, ['C']), P('cl', 'Cal Both', 'BBB', 32, ['C', 'LW']), P('lw', 'Lou Left', 'CCC', 33, ['LW']), P('rw', 'Ray Right', 'AAA', 34, ['RW']),
  P('bc', 'Ben Center', 'BBB', 35, ['C']), P('br', 'Rob Bench', 'NOG', 36, ['RW']), P('ir', 'Ian Reserve', 'AAA', 37, ['C']),
];
const LINEUP = { 'C#0': 'cc', 'C#1': 'cl', 'LW#0': 'lw', 'RW#0': 'rw', 'UTIL#0': null, 'G#0': 'gk' };
type L = Record<string, string | null>;
const set = (team: 'me' | 'opponent', date: string, lineup: L): Action => ({ type: 'matchupSetOverride', team, date, override: { start: [], sit: [], lineup } });
function world(): AppState {
  let s = seeded((x) => reducer(x, { type: 'clearRoster' }));
  s = { ...s, league: { ...s.league, rosterSize: 20, irSlots: 2, slots: slots({ C: [2, ['C']], LW: ['LW'], RW: ['RW'], UTIL: ['C', 'LW', 'RW', 'D'], G: ['G'] }) } };
  const ids = [...extra.map((p) => p.id), 'gk'];
  s = reducer(s, { type: 'addPlayers', source: 'import', ids });
  s = { ...s, roster: s.roster.map((e) => (e.playerId === 'ir' ? { ...e, onIr: true } : e)) };
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
  return [set('me', D1, LINEUP), set('me', D2, LINEUP)].reduce(reducer, s);
}
function mount(initial = world()) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box} extra={extra}><MatchupView onGoSettings={() => {}} /><PlayerCardHost /></Host>);
  fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
  return box as HarnessBox;
}
const mine = (box: HarnessBox, d = D1) => box.state.matchup.me.overrides[d]?.lineup;
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, .*details and replacements$`) });
/** Opens the list from the position chip, as the user does. */
const open = (name: string) => fireEvent.click(row(name).querySelector('.lu-pos')!);
const sheet = () => screen.getByRole('dialog');
const choices = () => within(within(sheet()).getByRole('group', { name: 'Lineup positions' })).queryAllByRole('button').map((b) => b.getAttribute('aria-label'));
const pick = (label: string) => fireEvent.click(within(sheet()).getByRole('button', { name: label }));

describe('Matchup Planner move list', () => {
  it('lists only valid places with who holds them; the current place is marked, not offered; a spot whose holder cannot take the player’s is left out', () => {
    mount();
    open('Cy Center');
    // LW and RW do not accept a C; the other C seat would change nothing.
    expect(choices()).toEqual(['UTIL — Empty', 'BE — Ben Center', 'BE — Bench']);
    expect(sheet().querySelector('[aria-current="true"]')!.textContent).toMatch(/^CCy Center/);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }));
    // C and LW: Lou Left (LW) cannot take the C seat, so LW is not offered even though this player could play it.
    open('Cal Both');
    expect(choices()).toEqual(['UTIL — Empty', 'BE — Ben Center', 'BE — Bench']);
  });

  it('multi-position players see every place they can take: from UTIL both C seats and LW', () => {
    const box = mount();
    open('Cal Both');
    pick('UTIL — Empty');
    expect(mine(box)).toEqual({ ...LINEUP, 'C#1': null, 'UTIL#0': 'cl' }); // the seat he left stays empty, though Ben Center (a game) could fill it
    open('Cal Both');
    expect(choices()).toEqual(['C — Cy Center', 'C — Empty', 'LW — Lou Left', 'BE — Ben Center', 'BE — Rob Bench', 'BE — Bench']);
    pick('LW — Lou Left');
    expect(mine(box)).toEqual({ ...LINEUP, 'C#1': null, 'LW#0': 'cl', 'UTIL#0': 'lw' }); // a swap; nobody else moved
  });

  it('BE — Bench empties the position; nothing fills it, now or when the day is worked out again', () => {
    const box = mount();
    open('Cy Center');
    pick('BE — Bench');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mine(box)).toEqual({ ...LINEUP, 'C#0': null });
    expect(within(screen.getByLabelText('Bench')).getByText('Cy Center')).toBeTruthy();
    act(() => box.dispatch({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'updateEntry', id: 'bc', patch: { preferred: true } } }));
    expect(screen.getByRole('button', { name: 'Empty C slot: choose a bench player' })).toBeTruthy();
  });

  it('swaps with a bench player in both directions at once: no confirmation, no game-loss text', () => {
    const confirm = vi.spyOn(window, 'confirm');
    const box = mount();
    open('Ray Right'); // has a game; Rob Bench has none
    expect(sheet().textContent).not.toMatch(/Give up|Gain|Replace|instead|[−+-]1/);
    pick('BE — Rob Bench');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mine(box)).toEqual({ ...LINEUP, 'RW#0': 'br' });
    open('Ray Right');
    expect(row('Ray Right').textContent).toMatch(/^BE/);
    expect(choices()).toEqual(['RW — Rob Bench', 'UTIL — Empty']);
    expect(sheet().textContent).not.toMatch(/Give up|Gain|Replace|instead|[−+-]1/);
    pick('RW — Rob Bench');
    expect(mine(box)).toEqual(LINEUP);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('a goalie is offered no skater position, and a player on IR no position; IR never changes', () => {
    const box = mount();
    const ir = () => JSON.stringify(box.state.matchup.me.roster!.map((e) => [e.playerId, e.onIr]));
    const before = ir();
    open('Gus Keeper');
    expect(choices()).toEqual(['BE — Bench']);
    pick('BE — Bench');
    open('Ian Reserve');
    expect(choices()).toEqual([]);
    expect(sheet().querySelector('[aria-current="true"]')!.textContent).toMatch(/^IRIan Reserve/);
    expect(screen.queryByText(/Move (to|off) IR/)).toBeNull();
    expect(ir()).toBe(before);
    expect(Object.values(mine(box)!)).not.toContain('ir');
  });

  it('only that date and that team change; closing the list changes nothing', () => {
    const box = mount();
    const rest = () => JSON.stringify([box.state.roster, box.state.manual, box.state.league, box.state.matchup.opponent, mine(box, D2)]);
    const [before, day] = [rest(), JSON.stringify(mine(box))];
    open('Cy Center');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(JSON.stringify(mine(box))).toBe(day);
    open('Cy Center');
    pick('UTIL — Empty');
    expect(JSON.stringify(mine(box))).not.toBe(day);
    expect(rest()).toBe(before);
  });

  it('a saved scenario keeps its lineup when the open matchup’s changes', () => {
    const box = mount();
    const bar = within(screen.getByRole('region', { name: 'Saved scenarios' }));
    fireEvent.click(bar.getByRole('button', { name: 'Save' }));
    fireEvent.change(bar.getByLabelText('Scenario name'), { target: { value: 'A' } });
    fireEvent.click(within(bar.getByLabelText('Scenario name').closest('form') as HTMLElement).getByRole('button', { name: 'Save' }));
    const saved = JSON.stringify(box.state.matchupScenarios);
    expect(box.state.matchupScenarios).toHaveLength(1);
    open('Cy Center');
    pick('BE — Bench');
    expect(mine(box)!['C#0']).toBeNull();
    expect(JSON.stringify(box.state.matchupScenarios)).toBe(saved);
  });

  it('the rest of the row still opens the list, and a player’s name still opens the Player Card instead', async () => {
    mount();
    fireEvent.click(row('Cy Center'));
    expect(choices()).toContain('BE — Bench');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Close' }));
    fireEvent.click(within(row('Cy Center')).getByText('Cy Center'));
    expect(document.querySelector('.lu-dests')).toBeNull();
    expect(await screen.findByRole('dialog', { name: 'Cy Center' })).toBeTruthy();
    expect(document.querySelector('.lu-dests')).toBeNull();
  });
});

describe('a spot left by a departing or ineligible player stays empty (owner request 2026-12-22)', () => {
  const emptyC = () => screen.getByRole('button', { name: 'Empty C slot: choose a bench player' });
  const bench = () => within(screen.getByLabelText('Bench'));

  it('removed from the roster: the seat is empty although a bench center has a game, and stays so', () => {
    const box = mount();
    act(() => box.dispatch({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id: 'cc' } }));
    emptyC();
    expect(bench().getByText('Ben Center')).toBeTruthy();
    open('Ray Right');
    pick('UTIL — Empty'); // a later edit saves the lineup as shown: the vacated seat is not refilled by it
    expect(mine(box)).toEqual({ ...LINEUP, 'C#0': null, 'RW#0': null, 'UTIL#0': 'rw' });
    emptyC();
  });

  it('the planner’s dated drop leaves it empty too, on every saved date from today', () => {
    const box = mount();
    const plan = planFor(box.state, 'mine', { today: D1, schedule, slots: box.state.league.slots, resolve: (id) => extra.find((p) => p.id === id) ?? players.find((p) => p.id === id) }, { type: 'apply', ops: [{ kind: 'drop', playerId: 'cc', date: D1 }] });
    act(() => box.dispatch({ type: 'rosterTransaction', plan, today: D1 }));
    for (const d of [D1, D2]) expect(mine(box, d)).toEqual({ ...LINEUP, 'C#0': null });
    emptyC();
  });

  it('an NHL position change that makes the seat invalid leaves it empty', () => {
    const changed = extra.map((p) => (p.id === 'cc' ? { ...p, positions: ['RW' as const] } : p));
    const box: Partial<HarnessBox> = {};
    render(<Host initial={world()} box={box} extra={changed}><MatchupView onGoSettings={() => {}} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    emptyC();
    expect(bench().getByText('Ben Center')).toBeTruthy();
  });

  it('an NHL status of Out keeps the player in a saved lineup: nobody is substituted and IR is not touched', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={world()} box={box} extra={extra} espn={{ cc: 'OUT' }}><MatchupView onGoSettings={() => {}} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    expect(row('Cy Center').textContent).toMatch(/^C/);
    expect(bench().getByText('Ben Center')).toBeTruthy();
    expect(box.state!.matchup.me.roster!.find((e) => e.playerId === 'cc')!.onIr).toBe(false);
  });

  it('the fill list shows no game gain', () => {
    const box = mount();
    open('Cy Center');
    pick('BE — Bench');
    fireEvent.click(emptyC());
    expect(sheet().textContent).toContain('Ben Center');
    expect(sheet().textContent).not.toMatch(/Adds a game|\+1/);
    expect(sheet().querySelector('.option-btn.gain')).toBeNull();
    fireEvent.click(within(sheet()).getByRole('button', { name: /Ben Center/ }));
    expect(mine(box)).toEqual({ ...LINEUP, 'C#0': 'bc' });
  });
});

describe('Games Optimizer keeps its own sheet', () => {
  it('consequences, the confirmation and BN are unchanged there', () => {
    const box: Partial<HarnessBox> = {};
    const s = { ...world(), manual: { [D1]: { start: [], sit: [], lineup: LINEUP } } };
    render(<Host initial={s} box={box} extra={extra}><DayLineup date={D1} onPlayer={() => {}} onFill={() => {}} /><PlayerSheet playerId="rw" date={D1} onClose={() => {}} /></Host>);
    expect(sheet().querySelector('.lu-dests')).toBeNull();
    expect(sheet().textContent).toMatch(/Move to Bench.*Give up/);
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Replace with Rob Bench/ }));
    expect(within(sheet()).getByRole('button', { name: 'Confirm' })).toBeTruthy();
    expect(row('Ben Center').textContent).toMatch(/^BN/);
  });

  it('its fill list still says what a player adds', () => {
    const s = { ...world(), manual: { [D1]: { start: [], sit: [], lineup: { ...LINEUP, 'C#0': null } } } };
    render(<Host initial={s} box={{}} extra={extra}><FillSheet date={D1} seatKey="C#0" onClose={() => {}} /></Host>);
    expect(sheet().textContent).toContain('Adds a game (+1)');
  });
});
