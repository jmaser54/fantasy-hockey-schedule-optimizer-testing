// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, OPPONENT_TEAMS_MAX, reducer, serialize, type AppState } from '../state/appState.ts';
import { selectTeam } from './teamsTestUtil.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { TeamsView } from './Teams.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));

afterEach(cleanup);

/** `espn`: reported injury statuses (fantasy IR needs an explicit designation; injuryIrEligibility.test.ts covers the rule). */
function mount(initial: AppState = seeded(), show = true, espn: Record<string, string> = {}) {
  const box: Partial<HarnessBox> = {};
  const ui = (visible: boolean) => <Host espn={espn} initial={initial} box={box} show={visible}><TeamsView /></Host>;
  const r = render(ui(show));
  return { box: box as HarnessBox, rerender: (visible: boolean) => r.rerender(ui(visible)) };
}
/** Adding happens behind the Add Team button; a new team is selected at once and shows its roster. */
const createTeam = (name: string) => {
  if (!screen.queryByLabelText('New team')) fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
  fireEvent.change(screen.getByLabelText('New team'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
};
const searchAdd = (name: string) => {
  const openTools = screen.queryByRole('button', { name: /Add Players/ });
  if (openTools && !screen.queryByPlaceholderText('Add a player by name…')) fireEvent.click(openTools); // a roster that already has players folds its tools
  const search = screen.getByPlaceholderText('Add a player by name…');
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: 'Enter' });
};
const rowNames = () => [...document.querySelectorAll('.rrow .r-name-text')].map((r) => r.textContent!.replace(/[A-Z]{3}$/, '').trim());
const selector = () => screen.getByLabelText('Team') as HTMLSelectElement;
/** The saved Opponent Teams in the selector as [name, player count] (My Team is the first entry, listed separately). */
const overview = () => [...selector().options].slice(1).map((o) => { const m = /^(.*) \((\d+) players?\)$/.exec(o.text)!; return [m[1], m[2]]; });
/** The selected Opponent Team's name (null while My Team is selected). */
const openName = () => (selector().selectedIndex === 0 ? null : (/^(.*) \(\d+ players?\)$/.exec(selector().selectedOptions[0]!.text)![1] as string));
const pickTeam = (name: string) => selectTeam(name);
const startRename = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Rename Team' }));
  const field = screen.getByLabelText('Team Name') as HTMLInputElement;
  fireEvent.change(field, { target: { value: name } });
  return field;
};

