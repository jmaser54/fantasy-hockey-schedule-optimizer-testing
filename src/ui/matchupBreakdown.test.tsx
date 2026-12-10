// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { Host, league, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { GOALIE_NOTE_MATCHUP, GOALIE_NOTE_REFERENCE, INCOMPLETE_NOTE } from './MatchupResults.tsx';
import type { RateChoice } from './TradeImpact.tsx';

// Matchup Planner (2026-12-10): goalie actual accumulated statistics, category breakdowns, markers, orientation, period bar and the kept production-rate choice.
const D1 = '2027-03-01';
// gp g a pts ppp shp sog hit blk pim pm fow toi ppg shg gwg fol hat
const row = (gp: number, g: number): [number, ...number[]] => [gp, g, 0, g, 0, 0, gp * 3, 0, 0, 0, 0, 0, gp * 1200, 0, 0, 0, 0, 0];
// goalie row: gp gs w sv sa ga toi so l otl
const GOALIES = { 21: [10, 10, 6, 250, 270, 20, 36000, 2, 3, 1], 22: [10, 10, 3, 200, 240, 30, 36000, 1, 6, 1] } as Record<number, [number, ...number[]]>;
const file = (through: string, skaters: Record<number, [number, ...number[]]>, goalies = GOALIES): PlayerRaterFile =>
  ({ gamesThrough: through, skaters: Object.fromEntries(Object.entries(skaters).map(([id, s]) => [`nhl-${id}`, { pos: 'F', s }])), goalies: Object.fromEntries(Object.entries(goalies).map(([id, s]) => [`nhl-${id}`, { s }])) }) as unknown as PlayerRaterFile;

const state = vi.hoisted(() => ({ current: undefined as unknown, last: undefined as unknown, logs: new Map<number, unknown>() }));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: state.current }),
}));
vi.mock('./useRateSources.ts', () => ({
  lastSeasonOf: () => '20252026',
  useRateSources: (_sel: unknown, current: unknown) => ({ ready: true, lastSeason: '20252026', sources: { current, last: state.last } }),
}));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: (id: number) => state.logs.get(id) }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.logs.clear();
});

const skaters = { 1: row(10, 10), 2: row(10, 20), 11: row(10, 10), 12: row(10, 20) };
const gRow = (status: 'p' | 'm' | 'u', v: (number | null)[] = []): GameLogRow => [D1, 'OPP', 1, 'GKA', status, ...v] as GameLogRow;
const gLog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: D1, nhlId, kind: 'G', games });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const noop = () => {};

function simulate(through: string, view = <MatchupView onGoSettings={noop} onGoRoster={noop} onGoLineup={noop} />): Partial<HarnessBox> {
  state.current = file(through, skaters);
  state.last = file(through, skaters);
  const box: Partial<HarnessBox> = {};
  const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', ids: ['a', 'b', 'gk'] });
  render(<Host initial={initial} box={box}>{view}</Host>);
  act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x', 'y', 'gx'] } }));
  click('Daily Lineup');
  click('Simulate Matchup');
  return box;
}
const visible = (el: Element | null | undefined) => { if (!el) return undefined; const c = el.cloneNode(true) as Element; c.querySelectorAll('.sr-only').forEach((n) => n.remove()); return c.textContent; };
const cellOf = (side: 'in' | 'out', cat: string) => document.querySelector(`.tcs-table tbody tr[data-side="${side}"] td[data-cat="${cat}"]`);
const breakdown = () => document.getElementById('mp-breakdown')!;

