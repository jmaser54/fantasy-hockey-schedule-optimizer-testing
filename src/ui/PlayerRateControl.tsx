/**
 * One player's timeframe on Individual Player Production Rates: a dropdown that shows the chosen option itself, with the day count or the two dates typed inside it (owner request 2026-12-24, PP-013), so
 * a player's row is always one line. The real select covers the whole box, invisible; what it says is drawn under it, and the inputs lie over it. That also keeps the select and the dates at the
 * 16px iPhones need not to zoom in on focus, whatever size the text looks.
 */
import { useId, type MouseEvent } from 'react';
import { formatShort, isValidISODate } from '../domain/dates.ts';
import { RATE_BASES, type RateBasis } from '../domain/productionRate.ts';
import { windowIssueText } from '../domain/statWindow.ts';
import type { SavedRate } from '../state/matchupScenarios.ts';
import { DaysInput, type RateInfo } from './TradeImpact.tsx';

/** Any dates that cannot be used (owner's wording, 2026-12-25; here only, the other pages keep `windowIssueText`). */
const BAD_RANGE = 'Date range is invalid';

/** Where the date itself is hidden behind its short text (touch and phone widths), a click anywhere on it opens the calendar. */
const openCalendar = (e: MouseEvent<HTMLInputElement>) => {
  if (getComputedStyle(e.currentTarget).opacity !== '0') return;
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // The browser opens it by itself, or not at all: the date can still be typed.
  }
};

function DatePart({ label, value, max, invalid, describedBy, empty, onChange }: { label: string; value: string; max: string | undefined; invalid: boolean; describedBy: string | undefined; empty: string; onChange: (v: string) => void }) {
  return (
    <span className="ipa-date">
      <span className="ipa-date-text" aria-hidden="true">{isValidISODate(value) ? formatShort(value) : empty}</span>
      <input type="date" aria-label={label} aria-invalid={invalid} aria-describedby={describedBy} max={max} value={value} onClick={openCalendar} onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

export function PlayerRateControl({ name, own, rate, matchup, defaultLabel, bases, onChange }: {
  name: string;
  /** His own timeframe, or null while he inherits the matchup's. */
  own: SavedRate | null;
  /** What `own` resolves to. */
  rate: RateInfo | null;
  /** The matchup's own timeframe: a first choice starts from its day count and dates. */
  matchup: SavedRate;
  /** The option that inherits it: "Matchup default", "Trade default". */
  defaultLabel: string;
  bases: readonly RateBasis[];
  onChange: (next: SavedRate | null) => void;
}) {
  const issueId = useId();
  const basis = own && rate ? rate.basis : null;
  const issue = basis === 'range' && rate!.window && !rate!.window.ok ? (rate!.window.issue === 'no-data' ? windowIssueText('no-data', null) : BAD_RANGE) : null;
  const date = { max: rate?.anchor ?? undefined, invalid: !!issue, describedBy: issue ? issueId : undefined };
  return (
    <div className={`ipa-rate${basis ? ' own' : ''}${issue ? ' bad' : ''}`} data-basis={basis ?? 'default'}>
      <select aria-label={`Production Timeframe for ${name}`} value={basis ?? ''} onChange={(e) => onChange(e.target.value ? { ...(own ?? matchup), basis: e.target.value as RateBasis } : null)}>
        <option value="">{defaultLabel}</option>
        {RATE_BASES.filter((b) => bases.includes(b.id)).map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
      </select>
      <span className="ipa-rate-text">
        {basis === 'days' ? (
          <>
            <span aria-hidden="true">Last</span>
            <DaysInput rate={rate!} onCustomDays={(customDays) => onChange({ ...own!, customDays })} />
            <span aria-hidden="true">Days</span>
          </>
        ) : basis === 'range' ? (
          <>
            <DatePart label="Custom Range: from date" empty="From" value={rate!.from} {...date} onChange={(from) => onChange({ ...own!, from, to: rate!.to })} />
            <span aria-hidden="true">–</span>
            <DatePart label="Custom Range: to date" empty="To" value={rate!.to} {...date} onChange={(to) => onChange({ ...own!, from: rate!.from, to })} />
          </>
        ) : (
          <span aria-hidden="true">{basis ? RATE_BASES.find((b) => b.id === basis)!.label : defaultLabel}</span>
        )}
      </span>
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" /></svg>
      {issue && <span id={issueId} className="ipa-issue" role="status">{issue}</span>}
    </div>
  );
}
