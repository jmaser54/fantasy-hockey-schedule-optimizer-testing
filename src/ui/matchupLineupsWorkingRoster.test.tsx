// @vitest-environment jsdom
/**
 * Matchup Planner › Lineups › My Team white page (2026-12-23): the day calendar read the saved My Team's dated roster instead of the working roster shown. A starter on the working copy who had left the
 * saved My Team was looked up there, not found, and the whole page went blank (also after a refresh). The app gives views the saved roster's `rosterOn` / `bookPlayers` once it has roster events; the
 * shared harness does not, so this file adds them the way App.tsx does.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useMemo, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { deserialize, reducer, serialize, type AppState } from '../state/appState.ts';
import { Ctx, useApp } from './context.ts';
import { MatchupView } from './Matchup.tsx';
import { D1, D2, Host, players, seeded, type HarnessBox } from './simHarness.tsx';
import { timelineRosters } from '../domain/rosterTimeline.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(cleanup);

/** The saved My Team's dated roster, as App.tsx provides it to every view. */
function SavedTimeline({ children }: { children: ReactNode }) {
  const app = useApp();
  const { roster, rosterEvents } = app.state;
  const dated = useMemo(() => timelineRosters(roster, rosterEvents, entriesOn(roster, rosterEvents, D1), new Map(players.map((p) => [p.id, p]))), [roster, rosterEvents]);
  return <Ctx.Provider value={{ ...app, ...dated }}>{children}</Ctx.Provider>;
}
function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box}><SavedTimeline><MatchupView onGoSettings={vi.fn()} /></SavedTimeline></Host>);
  return box as HarnessBox;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tiles = () => [...document.querySelectorAll('.lu-cal button')].map((b) => b.getAttribute('aria-label'));
const starters = () => [...document.querySelectorAll('.lu-starters .lu-name')].map((n) => n.textContent);
const saved = (s: AppState) => JSON.stringify([s.roster, s.rosterEvents, s.txLog, s.manual, s.opponents]);

/** My Team (a, b, c, d and a goalie; two C seats) has a dated history. The planner copied it; afterwards `a`, a starter, was dropped from the saved My Team only. The opponent has three C for two seats. */
function diverged(): AppState {
  let s = seeded((x) => reducer(x, { type: 'addPlayers', source: 'import', ids: ['d'] }));
  s = { ...s, rosterEvents: [{ playerId: 'a', date: null, status: 'active' }] };
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
  return { ...s, rosterEvents: [...s.rosterEvents, { playerId: 'a', date: '2026-12-01', status: 'out' }] };
}

describe('Lineups with a working My Team that differs from the saved one', () => {
  it('renders, and the calendar and the lineup are the working roster’s (a starter who left the saved My Team included)', () => {
    const s = diverged();
    expect(entriesOn(s.roster, s.rosterEvents, D1).map((e) => e.playerId)).not.toContain('a'); // not on the saved My Team
    expect(s.matchup.me.roster!.map((e) => e.playerId)).toContain('a'); // on the working copy
    const box = mount(s);
    const before = saved(box.state);
    click('Lineups');
    click('My Team');
    expect(starters()).toContain('Aaron Able');
    // Five players with a game each night: two C and the goalie fit, the other two C do not.
    expect(tiles()).toHaveLength(2);
    for (const t of tiles()) expect(t).toMatch(/3 of 5 games fit your lineup, no room for 2/);
    fireEvent.click(document.querySelectorAll('.lu-cal button')[1]!);
    expect(starters()).toContain('Aaron Able');
    expect(saved(box.state)).toBe(before);
  });

  it('a player added only in the planner counts in the calendar too, and nothing is synced to the saved My Team', () => {
    let s = diverged();
    s = reducer(s, { type: 'matchupOpponentRoster', team: 'me', action: { type: 'addPlayers', source: 'import', ids: ['w'] } });
    const box = mount(s);
    const before = saved(box.state);
    click('Lineups');
    click('My Team');
    for (const t of tiles()) expect(t).toMatch(/3 of 6 games fit your lineup, no room for 3/);
    expect(saved(box.state)).toBe(before);
    expect(box.state.roster.some((e) => e.playerId === 'w')).toBe(false);
  });

  it('a lineup the user set and the working roster survive opening the page and a reload', () => {
    let s = diverged();
    const lineup = { 'C#0': 'c', 'C#1': 'a', 'G#0': 'gk' };
    s = reducer(s, { type: 'matchupSetOverride', team: 'me', date: D2, override: { start: [], sit: [], lineup } });
    const box = mount(deserialize(serialize(s)).state);
    click('Lineups');
    click('My Team');
    fireEvent.click(document.querySelectorAll('.lu-cal button')[1]!);
    expect(starters()).toEqual(['Carl Cole', 'Aaron Able', 'Gus Keeper']);
    expect(box.state.matchup.me.overrides[D2]!.lineup).toEqual(lineup);
    expect(box.state.matchup.me.roster).toEqual(s.matchup.me.roster);
  });

  it('Opponent and Rosters keep working, and the opponent’s calendar reads the opponent’s roster', () => {
    mount(diverged());
    click('Lineups');
    click('Opponent');
    for (const t of tiles()) expect(t).toMatch(/2 of 3 games fit your lineup, no room for 1/);
    click('My Team');
    expect(tiles()).toHaveLength(2);
    click('Rosters');
    expect(document.querySelectorAll('.rrow').length).toBe(5);
  });
});
