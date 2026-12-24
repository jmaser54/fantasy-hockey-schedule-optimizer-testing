/**
 * Individual Player Adjustments (owner request 2026-12-24; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Player timeframes"): every skater of the matchup with the production timeframe his projections use,
 * the matchup's or one of his own. A page of its own, built on the Player Stat Corrections page (MatchupProjections.tsx, `.mpj`; docs/APPROVED_UI_DESIGN_PATTERNS.md); it replaces the results until Back.
 *
 * Changes are staged here and written only by Save. Reset asks first, then acts at once. Presentational: MatchupResults.tsx owns the state and every write; manual corrections are never touched.
 */
import { useEffect, useRef, useState } from 'react';
import { RATE_BASES, type RateBasis } from '../domain/productionRate.ts';
import { windowIssueText } from '../domain/statWindow.ts';
import type { SavedRate } from '../state/matchupScenarios.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { PlayerName } from './PlayerCard.tsx';
import { RateInputs, type RateInfo } from './TradeImpact.tsx';

type Side = 'in' | 'out';
export interface AdjustedPlayer {
  id: string;
  nhlId: number | undefined;
  name: string;
  /** His saved timeframe; undefined while he inherits the matchup's. */
  saved: SavedRate | undefined;
}
export interface RateChange {
  side: Side;
  id: string;
  /** Null: inherits the matchup's again. */
  rate: SavedRate | null;
}
/** The app asks this before it leaves the page some other way (another tab); false means stay. */
export type LeaveGuard = React.MutableRefObject<(() => boolean) | null>;

/** Two choices that give the same rate: a day count or dates left over from another option do not count. */
const same = (a: SavedRate | null, b: SavedRate | null) =>
  a === b || (!!a && !!b && a.basis === b.basis && (a.basis !== 'days' || a.customDays === b.customDays) && (a.basis !== 'range' || (a.from === b.from && a.to === b.to)));

export interface PlayerAdjustmentsProps {
  teams: { side: Side; label: string; players: AdjustedPlayer[] }[];
  /** The matchup's own timeframe: a player's first choice starts from its day count and dates. */
  matchup: SavedRate;
  bases: readonly RateBasis[];
  infoOf: (rate: SavedRate) => RateInfo;
  onSave: (changes: RateChange[]) => void;
  onReset: () => void;
  onBack: () => void;
  leaveGuard?: LeaveGuard;
}

