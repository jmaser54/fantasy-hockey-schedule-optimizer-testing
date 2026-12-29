// @vitest-environment jsdom
// The two approved confirmations (2026-12-22, Confirmed): exact wording, and that the actions still do exactly what they say.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reducer, type AppState } from '../state/appState.ts';
import { answer, Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView, START_NEW_MATCHUP_CONFIRM } from './Matchup.tsx';
import { LeagueSettingsPage, resetStatusesConfirm } from './Settings.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Start a new matchup', () => {
  const world = (): AppState => {
    let s = seeded();
    s = reducer(s, { type: 'opponentCreate', id: 'r', name: 'Rivals' });
    s = reducer(s, { type: 'opponentRoster', id: 'r', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
    s = reducer(s, { type: 'matchupScenarioSaveNew', id: 'sc1', name: 'Saved one', savedAt: '2026-12-18T12:00:00.000Z' });
    return reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  };
  const mount = () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={world()} box={box}><MatchupView onGoSettings={vi.fn()} /></Host>);
    return box as HarnessBox;
  };

  it('uses the approved title and body, and no longer mentions saved results', () => {
    expect(START_NEW_MATCHUP_CONFIRM).toBe('Start a new matchup?\n\nThis resets the current matchup’s team edits and lineups. Your saved teams and scenarios stay intact.');
    expect(START_NEW_MATCHUP_CONFIRM).not.toMatch(/saved results/i);
    const box = mount();
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    const ask = screen.getByRole('alertdialog');
    expect(`${ask.querySelector('h2')!.textContent}\n\n${ask.querySelector('p')!.textContent}`).toBe(START_NEW_MATCHUP_CONFIRM);
    answer('Cancel');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state.matchup.opponent.roster.length).toBeGreaterThan(0); // declining changes nothing
  });

  it('confirming clears only the current matchup: My Team, the saved teams and the saved scenarios are untouched', () => {
    const box = mount();
    const before = box.state;
    fireEvent.click(screen.getByRole('button', { name: 'New Matchup' }));
    answer('New Matchup');
    expect(box.state.matchup.opponent.roster).toHaveLength(0);
    expect(box.state.roster).toBe(before.roster);
    expect(box.state.rosterEvents).toBe(before.rosterEvents);
    expect(box.state.opponents).toBe(before.opponents);
    expect(box.state.matchupScenarios).toBe(before.matchupScenarios);
    expect(box.state.matchupScenarios).toHaveLength(1);
    expect(box.state.league).toBe(before.league);
  });
});

describe('Reset custom health statuses', () => {
  it('asks "Reset all N custom statuses?" with the approved body; singular and nothing-applies variants keep the same reassurance', () => {
    expect(resetStatusesConfirm(3)).toBe('Reset all 3 custom statuses?\n\nPlayers return to their NHL/ESPN-reported status. Rosters, IR assignments, lineups, and league settings stay unchanged.');
    expect(resetStatusesConfirm(1)).toMatch(/^Reset 1 custom status\?\n\nPlayers return to their NHL\/ESPN-reported status\. Rosters, IR assignments, lineups, and league settings stay unchanged\.$/);
    expect(resetStatusesConfirm(0)).toMatch(/^Clear the saved custom statuses\?/);
    expect(resetStatusesConfirm(0)).toMatch(/Rosters, IR assignments, lineups, and league settings stay unchanged\.$/);
  });

  it('the Settings button asks with that exact text for the real count, and resetting still changes only the statuses', () => {
    const initial = seeded((s) => reducer(s, { type: 'setInjuryOverrides', overrides: { a: 'OUT', b: 'ACTIVE', c: 'DAY_TO_DAY' } }));
    const box: Partial<HarnessBox> = {};
    render(<Host initial={initial} box={box} espn={{ b: 'OUT' }}><LeagueSettingsPage leaveGuard={{ current: null }} /></Host>);
    fireEvent.click(screen.getByRole('button', { name: /Reset Custom Player Health Statuses/ }));
    const before = box.state!;
    fireEvent.click(screen.getByRole('button', { name: 'Reset All Custom Health Statuses' }));
    expect([...screen.getByRole('alertdialog').querySelectorAll('h2, p')].map((e) => e.textContent)).toEqual(['Reset all 3 custom statuses?', 'Players return to their NHL/ESPN-reported status. Rosters, IR assignments, lineups, and league settings stay unchanged.']);
    answer('Reset');
    expect(box.state!.injuryOverrides).toEqual({});
    expect(box.state!.roster).toBe(before.roster);
    expect(box.state!.league).toBe(before.league);
  });
});
