// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { Host, league, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

// gp g a pts ppp shp sog hit blk pim pm fow toi ppg shg gwg fol hat
const row = (gp: number, g: number): [number, ...number[]] => [gp, g, 0, g, 0, 0, gp * 3, 0, 0, 0, 0, 0, gp * 1200, 0, 0, 0, 0, 0];
// goalie row: gp gs w sv sa ga toi so l otl
const file = (skaters: Record<number, [number, ...number[]]>, goalies: Record<number, [number, ...number[]]> = { 21: [10, 10, 6, 250, 270, 20, 36000, 2, 3, 1], 22: [10, 10, 3, 200, 240, 30, 36000, 1, 6, 1] }): PlayerRaterFile =>
  ({ gamesThrough: '2027-02-28', skaters: Object.fromEntries(Object.entries(skaters).map(([id, s]) => [`nhl-${id}`, { pos: 'F', s }])), goalies: Object.fromEntries(Object.entries(goalies).map(([id, s]) => [`nhl-${id}`, { s }])) }) as unknown as PlayerRaterFile;

// The files each basis reads from; tests set them. nhl ids: a 1, b 2 (mine); x 11, y 12 (opponent).
const rater = vi.hoisted(() => ({ current: undefined as unknown, last: undefined as unknown }));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: rater.current }),
}));
vi.mock('./useRateSources.ts', () => ({
  lastSeasonOf: () => '20252026',
  useRateSources: (_sel: unknown, current: unknown) => ({ ready: true, lastSeason: '20252026', sources: { current, last: rater.last } }),
}));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const season = { 1: row(10, 10), 2: row(10, 20), 11: row(10, 10), 12: row(10, 20) };
const view = <MatchupView onGoSettings={() => {}} onGoRoster={() => {}} onGoLineup={() => {}} />;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function simulate(): Partial<HarnessBox> {
  const box: Partial<HarnessBox> = {};
  const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', ids: ['a', 'b', 'gk'] });
  render(<Host initial={initial} box={box}>{view}</Host>);
  act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x', 'y', 'gx'] } }));
  click('Daily Lineup');
  return box;
}
const run = () => click('Simulate Matchup');
const cell = (side: 'in' | 'out', cat: string) => document.querySelector(`.mp-team[data-side="${side}"] li[data-cat="${cat}"] .mp-val`)?.textContent;
const cats = () => [...document.querySelectorAll('.mp-team[data-side="in"] li')].map((li) => li.getAttribute('data-cat')!);
const notes = () => [...document.querySelectorAll('.pp-note')].map((n) => n.textContent ?? '');

describe('Last Season with players the data does not cover (regression)', () => {
  it('Season: both sides show real totals, nothing is marked or explained', () => {
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    run();
    expect(cats()).toContain('G');
    expect(cell('in', 'G')).toBe('6.0'); // (1 + 2 goals per game) x 2 days: real numbers, not n/a or 0
    expect(cell('in', 'G')).not.toMatch(/\*|n\/a/);
    expect(cell('out', 'G')).not.toMatch(/\*|n\/a/);
    expect(notes().join(' ')).not.toMatch(/no games in/);
  });

  it('Last season, one of MY players has no last-season games: my totals still count the others, marked * and explained; never zero, never another basis', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 10), 11: row(10, 10), 12: row(10, 20) }); // b (nhl 2) has no last-season row
    simulate();
    run();
    click('Last season');
    expect(cell('in', 'G')).toBe('2.0*'); // a's last-season 1 goal per game x 2 days; b's season rate (2.0) was not substituted and he is not counted as 0
    expect(cell('out', 'G')).not.toMatch(/\*|n\/a/); // the opponent side is complete
    expect(notes().join(' ')).toMatch(/Bruno Baker has no games in last season, so that player’s statistics are left out, not counted as zero/);
    expect(notes().join(' ')).toMatch(/marked \* are incomplete .*the comparison uses the players with data/);
    // the incomplete category is still compared on its usable totals: 2.0 against 6.0 is a loss by 4.0, and it counts in the record
    expect(document.querySelector('.mp-team[data-side="in"] li[data-cat="G"] [data-impact]')?.textContent).toMatch(/4\.0/);
    expect(document.querySelector('.mp-team[data-side="out"] li[data-cat="G"] b')?.textContent).toBe('6.0');
    const [w, l, t] = (document.querySelector('[data-record]')?.textContent ?? '').split('–').map(Number);
    expect(l).toBeGreaterThanOrEqual(1);
    expect(w! + l! + t!).toBeGreaterThan(0);
  });

  it('the same for the OPPONENT side', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 10), 2: row(10, 20), 11: row(10, 10) }); // y (nhl 12) has no last-season row
    simulate();
    run();
    click('Last season');
    expect(cell('out', 'G')).toMatch(/^\d+\.\d\*$/);
    expect(cell('in', 'G')).not.toMatch(/\*|n\/a/);
    expect(notes().join(' ')).toMatch(/Yuri Young has no games in last season/);
  });

  it('a legitimate zero stays a zero and decides like any total; nobody missing means no marks and no notes', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 0), 2: row(10, 0), 11: row(10, 10), 12: row(10, 20) });
    simulate();
    run();
    click('Last season');
    expect(cell('in', 'G')).toBe('0.0');
    expect(cell('out', 'G')).not.toMatch(/\*|n\/a/);
    expect(document.querySelector('.mp-team[data-side="out"] li[data-cat="G"] b')).not.toBeNull(); // the opponent wins goals
    expect(notes().join(' ')).not.toMatch(/no games in|incomplete/);
  });

  it('nobody on a side has data: n/a, not zero', () => {
    rater.current = file(season);
    rater.last = file({ 11: row(10, 10), 12: row(10, 20) });
    simulate();
    run();
    click('Last season');
    expect(cell('in', 'G')).toBe('n/a');
  });
});

