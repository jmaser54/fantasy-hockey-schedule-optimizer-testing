/**
 * Teams (Batch 1, 2026-12-13). My Team is the existing roster page (`RosterView`, rendered by App); Opponent Teams is a placeholder until persistent opponent records exist.
 * Nothing here reads or writes saved state.
 */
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
