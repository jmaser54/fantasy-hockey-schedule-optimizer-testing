/**
 * Matchup Projections for one skater (PP-001, owner request 2026-12-23; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits"): his projected games in the simulated matchup, each an
 * expandable section with a three-column grid of statistic tiles. A tile's number opens in place for editing, one at a time.
 *
 * Everything typed or restored is staged here (owner 2026-12-25) and written by the page's one Save, to the scenario it was opened from and nothing else. What is staged is the text itself, so an
 * unusable value stays as typed until it is corrected; the tiles calculated from others already follow the usable ones. Problems are listed once, under the header, when Save is pressed.
 *
 * It opens from the Category Breakdown and replaces the results until Back. It is not the Player Card and shares nothing with it. Presentational: the games, `preview` and `onSave` come from MatchupResults.
 */
import { useEffect, useRef, useState } from 'react';
import { formatShort, weekday } from '../domain/dates.ts';
import { EPS, GOAL_CAPPED, partsOf } from '../domain/derivedStats.ts';
import type { ProjectedGame, ProjectedStat } from '../domain/matchupScore.ts';
import { SKATER_CATEGORIES } from '../domain/scoring.ts';
import { formatValue } from '../domain/tradeImpact.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { useLeaveGuard, type LeaveGuard, type Leaving } from './useLeaveGuard.ts';

/** The category's name on a tile: the League Settings label without its parenthetical; one game's ice time is not an average. */
const NAMES = new Map<string, string>([...SKATER_CATEGORIES.map((c): [string, string] => [c.id, c.id === 'atoi' ? 'Time on Ice' : c.label.replace(/ \(.*\)$/, '')]), ['evg', 'Even-Strength Goals'], ['eva', 'Even-Strength Assists']]);
const nameOf = (id: string) => NAMES.get(id) ?? id;
const show = (id: string, v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : formatValue(id, v, 'rate'));

/** The field's starting text: the full number of an edit, else the projection as shown. ATOI is minutes:seconds. */
const draftOf = ({ id, value, edited }: ProjectedStat) =>
  value === null ? '' : edited !== undefined && id !== 'atoi' ? String(Number(value.toFixed(8))) : show(id, value).replace(/^\+/, '').replace('−', '-');

/** A typed value, or what is wrong with it (owner's wording, 2026-12-25): any decimal (a comma works as the point); ATOI as m:ss or decimal minutes, in seconds. Only Plus/Minus may be negative. */
export function readProjection(id: string, text: string): number | string {
  const t = text.trim().replace(',', '.').replace('−', '-');
  if (!t) return 'Enter a value.';
  if (id === 'atoi') {
    const m = /^(\d{1,2}):([0-5]\d)$/.exec(t);
    if (m) return Number(m[1]) * 60 + Number(m[2]);
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return id === 'atoi' ? 'Enter minutes:seconds (e.g., 24:30) or decimal minutes.' : 'Enter a valid number.';
  const v = Number(t);
  if (v < 0 && id !== 'pm') return 'Enter 0 or a positive number.';
  return id === 'atoi' ? v * 60 : v === 0 ? 0 : v;
}

const UNSAVED = 'Your manual stat adjustments have not been saved.';
const maxText = (max: number) => String(Math.floor(max * 100 + 1e-6) / 100);

/** Values by game id and category; null: the original projection. */
export type ProjectionChanges = Record<string, Record<string, number | null>>;
/** What the user did to one value and has not saved: the text as typed, or null to restore the original. */
type Staged = Record<string, string | null>;
const keyOf = (gameId: string, category: string) => `${gameId}|${category}`;
const statOf = (games: readonly ProjectedGame[], key: string) => games.flatMap((g) => g.categories.filter((c) => keyOf(g.game.id, c.id) === key))[0];

/** The staged entries read against the saved games: the usable values, what the page shows with them, and what is wrong with the rest. */
function evaluate(saved: readonly ProjectedGame[], staged: Staged, preview: (changes: ProjectionChanges) => ProjectedGame[]) {
  const values: ProjectionChanges = {};
  const errors = new Map<string, string>();
  const capped: { game: string; stat: ProjectedStat; value: number }[] = [];
  let dirty = false;
  const put = (game: string, stat: ProjectedStat, typed: number | null) => {
    const value = typed === stat.original ? null : typed; // the exact original is no edit
    (values[game] ??= {})[stat.id] = value;
    if (value !== (stat.edited ?? null)) dirty = true;
  };
  for (const g of saved) {
    for (const stat of g.categories) {
      const text = staged[keyOf(g.game.id, stat.id)];
      if (text === undefined || !stat.input) continue;
      const read = text === null ? null : readProjection(stat.id, text);
      if (typeof read === 'string') errors.set(keyOf(g.game.id, stat.id), read);
      else if (read !== null && GOAL_CAPPED.some((id) => id === stat.id)) capped.push({ game: g.game.id, stat, value: read });
      else put(g.game.id, stat, read);
    }
  }
  // Game-Winning Goals and Hat Tricks last: their limit is that game's Goals with everything staged.
  const limits = capped.length ? preview(values) : [];
  for (const { game, stat, value } of capped) {
    const max = statOf(limits, keyOf(game, stat.id))?.max;
    if (max !== undefined && value > max + EPS) errors.set(keyOf(game, stat.id), `Maximum for this game is ${maxText(max)}.`);
    else put(game, stat, value);
  }
  return { values, errors, dirty: dirty || errors.size > 0, games: Object.keys(values).length ? preview(values) : saved };
}

const Chevron = () => (
  <svg className="mpj-chev" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
);
const Restore = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v3.5h3.5M3.3 6.5A5.2 5.2 0 1 1 2.8 9" /></svg>
);

