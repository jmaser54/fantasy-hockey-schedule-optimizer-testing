import { useCallback, useEffect, useRef } from 'react';
import { autoPeriodStep, NO_AUTO_PERIOD, type AutoDefault, type AutoPeriod, type PeriodDestination, type PeriodPick } from './periodModes.ts';

const samePick = (a: PeriodPick, b: PeriodPick) => a.mode === b.mode && a.round === b.round;

/**
 * Runs `autoPeriodStep` when the destination changes (Trade Lab / Matchup Planner / anything else): the single owner of the automatic period defaults. `pick` is the committed period of the
 * render that changed the destination; `apply` sets it. `chose()` records a deliberate period choice. `settled(pick)` is false while an applied period has not yet reached the screen, so
 * a period a feature saves is never the one that was shown for a moment before its default took effect. The step is idempotent, so a repeated effect run changes nothing.
 */
export function useAutoPeriod(args: { dest: PeriodDestination; pick: PeriodPick; apply: (p: PeriodPick) => void; defaultFor: (feature: 'tradeLab' | 'matchup') => AutoDefault }): { chose: () => void; settled: (pick: PeriodPick) => boolean; restore: (pick: PeriodPick) => void } {
  const deliberate = useRef(false);
  const auto = useRef<AutoPeriod>(NO_AUTO_PERIOD);
  const awaiting = useRef<PeriodPick | null>(null);
  const latest = useRef(args);
  latest.current = args;
  useEffect(() => {
    const { pick, apply, defaultFor } = latest.current;
    const r = autoPeriodStep(auto.current, args.dest, deliberate.current, pick, defaultFor);
    auto.current = r.next;
    if (r.apply) {
      awaiting.current = samePick(r.apply, pick) ? null : r.apply;
      apply(r.apply);
    }
  }, [args.dest]);
  const chose = useCallback(() => {
    deliberate.current = true;
    auto.current = NO_AUTO_PERIOD;
    awaiting.current = null;
  }, []);
  const settled = useCallback((pick: PeriodPick) => {
    if (!awaiting.current) return true;
    if (!samePick(pick, awaiting.current)) return false;
    awaiting.current = null;
    return true;
  }, []);
  /** Applies a period the user asked for by opening saved work (a saved Matchup scenario, 2026-12-23): a deliberate choice, applied like a default so `settled` holds back until it shows. */
  const restore = useCallback((pick: PeriodPick) => {
    deliberate.current = true;
    auto.current = NO_AUTO_PERIOD;
    awaiting.current = samePick(pick, latest.current.pick) ? null : pick;
    latest.current.apply(pick);
  }, []);
  return { chose, settled, restore };
}
