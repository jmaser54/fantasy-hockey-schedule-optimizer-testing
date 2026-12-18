/**
 * Saved Matchup scenarios (owner request 2026-12-18; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Saved Matchup scenarios"). One compact bar under the Matchup Planner's stage navigation, the same
 * on every stage: which scenario is open (or "Unsaved matchup"), whether it has unsaved changes, Save, Save as new, and the saved list (Open, Rename, Delete).
 *
 * A scenario is a saved analysis, not a team: it never reads or writes the saved Opponent Teams (the saved-team picker on the Opponent Roster stage is a separate thing).
 * Opening one replaces the working matchup with a copy and puts its period and production basis back; Save writes the working matchup into the open scenario only.
 */
import { useState } from 'react';
import { formatRange } from '../domain/dates.ts';
import { CUSTOM_DAYS_DEFAULT } from '../domain/productionRate.ts';
import { matchupHasWork, scenarioChanged, scenarioNameIssue, SCENARIO_NAME_MAX, SCENARIOS_MAX, cleanScenarioName, type MatchupScenario, type SavedRate } from '../state/matchupScenarios.ts';
import type { MatchupState } from '../state/matchupState.ts';
import { useApp } from './context.ts';
import type { RateChoice } from './TradeImpact.tsx';

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PENCIL = 'M10.5 2.5l3 3L6 13H3v-3l7.5-7.5zM9 4l3 3';
const TRASH = 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5';

