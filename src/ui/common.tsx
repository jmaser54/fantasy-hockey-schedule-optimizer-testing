import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { buildPlayerIndex, searchPlayers } from '../domain/rosterImport.ts';
import { correctFirstText } from '../domain/rosterResolve.ts';
import { describeIssue, type RosterIssue } from '../domain/roster.ts';
import { POSITIONS, POSITION_LABELS, type Player, type Position } from '../domain/types.ts';
import { useApp } from './context.ts';

/** Keeps the technical reason for a failed load (URL, HTTP status, validation text) out of the page and in the developer console, where support can still find it. Renders nothing. */
export function LoadDiagnostic({ what, message }: { what: string; message: string }) {
  useEffect(() => { console.warn(`[Playoff Planner] ${what} could not be loaded: ${message}`); }, [what, message]);
  return null;
}

export function PosBadges({ positions }: { positions: readonly Position[] }) {
  return (
    <>
      {positions.map((p) => (
        <span key={p} className="pos" title={POSITION_LABELS[p]}>
          {p}
        </span>
      ))}
    </>
  );
}

export function PosToggles({ value, onChange, options = POSITIONS, disabled }: { value: readonly Position[]; onChange: (v: Position[]) => void; /** The positions offered (all five by default). */ options?: readonly Position[]; disabled?: boolean }) {
  return (
    <span className="pos-toggles">
      {options.map((p) => (
        <button
          key={p}
          type="button"
          title={POSITION_LABELS[p]}
          aria-pressed={value.includes(p)}
          disabled={disabled}
          onClick={() => onChange(value.includes(p) ? value.filter((x) => x !== p) : POSITIONS.filter((x) => x === p || value.includes(x)))}
        >
          {p}
        </button>
      ))}
    </span>
  );
}

/**
 * A roster player's positions as one compact control: a button showing the positions with a chevron, opening a small panel with the same five multi-select toggles (`PosToggles`), the
 * source of the eligibility, and Reset when the user changed it. The change itself (`positionsOverride`) is made by the caller, exactly as with the always-visible toggles it replaces.
 */
