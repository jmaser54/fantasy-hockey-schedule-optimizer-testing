// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView, type Stage } from './Matchup.tsx';
import { RosterView } from './Roster.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const handlers = () => ({ settings: vi.fn(), roster: vi.fn(), lineup: vi.fn(), leave: vi.fn(), handled: vi.fn() });
function mount(h: ReturnType<typeof handlers>, returnStage: Stage | null = null) {
  const box: Partial<HarnessBox> = {};
  const view = (rs: Stage | null) => <MatchupView onGoSettings={h.settings} onGoRoster={h.roster} onGoLineup={h.lineup} returnStage={rs} onLeaveFor={h.leave} onReturnHandled={h.handled} />;
  const r = render(<Host initial={seeded()} box={box}>{view(returnStage)}</Host>);
  const remount = (rs: Stage | null, show = true) => r.rerender(<Host initial={seeded()} box={box} show={show}>{view(rs)}</Host>);
  return { box, remount };
}
const nav = () => [...document.querySelectorAll('.mp-nav button')].map((b) => b.textContent);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = () => [...document.querySelectorAll('.mp-stages button[aria-pressed="true"]')].map((b) => b.textContent);
const addOpp = (box: Partial<HarnessBox>) => act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } }));
const ORDER = ['Opponent Roster', 'Daily Lineup', 'Matchup Projections', 'New Matchup'];

describe('Matchup Planner navigation', () => {
  it('shows the same four options, in the same order, on all three stages; New Matchup is an action apart from the stage switch', () => {
    const { box } = mount(handlers());
    addOpp(box);
    expect(nav()).toEqual(ORDER);
    expect(pressed()).toEqual(['Opponent Roster']);
    click('Daily Lineup');
    expect(nav()).toEqual(ORDER);
    expect(pressed()).toEqual(['Daily Lineup']);
    click('Simulate Matchup');
    expect(screen.getByRole('heading', { name: 'Matchup Projections' })).toBeTruthy();
    expect(nav()).toEqual(ORDER);
    expect(pressed()).toEqual(['Matchup Projections']);
    const newBtn = screen.getByRole('button', { name: 'New Matchup' });
    expect(newBtn.closest('.mp-stages')).toBeNull(); // not one of the stages
    expect(newBtn.className).toContain('mp-new');
    expect(document.body.textContent).not.toMatch(/\bResults\b/); // renamed everywhere
  });

  it('Matchup Projections is unavailable until something is simulated; New Matchup still clears and keeps its confirmation', () => {
    const { box } = mount(handlers());
    expect((screen.getByRole('button', { name: 'Matchup Projections' }) as HTMLButtonElement).disabled).toBe(true);
    addOpp(box);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('New Matchup');
    expect(box.state!.matchup.opponent.roster).toHaveLength(0);
    expect(nav()).toEqual(ORDER);
  });

  it('the links to my own roster and lineup are large, secondary buttons that keep their behaviour and remember the stage left', () => {
    const h = handlers();
    const { box } = mount(h);
    addOpp(box);
    const mine = screen.getByRole('button', { name: 'My Roster →' });
    expect(mine.className).toContain('mp-mine');
    fireEvent.click(mine);
    expect(h.leave).toHaveBeenCalledWith('roster');
    expect(h.roster).toHaveBeenCalledTimes(1);
    click('Daily Lineup');
    fireEvent.click(screen.getByRole('button', { name: 'My Set Lineup →' }));
    expect(h.leave).toHaveBeenLastCalledWith('lineup');
    expect(h.lineup).toHaveBeenCalledTimes(1);
  });
});

describe('returning from my own roster or lineup', () => {
  it('reopens the stage that was left, keeps the opponent, and tells the app the return was handled', () => {
    const h = handlers();
    const { box, remount } = mount(h);
    addOpp(box);
    click('Daily Lineup');
    fireEvent.click(screen.getByRole('button', { name: 'My Set Lineup →' }));
    remount(null, false); // the user is on their own lineup page
    // ... changes there are ordinary roster changes in the one saved state
    act(() => box.dispatch!({ type: 'addPlayers', source: 'import', ids: ['d'] }));
    remount('lineup'); // back
    expect(pressed()).toEqual(['Daily Lineup']);
    expect(h.handled).toHaveBeenCalled();
    expect(box.state!.matchup.opponent.roster.map((e) => e.playerId)).toEqual(['x', 'y']);
    expect(box.state!.roster.map((e) => e.playerId)).toContain('d');
  });

  it('without a detour the planner opens as before, and a stale return to Matchup Projections without a simulation falls back to the roster', () => {
    const h = handlers();
    mount(h);
    expect(pressed()).toEqual(['Opponent Roster']);
    expect(h.handled).not.toHaveBeenCalled();
    cleanup();
    mount(handlers(), 'results');
    expect(pressed()).toEqual(['Opponent Roster']);
  });
});

describe('roster input order (site-wide)', () => {
  it('Search Players, Upload Image, Paste Roster, with Search Players the default, on My Roster', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box}><RosterView /></Host>);
    // a roster with players folds the entry tools until Add Players is pressed
    const add = screen.queryByRole('button', { name: /Add Players/ });
    if (add) fireEvent.click(add);
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\s+/g, ' ').trim());
    expect(tabs.filter((t) => /Search Players|Upload Image|Paste Roster/.test(t ?? ''))).toEqual(['Search Players', 'Upload Image', 'Paste Roster']);
    expect(screen.getByRole('tab', { name: 'Search Players' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
    expect(screen.getByLabelText('Paste player names')).toBeTruthy(); // Paste Roster still works
  });

  it('the opponent roster in the Matchup Planner uses the same order', () => {
    mount(handlers());
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent?.replace(/\s+/g, ' ').trim());
    expect(tabs.filter((t) => /Search Players|Upload Image|Paste Roster/.test(t ?? ''))).toEqual(['Search Players', 'Upload Image', 'Paste Roster']);
  });

  it('there is a single definition of the toggle, so no other place can disagree', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const dir = resolve(process.cwd(), 'src/ui');
    const hits = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /label: 'Paste Roster'/.test(readFileSync(resolve(dir, f), 'utf8')));
    expect(hits).toEqual(['Roster.tsx']);
  });
});
