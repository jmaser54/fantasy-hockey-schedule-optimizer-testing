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

function simulate(through: string, view = <MatchupView onGoSettings={noop} />): Partial<HarnessBox> {
  state.current = file(through, skaters);
  state.last = file(through, skaters);
  const box: Partial<HarnessBox> = {};
  const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
  render(<Host initial={initial} box={box}>{view}</Host>);
  act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
  click('Lineups');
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
    expect(visible(cellOf('in', 'W'))).toBe('1'); // an accumulated count: the actual wins, not 1.00/GP
    expect(visible(cellOf('out', 'W'))).toBe('0'); // did not play: a real zero accumulated, not his season's rate
    expect(visible(cellOf('out', 'SV%'))).toBe('n/a'); // no shots faced: n/a, not 0
    expect(visible(cellOf('in', 'SO'))).toBe('0');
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
    expect(visible(cellOf('in', 'W/GP'))).toBe('0.60'); // season row 6 / 10, not the log; the unit is in the header
    expect([...document.querySelectorAll('.tcs-table th.tcs-ref')].map((h) => h.textContent!.replace(/\s*\(.*\)$/, ''))).toEqual(['W/GP*', 'SV%*', 'GAA*', 'SO/GP*']);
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

  it('each team\'s players are listed by projected total, independently of the other team (2026-12-22)', () => {
    // Goals: Bruno (2.00) over Aaron (1.00) and Yuri over Xavier; Hits the other way round for the opponent only.
    const hit = (r: [number, ...number[]], h: number) => r.map((v, i) => (i === 7 ? h : v)) as [number, ...number[]];
    const was = { ...skaters };
    Object.assign(skaters, { 1: hit(row(10, 10), 5), 2: hit(row(10, 20), 9), 11: hit(row(10, 10), 30), 12: hit(row(10, 20), 3) });
    try {
      simulate('2027-02-28');
      const names = () => [...breakdown().querySelectorAll('.pp-side')].map((s) => [...s.querySelectorAll('.pp-name .name-link')].map((n) => n.textContent));
      click('Show how Goals is calculated');
      const goals = names();
      expect(goals.map((l) => l.length)).toEqual([2, 2]);
      expect(goals[0]).toEqual(['Bruno Baker', 'Aaron Able']);
      click('Show how Hits is calculated');
      expect(names()).toEqual([['Bruno Baker', 'Aaron Able'], [...goals[1]!].reverse()]);
    } finally {
      Object.assign(skaters, was);
    }
  });

  it('selecting a label on the scoreboard selects it in the breakdown', () => {
    simulate('2027-02-28');
    const label = screen.getByRole('button', { name: 'Show how Assists is calculated' });
    fireEvent.click(label);
    expect(label.getAttribute('aria-pressed')).toBe('true');
    expect(breakdown().querySelector('.pp-cat')!.textContent).toBe('Assists');
    const lit = document.querySelector<HTMLElement>('.mp-target')!;
    expect([lit.dataset.breakdown, document.activeElement]).toEqual(['a', lit]); // both teams' calculation
  });

  it('every number leads to its own team and category, brought into view, focused and outlined alone; equal totals are never confused', () => {
    const was = { ...skaters };
    Object.assign(skaters, { 1: row(10, 10), 2: row(10, 20), 11: row(10, 10), 12: row(10, 20) }); // the two teams project the same goals
    const seen: (string | undefined)[] = [];
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const had = proto.scrollIntoView;
    proto.scrollIntoView = function (this: HTMLElement) { seen.push(this.dataset.breakdown); };
    try {
      simulate('2027-02-28');
      const number = (side: 'in' | 'out', i: number) => document.querySelectorAll<HTMLElement>(`.tcs-table tr[data-side="${side}"] td.tcs-num`)[i]!.querySelector('button')!;
      const labels = [...document.querySelectorAll('.tcs-head button.tcs-cat')].map((b) => /^Show how (.*) is calculated$/.exec(b.getAttribute('aria-label')!)![1]!);
      const goals = labels.indexOf('Goals');
      expect(number('in', goals).textContent).toBe(number('out', goals).textContent);
      expect(number('in', labels.indexOf('Assists')).textContent).toBeTruthy();
      labels.forEach((title, i) => {
        for (const side of ['in', 'out'] as const) {
          const text = number(side, i).textContent;
          seen.length = 0;
          fireEvent.click(number(side, i));
          const lit = [...document.querySelectorAll<HTMLElement>('.mp-target')];
          expect(lit).toHaveLength(1);
          expect(document.activeElement).toBe(lit[0]);
          expect(lit[0]!.classList.contains(`pp-${side}`)).toBe(true);
          expect(lit[0]!.closest('.pp-row')!.querySelector('.pp-cat')!.textContent!.replace('*', '')).toBe(title);
          expect(lit[0]!.querySelector('.pp-total b')!.textContent).toBe(text);
          expect(seen).toEqual([lit[0]!.dataset.breakdown]);
          expect(lit[0]!.dataset.breakdown!.startsWith(`${side}:`)).toBe(true);
          expect(document.querySelector('.mpj, [role="dialog"]')).toBeNull();
        }
      });
      fireEvent.click(number('in', goals)); // the same one twice in a row still works, and leaving it takes the outline away
      seen.length = 0;
      fireEvent.click(number('in', goals));
      expect(seen).toEqual(['in:g']);
      act(() => document.querySelector<HTMLElement>('.tcs-head button.tcs-cat')!.focus());
      expect(document.querySelector('.mp-target')).toBeNull();
    } finally {
      Object.assign(skaters, was);
      if (had) proto.scrollIntoView = had;
      else delete proto.scrollIntoView;
    }
  });

  it('numbers say what they are and where they lead', () => {
    simulate('2027-02-28');
    const label = (side: string) => document.querySelector(`.tcs-table tr[data-side="${side}"] td.tcs-num button`)!.getAttribute('aria-label');
    expect(label('in')).toMatch(/^You [\d.]+: Show how .+ is calculated$/);
    expect(label('out')).toMatch(/^.+ [\d.]+: Show how .+ is calculated$/);
    expect(label('out')).not.toMatch(/^You /);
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
    click('Show how Save Percentage is calculated');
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
    click('Show how Goals-Against Average is calculated');
    expect(breakdown().textContent).toMatch(/2 goals against × 3,600 ÷ 3,600 s on ice = 2\.00/);
    click('Show how Wins is calculated');
    expect(breakdown().textContent).toMatch(/Wins: 1(?!\d| ÷)/); // the sum of the actual wins, in the scoreboard's unit
  });

  it('reference basis: totals under the selected basis; a goalie with no games is named as having none, not as zero', () => {
    state.last = undefined;
    simulate('2027-02-28');
    state.current = file('2027-02-28', skaters);
    click('Show how Wins is calculated');
    expect(breakdown().textContent).toMatch(/Wins: 6 ÷ 10 GP = 0\.60 per game/);
    expect(breakdown().textContent).toMatch(/Actual statistics under the selected production basis/);
  });

  it('a legitimate zero is shown as a zero; a goalie who did not play is marked as such', () => {
    state.logs.set(21, gLog(21, [gRow('p', [1, 0, 1, 0, 25, 30, 5, 3600, 0])]));
    state.logs.set(22, gLog(22, [gRow('m')]));
    simulate(D1);
    click('Show how Shutouts is calculated');
    expect(breakdown().textContent).toMatch(/Shutouts: 0(?!\d| ÷)/);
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
    const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
    render(<Host initial={initial} box={box}><MatchupView onGoSettings={noop} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
    click('Lineups');
    click('Simulate Matchup');
    click('Last Season');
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
    click('Rosters');
    expect(screen.getByTestId('period-bar')).toBeTruthy();
    click('Lineups');
    expect(screen.getByTestId('period-bar')).toBeTruthy();
    click('Matchup Projections');
    const bar = screen.getByTestId('period-bar');
    expect(bar.compareDocumentPosition(document.querySelector('.mp-results h2')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // above the heading
  });

  it('leaving the planner and coming back keeps the selected basis (Last season, Last X days with its days, Custom range with its dates); a new matchup resets it', () => {
    state.current = file('2027-02-28', skaters);
    state.last = file('2027-02-28', skaters);
    const box: Partial<HarnessBox> = {};
    const initial: AppState = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
    let held: RateChoice | undefined;
    function Shell({ show }: { show: boolean }) {
      const [rate, setRate] = useState<RateChoice>({ basis: null, customDays: 30 });
      held = rate;
      return <Host initial={initial} box={box} show={show}><MatchupView onGoSettings={noop} rateChoice={rate} onRateChoice={setRate} /></Host>;
    }
    const { rerender } = render(<Shell show />);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
    click('Lineups');
    click('Simulate Matchup');
    const pressed = () => screen.getAllByRole('button').filter((b) => b.closest('.impact-window') && b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
    expect(pressed()).toEqual(['Season']); // the default for a new session
    click('Last Season');
    rerender(<Shell show={false} />); // navigate away
    rerender(<Shell show />); // and back
    expect(pressed()).toEqual(['Last Season']);
    click('Last X Days');
    fireEvent.change(screen.getByLabelText('Last X Days: number of days'), { target: { value: '14' } });
    rerender(<Shell show={false} />);
    rerender(<Shell show />);
    expect(pressed()).toEqual(['Last X Days']);
    expect((screen.getByLabelText('Last X Days: number of days') as HTMLInputElement).value).toBe('14');
    expect(held).toMatchObject({ basis: 'days', customDays: 14 });
    click('Custom Range');
    fireEvent.change(screen.getByLabelText('Custom Range: from date'), { target: { value: '2027-02-10' } });
    fireEvent.change(screen.getByLabelText('Custom Range: to date'), { target: { value: '2027-02-20' } });
    rerender(<Shell show={false} />);
    rerender(<Shell show />);
    expect(pressed()).toEqual(['Custom Range']);
    expect((screen.getByLabelText('Custom Range: from date') as HTMLInputElement).value).toBe('2027-02-10');
    expect((screen.getByLabelText('Custom Range: to date') as HTMLInputElement).value).toBe('2027-02-20');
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

describe('record, projected saves, breakdown layout and the default period (2026-12-11)', () => {
  const css = () => (require('node:fs') as typeof import('node:fs')).readFileSync('src/styles.css', 'utf8');

  it('the record shows every league category: "8–1–0 · 4 NP" form, no NP when every category is projected', () => {
    simulate('2027-02-28');
    const np = document.querySelector('[data-np]')!;
    expect(np).not.toBeNull(); // the four goalie categories are not projected
    expect(document.querySelector('.tcs-recc')!.textContent).toMatch(/^\d+–\d+–\d+ · 4 NP$/);
    const [w, l, t] = document.querySelector('[data-record]')!.textContent!.split('–').map(Number);
    const configured = document.querySelectorAll('.tcs-table tr.tcs-head th.tcs-num').length; // every league category is a column
    expect(w! + l! + t! + 4).toBe(configured); // the sum equals the configured category count
    expect(document.querySelector('[data-record]')!.getAttribute('aria-label')).toMatch(/4 not projected/);
    expect(document.querySelector('.mp-hint')!.textContent).toBe('Select a category or a number to see how it is calculated. NP = not projected.');
    expect(css()).toMatch(/\.tcs-rec \+ \.tcs-np \{[^}]*font-size: 13px/); // desktop NP count, up from 11px
    expect(css()).toMatch(/max-width: 600px\) \{ \.tcs-rec \+ \.tcs-np \{ margin-top: 1px; font-size: 12px/); // phone, up from 10px
  });

  it('with no goalie categories nothing is "not projected": the familiar record, without "0 NP"', () => {
    state.current = file('2027-02-28', skaters);
    state.last = file('2027-02-28', skaters);
    const box: Partial<HarnessBox> = {};
    const base = initialState();
    const initial: AppState = reducer({ ...base, league, scoring: { ...base.scoring, goalie: [] } }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
    render(<Host initial={initial} box={box}><MatchupView onGoSettings={noop} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
    click('Lineups');
    click('Simulate Matchup');
    expect(document.querySelector('[data-np]')).toBeNull();
    expect(document.querySelector('.tcs-recc')!.textContent).toMatch(/^\d+–\d+–\d+$/);
    expect(document.querySelector('.mp-hint')!.textContent).toBe('Select a category or a number to see how it is calculated.'); // unchanged without NP
  });

  it('projected saves show one decimal (22.5), actual saves are integers, other rates keep two places', () => {
    state.current = file('2027-02-28', skaters, { 21: [10, 10, 6, 250, 270, 20, 36000, 2, 3, 1], 22: [10, 10, 3, 200, 240, 30, 36000, 1, 6, 1] });
    state.last = state.current;
    const box: Partial<HarnessBox> = {};
    const base = initialState();
    const initial: AppState = reducer({ ...base, league, scoring: { ...base.scoring, goalie: ['w', 'sv', 'svpct'] } }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
    render(<Host initial={initial} box={box}><MatchupView onGoSettings={noop} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
    click('Lineups');
    click('Simulate Matchup');
    expect(visible(cellOf('in', 'SV/GP'))).toBe('25.0'); // 250 saves / 10 GP, one decimal
    expect(visible(cellOf('in', 'W/GP'))).toBe('0.60'); // other rates unchanged
    click('Show how Saves is calculated');
    expect(breakdown().textContent).toMatch(/= 25\.0 per game/);
    cleanup();
    state.logs.set(21, gLog(21, [gRow('p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])]));
    state.current = file(D1, skaters);
    const b2: Partial<HarnessBox> = {};
    render(<Host initial={initial} box={b2}><MatchupView onGoSettings={noop} /></Host>);
    act(() => b2.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } }));
    click('Lineups');
    click('Simulate Matchup');
    expect(visible(cellOf('in', 'SV'))).toBe('30'); // actual accumulated saves: an integer
  });

  it('the breakdown is side by side on a desktop and stacked below that, with no inner scrolling', () => {
    const c = css();
    expect(c).toMatch(/\.mp-bd-sides \{ grid-template-columns: minmax\(0, 1fr\); \}/); // stacked by default (phones)
    expect(c).toMatch(/@media \(min-width: 900px\) \{ \.mp-bd-sides \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); \}/);
    expect(c).not.toMatch(/\.mp-bd-sides[^}]*overflow-x: ?(auto|scroll)/);
    simulate('2027-02-28');
    click('Show how Goals is calculated');
    const sides = [...breakdown().querySelectorAll('.mp-bd-sides > .pp-side')];
    expect(sides.map((x) => (x.classList.contains('pp-in') ? 'you' : 'opponent'))).toEqual(['you', 'opponent']); // You first (left), the opponent second (right)
  });

  it('the marker room is small enough that the scoreboard does not need scrolling on ~900px windows', () => {
    const c = css();
    expect(c).toMatch(/\.tcs-table\.tcs-flags tbody td\.tcs-num \{ padding-left: 2px; padding-right: 14px; \}/);
    expect(c).not.toMatch(/padding-right: 24px/);
    expect(c).toMatch(/\.tcs \{ max-width: 100%; position: relative; \}/); // the sr-only spans are clipped by the scroll area, not the page
  });

  it('a new Matchup Planner opens on This Week (the saved period of an existing one is still restored)', () => {
    const app = (require('node:fs') as typeof import('node:fs')).readFileSync('src/ui/App.tsx', 'utf8');
    expect(app).toMatch(/feature === 'tradeLab' \? \{ mode: 'playoffs', round: null \} : \{ mode: 'thisWeek', round: null \}/);
    expect(app).toMatch(/if \(saved\) return \{ pick: restoreSavedPeriod\(saved,/); // an existing matchup's own period comes first
  });
});

describe('Matchup Projections sections (2026-12-21)', () => {
  it('Projected Production Rate sits above the production-rate controls and Projected Production above the category table; no period / opponent summary line', () => {
    simulate(D1);
    const heads = [...document.querySelectorAll('.tcs-section .tl-card-head h3')].map((h) => h.textContent);
    expect(heads).toEqual(['Projected Production Rate', 'Projected Production']);
    const [rateHead, prodHead] = [...document.querySelectorAll('.tcs-section .tl-card-head')];
    expect(rateHead!.querySelector('.impact-window')).toBeTruthy(); // the four-way production-rate choice is in the first section
    expect(prodHead!.querySelector('.impact-window')).toBeNull();
    expect(prodHead!.nextElementSibling?.querySelector('.tcs-table') ?? prodHead!.nextElementSibling?.classList.contains('tcs')).toBeTruthy(); // the category table follows its heading
    expect(document.querySelector('.tl-lead')).toBeNull();
    expect(document.body.textContent).not.toMatch(/You vs |This Week · /);
  });

  it('the breakdown says each skater is counted for the games in the selected lineup, with the period name', () => {
    simulate(D1);
    click('Show how Goals is calculated');
    expect(breakdown().textContent).toMatch(/Counts only the games each skater is in the selected lineup for \(This Week\)\./);
  });
});
