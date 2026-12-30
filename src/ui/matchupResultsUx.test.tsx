// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { Host, league, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { INCOMPLETE_NOTE as INCOMPLETE } from './MatchupResults.tsx';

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
const view = <MatchupView onGoSettings={() => {}} />;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function simulate(): Partial<HarnessBox> {
  const box: Partial<HarnessBox> = {};
  const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
  render(<Host initial={initial} box={box}>{view}</Host>);
  act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
  click('Lineups');
  return box;
}
const run = () => click('Simulate Matchup');
const cellEl = (side: 'in' | 'out', cat: string) => document.querySelector(`.tcs-table tbody tr[data-side="${side}"] td[data-cat="${cat}"]`);
// A cell's visible text: the value and its marker (the screen-reader-only words are left out).
const visible = (el: Element | null | undefined) => { if (!el) return undefined; const c = el.cloneNode(true) as Element; c.querySelectorAll('.sr-only').forEach((n) => n.remove()); return c.textContent; };
const cell = (side: 'in' | 'out', cat: string) => visible(cellEl(side, cat));
const deltaOf = (cat: string) => document.querySelector(`.tcs-table tfoot td[data-impact][data-cat="${cat}"]`)?.textContent;
const cats = () => [...document.querySelectorAll('.tcs-table tr.tcs-head th.tcs-num:not(.tcs-ref)')].map((th) => th.textContent!);
const notes = () => [...document.querySelectorAll('.pp-note')].map((n) => n.textContent ?? '');

