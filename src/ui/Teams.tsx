/**
 * Teams (Batch 1, 2026-12-13). My Team is the existing roster page (`RosterView`, rendered by App) under a compact team-name field (2026-12-14). Opponent Teams (Batch C) manages the user's persistent
 * Opponent Teams: create, rename, delete (with a confirmation) and each team's roster, which reuses the roster page in a scoped context (`opponentTeamScope.ts`).
 */
import { useEffect, useRef, useState } from 'react';
import { cleanTeamName, OPPONENT_TEAMS_MAX, TEAM_NAME_MAX, teamNameIssue } from '../state/appState.ts';
import { Ctx, useApp } from './context.ts';
import { GuidedAdd } from './GuidedAdd.tsx';
import { GuidedAddCtx } from './guidedAddContext.ts';
import type { OpponentTeam } from '../state/appState.ts';
import { RosterView } from './Roster.tsx';
import { opponentTeamCtx } from './opponentTeamScope.ts';
import { blockedRoster, leaveText } from '../domain/rosterResolve.ts';
import { easternToday } from '../domain/dates.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';

/**
 * A team's name, edited in place: saved when the field loses focus or Enter is pressed, restored by Escape. Presentational (name, placeholder and `onSave` come from the caller), so the
 * same field can head an opponent's page later.
 */
