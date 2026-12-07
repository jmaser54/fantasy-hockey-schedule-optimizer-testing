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
/** Owner decision 2026-12-07: a visit starts on Next Week (This Week 2026-11-30, Next Week before). The one period bar is shared by every Games Optimizer destination and Trade Lab. */
export const DEFAULT_PERIOD_MODE: PeriodMode = 'week';

/**
 * Entering Playoffs shows Full Playoffs (owner decision 2026-12-07), unless the user chose a round this session. The choice is not saved,
 * and a round saved by an older visit (the old default, Round 1) does not override it.
 */
export const FULL_PLAYOFFS_ID = 'all';
/** The selection to use: in Playoffs the round chosen this session, else Full Playoffs; any other mode uses the saved selection as before. */
export const periodSelection = (mode: PeriodMode, chosenRound: string | null, saved: string): string => (mode === 'playoffs' ? chosenRound ?? FULL_PLAYOFFS_ID : saved);
/** A round button or Lineup card pressed while in Playoffs is a deliberate choice for the session; a selection made in another mode is not a round. */
export const roundChosen = (mode: PeriodMode, current: string | null, selection: string): string | null => (mode === 'playoffs' ? selection : current);

/**
 * Trade Lab opens on Playoffs → Full Playoffs (owner decision 2026-12-06, restored 2026-12-07 after batch 1 removed it by mistake); every other destination starts on `DEFAULT_PERIOD_MODE`.
 * It applies each time Trade Lab opens while the user has made no deliberate period choice this visit (a click on the period toggle, a round button or a Lineup period card; nothing is saved).
 * It is automatic only: leaving Trade Lab untouched gives the other destinations their own period back, and a deliberate choice stands everywhere and is never overridden.
 */
export const shouldApplyTradeLabDefault = (s: { onTradeLab: boolean; deliberate: boolean; applied: boolean }): boolean => s.onTradeLab && !s.deliberate && !s.applied;
/** Leaving Trade Lab while its automatic default is still in place (the user chose nothing): undo it for the other destinations. */
export const shouldRestoreAfterTradeLab = (s: { onTradeLab: boolean; applied: boolean }): boolean => !s.onTradeLab && s.applied;
