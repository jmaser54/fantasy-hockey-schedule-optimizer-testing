// @vitest-environment jsdom
/**
 * Bulk roster upload (owner request 2026-12-21), My Team and persistent Opponent Teams: an upload that does not all fit adds NOBODY. Every recognized player is staged as a pending addition and ONE
 * panel resolves the whole roster: the user picks several Drops and / or Move to IR (only for eligible players while IR slots are open), and one Confirm Roster commits drops, IR moves and every
 * addition atomically. Cancel discards the whole staged upload.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { Host, league as harnessLeague, type HarnessBox } from './simHarness.tsx';
import { OpponentTeamsView } from './Teams.tsx';
import { RosterView } from './Roster.tsx';
import type { Player } from '../domain/types.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';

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
/** A full 22-player roster already saved on Alpha (the rest of the world as teamWorld). */
function fullTeamWorld(rosterSize = 22, irSlots = 3): AppState {
  return reducer(teamWorld(rosterSize, irSlots), { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ids(1, 22) } });
}
function mountTeam(initial: AppState, status = STATUS) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={status} initial={initial} box={box} extra={SQUAD}><OpponentTeamsView /></Host>);
  fireEvent.click(screen.getByRole('button', { name: /^Alpha, \d+ players?$/ }));
  return box as HarnessBox;
}
function mountMine(rosterSize = 22, irSlots = 3, status = STATUS, seeded = true) {
  const box: Partial<HarnessBox> = {};
  const base = { ...initialState(), league: league(rosterSize, irSlots) };
  render(<Host espn={status} initial={seeded ? reducer(base, { type: 'addPlayers', source: 'import', ids: ids(1, 22) }) : base} box={box} extra={SQUAD}><RosterView /></Host>);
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
const ids = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.id);
const mine = (box: HarnessBox) => entriesOn(box.state.roster, box.state.rosterEvents, easternToday()).map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const panel = () => screen.getByRole('region', { name: 'Make room for your roster upload' });
const noPanel = () => screen.queryByRole('region', { name: 'Make room for your roster upload' });
const confirm = () => within(panel()).getByRole('button', { name: 'Confirm Roster' }) as HTMLButtonElement;
const ir = (n: number) => within(panel()).getByRole('button', { name: `Move to IR ${nameOf(n)}` }) as HTMLButtonElement;
const drop = (n: number) => within(panel()).getByRole('button', { name: `Drop ${nameOf(n)}` }) as HTMLButtonElement;

const active = (xs: string[]) => xs.filter((x) => !x.endsWith('*'));
const onIr = (xs: string[]) => xs.filter((x) => x.endsWith('*')).sort();

