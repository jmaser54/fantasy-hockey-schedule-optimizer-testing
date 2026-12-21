import { InjuryBadge, PlayerName } from './PlayerCard.tsx';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { irEligible } from '../domain/injury.ts';
import { createPortal } from 'react-dom';
import { CARD_ACTION_LABEL, requestFor, type CardAction } from '../domain/cardActions.ts';
import { easternToday } from '../domain/dates.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import { extractRosterNames, type MatchResult } from '../domain/rosterImport.ts';
import { describeIssue, effectivePositions, validateRoster } from '../domain/roster.ts';
import type { Player, Position, RosterEntry } from '../domain/types.ts';
import { useApp } from './context.ts';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import { planTeamAdds } from '../domain/teamRoster.ts';
import { useGuidedAdd, useIrSwap } from './guidedAddContext.ts';
import { IR_FULL_MESSAGE, irSwapRequest, refusedOnlyForFullIr } from '../domain/irSwap.ts';
import { ActionConfirm } from './ActionConfirm.tsx';
import { PendingAdds } from './PendingAdds.tsx';
import { players as nPlayers, type PendingImport } from '../domain/pendingAdds.ts';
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
  /** An import (My Team or an Opponent Team) that did not fit the league's roster limit: how many players are waiting for roster room (held in the pending list, 2026-12-18). */
  notAdded?: number;
  alreadyOnRoster: number;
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
export function RosterView({ onGoLineup }: { onGoLineup?: () => void }) {
  const { state, dispatch, resolve, toast, team, transact } = useApp();
  const guided = useGuidedAdd();
  const owner = team?.labels?.owner ?? 'your';
  const [mode, setMode] = useState<InputMode>(team?.entryMode ?? 'search');
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  // Entry tools (2026-11-26): always shown while the roster is empty; once it has players they fold into one
  // "Add Players" button, and reopen until Done or a paste/screenshot import that fully succeeds.
  // The Matchup Planner's working rosters (2026-12-21) always open with the tools folded, empty or not: the search and add controls appear only after Add Players is pressed.
  const folded = !!team && !team.persistent;
  const [entryOpen, setEntryOpen] = useState(() => !folded && state.roster.length === 0);
  useEffect(() => {
    if (!folded && state.roster.length === 0) setEntryOpen(true);
  }, [state.roster.length, folded]);
  const showEntry = entryOpen || (!folded && state.roster.length === 0);
  const closeEntry = () => {
    setEntryOpen(false);
    setOutcome(null);
  };
  // Players an import could not add because the roster is full (2026-12-18): kept, with the user's IR / Drop selections, until they are added or the user cancels. Saved with the app
  // state per team (My Team's `pendingImport`, each Opponent Team's own; the team scope routes the action), so leaving the page or reloading keeps it. Only teams with limits have one.
  const pend: PendingImport | null = !team || team.persistent ? state.pendingImport ?? null : null;
  const setPend = (value: PendingImport | null) => dispatch({ type: 'setPendingImport', value });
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
  const issues = validateRoster(state.roster, playersMap, state.league);

  const persistent = !!team?.persistent;
  /** My Team and persistent Opponent Teams obey the league's roster limit on imports (owner request 2026-12-18); the Matchup Planner's opponent scenario pool has no limits. */
  const enforced = !team || persistent;
  /**
   * Several incoming players (paste, screenshot, review choices) on a team with limits: the players the planner accepts, in order, are added now; the rest wait in the pending list for
   * roster room. An Opponent Team commits the accepted players as one planner transaction; My Team adds them as the import's baseline (`addPlayers`, no dated events, as imports always did),
   * now limited to the players that fit. Elsewhere (the Matchup opponent's pool) every player is added, as before.
   */
  const addImported = (ids: string[]): { added: number; notAdded: number } => {
    if (!ids.length) return { added: 0, notAdded: 0 };
    const r = enforced ? planTeamAdds(state.roster, easternToday(), transact, ids) : { plan: null, added: [...new Set(ids)], refused: [] as string[] };
    // One bulk transaction (owner request 2026-12-21): when the upload does not all fit, NOTHING is added now; every recognized player is staged and the user resolves the whole roster in one place.
    if (enforced && (r.refused.length > 0 || (pend?.ids.length ?? 0) > 0)) {
      const staged = [...new Set([...(pend?.ids ?? []), ...ids.filter((id) => !onRoster.has(id))])];
      setPend({ ids: staged, picks: pend?.picks ?? {} });
      return { added: 0, notAdded: staged.length };
    }
    if (persistent) {
      if (r.plan) dispatch({ type: 'rosterTransaction', plan: r.plan });
    } else if (r.added.length) dispatch({ type: 'addPlayers', source: 'import', ids: r.added });
    if (r.added.length) toast(`Added ${nPlayers(r.added.length)}`);
    return { added: r.added.length, notAdded: 0 };
  };
  const add = (p: Player) => {
    if (onRoster.has(p.id)) return toast(`${p.name} is already on ${owner} roster`);
    // An Opponent Team's roster (Batch C): a player another persistent team already has is refused; the rest is a planner transaction like My Team's (2026-12-16).
    if (team?.persistent) {
      const other = team.persistent.claimedElsewhere(p.id);
      if (other) return toast(`${p.name} is already on ${other}`);
    }
    // A search addition is a roster transaction (limits enforced); only paste and screenshot imports are warning-only `addPlayers` (on My Team).
    const plan = transact({ type: 'apply', ops: [{ kind: 'add', playerId: p.id, date: easternToday() }] });
    // My Team and persistent Opponent Teams: a full roster opens the guided Add with this player instead of a notification. The Matchup Planner's opponent scenario pool keeps its own handling.
    if ((!team || persistent) && guided && refusedOnlyForFullRoster(plan)) return guided.start(p.id);
    if (!plan.valid) return toast(plan.errors[0]?.message ?? `${p.name} could not be added`);
    dispatch({ type: 'rosterTransaction', plan });
    toast(`Added ${p.name}`);
  };

  /**
   * One Add Players action, for pasted text and screenshot text alike: exact, unambiguous players are
   * added at once; players already on the roster are skipped; only same-name or near matches wait
   * for the user; obvious non-player text is dropped.
   */
  const importText = (text: string): ImportOutcome => {
    const r = extractRosterNames(text, index, teamIds);
    const fresh = r.matched.filter((p) => !onRoster.has(p.id) && !team?.persistent?.claimedElsewhere(p.id));
    // An import obeys the league's limits (My Team and Opponent Teams): what does not fit waits in the pending list (never silently over the limit, never forgotten).
    const fit = addImported(fresh.map((p) => p.id));
    const addedCount = fit.added;
    // A name whose candidate is already on the roster needs no decision: count it, don't ask.
    const settled = (x: (typeof r.review)[number]) =>
      x.preselect ? onRoster.has(x.preselect) : x.result.status === 'ambiguous' && x.result.candidates.some((c) => onRoster.has(c.id));
    const open = r.review.filter((x) => !settled(x));
    const result: ImportOutcome = {
      added: addedCount,
      ...(fit.notAdded ? { notAdded: fit.notAdded } : {}),
      alreadyOnRoster: r.matched.length - fresh.length + (r.review.length - open.length),
      review: open.map((x) => ({ raw: x.raw, name: x.name, teamHint: x.teamHint, result: x.result, choice: x.preselect ?? null })),
      unrecognized: r.unrecognized,
      ignored: r.ignored,
    };
    // A fully successful import (players added, nothing to review, no unrecognized names, nothing left out) folds the tools away.
    if (addedCount > 0 && result.review.length === 0 && result.unrecognized.length === 0 && !fit.notAdded) {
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
        <div className={`panel-head roster-head${showEntry || issues.length > 0 || pend ? '' : ' solo'}`}>
          <h2>Roster</h2>
          {/* No counts or league summary here (owner requests 2026-11-26); the Roster tab shows the player count. */}
          {(!showEntry || state.roster.length > 0 || !!team?.sync) && (
            <div className="roster-actions">
              {!showEntry && (
                <button className="btn primary" aria-expanded={false} aria-controls="roster-entry" onClick={() => setEntryOpen(true)}>
                  Add Players
                </button>
              )}
              {team?.sync && <button type="button" className="btn small ghost roster-sync" onClick={team.sync.run}>Sync from My Team</button>}
              <ClearRosterButton />
            </div>
          )}
          {state.roster.length > 0 && onGoLineup && (
            <button className="btn small roster-lineup-btn" onClick={onGoLineup}>
              View Lineup →
            </button>
          )}
        </div>
        {(showEntry || issues.length > 0 || pend) && (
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
              {state.roster.length > 0 && (
                <button type="button" className="entry-collapse" aria-label="Collapse player tools" aria-expanded={true} aria-controls="roster-entry" onClick={closeEntry}>
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M5.5 15 12 8.5 18.5 15" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>
            {mode === 'search' && (
              <div className="add-bar">
                <PlayerSearch onPick={add} exclude={onRoster} placeholder="Add a player by name…" />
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
                  // Players left waiting for roster room keep the pending list open (the import is not finished); its own Add / Skip end it.
                  if (fit.notAdded) return setOutcome({ ...outcome, review: [], notAdded: fit.notAdded });
                  // The import is finished once its review is: with players on the roster, Done here folds the tools
                  // away like the collapse chevron (both mean "finished adding").
                  if (ids.length > 0 || state.roster.length > 0) closeEntry();
                  else setOutcome(null);
                }}
                onRoster={onRoster}
                waiting={pend?.ids.length ?? 0}
              />
            )}
            </>
          )}
          {pend && (
            <PendingAdds
              value={pend}
              onChange={setPend}
              onFinish={() => {
                setPend(null);
                // The roster room is settled (players added, or skipped): an import with nothing else to review is finished.
                if (!outcome || (outcome.review.length === 0 && outcome.unrecognized.length === 0)) closeEntry();
                else setOutcome({ ...outcome, notAdded: undefined });
              }}
            />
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
            if (r.added || r.alreadyOnRoster || r.review.length) setText('');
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
            if (r.added || r.alreadyOnRoster || r.review.length) setShots([]);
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
  /** Players from this import are waiting for roster room: the pending list below carries the next step, so there is no "Done" here. */
  waiting?: number;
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
    props.waiting ? `${props.waiting} waiting for roster room` : '',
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
              // A single custom player the user just created is one addition: a roster transaction, limits enforced (My Team and persistent Opponent Teams alike).
              const plan = transact({ type: 'apply', ops: [{ kind: 'add', playerId: p.id, date: easternToday() }] }, [p]);
              if (plan.valid) {
                dispatch({ type: 'rosterTransaction', plan });
                toast(`Added ${p.name}`);
              } else if ((!team || team.persistent) && guided && refusedOnlyForFullRoster(plan)) guided.start(p.id); // the player was just stored above, so the guided screen resolves them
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
        ) : props.waiting ? null : (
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
  const teamName = state.teamName || 'Your Team';
  const rows = state.roster.map((e) => ({ e, p: resolve(e.playerId) }));
  const order = (r: { e: RosterEntry; p?: Player }) => (r.e.onIr ? 2 : r.p && effectivePositions(r.e, r.p).every((x) => x === 'G') ? 1 : 0);
  rows.sort((a, b) => order(a) - order(b));
  const guided = useGuidedAdd();
  const ask = (id: string, action: CardAction) => {
    const plan = transact(requestFor(action, id, easternToday()));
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
    toast(`Activated ${resolve(activateId)?.name ?? activateId}. ${resolve(swapOut)?.name ?? swapOut} moved to IR.`);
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
    const out: React.ReactNode[] = [act('drop', run('drop', () => dispatch({ type: 'removePlayer', id })))];
    if (e.onIr) out.push(act('activate', swapOut ? () => swapIn(id) : run('activate', () => dispatch({ type: 'updateEntry', id, patch: { onIr: false } }))));
    else if (state.league.irSlots !== 0 && irEligible(p)) out.push(act('ir', run('ir', () => scenarioIr(id))));
    return out;
  };
  return (
    <section className="panel">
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
          const confirming = mine && pending?.id === e.playerId ? pending : null;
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
                  <ActionConfirm action={confirming.action} playerId={e.playerId} name={p.name} teamName={teamName} plan={confirming.plan} onCancel={() => setPending(null)} onDone={() => setPending(null)} />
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
  const { state, dispatch, toast, team } = useApp();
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
            toast('Roster cleared');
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
            Remove all
          </button>
        </div>
      </div>
    </div>
  );
}

function sameSet(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((x) => b.includes(x));
}
