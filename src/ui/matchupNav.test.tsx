// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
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

function mount() {
  const box: Partial<HarnessBox> = {};
  const r = render(<Host initial={seeded()} box={box}><MatchupView onGoSettings={vi.fn()} /></Host>);
  return { box, r };
}
const nav = () => [...document.querySelectorAll('.mp-nav button')].map((b) => b.textContent);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = () => [...document.querySelectorAll('.mp-stages button[aria-pressed="true"]')].map((b) => b.textContent);
const side = () => [...document.querySelectorAll('.mp-side button[aria-pressed="true"]')].map((b) => b.textContent);
const addOpp = (box: Partial<HarnessBox>) => act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } }));
const STAGE_NAMES = ['Rosters', 'Lineups', 'Matchup Projections'];

describe('Matchup Planner navigation', () => {
  it('shows the same three stages on all three pages; New Matchup is in the title row at the far right on every one, never beside the stages', () => {
    const { box } = mount();
    addOpp(box);
    const stagesOnly = () => [...document.querySelectorAll('.mp-stages button')].map((b) => b.textContent);
    const titleRow = () => [...(document.querySelector('.tl-top-head')?.children ?? [])].map((c) => c.textContent);
    expect(stagesOnly()).toEqual(STAGE_NAMES);
    expect(pressed()).toEqual(['Rosters']);
    expect(titleRow()).toEqual(['Matchup Planner', 'New Matchup']); // one row: the label, then the button last (right-aligned by CSS)
    expect(document.querySelector('.mp-nav .mp-new')).toBeNull(); // no separate row for it
    click('Lineups');
    expect(stagesOnly()).toEqual(STAGE_NAMES);
    expect(titleRow()).toEqual(['Matchup Planner', 'New Matchup']);
    expect(pressed()).toEqual(['Lineups']);
    click('Simulate Matchup');
    expect(screen.getByRole('heading', { name: 'Matchup Projections' })).toBeTruthy();
    expect(titleRow()).toEqual(['Matchup Projections', 'New Matchup']);
    expect(nav()).toEqual(STAGE_NAMES); // the stages alone on their own row
    expect(document.querySelectorAll('.mp-new')).toHaveLength(1);
    expect(pressed()).toEqual(['Matchup Projections']);
    const newBtn = screen.getByRole('button', { name: 'New Matchup' });
    expect(newBtn.closest('.mp-stages')).toBeNull(); // not one of the stages
    expect(newBtn.className).toContain('mp-new');
    expect(document.body.textContent).not.toMatch(/\bResults\b/); // renamed everywhere
    expect(document.body.textContent).not.toMatch(/Opponent Roster|Daily Lineup/);
  });

  it('Matchup Projections is unavailable until something is simulated; New Matchup still clears and keeps its confirmation', () => {
    const { box } = mount();
    expect((screen.getByRole('button', { name: 'Matchup Projections' }) as HTMLButtonElement).disabled).toBe(true);
    addOpp(box);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('New Matchup');
    expect(box.state!.matchup.opponent.roster).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add New Opponent' })).toBeTruthy();
  });

  it('the My Team / Opponent switch is the same control in the same place on Rosters and on Lineups, and switching replaces the content in place', () => {
    const { box } = mount();
    addOpp(box);
    const place = () => {
      const sw = document.querySelector('.mp-side')!;
      return { labels: [...sw.querySelectorAll('button')].map((b) => b.textContent), prev: sw.previousElementSibling?.className, parent: sw.parentElement?.className };
    };
    const rosters = place();
    expect(rosters.labels).toEqual(['My Team', 'Opponent']);
    expect(side()).toEqual(['Opponent']);
    expect(screen.getByText('Xavier Xu')).toBeTruthy();
    click('My Team');
    expect(side()).toEqual(['My Team']);
    expect(screen.queryByText('Xavier Xu')).toBeNull(); // the opponent's panel is replaced, not hidden behind another page
    expect(screen.getByText('Aaron Able')).toBeTruthy();
    expect(pressed()).toEqual(['Rosters']); // still on Rosters, still in the Matchup Planner
    click('Lineups');
    expect(side()).toEqual(['My Team']); // the choice carries across the two pages
    expect(place()).toEqual(rosters);
    click('Opponent');
    expect(side()).toEqual(['Opponent']);
    expect(pressed()).toEqual(['Lineups']);
    expect(place()).toEqual(rosters);
  });

  it('there are no detour links or arrows to other parts of the app', () => {
    const { box } = mount();
    addOpp(box);
    for (const stage of ['Rosters', 'Lineups']) {
      click(stage);
      for (const s of ['My Team', 'Opponent']) {
        click(s);
        expect(screen.queryByRole('button', { name: /My Team →|My Set Lineup →/ })).toBeNull();
        expect(document.querySelector('.mp-mine')).toBeNull();
        expect([...document.querySelectorAll('button')].some((b) => /→/.test(b.textContent ?? ''))).toBe(false);
      }
    }
  });
});

describe('roster input order (site-wide)', () => {
  it('Search Players, Upload Image, Paste Roster, with Search Players the default, on My Team', () => {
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
    mount();
    click('Add New Opponent');
    click('Add Players');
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

describe('Add Players on the Matchup Planner rosters (2026-12-21)', () => {
  const closed = () => {
    expect(screen.queryByPlaceholderText(/Find a player|Search/)).toBeNull();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add Players' }).getAttribute('aria-expanded')).toBe('false');
  };
  it('always opens folded, for My Team and the opponent, empty or not; the search and add tools appear only after Add Players is pressed', () => {
    const { box } = mount();
    // a new opponent with no players yet: the editor, tools folded
    click('Add New Opponent');
    closed();
    click('Add Players');
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(0);
    // My Team (players on it): folded
    click('My Team');
    closed();
    click('Add Players');
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(0);
    // switching away and back folds it again (it opens closed every time)
    click('Opponent');
    closed();
    addOpp(box);
    click('My Team');
    closed();
    click('Opponent');
    closed();
  });
  it('an emptied My Team working roster is folded too', () => {
    const { box } = mount();
    click('My Team');
    for (const id of ['a', 'b', 'c', 'gk']) act(() => box.dispatch!({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'removePlayer', id } }));
    closed();
  });
});
