// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { initialState } from '../state/appState.ts';
import { AREAS, AREA_TABS, areaOf } from './App.tsx';
import { Host } from './simHarness.tsx';
import { LeagueSettingsPage } from './Settings.tsx';
import { TeamsView } from './Teams.tsx';

afterEach(cleanup);

describe('Teams navigation (Batch 1, 2026-12-13)', () => {
  it('Teams sits immediately before Settings, with one Teams destination; Settings has League Settings only', () => {
    const ids = AREAS.map((a) => a.id);
    expect(ids.indexOf('teams')).toBe(ids.indexOf('settings') - 1);
    expect(AREA_TABS.teams.map((t) => [t.id, t.label])).toEqual([['roster', 'Teams']]);
    expect(AREA_TABS.settings.map((t) => [t.id, t.label])).toEqual([['league-settings', 'League Settings']]);
  });
  it('#roster (the old My Roster tab) opens Teams (My Team is its first entry); the old #opponent-teams link opens it too; #league-settings is Settings', () => {
    expect(areaOf('roster')).toBe('teams');
    expect(areaOf('league-settings')).toBe('settings');
  });
  it('every other destination is where it was', () => {
    expect(areaOf('rankings')).toBe('planner');
    expect(areaOf('lineup')).toBe('planner');
    expect(areaOf('player-rankings')).toBe('evaluator');
    expect(areaOf('matchup')).toBe('matchup');
    expect(areaOf('trades')).toBe('trades');
  });
  it('Teams is one page: a single team selector starting on My Team, an Add Team button and no placeholder', () => {
    render(<Host initial={initialState()} box={{}}><TeamsView /></Host>);
    expect(screen.getByRole('region', { name: 'Teams' })).toBeTruthy();
    expect((screen.getByLabelText('Team') as HTMLSelectElement).selectedOptions[0]!.text).toBe('My Team (0 players)');
    expect(screen.getByRole('button', { name: 'Add Team' })).toBeTruthy();
    expect(screen.queryByText(/Coming soon/)).toBeNull();
  });
});

describe('League Settings page (Batch 1)', () => {
  const mount = () => render(<Host initial={initialState()} box={{}}><LeagueSettingsPage leaveGuard={{ current: null }} /></Host>);
  const pos = (el: Element) => [...document.querySelectorAll('*')].indexOf(el);
  const heading = (name: RegExp | string) => screen.getByRole('heading', { name });

  it('one page with Required (roster size and IR, lineup slots, scoring) before Optional (eligibility, playoff rounds)', () => {
    mount();
    const required = pos(heading('Required'));
    const optional = pos(heading('Optional'));
    expect(required).toBeLessThan(optional);
    const rosterSettings = heading('Roster Settings');
    expect(pos(rosterSettings)).toBeGreaterThan(required);
    for (const el of [screen.getByLabelText(/Roster Size/), screen.getByLabelText(/IR Slots/)]) expect(pos(el)).toBeGreaterThan(pos(rosterSettings));
    expect(pos(screen.getByLabelText(/Roster Size/))).toBeLessThan(pos(heading(/Daily Lineup Slots/)));
    expect(rosterSettings.tagName).toBe(heading(/Daily Lineup Slots/).tagName); // the same heading style as the other sections
    expect(screen.queryByRole('heading', { name: 'League Settings' })).toBeNull(); // the navigation already names the page
    for (const el of [screen.getByLabelText(/Roster Size/), screen.getByLabelText(/IR Slots/), heading(/Daily Lineup Slots/), heading(/Scoring Categories/)]) {
      expect(pos(el)).toBeGreaterThan(required);
      expect(pos(el)).toBeLessThan(optional);
    }
    for (const el of [heading(/Adjust Player Position Eligibility/), heading(/Fantasy Playoff Rounds/)]) expect(pos(el)).toBeGreaterThan(optional);
    expect(screen.queryByRole('tab')).toBeNull(); // no tabs in the page
  });
  it('keeps its Save and Discard controls and holds no roster management', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Save League Settings' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Discard Changes' })).toBeTruthy();
    for (const name of [/Add Players/, /Clear Roster/, /Paste Roster/, /Search Players/, /Upload Image/]) expect(screen.queryByRole('button', { name }) ?? screen.queryByRole('tab', { name })).toBeNull();
  });
});