describe('lineup disclaimer (owner request 2026-12-22)', () => {
  it('sits under the Matchup Projections heading, before the results, and only on that stage', () => {
    const text = 'For accurate matchup projections, set both teams’ lineups for every day of the matchup, including past days.';
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    expect(screen.queryByText(text)).toBeNull(); // Lineups
    run();
    const note = screen.getByText(text);
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(screen.getByRole('heading', { name: 'Matchup Projections' }), note)).toBe(true);
    expect(before(note, document.querySelector('.tcs-table')!)).toBe(true);
    click('Rosters');
    expect(screen.queryByText(text)).toBeNull();
  });
});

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
    expect(notes().join(' ')).not.toMatch(/Players without games|Projection is incomplete/);
  });

  it('Last season, one of MY players has no last-season games: my totals still count the others, marked ** and explained; never zero, never another basis', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 10), 11: row(10, 10), 12: row(10, 20) }); // b (nhl 2) has no last-season row
    simulate();
    run();
    click('Last Season');
    expect(cell('in', 'G')).toBe('2.0**'); // a's last-season 1 goal per game x 2 days; b's season rate (2.0) was not substituted and he is not counted as 0
    expect(cell('out', 'G')).not.toMatch(/\*|n\/a/); // the opponent side is complete
    expect(document.querySelector('.pp-missing em')?.textContent).toBe('Players without games during the selected historical production-rate period (Bruno Baker) are excluded from projections, not counted as zero.');
    expect(document.querySelector('[data-incomplete-note]')?.textContent).toBe(`** ${INCOMPLETE}`);
    // the incomplete category is still compared on its usable totals: 2.0 against 6.0 is a loss by 4.0, and it counts in the record
    expect(deltaOf('G')).toMatch(/4\.0/);
    expect(cellEl('out', 'G')?.querySelector('b')?.textContent).toBe('6.0');
    const [w, l, t] = (document.querySelector('[data-record]')?.textContent ?? '').split('–').map(Number);
    expect(l).toBeGreaterThanOrEqual(1);
    expect(w! + l! + t!).toBeGreaterThan(0);
  });

  it('the same for the OPPONENT side', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 10), 2: row(10, 20), 11: row(10, 10) }); // y (nhl 12) has no last-season row
    simulate();
    run();
    click('Last Season');
    expect(cell('out', 'G')).toMatch(/^\d+\.\d\*\*$/);
    expect(cell('in', 'G')).not.toMatch(/\*|n\/a/);
    expect(document.querySelector('.pp-missing em')?.textContent).toMatch(/\(Yuri Young\)/);
  });

  it('a legitimate zero stays a zero and decides like any total; nobody missing means no marks and no notes', () => {
    rater.current = file(season);
    rater.last = file({ 1: row(10, 0), 2: row(10, 0), 11: row(10, 10), 12: row(10, 20) });
    simulate();
    run();
    click('Last Season');
    expect(cell('in', 'G')).toBe('0.0');
    expect(cell('out', 'G')).not.toMatch(/\*|n\/a/);
    expect(cellEl('out', 'G')?.querySelector('b')).not.toBeNull(); // the opponent wins goals
    expect(notes().join(' ')).not.toMatch(/Players without games|incomplete/);
    expect(document.querySelector('.pp-missing, [data-incomplete-note]')).toBeNull();
  });

  it('nobody on a side has data: n/a, not zero', () => {
    rater.current = file(season);
    rater.last = file({ 11: row(10, 10), 12: row(10, 20) });
    simulate();
    run();
    click('Last Season');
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
  const gcell = (side: 'in' | 'out', cat: string) => cell(side, cat);

  it('goalie categories show each team\'s actual values, labelled Not projected: no winner, no emphasis, not in the record', () => {
    rater.current = file(season, goalieSeason);
    rater.last = file(season, goalieSeason);
    simulate();
    run();
    // goalie categories are columns of the SAME main table (rows of the phone layout), after the skater categories
    const table = document.querySelector('.tcs-table')!;
    const heads = [...table.querySelectorAll('tr.tcs-head th.tcs-num')].map((th) => th.textContent!.replace(/\s*\(.*\)$/, ''));
    expect(heads.slice(-4)).toEqual(['W/GP*', 'SV%*', 'GAA*', 'SO/GP*']); // a per-game rate carries /GP in its header
    expect(document.querySelectorAll('.mp-goalie-table, [aria-label="Goalie categories"]')).toHaveLength(0); // no separate table below
    expect(gcell('in', 'W/GP')).toBe('0.60'); // 6 wins / 10 GP: no /GP in the cell
    expect(gcell('out', 'W/GP')).toBe('0.30');
    expect(gcell('in', 'SV%')).toBe((250 / 270).toFixed(3));
    expect(gcell('out', 'SV%')).toBe((200 / 240).toFixed(3));
    expect(gcell('in', 'GAA')).toBe('2.00'); // 20 x 3600 / 36000
    expect(gcell('out', 'GAA')).toBe('3.00');
    expect(gcell('in', 'SO/GP')).toBe('0.20');
    expect(document.querySelector('.tcs-table')!.textContent).not.toMatch(/\d\/GP/); // never a value such as 0.60/GP
    // not projected: no winner styling, no difference, not in the record
    const goalieCells = [...table.querySelectorAll('td[data-not-projected]')];
    expect(goalieCells.length).toBeGreaterThanOrEqual(12);
    for (const c of goalieCells) expect(c.querySelector('b, strong, .delta-pos, .delta-neg')).toBeNull();
    for (const c of table.querySelectorAll('tfoot td[data-not-projected]')) expect(c.textContent).toBe('—');
    const [w, l, t] = (document.querySelector('[data-record]')?.textContent ?? '').split('–').map(Number);
    expect(w! + l! + t!).toBeLessThanOrEqual(cats().length);
    // the asterisk on the goalie rows is explained by the note below the table, which starts with the same asterisk
    const note = document.querySelector('[data-goalie-note]')!;
    expect(note.textContent).toBe('* Goalie statistics are actual stats shown for reference and are not projected; they are not included in the matchup record.');
    expect(document.body.textContent).not.toMatch(/ndetermined/); // the old wording is gone everywhere on the page
    expect(table.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('goalie values do not change winners or the record: removing every goalie leaves the same skater comparison', () => {
    rater.current = file(season, goalieSeason);
    rater.last = file(season);
    simulate();
    run();
    const rec = document.querySelector('[data-record]')?.textContent;
    const deltas = cats().map(deltaOf);
    cleanup();
    rater.current = file(season, {});
    simulate();
    run();
    expect(document.querySelector('[data-record]')?.textContent).toBe(rec);
    expect(cats().map(deltaOf)).toEqual(deltas);
  });

  it('Last season reads last season\'s goalie row; a goalie with none is left out and named, never filled from this season', () => {
    rater.current = file(season, goalieSeason);
    rater.last = file(season, { 22: [10, 10, 5, 210, 240, 20, 36000, 0, 4, 1] }); // Gus Keeper (21) has no last-season row
    simulate();
    run();
    click('Last Season');
    expect(gcell('in', 'W/GP')).toBe('n/a');
    expect(gcell('out', 'W/GP')).toBe('0.50'); // last season's 5 wins / 10 GP, not this season's 0.30
    expect(gcell('out', 'SO/GP')).toBe('0.00'); // a real zero stays 0
    expect(document.querySelector('.pp-missing em')?.textContent).toMatch(/\(Gus Keeper\)/);
    expect(document.querySelector('[data-incomplete-note]')).toBeNull(); // an n/a value is not an incomplete one: nothing to mark
  });

  it('the scoreboard is the established comparison table: a row per team, a column per category, the difference under them and the record; no stacked team cards', () => {
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    run();
    expect(document.querySelectorAll('.tcs-table tbody tr[data-side]')).toHaveLength(2);
    expect([...document.querySelectorAll('.tcs-table tbody tr[data-side] th.tcs-names')].map((e) => e.textContent)).toEqual(['My Team', 'Opponent']); // the user's team first (left column on a phone, top row on a desktop)
    expect(document.querySelector('.mp-teams, .mp-team, .mp-board')).toBeNull();
    expect(screen.queryByText(/won–lost–tied/)).toBeNull();
    expect(document.querySelector('[data-record]')).not.toBeNull();
    expect(cell('in', 'G')).toBe(cell('out', 'G')); // a tie: neither is bold (winner styling is covered by the Last season zero test)
    expect(cellEl('in', 'G')?.querySelector('b')).toBeNull();
  });

  it('names the user’s side by the saved team name, else "My Team": the switch, the scoreboard, the number labels; never "You"', () => {
    rater.current = file(season);
    rater.last = file(season);
    const box = simulate();
    const side = () => screen.getByRole('group', { name: 'Team' }).querySelector('button')!.textContent;
    const heading = () => document.querySelector('.tcs-table tbody tr[data-side="in"] th.tcs-names')!.textContent;
    const label = () => document.querySelector('.tcs-table tr[data-side="in"] td.tcs-num button')!.getAttribute('aria-label');
    expect(side()).toBe('My Team');
    act(() => box.dispatch!({ type: 'setTeamName', name: 'Puck Dynasty' }));
    expect(side()).toBe('Puck Dynasty');
    run();
    expect(heading()).toBe('Puck Dynasty');
    expect(label()).toMatch(/^Puck Dynasty [\d.]+: Show how /);
    expect(document.body.textContent).not.toMatch(/\bYou\b|Your team/);
    act(() => box.dispatch!({ type: 'setTeamName', name: '   ' }));
    expect(heading()).toBe('My Team');
  });

  it('the production selector is modestly smaller on a desktop and a phone, with its four choices; no empty row is reserved under it', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(css).toMatch(/\.impact-window button \{[^}]*min-height: 28px;/);
    expect(css).toMatch(/@media \(max-width: 600px\) \{[\s\S]*?\.impact-window button \{ min-height: 32px;/); // still a comfortable touch target
    expect(css).toMatch(/\.impact-slot:empty \{ display: none;/);
    expect(css).not.toMatch(/margin-top: -\d+px; \}\s*\n\.tl-production/); // no negative-margin spacing hack
    expect(css).not.toMatch(/\.impact-basis \{ margin-top: -/);
    rater.current = file(season);
    rater.last = file(season);
    simulate();
    run();
    expect([...document.querySelectorAll('.impact-window button')].map((b) => b.textContent)).toEqual(['Season', 'Last Season', 'Last X Days', 'Custom Range']);
  });
});