describe.each([
  ['Opponent Team', (n?: number, i?: number) => mountTeam(fullTeamWorld(n, i)), alpha],
  ['My Team', (n?: number, i?: number) => mountMine(n, i), mine],
] as const)('%s: 2 players uploaded into a full 22-player roster, 2 of the 22 IR-eligible', (_label, mount, roster) => {
  it('stages every incoming player, adds nobody, and shows one place to resolve the roster: Drop for everyone, Move to IR only for eligible players, nothing preselected', () => {
    const box = mount();
    importPaste(paste(1, 24));
    expect(roster(box)).toEqual(ids(1, 22)); // nothing added
    expect(screen.getByRole('heading', { name: '2 players to add · 22 on roster · free 2 roster spots' })).toBeTruthy();
    const incoming = within(screen.getByRole('list', { name: 'Players to add' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(incoming).toEqual([`NEW ${nameOf(23)}✕`, `NEW ${nameOf(24)}✕`]);
    expect(screen.getByText('Free 2 roster spots more: drop or move players to IR.')).toBeTruthy();
    expect(within(panel()).getAllByRole('button', { name: /^Drop / })).toHaveLength(22);
    expect(within(panel()).getAllByRole('button', { name: /^Move to IR / }).map((b) => b.getAttribute('aria-label'))).toEqual([`Move to IR ${nameOf(3)}`, `Move to IR ${nameOf(9)}`]);
    expect(within(panel()).queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(confirm().disabled).toBe(true);
  });

  it('two IR moves resolve it: one Confirm Roster commits both moves and both additions together', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    expect(screen.getByText('Free 1 roster spot more: drop or move players to IR.')).toBeTruthy();
    expect(confirm().disabled).toBe(true);
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: the roster will be 22 of 22 active · IR 2 of 3.')).toBeTruthy();
    expect(roster(box)).toEqual(ids(1, 22)); // still nothing written before Confirm
    fireEvent.click(confirm());
    const after = roster(box);
    expect(onIr(after)).toEqual(['s3*', 's9*']);
    expect(active(after)).toHaveLength(22);
    expect(after).toEqual(expect.arrayContaining(['s23', 's24']));
    expect(noPanel()).toBeNull();
  });

  it('two drops resolve it, even when IR could have been used (nobody is chosen for the user)', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(drop(1));
    fireEvent.click(drop(2));
    fireEvent.click(confirm());
    expect(roster(box)).toEqual([...ids(3, 22), 's23', 's24']);
    expect(box.state.pendingImport).toBeUndefined();
  });

  it('a mixed resolution: one IR move and one drop together', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(9));
    fireEvent.click(drop(1));
    fireEvent.click(confirm());
    const after = roster(box);
    expect(onIr(after)).toEqual(['s9*']);
    expect(after).not.toContain('s1');
    expect(active(after)).toHaveLength(22);
    expect(after).toEqual(expect.arrayContaining(['s23', 's24']));
  });

  it('selections stop at the spots needed; a choice can be undone or switched between Drop and Move to IR', () => {
    mount();
    importPaste(paste(1, 24));
    fireEvent.click(drop(1));
    fireEvent.click(ir(3));
    expect(drop(2).disabled).toBe(true); // two chosen: no more
    expect(ir(9).disabled).toBe(true);
    fireEvent.click(ir(3)); // undo
    expect(drop(2).disabled).toBe(false);
    fireEvent.click(drop(3)); // s3 as a drop
    fireEvent.click(ir(3)); // switch s3 from Drop to IR
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    expect(drop(3).getAttribute('aria-pressed')).toBe('false');
    expect(confirm().disabled).toBe(false);
  });

  it('insufficient IR capacity: only open IR slots can be used; the rest must be drops', () => {
    const box = mount(22, 1); // one IR slot, two eligible players
    importPaste(paste(1, 24));
    expect(screen.getByText('IR: 0 of 1 used, 1 open')).toBeTruthy();
    fireEvent.click(ir(3));
    expect(ir(9).disabled).toBe(true); // no IR slot left
    expect(ir(9).title).toBe('No IR slot left');
    expect(confirm().disabled).toBe(true);
    fireEvent.click(drop(1));
    fireEvent.click(confirm());
    expect(onIr(roster(box))).toEqual(['s3*']);
    expect(roster(box)).toHaveLength(23);
  });

  it('a league with no IR offers drops only', () => {
    const box = mount(22, 0);
    importPaste(paste(1, 24));
    expect(within(panel()).queryAllByRole('button', { name: /^Move to IR / })).toHaveLength(0);
    fireEvent.click(drop(1));
    fireEvent.click(drop(2));
    fireEvent.click(confirm());
    expect(active(roster(box))).toHaveLength(22);
    expect(onIr(roster(box))).toEqual([]);
  });

  it('Confirm stays disabled and commits nothing while the planner refuses the whole transaction', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    expect(confirm().disabled).toBe(false);
    act(() => box.dispatch({ type: 'setLeague', league: league(22, 1) })); // the league now has one IR slot: two IR moves are no longer allowed
    expect(confirm().disabled).toBe(true);
    fireEvent.click(confirm());
    expect(roster(box)).toEqual(ids(1, 22));
  });

  it('Cancel asks first; Keep keeps everything; Discard drops the whole staged upload and leaves the saved roster untouched', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(ir(3));
    const before = roster(box);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Keep' }));
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Discard' }));
    expect(roster(box)).toEqual(before);
    expect(box.state.pendingImport).toBeUndefined();
    expect(box.state.opponents.every((t) => !t.pendingImport)).toBe(true);
    expect(box.state.txLog.txs).toHaveLength(0);
    expect(noPanel()).toBeNull();
  });

  it('an incoming player can be removed with its ✕, which lowers the spots needed', () => {
    const box = mount();
    importPaste(paste(1, 24));
    fireEvent.click(screen.getByRole('button', { name: `Don’t add ${nameOf(24)}` }));
    expect(screen.getByRole('heading', { name: '1 player to add · 22 on roster · free 1 roster spot' })).toBeTruthy();
    fireEvent.click(ir(3));
    fireEvent.click(confirm());
    expect(roster(box)).toEqual(expect.arrayContaining(['s23']));
    expect(roster(box)).not.toContain('s24');
  });

  it('a second upload that also does not fit joins the same staged list without repeats, and an upload with room while staged is staged too', () => {
    mount();
    importPaste(paste(23, 24));
    importPaste(paste(24, 25));
    expect(within(screen.getByRole('list', { name: 'Players to add' })).getAllByRole('listitem')).toHaveLength(3);
  });
});

