// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, serialize, type AppState } from '../state/appState.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { OpponentTeamsView } from './Teams.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));

afterEach(cleanup);

/** `espn`: reported injury statuses (fantasy IR needs an explicit designation; injuryIrEligibility.test.ts covers the rule). */
function mount(initial: AppState = seeded(), show = true, espn: Record<string, string> = {}) {
  const box: Partial<HarnessBox> = {};
  const ui = (visible: boolean) => <Host espn={espn} initial={initial} box={box} show={visible}><OpponentTeamsView /></Host>;
  const r = render(ui(show));
  return { box: box as HarnessBox, rerender: (visible: boolean) => r.rerender(ui(visible)) };
}
/** With teams listed the New team form is closed behind the Add Team chip (compact layout, 2026-12-16); it opens in place. */
const createTeam = (name: string) => {
  if (!screen.queryByLabelText('New team')) fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
  fireEvent.change(screen.getByLabelText('New team'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Team' }));
};
const searchAdd = (name: string) => {
  const search = screen.getByPlaceholderText('Add a player by name…');
  fireEvent.change(search, { target: { value: name } });
  fireEvent.keyDown(search, { key: 'Enter' });
};
const rowNames = () => [...document.querySelectorAll('.rrow .r-name-text')].map((r) => r.textContent!.replace(/[A-Z]{3}$/, '').trim());
/** The team picker's options as [name, player count, selected] (compact layout 2026-12-16: one select instead of chips). */
const chips = () => {
  const pick = screen.queryByRole('combobox', { name: 'Opponent team' }) as HTMLSelectElement | null;
  return pick ? [...pick.options].map((o) => { const m = /^(.*) \((\d+)\)$/.exec(o.textContent!)!; return [m[1], m[2], String(o.selected)]; }) : [];
};
const pickTeam = (name: string) => {
  const pick = screen.getByRole('combobox', { name: 'Opponent team' }) as HTMLSelectElement;
  fireEvent.change(pick, { target: { value: [...pick.options].find((o) => o.textContent!.startsWith(`${name} (`))!.value } });
};
const renameTo = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Rename Team' }));
  const field = screen.getByLabelText('Team name') as HTMLInputElement;
  fireEvent.change(field, { target: { value: name } });
  fireEvent.blur(field);
};

describe('Opponent Teams page (Batch C)', () => {
  it('starts empty with an explanation and a form; creating a team selects it and shows its (empty) roster', () => {
    const { box } = mount();
    expect(screen.getByRole('heading', { name: 'Opponent Teams' })).toBeTruthy();
    expect(screen.getByText(/Add the other teams in your league/)).toBeTruthy();
    expect(screen.queryByText(/Coming soon/)).toBeNull();
    createTeam("Dave's  Dynamos & Co. (A-team)!");
    expect(box.state.opponents.map((t) => t.name)).toEqual(["Dave's Dynamos & Co. (A-team)!"]);
    expect(chips()).toEqual([["Dave's Dynamos & Co. (A-team)!", '0', 'true']]);
    expect(screen.getByRole('region', { name: "Dave's Dynamos & Co. (A-team)! roster" })).toBeTruthy();
    expect(screen.queryByLabelText('New team')).toBeNull(); // the form closes behind the Add Team button once a team exists
    expect(screen.queryByText(/Add the other teams in your league/)).toBeNull();
  });
  it('compact layout: one control row (picker, Rename, Delete) under a head with Add Team; no visible field labels; the roster follows directly', () => {
    mount();
    createTeam('Alpha');
    const panel = screen.getByRole('region', { name: 'Opponent Teams' });
    const rows = panel.querySelectorAll('.opp-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0] as HTMLElement).getByRole('combobox', { name: 'Opponent team' })).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: 'Rename Team' })).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: 'Delete Team' })).toBeTruthy();
    expect(within(panel.querySelector<HTMLElement>('.panel-head')!).getByRole('button', { name: 'Add Team' })).toBeTruthy();
    expect(panel.querySelectorAll('label')).toHaveLength(0);
    expect(panel.nextElementSibling).toBe(screen.getByRole('region', { name: 'Alpha roster' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Team' })); // adding swaps the row for the field, still one row
    expect(panel.querySelectorAll('.opp-row')).toHaveLength(1);
    expect(within(panel.querySelector<HTMLElement>('.opp-row')!).getByLabelText('New team')).toBeTruthy();
  });
  it('the picker face shows the selected name and its player count as separate parts, so a long name cannot hide the count', () => {
    mount();
    createTeam('A Very Long Opponent Team Name Here, OK');
    searchAdd('Xavier');
    const face = document.querySelector<HTMLElement>('.opp-pick-face')!;
    expect(face.getAttribute('aria-hidden')).toBe('true'); // the select carries the accessible name
    expect(face.querySelector('.opp-pick-name')!.textContent).toBe('A Very Long Opponent Team Name Here, OK');
    expect(face.querySelector('.opp-pick-count')!.textContent).toBe('1');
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
    expect(chips().map((c) => c[2])).toEqual(['true']);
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
  it('lists every team and selects the one clicked, identifying its roster', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    expect(chips().map((c) => [c[0], c[2]])).toEqual([['Alpha', 'false'], ['Beta', 'true']]);
    pickTeam('Alpha');
    expect(chips().map((c) => c[2])).toEqual(['true', 'false']);
    expect(screen.getByRole('region', { name: 'Alpha roster' })).toBeTruthy();
    expect(box.state.opponents).toHaveLength(2);
  });
  it('renames a team in place (saved on blur; a clashing name is refused and the field goes back)', () => {
    const { box } = mount();
    createTeam('Alpha');
    createTeam('Beta');
    renameTo('Beta: The Sequel!');
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta: The Sequel!']);
    expect(chips().map((c) => [c[0], c[2]])).toEqual([['Alpha', 'false'], ['Beta: The Sequel!', 'true']]); // back to the picker, same team selected
    renameTo('alpha');
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta: The Sequel!']);
    expect(box.toast).toHaveBeenCalledWith(expect.stringContaining('already exists'));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Team' }));
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Gamma' } });
    fireEvent.keyDown(screen.getByLabelText('Team name'), { key: 'Escape' }); // Escape cancels
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Beta: The Sequel!']);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Team' }));
    fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Gamma' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Alpha', 'Gamma']);
  });
  it('adds and removes players on the selected team; the rows are the same compact rows as My Team', () => {
    const { box } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    searchAdd('Yuri');
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(rowNames()).toEqual(['Xavier Xu', 'Yuri Young']);
    expect(chips()[0]![1]).toBe('2');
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
  it('deleting asks first: Cancel changes nothing, Delete removes only that team and keeps My Team and the others', () => {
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
    fireEvent.click(screen.getByRole('button', { name: 'Delete Team' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(box.state.opponents.map((t) => t.name)).toEqual(['Beta']);
    expect(box.state.opponents[0]!.roster.map((e) => e.playerId)).toEqual(['y']);
    expect(box.state.roster).toBe(mine);
    expect(chips()).toEqual([['Beta', '1', 'true']]); // the next team is selected
    expect(screen.getByRole('region', { name: 'Beta roster' })).toBeTruthy();
  });
  it('teams and rosters are still there after leaving the page and coming back, and after a reload of the saved data', () => {
    const { box, rerender } = mount();
    createTeam('Alpha');
    searchAdd('Xavier');
    rerender(false);
    expect(screen.queryByRole('heading', { name: 'Opponent Teams' })).toBeNull();
    rerender(true);
    expect(chips()).toEqual([['Alpha', '1', 'true']]);
    expect(rowNames()).toEqual(['Xavier Xu']);
    cleanup();
    mount(deserialize(serialize(box.state)).state); // a reload: the saved state is read back
    expect(chips()).toEqual([['Alpha', '1', 'true']]);
    expect(rowNames()).toEqual(['Xavier Xu']);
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
});
