// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Player } from '../domain/types.ts';
import { reducer } from '../state/appState.ts';
import { LineupView } from './Lineup.tsx';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(cleanup);

const LONG: Player = { id: 'lp', name: 'Michael Brandsegg-Nygård', team: 'AAA', positions: ['C', 'LW', 'RW'], eligibilitySource: 'nhl', nhlId: 99 };

/** Team Schedule is the Lineup tab's default view. Aaron: NHL IR; Bruno: day-to-day; Carl: healthy; the long-named three-position player: suspended. */
function mount(espn: Record<string, string> = { a: 'INJURY_RESERVE', b: 'DAY_TO_DAY', lp: 'SUSPENSION' }, onIr = false) {
  const box: Partial<HarnessBox> = {};
  let state = seeded();
  state = reducer(state, { type: 'addPlayers', source: 'import', ids: ['lp'] });
  if (onIr) state = { ...state, roster: state.roster.map((e) => (e.playerId === 'c' ? { ...e, onIr: true } : e)) };
  render(<Host initial={state} box={box} current extra={[LONG]} espn={espn}><LineupView onGoRoster={() => {}} /></Host>);
}
const row = (name: string) => [...document.querySelectorAll('.sg-row')].find((r) => r.querySelector('.name-link, .sg-pname')?.textContent?.startsWith(name)) as HTMLElement;

describe('Team Schedule player rows (owner request 2026-12-22)', () => {
  it('the name is alone on the first line; the second line is every position, comma-separated, then the NHL badge', () => {
    mount();
    for (const [name, positions, tag] of [['Aaron Able', 'C', '[IR]'], ['Bruno Baker', 'C', '[DTD]'], ['Carl Cole', 'C', ''], ['Michael Brandsegg-Nygård', 'C, LW, RW', '[SSPD]']] as const) {
      const r = row(name);
      expect(r, name).toBeTruthy();
      const first = r.querySelector('.sg-pname')!;
      const meta = r.querySelector('.sg-meta')!;
      expect(first.textContent, name).toBe(name); // the name only (no badge, no positions); the link's text is still the full name
      // Exactly two lines: the first name, then everything after the first space.
      const [fn, ...rest] = name.split(' ');
      expect(first.querySelector('.sg-first')!.textContent, name).toBe(fn);
      expect(first.querySelector('.sg-last')!.textContent, name).toBe(rest.join(' '));
      expect(meta.textContent!.trim(), name).toBe(tag ? `${positions} ${tag}` : positions);
      expect(meta.querySelector('.sg-pos')!.textContent).toBe(positions);
      expect(meta.querySelector('.inj-badge')?.textContent ?? '').toBe(tag);
      if (tag) expect(meta.lastElementChild!.classList.contains('inj-badge')).toBe(true); // the badge directly follows the positions
    }
  });
  it('positions are plain text: no shaded `.pos` label, and no IR-slot marker at all', () => {
    mount(undefined, true);
    expect(document.querySelectorAll('.sg-row .pos').length).toBe(0);
    expect(document.querySelectorAll('.sg-row .badge').length).toBe(0); // the fantasy-IR "IR" badge is gone
    expect(document.querySelector('.sg-table')!.textContent).not.toMatch(/\[F-IR\]|F-IR/);
    const carl = row('Carl Cole'); // moved to an IR slot, healthy by the NHL: no badge of any kind
    expect(carl.querySelector('.sg-meta')!.textContent!.trim()).toBe('C');
  });
  it('badge colors: red for NHL IR and Suspended, amber for day-to-day; healthy has none', () => {
    mount();
    expect((row('Aaron Able').querySelector('.inj-badge') as HTMLElement).dataset.out).toBe('true');
    expect((row('Michael Brandsegg-Nygård').querySelector('.inj-badge') as HTMLElement).dataset.out).toBe('true');
    expect((row('Bruno Baker').querySelector('.inj-badge') as HTMLElement).dataset.out).toBe('false');
    expect(row('Carl Cole').querySelector('.inj-badge')).toBeNull();
  });
  it('the Games Optimizer summary above it keeps its headline and Skaters / Goalies facts (shared with Matchup Planner)', () => {
    mount();
    const sum = document.querySelector('.lu-summary')!;
    expect(sum.querySelector('h2')!.textContent!.replace(/\s+/g, ' ')).toMatch(/^\d+ of \d+ scheduled games fit your lineup$/);
    expect(sum.querySelector('.lu-facts')!.textContent).toMatch(/^Skaters \d+\/\d+ · Goalies \d+\/\d+$/);
  });
  it('names split first / last on every row, including compound and single-word names, and stay one link', () => {
    mount();
    for (const r of document.querySelectorAll('.sg-row')) {
      const nm = r.querySelector('.sg-pname')!;
      expect(nm.querySelectorAll('.sg-first').length).toBe(1);
      expect(nm.querySelectorAll('.sg-last').length).toBe(1);
      expect(nm.querySelectorAll('button.name-link').length).toBe(1);
    }
  });
});
