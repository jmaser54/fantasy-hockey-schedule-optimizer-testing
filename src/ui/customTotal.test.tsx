// @vitest-environment jsdom
/**
 * Custom "Total" breakdown (owner decision 2026-12-22): with the existing Total option selected, Games Optimizer → Schedules shows one column per custom period (creation order), then Total, then the contextual columns,
 * like Full Playoffs. The Total counts each calendar date once (the union of the periods' dates), computed from the games on those dates, never by adding the period columns. The inline overlap note shows only
 * when periods overlap.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eachDate } from '../domain/dates.ts';
import { CustomEditor, type PeriodControls } from './App.tsx';
import type { Window } from './context.ts';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { CUSTOM_TOTAL_ID, periodsOverlap } from './periodModes.ts';
import { RankingsView } from './Rankings.tsx';
import { D1, D2, Host, seeded, type HarnessBox } from './simHarness.tsx';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TEAMS = [{ id: 'AAA', name: 'Alpha Aces' }, { id: 'ZZZ', name: 'Zed Zebras' }, { id: 'BBB', name: 'Bravo Bears' }];
type P = { id: string; name: string; start: string; end: string };
const win = (p: P): Window => ({ id: p.id, name: p.name, start: p.start, end: p.end, dates: eachDate(p.start, p.end) });
/** The windows the app builds for Custom mode (App.tsx `customWindows`): each period, then the Total over their unique dates. */
function customWindows(periods: P[], total: boolean): Window[] {
  const out = periods.map(win);
  const all = [...new Set(out.flatMap((w) => w.dates))].sort();
  if (total && all.length) out.push({ id: CUSTOM_TOTAL_ID, name: 'Total', start: all[0]!, end: all[all.length - 1]!, dates: all });
  return out;
}
function Scoped({ windows, selected }: { windows: Window[]; selected: Window }) {
  const root = useApp();
  const ctx: AppCtx = { ...root, selected, windows, playoffWindows: [] };
  return <Ctx.Provider value={ctx}><RankingsView onGoRoster={() => {}} /></Ctx.Provider>;
}
/** Renders Schedules for the Total (or one period) and returns the first table's headings and each team's cells. */
function table(periods: P[], total = true, pick: string = CUSTOM_TOTAL_ID, teams = TEAMS) {
  const windows = customWindows(periods, total);
  render(<Host initial={seeded()} box={{} as Partial<HarnessBox>} teams={teams}><Scoped windows={windows} selected={windows.find((w) => w.id === pick)!} /></Host>);
  const t = document.querySelector('table.team-table:not(.sh-strip):not(.sh-cap)')!;
  const heads = [...t.querySelector('thead')!.querySelectorAll('th')].map((th) => th.textContent!.replace(/\s+/g, ' ').trim());
  const rows = new Map([...t.querySelectorAll('tbody tr')].map((tr) => [tr.querySelector('.team-abbr')!.textContent!, [...tr.children].map((c) => c.textContent!.trim())]));
  return { heads, rows, cell: (team: string, head: string) => rows.get(team)![heads.indexOf(head)] };
}
/** 16 teams make a four-game night a light night (a night is light when it has at most a quarter as many games as the league has teams). */
const SIXTEEN = [...TEAMS, ...Array.from({ length: 13 }, (_, i) => ({ id: `F${String(i).padStart(2, '0')}`, name: `Filler ${i}` }))];
const p = (id: string, name: string, start: string, end: string): P => ({ id, name, start, end });

