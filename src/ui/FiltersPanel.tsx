import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CONDITION_OPERATORS, filterMetrics, measureKey, newCondition, parseThreshold, unitLabel, type ConditionOperator, type FilterContext, type MetricGroup, type StatCondition } from '../domain/statFilters.ts';
import type { Team } from '../domain/types.ts';

/**
 * The Stats Normalizer's Filters panel (2026-12-17): one collapsible panel shared by Player Rankings and My Players. Collapsed, it shows a "Filters"
 * button and a chip for every filter that is not at its default; open, the fields and Reset filters. Its fields are plain controlled components; the
 * screens keep owning the filter values (and where they are saved), so this file holds layout only.
 */

// ---------------------------------------------------------------------------
// Session-only state: kept in memory for this page load (never in localStorage), so it survives moving between the two screens and the rest of the app,
// and a fresh visit starts collapsed with no conditions.

const session = new Map<string, unknown>();
/** Clears the in-memory session state (tests). */
export function resetFilterSession(): void {
  session.clear();
}
/** A mutable record that lasts until the page is reloaded (2026-12-27): Player Rankings' view, for `useKept`. */
export function sessionStore(key: string): Record<string, unknown> {
  if (!session.has(key)) session.set(key, {});
  return session.get(key) as Record<string, unknown>;
}
export function useSessionState<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (session.has(key) ? (session.get(key) as T) : initial));
  const set = (v: T | ((prev: T) => T)) =>
    setValue((prev) => {
      const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
      session.set(key, next);
      return next;
    });
  return [value, set];
}

// ---------------------------------------------------------------------------

export interface FilterChip {
  key: string;
  text: string;
  /** Puts this one filter back to its default. */
  onClear: () => void;
}

export function FiltersPanel({ screen, chips, onReset, children }: { screen: 'rankings' | 'roster'; chips: readonly FilterChip[]; onReset: () => void; children: ReactNode }) {
  const [open, setOpen] = useSessionState(`${screen}:filters-open`, false);
  const bodyId = `filters-${screen}`;
  return (
    <section className="panel filters" aria-label="Filters">
      <div className="filters-bar">
        <button type="button" className="filters-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3h12l-4.6 5.4V13l-2.8 1.2V8.4z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
          Filters
          {chips.length > 0 && <span className="filters-count" aria-label={`${chips.length} active`}>{chips.length}</span>}
          <svg className="filters-chev" width="12" height="12" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {chips.length > 0 && (
          <ul className="filters-chips" aria-label="Active filters">
            {chips.map((c) => (
              <li key={c.key}>
                <span>{c.text}</span>
                <button type="button" aria-label={`Remove filter: ${c.text}`} title="Remove this filter" onClick={c.onClear}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div id={bodyId} className="filters-body" hidden={!open}>
        {children}
        <div className="filters-actions">
          <button type="button" className="btn small" disabled={chips.length === 0} onClick={onReset}>
            Reset Filters
          </button>
        </div>
      </div>
    </section>
  );
}

/** NHL team, from the schedule's team list (the app's own data, never a separate list). */
export function TeamField({ teams, value, onChange }: { teams: readonly Team[]; value: string | null; onChange: (team: string | null) => void }) {
  const sorted = [...teams].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <label className="field filters-field">
      <span className="small muted">NHL Team</span>
      <select aria-label="NHL Team" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">All Teams</option>
        {sorted.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// Games Played stands alone at the top with no heading (owner decision 2026-12-22); Average Time on Ice is the first entry under Skater categories.
const GROUPS: MetricGroup[] = ['Games', 'Skater categories', 'Goalie categories'];

/**
 * Statistical conditions: any number of "statistic, comparison, number" rows, all of which must match (AND). A row whose number is not
 * valid yet is shown but not applied. The statistics on offer and their units follow the table (`ctx`: benchmark, Sort by and League Settings);
 * each edit records the measurement it was made under.
 */
export function ConditionsField({ conditions, ctx, onChange }: { conditions: readonly StatCondition[]; ctx: FilterContext; onChange: (c: StatCondition[]) => void }) {
  const key = measureKey(ctx.measure);
  const metrics = filterMetrics(ctx);
  // A condition just added has no statistic yet: its statistic list is shown OPEN (a listbox, not a closed select), because a browser cannot be relied on to open a native dropdown from code
  // (`showPicker` is refused without a fresh tap, and unsupported on iOS Safari), which left a row showing "Choose a Statistic" like a chosen value. Nothing is preselected or applied until the user picks.
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const pickRef = useRef<HTMLSelectElement | null>(null);
  useEffect(() => {
    if (!justAdded) return;
    const el = pickRef.current;
    if (!el) return; // the new row is not rendered yet: try again when the conditions arrive
    setJustAdded(null);
    el.focus();
  }, [justAdded, conditions]);
  const update = (id: string, patch: Partial<StatCondition>) => onChange(conditions.map((c) => (c.id === id ? { ...c, ...patch, measure: key } : c)));
  const unitText = (metric: string) => {
    const m = metrics.find((x) => x.id === metric);
    return m ? unitLabel(m, ctx.measure) : '';
  };
  return (
    <div className="field filters-field conds" role="group" aria-label="Statistical conditions">
      <span className="small muted">Stat Conditions</span>
      {conditions.map((c, i) => {
        const n = i + 1;
        const bad = c.value.trim() !== '' && parseThreshold(c.value) === null;
        return (
          <div key={c.id} className="cond-row">
            <select ref={c.id === justAdded ? pickRef : undefined} className={c.metric === '' ? 'cond-metric cond-metric-open' : 'cond-metric'} size={c.metric === '' ? Math.min(8, metrics.length + 3) : undefined} aria-label={`Condition ${n}: statistic`} value={c.metric} onChange={(e) => update(c.id, { metric: e.target.value })}>
              {c.metric === '' && (
                <option value="" disabled>
                  Choose a Statistic
                </option>
              )}
              {GROUPS.filter((g) => metrics.some((m) => m.group === g)).map((g) => {
                const options = metrics.filter((m) => m.group === g).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ));
                return g === 'Games' ? options : (
                  <optgroup key={g} label={g}>
                    {options}
                  </optgroup>
                );
              })}
            </select>
            <select className="cond-op" aria-label={`Condition ${n}: comparison`} value={c.op} onChange={(e) => update(c.id, { op: e.target.value as ConditionOperator })}>
              {CONDITION_OPERATORS.map((o) => (
                <option key={o.id} value={o.id} title={o.words}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className="cond-value">
              <input type="text" inputMode="decimal" aria-label={`Condition ${n}: value`} aria-invalid={bad} placeholder="0" maxLength={8} value={c.value} onChange={(e) => update(c.id, { value: e.target.value })} />
              {unitText(c.metric) && <span className="small muted">{unitText(c.metric)}</span>}
            </span>
            <button type="button" className="icon-btn cond-remove" aria-label={`Remove condition ${n}`} onClick={() => onChange(conditions.filter((x) => x.id !== c.id))}>
              ✕
            </button>
          </div>
        );
      })}
      <div className="cond-foot">
        <button type="button" className="btn small" onClick={() => {
            const added = newCondition('', 'gte', '', key);
            setJustAdded(added.id);
            onChange([...conditions, added]);
          }}>
          + Add Condition
        </button>
        {/* Warning only (the explanatory sentences about benchmarks and modes were removed 2026-12-22): without a benchmark the counting-stat conditions have nothing to compare. */}
        {ctx.measure.kind === 'unavailable' && <span className="small muted cond-basis">Counting stats have no normalized values: choose a benchmark.</span>}
      </div>
    </div>
  );
}
