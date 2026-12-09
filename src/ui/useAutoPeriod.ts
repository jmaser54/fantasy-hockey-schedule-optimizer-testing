import { useCallback, useEffect, useRef } from 'react';
import { autoPeriodStep, NO_AUTO_PERIOD, type AutoPeriod, type PeriodDestination, type PeriodPick } from './periodModes.ts';

/**
 * Runs `autoPeriodStep` when the destination changes (Trade Lab / Matchup Planner / anything else): the single owner of the automatic period defaults. `mode` and `round` are the committed
 * pick of the render that changed the destination; `apply` sets both. `chose()` records a deliberate period choice. The step is idempotent, so a repeated effect run changes nothing.
 */
export function useAutoPeriod(args: { dest: PeriodDestination; pick: PeriodPick; apply: (p: PeriodPick) => void; defaultFor: (feature: 'tradeLab' | 'matchup') => PeriodPick }): { chose: () => void } {
  const deliberate = useRef(false);
  const auto = useRef<AutoPeriod>(NO_AUTO_PERIOD);
  const latest = useRef(args);
  latest.current = args;
  useEffect(() => {
    const { pick, apply, defaultFor } = latest.current;
    const r = autoPeriodStep(auto.current, args.dest, deliberate.current, pick, defaultFor);
    auto.current = r.next;
    if (r.apply) apply(r.apply);
  }, [args.dest]);
  const chose = useCallback(() => {
    deliberate.current = true;
    auto.current = NO_AUTO_PERIOD;
  }, []);
  return { chose };
}