describe('Custom Total breakdown in Schedules', () => {
  it('non-overlapping periods: one column per period in creation order, then Total, then Light-Night Games and Your Players', () => {
    const t = table([p('1', 'Second Day', D2, D2), p('2', 'First Day', D1, D1)]);
    expect(t.heads).toEqual(['#', 'Team', 'Second Day', 'First Day', 'Total', 'Light-Night Games', 'Your Players']); // creation order, not date order
    expect(t.cell('AAA', 'Second Day')).toBe('1');
    expect(t.cell('AAA', 'First Day')).toBe('1');
    expect(t.cell('AAA', 'Total')).toBe('2');
  });
  it('overlapping periods count the shared date once in the Total (not the sum of the columns)', () => {
    const t = table([p('1', 'A', D1, D1), p('2', 'B', D1, D2)]);
    expect([t.cell('AAA', 'A'), t.cell('AAA', 'B'), t.cell('AAA', 'Total')]).toEqual(['1', '2', '2']);
    expect(t.cell('BBB', 'Total')).toBe('2');
  });
  it('a period contained in another, and several overlaps at once, still count each date once', () => {
    const contained = table([p('1', 'Whole', D1, D2), p('2', 'Inside', D2, D2)]);
    expect([contained.cell('AAA', 'Whole'), contained.cell('AAA', 'Inside'), contained.cell('AAA', 'Total')]).toEqual(['2', '1', '2']);
    cleanup();
    const many = table([p('1', 'One', D1, D2), p('2', 'Two', D1, D1), p('3', 'Three', D2, D2), p('4', 'Four', D1, D2)]);
    expect([many.cell('AAA', 'One'), many.cell('AAA', 'Two'), many.cell('AAA', 'Three'), many.cell('AAA', 'Four'), many.cell('AAA', 'Total')]).toEqual(['2', '1', '1', '2', '2']);
  });
  it('the Light-Night total uses the unique dates too (D1 and D2 are light nights with four games: overlap does not double it)', () => {
    const t = table([p('1', 'A', D1, D2), p('2', 'B', D1, D2)], true, CUSTOM_TOTAL_ID, SIXTEEN);
    expect(t.cell('AAA', 'Light-Night Games')).toBe('2');
  });
  it('without the Total option, or on a single period, the table keeps its single Games column (Total removed leaves nothing extra)', () => {
    const noTotal = table([p('1', 'A', D1, D1), p('2', 'B', D1, D2)], false, '2');
    expect(noTotal.heads).toEqual(['#', 'Team', 'Games', 'Light-Night Games', 'Your Players']);
    cleanup();
    const single = table([p('1', 'A', D1, D1), p('2', 'B', D1, D2)], true, '2'); // a period selected while Total exists
    expect(single.heads).toEqual(['#', 'Team', 'Games', 'Light-Night Games', 'Your Players']);
    expect(single.cell('AAA', 'Games')).toBe('2');
  });
  it('editing, renaming, adding and deleting periods changes the columns and the Total with them; an incomplete period adds none', () => {
    const before = table([p('1', 'A', D1, D1)]);
    expect([before.heads[2], before.heads[3]]).toEqual(['A', 'Total']);
    cleanup();
    const edited = table([p('1', 'Renamed', D1, D2)]);
    expect([edited.heads[2], edited.cell('AAA', 'Renamed'), edited.cell('AAA', 'Total')]).toEqual(['Renamed', '2', '2']);
    cleanup();
    const added = table([p('1', 'A', D1, D1), p('2', 'B', D2, D2)]);
    expect([added.cell('AAA', 'Total')]).toEqual(['2']);
    cleanup();
    const deleted = table([p('2', 'B', D2, D2)]);
    expect([deleted.heads.slice(2, 4), deleted.cell('AAA', 'Total')]).toEqual([['B', 'Total'], '1']);
    cleanup();
    const incomplete = table([p('1', 'A', D1, D1), p('2', '', '', '')].filter((x) => x.start));
    expect(incomplete.heads.slice(2, 4)).toEqual(['A', 'Total']);
  });
});

describe('overlap detection and the inline note', () => {
  it('periodsOverlap: touching ranges share a date; separate, adjacent, contained and chained ranges are told apart', () => {
    expect(periodsOverlap([])).toBe(false);
    expect(periodsOverlap([{ start: '2027-03-01', end: '2027-03-03' }])).toBe(false);
    expect(periodsOverlap([{ start: '2027-03-01', end: '2027-03-03' }, { start: '2027-03-04', end: '2027-03-05' }])).toBe(false); // adjacent, no shared date
    expect(periodsOverlap([{ start: '2027-03-01', end: '2027-03-03' }, { start: '2027-03-03', end: '2027-03-05' }])).toBe(true); // share March 3
    expect(periodsOverlap([{ start: '2027-03-01', end: '2027-03-09' }, { start: '2027-03-03', end: '2027-03-04' }])).toBe(true); // contained
    expect(periodsOverlap([{ start: '2027-03-06', end: '2027-03-08' }, { start: '2027-03-01', end: '2027-03-02' }, { start: '2027-03-02', end: '2027-03-03' }])).toBe(true); // unsorted
  });
  const NOTE = 'Overlapping dates are counted only once in the combined total.';
  function Editor({ periods, total }: { periods: P[]; total: boolean }) {
    const [customPeriods, setCustomPeriods] = useState(periods);
    const [customTotal, setCustomTotal] = useState(total);
    const controls = { mode: 'custom', setMode: () => {}, customPeriods, setCustomPeriods, customTotal, setCustomTotal } as unknown as PeriodControls;
    return <CustomEditor {...controls} />;
  }
  it('shows only while the Total is on and periods overlap; no toast, and Add Total / Remove Total keep working', () => {
    render(<Editor periods={[p('1', 'A', D1, D1), p('2', 'B', D1, D2)]} total={false} />);
    expect(screen.queryByText(NOTE)).toBeNull(); // Total off
    fireEvent.click(screen.getByRole('button', { name: 'Add Total' }));
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Total' }));
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
    render(<Editor periods={[p('1', 'A', D1, D1), p('2', 'B', D2, D2)]} total />);
    expect(screen.queryByText(NOTE)).toBeNull(); // no overlap
    fireEvent.change(screen.getByLabelText('A end date'), { target: { value: D2 } });
    expect(screen.getByText(NOTE)).toBeTruthy(); // editing a period into an overlap shows it
    fireEvent.click(screen.getByRole('button', { name: 'Delete B' }));
    expect(screen.queryByText(NOTE)).toBeNull(); // deleting the other period removes it
  });
});
