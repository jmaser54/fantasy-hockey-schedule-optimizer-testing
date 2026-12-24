/**
 * A skater's two controls in the Matchup Projections breakdown (PP-002, 2026-12-24): Trend opens his own production timeframe, the pencil opens his projected games (PP-001). And the timeframe
 * dialog itself: the matchup's own `ProductionControls`, applied to one player. Presentational: MatchupResults.tsx owns the state, the rates and every write.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatRange } from '../domain/dates.ts';
import { RATE_BASES } from '../domain/productionRate.ts';
import { windowIssueText } from '../domain/statWindow.ts';
import { ProductionControls, type RateChoice, type RateInfo } from './TradeImpact.tsx';

/** A timeframe in words, as its button says it: "Season", "Last 14 Days", "Custom Range (Dec 1 – Dec 20)". */
export function timeframeLabel(rate: RateInfo): string {
  if (rate.basis === 'days') return `Last ${rate.customDays} ${rate.customDays === 1 ? 'Day' : 'Days'}`;
  const name = RATE_BASES.find((b) => b.id === rate.basis)!.label;
  return rate.basis === 'range' && rate.window?.ok ? `${name} (${formatRange(rate.window.from, rate.window.to)})` : name;
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="2.5 2.5 19 19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

/** The two controls at the far right of a skater's row: the only ways into his timeframe and his projected games. */
export function PlayerTools({ id, name, timeframe, own, onTimeframe, onEdit }: { id: string; name: string; /** The timeframe in use, in words. */ timeframe: string; own: boolean; onTimeframe: () => void; onEdit: () => void }) {
  const edit = `Edit Projections for ${name}`;
  const label = `Production Timeframe for ${name}: ${timeframe}${own ? ' (This Player Only)' : ''}`;
  return (
    <span className="mp-tools">
      <button type="button" className={`mp-tool mp-trend${own ? ' own' : ''}`} data-timeframe={id} aria-haspopup="dialog" aria-label={label} title={label} onClick={onTimeframe}><Icon d="M4 4v14a2 2 0 002 2h14M8.5 14.5l3.5-4 3 2.5 5-6" /></button>
      <button type="button" className="mp-tool mp-open" data-projections={id} aria-label={edit} title={edit} onClick={onEdit}><Icon d="M4 20l1-4.5L16 4.5a2.1 2.1 0 013 0l.5.5a2.1 2.1 0 010 3L8.5 19 4 20zM14 6.5l3.5 3.5" /></button>
    </span>
  );
}

export interface PlayerTimeframeProps {
  name: string;
  /** What the four options show: the player's own timeframe, or the matchup's while he inherits it. */
  rate: RateInfo;
  own: boolean;
  /** The matchup's timeframe, in words. */
  matchup: string;
  /** The player has games in the timeframe in use. */
  hasRate: boolean;
  /** One part of the choice changed by the user; the caller completes it from the timeframe in use. */
  onChange: (part: Partial<RateChoice>) => void;
  /** Back to the matchup's timeframe, at once. */
  onReset: () => void;
  /** Keep the choice shown, and close. */
  onSave: () => void;
  /** Close without keeping an unsaved choice. */
  onClose: () => void;
}

export function PlayerTimeframe({ name, rate, own, matchup, hasRate, onChange, onReset, onSave, onClose }: PlayerTimeframeProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // The day-count box keeps its own draft, so going back to the matchup's timeframe starts the controls afresh.
  const [resets, setResets] = useState(0);
  useEffect(() => {
    dialog.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab' && dialog.current) {
        const f = [...dialog.current.querySelectorAll<HTMLElement>('button, input')];
        const first = f[0]!, last = f[f.length - 1]!;
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === dialog.current)) { e.preventDefault(); last.focus({ preventScroll: true }); }
        else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus({ preventScroll: true }); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const issue = rate.window && !rate.window.ok ? windowIssueText(rate.window.issue, rate.anchor) : null;
  return createPortal(
    <div className="backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel modal mp-timeframe" role="dialog" aria-modal="true" aria-labelledby="mp-timeframe-title" ref={dialog} tabIndex={-1}>
        <h2 id="mp-timeframe-title">Production Timeframe</h2>
        <div className="mp-timeframe-name">{name}</div>
        <ProductionControls key={resets} rate={rate} onBasis={(basis) => onChange({ basis })} onCustomDays={(customDays) => onChange({ customDays })} onRange={(from, to) => onChange({ from, to })} />
        <p className="small muted" role="status">
          {own ? `Set for this player only. The matchup uses ${matchup}.` : `Same as the matchup: ${matchup}.`}
          {!rate.ready ? ' Loading player statistics…' : issue ? ` ${issue}` : !hasRate ? ' This player has no games in this timeframe, so there is no projection.' : ''}
        </p>
        <div className="modal-actions">
          {own && <button type="button" className="btn" onClick={() => { onReset(); setResets((n) => n + 1); dialog.current?.focus({ preventScroll: true }); }}>Reset</button>}
          <button type="button" className="btn primary" onClick={onSave}>Save</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
