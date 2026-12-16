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

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const PENCIL = 'M10.5 2.5l3 3L6 13H3v-3l7.5-7.5zM9 4l3 3';
const CROSS = 'M4 4l8 8M12 4l-8 8';
const TRASH = 'M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5';

/**
 * Opponent Teams (compact layout, owner 2026-12-16): one short panel, so the selected team's roster gets the screen. Its head holds the title and Add Team; its body is ONE row that is, by
 * mode, the team picker with Rename and Delete icons, the New team field, the rename field, or the delete confirmation. The roster page follows directly.
 */
export function OpponentTeamsView() {
  const root = useApp();
  const { state, dispatch, toast } = root;
  const [selectedId, setSelected] = useState<string | null>(lastSelected);
  const selected = state.opponents.find((t) => t.id === selectedId) ?? state.opponents[0];
  useEffect(() => {
    lastSelected = selected?.id ?? null;
  }, [selected?.id]);
  type Mode = 'pick' | 'add' | 'rename' | 'delete';
  const [mode, setMode] = useState<Mode>('pick');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setMode((m) => (m === 'add' ? m : 'pick'));
  }, [selected?.id]);
  const full = state.opponents.length >= OPPONENT_TEAMS_MAX;
  const noTeams = state.opponents.length === 0;
  const adding = !full && (mode === 'add' || noTeams);
  const back = () => {
    setMode('pick');
    setDraft('');
    setError(null);
  };

  const create = () => {
    const issue = teamNameIssue(state, draft);
    if (issue) return setError(issueText(issue, draft));
    const id = `opp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    dispatch({ type: 'opponentCreate', id, name: draft });
    setSelected(id);
    back();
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
    setMode('pick');
    toast(`Deleted ${selected.name}`);
  };

  let row;
  if (adding)
    row = (
      <form
        className="opp-row"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !noTeams) back();
        }}
      >
        <input
          className="opp-field"
          type="text"
          aria-label="New team"
          value={draft}
          placeholder="Team name"
          maxLength={TEAM_NAME_MAX}
          autoComplete="off"
          autoFocus={!noTeams}
          aria-invalid={!!error}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
        />
        <button className="btn primary opp-btn" type="submit">
          Add Team
        </button>
        {!noTeams && (
          <button className="opp-icon" type="button" aria-label="Cancel" title="Cancel" onClick={back}>
            <Icon d={CROSS} />
          </button>
        )}
      </form>
    );
  else if (selected && mode === 'rename') row = <RenameRow key={selected.id} name={selected.name} onSave={rename} onDone={back} />;
  else if (selected && mode === 'delete')
    row = (
      <div className="opp-row opp-confirm" role="alertdialog" aria-label={`Delete ${selected.name}`}>
        <span className="opp-confirm-text">
          Delete {selected.name}
          {selected.roster.length > 0 ? ` and its ${selected.roster.length} player${selected.roster.length === 1 ? '' : 's'}` : ''}? This can’t be undone.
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
  else if (selected)
    row = (
      <div className="opp-row">
        {/* A native select (keyboard, phone pickers, accessible name) under a drawn face: the face ellipsizes the name and keeps the player count visible, which the select's own text cannot. */}
        <span className="opp-field opp-pick">
          <span className="opp-pick-face" aria-hidden="true">
            <span className="opp-pick-name">{selected.name}</span>
            <span className="opp-pick-count">{selected.roster.length}</span>
            <svg className="opp-pick-chev" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </span>
          <select aria-label="Opponent team" value={selected.id} onChange={(e) => setSelected(e.target.value)}>
            {state.opponents.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.roster.length})
              </option>
            ))}
          </select>
        </span>
        <button type="button" className="opp-icon" aria-label="Rename Team" title={`Rename ${selected.name}`} onClick={() => setMode('rename')}>
          <Icon d={PENCIL} />
        </button>
        <button type="button" className="opp-icon opp-delete" aria-label="Delete Team" title={`Delete ${selected.name}`} onClick={() => setMode('delete')}>
          <Icon d={TRASH} />
        </button>
      </div>
    );

  return (
    <div className="stack">
      <section className="panel opp-panel" aria-label="Opponent Teams">
        <div className="panel-head opp-head">
          <h2>Opponent Teams</h2>
          {!adding && !full && mode === 'pick' && (
            <button type="button" className="btn small opp-add-btn" onClick={() => setMode('add')}>
              <span aria-hidden="true">+</span> Add Team
            </button>
          )}
        </div>
        <div className="panel-body opp-teams">
          {row}
          {error && <p className="small opp-error" role="alert">{error}</p>}
          {full && mode === 'pick' && <p className="small muted opp-note">You can keep up to {OPPONENT_TEAMS_MAX} Opponent Teams.</p>}
          {noTeams && <p className="small muted opp-note">Add the other teams in your league to keep their rosters here and research them in the Stats Normalizer.</p>}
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

/** The selected team's name, edited in place of the picker: saved on Enter or when the field loses focus, Escape cancels; a refused name keeps the old one. */
function RenameRow({ name, onSave, onDone }: { name: string; onSave: (name: string) => boolean; onDone: () => void }) {
  const [draft, setDraft] = useState(name);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && draft.trim() !== name) onSave(draft);
    onDone();
  };
  return (
    <form
      className="opp-row"
      onSubmit={(e) => {
        e.preventDefault();
        finish(true);
      }}
    >
      <input
        className="opp-field"
        type="text"
        aria-label="Team name"
        value={draft}
        maxLength={TEAM_NAME_MAX}
        autoComplete="off"
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') finish(false);
        }}
      />
      <button className="btn primary opp-btn" type="submit" onMouseDown={(e) => e.preventDefault()}>
        Save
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
