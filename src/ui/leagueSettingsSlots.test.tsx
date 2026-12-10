// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NEW_USER_LEAGUE, isLeagueComplete } from '../domain/league.ts';
import { initialState } from '../state/appState.ts';
import { Host, type HarnessBox } from './simHarness.tsx';
import { FLEX_ONLY_MESSAGE, LeagueSettingsPage } from './Settings.tsx';

afterEach(cleanup);
const guard = { current: null };
function mount(box: Partial<HarnessBox> = {}) {
  render(<Host initial={initialState()} box={box}><LeagueSettingsPage leaveGuard={guard} /></Host>);
  return box;
}
const type = (label: string | RegExp, v: string) => fireEvent.change(typeof label === 'string' ? screen.getByLabelText(label) : screen.getByLabelText(label), { target: { value: v } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save League Settings' }));
const fillBasics = () => { type(/Roster Size/, '10'); type(/IR Slots/, '0'); };

describe('League Settings: blank slot counts are zero', () => {
  it('a flex-only league asks once, with the exact copy; Go back keeps editing and saves nothing', () => {
    const box = mount();
    fillBasics();
    type('UTIL count', '2');
    save();
    expect(screen.getByRole('alertdialog').textContent).toContain(FLEX_ONLY_MESSAGE);
    expect(FLEX_ONLY_MESSAGE).toBe('No position-specific lineup slots have been entered. If your league uses only flex slots, you can continue. Otherwise, go back and enter the number of slots your league allows for each position.');
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(isLeagueComplete(box.state!.league)).toBe(false); // unchanged: still the new-user blank league
    expect(Number.isNaN(box.state!.league.rosterSize)).toBe(true);
  });
  it('Continue anyway saves a usable league: blanks become 0, UTIL keeps its seats; saving again does not ask', () => {
    const box = mount();
    fillBasics();
    type('UTIL count', '2');
    save();
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
    const l = box.state!.league;
    expect(isLeagueComplete(l)).toBe(true);
    expect(l.slots.map((s) => [s.id, s.count])).toEqual(NEW_USER_LEAGUE.slots.map((s) => [s.id, s.id === 'UTIL' ? 2 : 0]));
    type(/Roster Size/, '12'); // any later edit with the same slots
    save();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state!.league.rosterSize).toBe(12);
  });
  it('entering any position-specific count saves without a question', () => {
    const box = mount();
    fillBasics();
    type('G count', '2');
    type('UTIL count', '1');
    save();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(isLeagueComplete(box.state!.league)).toBe(true);
    expect(box.state!.league.slots.find((s) => s.id === 'G')!.count).toBe(2);
  });
  it('an unfinished draft saves as before, without a question, and stays incomplete', () => {
    const box = mount();
    type(/Roster Size/, '10'); // IR and every slot left blank
    save();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state!.league.rosterSize).toBe(10);
    expect(isLeagueComplete(box.state!.league)).toBe(false);
  });
  it('no active seat at all (blank or explicit zeros) is saved as an incomplete draft, never a usable league, and does not ask', () => {
    const box = mount();
    fillBasics();
    save();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(isLeagueComplete(box.state!.league)).toBe(false);
    type('C count', '0');
    save();
    expect(isLeagueComplete(box.state!.league)).toBe(false);
    expect(screen.getByText(/Still needed:.*Daily Lineup Slots/)).toBeTruthy();
  });
});
