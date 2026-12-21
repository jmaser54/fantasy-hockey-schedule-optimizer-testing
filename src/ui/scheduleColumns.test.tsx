// @vitest-environment jsdom
/** Games Optimizer → Schedules (2026-12-22): the all-rounds "Full Playoffs" context column is not shown for a single round or a custom period; Full Playoffs keeps its round columns and Total. */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Window } from './context.ts';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { RankingsView } from './Rankings.tsx';
import { Host, seeded, window2, type HarnessBox } from './simHarness.tsx';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const r1: Window = { id: 'r1', name: 'Round 1', start: window2.start, end: window2.start, dates: [window2.start] };
const r2: Window = { id: 'r2', name: 'Round 2', start: window2.end, end: window2.end, dates: [window2.end] };
const all: Window = { id: 'all', name: 'Full Playoffs', start: window2.start, end: window2.end, dates: [...window2.dates] };
const custom: Window = { id: 'c-1', name: 'My custom period', start: window2.start, end: window2.end, dates: [...window2.dates] };

function Scoped({ selected }: { selected: Window }) {
  const root = useApp();
  const ctx: AppCtx = { ...root, selected, windows: [selected], playoffWindows: [r1, r2, all] };
  return <Ctx.Provider value={ctx}><RankingsView onGoRoster={() => {}} /></Ctx.Provider>;
}
const headers = (selected: Window) => {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={seeded()} box={box}><Scoped selected={selected} /></Host>);
  return [...document.querySelectorAll('table thead th')].map((th) => th.textContent?.replace(/\s+/g, ' ').trim());
};

describe('Schedules columns by period', () => {
  it('an individual playoff round has no Full Playoffs column', () => {
    const h = headers(r1);
    expect(h).toContain('Games');
    expect(h.some((t) => /Full Playoffs/.test(t ?? ''))).toBe(false);
  });
  it('a custom period has no Full Playoffs column', () => {
    const h = headers(custom);
    expect(h).toContain('Games');
    expect(h.some((t) => /Full Playoffs/.test(t ?? ''))).toBe(false);
  });
  it('the Full Playoffs view keeps its round columns and Total', () => {
    const h = headers(all);
    expect(h).toEqual(expect.arrayContaining(['Round 1', 'Round 2', 'Total']));
  });
  it('the Round and Light-Night headings and their body cells share the centered column class (alignment, 2026-12-22); Total and Your Players keep theirs', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box} teams={[{ id: 'AAA', name: 'Alpha Aces' }, { id: 'BBB', name: 'Bravo Bears' }]}><Scoped selected={all} /></Host>);
    const ths = [...document.querySelector('table:not(.sh-cap) thead')!.querySelectorAll('th')];
    const firstRow = [...document.querySelector('table:not(.sh-cap) tbody tr')!.children];
    expect(ths.length).toBe(firstRow.length);
    ths.forEach((th, i) => {
      const t = th.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      const centered = /^Round \d|^Light-Night/.test(t);
      expect(th.classList.contains('ctr'), `${t} heading`).toBe(centered);
      expect(firstRow[i]!.classList.contains('ctr'), `${t} cell`).toBe(centered);
    });
  });
});
