import { useEffect, useRef, useState } from 'react';
import { HEALTHY, INJURY_CHOICES, injuryBadge, injuryLabel, isOutStatus, setInjuryOverride } from '../domain/injury.ts';
import type { Player } from '../domain/types.ts';
import { useApp } from './context.ts';

/**
 * The one place a player's injury status is edited (2026-12-15), now a small chip in the Player Card's header line (2026-12-16): the effective status, tapped to open a compact menu of
 * statuses (and "Reset" while a manual status is set, which returns to ESPN's). No text says where a status came from (2026-12-16). It writes only the user's manual status (`injuryOverrides`); it never touches IR placement, rosters or lineups. Kept apart from
 * PlayerCard.tsx, which makes no roster changes at all. While the menu is open it marks itself (`data-injury-open`) so the card's Escape closes the menu first, not the card.
 */
export function InjuryEditor({ player }: { player: Player }) {
  const { state, dispatch } = useApp();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const manual = player.injurySource === 'manual';
  const status = player.injuryStatus;
  // The Player Card's status menu calls NHL injured reserve just "IR" (owner decision 2026-12-22); the status itself and its readable name elsewhere are unchanged.
  const choices = [...INJURY_CHOICES.map((c) => (c.status === 'INJURY_RESERVE' ? { ...c, label: 'IR' } : c)), ...(status && !INJURY_CHOICES.some((c) => c.status === status) ? [{ status, label: injuryLabel(status) }] : [])];
  const set = (overrides: typeof state.injuryOverrides) => {
    dispatch({ type: 'setInjuryOverrides', overrides });
    setOpen(false);
  };
  return (
    <span className="injury-ctl" ref={wrap} data-injury-open={open ? 'true' : undefined}>
      <button
        type="button"
        className="inj-chip"
        data-status={status ? (isOutStatus(status) ? 'out' : 'dtd') : 'healthy'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Injury status: ${injuryLabel(status)}`}
        title="Injury status"
        onClick={() => setOpen((o) => !o)}
      >
        {status ? injuryBadge(status) : 'Healthy'}
        <svg viewBox="0 0 10 6" width="8" height="5" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="injury-pop" role="menu" aria-label="Injury status">
          {choices.map((c) => (
            <button key={c.status} type="button" role="menuitemradio" aria-checked={(status ?? HEALTHY) === c.status} onClick={() => set(setInjuryOverride(state.injuryOverrides, player, c.status))}>
              {c.label}
            </button>
          ))}
          {manual && (
            <button type="button" role="menuitem" className="injury-pop-reset" onClick={() => set(setInjuryOverride(state.injuryOverrides, player, null))}>
              Reset
            </button>
          )}
        </div>
      )}
    </span>
  );
}
