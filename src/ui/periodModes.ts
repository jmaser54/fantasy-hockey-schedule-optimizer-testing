/**
 * The period modes of the Games Optimizer's period bar, and the one a visit starts on. The mode is not saved,
 * so every visit (and reload) starts on `DEFAULT_PERIOD_MODE`. 'week' is Next Week (its window id is relied on
 * elsewhere); 'thisWeek' is the current Monday-Sunday.
 */
export type PeriodMode = 'thisWeek' | 'week' | 'playoffs' | 'custom';
export const PERIOD_MODES: { id: PeriodMode; label: string }[] = [
  { id: 'thisWeek', label: 'This Week' },
  { id: 'week', label: 'Next Week' },
  { id: 'playoffs', label: 'Playoffs' },
  { id: 'custom', label: 'Custom' },
];
/** Owner decision 2026-11-30: a visit starts on This Week (was Next Week). */
export const DEFAULT_PERIOD_MODE: PeriodMode = 'thisWeek';