const Alert = () => (
  <svg className="mpj-alert" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="8" cy="8" r="6.5" /><path d="M8 4.8v3.8M8 11.1v.1" /></svg>
);

function Tile({ stat, text, open, error, errorId, onOpen, onClose, onType, onRestore }: {
  stat: ProjectedStat;
  /** What was typed and not saved, as typed. */
  text: string | undefined;
  open: boolean;
  /** Shown once Save has been pressed, until the value is usable. */
  error: string | undefined;
  errorId: string;
  onOpen: () => void;
  onClose: () => void;
  onType: (text: string) => void;
  /** Null when there is nothing to restore. */
  onRestore: (() => void) | null;
}) {
  const { id, original, value: now, edited, max, restored } = stat;
  const value = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!open && refocus.current) value.current?.focus({ preventScroll: true });
    refocus.current = false;
  }, [open]);
  const name = nameOf(id);
  const close = () => {
    refocus.current = true;
    onClose();
  };
  const restore = onRestore && (
    <button
      type="button"
      className="mpj-restore"
      aria-label={`Restore ${name} to ${show(id, restored)}`}
      title={`Restore ${show(id, restored)}`}
      onClick={() => {
        onRestore();
        if (open) close();
        else value.current?.focus({ preventScroll: true });
      }}
    >
      <Restore />
    </button>
  );
  const look = `${error ? ' invalid' : ''}${restore ? ' restorable' : ''}`;

  if (open) {
    return (
      <form
        className={`mpj-tile editing${look}`}
        data-cat={id}
        onSubmit={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <span className="mpj-name">{name}</span>
        {error && <Alert />}
        <input
          type="text"
          inputMode={id === 'pm' || id === 'atoi' ? 'text' : 'decimal'}
          autoComplete="off"
          autoFocus
          maxLength={8}
          aria-label={`${name} projection`}
          aria-describedby={[error && errorId, max !== undefined && `${errorId}-max`].filter(Boolean).join(' ') || undefined}
          aria-invalid={error ? true : undefined}
          value={text ?? draftOf(stat)}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            close();
          }}
        />
        {max !== undefined && <span id={`${errorId}-max`} className="mpj-max">Max {maxText(max)}</span>}
        {restore}
      </form>
    );
  }
  // A value that cannot be used is shown as it was typed.
  const raw = text !== undefined && (error !== undefined || typeof readProjection(id, text) === 'string' || (max !== undefined && (readProjection(id, text) as number) > max + EPS)) ? text.trim() : undefined;
  const shown = raw ?? show(id, now);
  const changed = raw !== undefined || edited !== undefined || now !== original; // edited, or lowered to what Goals allow
  return (
    <div className={`mpj-tile${changed ? ' edited' : ''}${look}`} data-cat={id}>
      <button ref={value} type="button" className="mpj-open" aria-label={`Edit ${name}: ${shown || 'blank'}${changed ? `, edited, originally ${show(id, original)}` : ''}${error ? `. ${error}` : ''}`} onClick={onOpen}>
        <span className="mpj-name">{name}</span>
        <span className={`mpj-value${raw !== undefined ? ' raw' : now === null ? ' none' : ''}`}><span>{shown || '\u00a0\u00a0\u00a0'}</span></span>
      </button>
      {error && <Alert />}
      {restore}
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
  /** Trade Lab's own words (PP-003); the Matchup Planner's by default. */
  scope?: 'matchup' | 'trade';
  player: string;
  /** Where he plays and for which side: "C, EDM · My Team vs Rivals". */
  context: string;
  /** The simulated period and the scenario the edits belong to. */
  scenario: string;
  /** His games as saved. Null while the statistics behind the projections load. */
  games: ProjectedGame[] | null;
  /** The same games with some values changed, as saving them would leave them. */
  preview: (changes: ProjectionChanges) => ProjectedGame[];
  /** "vs VGK" / "@ VGK" for one of his games. */
  opponentOf: (g: ProjectedGame) => string;
  onSave: (changes: ProjectionChanges) => void;
  /** Removes this player's manual adjustments in the matchup; null while he has none saved. */
  onReset: (() => void) | null;
  onBack: () => void;
  leaveGuard?: LeaveGuard;
}

