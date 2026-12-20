// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { Host, league as harnessLeague, type HarnessBox, players } from './simHarness.tsx';
import { OpponentTeamsView } from './Teams.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
beforeEach(() => {
  window.scrollTo = vi.fn() as never; // the guided screen opens at the top of the page
});
afterEach(cleanup);
/** Fantasy IR needs an explicit injury designation (injuryIrEligibility.test.ts covers the rule): these tests are about limits and confirmations, so every player is reported OUT. */
const ALL_OUT = Object.fromEntries(players.map((q) => [q.id, 'OUT']));

/** My Team a, b, c, gk. Alpha: x, y, z (full at 3 active). Beta: empty. League: 3 active, `ir` IR slots. */
function world(ir = 1, alpha = ['x', 'y', 'z']): AppState {
  let s: AppState = { ...initialState(), league: { ...harnessLeague, rosterSize: 3, irSlots: ir } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'gk'] });
  s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
  s = reducer(s, { type: 'opponentCreate', id: 'beta', name: 'Beta' });
  if (alpha.length) s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: alpha } });
  return s;
}
/** Opens a team from the Opponent Teams overview (owner 2026-12-17: the page starts on the list of all teams; "All Teams" returns to it). */
const pickTeam = (id: string) => {
  const name = id === 'alpha' ? 'Alpha' : 'Beta';
  const back = screen.queryByRole('button', { name: 'All Teams' });
  if (back) fireEvent.click(back);
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, \\d+ players?$`) }));
};
function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ALL_OUT} initial={initial} box={box} extra={[]}><OpponentTeamsView /></Host>);
  pickTeam('alpha');
  return box as HarnessBox;
}
const searchAdd = (name: string) => {
  // Once a team has players the entry tools are folded behind "Add Players".
  if (!screen.queryByPlaceholderText('Add a player by name…')) fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
  const search = screen.getByPlaceholderText('Add a player by name…');
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: 'Enter' });
};
const alpha = (box: HarnessBox) => box.state.opponents.find((t) => t.id === 'alpha')!.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const guidedRow = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
const FULL = 'Roster is full. Drop or move a player to IR.';

describe('Opponent Team roster capacity (owner request 2026-12-16)', () => {
  it('with room, adding works normally: no guided screen, no refusal', () => {
    const box = mount(world(1, ['x']));
    searchAdd('Walt');
    expect(alpha(box)).toEqual(['x', 'w']);
    expect(screen.queryByText(FULL)).toBeNull();
    expect(box.toast).toHaveBeenLastCalledWith('Added Walt West');
  });

  it('a full team does not take the player: the guided screen opens with the My Team message, and nothing is written', () => {
    const box = mount(world());
    const before = box.state;
    searchAdd('Walt');
    expect(screen.getByText(FULL)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Adding Walt West' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Make room on this team’s roster' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Update Roster' }) as HTMLButtonElement).disabled).toBe(true); // nothing chosen yet: not allowed
    expect(box.state).toBe(before);
    expect(alpha(box)).toEqual(['x', 'y', 'z']);
  });

  it('Cancel leaves the roster page and the team exactly as they were', () => {
    const box = mount(world());
    const before = box.state;
    searchAdd('Walt');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(FULL)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Players' })).toBeTruthy(); // the roster page, tools folded
    expect(box.state).toBe(before);
  });

  it('resolves a full roster by dropping a player: the whole change is confirmed first, then applied once', () => {
    const box = mount(world());
    searchAdd('Walt');
    fireEvent.click(within(guidedRow('Yuri Young')).getByRole('button', { name: /Drop/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Update Roster' }));
    expect(screen.getByText('Make these changes to Alpha?')).toBeTruthy();
    expect(screen.getByText('Add Walt West')).toBeTruthy();
    expect(screen.getByText('Drop Yuri Young')).toBeTruthy();
    expect(alpha(box)).toEqual(['x', 'y', 'z']); // nothing written before Confirm
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(['x', 'z', 'w']);
    expect(box.toast).toHaveBeenLastCalledWith('Added Walt West');
    expect(screen.queryByText(FULL)).toBeNull(); // back on the roster page
  });

  it('resolves a full roster by moving a player to IR when a slot is open', () => {
    const box = mount(world(1));
    searchAdd('Walt');
    fireEvent.click(within(guidedRow('Zane Zed')).getByRole('button', { name: /Move to IR/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Update Roster' }));
    expect(screen.getByText('Move Zane Zed to IR')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(['x', 'y', 'z*', 'w']);
  });

  it('no IR slot: Move to IR is not selectable, so a full roster can only be resolved by a drop', () => {
    const box = mount(world(0));
    searchAdd('Walt');
    for (const n of ['Xavier Xu', 'Yuri Young', 'Zane Zed']) expect((within(guidedRow(n)).getByRole('button', { name: /Move to IR/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Update Roster' }) as HTMLButtonElement).disabled).toBe(true);
    expect(alpha(box)).toEqual(['x', 'y', 'z']);
  });

  it('IR slot taken: a second Move to IR is disabled while the first stays selectable', () => {
    mount(world(1));
    searchAdd('Walt');
    fireEvent.click(within(guidedRow('Xavier Xu')).getByRole('button', { name: /Move to IR/ }));
    expect((within(guidedRow('Yuri Young')).getByRole('button', { name: /Move to IR/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(guidedRow('Xavier Xu')).getByRole('button', { name: /Move to IR/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a Drop or Move to IR from the team’s list is confirmed, and an IR move with no slot left opens the full-IR swap', () => {
    const box = mount(world(1, ['x', 'y']));
    const rows = () => [...document.querySelectorAll<HTMLElement>('.rrow')];
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: 'Move to IR' }));
    expect(alpha(box)).toEqual(['x', 'y']); // not yet
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(['x*', 'y']);
    const yuri = rows().find((r) => r.textContent!.includes('Yuri Young'))!;
    fireEvent.click(within(yuri).getByRole('button', { name: 'Move to IR' }));
    // IR full (2026-12-16): no refusal; the full-IR swap asks which player on IR to activate (irSwap.test.tsx covers it). Cancel changes nothing.
    expect(screen.getByText('IR is full. Select a player to activate from IR.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(alpha(box)).toEqual(['x*', 'y']);
  });

  it('a paste import adds what fits and keeps the rest waiting for roster room; it never goes over the limit', () => {
    const box = mount(world(1, ['x']));
    fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Yuri Young\nZane Zed\nWalt West\nDmitri Dale' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    expect(alpha(box)).toEqual(['x', 'y', 'z']); // 1 + 4 asked, room for 2
    expect(screen.getByText(/2 waiting for roster room/)).toBeTruthy();
    // No one can move to IR here, so the established full-roster Add takes the first held player (2026-12-20).
    expect(screen.getByRole('region', { name: /^Make room on / })).toBeTruthy();
    expect(screen.getByText('Roster is full. Drop or move a player to IR.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull(); // a partial result is not a finished import
    expect(box.toast).toHaveBeenCalledWith('Roster is full. 2 players not added yet: free roster spots to add them.');
  });

  it('a paste import into a team with room adds everything, as before', () => {
    const box = mount(world(1, []));
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Yuri Young\nZane Zed' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    expect(alpha(box)).toEqual(['y', 'z']);
    expect(screen.queryByText(/not added/)).toBeNull();
  });

  it('a player another team already has is refused with the team named, and never planned', () => {
    const box = mount(world(1, ['x']));
    searchAdd('Aaron'); // on My Team
    expect(box.toast).toHaveBeenLastCalledWith('Aaron Able is already on My Team');
    expect(alpha(box)).toEqual(['x']);
  });

  it('the guided Add on one team changes only that team: My Team, the other team and the Matchup Planner’s opponent are the same objects afterwards', () => {
    const box = mount(world());
    const before = { roster: box.state.roster, events: box.state.rosterEvents, log: box.state.txLog, manual: box.state.manual, matchup: box.state.matchup, beta: box.state.opponents[1], scenario: box.state.scenario };
    searchAdd('Walt');
    fireEvent.click(within(guidedRow('Yuri Young')).getByRole('button', { name: /Drop/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Update Roster' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(['x', 'z', 'w']);
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.events);
    expect(box.state.txLog).toBe(before.log);
    expect(box.state.manual).toBe(before.manual);
    expect(box.state.matchup).toBe(before.matchup);
    expect(box.state.opponents[1]).toBe(before.beta);
    expect(box.state.scenario).toBe(before.scenario);
  });

  it('each team has its own room: Beta takes a player while Alpha is full', () => {
    const box = mount(world());
    pickTeam('beta');
    searchAdd('Walt');
    expect(box.state.opponents[1]!.roster.map((e) => e.playerId)).toEqual(['w']);
    expect(screen.queryByText(FULL)).toBeNull();
    pickTeam('alpha');
    searchAdd('Dmitri');
    expect(screen.getByText(FULL)).toBeTruthy(); // Alpha is still full
  });

  it('switching teams ends an open guided screen', () => {
    mount(world());
    searchAdd('Walt');
    expect(screen.getByText(FULL)).toBeTruthy();
    pickTeam('beta');
    expect(screen.queryByText(FULL)).toBeNull();
  });
});