describe('Unified Teams page: My Team and the saved Opponent Teams in one selector (2026-12-22)', () => {
  it('starts on My Team with an explanation and an Add Team button; creating a team selects it and shows its (empty) roster', () => {
    const { box } = mount();
    expect(screen.getByRole('region', { name: 'Teams' })).toBeTruthy();
    expect(openName()).toBeNull();
    expect(screen.getByText(/Add the other teams in your league/)).toBeTruthy();
    expect(screen.queryByText(/Coming soon/)).toBeNull();
    expect(screen.queryByLabelText('New team')).toBeNull(); // the form opens only on request
    createTeam("Dave's  Dynamos & Co. (A-team)!");
    expect(box.state.opponents.map((t) => t.name)).toEqual(["Dave's Dynamos & Co. (A-team)!"]);
    expect(openName()).toBe("Dave's Dynamos & Co. (A-team)!");
    expect(screen.getByRole('region', { name: "Dave's Dynamos & Co. (A-team)! roster" })).toBeTruthy();
    expect(screen.queryByLabelText('New team')).toBeNull();
    expect(screen.queryByText(/Add the other teams in your league/)).toBeNull();
  });
  it('entering the page opens My Team (first in the selector) and lists every saved team with its player count', () => {
    let s = seeded();
    s = reducer(s, { type: 'opponentCreate', id: 'a', name: 'Alpha' });
    s = reducer(s, { type: 'opponentCreate', id: 'b', name: 'Beta' });
    s = reducer(s, { type: 'opponentRoster', id: 'b', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
    mount(s);
    expect(screen.getByRole('region', { name: 'Teams' })).toBeTruthy();
    expect([...selector().options][0]!.text).toMatch(/^My Team \(\d+ players?\)$/);
    expect(overview()).toEqual([['Alpha', '0'], ['Beta', '2']]);
    expect(openName()).toBeNull();
    expect(screen.queryByRole('region', { name: /roster$/ })).toBeNull(); // no opponent roster is open
    expect(screen.getByLabelText('Team Name')).toBeTruthy(); // My Team's own name field
    expect(document.querySelectorAll('.rrow').length).toBeGreaterThan(0); // My Team's roster is what shows
    expect(screen.queryByRole('button', { name: 'Rename Team' })).toBeNull(); // My Team has no Rename or Delete
    expect(screen.queryByRole('button', { name: 'Delete Team' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Team' })).toBeTruthy();
  });
  it('selecting a team shows only its roster; switching back shows My Team again, and the other teams stay as they were', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    createTeam('Beta');
    searchAdd('Yuri');
    expect(overview()).toEqual([['Alpha', '1'], ['Beta', '1']]);
    pickTeam('Alpha');
    expect(openName()).toBe('Alpha');
    expect(screen.getAllByRole('region', { name: /roster$/ })).toHaveLength(1);
    expect(rowNames()).toEqual(['Xavier Xu']);
    expect(screen.queryByLabelText('Team Name')).toBeNull(); // the name field belongs to My Team
    pickTeam('My Team');
    expect(openName()).toBeNull();
    expect(rowNames().length).toBe(box.state.roster.length);
    expect(rowNames()).not.toContain('Xavier Xu');
    expect(overview()).toEqual([['Alpha', '1'], ['Beta', '1']]);
  });
  it('an open Opponent Team shows its name in the selector with Rename and Delete beside it; the roster follows directly', () => {
    mount();
    createTeam('A Very Long Opponent Team Name Here, OK');
    searchAdd('Xavier');
    const panel = screen.getByRole('region', { name: 'Teams' });
    const head = panel.querySelector<HTMLElement>('.panel-head')!;
    expect(within(head).getByLabelText('Team')).toBeTruthy();
    expect(openName()).toBe('A Very Long Opponent Team Name Here, OK');
    expect(within(head).getByRole('button', { name: 'Rename Team' })).toBeTruthy();
    expect(within(head).getByRole('button', { name: 'Delete Team' })).toBeTruthy();
    expect(panel.querySelector('.panel-body')).toBeNull();
    expect(panel.nextElementSibling).toBe(screen.getByRole('region', { name: 'A Very Long Opponent Team Name Here, OK roster' }));
  });
  it('an Opponent Team roster has no stars, so its footer leaves out the star sentence but keeps the IR note (visual audit 2026-12-18)', () => {
    mount();
    createTeam('Ryan');
    searchAdd('Xavier');
    expect(document.querySelector('.rrow .star')).toBeNull();
    expect(screen.queryByText(/Starred players get priority/)).toBeNull();
    expect(screen.getByText('IR players don’t count toward the roster limit.')).toBeTruthy();
  });
  it('Add Team opens the form in place; Cancel and Escape close it without creating anything', () => {
    const { box } = mount();
    createTeam('Alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
    fireEvent.change(screen.getByLabelText('New team'), { target: { value: 'Beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('New team')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
    expect((screen.getByLabelText('New team') as HTMLInputElement).value).toBe('');
    fireEvent.keyDown(screen.getByLabelText('New team'), { key: 'Escape' });
    expect(screen.queryByLabelText('New team')).toBeNull();
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha']);
    expect(overview()).toEqual([['Alpha', '0']]);
  });
  it('refuses an empty name and a repeated name with a message; nothing is created', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('   ');
    expect(screen.getByRole('alert').textContent).toBe('Enter a team name.');
    createTeam('ALPHA');
    expect(screen.getByRole('alert').textContent).toContain('already exists');
    createTeam('My Team');
    expect(screen.getByRole('alert').textContent).toContain('already exists'); // My Team's own displayed name
    expect(box.state.opponents).toHaveLength(1);
  });
  it('rename: Save and Enter commit; Cancel and Escape discard the draft; leaving the field saves nothing', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    const names = () => box.state.opponents.map((t) => t.name);
    // Cancel button
    startRename('Gamma');
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(names()).toEqual(['Alpha', 'Beta']);
    expect(screen.queryByLabelText('Team Name')).toBeNull();
    expect(openName()).toBe('Beta');
    // Escape
    fireEvent.keyDown(startRename('Gamma'), { key: 'Escape' });
    expect(names()).toEqual(['Alpha', 'Beta']);
    expect(screen.queryByLabelText('Team Name')).toBeNull();
    // blur does not save, and the form stays open
    const field = startRename('Gamma');
    fireEvent.blur(field);
    expect(names()).toEqual(['Alpha', 'Beta']);
    expect(screen.getByLabelText('Team Name')).toBe(field);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // a fresh rename starts from the saved name, not the discarded draft
    fireEvent.click(screen.getByRole('button', { name: 'Rename Team' }));
    expect((screen.getByLabelText('Team Name') as HTMLInputElement).value).toBe('Beta');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Save
    startRename('Beta: The Sequel!');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(names()).toEqual(['Alpha', 'Beta: The Sequel!']);
    expect(openName()).toBe('Beta: The Sequel!');
    // Enter (form submit)
    fireEvent.submit(startRename('Gamma').form!);
    expect(names()).toEqual(['Alpha', 'Gamma']);
    expect(screen.queryByLabelText('Team Name')).toBeNull();
  });
  it('a clashing rename is refused with a message, keeps the saved name and leaves the field open', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    startRename('alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta']);
    expect(box.toast).toHaveBeenCalledWith(expect.stringContaining('already exists'));
    expect((screen.getByLabelText('Team Name') as HTMLInputElement).value).toBe('alpha');
  });
  it('adds and removes players on the open team; the rows are the same compact rows as My Team', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    searchAdd('Yuri');
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(rowNames()).toEqual(['Xavier Xu', 'Yuri Young']);
    expect(overview()).toEqual([['Alpha', '2']]);
    fireEvent.click(within(document.querySelectorAll<HTMLElement>('.rrow')[0]!).getByRole('button', { name: 'Drop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' })); // a drop is confirmed, like My Team's (2026-12-16)
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['y']);
    expect(rowNames()).toEqual(['Yuri Young']);
  });
  it('a roster edit reaches that team alone: My Team, the other team and the Matchup Planner pool are the same objects afterwards', () => {
    const { box } = mount(seeded(), true, { z: 'OUT' });
    createTeam('Alpha');
    createTeam('Beta');
    const before = { roster: box.state.roster, events: box.state.rosterEvents, manual: box.state.manual, matchup: box.state.matchup, scenario: box.state.scenario, alpha: box.state.opponents[0] };
    searchAdd('Zane');
    fireEvent.click(within(document.querySelector<HTMLElement>('.rrow')!).getByRole('button', { name: 'Move to IR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(box.state.opponents[1]!.roster).toEqual([{ playerId: 'z', onIr: true }]);
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.events);
    expect(box.state.manual).toBe(before.manual);
    expect(box.state.matchup).toBe(before.matchup);
    expect(box.state.scenario).toBe(before.scenario);
    expect(box.state.opponents[0]).toBe(before.alpha);
  });
  it('refuses a player who is already on My Team or another Opponent Team, saying which', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    searchAdd('Zane'); // Beta
    pickTeam('Alpha');
    searchAdd('Zane');
    expect(box.toast).toHaveBeenLastCalledWith('Zane Zed is already on Beta');
    searchAdd('Aaron'); // on My Team (seeded)
    expect(box.toast).toHaveBeenLastCalledWith('Aaron Able is already on My Team');
    expect(box.state.opponents[0]!.roster).toEqual([]);
    expect(box.state.opponents[1]!.roster.map((e) => e.playerId)).toEqual(['z']);
  });
  it('an import that finds players already on another team says how many, in one line, and adds none of them (2026-12-22)', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    searchAdd('Zane'); // Beta
    pickTeam('Alpha');
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: 'Zane Zed\nAaron Able' } }); // one on Beta, one on My Team
    fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
    expect(screen.getByText(/2 players already on another team’s roster/)).toBeTruthy();
    expect(box.state.opponents[0]!.roster).toEqual([]);
    expect(screen.queryByText(/already on this team’s roster/)).toBeNull();
  });
  it('the My Team name field shows "My Team" as a gray placeholder over an empty field, like the Add Team field (2026-12-22)', () => {
    const { box } = mount();
    const field = screen.getByLabelText('Team Name') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('My Team');
    fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
    expect((screen.getByLabelText('New team') as HTMLInputElement).placeholder).toBe('Team Name');
    // The placeholder keeps the browser's gray (no override to the text color).
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).not.toMatch(/\.team-name input::placeholder/);
    // Typing a name saves it as before.
    fireEvent.change(field, { target: { value: 'The Mighty' } });
    fireEvent.blur(field);
    expect(box.state.teamName).toBe('The Mighty');
  });
  it('deleting asks first: Cancel changes nothing, Delete removes only that team, keeps My Team and the others, and selects My Team again', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    createTeam('Beta');
    searchAdd('Yuri');
    pickTeam('Alpha');
    const mine = box.state.roster;
    fireEvent.click(screen.getByRole('button', { name: 'Delete Team' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Alpha' });
    expect(dialog.textContent).toContain('Delete Alpha and its 1 player?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(openName()).toBe('Alpha');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Team' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Beta']);
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['y']);
    expect(box.state.roster).toBe(mine);
    expect(openName()).toBeNull();
    expect(overview()).toEqual([['Beta', '1']]);
    expect(rowNames()).not.toContain('Yuri Young'); // My Team's roster shows
  });
  it('teams and rosters are still there after leaving the page and coming back (on My Team), and after a reload of the saved data', () => {
    const { box, rerender } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    rerender(false);
    expect(screen.queryByLabelText('Team')).toBeNull();
    rerender(true);
    expect(openName()).toBeNull(); // no Opponent Team is reopened automatically
    expect(overview()).toEqual([['Alpha', '1']]);
    pickTeam('Alpha');
    expect(rowNames()).toEqual(['Xavier Xu']);
    cleanup();
    mount(deserialize(serialize(box.state)).state); // a reload: the saved state is read back
    expect(overview()).toEqual([['Alpha', '1']]);
    pickTeam('Alpha');
    expect(rowNames()).toEqual(['Xavier Xu']);
  });
  it('at the team limit Add Team is hidden and the limit note shows', () => {
    let s = seeded();
    for (let i = 0; i < OPPONENT_TEAMS_MAX; i++) s = reducer(s, { type: 'opponentCreate', id: `t${i}`, name: `Team ${i}` });
    mount(s);
    expect(overview()).toHaveLength(OPPONENT_TEAMS_MAX);
    expect(screen.queryByRole('button', { name: 'Add Team' })).toBeNull();
    expect(screen.getByText(`You can keep up to ${OPPONENT_TEAMS_MAX} Opponent Teams.`)).toBeTruthy();
  });
  it('nothing dispatched from a team page can reach the user’s roster, lineups or Trade Lab draft', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    const roster = box.state.roster;
    act(() => document.querySelector<HTMLElement>('.rrow .name-link')?.click());
    expect(box.state.roster).toBe(roster);
    expect(box.state.scenario).toEqual({ drops: [], adds: [] });
  });
  it('editing My Team from the unified page reaches My Team alone, and renaming it never touches an Opponent Team', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    pickTeam('My Team');
    const alpha = box.state.opponents[0];
    const mineBefore = box.state.roster.length;
    searchAdd('Yuri');
    expect(box.state.roster.length).toBe(mineBefore + 1);
    expect(box.state.opponents[0]).toBe(alpha);
    const field = screen.getByLabelText('Team Name') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'The Mighty' } });
    fireEvent.blur(field);
    expect(box.state.teamName).toBe('The Mighty');
    expect(box.state.opponents[0]).toBe(alpha);
    expect([...selector().options][0]!.text).toBe('The Mighty (My Team, 5 players)');
    // an opponent cannot take a player My Team has, and My Team's own name is taken for an opponent
    pickTeam('Alpha');
    searchAdd('Yuri');
    expect(box.toast).toHaveBeenLastCalledWith('Yuri Young is already on The Mighty');
    expect(box.state.opponents[0]).toBe(alpha);
  });
  it('deleting an Opponent Team keeps the page on My Team and leaves My Team’s roster and name unchanged', () => {
    const { box } = mount();
    createTeam('Alpha');
    const mine = [box.state.roster, box.state.rosterEvents, box.state.teamName];
    fireEvent.click(screen.getByRole('button', { name: 'Delete Team' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(box.state.opponents).toEqual([]);
    expect(openName()).toBeNull();
    expect([box.state.roster, box.state.rosterEvents, box.state.teamName]).toEqual(mine);
  });
});