export function MatchupProjections({ scope = 'matchup', player, context, scenario, games: saved, preview, opponentOf, onSave, onReset, onBack, leaveGuard }: MatchupProjectionsProps) {
  const [staged, setStaged] = useState<Staged>({});
  /** The one open editor. */
  const [editing, setEditing] = useState<string | null>(null);
  // The values that were unusable when Save was last pressed. Only they are marked, and each only until it is corrected, so nothing is called wrong while it is being typed.
  const [flagged, setFlagged] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<'reset' | Leaving | null>(null);
  /** The invalid value to show, once its game and editor are open; a new object each time. */
  const [goTo, setGoTo] = useState<{ key: string } | null>(null);
  const page = useRef<HTMLElement | null>(null);
  const backBtn = useRef<HTMLButtonElement | null>(null);
  const resetBtn = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    page.current?.scrollIntoView?.({ block: 'start' });
  }, []);
  useEffect(() => {
    if (!goTo) return;
    const input = page.current?.querySelector<HTMLElement>('.mpj-tile.editing input');
    input?.focus({ preventScroll: true });
    input?.closest('.mpj-tile')?.scrollIntoView?.({ block: 'center' });
  }, [goTo]);
  // The first game is open until the user closes it; any number can be open together.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const now = saved && evaluate(saved, staged, preview);
  const dirty = now ? now.dirty : Object.keys(staged).length > 0;
  useLeaveGuard(dirty, leaveGuard, setAsking);
  const errorId = (key: string) => `mpj-error-${key.replace('|', '-')}`;
  const problems = (now?.games ?? []).flatMap((g) =>
    g.categories.flatMap((c) => {
      const key = keyOf(g.game.id, c.id);
      const message = now!.errors.get(key);
      return message && flagged.has(key) ? [{ key, stat: nameOf(c.id), game: `${weekday(g.date)}, ${formatShort(g.date)} ${opponentOf(g)}`, message }] : [];
    }),
  );

  const without = (key: string): Staged => {
    const { [key]: _entry, ...rest } = staged;
    return rest;
  };
  const stage = (next: Staged) => {
    setStaged(next);
    const { errors } = evaluate(saved!, next, preview);
    if ([...flagged].some((k) => !errors.has(k))) setFlagged(new Set([...flagged].filter((k) => errors.has(k))));
  };
  const type = (key: string, text: string) => {
    const rest = without(key);
    // Back to exactly what the field opened with: nothing is staged for it. A blank field is never "nothing".
    const start = draftOf(statOf(evaluate(saved!, rest, preview).games, key)!);
    stage(text !== '' && text === start ? rest : { ...rest, [key]: text });
  };
  const restore = (key: string) => stage(statOf(saved!, key)?.edited === undefined ? without(key) : { ...staged, [key]: null });

  /** Writes everything staged; or, with anything unusable, writes nothing and leads to the first problem. */
  const save = (): boolean => {
    if (!saved || !now) return false;
    if (now.errors.size > 0) {
      const first = now.games.flatMap((g) => g.categories.map((c) => ({ game: g.game.id, key: keyOf(g.game.id, c.id) }))).find((x) => now.errors.has(x.key))!;
      setFlagged(new Set(now.errors.keys()));
      setToggled((t) => ({ ...t, [first.game]: true }));
      setEditing(first.key);
      setGoTo({ key: first.key });
      return false;
    }
    onSave(now.values);
    setStaged({});
    setFlagged(new Set());
    setEditing(null);
    return true;
  };

  return (
    <section className="mpj" aria-labelledby="mpj-title" ref={page}>
      <div className="mpj-bar">
        <button ref={backBtn} type="button" className="mpj-back" onClick={() => (dirty ? setAsking({ leave: onBack, from: backBtn.current }) : onBack())}><span aria-hidden="true">‹</span> Back</button>
        <button ref={resetBtn} type="button" className="btn small mpj-reset mp-soft" aria-haspopup="dialog" disabled={!onReset && !dirty} title={onReset || dirty ? undefined : 'No manual stat adjustments for this player'} onClick={() => setAsking('reset')}>Reset Stat Adjustments</button>
        <button
          type="button"
          className="btn small primary mpj-commit"
          disabled={!dirty}
          onClick={() => {
            if (save()) heading.current?.focus({ preventScroll: true }); // the button is off once everything is saved
          }}
        >
          Save
        </button>
      </div>
      <header className="mpj-head">
        <h2 id="mpj-title" ref={heading} tabIndex={-1}>{scope === 'trade' ? 'Trade Projections' : 'Matchup Projections'}</h2>
        <div className="mpj-player">{player}</div>
        <div className="mpj-context">{context}</div>
        <div className="mpj-context">{scenario}</div>
      </header>
      {problems.length > 0 && (
        <ul className="mpj-errors" role="status">
          {problems.map((p) => (
            <li key={p.key} id={errorId(p.key)}><Alert /><span><b>{p.stat}</b>, {p.game}: {p.message}</span></li>
          ))}
        </ul>
      )}
      {now === null ? (
        <div className="small muted" role="status">Loading player statistics…</div>
      ) : now.games.length === 0 ? (
        <div className="small muted">No projected games in this {scope}.</div>
      ) : (
        now.games.map((g, i) => {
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
              <div id={body} className="mpj-grid" hidden={!open}>
                {g.categories.map((c) => {
                  if (!c.input) return <DerivedTile key={c.id} stat={c} />;
                  const key = keyOf(g.game.id, c.id);
                  const text = staged[key] ?? undefined;
                  return (
                    <Tile
                      key={c.id}
                      stat={c}
                      text={text}
                      open={editing === key}
                      error={flagged.has(key) ? now.errors.get(key) : undefined}
                      errorId={errorId(key)}
                      onOpen={() => setEditing(key)}
                      onClose={() => setEditing((k) => (k === key ? null : k))}
                      onType={(t) => type(key, t)}
                      onRestore={text !== undefined || (c.edited !== undefined && c.value !== c.restored) ? () => restore(key) : null}
                    />
                  );
                })}
              </div>
            </section>
          );
        })
      )}
      {asking === 'reset' && (
        <ConfirmDialog
          title={`Reset ${player}’s Stat Adjustments?`}
          message={`All manual stat changes for ${player} in this ${scope} will be cleared.`}
          actions={[
            { label: 'Cancel', run: () => { setAsking(null); resetBtn.current?.focus({ preventScroll: true }); } },
            {
              label: 'Reset',
              look: 'danger',
              run: () => {
                onReset?.();
                setStaged({});
                setFlagged(new Set());
                setEditing(null);
                setAsking(null);
                heading.current?.focus({ preventScroll: true }); // the button is off once nothing is left to reset
              },
            },
          ]}
        />
      )}
      {asking && asking !== 'reset' && (
        <ConfirmDialog
          title="Save Changes?"
          message={UNSAVED}
          actions={[
            { label: 'Cancel', run: () => { setAsking(null); asking.from?.focus({ preventScroll: true }); } },
            { label: 'Discard', run: asking.leave },
            { label: 'Save', look: 'primary', run: () => { setAsking(null); if (save()) asking.leave(); } },
          ]}
        />
      )}
    </section>
  );
}