export function PlayerAdjustments({ teams, matchup, bases, infoOf, onSave, onReset, onBack, leaveGuard }: PlayerAdjustmentsProps) {
  const [staged, setStaged] = useState<Record<string, SavedRate | null>>({});
  const [asking, setAsking] = useState<'reset' | 'leave' | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const resetBtn = useRef<HTMLButtonElement | null>(null);
  const backBtn = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('.mpj')?.scrollIntoView?.({ block: 'start' });
  }, []);

  const keyOf = (side: Side, id: string) => `${side}:${id}`;
  const rateOf = (side: Side, p: AdjustedPlayer) => {
    const mine = staged[keyOf(side, p.id)];
    return mine === undefined ? p.saved ?? null : mine;
  };
  const all = teams.flatMap((t) => t.players.map((p) => ({ side: t.side, p })));
  const changes: RateChange[] = all.flatMap(({ side, p }) => (same(rateOf(side, p), p.saved ?? null) ? [] : [{ side, id: p.id, rate: rateOf(side, p) }]));
  const dirty = changes.length > 0;
  const resettable = all.some(({ side, p }) => p.saved || rateOf(side, p));
  const save = () => {
    onSave(changes);
    setStaged({});
  };

  // Another tab or a refresh asks too, exactly as League Settings does with unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const guard = () => globalThis.confirm('Discard your unsaved player timeframe changes?');
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    if (leaveGuard) leaveGuard.current = guard;
    window.addEventListener('beforeunload', onUnload);
    return () => {
      if (leaveGuard) leaveGuard.current = null;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty, leaveGuard]);

  return (
    <section className="mpj ipa" aria-labelledby="ipa-title">
      <div className="ipa-bar">
        <button ref={backBtn} type="button" className="mpj-back" onClick={() => (dirty ? setAsking('leave') : onBack())}><span aria-hidden="true">‹</span> Back</button>
        <button ref={resetBtn} type="button" className="btn small mpj-reset" aria-haspopup="dialog" disabled={!resettable} title={resettable ? undefined : 'Every player uses the matchup default'} onClick={() => setAsking('reset')}>Reset Player Production Rates</button>
        <button
          type="button"
          className="btn small primary ipa-save"
          disabled={!dirty}
          onClick={() => {
            save();
            heading.current?.focus({ preventScroll: true }); // the button is off once everything is saved
          }}
        >
          Save
        </button>
      </div>
      <header className="ipa-head">
        <h2 id="ipa-title" className="mpj-player" ref={heading} tabIndex={-1}>Individual Player Adjustments</h2>
        <div className="mpj-context">Choose a production rate timeframe to apply to all projected statistics for the selected player.</div>
      </header>
      {teams.map((t) => (
        <section key={t.side} className="mpj-game ipa-team" data-side={t.side} aria-labelledby={`ipa-${t.side}`}>
          <h3 id={`ipa-${t.side}`} className="mpj-date">{t.label}</h3>
          {t.players.length === 0 ? (
            <div className="small muted ipa-row">No skaters on this roster.</div>
          ) : (
            <div className="ipa-list">
              {t.players.map((p) => {
                const own = rateOf(t.side, p);
                const rate = own && infoOf(own);
                const set = (next: SavedRate | null) => setStaged((s) => ({ ...s, [keyOf(t.side, p.id)]: next }));
                const issue = rate?.window && !rate.window.ok ? windowIssueText(rate.window.issue, rate.anchor) : null;
                return (
                  <div key={p.id} className="ipa-row" role="group" aria-label={p.name} data-player={p.id}>
                    <PlayerName nhlId={p.nhlId} name={p.name} className="ipa-name" team={t.side === 'in' ? 'me' : 'opponent'} readOnly />
                    <select
                      className={own ? 'own' : undefined}
                      aria-label={`Production Timeframe for ${p.name}`}
                      value={rate?.basis ?? ''}
                      onChange={(e) => set(e.target.value ? { ...(own ?? matchup), basis: e.target.value as RateBasis } : null)}
                    >
                      <option value="">Matchup default</option>
                      {RATE_BASES.filter((b) => bases.includes(b.id)).map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                    </select>
                    {own && rate && (rate.basis === 'days' || rate.basis === 'range') && (
                      <RateInputs rate={rate} onCustomDays={(customDays) => set({ ...own, customDays })} onRange={(from, to) => set({ ...own, from, to })} />
                    )}
                    {issue && <div className="small ipa-issue" role="status">{issue}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {asking === 'reset' && (
        <ConfirmDialog
          title="Reset Player Production Rates?"
          message="All individual player production rate timeframes in the current matchup, including any unsaved changes, will be reset to Matchup default. The overall matchup timeframe and your manual corrections will remain unchanged."
          actions={[
            { label: 'Cancel', run: () => { setAsking(null); resetBtn.current?.focus({ preventScroll: true }); } },
            { label: 'Reset', look: 'danger', run: () => { onReset(); setStaged({}); setAsking(null); heading.current?.focus({ preventScroll: true }); } },
          ]}
        />
      )}
      {asking === 'leave' && (
        <ConfirmDialog
          title="Save Changes?"
          message="You have unsaved player timeframe changes."
          actions={[
            { label: 'Cancel', run: () => { setAsking(null); backBtn.current?.focus({ preventScroll: true }); } },
            { label: 'Discard', run: onBack },
            { label: 'Save', look: 'primary', run: () => { save(); onBack(); } },
          ]}
        />
      )}
    </section>
  );
}
