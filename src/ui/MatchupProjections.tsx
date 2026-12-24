/**
 * Matchup Projections for one skater (PP-001, owner request 2026-12-23; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"): his projected games in the simulated matchup, each an
 * expandable section with a three-column grid of statistic tiles. A tile's number opens in place for editing; an edit is saved to the scenario it was opened from and nothing else.
 *
 * It opens from the Category Breakdown and replaces the results until Back. It is not the Player Card and shares nothing with it. Presentational: the games and `onSave` come from MatchupResults.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatShort, weekday } from '../domain/dates.ts';
import { EPS, partsOf } from '../domain/derivedStats.ts';
import type { ProjectedGame, ProjectedStat } from '../domain/matchupScore.ts';
import { SKATER_CATEGORIES } from '../domain/scoring.ts';
import { formatValue } from '../domain/tradeImpact.ts';

/** The category's name on a tile: the League Settings label without its parenthetical; one game's ice time is not an average. */
const NAMES = new Map<string, string>([...SKATER_CATEGORIES.map((c): [string, string] => [c.id, c.id === 'atoi' ? 'Time on Ice' : c.label.replace(/ \(.*\)$/, '')]), ['evg', 'Even-Strength Goals'], ['eva', 'Even-Strength Assists']]);
const nameOf = (id: string) => NAMES.get(id) ?? id;
const show = (id: string, v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : formatValue(id, v, 'rate'));

/** The field's starting text: the full number of an edit, else the projection as shown. ATOI is minutes:seconds. */
const draftOf = ({ id, value, edited }: ProjectedStat) =>
  value === null ? '' : edited !== undefined && id !== 'atoi' ? String(Number(value.toFixed(8))) : show(id, value).replace(/^\+/, '').replace('−', '-');

/** A typed value, or null when it is not one: any decimal (a comma works as the point); ATOI as m:ss or decimal minutes, in seconds. Only Plus/Minus may be negative. */
export function parseProjection(id: string, text: string): number | null {
  const t = text.trim().replace(',', '.').replace('−', '-');
  if (id === 'atoi') {
    const m = /^(\d{1,2}):([0-5]\d)$/.exec(t);
    if (m) return Number(m[1]) * 60 + Number(m[2]);
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const v = Number(t);
  if (!Number.isFinite(v) || (v < 0 && id !== 'pm')) return null;
  return id === 'atoi' ? v * 60 : v === 0 ? 0 : v;
}

const Chevron = () => (
  <svg className="mpj-chev" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
);
const Restore = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v3.5h3.5M3.3 6.5A5.2 5.2 0 1 1 2.8 9" /></svg>
);

function Tile({ stat, onSave }: { stat: ProjectedStat; onSave: (value: number | null) => void }) {
  const { id, original, value: now, edited, max, restored } = stat;
  const [draft, setDraft] = useState<string | null>(null);
  const value = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  const field = useId();
  useEffect(() => {
    if (draft === null && refocus.current) {
      refocus.current = false;
      value.current?.focus({ preventScroll: true });
    }
  }, [draft]);
  const name = nameOf(id);
  const close = () => {
    refocus.current = true;
    setDraft(null);
  };

  if (draft !== null) {
    const start = draftOf(stat);
    const parsed = parseProjection(id, draft);
    const typed = parsed !== null && max !== undefined && parsed > max + EPS ? null : parsed; // more than this game's Goals allow
    return (
      <form
        className="mpj-tile editing"
        data-cat={id}
        onSubmit={(e) => {
          e.preventDefault();
          if (typed === null && draft !== start) return;
          // Saving the text as it was opened changes nothing (the shown projection is rounded); the exact original is no edit.
          if (draft !== start) onSave(typed === original ? null : typed);
          close();
        }}
      >
        <span className="mpj-name">{name}</span>
        <input
          type="text"
          inputMode={id === 'pm' || id === 'atoi' ? 'text' : 'decimal'}
          autoComplete="off"
          autoFocus
          maxLength={8}
          aria-label={`${name} projection`}
          aria-describedby={max === undefined ? undefined : `${field}-max`}
          aria-invalid={typed === null && draft !== start ? true : undefined}
          value={draft}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            close();
          }}
        />
        {max !== undefined && <span id={`${field}-max`} className="mpj-max">Max {Math.floor(max * 100 + 1e-6) / 100}</span>}
        <span className="mpj-actions">
          <button type="submit" className="mpj-save" disabled={typed === null && draft !== start}>Save</button>
          <button type="button" className="mpj-cancel" onClick={close}>Cancel</button>
        </span>
      </form>
    );
  }
  const text = show(id, now);
  const changed = edited !== undefined || now !== original; // edited, or lowered to what Goals allow
  return (
    <div className={`mpj-tile${changed ? ' edited' : ''}`} data-cat={id}>
      <button ref={value} type="button" className="mpj-open" aria-label={`Edit ${name}: ${text}${changed ? `, edited, originally ${show(id, original)}` : ''}`} onClick={() => setDraft(draftOf(stat))}>
        <span className="mpj-name">{name}</span>
        <span className={`mpj-value${now === null ? ' none' : ''}`}><span>{text}</span></span>
      </button>
      {edited !== undefined && now !== restored && (
        <button
          type="button"
          className="mpj-restore"
          aria-label={`Restore ${name} to ${show(id, restored)}`}
          title={`Restore ${show(id, restored)}`}
          onClick={() => {
            onSave(null);
            value.current?.focus({ preventScroll: true });
          }}
        >
          <Restore />
        </button>
      )}
    </div>
  );
}