const newId = () => `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const rateOf = (c: RateChoice | undefined): SavedRate | undefined => (c ? { basis: c.basis, customDays: c.customDays, ...(c.from !== undefined ? { from: c.from } : {}), ...(c.to !== undefined ? { to: c.to } : {}) } : undefined);
const issueText = (issue: 'empty' | 'taken', name: string) => (issue === 'empty' ? 'Enter a scenario name.' : `A scenario named “${cleanScenarioName(name)}” already exists.`);
const savedDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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

/** What a scenario row says under its name: the opponent, the period's dates and when it was saved. */
function scenarioMeta(s: MatchupScenario): string {
  const m = s.matchup;
  return [`vs ${m.opponent.name?.trim() || 'Opponent'}`, m.period ? formatRange(m.period.start, m.period.end) : null, savedDay(s.savedAt) ? `saved ${savedDay(s.savedAt)}` : null].filter(Boolean).join(' · ');
}

export function ScenarioBar({ rateChoice, onRateChoice, onOpened }: { rateChoice?: RateChoice; onRateChoice?: (c: RateChoice) => void; onOpened: (hasSim: boolean) => void }) {
  const { state, dispatch, toast, restoreMatchupPeriod } = useApp();
  const list = state.matchupScenarios;
  const m = state.matchup;
  const open = m.scenarioId ? list.find((s) => s.id === m.scenarioId) : undefined;
  const rate = onRateChoice ? rateOf(rateChoice) : undefined;
  const changed = open ? scenarioChanged(m, rate, open) : false;
  const [mode, setMode] = useState<'idle' | 'saveAs' | 'list'>('idle');
  const [renaming, setRenaming] = useState<string | null>(null);

  const saveNew = (name: string): boolean => {
    const issue = scenarioNameIssue(list, name);
    if (issue) {
      toast(issueText(issue, name));
      return false;
    }
    if (list.length >= SCENARIOS_MAX) {
      toast(`You can save up to ${SCENARIOS_MAX} scenarios. Delete one to save another.`);
      return false;
    }
    dispatch({ type: 'matchupScenarioSaveNew', id: newId(), name, savedAt: new Date().toISOString(), ...(rate ? { rate } : {}) });
    toast(`Saved “${cleanScenarioName(name)}”`);
    setMode('idle');
    return true;
  };
  const save = () => {
    if (!open) return;
    dispatch({ type: 'matchupScenarioSave', savedAt: new Date().toISOString(), ...(rate ? { rate } : {}) });
    toast(`Saved “${open.name}”`);
  };
  const openOne = (s: MatchupScenario) => {
    if (s.id === open?.id && !changed) {
      setMode('idle');
      return;
    }
    const losing = s.id === open?.id ? 'Your unsaved changes to it will be lost.' : open ? (changed ? `Unsaved changes to “${open.name}” will be lost.` : '') : matchupHasWork(m) ? 'The current matchup is not saved and will be replaced.' : '';
    if (losing && !confirm(`${s.id === open?.id ? 'Reopen' : 'Open'} “${s.name}”? ${losing}`)) return;
    dispatch({ type: 'matchupScenarioOpen', id: s.id });
    if (s.matchup.period) restoreMatchupPeriod?.(s.matchup.period);
    onRateChoice?.(s.rate ? { ...s.rate } : { basis: null, customDays: CUSTOM_DAYS_DEFAULT });
    setMode('idle');
    onOpened(!!s.matchup.sim);
    toast(`Opened “${s.name}”`);
  };
  const remove = (s: MatchupScenario) => {
    const note = s.id === open?.id ? ' The matchup on screen stays, as an unsaved matchup.' : '';
    if (!confirm(`Delete the saved scenario “${s.name}”? This cannot be undone.${note}`)) return;
    dispatch({ type: 'matchupScenarioDelete', id: s.id });
    toast(`Deleted “${s.name}”`);
  };
  const rename = (s: MatchupScenario, name: string): boolean => {
    if (cleanScenarioName(name) === s.name) return true;
    const issue = scenarioNameIssue(list, name, s.id);
    if (issue) {
      toast(issueText(issue, name));
      return false;
    }
    dispatch({ type: 'matchupScenarioRename', id: s.id, name });
    return true;
  };

  return (
    <div className="mp-sc" aria-label="Saved scenarios" role="region">
      <div className="mp-sc-bar">
        <div className="mp-sc-now" aria-live="polite">
          <span className="mp-sc-label">Scenario</span>
          <b className="mp-sc-name">{open ? open.name : 'Unsaved matchup'}</b>
          {open && <span className={`mp-sc-state${changed ? ' changed' : ''}`}>{changed ? 'Unsaved changes' : 'Saved'}</span>}
        </div>
        <div className="mp-sc-actions">
          {open && changed && (
            <button type="button" className="btn small primary" onClick={save}>Save</button>
          )}
          <button type="button" className="btn small" aria-expanded={mode === 'saveAs'} onClick={() => setMode(mode === 'saveAs' ? 'idle' : 'saveAs')}>{open ? 'Save as new' : 'Save scenario'}</button>
          <button type="button" className="btn small" aria-expanded={mode === 'list'} disabled={list.length === 0} onClick={() => setMode(mode === 'list' ? 'idle' : 'list')}>
            Saved ({list.length})
          </button>
        </div>
      </div>
      {mode === 'saveAs' && <NameForm key="saveAs" label="Scenario name" initial={suggestName(m, list)} submit="Save" onSubmit={saveNew} onCancel={() => setMode('idle')} />}
      {mode === 'list' && list.length > 0 && (
        <ul className="mp-sc-list" aria-label="Saved scenarios list">
          {list.map((s) => (
            <li key={s.id} className={`mp-sc-item${s.id === open?.id ? ' current' : ''}`}>
              {renaming === s.id ? (
                <NameForm label="Scenario name" initial={s.name} submit="Save" onSubmit={(name) => { const ok = rename(s, name); if (ok) setRenaming(null); return ok; }} onCancel={() => setRenaming(null)} />
              ) : (
                <>
                  <button type="button" className="mp-sc-open" onClick={() => openOne(s)} aria-label={`Open ${s.name}`}>
                    <span className="mp-sc-item-name">{s.name}{s.id === open?.id && <span className="mp-sc-tag">Open</span>}</span>
                    <span className="mp-sc-meta">{scenarioMeta(s)}</span>
                  </button>
                  <button type="button" className="opp-icon" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setRenaming(s.id)}>
                    <Icon d={PENCIL} />
                  </button>
                  <button type="button" className="opp-icon opp-delete" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => remove(s)}>
                    <Icon d={TRASH} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A name field with Save / Cancel (Enter / Escape), as Opponent Teams' rename row: a refused name keeps the field open. */
function NameForm({ label, initial, submit, onSubmit, onCancel }: { label: string; initial: string; submit: string; onSubmit: (name: string) => boolean; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  return (
    <form
      className="opp-row mp-sc-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(draft);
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
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <button className="btn primary opp-btn" type="submit">{submit}</button>
      <button className="btn opp-btn" type="button" onClick={onCancel}>Cancel</button>
    </form>
  );
}
