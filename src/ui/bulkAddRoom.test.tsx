// @vitest-environment jsdom
/**
 * Bulk-add roster room (owner request 2026-12-18), My Team and persistent Opponent Teams: an import that does not fit keeps the players that fit, holds the rest as a pending list,
 * offers IR-eligible players first and drops only when IR cannot free enough, and adds the pending players in the same confirmed transaction.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { Host, league as harnessLeague, type HarnessBox } from './simHarness.tsx';
import { OpponentTeamsView } from './Teams.tsx';
import { RosterView } from './Roster.tsx';
import type { Player } from '../domain/types.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
beforeEach(() => {
  window.scrollTo = vi.fn() as never;
});
afterEach(cleanup);

// 26 players with distinct first and last names, so a paste matches each exactly once.
const FIRST = ['Liam', 'Noah', 'Oscar', 'Elias', 'Henry', 'Felix', 'Hugo', 'Isaac', 'Jasper', 'Kai', 'Leon', 'Milo', 'Nolan', 'Owen', 'Peter', 'Quentin', 'Rowan', 'Silas', 'Tobias', 'Ulrich', 'Victor', 'Wesley', 'Xander', 'Yannick', 'Zachary', 'Arlo'];
const LAST = ['Abbott', 'Barnes', 'Carver', 'Dawson', 'Ellison', 'Fletcher', 'Garrison', 'Holloway', 'Ingram', 'Jennings', 'Kendall', 'Lockhart', 'Merritt', 'Norwood', 'Oakley', 'Prescott', 'Quimby', 'Radcliffe', 'Sterling', 'Thornton', 'Underwood', 'Vance', 'Whitaker', 'Yardley', 'Zeller', 'Ashford'];
const SQUAD: Player[] = FIRST.map((f, i) => ({ id: `s${i + 1}`, name: `${f} ${LAST[i]}`, team: 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: 100 + i }));
const nameOf = (n: number) => SQUAD[n - 1]!.name;
const paste = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.name).join('\n');

/** Two of the 22 who fit are IR-eligible (Out, NHL IR); others carry statuses that are NOT eligible (DTD, Questionable, Healthy). */
const STATUS: Record<string, string> = { s3: 'OUT', s9: 'INJURY_RESERVE', s5: 'DAY_TO_DAY', s6: 'QUESTIONABLE', s7: 'ACTIVE' };

const league = (rosterSize: number, irSlots: number) => ({ ...harnessLeague, rosterSize, irSlots });

function teamWorld(rosterSize = 22, irSlots = 3): AppState {
  let s: AppState = { ...initialState(), league: league(rosterSize, irSlots) };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
  s = reducer(s, { type: 'opponentCreate', id: 'beta', name: 'Beta' });
  return s;
}
function mountTeam(initial: AppState, status = STATUS) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={status} initial={initial} box={box} extra={SQUAD}><OpponentTeamsView /></Host>);
  fireEvent.click(screen.getByRole('button', { name: /^Alpha, \d+ players?$/ }));
  return box as HarnessBox;
}
function mountMine(rosterSize = 22, irSlots = 3, status = STATUS) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={status} initial={{ ...initialState(), league: league(rosterSize, irSlots) }} box={box} extra={SQUAD}><RosterView /></Host>);
  return box as HarnessBox;
}
const importPaste = (text: string) => {
  const more = screen.queryByRole('button', { name: 'Add Players' });
  if (more && !screen.queryByLabelText('Paste player names') && !screen.queryByRole('tab', { name: 'Paste Roster' })) fireEvent.click(more);
  fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
  fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: text } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
};
const alpha = (box: HarnessBox) => box.state.opponents.find((t) => t.id === 'alpha')!.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const mine = (box: HarnessBox) => box.state.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const panel = () => screen.getByRole('region', { name: 'Players waiting for roster room' });
const addBtn = (n: number) => within(panel()).getByRole('button', { name: `Add ${n} Player${n === 1 ? '' : 's'}` }) as HTMLButtonElement;
const ir = (n: number) => within(panel()).getByRole('button', { name: `Move to IR ${nameOf(n)}` }) as HTMLButtonElement;
const drop = (n: number) => within(panel()).getByRole('button', { name: `Drop ${nameOf(n)}` }) as HTMLButtonElement;
const ids = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.id);

