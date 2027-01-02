import { InjuryBadge, PlayerName } from './PlayerCard.tsx';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { irEligible } from '../domain/injury.ts';
import { createPortal } from 'react-dom';
import { CARD_ACTION_LABEL, requestFor, type CardAction } from '../domain/cardActions.ts';
import { easternToday } from '../domain/dates.ts';
import type { TransactionPlan, TransactionRequest } from '../domain/rosterTransactions.ts';
import { extractRosterNames, type MatchResult } from '../domain/rosterImport.ts';
import { describeIssue, effectivePositions, validateRoster } from '../domain/roster.ts';
import type { Player, Position, RosterEntry } from '../domain/types.ts';
import { useApp, type AppCtx } from './context.ts';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import { useGuidedAdd, useIrSwap } from './guidedAddContext.ts';
import { IR_FULL_MESSAGE, irSwapRequest, refusedOnlyForFullIr } from '../domain/irSwap.ts';
import { ActionConfirm } from './ActionConfirm.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { limitWarnings, overLimit } from '../domain/rosterResolve.ts';
import { LOOK } from './CardActions.tsx';
import { PlayerSearch, PosMenu, PosToggles, PreferredToggle, usePlayerIndex } from './common.tsx';

interface ReviewLine {
  raw: string;
  name: string;
  teamHint?: string;
  result: MatchResult;
  /** Chosen player id, or null to skip. */
  choice: string | null;
}

/** What one Add Players action did, shown until dismissed. Only `review` needs the user. */
interface ImportOutcome {
  added: number;
  alreadyOnRoster: number;
  /** Recognized players who are on another team's roster (an Opponent Team's import); they are never added. */
  onOtherTeam: number;
  review: ReviewLine[];
  unrecognized: string[];
  ignored: number;
}

type InputMode = 'paste' | 'image' | 'search';
const INPUT_MODES: { id: InputMode; label: string }[] = [
  { id: 'search', label: 'Search Players' },
  { id: 'image', label: 'Upload Image' },
  { id: 'paste', label: 'Paste Roster' },
];

/** `onGoLineup` is optional: the Matchup Planner's opponent roster has no lineup page to go to (no button then). */
/** An Add from this page. A Matchup Planner working roster's is team-wide: the player is on it for every date of the matchup (2027-01-02). My Team's and an Opponent Team's is dated today. */
const addRequest = (playerId: string, allDates: boolean): TransactionRequest => ({ type: 'apply', ops: [{ kind: 'add', playerId, date: easternToday(), ...(allDates ? { allDates } : {}) }] });
const isMatchupRoster = (team: AppCtx['team']) => !!team && !team.persistent;