describe('Opponent Team: other behavior', () => {
  it('team isolation: completing the upload changes only this team (My Team and the other team are the same objects)', () => {
    const box = mountTeam(fullTeamWorld());
    const { roster: mineBefore } = box.state;
    const betaBefore = box.state.opponents.find((t) => t.id === 'beta')!;
    importPaste(paste(23, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    fireEvent.click(confirm());
    expect(alpha(box)).toHaveLength(24);
    expect(box.state.roster).toBe(mineBefore);
    expect(box.state.opponents.find((t) => t.id === 'beta')).toBe(betaBefore);
  });

  it('the staged players belong to their team: switching to another team does not show the panel', () => {
    mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    expect(panel()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(noPanel()).toBeNull();
  });

  it('a staged player another team takes in the meantime falls away', () => {
    const box = mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    act(() => box.dispatch({ type: 'opponentRoster', id: 'beta', action: { type: 'addPlayers', source: 'import', ids: ['s24'] } }));
    expect(screen.getByRole('heading', { name: '1 player to add · 22 on roster · free 1 roster spot' })).toBeTruthy();
    fireEvent.click(ir(3));
    fireEvent.click(confirm());
    expect(alpha(box)).toContain('s23');
    expect(alpha(box)).not.toContain('s24');
    expect(box.state.opponents.find((t) => t.id === 'beta')!.roster.map((e) => e.playerId)).toEqual(['s24']); // never on two teams
  });
});

describe('ordinary uploads are unchanged', () => {
  it('an upload that fits adds everyone at once with no panel and no transaction', () => {
    const box = mountMine(22, 3, STATUS, false);
    importPaste(paste(1, 20));
    expect(mine(box)).toEqual(ids(1, 20));
    expect(box.state.txLog.txs).toHaveLength(0);
    expect(noPanel()).toBeNull();
  });
  it('an upload that exactly fills the roster adds everyone', () => {
    const box = mountMine(22, 3, STATUS, false);
    importPaste(paste(1, 22));
    expect(mine(box)).toEqual(ids(1, 22));
    expect(noPanel()).toBeNull();
  });
  it('an upload of 24 into an empty 22-player roster adds nobody until two incoming players are removed', () => {
    const box = mountMine(22, 3, STATUS, false);
    importPaste(paste(1, 24));
    expect(mine(box)).toEqual([]);
    expect(screen.getByRole('heading', { name: '24 players to add · 0 on roster · free 2 roster spots' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Don’t add ${nameOf(24)}` }));
    fireEvent.click(screen.getByRole('button', { name: `Don’t add ${nameOf(23)}` }));
    fireEvent.click(confirm());
    expect(mine(box)).toEqual(ids(1, 22));
  });
  it('a blank roster size (league not set up) is no limit: everyone is added', () => {
    const box = mountMine(NaN, NaN, STATUS, false);
    importPaste(paste(1, 26));
    expect(mine(box)).toHaveLength(26);
    expect(noPanel()).toBeNull();
  });
});

describe('the staged upload is saved per team: it survives leaving the page and reloading', () => {
  it('My Team: leaving the page and coming back keeps the staged players and the choices, and the upload then completes', () => {
    const box: Partial<HarnessBox> = {};
    const start = reducer({ ...initialState(), league: league(22, 3) }, { type: 'addPlayers', source: 'import', ids: ids(1, 22) });
    const tree = (show: boolean) => <Host espn={STATUS} initial={start} box={box} extra={SQUAD} show={show}><RosterView /></Host>;
    const { rerender } = render(tree(true));
    importPaste(paste(23, 24));
    fireEvent.click(ir(3));
    rerender(tree(false)); // another page
    expect(noPanel()).toBeNull();
    rerender(tree(true));
    expect(screen.getByRole('heading', { name: '2 players to add · 22 on roster · free 2 roster spots' })).toBeTruthy();
    expect(ir(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(ir(9));
    fireEvent.click(confirm());
    expect(mine(box as HarnessBox)).toHaveLength(24);
    expect(box.state!.pendingImport).toBeUndefined();
  });

  it('a reload restores each team’s own staged upload (My Team’s and an Opponent Team’s are separate)', () => {
    const first = mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    fireEvent.click(ir(9));
    act(() => first.dispatch({ type: 'setPendingImport', value: { ids: ['d'], picks: {} } })); // My Team has its own, different one
    const saved = serialize(first.state);
    cleanup();
    const loaded = deserialize(saved).state;
    expect(loaded.pendingImport).toEqual({ ids: ['d'], picks: {} });
    expect(loaded.opponents.find((t) => t.id === 'alpha')!.pendingImport).toEqual({ ids: ['s23', 's24'], picks: { s9: 'ir' } });
    expect(loaded.opponents.find((t) => t.id === 'beta')!.pendingImport).toBeUndefined();
    mountTeam(loaded);
    expect(ir(9).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'All Teams' }));
    fireEvent.click(screen.getByRole('button', { name: /^Beta, \d+ players?$/ }));
    expect(noPanel()).toBeNull();
  });

  it('resuming revalidates eligibility: a player set Healthy since loses the saved IR choice, and the spots needed rise again', () => {
    const box = mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    fireEvent.click(ir(3));
    fireEvent.click(ir(9));
    expect(screen.getByText('Ready: the roster will be 22 of 22 active · IR 2 of 3.')).toBeTruthy();
    act(() => box.dispatch({ type: 'setInjuryOverrides', overrides: { 'nhl-102': 'ACTIVE' } })); // s3 is now Healthy (manual)
    expect(within(panel()).queryByRole('button', { name: `Move to IR ${nameOf(3)}` })).toBeNull();
    expect(screen.getByText('Free 1 roster spot more: drop or move players to IR.')).toBeTruthy();
    expect(confirm().disabled).toBe(true);
  });

  it('no duplicate additions: a staged player added another way meanwhile leaves the list and is not added again', () => {
    const box = mountMine();
    importPaste(paste(23, 24));
    act(() => box.dispatch({ type: 'removePlayer', id: 's1' }));
    act(() => box.dispatch({ type: 'addPlayers', source: 'import', ids: ['s24'] }));
    expect(box.state.pendingImport!.ids).toEqual(['s23', 's24']); // the saved list is not rewritten behind the user's back…
    expect(screen.getByRole('heading', { name: '1 player to add · 22 on roster · free 1 roster spot' })).toBeTruthy();
    fireEvent.click(ir(3));
    fireEvent.click(confirm());
    expect(mine(box).filter((x) => x === 's24')).toHaveLength(1); // …and s24 is never added twice
    expect(mine(box)).toContain('s23');
    expect(box.state.pendingImport).toBeUndefined();
  });

  it('deleting a team deletes its staged upload with it', () => {
    let s = teamWorld();
    s = reducer(s, { type: 'setPendingImport', team: 'alpha', value: { ids: ['s1'], picks: {} } });
    s = reducer(s, { type: 'opponentDelete', id: 'alpha' });
    expect(serialize(s)).not.toContain('pendingImport');
  });
});