describe.each([
  ['Opponent Team', () => mountTeam(teamWorld()), alpha],
  ['My Team', () => mountMine(), mine],
] as const)('%s: 24 pasted into a 22-spot roster, 2 of the 22 IR-eligible', (_label, mount, roster) => {
  it('22 are added, the 2 others wait (not a finished import), exactly 2 spots are asked for, IR is offered and no drop is asked for', () => {
    const box = mount();
    importPaste(paste(1, 24));
    expect(roster(box)).toEqual(ids(1, 22));
    expect(screen.getByRole('heading', { name: '2 players not added yet' })).toBeTruthy();
    expect(within(panel()).getByText(nameOf(23))).toBeTruthy();
    expect(within(panel()).getByText(nameOf(24))).toBeTruthy();
    expect(screen.getByText('Roster is full. Free 2 roster spots to add these players.')).toBeTruthy();
    expect(screen.getByText('IR: 0 of 3 used, 3 open')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    // Only the explicitly eligible players are offered for IR (not DTD, Questionable or Healthy), and nothing is chosen for the user.
    const offered = within(panel()).getAllByRole('button', { name: /^Move to IR / }).map((b) => b.getAttribute('aria-label'));
    expect(offered).toEqual([`Move to IR ${nameOf(3)}`, `Move to IR ${nameOf(9)}`]);
    expect(offered.every((_, i) => within(panel()).getAllByRole('button', { name: /^Move to IR / })[i]!.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(within(panel()).queryAllByRole('button', { name: /^Drop / })).toHaveLength(0); // IR can free enough: no drop is offered
    expect(addBtn(2).disabled).toBe(true);
  });

  it('choosing both IR moves completes the pending additions in one confirmed transaction, without choosing the players again', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    expect(addBtn(2).disabled).toBe(true); // one spot still needed
    expect(screen.getByText('Roster is full. Free 1 roster spot to add these players.')).toBeTruthy();
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: 2 roster spots will be freed.')).toBeTruthy();
    fireEvent.click(addBtn(2));
    expect(screen.getByText(/^Make these changes to /)).toBeTruthy();
    for (const line of [`Move ${nameOf(3)} to IR`, `Move ${nameOf(9)} to IR`, `Add ${nameOf(23)}`, `Add ${nameOf(24)}`]) expect(screen.getByText(line)).toBeTruthy();
    expect(roster(box)).toEqual(ids(1, 22)); // nothing written before Confirm
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const after = roster(box);
    expect(after).toHaveLength(24);
    expect(after.filter((x) => x.endsWith('*')).sort()).toEqual(['s3*', 's9*']);
    expect(after.filter((x) => !x.endsWith('*'))).toHaveLength(22);
    expect(after).toEqual(expect.arrayContaining(['s23', 's24']));
    expect(box.toast).toHaveBeenLastCalledWith(`Import complete: added ${nameOf(23)} and ${nameOf(24)}. Moved ${nameOf(3)} and ${nameOf(9)} to IR.`);
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });

  it('Back from the confirmation keeps the pending players and the selections; Cancel asks first, Keep keeps everything, Don’t Add clears only the list', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    expect(ir(9).getAttribute('aria-pressed')).toBe('true');
    expect(addBtn(2).disabled).toBe(false);
    const rosterBefore = roster(box);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Keep' }));
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Don’t Add' }));
    expect(roster(box)).toEqual(rosterBefore);
    expect(box.state.pendingImport).toBeUndefined();
    expect(box.state.opponents.every((t) => !t.pendingImport)).toBe(true);
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });
});

describe('Opponent Team: harder cases', () => {
  it('IR moves cannot free enough (one eligible player): drops are offered for the rest, with the count; nothing is dropped automatically', () => {
    const box = mountTeam(teamWorld(), { s3: 'OUT' });
    importPaste(paste(1, 24));
    expect(screen.getByText('IR moves can free only 1 roster spot. Choose who to drop for the rest.')).toBeTruthy();
    fireEvent.click(ir(3));
    expect(within(panel()).queryByRole('button', { name: `Drop ${nameOf(3)}` })).toBeNull(); // the IR choice is not also a drop option
    fireEvent.click(drop(10));
    // Once enough is chosen, no further drop can be added.
    expect(drop(11).disabled).toBe(true);
    fireEvent.click(addBtn(2));
    expect(screen.getByText(`Drop ${nameOf(10)}`)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const after = alpha(box);
    expect(after).not.toContain('s10');
    expect(after).toContain('s3*');
    expect(after).toEqual(expect.arrayContaining(['s23', 's24']));
  });

  it('IR capacity limits the IR choices: with one open slot only one eligible player can be chosen, and a drop covers the other spot', () => {
    let s = teamWorld(22, 2);
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['s25'] } });
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'updateEntry', id: 's25', patch: { onIr: true } } });
    const box = mountTeam(s, { ...STATUS, s25: 'OUT' });
    importPaste(paste(1, 24));
    expect(alpha(box).filter((x) => !x.endsWith('*'))).toHaveLength(22);
    expect(screen.getByText('IR: 1 of 2 used, 1 open')).toBeTruthy();
    fireEvent.click(ir(3));
    expect(ir(9).disabled).toBe(true);
    expect(ir(9).title).toBe('No IR slot left');
    fireEvent.click(drop(12));
    fireEvent.click(addBtn(2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box).filter((x) => x.endsWith('*')).sort()).toEqual(['s25*', 's3*']);
    expect(alpha(box)).not.toContain('s12');
  });

  it('no eligible player: the IR section says so and drops are the way to make room', () => {
    mountTeam(teamWorld(), { s5: 'DAY_TO_DAY' });
    importPaste(paste(1, 23));
    expect(screen.getByText(/No one on the roster can move to IR\./)).toBeTruthy();
    expect(screen.getByText('Choose who to drop.')).toBeTruthy();
    expect(drop(5)).toBeTruthy();
  });

  it('a league with no IR: no IR section, drops only', () => {
    mountTeam(teamWorld(22, 0));
    importPaste(paste(1, 23));
    expect(within(panel()).queryAllByRole('button', { name: /^Move to IR / })).toHaveLength(0);
    expect(screen.queryByText(/^IR:/)).toBeNull();
    expect(drop(1)).toBeTruthy();
  });

  it('removing a pending player lowers the spots needed; removing the last ends the list without writing', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(within(panel()).getByRole('button', { name: `Don’t add ${nameOf(24)}` }));
    expect(screen.getByRole('heading', { name: '1 player not added yet' })).toBeTruthy();
    expect(screen.getByText('Roster is full. Free 1 roster spot to add this player.')).toBeTruthy();
    const before = alpha(box);
    fireEvent.click(within(panel()).getByRole('button', { name: `Don’t add ${nameOf(23)}` }));
    expect(alpha(box)).toEqual(before);
    expect(box.state.opponents[0]!.pendingImport).toBeUndefined();
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });

  it('stale roster: a drop from the list below lowers the spots needed, and the pending players can then be added without any choice', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    const row = [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(nameOf(1)))!;
    fireEvent.click(within(row).getByRole('button', { name: 'Drop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('Roster is full. Free 1 roster spot to add these players.')).toBeTruthy();
    const row2 = [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(nameOf(2)))!;
    fireEvent.click(within(row2).getByRole('button', { name: 'Drop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('There is room for these players now.')).toBeTruthy();
    fireEvent.click(addBtn(2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual([...ids(3, 22), 's23', 's24']);
  });

  it('stale confirmation: a roster change between the confirmation and Confirm asks again instead of committing', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    // The team's roster moves under the open confirmation (another tab, a list action): change a star, which is part of the plan's basis.
    act(() => box.dispatch({ type: 'opponentRoster', id: 'alpha', action: { type: 'updateEntry', id: 's1', patch: { preferred: true } } }));
    const before = box.state;
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(box.state).toBe(before);
    expect(screen.getByText('Your roster changed. Please confirm again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(expect.arrayContaining(['s3*', 's9*', 's23', 's24']));
  });

  it('duplicates: a name pasted twice counts once, and a second import that also does not fit joins the same pending list without repeats', () => {
    mountTeam(teamWorld());
    importPaste(`${paste(1, 23)}\n${nameOf(23)}`);
    expect(screen.getByRole('heading', { name: '1 player not added yet' })).toBeTruthy();
    importPaste(`${nameOf(23)}\n${nameOf(24)}`);
    expect(screen.getByRole('heading', { name: '2 players not added yet' })).toBeTruthy();
    expect(within(panel()).getAllByText(nameOf(23))).toHaveLength(1);
  });

  it('team isolation: completing the pending additions changes only this team (My Team and the other team are the same objects)', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    const before = { roster: box.state.roster, events: box.state.rosterEvents, log: box.state.txLog, beta: box.state.opponents[1], matchup: box.state.matchup };
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.events);
    expect(box.state.txLog).toBe(before.log);
    expect(box.state.opponents[1]).toBe(before.beta);
    expect(box.state.matchup).toBe(before.matchup);
  });

  it('the pending list belongs to its team: switching to another team does not show it', () => {
    mountTeam(teamWorld());
    importPaste(paste(1, 24));
    expect(panel()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });

  it('a pending player another team takes in the meantime falls away from the list', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    act(() => box.dispatch({ type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['s24'] } }));
    expect(screen.getByRole('heading', { name: '1 player not added yet' })).toBeTruthy();
    expect(within(panel()).queryByText(nameOf(24))).toBeNull();
  });
});

describe('My Team: imports within the limit are unchanged', () => {
  it('an import that fits adds everyone at once with no pending list and no transaction', () => {
    const box = mountMine();
    importPaste(paste(1, 20));
    expect(mine(box)).toEqual(ids(1, 20));
    expect(box.state.txLog.txs).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });
  it('a blank roster size (league not set up) is no limit: everyone is added', () => {
    const box = mountMine(NaN, NaN);
    importPaste(paste(1, 26));
    expect(mine(box)).toHaveLength(26);
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });
});

describe('the pending import is saved per team (2026-12-18): it survives leaving the page and reloading', () => {
  it('My Team: leaving the page and coming back keeps the pending players and the choices, and the import then completes', () => {
    const box: Partial<HarnessBox> = {};
    const tree = (show: boolean) => <Host espn={STATUS} initial={{ ...initialState(), league: league(22, 3) }} box={box} extra={SQUAD} show={show}><RosterView /></Host>;
    const { rerender } = render(tree(true));
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    rerender(tree(false)); // another page
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
    rerender(tree(true));
    expect(screen.getByRole('heading', { name: '2 players not added yet' })).toBeTruthy();
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(mine(box as HarnessBox)).toHaveLength(24);
    expect(box.state!.pendingImport).toBeUndefined();
  });

  it('a reload restores each team’s own pending import (My Team’s and an Opponent Team’s are separate)', () => {
    const first = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(9));
    // My Team has its own, different pending import.
    act(() => first.dispatch({ type: 'setPendingImport', value: { ids: ['d'], picks: {} } }));
    const saved = serialize(first.state);
    cleanup();
    const loaded = deserialize(saved).state;
    expect(loaded.pendingImport).toEqual({ ids: ['d'], picks: {} });
    expect(loaded.opponents.find((t) => t.id === 'alpha')!.pendingImport).toEqual({ ids: ['s23', 's24'], picks: { s9: 'ir' } });
    expect(loaded.opponents.find((t) => t.id === 'beta')!.pendingImport).toBeUndefined();
    mountTeam(loaded);
    expect(within(panel()).getByText(nameOf(23))).toBeTruthy();
    expect(within(panel()).queryByText('Dmitri Dale')).toBeNull(); // never My Team's list
    expect(ir(9).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(screen.queryByRole('region', { name: 'Players waiting for roster room' })).toBeNull();
  });

  it('resuming revalidates eligibility: a player set Healthy since loses the saved IR choice, and the spots needed rise again', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: 2 roster spots will be freed.')).toBeTruthy();
    act(() => box.dispatch({ type: 'setInjuryOverrides', overrides: { 'nhl-102': 'ACTIVE' } })); // s3 is now Healthy (manual)
    expect(within(panel()).queryByRole('button', { name: `Move to IR ${nameOf(3)}` })).toBeNull();
    expect(screen.getByText('Roster is full. Free 1 roster spot to add these players.')).toBeTruthy();
    expect(addBtn(2).disabled).toBe(true);
  });

  it('partial failure: a pending player another team takes while the confirmation is open is not added; the user is asked again and only the other player is added', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    act(() => box.dispatch({ type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['s24'] } }));
    const before = alpha(box);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(before); // nothing committed on the changed request
    expect(screen.getByText('Your roster changed. Please confirm again.')).toBeTruthy();
    expect(screen.queryByText(`Add ${nameOf(24)}`)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toContain('s23');
    expect(alpha(box)).not.toContain('s24');
    expect(box.state.opponents.find((t) => t.id === 'beta')!.roster.map((e) => e.playerId)).toEqual(['s24']); // never on two teams
  });

  it('no duplicate additions: a pending player added another way meanwhile leaves the list and is not added again', () => {
    const box = mountMine();
    importPaste(paste(1, 24));
    // Make room and add s24 directly (as a search addition would), outside the pending flow.
    act(() => box.dispatch({ type: 'removePlayer', id: 's1' }));
    act(() => box.dispatch({ type: 'addPlayers', source: 'import', ids: ['s24'] }));
    expect(screen.getByRole('heading', { name: '1 player not added yet' })).toBeTruthy();
    expect(box.state.pendingImport!.ids).toEqual(['s23', 's24']); // the saved list is not rewritten behind the user's back…
    fireEvent.click(ir(3));
    fireEvent.click(addBtn(1));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(mine(box).filter((x) => x === 's24')).toHaveLength(1); // …and s24 is never added twice
    expect(mine(box)).toContain('s23');
    expect(box.state.pendingImport).toBeUndefined();
  });

  it('the confirmation shows the roster and IR it leaves', () => {
    mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(addBtn(2));
    expect(screen.getByText('After: 22 of 22 active · IR 2 of 3')).toBeTruthy();
  });

  it('deleting a team deletes its pending import with it', () => {
    let s = teamWorld();
    s = reducer(s, { type: 'setPendingImport', team: 'alpha', value: { ids: ['s1'], picks: {} } });
    s = reducer(s, { type: 'opponentDelete', id: 'alpha' });
    expect(serialize(s)).not.toContain('pendingImport');
  });
});