describe('Matchup Planner interface (2026-12-10)', () => {
  it('the daily lineup has no "NHL games this day" disclosure', () => {
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    expect(document.querySelector('.lu-nhl')).toBeNull();
    expect(screen.queryByText(/NHL games this day/)).toBeNull();
    run(); // the calculations do not depend on it
    expect(cell('in', 'G')).toBe('6.0');
  });

  const goalieSeason = { 21: [10, 10, 6, 250, 270, 20, 36000, 2, 3, 1], 22: [10, 10, 3, 200, 240, 30, 36000, 1, 6, 1] } as Record<number, [number, ...number[]]>;
  const gcell = (side: 'in' | 'out', cat: string) => document.querySelector(`.mp-goalie-table tr[data-cat="${cat}"] td[data-side="${side}"]`)?.textContent;

  it('goalie categories show each team\'s actual values, labelled Undetermined: no winner, no emphasis, not in the record', () => {
    rater.current = file(season, goalieSeason);
    rater.last = file(season, goalieSeason);
    simulate();
    run();
    const box = screen.getByLabelText('Goalie categories');
    expect(box.textContent).toMatch(/Undetermined/);
    expect(gcell('in', 'W')).toBe('0.60 / GP'); // 6 wins / 10 GP
    expect(gcell('out', 'W')).toBe('0.30 / GP');
    expect(gcell('in', 'SV%')).toBe((250 / 270).toFixed(3));
    expect(gcell('out', 'SV%')).toBe((200 / 240).toFixed(3));
    expect(gcell('in', 'GAA')).toBe('2.00'); // 20 x 3600 / 36000
    expect(gcell('out', 'GAA')).toBe('3.00');
    expect(gcell('in', 'SO')).toBe('0.20 / GP');
    expect([...document.querySelectorAll('.mp-goalie-table tbody tr')].every((r) => r.getAttribute('data-outcome') === 'Undetermined')).toBe(true);
    expect(box.querySelector('b, strong, .delta-pos, .delta-neg, [data-impact]')).toBeNull(); // no winner styling, no difference
    // the record counts the skater categories only
    const [w, l, t] = (document.querySelector('[data-record]')?.textContent ?? '').split('–').map(Number);
    expect(w! + l! + t!).toBeLessThanOrEqual(cats().length);
  });

  it('Last season reads last season\'s goalie row; a goalie with none is left out and named, never filled from this season', () => {
    rater.current = file(season, goalieSeason);
    rater.last = file(season, { 22: [10, 10, 5, 210, 240, 20, 36000, 0, 4, 1] }); // Gus Keeper (21) has no last-season row
    simulate();
    run();
    click('Last season');
    expect(gcell('in', 'W')).toBe('n/a');
    expect(gcell('out', 'W')).toBe('0.50 / GP'); // last season's 5 wins / 10 GP, not this season's 0.30
    expect(gcell('out', 'SO')).toBe('0.00 / GP'); // a real zero stays 0
    expect(notes().join(' ')).toMatch(/Gus Keeper has no games in last season/);
  });

  it('the scoreboard is one block per team (side by side on a wide screen, stacked on a phone by CSS)', () => {
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    run();
    const blocks = document.querySelectorAll('.mp-teams > .mp-team');
    expect([...blocks].map((b) => b.getAttribute('data-side'))).toEqual(['out', 'in']);
    expect(document.querySelector('.mp-results table.tcs-table')).toBeNull();
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\.mp-teams \{[^}]*grid-template-columns: minmax\(0, 1fr\);/); // stacked by default (phone)
    expect(css).toMatch(/@media \(min-width: 561px\) \{ \.mp-teams \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/); // side by side from 561px
  });

  it('the production selector is modestly smaller on a desktop and a phone, with its four choices; no empty row is reserved under it', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\.impact-window button \{[^}]*min-height: 30px;/);
    expect(css).toMatch(/@media \(max-width: 600px\) \{[\s\S]*?\.impact-window button \{ min-height: 34px;/); // still a comfortable touch target
    expect(css).toMatch(/\.impact-slot:empty \{ display: none;/);
    expect(css).not.toMatch(/margin-top: -\d+px; \}\s*\n\.tl-production/); // no negative-margin spacing hack
    expect(css).not.toMatch(/\.impact-basis \{ margin-top: -/);
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    run();
    expect([...document.querySelectorAll('.impact-window button')].map((b) => b.textContent)).toEqual(['Season', 'Last season', 'Last X days', 'Custom range']);
  });
});