export function PosMenu({ name, value, source, overridden, dataPositions, onChange, onReset }: { name: string; value: readonly Position[]; source: 'espn' | 'nhl' | 'user'; overridden: boolean; dataPositions: readonly Position[]; onChange: (v: Position[]) => void; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent | TouchEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('touchstart', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const text = value.length ? value.join('/') : 'Pos';
  const sourceText = overridden ? 'Set by you' : source === 'nhl' ? 'NHL listed position (no ESPN eligibility found)' : source === 'user' ? 'Entered by you' : 'ESPN eligibility';
  return (
    <span className="pos-menu" ref={ref}>
      <button type="button" className={`pos-menu-btn${overridden ? ' overridden' : ''}`} aria-haspopup="true" aria-expanded={open} aria-label={`${name} positions: ${text}`} title={sourceText} onClick={() => setOpen((o) => !o)}>
        {text}
        <span aria-hidden="true" className="pos-chev">▾</span>
      </button>
      {open && (
        <div className="pos-pop" role="group" aria-label={`${name} positions`}>
          <PosToggles value={value} onChange={onChange} />
          <div className="pos-pop-foot small muted">
            <span>{sourceText}</span>
            {overridden && (
              <button type="button" className="btn ghost small" onClick={onReset} title={`Data: ${dataPositions.join('/')}`}>
                reset
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

export function usePlayerIndex() {
  const { data, state } = useApp();
  return useMemo(() => buildPlayerIndex([...data.players, ...state.customPlayers]), [data.players, state.customPlayers]);
}

/** Search box with keyboard-navigable autocomplete. */
export function PlayerSearch(props: {
  onPick: (p: Player) => void;
  exclude?: ReadonlySet<string>;
  placeholder?: string;
  autoFocus?: boolean;
  /** The rest of "<name> is already …" for a player the screen already has; names the place that is true there (default: the user's roster). */
  alreadyIn?: string;
}) {
  const index = usePlayerIndex();
  const { teams } = useApp();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const results = useMemo(() => searchPlayers(q, index, 10, props.exclude), [q, index, props.exclude]);
  // Players the search matched but this screen already has (on the roster or in the trade): named, never silently hidden.
  const already = useMemo(() => (props.exclude && q.trim().length >= 2 ? searchPlayers(q, index, 3).filter((p) => props.exclude!.has(p.id)) : []), [q, index, props.exclude]);
  const pick = (p: Player | undefined) => {
    if (!p) return;
    props.onPick(p);
    setQ('');
    setActive(0);
  };
  return (
    <div className="search">
      <input
        value={q}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder ?? 'Add a player…'}
        aria-label="Search players"
        aria-autocomplete="list"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          else if (e.key === 'Enter') pick(results[active]);
          else if (e.key === 'Escape') setOpen(false);
          else return;
          e.preventDefault();
        }}
      />
      {open && q.trim().length >= 2 && (
        <ul className="suggest" role="listbox">
          {results.length === 0 && already.length === 0 && <li className="muted">No players match “{q}”</li>}
          {results.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active} onMouseDown={(e) => (e.preventDefault(), pick(p))} onMouseEnter={() => setActive(i)}>
              <span>{p.name}</span>
              <PosBadges positions={p.positions} />
              <span className="meta">
                {teams.get(p.team)?.name ?? p.team}
              </span>
            </li>
          ))}
          {already.map((p) => (
            <li key={`already-${p.id}`} className="muted already-added">{p.name} is already {props.alreadyIn ?? 'on your roster.'}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Delta({ value }: { value: number }) {
  if (value === 0) return <span className="impact-even">0</span>; // exactly no change: unsigned and neutral, never "+0"
  return <span className={value > 0 ? 'delta-pos' : 'delta-neg'}>{value > 0 ? `+${value}` : `−${-value}`}</span>;
}

/** ★ toggle for a roster player's Preferred status. */
export function PreferredToggle({ id, name, preferred }: { id: string; name: string; preferred: boolean }) {
  const { dispatch } = useApp();
  return (
    <button
      type="button"
      className="star"
      aria-pressed={preferred}
      aria-label={`Preferred: ${name}`}
      title={preferred ? 'Preferred: gets lineup spots first. Click to remove.' : 'Mark as preferred so they get lineup spots first'}
      onClick={() => dispatch({ type: 'updateEntry', id, patch: { preferred: !preferred } })}
    >
      {preferred ? '★' : '☆'}
    </button>
  );
}

/** Keyboard access for a sortable `<th>` (2026-12-04): Tab reaches it, Enter or Space sorts, exactly like a click. (The hidden copy of the header is never focusable.) */
export const sortHeadKeys = {
  tabIndex: 0,
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.currentTarget.click();
  },
};

/**
 * The saved roster doesn't fit the league settings (2026-12-04): the same notice as My Roster's (`validateRoster` / `describeIssue`, `.notice`), with buttons to the two places that
 * fix it, shown on Lineup and Trade Lab (the pages that work from the saved roster). No live-region role: it is on the page when the user arrives, not the result of an edit.
 */
export function RosterMismatchNotice({ issues, onRoster, onSettings }: { issues: readonly RosterIssue[]; onRoster: () => void; onSettings: () => void }) {
  if (issues.length === 0) return null;
  // Over a league limit (2026-12-22): the page is blocked until the roster is corrected. The warning itself is above the player list on My Team, so it is not repeated here.
  const other = issues.filter((i) => i.kind !== 'over-roster' && i.kind !== 'over-ir');
  return (
    <div className="notice roster-mismatch">
      <b>{other.length < issues.length ? correctFirstText(['My Team']) : 'Roster doesn’t fit your league settings'}</b>
      {other.length > 0 && (
        <ul>
          {other.map((i, k) => (
            <li key={k}>{describeIssue(i)}</li>
          ))}
        </ul>
      )}
      <div className="notice-actions">
        <button type="button" className="btn small" onClick={onRoster}>
          My Team
        </button>
        <button type="button" className="btn small" onClick={onSettings}>
          League Settings
        </button>
      </div>
    </div>
  );
}
