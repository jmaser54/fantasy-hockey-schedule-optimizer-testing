import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultPositionsOf, draftPositions, eligibilityKey, searchDirectory, setOverride, SKATER_POSITIONS, isGoaliePositions, type EligibilityOverrides } from '../domain/eligibility.ts';
import { leagueGaps, stillNeededMessage } from '../domain/setupGaps.ts';
import { DEFAULT_LEAGUE, DEFAULT_PERIODS, hasNoPositionSlots, isLeagueComplete, validateLeague, validatePeriod } from '../domain/league.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES, isScoringComplete, type ScoringSettings } from '../domain/scoring.ts';
import type { LeagueConfig, Period, Player } from '../domain/types.ts';
import { injuryLabel } from '../domain/injury.ts';
import { useApp } from './context.ts';
import { PosToggles } from './common.tsx';
import { ConfirmDialog, type ConfirmAction } from './ConfirmDialog.tsx';
import { enterNext } from './enterNext.ts';
import { useLeaveGuard, type LeaveGuard, type Leaving } from './useLeaveGuard.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * League Settings as a page in My Team (2026-11-26; it was a dialog from the top bar). The same form,
 * validation and explicit Save; "Discard changes" restores the saved values. Leaving with unsaved edits
 * (another tab or area, a link, a reload) asks first; staying keeps the edits.
 */
