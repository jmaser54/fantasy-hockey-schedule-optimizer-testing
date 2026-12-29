/**
 * Saved Matchup scenarios (owner request 2026-12-18; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Saved Matchup scenarios"). One compact bar under the Matchup Planner's stage navigation, the same
 * on every stage: which scenario is open (or "Unsaved matchup"), whether it has unsaved changes, the saved list (Open, Rename, Delete), Save, and Save As (a separate copy; only once the matchup is a saved scenario).
 *
 * A scenario is a saved analysis, not a team: it never reads or writes the saved Opponent Teams (the saved-team picker on the Opponent Roster stage is a separate thing).
 * Opening one replaces the working matchup with a copy and puts its period and production basis back; Save writes the working matchup into the open scenario only.
 */
import { useId, useState } from 'react';
import { easternToday } from '../domain/dates.ts';
import { blockedMatchupSide } from '../domain/rosterResolve.ts';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import { matchupHasWork, scenarioChanged, scenarioNameIssue, SCENARIO_NAME_MAX, SCENARIOS_MAX, cleanScenarioName, sortScenarios, type MatchupScenario, type SavedRate, type ScenarioSort } from '../state/matchupScenarios.ts';
import type { MatchupState } from '../state/matchupState.ts';
import { loadScenarioSort, saveScenarioSort } from '../state/scenarioSortPref.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useApp } from './context.ts';
import type { RateChoice } from './TradeImpact.tsx';

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PENCIL = 'M10.5 2.5l3 3L6 13H3v-3l7.5-7.5zM9 4l3 3';
const TRASH = 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5';

