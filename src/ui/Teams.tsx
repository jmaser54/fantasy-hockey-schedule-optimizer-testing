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

/**
 * A team's name, edited in place: saved when the field loses focus or Enter is pressed, restored by Escape. Presentational (name, placeholder and `onSave` come from the caller), so the
 * same field can head an opponent's page later.
 */
export function TeamNameField({ name, placeholder, onSave, label = 'Team name', id = 'team-name-input' }: { name: string; placeholder: string; /** Returning false means the name was refused: the field goes back to the saved name. */ onSave: (name: string) => boolean | void; label?: string; id?: string }) {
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


let lastSelected: string | null = null;

const issueText = (issue: 'empty' | 'taken', name: string) => (issue === 'empty' ? 'Enter a team name.' : `A team named “${cleanTeamName(name)}” already exists.`);

export function OpponentTeamsView() {
  const root = useApp();
  const { state, dispatch, toast } = root;
  const [selectedId, setSelected] = useState<string | null>(lastSelected);
  const selected = state.opponents.find((t) => t.id === selectedId) ?? state.opponents[0];
  useEffect(() => {
    lastSelected = selected?.id ?? null;
  }, [selected?.id]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setConfirmDelete(false), [selected?.id]);
  const full = state.opponents.length >= OPPONENT_TEAMS_MAX;

  const create = () => {
    const issue = teamNameIssue(state, draft);
    if (issue) return setError(issueText(issue, draft));
    const id = `opp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    dispatch({ type: 'opponentCreate', id, name: draft });
    setSelected(id);
    setDraft('');
    setError(null);
    setAdding(false);
    toast(`Added ${cleanTeamName(draft)}`);
  };
  const rename = (name: string): boolean => {
    if (!selected) return false;
    const issue = teamNameIssue(state, name, selected.id);
    if (issue) {
      toast(issueText(issue, name));
      return false;
    }
    dispatch({ type: 'opponentRename', id: selected.id, name });
    return true;
  };
  const remove = () => {
    if (!selected) return;
    const next = state.opponents.find((t) => t.id !== selected.id);
    dispatch({ type: 'opponentDelete', id: selected.id });
    setSelected(next?.id ?? null);
    setConfirmDelete(false);
    toast(`Deleted ${selected.name}`);
  };

  const noTeams = state.opponents.length === 0;
  const showForm = !full && (adding || noTeams);
  const closeForm = () => {
    setAdding(false);
    setDraft('');
    setError(null);
  };

  /* One compact panel (owner request 2026-12-16): the team chips with Add Team beside them, the selected team's name (renamed in place) with a small Delete, then that team's roster
     directly below. Add Team opens a one-line form in place; with no teams yet the form is already open. */
  return (
    <div className="stack">
      <section className="panel" aria-label="Opponent Teams">
        <div className="panel-head">
          <h2>Opponent Teams</h2>
        </div>
        <div className="panel-body opp-teams">
          {!noTeams && (
            <div className="opp-list" role="group" aria-label="Your Opponent Teams">
              {state.opponents.map((t) => (
                <button key={t.id} type="button" className="opp-chip" aria-pressed={t.id === selected?.id} onClick={() => setSelected(t.id)}>
                  <span className="opp-chip-name">{t.name}</span>
                  <span className="count">{t.roster.length}</span>
                </button>
              ))}
              {!showForm && !full && (
                <button type="button" className="opp-chip opp-add-chip" onClick={() => setAdding(true)}>
                  <span aria-hidden="true">+</span> Add Team
                </button>
              )}
            </div>
          )}
          {showForm && (
            <form
              className="opp-add"
              onSubmit={(e) => {
                e.preventDefault();
                create();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !noTeams) closeForm();
              }}
            >
              <label htmlFor="opp-new-name">New team</label>
              <input
                id="opp-new-name"
                type="text"
                value={draft}
                placeholder="Opponent team name"
                maxLength={TEAM_NAME_MAX}
                autoComplete="off"
                autoFocus={!noTeams}
                aria-invalid={!!error}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setError(null);
                }}
              />
              <span className="opp-add-btns">
                <button className="btn primary" type="submit">
                  Add Team
                </button>
                {!noTeams && (
                  <button className="btn" type="button" onClick={closeForm}>
                    Cancel
                  </button>
                )}
              </span>
            </form>
          )}
          {error && <p className="small opp-error" role="alert">{error}</p>}
          {full && <p className="small muted">You can keep up to {OPPONENT_TEAMS_MAX} Opponent Teams.</p>}
          {noTeams && <p className="small muted">Add the other teams in your league to keep their rosters here and research them in the Stats Normalizer.</p>}
          {selected && (
            <div className="opp-selected">
              <TeamNameField id="opp-team-name" key={selected.id} name={selected.name} placeholder="Team name" label="Team name" onSave={rename} />
              {confirmDelete ? (
                <div className="opp-confirm" role="alertdialog" aria-label={`Delete ${selected.name}`}>
                  <span>
                    Delete {selected.name}
                    {selected.roster.length > 0 ? ` and its ${selected.roster.length} player${selected.roster.length === 1 ? '' : 's'}` : ''}? This can’t be undone.
                  </span>
                  <span className="opp-confirm-btns">
                    <button type="button" className="btn small danger" onClick={remove}>
                      Delete
                    </button>
                    <button type="button" className="btn small" onClick={() => setConfirmDelete(false)}>
                      Cancel
                    </button>
                  </span>
                </div>
              ) : (
                <button type="button" className="opp-delete" aria-label="Delete Team" title={`Delete ${selected.name}`} onClick={() => setConfirmDelete(true)}>
                  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5" />
                  </svg>
                </button>
              )}
            </div>
          )}
        </div>
      </section>
      {selected && (
        <section className="stack" aria-label={`${selected.name} roster`}>
          {/* The same roster page the user's own team uses, scoped to this team: its edits reach this team's roster only, under the league's roster and IR limits. */}
          <OpponentRosterPane team={selected} key={selected.id} />
        </section>
      )}
    </div>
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