describe('goalie statistics once the period has days played', () => {
  const played = () => {
    // Gus Keeper (21, mine): 30 saves on 32 shots, 2 GA, 3,600 s, a win on D1. Gil Xeno (22, opponent): did not appear.
    state.logs.set(21, gLog(21, [gRow('p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])]));
    state.logs.set(22, gLog(22, [gRow('m')]));
  };

  it('shows the goalies\' accumulated matchup numbers (not season totals) with the accumulated-statistics note', () => {
    played();
    simulate(D1);
    expect(visible(cellOf('in', 'SV%'))).toBe((30 / 32).toFixed(3)); // the log, not the season's 250 / 270
    expect(visible(cellOf('in', 'GAA'))).toBe('2.00');
    expect(visible(cellOf('in', 'W'))).toBe('1.00/GP');
    expect(visible(cellOf('out', 'W'))).toBe('n/a'); // did not play: nothing to divide by, not 0 and not his season
    const note = document.querySelector('[data-goalie-note]')!;
    expect(note.textContent).toBe(`* ${GOALIE_NOTE_MATCHUP}`);
    expect(GOALIE_NOTE_MATCHUP).toBe('Goalie statistics are actual accumulated matchup statistics, not projections, and are excluded from the matchup record.');
    // not projected, no winner, not in the record
    for (const c of document.querySelectorAll('td[data-not-projected]')) expect(c.querySelector('b, .delta-pos, .delta-neg')).toBeNull();
  });

  it('no day played yet: the reference note and the production-basis totals', () => {
    played();
    simulate('2027-02-28');
    expect(document.querySelector('[data-goalie-note]')!.textContent).toBe(`* ${GOALIE_NOTE_REFERENCE}`);
    expect(GOALIE_NOTE_REFERENCE).toBe('Goalie statistics are actual stats shown for reference and are not projected; they are not included in the matchup record.');
    expect(visible(cellOf('in', 'W'))).toBe('0.60/GP'); // season row 6 / 10, not the log
  });

  it('skater actual-to-date is unchanged: the same skater table whichever goalie basis is shown', () => {
    played();
    simulate(D1);
    const skaterCells = () => [...document.querySelectorAll('.tcs-table tbody td[data-cat]:not([data-not-projected])')].map((c) => visible(c));
    const a = skaterCells();
    cleanup();
    state.logs.clear();
    simulate(D1);
    expect(skaterCells()).toEqual(a);
  });
});

describe('category breakdowns', () => {
  it('a skater category: both teams\' players with their own calculation, You first', () => {
    simulate('2027-02-28');
    click('Show how Goals is calculated');
    const bd = within(breakdown());
    expect(bd.getByText('Aaron Able')).toBeTruthy();
    expect(bd.getByText('Xavier Xu')).toBeTruthy();
    const sides = [...breakdown().querySelectorAll('.pp-side')];
    expect(sides[0]!.classList.contains('pp-in')).toBe(true); // the user's team first, as in the scoreboard
    expect(breakdown().textContent).toMatch(/1\.00 × 2 = 2\.0/); // Aaron: 1 goal per game x 2 games to play
  });

  it('selecting a label on the scoreboard selects it in the breakdown (aria-pressed on both)', () => {
    simulate('2027-02-28');
    const label = screen.getByRole('button', { name: 'Show how Assists is calculated' });
    fireEvent.click(label);
    expect(label.getAttribute('aria-pressed')).toBe('true');
    expect(within(breakdown()).getByRole('button', { name: 'A' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('every category of the scoreboard can be selected, goalie categories included', () => {
    simulate('2027-02-28');
    const heads = [...document.querySelectorAll('.tcs-table tr.tcs-head th.tcs-num')];
    expect(heads.length).toBeGreaterThan(8);
    for (const th of heads) {
      const btn = th.querySelector('button.tcs-cat')!;
      expect(btn).not.toBeNull();
      fireEvent.click(btn);
      expect(btn.getAttribute('aria-pressed')).toBe('true');
      expect(breakdown().querySelector('.pp-row')).not.toBeNull();
    }
  });

  it('SV%: the saves and shots against behind each goalie and the combined figure, from the matchup log', () => {
    state.logs.set(21, gLog(21, [gRow('p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])]));
    state.logs.set(22, gLog(22, [gRow('p', [1, 0, 1, 0, 20, 30, 10, 3600, 0])]));
    simulate(D1);
    click('Show how Save percentage is calculated');
    const text = breakdown().textContent!;
    expect(text).toMatch(/Gus Keeper/);
    expect(text).toMatch(/30 saves ÷ 32 shots against = 0\.938/);
    expect(text).toMatch(/20 saves ÷ 30 shots against = 0\.667/);
    expect(text).toMatch(/Actual statistics the goalies accumulated on the matchup days already played/);
    expect(text).toMatch(/Not projected/);
  });

  it('GAA: goals against x 3,600 over seconds on ice; a per-game category shows total over games played', () => {
    state.logs.set(21, gLog(21, [gRow('p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])]));
    simulate(D1);
    click('Show how Goals-against average is calculated');
    expect(breakdown().textContent).toMatch(/2 goals against × 3,600 ÷ 3,600 s on ice = 2\.00/);
    click('Show how Wins is calculated');
    expect(breakdown().textContent).toMatch(/Wins: 1 ÷ 1 GP = 1\.00\/GP/);
  });

  it('reference basis: totals under the selected basis; a goalie with no games is named as having none, not as zero', () => {
    state.last = undefined;
    simulate('2027-02-28');
    state.current = file('2027-02-28', skaters);
    click('Show how Wins is calculated');
    expect(breakdown().textContent).toMatch(/Wins: 6 ÷ 10 GP = 0\.60\/GP/);
    expect(breakdown().textContent).toMatch(/Actual statistics under the selected production basis/);
  });

  it('a legitimate zero is shown as a zero; a goalie who did not play is marked as such', () => {
    state.logs.set(21, gLog(21, [gRow('p', [1, 0, 1, 0, 25, 30, 5, 3600, 0])]));
    state.logs.set(22, gLog(22, [gRow('m')]));
    simulate(D1);
    click('Show how Shutouts is calculated');
    expect(breakdown().textContent).toMatch(/Shutouts: 0 ÷ 1 GP = 0\.00\/GP/);
    expect(breakdown().textContent).toMatch(/Did not play \(0 GP\)/);
  });

  it('missing data stays distinguishable: an unavailable goalie is not a zero', () => {
    state.logs.set(21, gLog(21, [gRow('u')]));
    state.logs.set(22, gLog(22, [gRow('p', [1, 1, 0, 0, 20, 22, 2, 3600, 0])]));
    simulate(D1);
    click('Show how Wins is calculated');
    expect(breakdown().textContent).toMatch(/Game data unavailable/);
    expect(document.querySelector('.tcs-flag')).toBeNull(); // ** is about the production-rate period; this gap is named in the unavailable-data note instead
    expect(document.querySelector('.pp-note:not([data-goalie-note])')!.textContent).toMatch(/Gus Keeper: some statistics are unavailable/);
  });
});

describe('markers, orientation and the missing-player explanation', () => {
  it('** marks only the affected team\'s own cell, a single * only the goalie labels; the notes carry the matching markers', () => {
    state.current = file('2027-02-28', skaters);
    state.last = file('2027-02-28', { 1: row(10, 10), 11: row(10, 10), 12: row(10, 20) }); // Bruno Baker (mine) has no last-season row
    const box: Partial<HarnessBox> = {};
    const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', ids: ['a', 'b', 'gk'] });
    render(<Host initial={initial} box={box}><MatchupView onGoSettings={noop} onGoRoster={noop} onGoLineup={noop} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x', 'y', 'gx'] } }));
    click('Daily Lineup');
    click('Simulate Matchup');
    click('Last season');
    const flagged = [...document.querySelectorAll('.tcs-table .tcs-flag')];
    expect(flagged.length).toBeGreaterThan(0);
    for (const f of flagged) {
      expect(f.textContent).toBe('**');
      expect(f.closest('tr')!.getAttribute('data-side')).toBe('in'); // only my team's values are affected
      expect(f.closest('td')!.parentElement!.querySelectorAll('.tcs-flag').length).toBeGreaterThan(0);
    }
    expect(document.querySelectorAll('.tcs-table tbody tr[data-side="out"] .tcs-flag')).toHaveLength(0); // the opponent's values are not marked
    expect(cellOf('in', 'G')?.querySelector('.tcs-flag')).not.toBeNull();
    expect(cellOf('out', 'G')?.querySelector('.tcs-flag')).toBeNull();
    expect(visible(document.querySelector('.tcs-table tfoot td[data-impact][data-cat="G"]'))).toMatch(/^[−-]4\.0$/); // You (2.0) minus the opponent (6.0), unchanged by the new order
    // the goalie category labels carry the single asterisk, never the double one
    const goalieHeads = [...document.querySelectorAll('.tcs-table th.tcs-ref')];
    expect(goalieHeads.length).toBeGreaterThan(0);
    for (const th of goalieHeads) expect(th.querySelector('.tcs-mark')!.textContent).toBe('*');
    const notes = [...document.querySelectorAll('.pp-note')].map((n) => n.textContent);
    expect(notes.some((n) => n === `** ${INCOMPLETE_NOTE}`)).toBe(true);
    expect(INCOMPLETE_NOTE).toBe('Projection is incomplete because one or more rostered players have no statistics for the selected production-rate period. Available player statistics are included; missing statistics are not counted as zero.');
    // order: the italic missing-player message, then the * note, then the ** note
    const order = [...document.querySelectorAll('.pp-note')].map((n) => (n.classList.contains('pp-missing') ? 'missing' : n.hasAttribute('data-goalie-note') ? '*' : n.hasAttribute('data-incomplete-note') ? '**' : 'other'));
    expect(order.slice(0, 3)).toEqual(['missing', '*', '**']);
    expect(document.querySelector('.pp-missing em')!.textContent).toBe('Players without games during the selected historical production-rate period (Bruno Baker) are excluded from projections, not counted as zero.');
  });

  it('no missing players: no italic message and no ** (the one-asterisk goalie note stays)', () => {
    simulate('2027-02-28');
    expect(document.querySelector('.pp-missing')).toBeNull();
    expect(document.querySelector('.tcs-flag')).toBeNull();
    expect(document.querySelector('[data-incomplete-note]')).toBeNull();
    expect(document.querySelector('[data-goalie-note]')).not.toBeNull();
  });

  it('the user\'s team is the left column on a phone and the first row on a desktop; the difference is still You minus the opponent', () => {
    simulate('2027-02-28');
    const rows = [...document.querySelectorAll('.tcs-table tbody tr[data-side]')];
    expect(rows.map((r) => r.getAttribute('data-side'))).toEqual(['in', 'out']);
    expect(rows.map((r) => r.getAttribute('data-pos'))).toEqual(['first', 'last']);
    // the phone grid places the first row in the left team column
    const css = require('node:fs').readFileSync(require('node:path').resolve(process.cwd(), 'src/styles.css'), 'utf8') as string;
    expect(css).toMatch(/tr\[data-pos="first"\] th\.tcs-names \{ grid-column: 2;/);
    expect(css).toMatch(/tr\[data-pos="last"\] th\.tcs-names \{ grid-column: 3;/);
  });
});

describe('period bar and the kept production-rate choice', () => {
  it('the global period bar is at the top on every stage, results included', () => {
    simulate('2027-02-28');
    expect(screen.getByTestId('period-bar')).toBeTruthy(); // results
    click('Opponent Roster');
    expect(screen.getByTestId('period-bar')).toBeTruthy();
    click('Daily Lineup');
    expect(screen.getByTestId('period-bar')).toBeTruthy();
    click('Matchup Projections');
    const bar = screen.getByTestId('period-bar');
    expect(bar.compareDocumentPosition(document.querySelector('.mp-results h2')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // above the heading
  });

  it('leaving the planner and coming back keeps the selected basis (Last season, Last X days with its days, Custom range with its dates); a new matchup resets it', () => {
    state.current = file('2027-02-28', skaters);
    state.last = file('2027-02-28', skaters);
    const box: Partial<HarnessBox> = {};
    const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', ids: ['a', 'b', 'gk'] });
    let held: RateChoice | undefined;
    function Shell({ show }: { show: boolean }) {
      const [rate, setRate] = useState<RateChoice>({ basis: null, customDays: 30 });
      held = rate;
      return <Host initial={initial} box={box} show={show}><MatchupView onGoSettings={noop} onGoRoster={noop} onGoLineup={noop} rateChoice={rate} onRateChoice={setRate} /></Host>;
    }
    const { rerender } = render(<Shell show />);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', ids: ['x', 'y', 'gx'] } }));
    click('Daily Lineup');
    click('Simulate Matchup');
    const pressed = () => screen.getAllByRole('button').filter((b) => b.closest('.impact-window') && b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
    expect(pressed()).toEqual(['Season']); // the default for a new session
    click('Last season');
    rerender(<Shell show={false} />); // navigate away
    rerender(<Shell show />); // and back
    expect(pressed()).toEqual(['Last season']);
    click('Last X days');
    fireEvent.change(screen.getByLabelText('Last X days: number of days'), { target: { value: '14' } });
    rerender(<Shell show={false} />);
    rerender(<Shell show />);
    expect(pressed()).toEqual(['Last X days']);
    expect((screen.getByLabelText('Last X days: number of days') as HTMLInputElement).value).toBe('14');
    expect(held).toMatchObject({ basis: 'days', customDays: 14 });
    click('Custom range');
    fireEvent.change(screen.getByLabelText('Custom range: from date'), { target: { value: '2027-02-10' } });
    fireEvent.change(screen.getByLabelText('Custom range: to date'), { target: { value: '2027-02-20' } });
    rerender(<Shell show={false} />);
    rerender(<Shell show />);
    expect(pressed()).toEqual(['Custom range']);
    expect((screen.getByLabelText('Custom range: from date') as HTMLInputElement).value).toBe('2027-02-10');
    expect((screen.getByLabelText('Custom range: to date') as HTMLInputElement).value).toBe('2027-02-20');
    // a genuinely new matchup returns to the default
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    click('New Matchup');
    expect(held).toEqual({ basis: null, customDays: 30 });
  });

  it('the app owns the choice in memory and hands it to the planner; Trade Lab\'s own selection is not touched', () => {
    const fs = require('node:fs') as typeof import('node:fs');
    const app = fs.readFileSync('src/ui/App.tsx', 'utf8');
    expect(app).toMatch(/const \[mpRate, setMpRate\] = useState<RateChoice>/);
    expect(app).toMatch(/rateChoice=\{mpRate\} onRateChoice=\{setMpRate\}/);
    expect(fs.readFileSync('src/ui/Trades.tsx', 'utf8')).not.toMatch(/mpRate/);
  });
});
