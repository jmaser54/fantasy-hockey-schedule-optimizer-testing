// @vitest-environment jsdom
/** Copy cleanup (2026-12-23): the wording and the technical details that no longer reach the page. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeIssue } from '../domain/roster.ts';
import { limitIssues } from '../domain/rosterTransactions.ts';
import { SAVE_PROBLEM_NOTICE, STORAGE_UNAVAILABLE_NOTICE, deserialize, initialState, openSavedState } from '../state/appState.ts';
import { LoadDiagnostic } from './common.tsx';
import { RosterView } from './Roster.tsx';
import { Host } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({ ...(await orig<typeof import('./usePlayerRater.ts')>()), usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }) }));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('copy cleanup', () => {
  it('start-up and storage messages', () => {
    expect(SAVE_PROBLEM_NOTICE[deserialize('{not json').problem!]).toBe('Your saved data couldn’t be read. It has not been changed, and changes made here won’t be saved. Reload the page to try again.');
    expect(SAVE_PROBLEM_NOTICE.newer).toBe('Playoff Planner has been updated. Reload this page to keep working. Changes made here won’t be saved until you do.');
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    expect(SAVE_PROBLEM_NOTICE[openSavedState().save(initialState()).problem!]).toBe(STORAGE_UNAVAILABLE_NOTICE);
    expect(STORAGE_UNAVAILABLE_NOTICE).toMatch(/won’t be saved/);
  });

  it('messages show short dates and no internal ids', () => {
    const row = { date: '2027-03-05', before: { active: 3, ir: 0 }, after: { active: 5, ir: 3 }, limits: { roster: 4, ir: 2 }, blockedRoster: true, blockedIr: true };
    const texts = limitIssues([row]).map((i) => i.message);
    expect(texts).toEqual(['The active roster would have 5 players on Mar 5; the limit is 4.', 'IR would have 3 players on Mar 5; the limit is 2.']);
    const msg = describeIssue({ kind: 'unknown-player', playerId: 'espn-12345' } as never);
    expect(msg).toBe('A player on your roster couldn’t be found in the current player data.');
  });

  it('the empty roster says how to add players, including a screenshot', () => {
    render(<Host initial={initialState()} box={{}}><RosterView /></Host>);
    expect(screen.getByText('No players yet')).toBeTruthy();
    expect(document.querySelector('.panel.empty')!.textContent).toContain('Search above, paste your roster, or upload a screenshot from your league site.');
  });

  it('a failed load keeps its technical reason in the console, not on the page', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container } = render(<div><b>Player stats couldn’t be loaded.</b> Check your connection and try again.<LoadDiagnostic what="NHL player stats" message="/data/x.json → HTTP 503" /></div>);
    expect(container.textContent).not.toMatch(/HTTP|\.json/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 503'));
  });
});
