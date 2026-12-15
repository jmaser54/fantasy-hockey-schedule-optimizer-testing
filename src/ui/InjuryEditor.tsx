import { useEffect, useRef, useState } from 'react';
import { HEALTHY, INJURY_CHOICES, injuryBadge, injuryLabel, isOutStatus, reportedStatusOf, setInjuryOverride } from '../domain/injury.ts';
import type { Player } from '../domain/types.ts';
import { useApp } from './context.ts';

/**
 * The one place a player's injury status is edited (2026-12-15), now a small chip in the Player Card's header line (2026-12-16): the effective status, tapped to open a compact menu of
 * statuses with ESPN's reported one and "Use ESPN" inside it. It writes only the user's manual status (`injuryOverrides`); it never touches IR placement, rosters or lineups. Kept apart from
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
  const reported = reportedStatusOf(player);
  const manual = player.injurySource === 'manual';
  const status = player.injuryStatus;
  const choices = [...INJURY_CHOICES, ...(status && !INJURY_CHOICES.some((c) => c.status === status) ? [{ status, label: injuryLabel(status) }] : [])];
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
        title={manual ? 'Injury status (set by you)' : 'Injury status'}
        onClick={() => setOpen((o) => !o)}
      >
        {status ? injuryBadge(status) : 'Healthy'}
        {manual && <span aria-hidden="true">*</span>}
        <svg viewBox="0 0 10 6" width="8" height="5" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="injury-pop" role="menu" aria-label="Injury status">
          {choices.map((c) => (
            <button key={c.status} type="button" role="menuitemradio" aria-checked={(status ?? HEALTHY) === c.status} onClick={() => set(setInjuryOverride(state.injuryOverrides, player, c.status))}>
              {c.label}
            </button>
          ))}
          <div className="injury-pop-src">{manual ? `Set by you · ESPN: ${reported ? injuryLabel(reported) : 'no injury'}` : status ? 'From ESPN' : 'ESPN: no injury'}</div>
          {manual && (
            <button type="button" role="menuitem" className="injury-pop-reset" onClick={() => set(setInjuryOverride(state.injuryOverrides, player, null))}>
              Use ESPN
            </button>
          )}
        </div>
      )}
    </span>
  );
}