export function TeamNameField({ name, placeholder, onSave, label = 'Team Name', id = 'team-name-input' }: { name: string; placeholder: string; /** Returning false means the name was refused: the field goes back to the saved name. */ onSave: (name: string) => boolean | void; label?: string; id?: string }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(name);
    } else if (draft.trim() !== name) {
      if (onSave(draft) === false) setDraft(name);
    } else setDraft(name);
  };
  return (
    <div className="team-name">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={draft}
        placeholder={placeholder}
        maxLength={TEAM_NAME_MAX}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            setDraft(name);
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** The top of Teams › My Team: the user's team name. It changes nothing but the name. */
export function MyTeamHeader() {
  const { state, dispatch } = useApp();
  return <TeamNameField name={state.teamName} placeholder="My Team" onSave={(name) => dispatch({ type: 'setTeamName', name })} />;
}


const issueText = (issue: 'empty' | 'taken', name: string) => (issue === 'empty' ? 'Enter a team name.' : `A team named “${cleanTeamName(name)}” already exists.`);
const playerCount = (n: number) => `${n} player${n === 1 ? '' : 's'}`;

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PENCIL = 'M10.5 2.5l3 3L6 13H3v-3l7.5-7.5zM9 4l3 3';
const CROSS = 'M4 4l8 8M12 4l-8 8';
const TRASH = 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5';

/**
 * Teams (unified 2026-12-22, owner decision, Confirmed): one page with one team selector. My Team is the first entry (marked as the user's own team) followed by the saved Opponent Teams; the
 * selected team's roster page shows below it. My Team keeps its team-name field; an Opponent Team keeps Rename and Delete (with the delete confirmation), the roster and IR limits and the
 * over-limit import protection. Every roster edit goes through the selected team's own context (`opponentTeamScope.ts` for an Opponent Team), so it can only reach that team. Which team is
 * selected is component state only: leaving the page and coming back starts on My Team again (unless a roster is still being resolved).
 */
const ME = 'me';
export function TeamsView({ onGoLineup }: { onGoLineup?: () => void } = {}) {
  const root = useApp();
  const { state, dispatch, toast } = root;
  // A roster whose import left it over the league's limit stays selected (also after a reload) until it is resolved (2026-12-21).
  const lock = blockedRoster(state, easternToday());
  const lockedId = lock?.tab === 'roster' ? (lock.teamId ?? ME) : null;
  const [picked, setPicked] = useState<string>(() => lockedId ?? ME);
  const open = picked === ME ? undefined : state.opponents.find((t) => t.id === picked);
  const selected = open ? open.id : ME; // a deleted team falls back to My Team
  type Mode = 'view' | 'add' | 'rename' | 'delete';
  const [mode, setMode] = useState<Mode>('view');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const full = state.opponents.length >= OPPONENT_TEAMS_MAX;
  const noTeams = state.opponents.length === 0;
  const back = () => {
    setMode('view');
    setDraft('');
    setError(null);
  };
  const choose = (id: string) => {
    if (lockedId && id !== lockedId) {
      const t = lockedId === ME ? state.roster : state.opponents.find((o) => o.id === lockedId)?.roster ?? [];
      return toast(leaveText(lockedId === ME ? entriesOn(t, state.rosterEvents, easternToday()) : t, state.league)); // not before the roster fits
    }
    setPicked(id);
    back();
  };

  const create = () => {
    const issue = teamNameIssue(state, draft);
    if (issue) return setError(issueText(issue, draft));
    const id = `opp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    dispatch({ type: 'opponentCreate', id, name: draft });
    choose(id); // a new team opens straight onto its (empty) roster
  };
  const rename = (name: string): boolean => {
    if (!open) return false;
    const issue = teamNameIssue(state, name, open.id);
    if (issue) {
      toast(issueText(issue, name));
      return false;
    }
    dispatch({ type: 'opponentRename', id: open.id, name });
    return true;
  };
  const remove = () => {
    if (!open) return;
    dispatch({ type: 'opponentDelete', id: open.id });
    setPicked(ME);
    back();
  };

  const adding = mode === 'add' && !full;
  let body = null;
  if (open && mode === 'rename') body = <RenameRow key={open.id} name={open.name} onSave={rename} onDone={back} />;
  else if (open && mode === 'delete')
    body = (
      <div className="opp-row opp-confirm" role="alertdialog" aria-label={`Delete ${open.name}`}>
        <span className="opp-confirm-text">
          Delete {open.name}
          {open.roster.length > 0 ? ` and its ${playerCount(open.roster.length)}` : ''}? This can’t be undone.
        </span>
        <span className="opp-confirm-btns">
          <button type="button" className="btn small danger" onClick={remove}>
            Delete
          </button>
          <button type="button" className="btn small" onClick={back}>
            Cancel
          </button>
        </span>
      </div>
    );
  else if (adding)
    body = (
      <form
        className="opp-row"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') back();
        }}
      >
        <input
          className="opp-field"
          type="text"
          aria-label="New team"
          value={draft}
          placeholder="Team Name"
          maxLength={TEAM_NAME_MAX}
          autoComplete="off"
          autoFocus
          aria-invalid={!!error}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
        />
        <button className="btn primary opp-btn" type="submit">
          Add Team
        </button>
        <button className="opp-icon" type="button" aria-label="Cancel" title="Cancel" onClick={back}>
          <Icon d={CROSS} />
        </button>
      </form>
    );
  const note = error ? <p className="small opp-error" role="alert">{error}</p> : null;
  const myName = state.teamName.trim() || 'My Team';
  return (
    <div className="stack">
      <section className="panel opp-panel" aria-label="Teams">
        <div className="panel-head opp-head opp-team-head">
          <label className="opp-pick">
            <span className="opp-pick-label">Team</span>
            <select className="opp-select" aria-label="Team" value={selected} onChange={(e) => choose(e.target.value)}>
              <option value={ME}>{myName === 'My Team' ? `My Team (${playerCount(state.roster.length)})` : `${myName} (My Team, ${playerCount(state.roster.length)})`}</option>
              {state.opponents.map((t) => (
                <option key={t.id} value={t.id}>{`${t.name} (${playerCount(t.roster.length)})`}</option>
              ))}
            </select>
          </label>
          {open && mode === 'view' && (
            <>
              <button type="button" className="opp-icon" aria-label="Rename Team" title={`Rename ${open.name}`} onClick={() => setMode('rename')}>
                <Icon d={PENCIL} />
              </button>
              <button type="button" className="opp-icon opp-delete" aria-label="Delete Team" title={`Delete ${open.name}`} onClick={() => setMode('delete')}>
                <Icon d={TRASH} />
              </button>
            </>
          )}
          {mode === 'view' && !full && (
            <button type="button" className="btn small opp-add-btn" onClick={() => setMode('add')}>
              <span aria-hidden="true">+</span> Add Team
            </button>
          )}
        </div>
        {(body || note || (full && mode === 'view') || (noTeams && selected === ME && mode === 'view')) && (
          <div className="panel-body opp-teams">
            {body}
            {note}
            {full && mode === 'view' && <p className="small muted opp-note">You can keep up to {OPPONENT_TEAMS_MAX} Opponent Teams.</p>}
            {noTeams && selected === ME && mode === 'view' && <p className="small muted opp-note">Add the other teams in your league to keep their rosters here and research them in the Stats Normalizer.</p>}
          </div>
        )}
      </section>
      {open ? (
        <section className="stack" aria-label={`${open.name} roster`}>
          {/* The same roster page the user's own team uses, scoped to this team: its edits reach this team's roster only, under the league's roster and IR limits. */}
          <OpponentRosterPane team={open} key={open.id} />
        </section>
      ) : (
        <>
          <MyTeamHeader />
          <RosterView onGoLineup={onGoLineup} />
        </>
      )}
    </div>
  );
}

/**
 * The open team's name, edited in place (owner request 2026-12-17): Save or Enter commits, Cancel or Escape discards the draft and keeps the saved name. Leaving the field does nothing (no
 * silent save on blur); a refused name keeps the old one and leaves the field open to correct.
 */
function RenameRow({ name, onSave, onDone }: { name: string; onSave: (name: string) => boolean; onDone: () => void }) {
  const [draft, setDraft] = useState(name);
  const save = () => {
    if (draft.trim() !== name && !onSave(draft)) return; // refused (the toast says why): the field stays open with the draft
    onDone();
  };
  return (
    <form
      className="opp-row"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        className="opp-field"
        type="text"
        aria-label="Team Name"
        value={draft}
        maxLength={TEAM_NAME_MAX}
        autoComplete="off"
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onDone();
          }
        }}
      />
      <button className="btn primary opp-btn" type="submit">
        Save
      </button>
      <button className="btn opp-btn" type="button" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}

/**
 * One Opponent Team's roster page with the guided full-roster Add (owner request 2026-12-16): the same screen My Team shows when an Add meets a full roster, in this team's scoped context. The
 * incoming player lives here (in memory only); the screen replaces the roster page while it is open and ends on Cancel, Confirm or when another team is selected (keyed by team).
 */
function OpponentRosterPane({ team }: { team: OpponentTeam }) {
  const root = useApp();
  const [guidedId, setGuidedId] = useState<string | null>(null);
  useEffect(() => {
    if (guidedId) window.scrollTo(0, 0);
  }, [guidedId]);
  return (
    <Ctx.Provider value={opponentTeamCtx(root, team)}>
      <GuidedAddCtx.Provider value={{ start: setGuidedId }}>
        {guidedId ? <GuidedAdd incomingId={guidedId} onDone={() => setGuidedId(null)} onCancel={() => setGuidedId(null)} /> : <RosterView />}
      </GuidedAddCtx.Provider>
    </Ctx.Provider>
  );
}