export function LeagueSettingsPage({ leaveGuard }: { leaveGuard: LeaveGuard }) {
  const { state, dispatch } = useApp();
  const [league, setLeague] = useState<LeagueConfig>(() => structuredClone(state.league));
  const [periods, setPeriods] = useState<Period[]>(() => structuredClone(state.periods));
  const [scoring, setScoring] = useState<ScoringSettings>(() => structuredClone(state.scoring));
  const [eligibility, setEligibility] = useState<EligibilityOverrides>(() => structuredClone(state.eligibility));
  // The saved values the draft started from: edits are anything that differs from these.
  const [base, setBase] = useState(() => ({ league: state.league, periods: state.periods, scoring: state.scoring, eligibility: state.eligibility }));
  const dirty = !same(league, base.league) || !same(periods, base.periods) || !same(scoring, base.scoring) || !same(eligibility, base.eligibility);
  // Saved settings changed elsewhere (another browser tab) while nothing is edited here: show them.
  useEffect(() => {
    if (dirty || (same(state.league, base.league) && same(state.periods, base.periods) && same(state.scoring, base.scoring) && same(state.eligibility, base.eligibility))) return;
    setLeague(structuredClone(state.league));
    setPeriods(structuredClone(state.periods));
    setScoring(structuredClone(state.scoring));
    setEligibility(structuredClone(state.eligibility));
    setBase({ league: state.league, periods: state.periods, scoring: state.scoring, eligibility: state.eligibility });
  }, [state.league, state.periods, state.scoring, state.eligibility]); // eslint-disable-line react-hooks/exhaustive-deps
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  useLeaveGuard(dirty, leaveGuard, setLeaving);
  // Blank fields may be saved (a new user can change playoff rounds first); invalid values may not.
  const leagueErrors = validateLeague(league, { allowBlank: true });
  const filledActive = league.slots.reduce((n, s) => n + (Number.isNaN(s.count) ? 0 : s.count), 0);
  const periodErrors = periods.map(validatePeriod);
  const scoringError = scoring.skater.length === 0 ? 'Choose at least one skater category.' : null;
  // What is still incomplete in the draft (2026-12-01): drives the banner and the amber field highlights, and clears as each field is filled in.
  const gaps = leagueGaps(league, scoring);
  const gapIds = new Set(gaps.map((g) => g.id));
  const need = (id: string) => (gapIds.has(id) ? 'needs-fill' : undefined);
  const savedIncomplete = !isLeagueComplete(base.league) || !isScoringComplete(base.scoring);
  const hasErrors = leagueErrors.length > 0 || periodErrors.some(Boolean) || periods.length === 0 || !!scoringError;

  // Saving confirms the scoring categories shown (the user has reviewed them on this page).
  /** The flex-only question, with where the user was going if Save was chosen on the way out. */
  const [flexAsk, setFlexAsk] = useState<{ then?: (() => void) | undefined } | null>(null);
  // A blank slot count is zero (2026-12-10). A usable league is saved with its blanks as 0; an unfinished draft keeps them blank, as before.
  const usableLeague = (l: LeagueConfig): LeagueConfig => (isLeagueComplete(l) ? { ...l, slots: l.slots.map((s) => (Number.isNaN(s.count) ? { ...s, count: 0 } : s)) } : l);
  const effective = (l: LeagueConfig) => JSON.stringify(l.slots.map((s) => [s.id, Number.isNaN(s.count) ? 0 : s.count, s.accepts]));
  // Confirm once, when a usable league with no position-specific slot is about to be saved (a flex-only league, or the whole section overlooked). Saving the same slots again, or a draft, does not ask.
  const needsFlexConfirm = isLeagueComplete(league) && hasNoPositionSlots(league) && !(isLeagueComplete(base.league) && effective(base.league) === effective(league));
  const save = (skipConfirm = false, then?: () => void) => {
    if (!skipConfirm && needsFlexConfirm) {
      setFlexAsk({ then });
      return;
    }
    setFlexAsk(null);
    const toSave = usableLeague(league);
    setLeague(toSave);
    const confirmed = { ...scoring, confirmed: true };
    dispatch({ type: 'setLeague', league: toSave });
    dispatch({ type: 'setPeriods', periods });
    dispatch({ type: 'setScoring', scoring: confirmed });
    if (!same(eligibility, state.eligibility)) dispatch({ type: 'setEligibility', eligibility });
    setScoring(confirmed);
    setBase({ league: toSave, periods, scoring: confirmed, eligibility });
    then?.();
  };
  const discard = () => {
    setLeague(structuredClone(base.league));
    setPeriods(structuredClone(base.periods));
    setScoring(structuredClone(base.scoring));
    setEligibility(structuredClone(base.eligibility));
  };
  const toggleCat = <K extends 'skater' | 'goalie'>(kind: K, id: ScoringSettings[K][number], on: boolean, order: readonly { id: string }[]) => {
    const set = new Set<string>(scoring[kind]);
    if (on) set.add(id);
    else set.delete(id);
    setScoring({ ...scoring, [kind]: order.map((c) => c.id).filter((x) => set.has(x)) });
  };
  // The playoff dates are defaults until the user has saved League Settings (2026-12-01): a review prompt, not a missing or invalid setting.
  const needsReview = !state.periodsReviewed;
  const num = (v: string) => (v === '' ? NaN : Math.floor(Number(v)));
  const updSlot = (i: number, patch: Partial<LeagueConfig['slots'][number]>) =>
    setLeague({ ...league, slots: league.slots.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const updPeriod = (i: number, patch: Partial<Period>) => setPeriods(periods.map((p, k) => (k === i ? { ...p, ...patch } : p)));

  return (
    <div className="stack">
      <section className="panel settings-page" aria-label="League Settings">
        <div className="panel-body">
          {/* Only while something is incomplete: names it, and the fields themselves are outlined in amber. */}
          {gaps.length > 0 && (
            <p className="needs-note" role="status">
              <span className="needs-mark" aria-hidden="true">!</span>
              <span>
                {stillNeededMessage(gaps)}
              </span>
            </p>
          )}
          {gaps.length === 0 && savedIncomplete && (
            <p className="needs-note" role="status">
              <span className="needs-mark" aria-hidden="true">!</span>
              <span>Every field is filled in. Press Save to finish.</span>
            </p>
          )}
          <h3 className="settings-group">Required</h3>
          <h3>Roster Settings</h3>
          <div className="form-row">
            <div className="field">
              <label htmlFor="rs">Roster Size (excluding IR)</label>
              <input id="rs" {...enterNext('league')} className={need('rosterSize')} aria-invalid={gapIds.has('rosterSize') || undefined} type="number" min={1} value={Number.isNaN(league.rosterSize) ? '' : league.rosterSize} onChange={(e) => setLeague({ ...league, rosterSize: num(e.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor="ir">IR Slots (extra)</label>
              <input id="ir" {...enterNext('league', league.slots.length === 0)} className={need('irSlots')} aria-invalid={gapIds.has('irSlots') || undefined} type="number" min={0} value={Number.isNaN(league.irSlots) ? '' : league.irSlots} onChange={(e) => setLeague({ ...league, irSlots: num(e.target.value) })} />
            </div>
          </div>

          <h3>
            Daily Lineup Slots <span className="muted small">({filledActive} active · {Number.isNaN(league.rosterSize) ? '–' : Math.max(0, league.rosterSize - filledActive)} bench)</span>
          </h3>
          {league.slots.map((s, i) => (
            <div className="slot-row" key={i}>
              <input aria-label="Slot name" {...enterNext('league')} className={need(`slot:${i}:name`)} value={s.label} onChange={(e) => updSlot(i, { label: e.target.value })} />
               <input aria-label={`${s.label} count`} {...enterNext('league', i === league.slots.length - 1)} className={need(`slot:${i}:count`)} aria-invalid={gapIds.has(`slot:${i}:count`) || undefined} type="number" min={0} value={Number.isNaN(s.count) ? '' : s.count} onChange={(e) => updSlot(i, { count: num(e.target.value) })} />
              <span className={need(`slot:${i}:positions`)}>
                <PosToggles value={s.accepts} onChange={(accepts) => updSlot(i, { accepts })} />
              </span>
              <button className="icon-btn" aria-label={`Remove ${s.label}`} onClick={() => setLeague({ ...league, slots: league.slots.filter((_, k) => k !== i) })}>
                ✕
              </button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              className="btn small"
              onClick={() => setLeague({ ...league, slots: [...league.slots, { id: `slot-${Date.now().toString(36)}`, label: 'F', count: 1, accepts: ['C', 'LW', 'RW'] }] })}
            >
              Add Slot
            </button>
            <button className="btn small ghost" onClick={() => setLeague(structuredClone(DEFAULT_LEAGUE))}>
              Restore Defaults
            </button>
          </div>
          {leagueErrors.length > 0 && (
            <div className="notice error" style={{ marginTop: 8 }}>
              {leagueErrors.join(' ')}
            </div>
          )}

          <h3>
            Scoring Categories{' '}
            {gapIds.has('scoring') && (
              <>
                <span className="needs-mark" aria-hidden="true">
                  !
                </span>{' '}
                <span className="needs-hint">{scoring.skater.length ? 'Review your categories, then press Save to confirm them.' : 'Choose at least one skater category.'}</span>
              </>
            )}
          </h3>
          <div className={`cat-grid ${need('scoring') ?? ''}`}>
            <fieldset>
              <legend>Skaters</legend>
              {SKATER_CATEGORIES.map((c) => (
                <label key={c.id} className="cat-check">
                  <input type="checkbox" checked={scoring.skater.includes(c.id)} onChange={(e) => toggleCat('skater', c.id, e.target.checked, SKATER_CATEGORIES)} />
                  <span>
                    {c.label}
                    {'lower' in c && <span className="muted"> (fewer is better)</span>}
                  </span>
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Goalies</legend>
              {GOALIE_CATEGORIES.map((c) => (
                <label key={c.id} className="cat-check">
                  <input type="checkbox" checked={scoring.goalie.includes(c.id)} onChange={(e) => toggleCat('goalie', c.id, e.target.checked, GOALIE_CATEGORIES)} />
                  <span>
                    {c.label}
                    {'lower' in c && <span className="muted"> (fewer is better)</span>}
                  </span>
                </label>
              ))}
            </fieldset>
          </div>

          <h3 className="settings-group">Optional</h3>

          <EligibilityEditor draft={eligibility} onChange={setEligibility} />

          <HealthStatusReset />

          <h3>
            Fantasy Playoff Rounds{' '}
            {needsReview && <span className="review-badge">Review dates</span>}
          </h3>
          {needsReview && (
            <p className="review-note" role="status">
              These are default dates. Change them to match your league’s actual playoff weeks, then press Save to confirm.
            </p>
          )}
          {periods.map((p, i) => (
            <div className="period-row" key={p.id}>
              <input aria-label="Round name" {...enterNext('rounds')} value={p.name} onChange={(e) => updPeriod(i, { name: e.target.value })} />
              <input aria-label={`${p.name} start`} {...enterNext('rounds')} type="date" value={p.start} onChange={(e) => updPeriod(i, { start: e.target.value })} />
              <input aria-label={`${p.name} end`} {...enterNext('rounds', i === periods.length - 1)} type="date" value={p.end} onChange={(e) => updPeriod(i, { end: e.target.value })} />
              <button className="icon-btn" aria-label={`Remove ${p.name}`} disabled={periods.length <= 1} onClick={() => setPeriods(periods.filter((_, k) => k !== i))}>
                ✕
              </button>
              {periodErrors[i] && <span className="badge bad" style={{ gridColumn: '1 / -1', justifySelf: 'start' }}>{periodErrors[i]}</span>}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              className="btn small"
              onClick={() => {
                const last = periods[periods.length - 1];
                setPeriods([...periods, { id: `p-${Date.now().toString(36)}`, name: `Round ${periods.length + 1}`, start: last?.end ?? '2027-03-01', end: last?.end ?? '2027-03-07' }]);
              }}
            >
              Add Round
            </button>
            <button className="btn small ghost" onClick={() => setPeriods(structuredClone(DEFAULT_PERIODS))}>
              Restore 2027 Defaults
            </button>
          </div>
        </div>
        {/* One Save, pinned to the bottom of the page so it is always in reach (2026-12-01): it saves League Settings and confirms them. */}
        <div className="settings-actions">
          <span className="settings-actions-note" role="status">
            {dirty ? 'Unsaved changes' : savedIncomplete || needsReview ? 'Save to confirm your League Settings' : ''}
          </span>
          <button className="btn ghost" disabled={!dirty} onClick={discard}>
            Discard Changes
          </button>
          <button className="btn primary" disabled={hasErrors} onClick={() => save()}>
            Save League Settings
          </button>
        </div>
        {flexAsk && <FlexOnlyDialog onBack={() => setFlexAsk(null)} onContinue={() => save(true, flexAsk.then)} />}
        {/* Going to another tab with unsaved changes. Save is offered only when the page's own Save would work. */}
        {leaving && (
          <ConfirmDialog
            title={hasErrors ? 'Discard Changes?' : 'Save Changes?'}
            message={`Your league settings changes have not been saved.${hasErrors ? ' They can’t be saved until the errors on this page are fixed.' : ''}`}
            actions={[
              { label: 'Cancel', run: () => { setLeaving(null); leaving.from?.focus({ preventScroll: true }); } },
              { label: 'Discard', run: leaving.leave },
              ...(hasErrors ? [] : [{ label: 'Save', look: 'primary', run: () => { setLeaving(null); save(false, leaving.leave); } } satisfies ConfirmAction]),
            ]}
          />
        )}
      </section>
    </div>
  );
}

/**
 * "Adjust Player Position Eligibility" (2026-12-02): the user's own position eligibility for any player in the directory, for leagues whose rules differ from the data source's.
 * It edits a draft that League Settings' Save persists with the rest (browser-local, `AppState.eligibility`), and every table, filter, lineup and rank then uses it. Closed by default.
 */
function EligibilityEditor({ draft, onChange }: { draft: EligibilityOverrides; onChange: (v: EligibilityOverrides) => void }) {
  const { data } = useApp();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const byKey = useMemo(() => new Map(data.players.map((p) => [eligibilityKey(p), p])), [data.players]);
  const results = useMemo(() => (open ? searchDirectory(q, data.players) : []), [open, q, data.players]);
  // The player being edited, and everyone with a saved override that still matches a directory player (stale keys are kept but not listed).
  const current = picked ? byKey.get(picked) : undefined;
  const customized = useMemo(() => Object.keys(draft).flatMap((k) => { const p = byKey.get(k) ?? data.players.find((x) => x.id === k || (x.espnId !== undefined && `espn-${x.espnId}` === k)); return p && !isSkipped(p, draft) ? [p] : []; }), [draft, byKey, data.players]);
  const edit = (p: Player, positions: readonly import('../domain/types.ts').Position[] | null) => onChange(setOverride(draft, p, positions));
  const row = (p: Player) => {
    const defaults = defaultPositionsOf(p);
    const now = draftPositions(p, draft);
    const goalie = isGoaliePositions(defaults);
    return (
      <div className="elig-edit">
        <div className="elig-line">
          <b>{p.name}</b> <span className="muted small">{p.team} · Default {defaults.join(', ')}</span>
        </div>
        <div className="elig-line">
          <PosToggles
            value={now}
            options={goalie ? ['G'] : SKATER_POSITIONS}
            disabled={goalie}
            onChange={(v) => v.length > 0 && edit(p, v)}
          />
          <button type="button" className="btn small ghost" disabled={now.join() === defaults.join()} onClick={() => edit(p, null)}>
            Reset
          </button>
        </div>
      </div>
    );
  };
  return (
    <>
      <h3 className="elig-head">
        <button type="button" aria-expanded={open} aria-controls="elig-body" onClick={() => setOpen(!open)}>
          Adjust Player Position Eligibility
          <span className={`team-chev elig-chev${open ? ' open' : ''}`} aria-hidden="true">
            <svg viewBox="0 0 16 16" width="16" height="16">
              <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
      </h3>
      {open && (
        <div id="elig-body" className="elig-body">
          <div className="search ev-search">
            <input
              value={q}
              placeholder="Search for a player…"
              aria-label="Search for a player"
              onChange={(e) => setQ(e.target.value)}
              onFocus={() => setFocus(true)}
              onBlur={() => setTimeout(() => setFocus(false), 150)}
            />
            {focus && q.trim().length >= 2 && (
              <ul className="suggest" role="listbox">
                {results.length === 0 && <li className="muted">No players match “{q}”</li>}
                {results.map((p) => (
                  <li key={p.id} role="option" aria-selected={false} onMouseDown={(e) => (e.preventDefault(), setPicked(eligibilityKey(p)), setQ(''))}>
                    <span>{p.name}</span>
                    <span className="pos">{draftPositions(p, draft).join(', ')}</span>
                    <span className="meta">{p.team}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {current && row(current)}
          {customized.length > 0 && (
            <ul className="elig-list" aria-label="Players with customized eligibility">
              {customized.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.name} <span className="muted small">Default {defaultPositionsOf(p).join(', ')} → {draftPositions(p, draft).join(', ')}</span>
                  </span>
                  <button type="button" className="btn small ghost" onClick={() => edit(p, null)}>
                    Reset
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/**
 * "Reset Custom Player Health Statuses" (2026-12-22): clears every manual health status chosen on a Player Card (the existing `injuryOverrides`, Healthy included), so each player shows the status
 * the NHL / ESPN data reports again. Nothing else is touched: rosters, IR assignments, lineups, league settings and position eligibility stay as they are. It acts at once (after one confirmation),
 * not through League Settings' Save, because manual statuses are saved the moment they are chosen. Closed by default.
 */
function HealthStatusReset() {
  const { state, dispatch, data } = useApp();
  const [open, setOpen] = useState(false);
  const stored = Object.keys(state.injuryOverrides).length;
  // The players the reset changes: those whose manual status is in effect (a manual status equal to the reported one changes nobody and is not in effect). Read from the same directory the rest of the app uses.
  const affected = useMemo(() => data.players.filter((p) => p.injurySource === 'manual').sort((a, b) => a.name.localeCompare(b.name)), [data.players]);
  const count = affected.length;
  const [asking, setAsking] = useState(false);
  const [title, message] = resetStatusesConfirm(count).split('\n\n') as [string, string];
  const reset = () => {
    setAsking(false);
    dispatch({ type: 'setInjuryOverrides', overrides: {} });
  };
  return (
    <>
      <h3 className="elig-head">
        <button type="button" aria-expanded={open} aria-controls="health-reset-body" onClick={() => setOpen(!open)}>
          Reset Custom Player Health Statuses
          <span className={`team-chev elig-chev${open ? ' open' : ''}`} aria-hidden="true">
            <svg viewBox="0 0 16 16" width="16" height="16">
              <path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
      </h3>
      {open && (
        <div id="health-reset-body" className="elig-body">
          <p className="small muted">
            {stored === 0 ? 'No players have a custom health status, so there is nothing to reset.' : count === 0 ? 'Saved custom statuses exist, but none currently changes a player’s status.' : `${count} ${count === 1 ? 'player has' : 'players have'} a custom health status.`}{' '}
            Resetting restores the statuses reported by NHL / ESPN data. It does not change rosters, IR assignments, lineups or league settings.
          </p>
          {count > 0 && (
            <ul className="hs-list" aria-label="Players whose custom health status will be reset">
              {affected.map((p) => (
                <li key={p.id} className="hs-row">
                  <span className="hs-name">{p.name} {p.team}</span>
                  <span className="hs-status">
                    <span className="hs-field"><span className="hs-label">Custom:</span> <span className="hs-value">{injuryLabel(p.injuryStatus)}</span></span>
                    <span className="hs-sep" aria-hidden="true">|</span>
                    <span className="hs-field"><span className="hs-label">Reported:</span> <span className="hs-value">{injuryLabel(p.reportedInjuryStatus)}</span></span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div>
            <button type="button" className="btn small" disabled={stored === 0} onClick={() => setAsking(true)}>
              Reset All Custom Health Statuses
            </button>
            {asking && stored > 0 && <ConfirmDialog title={title} message={message} actions={[{ label: 'Cancel', run: () => setAsking(false) }, { label: count === 0 ? 'Clear' : 'Reset', look: 'danger', run: reset }]} />}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * The custom health status reset confirmation (approved wording 2026-12-22, Confirmed): a title that counts the statuses being reset, then what happens and what does not change. The reset itself
 * (`setInjuryOverrides` with none) is unchanged. With saved statuses that currently change nobody (count 0) the title asks to clear them instead.
 */
export const resetStatusesConfirm = (count: number): string =>
  `${count === 0 ? 'Clear the saved custom statuses?' : count === 1 ? 'Reset 1 custom status?' : `Reset all ${count} custom statuses?`}\n\n${count === 0 ? 'None of them changes a player’s status now. ' : ''}Players return to their NHL/ESPN-reported status. Rosters, IR assignments, lineups, and league settings stay unchanged.`;

/** A saved override that does not apply to this player (invalid for him, or equal to his default) is not listed. */
const isSkipped = (p: Player, draft: EligibilityOverrides) => draftPositions(p, draft).join() === defaultPositionsOf(p).join();

/** The exact wording of the flex-only confirmation (owner copy 2026-12-10). */
export const FLEX_ONLY_MESSAGE =
  'No position-specific lineup slots have been entered. If your league uses only flex slots, you can continue. Otherwise, go back and enter the number of slots your league allows for each position.';

/** In-app confirmation (the Clear Roster pattern): "Go back" has the initial focus; Escape and the backdrop go back; Tab stays inside the two buttons. */
export function FlexOnlyDialog({ onBack, onContinue }: { onBack: () => void; onContinue: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const cancel = useRef(onBack);
  cancel.current = onBack;
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel.current();
      } else if (e.key === 'Tab') {
        const a = back.current, b = go.current;
        if (!a || !b) return;
        const next = e.shiftKey ? (document.activeElement === a ? b : a) : document.activeElement === b ? a : b;
        e.preventDefault();
        next.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <div className="backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onBack()}>
      <div className="panel modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="flex-only-title" aria-describedby="flex-only-msg">
        <div className="confirm-body">
          <div className="confirm-text">
            <h2 id="flex-only-title" className="confirm-title">No position slots entered</h2>
            <p id="flex-only-msg" className="confirm-msg">{FLEX_ONLY_MESSAGE}</p>
          </div>
        </div>
        <div className="confirm-actions">
          <button type="button" className="btn" ref={back} onClick={onBack}>
            Go back
          </button>
          <button type="button" className="btn primary" ref={go} onClick={onContinue}>
            Continue anyway
          </button>
        </div>
      </div>
    </div>
  );
}