/** A statistic calculated from others: shown, never edited (no button, no underline). It follows its parts' edits. */
function DerivedTile({ stat: { id, original, value } }: { stat: ProjectedStat }) {
  const parts = partsOf(id);
  return (
    <div className={`mpj-tile derived${value !== original ? ' changed' : ''}`} data-cat={id} title={parts ? `Calculated from ${parts.map(nameOf).join(' + ')}` : undefined}>
      <span className="mpj-name">{nameOf(id)}</span>
      <span className={`mpj-value${value === null ? ' none' : ''}`}>{show(id, value)}</span>
    </div>
  );
}

const SPOT = { lineup: null, bench: 'Bench', ir: 'IR' } as const;

export interface MatchupProjectionsProps {
  player: string;
  /** Where he plays and for which side: "C, EDM · You vs Rivals". */
  context: string;
  /** The simulated period and the scenario the edits belong to. */
  scenario: string;
  /** Null while the statistics behind the projections load. */
  games: ProjectedGame[] | null;
  /** "vs VGK" / "@ VGK" for one of his games. */
  opponentOf: (g: ProjectedGame) => string;
  onSave: (gameId: string, category: string, value: number | null) => void;
  /** Removes every manual correction in the matchup, not only this player's; null while there is none. */
  onResetAll: (() => void) | null;
  onBack: () => void;
}

/** The confirmation before Reset All. Cancel has the initial focus; Escape and the backdrop cancel; Tab stays on the two buttons. */
function ResetAllDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    cancelBtn.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') cancel.current();
      else (document.activeElement === cancelBtn.current ? confirmBtn : cancelBtn).current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return createPortal(
    <div className="backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="panel modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="mpj-reset-title" aria-describedby="mpj-reset-msg">
        <h2 id="mpj-reset-title" className="confirm-title">Reset All Manual Corrections?</h2>
        <p id="mpj-reset-msg" className="confirm-msg">This will restore all manually adjusted player projections in the current matchup to their applicable baseline projections. Your roster, lineup, and timeframe selections will remain unchanged.</p>
        <div className="confirm-actions">
          <button type="button" className="btn" ref={cancelBtn} onClick={onCancel}>Cancel</button>
          <button type="button" className="btn danger" ref={confirmBtn} onClick={onConfirm}>Reset All</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function MatchupProjections({ player, context, scenario, games, opponentOf, onSave, onResetAll, onBack }: MatchupProjectionsProps) {
  const [asking, setAsking] = useState(false);
  // Counts the resets, so a value still being typed is closed with them.
  const [resets, setResets] = useState(0);
  const resetBtn = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('.mpj')?.scrollIntoView?.({ block: 'start' });
  }, []);
  // The first game is open until the user closes it; any number can be open together.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  return (
    <section className="mpj" aria-labelledby="mpj-title">
      <button type="button" className="mpj-back" onClick={onBack}><span aria-hidden="true">‹</span> Back</button>
      <header className="mpj-head">
        <div className="mpj-top">
          <h2 id="mpj-title" ref={heading} tabIndex={-1}>Matchup Projections</h2>
          <button ref={resetBtn} type="button" className="btn small mpj-reset" aria-haspopup="dialog" disabled={!onResetAll} title={onResetAll ? 'Reset every manual correction in this matchup' : 'No manual corrections in this matchup'} onClick={() => setAsking(true)}>Reset All</button>
        </div>
        <div className="mpj-player">{player}</div>
        <div className="mpj-context">{context}</div>
        <div className="mpj-context">{scenario}</div>
      </header>
      {games === null ? (
        <div className="small muted" role="status">Loading player statistics…</div>
      ) : games.length === 0 ? (
        <div className="small muted">No projected games in this matchup.</div>
      ) : (
        games.map((g, i) => {
          const open = toggled[g.game.id] ?? i === 0;
          const edits = g.categories.filter((c) => c.edited !== undefined).length;
          const body = `mpj-game-${g.game.id}`;
          return (
            <section key={g.game.id} className={`mpj-game${open ? ' open' : ''}`} data-game={g.game.id}>
              <h3>
                <button type="button" className="mpj-game-head" aria-expanded={open} aria-controls={body} onClick={() => setToggled((t) => ({ ...t, [g.game.id]: !open }))}>
                  <span className="mpj-date">{weekday(g.date)}, {formatShort(g.date)}</span>
                  <span className="mpj-opp">{opponentOf(g)}</span>
                  {SPOT[g.spot] && <span className="mpj-spot">{SPOT[g.spot]}</span>}
                  {edits > 0 && <span className="mpj-count">{edits} edited</span>}
                  <Chevron />
                </button>
              </h3>
              <div key={resets} id={body} className="mpj-grid" hidden={!open}>
                {g.categories.map((c) => !c.input ? <DerivedTile key={c.id} stat={c} /> : <Tile key={c.id} stat={c} onSave={(v) => onSave(g.game.id, c.id, v)} />)}
              </div>
            </section>
          );
        })
      )}
      {asking && (
        <ResetAllDialog
          onCancel={() => {
            setAsking(false);
            resetBtn.current?.focus({ preventScroll: true });
          }}
          onConfirm={() => {
            onResetAll?.();
            setAsking(false);
            setResets((n) => n + 1);
            heading.current?.focus({ preventScroll: true }); // the button is off once nothing is left to reset
          }}
        />
      )}
    </section>
  );
}
