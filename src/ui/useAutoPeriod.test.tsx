// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { PeriodDestination, PeriodPick } from './periodModes.ts';
import { useAutoPeriod } from './useAutoPeriod.ts';

const ROUND = 'r2';
const defaultFor = (f: 'tradeLab' | 'matchup'): PeriodPick => (f === 'tradeLab' ? { mode: 'playoffs', round: null } : { mode: 'playoffs', round: ROUND });

/** Hosts the same wiring as App's Ready: real state for mode/round, the hook driven by a destination, deliberate choices through `chose`. */
function host(initial: PeriodPick) {
  return renderHook(
    ({ dest }: { dest: PeriodDestination }) => {
      const [pick, setPick] = useState<PeriodPick>(initial);
      const { chose } = useAutoPeriod({ dest, pick, apply: setPick, defaultFor });
      return { pick, choose: (p: PeriodPick) => { chose(); setPick(p); } };
    },
    { initialProps: { dest: 'other' as PeriodDestination } },
  );
}
const go = (h: ReturnType<typeof host>, dest: PeriodDestination) => act(() => h.rerender({ dest }));
const nextWeek: PeriodPick = { mode: 'week', round: null };

describe('automatic period ownership (Trade Lab / Matchup Planner)', () => {
  it('Scenario A: GO Next Week -> Trade Lab -> Matchup -> GO restores Next Week', () => {
    const h = host(nextWeek);
    go(h, 'tradeLab');
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: null });
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: ROUND });
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });
  it('Scenario B: GO Next Week -> Matchup -> Trade Lab -> GO restores Next Week', () => {
    const h = host(nextWeek);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: ROUND });
    go(h, 'tradeLab');
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: null });
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });
  it('restores an exact non-default pick made without a deliberate choice', () => {
    const start: PeriodPick = { mode: 'playoffs', round: 'r1' };
    const h = host(start);
    go(h, 'matchup');
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: ROUND });
    go(h, 'tradeLab');
    go(h, 'other');
    expect(h.result.current.pick).toEqual(start);
  });
  it('each feature on its own applies its default and restores on leaving', () => {
    for (const f of ['tradeLab', 'matchup'] as const) {
      const h = host(nextWeek);
      go(h, f);
      expect(h.result.current.pick).toEqual(defaultFor(f));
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
    expect(h.result.current.pick).toEqual({ mode: 'playoffs', round: ROUND });
    go(h, 'other');
    expect(h.result.current.pick).toEqual(nextWeek);
  });
});