export function RosterView({ onGoLineup }: { onGoLineup?: () => void }) {
  const { state, dispatch, resolve, toast, team, transact } = useApp();
  const guided = useGuidedAdd();
  const owner = team?.labels?.owner ?? 'your';
  const [mode, setMode] = useState<InputMode>(team?.entryMode ?? 'search');
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [askSync, setAskSync] = useState(false);
  const sync = team?.sync;
  // Entry tools (2026-11-26): always shown while the roster is empty; once it has players they fold into one
  // "Add Players" button, and reopen until Done or a paste/screenshot import that fully succeeds.
  // The Matchup Planner's working rosters (2026-12-21) always open with the tools folded, empty or not: the search and add controls appear only after Add Players is pressed.
  const folded = !!team && !team.persistent;
  const [entryOpen, setEntryOpen] = useState(() => !folded && state.roster.length === 0);
  useEffect(() => {
    if (!folded && state.roster.length === 0) setEntryOpen(true);
  }, [state.roster.length, folded]);
  // An import that leaves the roster over the league's limit keeps the tools open: they cannot be folded away while it is being resolved.
  // (2026-12-21) The import keeps every recognized player on the ordinary roster and marks it "being resolved" (`resolveImport`, saved with the state;
  // the team scope routes the action to the open Opponent Team). The ordinary Drop / Move to IR controls resolve it; until then the user cannot leave (App, Teams) and nothing here says "Done".
  const unresolved = !!state.resolveImport && overLimit(state.roster, state.league);
  const resolveFlag = (value: boolean) => dispatch({ type: 'setResolveImport', value });
  useEffect(() => {
    if (state.resolveImport && !overLimit(state.roster, state.league)) resolveFlag(false); // resolved: the flag is cleared (a stale flag is also ignored everywhere)
  }, [state.resolveImport, state.roster, state.league]); // eslint-disable-line react-hooks/exhaustive-deps
  const showEntry = entryOpen || (!folded && state.roster.length === 0) || unresolved;
  const closeEntry = () => {
    if (unresolved) return;
    setEntryOpen(false);
    setOutcome(null);
  };
  const { data } = useApp();
  const index = usePlayerIndex();
  const teamIds = useMemo(() => new Set(data.teams.map((t) => t.id)), [data.teams]);
  const onRoster = useMemo(() => new Set(state.roster.map((e) => e.playerId)), [state.roster]);

  const playersMap = useMemo(() => {
    const m = new Map<string, Player>();
    for (const e of state.roster) {
      const p = resolve(e.playerId);
      if (p) m.set(e.playerId, p);
    }
    return m;
  }, [state.roster, resolve]);
  // The limit warnings are above the player list (`RosterTable`); this notice keeps the per-player data issues.
  const issues = validateRoster(state.roster, playersMap, state.league).filter((i) => i.kind !== 'over-roster' && i.kind !== 'over-ir');

  const persistent = !!team?.persistent;
  /**
   * Several incoming players (paste, screenshot, review choices): every one is added to the ordinary roster, never silently dropped. On My Team they are the import baseline (`addPlayers`, no dated events,
   * as imports always were); on a persistent Opponent Team one planner transaction without the hard limit (warnings only, like the other unplanned imports); in the Matchup Planner's pool as before. When the
   * roster is left over the league's limit it is marked as being resolved (see `unresolved`).
   */
  const addImported = (ids: string[]): { added: number } => {
    const fresh = [...new Set(ids)].filter((id) => !onRoster.has(id));
    if (!fresh.length) return { added: 0 };
    if (persistent) {
      const plan = transact({ type: 'apply', ops: fresh.map((playerId) => ({ kind: 'add' as const, playerId, date: easternToday() })), enforceLimits: false });
      if (!plan.valid) return { added: 0 };
      dispatch({ type: 'rosterTransaction', plan });
    } else dispatch({ type: 'addPlayers', source: 'import', ids: fresh });
    // Every roster obeys the league's limit on imports: My Team, persistent Opponent Teams and (2026-12-22) both Matchup Planner working rosters.
    if (overLimit([...state.roster, ...fresh.map((playerId) => ({ playerId, onIr: false }))], state.league)) resolveFlag(true);
    return { added: fresh.length };
  };
  const add = (p: Player) => {
    if (onRoster.has(p.id)) return toast(`${p.name} is already on ${owner} roster`);
    // An Opponent Team's roster (Batch C): a player another persistent team already has is refused; the rest is a planner transaction like My Team's (2026-12-16).
    if (team?.persistent) {
      const other = team.persistent.claimedElsewhere(p.id);
      if (other) return toast(`${p.name} is already on ${other}`);
    }
    // A search addition is a roster transaction (limits enforced); only paste and screenshot imports are warning-only `addPlayers` (on My Team).
    const plan = transact(addRequest(p.id, isMatchupRoster(team)));
    // A full roster opens the guided Add with this player instead of a notification, on every roster: My Team, Opponent Teams and the Matchup Planner's working rosters (each provides the screen for its own roster).
    if (guided && refusedOnlyForFullRoster(plan)) return guided.start(p.id);
    if (!plan.valid) return toast(plan.errors[0]?.message ?? `${p.name} could not be added`);
    dispatch({ type: 'rosterTransaction', plan }); // the player is visibly a new row: no toast
  };

  /**
   * One Add Players action, for pasted text and screenshot text alike: exact, unambiguous players are
   * added at once; players already on the roster are skipped; only same-name or near matches wait
   * for the user; obvious non-player text is dropped.
   */
  const importText = (text: string): ImportOutcome => {
    const r = extractRosterNames(text, index, teamIds);
    const elsewhere = r.matched.filter((p) => !onRoster.has(p.id) && !!team?.persistent?.claimedElsewhere(p.id));
    const fresh = r.matched.filter((p) => !onRoster.has(p.id) && !team?.persistent?.claimedElsewhere(p.id));
    const fit = addImported(fresh.map((p) => p.id));
    const addedCount = fit.added;
    // A name whose candidate is already on the roster needs no decision: count it, don't ask.
    const settled = (x: (typeof r.review)[number]) =>
      x.preselect ? onRoster.has(x.preselect) : x.result.status === 'ambiguous' && x.result.candidates.some((c) => onRoster.has(c.id));
    const open = r.review.filter((x) => !settled(x));
    const result: ImportOutcome = {
      added: addedCount,
      alreadyOnRoster: r.matched.length - fresh.length - elsewhere.length + (r.review.length - open.length),
      onOtherTeam: elsewhere.length,
      review: open.map((x) => ({ raw: x.raw, name: x.name, teamHint: x.teamHint, result: x.result, choice: x.preselect ?? null })),
      unrecognized: r.unrecognized,
      ignored: r.ignored,
    };
    // A fully successful import (players added, nothing to review, no unrecognized names) folds the tools away, unless the roster now has to be resolved.
    if (addedCount > 0 && result.review.length === 0 && result.unrecognized.length === 0 && !overLimit([...state.roster, ...fresh.map((p) => ({ playerId: p.id, onIr: false }))], state.league)) {
      closeEntry();
      return result;
    }
    setOutcome(result);
    return result;
  };

  return (
    <div className="stack">
      <section className="panel">
        {/* One header row (2026-12-01; the action row used to sit under the title, a row of its own): the title, then Add Players (while the tools are
            folded) and Clear Roster, which stays visible whether the tools are open or folded (it only shows when the roster has players), then View Lineup.
            On phones the actions wrap onto a second line of the same header. */}
        <div className={`panel-head roster-head${showEntry || issues.length > 0 ? '' : ' solo'}`}>
          <h2>Roster</h2>
          {/* No counts or league summary here (owner requests 2026-11-26); the Roster tab shows the player count. */}
          {(!showEntry || state.roster.length > 0 || !!team?.sync) && (
            <div className="roster-actions">
              {!showEntry && (
                <button className="btn primary" aria-expanded={false} aria-controls="roster-entry" onClick={() => setEntryOpen(true)}>
                  Add Players
                </button>
              )}
              {sync && <button type="button" className="btn small ghost roster-sync" onClick={() => (sync.confirm ? setAskSync(true) : sync.run())}>Sync from My Team</button>}
              {askSync && sync?.confirm && <ConfirmDialog title="Sync from My Team?" message={sync.confirm} actions={[{ label: 'Cancel', run: () => setAskSync(false) }, { label: 'Sync', look: 'primary', run: () => { setAskSync(false); sync.run(); } }]} />}
              <ClearRosterButton />
            </div>
          )}
          {state.roster.length > 0 && onGoLineup && (
            <button className="btn small roster-lineup-btn" onClick={onGoLineup}>
              View Lineup →
            </button>
          )}
        </div>
        {(showEntry || issues.length > 0) && (
        <div className="panel-body stack roster-body">
          {showEntry && (
            <>
            {/* The switcher with, once the roster has players, a collapse chevron at its right (replaced Done, 2026-11-26). */}
            <div className="entry-head" id="roster-entry">
              <div className="mode-switch modes-3" role="tablist" aria-label="Add players">
                {INPUT_MODES.map((m) => (
                  <button key={m.id} role="tab" aria-selected={mode === m.id} onClick={() => setMode(m.id)}>
                    {/* One word per line, so all three labels are two lines; the space keeps the accessible name. */}
                    {m.label.split(' ').map((w, i) => (
                      <Fragment key={i}>
                        {i > 0 && ' '}
                        <span className="mode-word">{w}</span>
                      </Fragment>
                    ))}
                  </button>
                ))}
              </div>
              {state.roster.length > 0 && !unresolved && (
                <button type="button" className="entry-collapse" aria-label="Collapse player tools" aria-expanded={true} aria-controls="roster-entry" onClick={closeEntry}>
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M5.5 15 12 8.5 18.5 15" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>
            {mode === 'search' && (
              <div className="add-bar">
                <PlayerSearch onPick={add} exclude={onRoster} placeholder="Add a player by name…" alreadyIn={`on ${owner} roster.`} />
              </div>
            )}
            {mode === 'paste' && <PasteBox onImport={importText} />}
            {mode === 'image' && <ImageBox onImport={importText} />}
            {outcome && mode !== 'search' && (
              <ImportReview
                outcome={outcome}
                onChange={(review) => setOutcome({ ...outcome, review })}
                onDone={(ids) => {
                  const fit = addImported(ids);
                  // An import that left the roster over the limit is not finished: the summary stays until the roster is resolved.
                  if (fit.added && overLimit([...state.roster, ...ids.filter((id) => !onRoster.has(id)).map((playerId) => ({ playerId, onIr: false }))], state.league)) return setOutcome({ ...outcome, review: [] });
                  // The import is finished once its review is: with players on the roster, Done here folds the tools
                  // away like the collapse chevron (both mean "finished adding").
                  if (ids.length > 0 || state.roster.length > 0) closeEntry();
                  else setOutcome(null);
                }}
                onRoster={onRoster}
                unresolved={unresolved}
              />
            )}
            </>
          )}
          {issues.length > 0 && (
            <div className="notice" role="alert">
              <b>Roster doesn’t fit your league settings</b>
              <ul>
                {issues.map((i, k) => (
                  <li key={k}>{describeIssue(i)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        )}
      </section>

      {state.roster.length === 0 ? (
        <div className="panel empty">
          <strong>No players yet</strong>
          Search above, paste {owner} roster, or upload a screenshot from {team ? 'the league site' : 'your league site'}.
        </div>
      ) : (
        <RosterTable />
      )}
    </div>
  );
}

/** No autofocus: focusing on mount made phones zoom or jump when switching modes (owner report, 2026-11-21). */
function PasteBox({ onImport }: { onImport: (text: string) => ImportOutcome }) {
  const [text, setText] = useState('');
  const owner = useApp().team?.labels?.owner ?? 'your';
  return (
    <div className="stack" style={{ gap: 8 }}>
      <p className="paste-hint">Paste {owner} roster page - player names detected automatically</p>
      <textarea
        className="paste-box"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'Connor McDavid\nQuinn Hughes, VAN\nIgor Shesterkin\n…'}
        aria-label="Paste player names"
      />
      <div>
        <button
          className="btn primary"
          disabled={!text.trim()}
          onClick={() => {
            const r = onImport(text);
            if (r.added || r.alreadyOnRoster || r.onOtherTeam || r.review.length) setText('');
          }}
        >
          Add Players
        </button>
      </div>
    </div>
  );
}

interface Shot {
  id: number;
  file: File;
  status: 'reading' | 'done' | 'error';
  text?: string;
  ms?: number;
}

/**
 * Upload Image: one or more roster screenshots from any fantasy site or app, added at once or a few at
 * a time. Each is read on the device as soon as it is added; Add Players then imports the names found
 * in all of them together (duplicates across screenshots count once).
 */
function ImageBox({ onImport }: { onImport: (text: string) => ImportOutcome }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  useEffect(() => {
    // Start fetching the reader as soon as this panel opens, so the first screenshot is read sooner.
    import('./ocr.ts').then((m) => m.warmUpOcr()).catch(() => {});
  }, []);
  const addFiles = (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    const added = list.map((file) => ({ id: nextId.current++, file, status: 'reading' as const }));
    setShots((s) => [...s, ...added]);
    for (const shot of added) {
      const t0 = performance.now();
      import('./ocr.ts')
        .then((m) => m.readScreenshot(shot.file))
        .then((text) => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, status: 'done', text, ms: Math.round(performance.now() - t0) } : x))))
        .catch(() => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, status: 'error' } : x))));
    }
  };
  const reading = shots.filter((s) => s.status === 'reading').length;
  const ready = shots.filter((s) => s.status === 'done');
  return (
    <div className="stack" style={{ gap: 8 }}>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Choose roster screenshots"
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {shots.length > 0 && (
        <ul className="shots">
          {shots.map((s) => (
            <li key={s.id}>
              <span className="shot-name" title={s.file.name}>
                {s.file.name}
              </span>
              <span className={`small ${s.status === 'error' ? 'bad-text' : 'muted'}`}>
                {s.status === 'reading' ? 'Reading…' : s.status === 'error' ? 'Couldn’t read this image' : 'Ready'}
              </span>
              <button className="icon-btn" aria-label={`Remove ${s.file.name}`} title="Remove" onClick={() => setShots((x) => x.filter((y) => y.id !== s.id))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="row-actions shot-actions">
        <button className="btn" onClick={() => input.current?.click()}>
          {shots.length ? 'Add More Screenshots' : 'Choose Screenshots'}
        </button>
        <button
          className="btn primary"
          disabled={!ready.length || reading > 0}
          onClick={() => {
            const r = onImport(ready.map((s) => s.text).join('\n'));
            if (r.added || r.alreadyOnRoster || r.onOtherTeam || r.review.length) setShots([]);
          }}
        >
          {reading ? `Reading ${reading} screenshot${reading === 1 ? '' : 's'}…` : 'Add Players'}
        </button>
      </div>
      {/* Visible without hovering (2026-11-30), so touch users see it too. Copy only: screenshot processing is unchanged. */}
      <p className="small muted" style={{ margin: 0 }}>
        Screenshots are read on your device and never uploaded.
      </p>
    </div>
  );
}

/**
 * The result of an Add Players action. Exact matches were already added; only same-name players and
 * near matches are listed for a decision. Name-like text that matched nobody is tucked away under
 * "Not recognized", where it can still be added as a new player.
 */
function ImportReview(props: {
  outcome: ImportOutcome;
  onChange: (l: ReviewLine[]) => void;
  onDone: (ids: string[]) => void;
  onRoster: ReadonlySet<string>;
  /** The import left the roster over the league's limit: it is not finished, so there is no "Done" here until the roster is resolved. */
  unresolved?: boolean;
}) {
  const { teams, dispatch, toast, transact, team } = useApp();
  const guided = useGuidedAdd();
  const [creating, setCreating] = useState<string | null>(null);
  const owner = useApp().team?.labels?.owner ?? 'your';
  const lines = props.outcome.review;
  const set = (i: number, choice: string | null) => props.onChange(lines.map((l, k) => (k === i ? { ...l, choice } : l)));
  const chosen = [...new Set(lines.map((l) => l.choice).filter((c): c is string => !!c && !props.onRoster.has(c)))];
  const o = props.outcome;
  const summary = [
    o.added ? `${o.added} added` : '',
    o.alreadyOnRoster ? `${o.alreadyOnRoster} already on ${owner} roster` : '',
    o.onOtherTeam ? `${o.onOtherTeam} ${o.onOtherTeam === 1 ? 'player' : 'players'} already on another team’s roster` : '',
    lines.length ? `${lines.length} to review` : '',
  ].filter(Boolean);
  const createForm = (key: string, name: string, teamHint?: string, onCreated?: (p: Player) => void) =>
    creating === key && (
      <div style={{ gridColumn: '2 / -1' }}>
        <CustomPlayerForm
          initialName={name}
          initialTeam={teamHint}
          teams={[...teams.values()]}
          onCreate={(p) => {
            dispatch({ type: 'addCustomPlayer', player: p });
            if (onCreated) onCreated(p);
            else {
              // A single custom player the user just created is one addition: a roster transaction, limits enforced (on every roster).
              const plan = transact(addRequest(p.id, isMatchupRoster(team)), [p]);
              if (plan.valid) {
                dispatch({ type: 'rosterTransaction', plan });
              } else if (guided && refusedOnlyForFullRoster(plan)) guided.start(p.id); // the player was just stored above, so the guided screen resolves them
              else toast(plan.errors[0]?.message ?? `${p.name} could not be added`);
            }
            setCreating(null);
          }}
        />
      </div>
    );
  return (
    <div className="panel import-result" style={{ boxShadow: 'none' }}>
      <div className="panel-head">
        <h2>{summary.length ? summary.join(' · ') : 'No players found'}</h2>
        {lines.length > 0 ? (
          <>
            <button className="btn ghost" onClick={() => props.onDone([])}>
              Skip
            </button>
            <button className="btn primary" disabled={chosen.length === 0} onClick={() => props.onDone(chosen)}>
              Add {chosen.length} Player{chosen.length === 1 ? '' : 's'}
            </button>
          </>
        ) : props.unresolved ? null : (
          <button className="btn ghost" onClick={() => props.onDone([])}>
            Done
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <div className="panel-body review">
          {lines.map((l, i) => {
            const r = l.result;
            const candidates = r.status === 'ambiguous' || r.status === 'suggested' ? r.candidates : r.status === 'matched' ? [r.player] : [];
            return (
              <div key={i} className="review-row">
                <span>{l.choice ? <span className="ok">✓</span> : '?'}</span>
                <span className="raw" title={l.raw}>
                  {l.name}
                </span>
                <span className="opts">
                  {r.status === 'ambiguous' && <span className="small muted">Which one?</span>}
                  {r.status === 'suggested' && <span className="small muted">Did you mean</span>}
                  {candidates.map((c) => (
                    <button key={c.id} className="opt" aria-pressed={l.choice === c.id} onClick={() => set(i, l.choice === c.id ? null : c.id)}>
                      {c.name} · {c.team} · {c.positions.join('/')}
                      {props.onRoster.has(c.id) ? ' (on roster)' : ''}
                    </button>
                  ))}
                  {r.status !== 'matched' && (
                    <button className="opt" onClick={() => setCreating(creating === `r${i}` ? null : `r${i}`)}>
                      Add as New Player…
                    </button>
                  )}
                </span>
                {createForm(`r${i}`, l.name, l.teamHint, (p) =>
                  props.onChange(lines.map((x, k) => (k === i ? { ...x, choice: p.id, result: { status: 'matched', player: p } } : x))),
                )}
              </div>
            );
          })}
        </div>
      )}
      {(o.unrecognized.length > 0 || o.ignored > 0) && (
        <details className="import-extra">
          <summary className="small muted">
            {o.unrecognized.length ? `${o.unrecognized.length} name${o.unrecognized.length === 1 ? '' : 's'} not recognized · ` : ''}
            {o.ignored} line{o.ignored === 1 ? '' : 's'} of other text ignored
          </summary>
          {o.unrecognized.length > 0 && (
            <div className="review">
              {o.unrecognized.map((n) => (
                <div key={n} className="review-row">
                  <span>✕</span>
                  <span className="raw">{n}</span>
                  <span className="opts">
                    <button className="opt" onClick={() => setCreating(creating === `u${n}` ? null : `u${n}`)}>
                      Add as New Player…
                    </button>
                  </span>
                  {createForm(`u${n}`, n)}
                </div>
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}

function CustomPlayerForm(props: { initialName: string; initialTeam?: string; teams: { id: string; name: string }[]; onCreate: (p: Player) => void }) {
  const [name, setName] = useState(props.initialName);
  const [team, setTeam] = useState(props.initialTeam ?? '');
  const [positions, setPositions] = useState<Position[]>([]);
  const ok = name.trim() && team && positions.length > 0;
  return (
    <div className="form-row" style={{ alignItems: 'end', padding: '8px 0' }}>
      <div className="field">
        <label>Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>NHL Team</label>
        <select value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">Choose…</option>
          {props.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label>Eligible Positions</label>
        <PosToggles value={positions} onChange={setPositions} />
      </div>
      <div>
        <button
          className="btn primary small"
          disabled={!ok}
          onClick={() => props.onCreate({ id: `custom-${Date.now().toString(36)}`, name: name.trim(), team, positions, eligibilitySource: 'user' })}
        >
          Create
        </button>
      </div>
    </div>
  );
}

function RosterTable() {
  const { state, dispatch, resolve, teams, team, transact, toast } = useApp();
  const [pending, setPending] = useState<{ id: string; action: CardAction; plan: TransactionPlan } | null>(null);
  const mine = !team || !!team.persistent; // the user's own roster and a persistent Opponent Team: planner transactions with confirmation (limits enforced). A scoped scenario pool (the Matchup opponent's) keeps its own scenario-only actions.
  const showStar = !team?.rosterLocked || !!team.starrable;
  const teamName = team?.name ?? (state.teamName || 'Your Team');
  // A Matchup Planner working roster's Drop is team-wide (every date of the matchup).
  const dropRequest = (playerId: string): TransactionRequest => ({ type: 'apply', ops: [{ kind: 'drop', playerId, date: easternToday(), allDates: true }], enforceLimits: true });
  const rows = state.roster.map((e) => ({ e, p: resolve(e.playerId) }));
  const order = (r: { e: RosterEntry; p?: Player }) => (r.e.onIr ? 2 : r.p && effectivePositions(r.e, r.p).every((x) => x === 'G') ? 1 : 0);
  rows.sort((a, b) => order(a) - order(b));
  const guided = useGuidedAdd();
  const ask = (id: string, action: CardAction) => {
    const plan = transact(!mine && action === 'drop' ? dropRequest(id) : requestFor(action, id, easternToday()));
    // Activating a player when the active roster is full opens the guided screen (the same one an Add uses) instead of an error.
    if (action === 'activate' && guided && refusedOnlyForFullRoster(plan)) return guided.start(id);
    // Moving a player to IR when the IR is full (My Team and persistent Opponent Teams): pick a player on IR to activate instead; the swap is one transaction (2026-12-16).
    if (action === 'ir' && swapApi && refusedOnlyForFullIr(plan)) return swapApi.start(id);
    setPending({ id, action, plan });
  };
  // The full-IR swap in progress on My Team: the player waiting to go to IR, the message above the IR players (scrolled into view) and their Activate completing the swap.
  // My Team uses the app's swap (it can be started from other pages and returns there); a persistent Opponent Team's swap starts and ends on its own roster page, so it is held here
  // (in memory only; the page is keyed by team, so selecting another team ends it). The Matchup Planner's working rosters have no roster-size limit but the league's IR slots apply, with the same swap (2026-12-21).
  const appSwap = useIrSwap();
  const [teamSwapOut, setTeamSwapOut] = useState<string | null>(null);
  const swapApi = !team ? appSwap : { outgoingId: teamSwapOut, start: setTeamSwapOut, end: () => setTeamSwapOut(null) };
  const swapOut = swapApi?.outgoingId ?? null;
  const swapRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (swapOut) swapRef.current?.scrollIntoView?.({ block: 'center' });
  }, [swapOut]);
  const swapIn = (activateId: string) => {
    if (!swapOut || !swapApi) return;
    const plan = transact(irSwapRequest(swapOut, activateId, easternToday()));
    if (!plan.valid) return toast(plan.errors[0]?.message ?? 'That change is not allowed');
    dispatch({ type: 'rosterTransaction', plan });
    swapApi.end();
  };
  const firstIr = rows.find((r) => r.e.onIr && r.p)?.e.playerId;
  // One action button: the Player Card's own look (red Drop, amber Move to IR, accent Activate), 12-15px icon, a full accessible name on every width.
  const act = (action: CardAction, run: () => void) => (
    <button key={action} type="button" className={`${LOOK[action].cls} r-act r-act-${action}`} aria-label={CARD_ACTION_LABEL[action]} title={CARD_ACTION_LABEL[action]} onClick={run}>
      <svg viewBox="0 0 16 16" width={LOOK[action].size} height={LOOK[action].size} aria-hidden="true">
        <path d={LOOK[action].path} transform={LOOK[action].turn ? 'rotate(-45 8 8)' : undefined} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className={action === 'ir' ? 'r-act-text r-ir-text' : 'r-act-text'}>{action === 'ir' ? <><span className="r-ir-pre">Move to </span>IR</> : CARD_ACTION_LABEL[action]}</span>
    </button>
  );
  // A Matchup Planner working roster (no confirmation step): Move to IR is a planner transaction, so the league's IR slots hold; when IR is full the user picks a player to activate first (the same swap).
  const scenarioIr = (id: string) => {
    const plan = transact(requestFor('ir', id, easternToday()));
    if (refusedOnlyForFullIr(plan) && swapApi) return swapApi.start(id);
    if (!plan.valid) return toast(plan.errors[0]?.message ?? 'That change is not allowed');
    dispatch({ type: 'rosterTransaction', plan });
  };
  const actions = (e: RosterEntry, p?: Player) => {
    const id = e.playerId;
    const run = (action: CardAction, scenario: () => void) => () => (mine ? ask(id, action) : scenario());
    // Drop always asks first, on every roster. Activate and Move to IR on a working roster act at once, as before.
    const out: React.ReactNode[] = [act('drop', () => ask(id, 'drop'))];
    if (e.onIr) out.push(act('activate', swapOut ? () => swapIn(id) : run('activate', () => dispatch({ type: 'updateEntry', id, patch: { onIr: false } }))));
    else if (state.league.irSlots !== 0 && irEligible(p)) out.push(act('ir', run('ir', () => scenarioIr(id))));
    return out;
  };
  return (
    <section className="panel">
      {/* Directly above the player list, for every team (2026-12-22): judged live against the current league settings, so they come and go with the roster and the settings. */}
      {limitWarnings(state.roster, state.league).map((text) => (
        <div key={text} className="notice small roster-limit" role="alert">{text}</div>
      ))}
      <ul className="roster-list">
        {rows.map(({ e, p }) => {
          if (!p) {
            return (
              <li key={e.playerId} className="rrow missing">
                <span className="badge bad">Missing from Player Data</span>
                <button className="icon-btn" onClick={() => dispatch({ type: 'removePlayer', id: e.playerId })} aria-label="Remove">
                  ✕
                </button>
              </li>
            );
          }
          const pos = effectivePositions(e, p);
          const confirming = pending?.id === e.playerId && (mine || pending.action === 'drop') ? pending : null;
          return (
            <Fragment key={e.playerId}>
            {swapOut && e.playerId === firstIr && (
              <li className="ir-swap" ref={swapRef}>
                <span className="notice small" role="status">{IR_FULL_MESSAGE}</span>
                <button type="button" className="btn small" onClick={swapApi!.end}>Cancel</button>
              </li>
            )}
            <li key={e.playerId} className={`rrow${e.onIr ? ' on-ir' : ''}`}>
              <span className="r-name">
                {showStar && <PreferredToggle id={e.playerId} name={p.name} preferred={!!e.preferred} />}
                <span className="r-name-text">
                  <span className="r-name-line">
                    <PlayerName nhlId={p.nhlId} name={p.name} />
                  </span>
                  <span className="r-meta">
                    <span className="r-team" title={teams.get(p.team)?.name}>{p.team}</span>
                    <InjuryBadge nhlId={p.nhlId} />
                  </span>
                </span>
              </span>
              <PosMenu
                name={p.name}
                value={pos}
                source={p.eligibilitySource}
                overridden={!!e.positionsOverride}
                dataPositions={p.positions}
                onChange={(v) => dispatch({ type: 'updateEntry', id: e.playerId, patch: { positionsOverride: sameSet(v, p.positions) ? undefined : v } })}
                onReset={() => dispatch({ type: 'updateEntry', id: e.playerId, patch: { positionsOverride: undefined } })}
              />
              <span className="r-acts">{actions(e, p)}</span>
              {confirming && (
                <div className="r-confirm">
                  <ActionConfirm action={confirming.action} playerId={e.playerId} name={p.name} teamName={teamName} plan={confirming.plan} {...(mine ? {} : { request: () => dropRequest(e.playerId), changed: 'This roster changed. Please confirm again.' })} onCancel={() => setPending(null)} onDone={() => setPending(null)} />
                </div>
              )}
            </li>
            </Fragment>
          );
        })}
      </ul>
      <div className="panel-body small muted" style={{ borderTop: '1px solid var(--border)' }}>
        {/* The star sentence only where the rows show stars (a persistent Opponent Team's rows have none). */}
        {showStar && '★ Starred players get priority in automatically optimized lineups. Manual lineup changes take precedence. '}IR players don’t count toward the roster limit.
      </div>
    </section>
  );
}

/**
 * Clear Roster: red text on a white background with a subtle red outline (always visible), on its own
 * row directly under the Paste Roster / Search Players toggle, aligned left (owner request,
 * 2026-11-21). Separate from the toggle and shown in both modes. Same confirmation and clearRoster
 * action as before.
 */
function ClearRosterButton() {
  const { state, dispatch, team } = useApp();
  const [asking, setAsking] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  if (state.roster.length === 0) return null;
  return (
    <>
      <button type="button" className="clear-roster-btn" ref={btn} onClick={() => setAsking(true)}>
        Clear Roster
      </button>
      {/* Rendered in the body, outside the roster header, so the header's own styles (the phone header hides its h2) don't reach the dialog. */}
      {asking && createPortal(
        <ConfirmClearDialog
          count={state.roster.length}
          owner={team?.labels?.owner}
          onCancel={() => {
            setAsking(false);
            btn.current?.focus({ preventScroll: true });
          }}
          onConfirm={() => {
            setAsking(false);
            dispatch({ type: 'clearRoster' });
          }}
        />,
        document.body,
      )}
    </>
  );
}

/** The confirmation wording of Clear Roster (unchanged from the former native confirm()). */
export const clearRosterMessage = (count: number, owner = 'your') => `Remove all ${count} players from ${owner} roster? This can’t be undone. Your league settings are kept.`;

/**
 * In-app confirmation for Clear Roster (replaces the native confirm(), which some desktop browsers suppress or auto-cancel, leaving the button doing nothing).
 * An alertdialog: Cancel has the initial focus, Escape / Cancel / the backdrop cancel, Tab stays inside the two buttons.
 */
export function ConfirmClearDialog({ count, onCancel, onConfirm, owner }: { count: number; onCancel: () => void; onConfirm: () => void; owner?: string }) {
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel; // a re-render of the parent must not re-run the effect (it would move the focus back to Cancel)
  useEffect(() => {
    cancelBtn.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel.current();
      } else if (e.key === 'Tab') {
        const a = cancelBtn.current, b = confirmBtn.current;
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
    <div className="backdrop confirm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="panel modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="clear-roster-title" aria-describedby="clear-roster-msg">
        <div className="confirm-body">
          <span className="confirm-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6" />
            </svg>
          </span>
          <div className="confirm-text">
            <h2 id="clear-roster-title" className="confirm-title">Clear Roster</h2>
            <p id="clear-roster-msg" className="confirm-msg">{clearRosterMessage(count, owner)}</p>
          </div>
        </div>
        <div className="confirm-actions">
          <button type="button" className="btn" ref={cancelBtn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn danger" ref={confirmBtn} onClick={onConfirm}>
            Remove All
          </button>
        </div>
      </div>
    </div>
  );
}

function sameSet(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((x) => b.includes(x));
}
