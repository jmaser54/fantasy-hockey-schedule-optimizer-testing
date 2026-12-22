// @vitest-environment jsdom
/** Games Optimizer → Schedules → your players on a team (the expanded list): an NHL health tag follows the positions; a fantasy IR slot adds no marker (owner decisions 2026-12-22). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RankingsView } from './Rankings.tsx';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { reducer } from '../state/appState.ts';

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TEAMS = [{ id: 'AAA', name: 'Alpha Aces' }, { id: 'BBB', name: 'Bravo Bears' }, { id: 'CCC', name: 'Charlie Cats' }];
/** Opens every team's "your players" list and returns the text of each. */
function lists(espn: Record<string, string>, tweak?: (s: ReturnType<typeof seeded>) => ReturnType<typeof seeded>) {
  cleanup();
  const box: Partial<HarnessBox> = {};
  render(<Host initial={tweak ? tweak(seeded()) : seeded()} box={box} espn={espn} teams={TEAMS as never}><RankingsView onGoRoster={() => {}} /></Host>);
  const out: string[] = [];
  for (const b of screen.getAllByRole('button', { name: /of your players on/ })) {
    fireEvent.click(b);
    out.push(document.querySelector('.team-players')!.textContent!);
  }
  return out.join(' | ');
}

describe('expanded "your players" list', () => {
  it('an NHL IR player shows [IR] after the positions, inside the parentheses', () => {
    expect(lists({ a: 'INJURY_RESERVE' })).toMatch(/Aaron Able \(C \[IR\]\)/);
  });
  it('each other status shows its own tag once; healthy players show none', () => {
    const text = lists({ a: 'INJURY_RESERVE', b: 'DAY_TO_DAY', c: 'SUSPENSION' });
    expect(text).toMatch(/Aaron Able \(C \[IR\]\)/);
    expect(text).toMatch(/Bruno Baker \(C \[DTD\]\)/);
    expect(text).toMatch(/Carl Cole \(C \[SSPD\]\)/);
    expect(lists({ a: 'OUT' })).toMatch(/Aaron Able \(C \[O\]\)/);
    expect(text.match(/\[IR\]/g)).toHaveLength(1);
    expect(lists({})).not.toMatch(/\[/);
  });
  it('a fantasy IR slot alone adds no marker', () => {
    const text = lists({}, (s) => reducer(s, { type: 'updateEntry', id: 'a', patch: { onIr: true } } as never));
    expect(text).not.toMatch(/\[IR\]/);
    // In an IR slot with another NHL status, the tag is the NHL status, not the slot.
    expect(lists({ a: 'DAY_TO_DAY' }, (s) => reducer(s, { type: 'updateEntry', id: 'a', patch: { onIr: true } } as never))).toMatch(/Aaron Able \(C \[DTD\]\)/);
  });
  it('[Q] shows for questionable', () => {
    expect(lists({ a: 'QUESTIONABLE' })).toMatch(/Aaron Able \(C \[Q\]\)/);
  });
  it('a manual status wins over the reported one, in both directions', () => {
    const manual = (status: string) => (s: ReturnType<typeof seeded>) => ({ ...s, injuryOverrides: { 'nhl-1': status } });
    expect(lists({}, manual('INJURY_RESERVE'))).toMatch(/Aaron Able \(C \[IR\]\)/);
    expect(lists({ a: 'INJURY_RESERVE' }, manual('ACTIVE'))).toMatch(/Aaron Able \(C\)/);
  });
});
