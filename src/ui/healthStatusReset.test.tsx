// @vitest-environment jsdom
/** Settings → Optional → Reset Custom Player Health Statuses (2026-12-22): clears only the manual health statuses. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reducer } from '../state/appState.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { LeagueSettingsPage } from './Settings.tsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const guard = { current: null };
function mount(box: Partial<HarnessBox> = {}, espn: Record<string, string> = { b: 'OUT' }) {
  const initial = seeded((s) => {
    let t = reducer(s, { type: 'setInjuryOverrides', overrides: { a: 'OUT', b: 'ACTIVE', c: 'DAY_TO_DAY' } });
    t = reducer(t, { type: 'updateEntry', id: 'c', patch: { positionsOverride: ['D'] } });
    return t;
  });
  render(<Host initial={initial} box={box} espn={espn}><LeagueSettingsPage leaveGuard={guard} /></Host>);
  return box;
}
const open = () => fireEvent.click(screen.getByRole('button', { name: /Reset Custom Player Health Statuses/ }));

describe('Reset Custom Player Health Statuses', () => {
  it('sits directly below Adjust Player Position Eligibility, collapsed, with the count', () => {
    mount();
    const heads = [...document.querySelectorAll('.settings-page h3')].map((h) => h.textContent?.trim());
    const i = heads.findIndex((t) => t?.startsWith('Adjust Player Position Eligibility'));
    expect(heads[i + 1]).toMatch(/^Reset Custom Player Health Statuses/);
    expect(screen.queryByRole('button', { name: 'Reset All Custom Health Statuses' })).toBeNull();
    open();
    expect(document.body.textContent).toContain('3 players have a custom health status.');
    expect(document.body.textContent).toMatch(/does not change rosters, IR assignments, lineups or league settings/);
  });

  it('asks once; declining changes nothing; confirming clears only the manual statuses', () => {
    const box = mount();
    const before = { roster: box.state!.roster, league: box.state!.league, eligibility: box.state!.eligibility, manual: box.state!.manual, events: box.state!.rosterEvents };
    open();
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(Object.keys(box.state!.injuryOverrides)).toHaveLength(3);
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }));
    expect(box.state!.injuryOverrides).toEqual({});
    expect(box.state!.roster).toBe(before.roster); // membership, IR assignments and position overrides live here
    expect(box.state!.roster.find((e) => e.playerId === 'c')?.positionsOverride).toEqual(['D']);
    expect(box.state!.league).toBe(before.league);
    expect(box.state!.eligibility).toBe(before.eligibility);
    expect(box.state!.manual).toBe(before.manual);
    expect(box.state!.rosterEvents).toBe(before.events);
    expect(box.toast).not.toHaveBeenCalled(); // no routine success message after an explicit, confirmed action
  });

  it('with no overrides it says nothing needs resetting and the action is disabled', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box}><LeagueSettingsPage leaveGuard={guard} /></Host>);
    open();
    expect(document.body.textContent).toContain('nothing to reset');
    expect((screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => box.dispatch!({ type: 'setInjuryOverrides', overrides: { a: 'OUT' } }));
    expect((screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }) as HTMLButtonElement).disabled).toBe(false);
    expect(document.body.textContent).toContain('1 player has a custom health status.');
  });

  it('lists each affected player with the custom status and the reported status that replaces it', () => {
    mount(); // a: custom Out (reported healthy); b: custom Healthy (reported Out); c: custom Day-to-day (reported healthy)
    open();
    const rows = [...document.querySelectorAll('.hs-row')].map((r) => r.textContent ?? '');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/Aaron Able.*Custom: Out.*Reported: Healthy/);
    expect(rows[1]).toMatch(/Bruno Baker.*Custom: Healthy.*Reported: Out/);
    expect(rows[2]).toMatch(/Carl Cole.*Custom: Day-to-day.*Reported: Healthy/);
  });

  it('calls the injured-reserve designation IR, as a custom and as a reported status (2026-12-22)', () => {
    render(<Host initial={seeded((s) => reducer(s, { type: 'setInjuryOverrides', overrides: { a: 'INJURY_RESERVE', b: 'ACTIVE' } }))} box={{}} espn={{ b: 'INJURY_RESERVE' }}><LeagueSettingsPage leaveGuard={guard} /></Host>);
    open();
    const rows = [...document.querySelectorAll('.hs-row')].map((r) => r.textContent ?? '');
    expect(rows[0]).toMatch(/Aaron Able.*Custom: IR.*Reported: Healthy/);
    expect(rows[1]).toMatch(/Bruno Baker.*Custom: Healthy.*Reported: IR/);
  });

  it('lists a single player, and leaves out a custom status that matches the reported one', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded((s) => reducer(s, { type: 'setInjuryOverrides', overrides: { a: 'OUT', c: 'OUT' } }))} box={box} espn={{ c: 'OUT' }}><LeagueSettingsPage leaveGuard={guard} /></Host>);
    open();
    expect(document.querySelectorAll('.hs-row')).toHaveLength(1);
    expect(document.body.textContent).toContain('1 player has a custom health status.');
    expect(document.querySelector('.hs-list')?.textContent).not.toContain('Carl Cole');
  });

  it('updates the list when statuses change, and the reset clears exactly the players shown', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box}><LeagueSettingsPage leaveGuard={guard} /></Host>);
    open();
    expect(document.querySelectorAll('.hs-row')).toHaveLength(0);
    act(() => box.dispatch!({ type: 'setInjuryOverrides', overrides: { a: 'OUT' } }));
    expect([...document.querySelectorAll('.hs-name')].map((n) => n.textContent)).toEqual([expect.stringContaining('Aaron Able')]);
    act(() => box.dispatch!({ type: 'setInjuryOverrides', overrides: { a: 'OUT', b: 'DAY_TO_DAY' } }));
    expect(document.querySelectorAll('.hs-row')).toHaveLength(2);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const before = { roster: box.state!.roster, league: box.state!.league };
    fireEvent.click(screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }));
    expect(box.state!.injuryOverrides).toEqual({});
    expect(box.state!.roster).toBe(before.roster);
    expect(box.state!.league).toBe(before.league);
    expect(document.querySelectorAll('.hs-row')).toHaveLength(0);
  });

  it('shows each player on two lines: name and team, then Custom and Reported with identical markup', () => {
    mount();
    open();
    const row = document.querySelectorAll('.hs-row')[1]!; // Bruno Baker: a long reported status against a short custom one
    expect(row.children).toHaveLength(2);
    expect(row.children[0]!.className).toBe('hs-name');
    expect(row.children[0]!.textContent).toBe('Bruno Baker BBB');
    const fields = [...row.querySelectorAll('.hs-field')];
    expect(fields.map((f) => f.textContent)).toEqual(['Custom: Healthy', 'Reported: Out']);
    // The same classes (so the same size, weight and colour) on both fields' labels and values; neither carries emphasis of its own.
    expect(fields.map((f) => [...f.children].map((c) => c.className))).toEqual([['hs-label', 'hs-value'], ['hs-label', 'hs-value']]);
    expect(row.querySelector('b, strong, .muted')).toBeNull();
  });
});
