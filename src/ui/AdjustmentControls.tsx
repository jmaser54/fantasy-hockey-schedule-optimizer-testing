/** The ways into and out of player adjustments that the Matchup Planner's results and Trade Lab's share: a skater's pencil and the two resets. Presentational: each page owns its own state and writes. */
import { useRef, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog.tsx';

/** The pencil at the far right of a skater's row: the only way into his projected games (Player Stat Corrections, PP-001). */
export function EditButton({ id, name, onEdit }: { id: string; name: string; onEdit: () => void }) {
  const label = `Edit Projections for ${name}`;
  return (
    <span className="mp-tools">
      <button type="button" className="mp-open" data-projections={id} aria-label={label} title={label} onClick={onEdit}>
        <svg viewBox="2.5 2.5 19 19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-4.5L16 4.5a2.1 2.1 0 013 0l.5.5a2.1 2.1 0 010 3L8.5 19 4 20zM14 6.5l3.5 3.5" /></svg>
      </button>
    </span>
  );
}

/**
 * The two resets of the whole matchup (both teams, above the production rate, owner 2026-12-26) or trade (both sides, PP-003). Independent: one clears every player's own timeframe, the other every manual stat adjustment,
 * and neither touches anything else. Each asks first; a handler is null while there is nothing to reset. One player's own adjustments are reset on his page.
 */
export function AdjustmentResets({ scope, onRates, onStats }: { scope: 'matchup' | 'trade'; onRates: (() => void) | null; onStats: (() => void) | null }) {
  const [asking, setAsking] = useState<'rates' | 'stats' | null>(null);
  const name = scope === 'trade' ? 'Trade' : 'Matchup';
  const row = useRef<HTMLDivElement | null>(null);
  const buttons = { rates: useRef<HTMLButtonElement | null>(null), stats: useRef<HTMLButtonElement | null>(null) };
  const ask = asking && {
    rates: { title: 'Reset Player Production Rates?', message: `All individual player production rates will be reset to the overall ${name} production rate.`, run: onRates },
    stats: { title: 'Reset All Manual Stat Adjustments?', message: `All manual stat changes in this ${scope} will be cleared.`, run: onStats },
  }[asking];
  const close = (to: HTMLElement | null) => {
    setAsking(null);
    to?.focus({ preventScroll: true });
  };
  // On a phone each label breaks before its last two words (`.mp-resets span`), so both stay readable side by side.
  return (
    <div ref={row} className="mp-resets" role="group" aria-label={`Reset ${name} Adjustments`} tabIndex={-1}>
      <button ref={buttons.rates} type="button" className="btn small mp-soft" aria-haspopup="dialog" disabled={!onRates} title={onRates ? undefined : `Every player uses the ${scope} default`} onClick={() => setAsking('rates')}>Reset Player <span>Production Rates</span></button>
      <button ref={buttons.stats} type="button" className="btn small mp-soft" aria-haspopup="dialog" disabled={!onStats} title={onStats ? undefined : `No manual stat adjustments in this ${scope}`} onClick={() => setAsking('stats')}>Reset All <span>Stat Adjustments</span></button>
      {ask && (
        <ConfirmDialog
          title={ask.title}
          message={ask.message}
          actions={[
            { label: 'Cancel', run: () => close(buttons[asking].current) },
            { label: 'Reset', look: 'danger', run: () => { ask.run?.(); close(row.current); } }, // the button is off once nothing is left to reset
          ]}
        />
      )}
    </div>
  );
}
