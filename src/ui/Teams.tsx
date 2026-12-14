/**
 * Teams (Batch 1, 2026-12-13). My Team is the existing roster page (`RosterView`, rendered by App) under a compact team-name field (2026-12-14); Opponent Teams is a placeholder until
 * persistent opponent records exist. The only saved state written here is the user's team name.
 */
import { useEffect, useRef, useState } from 'react';
import { TEAM_NAME_MAX } from '../state/appState.ts';
import { useApp } from './context.ts';

/**
 * A team's name, edited in place: saved when the field loses focus or Enter is pressed, restored by Escape. Presentational (name, placeholder and `onSave` come from the caller), so the
 * same field can head an opponent's page later.
 */
export function TeamNameField({ name, placeholder, onSave, label = 'Team name' }: { name: string; placeholder: string; onSave: (name: string) => void; label?: string }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(name);
    } else if (draft.trim() !== name) onSave(draft);
    else setDraft(name);
  };
  return (
    <div className="team-name">
      <label htmlFor="team-name-input">{label}</label>
      <input
        id="team-name-input"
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

export function OpponentTeamsView() {
  return (
    <section className="panel" aria-label="Opponent Teams">
      <div className="panel-head">
        <h2>Opponent Teams</h2>
      </div>
      <div className="panel-body">
        <p>Coming soon: keep a record of each opponent’s roster here, so the Matchup Planner can start from it.</p>
        <p className="small muted">Until then, the Matchup Planner’s Opponent Roster step works as it always has.</p>
      </div>
    </section>
  );
}