const SORTS: { id: ScenarioSort; label: string }[] = [{ id: 'saved', label: 'Last Saved' }, { id: 'created', label: 'Date Created' }, { id: 'name', label: 'Name (A–Z)' }];
const newId = () => `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const rateOf = (c: RateChoice | undefined): SavedRate | undefined => (c ? { basis: c.basis, customDays: c.customDays, ...(c.from !== undefined ? { from: c.from } : {}), ...(c.to !== undefined ? { to: c.to } : {}) } : undefined);
const issueText = (issue: 'empty' | 'taken', name: string) => (issue === 'empty' ? 'Enter a scenario name.' : `A scenario named “${cleanScenarioName(name)}” already exists.`);
/** A stored time as its day; "unknown" when the record has none (a scenario saved before creation times were kept), never a guess. */
const dayOf = (iso: string | undefined) => {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? 'unknown' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

/** The name a new scenario is offered: the opponent and the period ("Rivals · Week 12"), made unique with a number. */
export function suggestName(m: MatchupState, list: readonly MatchupScenario[]): string {
  const base = cleanScenarioName([m.opponent.name?.trim() || 'Matchup', m.period?.name].filter(Boolean).join(' · ')) || 'Matchup';
  if (!scenarioNameIssue(list, base)) return base;
  for (let n = 2; n < 100; n++) {
    const next = `${base.slice(0, SCENARIO_NAME_MAX - String(n).length - 1)} ${n}`;
    if (!scenarioNameIssue(list, next)) return next;
  }
  return base;
}

export function ScenarioBar({ rateChoice, onRateChoice, onOpened }: { rateChoice?: RateChoice; onRateChoice?: (c: RateChoice) => void; onOpened: (hasSim: boolean) => void }) {
  const { state, dispatch, restoreMatchupPeriod, storageFailed } = useApp();
  const list = state.matchupScenarios;
  const m = state.matchup;
  const open = m.scenarioId ? list.find((s) => s.id === m.scenarioId) : undefined;
  const rate = onRateChoice ? rateOf(rateChoice) : undefined;
  const changed = open ? scenarioChanged(m, rate, open) : false;
  // A working roster still over the league's limit is not saved (and cannot be left): saving waits until it fits.
  const locked = blockedMatchupSide(m, state.league, easternToday()) !== null;
  const [mode, setMode] = useState<'idle' | 'saveAs' | 'list'>('idle');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [sort, setSort] = useState(loadScenarioSort);
  const sortId = useId();

  /** A refused name or a full list: the text to show in the form (nothing is saved), else null. */
  const nameProblem = (name: string, exceptId?: string): string | null => {
    const issue = scenarioNameIssue(list, name, exceptId);
    return issue ? issueText(issue, name) : null;
  };
  const saveNew = (name: string): string | null => {
    const problem = nameProblem(name);
    if (problem) return problem;
    if (list.length >= SCENARIOS_MAX) return `You can save up to ${SCENARIOS_MAX} scenarios. Delete one to save another.`;
    dispatch({ type: 'matchupScenarioSaveNew', id: newId(), name, savedAt: new Date().toISOString(), ...(rate ? { rate } : {}) });
    setMode('idle');
    return null;
  };
  const save = () => {
    if (!open) return;
    dispatch({ type: 'matchupScenarioSave', savedAt: new Date().toISOString(), ...(rate ? { rate } : {}) });
  };
  /** A scenario waiting for the answer to "what is on screen will be lost" (the app's own dialog: a browser can suppress `confirm()` and the click would do nothing). */
  const [opening, setOpening] = useState<{ s: MatchupScenario; losing: string } | null>(null);
  const openOne = (s: MatchupScenario, sure = false) => {
    if (s.id === open?.id && !changed) {
      setMode('idle');
      return;
    }
    const losing = s.id === open?.id ? 'Your unsaved changes to it will be lost.' : open ? (changed ? `Unsaved changes to “${open.name}” will be lost.` : '') : matchupHasWork(m) ? 'The current matchup is not saved and will be replaced.' : '';
    if (losing && !sure) return setOpening({ s, losing });
    setOpening(null);
    dispatch({ type: 'matchupScenarioOpen', id: s.id });
    if (s.matchup.period) restoreMatchupPeriod?.(s.matchup.period);
    onRateChoice?.(s.rate ? { ...s.rate } : { basis: null, customDays: CUSTOM_DAYS_DEFAULT });
    setMode('idle');
    onOpened(!!s.matchup.sim);
  };
  const [deleting, setDeleting] = useState<MatchupScenario | null>(null);
  const rename = (s: MatchupScenario, name: string): string | null => {
    if (cleanScenarioName(name) === s.name) return null;
    const problem = nameProblem(name, s.id);
    if (problem) return problem;
    dispatch({ type: 'matchupScenarioRename', id: s.id, name });
    return null;
  };
  // What the bar says about the open scenario. Never "Saved" while the browser is refusing to store anything.
  const stateText = !open ? null : storageFailed === 'paused' ? 'Not saved: saving is paused' : storageFailed ? 'Not saved: browser storage unavailable' : changed ? 'Unsaved changes' : 'Saved';

  return (
    <div className="mp-sc" aria-label="Saved scenarios" role="region">
      {opening && (
        <ConfirmDialog
          title={`${opening.s.id === open?.id ? 'Reopen' : 'Open'} “${opening.s.name}”?`}
          message={opening.losing}
          actions={[{ label: 'Cancel', run: () => setOpening(null) }, { label: opening.s.id === open?.id ? 'Reopen' : 'Open', look: 'primary', run: () => openOne(opening.s, true) }]}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete the saved scenario “${deleting.name}”?`}
          message={`This cannot be undone.${deleting.id === open?.id ? ' The matchup on screen stays, as an unsaved matchup.' : ''}`}
          actions={[{ label: 'Cancel', run: () => setDeleting(null) }, { label: 'Delete', look: 'danger', run: () => { setDeleting(null); dispatch({ type: 'matchupScenarioDelete', id: deleting.id }); } }]}
        />
      )}
      <div className="mp-sc-bar">
        <div className="mp-sc-now">
          <span className="mp-sc-label">Scenario</span>
          <b className="mp-sc-name">{open ? open.name : 'Unsaved matchup'}</b>
          {stateText && <span className={`mp-sc-state${changed || storageFailed ? ' changed' : ''}`} aria-live="polite">{stateText}</span>}
        </div>
        <div className="mp-sc-actions">
          <button type="button" className="btn small" aria-expanded={mode === 'list'} disabled={list.length === 0} onClick={() => setMode(mode === 'list' ? 'idle' : 'list')}>
            Saved Scenarios ({list.length})
          </button>
          {open && changed && (
            <button type="button" className="btn small" disabled={locked} title={locked ? 'Finish the roster first' : undefined} onClick={save}>Save</button>
          )}
          <button type="button" className="btn small" aria-expanded={mode === 'saveAs'} disabled={locked} title={locked ? 'Finish the roster first' : undefined} onClick={() => setMode(mode === 'saveAs' ? 'idle' : 'saveAs')}>{open ? 'Save As' : 'Save'}</button>
        </div>
      </div>
      {storageFailed === true && list.length > 0 && <div className="notice small" role="alert">Your browser’s storage is blocked or full, so saved scenarios and changes won’t be kept.</div>}
      {mode === 'saveAs' && <NameForm key="saveAs" label="Scenario name" initial={suggestName(m, list)} submit="Save" onSubmit={saveNew} onCancel={() => setMode('idle')} />}
      {mode === 'list' && list.length > 0 && (
        <>
        <div className="mp-sc-sort">
          <label htmlFor={sortId}>Sort by</label>
          {/* The dropdown of Individual Player Production Rates (PlayerRateControl.tsx): the text is drawn, so it stays 13.5px on phones while the real select over it keeps the 16px iPhones need. */}
          <div className="ipa-rate">
            <select
              id={sortId}
              value={sort}
              onChange={(e) => {
                const next = e.target.value as ScenarioSort;
                setSort(next);
                saveScenarioSort(next);
              }}
            >
              {SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
            <span className="ipa-rate-text"><span aria-hidden="true">{SORTS.find((o) => o.id === sort)!.label}</span></span>
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" /></svg>
          </div>
        </div>
        <ul className="mp-sc-list" aria-label="Saved scenarios list">
          {sortScenarios(list, sort).map((s) => (
            <li key={s.id} className={`mp-sc-item${s.id === open?.id ? ' current' : ''}`}>
              {renaming === s.id ? (
                <NameForm label="Scenario name" initial={s.name} submit="Save" onSubmit={(name) => { const problem = rename(s, name); if (!problem) setRenaming(null); return problem; }} onCancel={() => setRenaming(null)} />
              ) : (
                <>
                  <button type="button" className="mp-sc-open" onClick={() => openOne(s)} aria-label={`Open ${s.name}`}>
                    <span className="mp-sc-item-name">{s.name}</span>
                    <span className="mp-sc-meta"><span>Created {dayOf(s.createdAt)} ·</span> <span>Saved {dayOf(s.savedAt)}</span></span>
                    {s.id === open?.id && <span className="mp-sc-tag">Open</span>}
                  </button>
                  <button type="button" className="opp-icon" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setRenaming(s.id)}>
                    <Icon d={PENCIL} />
                  </button>
                  <button type="button" className="opp-icon opp-delete" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => setDeleting(s)}>
                    <Icon d={TRASH} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        </>
      )}
    </div>
  );
}

/** A name field with Save / Cancel (Enter / Escape), as Opponent Teams' rename row: a refused name keeps the field open. */
function NameForm({ label, initial, submit, onSubmit, onCancel }: { label: string; initial: string; submit: string; onSubmit: (name: string) => string | null; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="opp-row mp-sc-form"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(onSubmit(draft));
      }}
    >
      <input
        className="opp-field"
        type="text"
        aria-label={label}
        value={draft}
        maxLength={SCENARIO_NAME_MAX}
        autoComplete="off"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setProblem(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <button className="btn primary opp-btn" type="submit">{submit}</button>
      <button className="btn opp-btn" type="button" onClick={onCancel}>Cancel</button>
      {problem && <div className="small mp-sc-problem" role="alert">{problem}</div>}
    </form>
  );
}
