// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { AutoDefault, PeriodDestination, PeriodPick } from './periodModes.ts';
import { useAutoPeriod } from './useAutoPeriod.ts';

const THIS_WEEK: PeriodPick = { mode: 'thisWeek', round: null };
const FULL_PLAYOFFS: PeriodPick = { mode: 'playoffs', round: null };
const nextWeek: PeriodPick = { mode: 'week', round: null };

/** Hosts the same wiring as App's Ready: real state for the period, the hook driven by a destination, deliberate choices through `chose`. `saved` plays the period a feature saved with its work. */
function host(initial: PeriodPick, saved: { tradeLab?: PeriodPick; matchup?: PeriodPick } = {}) {
  const defaultFor = (f: 'tradeLab' | 'matchup'): AutoDefault => (saved[f] ? { pick: saved[f]!, restored: true } : { pick: f === 'tradeLab' ? FULL_PLAYOFFS : THIS_WEEK });
  return renderHook(
    ({ dest }: { dest: PeriodDestination }) => {
      const [pick, setPick] = useState<PeriodPick>(initial);
      const { chose, settled, restore } = useAutoPeriod({ dest, pick, apply: setPick, defaultFor });
      return { pick, restore, settled: () => settled(pick), choose: (p: PeriodPick) => { chose(); setPick(p); } };
    },
    { initialProps: { dest: 'other' as PeriodDestination } },
  );
}
const go = (h: ReturnType<typeof host>, dest: PeriodDestination) => act(() => h.rerender({ dest }));

describe('automatic period ownership (Trade Lab / Matchup Planner)', () => {
  it('Scenario A: GO Next Week -> Trade Lab -> Matchup -> GO restores Next Week', () => {
    const h = host(nextWeek);
    go(h, 'tradeLab');
    expect(h.result.current.pick).toEqual(FULL_PLAYOFFS);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });
  it('Scenario B: GO Next Week -> Matchup -> Trade Lab -> GO restores Next Week', () => {
    const h = host(nextWeek);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    go(h, 'tradeLab');
    expect(h.result.current.pick).toEqual(FULL_PLAYOFFS);
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });
  it('the Matchup Planner opens on This Week when it has no saved period; Trade Lab keeps Playoffs, Full Playoffs', () => {
    const m = host(nextWeek);
    go(m, 'matchup');
    expect(m.result.current.pick).toEqual(THIS_WEEK);
    const t = host(nextWeek);
    go(t, 'tradeLab');
    expect(t.result.current.pick).toEqual(FULL_PLAYOFFS);
  });
  it('restores an exact non-default pick made without a deliberate choice', () => {
    const start: PeriodPick = { mode: 'playoffs', round: 'r1' };
    const h = host(start);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    go(h, 'tradeLab');
    go(h, 'other');
    expect(h.result.current.pick).toEqual(start);
  });
  it('each feature on its own applies its default and restores on leaving', () => {
    for (const [f, want] of [['tradeLab', FULL_PLAYOFFS], ['matchup', THIS_WEEK]] as const) {
      const h = host(nextWeek);
      go(h, f);
      expect(h.result.current.pick).toEqual(want);
      go(h, 'other');
      expect(h.result.current.pick).toEqual(nextWeek);
    }
  });
  it('a manual choice inside either feature survives navigation and is never overwritten', () => {
    for (const f of ['tradeLab', 'matchup'] as const) {
      const other = f === 'tradeLab' ? 'matchup' : 'tradeLab';
      const h = host(nextWeek);
      go(h, f);
      act(() => h.result.current.choose({ mode: 'custom', round: null }));
      go(h, other);
      expect(h.result.current.pick).toEqual({ mode: 'custom', round: null });
      go(h, 'other');
      expect(h.result.current.pick).toEqual({ mode: 'custom', round: null });
      go(h, f);
      expect(h.result.current.pick).toEqual({ mode: 'custom', round: null });
    }
  });
  it('repeated switching neither accumulates nor corrupts the saved pick', () => {
    const h = host(nextWeek);
    for (let i = 0; i < 4; i++) {
      go(h, 'tradeLab');
      go(h, 'matchup');
      go(h, 'tradeLab');
      go(h, 'matchup');
      go(h, 'other');
      expect(h.result.current.pick).toEqual(nextWeek);
    }
  });
  it('a second visit after returning applies the default again', () => {
    const h = host(nextWeek);
    go(h, 'matchup');
    go(h, 'other');
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });

  describe('a feature\'s own saved period (the planned matchup, the last simulated trade)', () => {
    const SAVED: PeriodPick = { mode: 'playoffs', round: 'r2' };
    it('is shown on returning, even after a deliberate choice elsewhere, and the visit\'s own pick comes back on leaving', () => {
      const h = host(nextWeek, { matchup: SAVED });
      act(() => h.result.current.choose({ mode: 'custom', round: null })); // a deliberate choice in Games Optimizer
      go(h, 'matchup');
      expect(h.result.current.pick).toEqual(SAVED);
      go(h, 'other');
      expect(h.result.current.pick).toEqual({ mode: 'custom', round: null });
    });
    it('replaces the default for a feature with saved work, and only for that feature', () => {
      const h = host(nextWeek, { matchup: SAVED });
      go(h, 'tradeLab');
      expect(h.result.current.pick).toEqual(FULL_PLAYOFFS);
      go(h, 'matchup');
      expect(h.result.current.pick).toEqual(SAVED);
      go(h, 'other');
      expect(h.result.current.pick).toEqual(nextWeek);
    });
    it('a deliberate choice inside the feature stands and is what the feature saves afterwards', () => {
      const h = host(nextWeek, { matchup: SAVED });
      go(h, 'matchup');
      act(() => h.result.current.choose(nextWeek));
      go(h, 'other');
      expect(h.result.current.pick).toEqual(nextWeek);
    });
  });

  it('settled() is false until an applied period has reached the screen, so a feature never saves the period shown before its default', () => {
    const h = host(nextWeek);
    expect(h.result.current.settled()).toBe(true);
    go(h, 'matchup'); // effect applies This Week; the render that follows shows it
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    expect(h.result.current.settled()).toBe(true);
  });
  it('restore() (opening a saved Matchup scenario) applies the saved pick as a deliberate choice, and settled() holds back until it shows', () => {
    const h = host(nextWeek);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual(THIS_WEEK);
    act(() => {
      h.result.current.restore(FULL_PLAYOFFS);
      expect(h.result.current.settled()).toBe(false); // the previous render's pick: the feature must not save it over the restored period
    });
    expect(h.result.current.pick).toEqual(FULL_PLAYOFFS);
    expect(h.result.current.settled()).toBe(true);
    go(h, 'other');
    expect(h.result.current.pick).toEqual(FULL_PLAYOFFS);
  });
});
