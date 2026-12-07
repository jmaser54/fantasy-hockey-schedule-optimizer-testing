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

/**
 * Trade Lab opens on Playoffs → Full Playoffs (owner decision 2026-12-06): full-playoff impact is the main use, and This Week can show zeros when no games remain.
 * It applies each time Trade Lab opens, while the user has made no deliberate period choice this visit (a click on the period toggle, a round button or a Lineup period card; nothing here
 * is saved), and it is automatic only: leaving Trade Lab untouched gives the other destinations their own period back (they keep This Week as the visit's default). A saved round other than the first-run default is a deliberate choice and is kept: only the untouched default round is shown as Full Playoffs.
 */
export const FULL_PLAYOFFS_ID = 'all';
export const shouldApplyTradeLabDefault = (s: { onTradeLab: boolean; deliberate: boolean; applied: boolean }): boolean => s.onTradeLab && !s.deliberate && !s.applied;
/** Leaving Trade Lab while its automatic default is still in place (the user chose nothing): undo it for the other destinations. */
export const shouldRestoreAfterTradeLab = (s: { onTradeLab: boolean; applied: boolean }): boolean => !s.onTradeLab && s.applied;
export const tradeLabSelection = (saved: string, firstRoundId: string | undefined, fullDefault: boolean): string => (fullDefault && saved === firstRoundId ? FULL_PLAYOFFS_ID : saved);
