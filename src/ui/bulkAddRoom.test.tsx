// @vitest-environment jsdom
/**
 * Roster upload that does not fit (owner request 2026-12-18, simplified 2026-12-20), My Team and persistent Opponent Teams: an upload keeps the players that fit and holds the rest. When IR
 * moves can make the room, the only thing shown is the eligible roster players with Move to IR controls and one Confirm Roster that commits the IR moves and the held additions together (no
 * pending-player list, no separate Add Players step, no second confirmation). When IR cannot free enough, the established full-roster Add (GuidedAdd) takes over, one player at a time.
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
const panel = () => screen.getByRole('region', { name: 'Make room for your roster upload' });
const noPanel = () => screen.queryByRole('region', { name: 'Make room for your roster upload' });
const guidedRegion = () => screen.getByRole('region', { name: /^(Make room on |Confirm roster changes)/ });
const confirm = () => within(panel()).getByRole('button', { name: 'Confirm Roster' }) as HTMLButtonElement;
const ir = (n: number) => within(panel()).getByRole('button', { name: `Move to IR ${nameOf(n)}` }) as HTMLButtonElement;
const ids = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.id);
const rowOf = (n: number) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(nameOf(n)))!;
const FULL = 'Roster is full. Drop or move a player to IR.';

describe.each([
  ['Opponent Team', () => mountTeam(teamWorld()), alpha],
  ['My Team', () => mountMine(), mine],
] as const)('%s: 24 uploaded into a 22-spot roster, 2 of the 22 IR-eligible', (_label, mount, roster) => {
  it('22 are added, the 2 others are held; the panel shows only the eligible players with selection controls: no pending list, no Add Players step, no drop', () => {
    const box = mount();
    importPaste(paste(1, 24));
    expect(roster(box)).toEqual(ids(1, 22));
    expect(screen.getByRole('heading', { name: 'Your roster is full. 2 players from your upload couldn’t be added.' })).toBeTruthy();
    expect(screen.getByText('Roster is full. Move 2 players to IR to fit your upload.')).toBeTruthy();
    expect(screen.getByText('IR: 0 of 3 used, 3 open')).toBeTruthy();
    // The held players are not listed, and there is no second "Add N Players" action.
    expect(within(panel()).queryByText(nameOf(23))).toBeNull();
    expect(within(panel()).queryByText(nameOf(24))).toBeNull();
    expect(within(panel()).queryByRole('button', { name: /^Add \d+ Players?$/ })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Waiting to be added' })).toBeNull();
    // Only the explicitly eligible players (Out, NHL IR) are offered; DTD, Questionable and Healthy are not; nothing is chosen for the user; no drop is offered.
    const offered = within(panel()).getAllByRole('button', { name: /^Move to IR / });
    expect(offered.map((b) => b.getAttribute('aria-label'))).toEqual([`Move to IR ${nameOf(3)}`, `Move to IR ${nameOf(9)}`]);
    expect(offered.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(within(panel()).queryAllByRole('button', { name: /^Drop / })).toHaveLength(0);
    expect(confirm().disabled).toBe(true);
  });

  it('exact selection: Confirm Roster completes the IR moves and the upload in one click, with no second confirmation', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    expect(confirm().disabled).toBe(true); // insufficient: one spot still needed
    expect(screen.getByText('Roster is full. Move 1 player to IR to fit your upload.')).toBeTruthy();
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: 2 roster spots will be freed.')).toBeTruthy();
    expect(roster(box)).toEqual(ids(1, 22)); // nothing written before Confirm Roster
    fireEvent.click(confirm());
    const after = roster(box);
    expect(after).toHaveLength(24);
    expect(after.filter((x) => x.endsWith('*')).sort()).toEqual(['s3*', 's9*']);
    expect(after.filter((x) => !x.endsWith('*'))).toHaveLength(22);
    expect(after).toEqual(expect.arrayContaining(['s23', 's24']));
    expect(screen.queryByText(/^Make these changes to /)).toBeNull(); // no confirmation screen
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(box.toast).toHaveBeenLastCalledWith(`Import complete: added ${nameOf(23)} and ${nameOf(24)}. Moved ${nameOf(3)} and ${nameOf(9)} to IR.`);
    expect(noPanel()).toBeNull();
    expect(box.state.pendingImport).toBeUndefined();
  });

  it('Cancel asks first, Keep keeps everything, Don’t Add clears only the held players', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    const rosterBefore = roster(box);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Keep' }));
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Don’t Add' }));
    expect(roster(box)).toEqual(rosterBefore);
    expect(box.state.pendingImport).toBeUndefined();
    expect(box.state.opponents.every((t) => !t.pendingImport)).toBe(true);
    expect(noPanel()).toBeNull();
  });
});

describe('selections: sufficient, excessive, insufficient', () => {
  it('excessive: once enough players are selected no further player can be chosen (only as many as the spots needed); a choice can be undone', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 23)); // one held: one spot needed, two eligible
    expect(screen.getByRole('heading', { name: 'Your roster is full. 1 player from your upload couldn’t be added.' })).toBeTruthy();
    fireEvent.click(ir(3));
    expect(ir(9).disabled).toBe(true);
    fireEvent.click(ir(3)); // undo
    expect(ir(9).disabled).toBe(false);
    fireEvent.click(ir(9));
    expect(ir(3).disabled).toBe(true);
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());
    expect(alpha(box).filter((x) => x.endsWith('*'))).toEqual(['s9*']);
    expect(alpha(box)).toContain('s23');
  });

  it('a stale roster: drops from the list below lower the spots needed, and when there is room Confirm Roster adds the held players without any choice', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(within(rowOf(1)).getByRole('button', { name: 'Drop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' })); // the roster list's own drop confirmation
    expect(screen.getByText('Roster is full. Move 1 player to IR to fit your upload.')).toBeTruthy();
    fireEvent.click(within(rowOf(2)).getByRole('button', { name: 'Drop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('There is room for these players now.')).toBeTruthy();
    expect(within(panel()).queryAllByRole('button', { name: /^Move to IR / })).toHaveLength(0);
    fireEvent.click(confirm());
    expect(alpha(box)).toEqual([...ids(3, 22), 's23', 's24']);
  });
});

describe('IR cannot free enough: the established full-roster Add takes over (one held player at a time)', () => {
  it('no eligible player: no IR-only panel; the guided Add shows the established message and Drop choices, and completing it adds the player, then the next', () => {
    const box = mountTeam(teamWorld(), { s5: 'DAY_TO_DAY' });
    importPaste(paste(1, 24));
    expect(noPanel()).toBeNull();
    expect(screen.getByText(FULL)).toBeTruthy();
    expect(within(guidedRegion()).getByText(`Adding ${nameOf(23)}`)).toBeTruthy();
    fireEvent.click(within(within(guidedRegion()).getAllByRole('listitem').find((r) => r.textContent!.includes(nameOf(4)))!).getByRole('button', { name: 'Drop' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Update Roster' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toContain('s23');
    expect(alpha(box)).not.toContain('s4');
    // The next held player gets its own guided Add; Cancel leaves it unadded and clears the held list.
    expect(within(guidedRegion()).getByText(`Adding ${nameOf(24)}`)).toBeTruthy();
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Cancel' }));
    expect(alpha(box)).not.toContain('s24');
    expect(box.state.opponents[0]!.pendingImport).toBeUndefined();
    expect(screen.queryByRole('region', { name: /^Make room on / })).toBeNull();
  });

  it('fewer eligible players or open IR slots than spots needed: the guided Add is used; once IR can cover the rest, the IR-only panel returns', () => {
    let s = teamWorld(22, 2);
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ['s25'] } });
    s = reducer(s, { type: 'opponentRoster', id: 'alpha', action: { type: 'updateEntry', id: 's25', patch: { onIr: true } } });
    const box = mountTeam(s, { ...STATUS, s25: 'OUT' });
    importPaste(paste(1, 24)); // 2 needed; two eligible but only one IR slot open
    expect(noPanel()).toBeNull();
    expect(within(guidedRegion()).getByText(`Adding ${nameOf(23)}`)).toBeTruthy();
    // Move s3 to IR for the first player (the one open IR slot).
    fireEvent.click(within(within(guidedRegion()).getAllByRole('listitem').find((r) => r.textContent!.includes(nameOf(3)))!).getByRole('button', { name: 'Move to IR' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Update Roster' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toEqual(expect.arrayContaining(['s3*', 's25*', 's23']));
    // IR is now full: the second player is added with the guided Add too.
    expect(within(guidedRegion()).getByText(`Adding ${nameOf(24)}`)).toBeTruthy();
    fireEvent.click(within(within(guidedRegion()).getAllByRole('listitem').find((r) => r.textContent!.includes(nameOf(12)))!).getByRole('button', { name: 'Drop' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Update Roster' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Confirm' }));
    expect(alpha(box)).toContain('s24');
    expect(alpha(box)).not.toContain('s12');
    expect(box.state.opponents[0]!.pendingImport).toBeUndefined();
  });

  it('a league with no IR: the guided Add (drops only), never the IR panel', () => {
    mountTeam(teamWorld(22, 0));
    importPaste(paste(1, 23));
    expect(noPanel()).toBeNull();
    expect(screen.getByText(FULL)).toBeTruthy();
  });

  it('My Team: the same guided Add when no one can move to IR', () => {
    const box = mountMine(22, 3, { s5: 'DAY_TO_DAY' });
    importPaste(paste(1, 23));
    expect(noPanel()).toBeNull();
    fireEvent.click(within(within(guidedRegion()).getAllByRole('listitem').find((r) => r.textContent!.includes(nameOf(2)))!).getByRole('button', { name: 'Drop' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Update Roster' }));
    fireEvent.click(within(guidedRegion()).getByRole('button', { name: 'Confirm' }));
    // My Team keeps its dated roster timeline: the drop and the add are one dated transaction (today), as in every guided Add.
    const ops = box.state.txLog.txs.flatMap((t) => t.ops.map((o) => `${o.kind} ${o.playerId}`));
    expect(ops).toEqual(['drop s2', 'add s23']);
  });
});

describe('Opponent Team: other behavior', () => {
  it('duplicates: a name pasted twice counts once, and a second upload that also does not fit joins the same held list without repeats', () => {
    mountTeam(teamWorld());
    importPaste(`${paste(1, 23)}\n${nameOf(23)}`);
    expect(screen.getByRole('heading', { name: 'Your roster is full. 1 player from your upload couldn’t be added.' })).toBeTruthy();
    importPaste(`${nameOf(23)}\n${nameOf(24)}`);
    expect(screen.getByRole('heading', { name: 'Your roster is full. 2 players from your upload couldn’t be added.' })).toBeTruthy();
  });

  it('team isolation: completing the upload changes only this team (My Team and the other team are the same objects)', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    const before = { roster: box.state.roster, events: box.state.rosterEvents, log: box.state.txLog, beta: box.state.opponents[1], matchup: box.state.matchup };
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(confirm());
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.events);
    expect(box.state.txLog).toBe(before.log);
    expect(box.state.opponents[1]).toBe(before.beta);
    expect(box.state.matchup).toBe(before.matchup);
  });

  it('the held players belong to their team: switching to another team does not show the panel', () => {
    mountTeam(teamWorld());
    importPaste(paste(1, 24));
    expect(panel()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(noPanel()).toBeNull();
  });

  it('a held player another team takes in the meantime falls away', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    act(() => box.dispatch({ type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['s24'] } }));
    expect(screen.getByRole('heading', { name: 'Your roster is full. 1 player from your upload couldn’t be added.' })).toBeTruthy();
    fireEvent.click(ir(3));
    fireEvent.click(confirm());
    expect(alpha(box)).toContain('s23');
    expect(alpha(box)).not.toContain('s24');
    expect(box.state.opponents.find((t) => t.id === 'beta')!.roster.map((e) => e.playerId)).toEqual(['s24']); // never on two teams
  });
});

describe('ordinary uploads are unchanged', () => {
  it('an upload that fits adds everyone at once with no panel and no transaction', () => {
    const box = mountMine();
    importPaste(paste(1, 20));
    expect(mine(box)).toEqual(ids(1, 20));
    expect(box.state.txLog.txs).toHaveLength(0);
    expect(noPanel()).toBeNull();
    expect(screen.queryByRole('region', { name: /^Make room on / })).toBeNull();
  });
  it('a blank roster size (league not set up) is no limit: everyone is added', () => {
    const box = mountMine(NaN, NaN);
    importPaste(paste(1, 26));
    expect(mine(box)).toHaveLength(26);
    expect(noPanel()).toBeNull();
  });
});

describe('the held upload is saved per team: it survives leaving the page and reloading', () => {
  it('My Team: leaving the page and coming back keeps the held players and the choice, and the upload then completes', () => {
    const box: Partial<HarnessBox> = {};
    const tree = (show: boolean) => <Host espn={STATUS} initial={{ ...initialState(), league: league(22, 3) }} box={box} extra={SQUAD} show={show}><RosterView /></Host>;
    const { rerender } = render(tree(true));
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    rerender(tree(false)); // another page
    expect(noPanel()).toBeNull();
    rerender(tree(true));
    expect(screen.getByRole('heading', { name: 'Your roster is full. 2 players from your upload couldn’t be added.' })).toBeTruthy();
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(ir(9));
    fireEvent.click(confirm());
    expect(mine(box as HarnessBox)).toHaveLength(24);
    expect(box.state!.pendingImport).toBeUndefined();
  });

  it('a reload restores each team’s own held upload (My Team’s and an Opponent Team’s are separate)', () => {
    const first = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(9));
    act(() => first.dispatch({ type: 'setPendingImport', value: { ids: ['d'], picks: {} } })); // My Team has its own, different one
    const saved = serialize(first.state);
    cleanup();
    const loaded = deserialize(saved).state;
    expect(loaded.pendingImport).toEqual({ ids: ['d'], picks: {} });
    expect(loaded.opponents.find((t) => t.id === 'alpha')!.pendingImport).toEqual({ ids: ['s23', 's24'], picks: { s9: 'ir' } });
    expect(loaded.opponents.find((t) => t.id === 'beta')!.pendingImport).toBeUndefined();
    mountTeam(loaded);
    expect(screen.getByRole('heading', { name: 'Your roster is full. 2 players from your upload couldn’t be added.' })).toBeTruthy();
    expect(ir(9).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(noPanel()).toBeNull();
  });

  it('resuming revalidates eligibility: a player set Healthy since loses the saved IR choice, and the spots needed rise again', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: 2 roster spots will be freed.')).toBeTruthy();
    act(() => box.dispatch({ type: 'setInjuryOverrides', overrides: { 'nhl-102': 'ACTIVE' } })); // s3 is now Healthy (manual): IR can no longer free 2, the guided Add takes over
    expect(noPanel()).toBeNull();
    expect(screen.getByText(FULL)).toBeTruthy();
  });

  it('no duplicate additions: a held player added another way meanwhile leaves the list and is not added again', () => {
    const box = mountMine();
    importPaste(paste(1, 24));
    act(() => box.dispatch({ type: 'removePlayer', id: 's1' }));
    act(() => box.dispatch({ type: 'addPlayers', source: 'import', ids: ['s24'] }));
    expect(screen.getByRole('heading', { name: 'Your roster is full. 1 player from your upload couldn’t be added.' })).toBeTruthy();
    expect(box.state.pendingImport!.ids).toEqual(['s23', 's24']); // the saved list is not rewritten behind the user's back…
    fireEvent.click(ir(3));
    fireEvent.click(confirm());
    expect(mine(box).filter((x) => x === 's24')).toHaveLength(1); // …and s24 is never added twice
    expect(mine(box)).toContain('s23');
    expect(box.state.pendingImport).toBeUndefined();
  });

  it('deleting a team deletes its held upload with it', () => {
    let s = teamWorld();
    s = reducer(s, { type: 'setPendingImport', team: 'alpha', value: { ids: ['s1'], picks: {} } });
    s = reducer(s, { type: 'opponentDelete', id: 'alpha' });
    expect(serialize(s)).not.toContain('pendingImport');
  });
});
