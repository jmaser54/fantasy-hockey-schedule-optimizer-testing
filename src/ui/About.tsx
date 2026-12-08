/** About page, opened from the footer link (#about). Copy supplied by the owner, 2026-11-30; Trade Lab paragraph updated 2026-12-08. */
export function AboutView() {
  return (
    <section className="panel about">
      <div className="panel-head">
        <h2>About Playoff Planner</h2>
      </div>
      <div className="panel-body stack">
        <p style={{ margin: 0 }}>Playoff Planner enables fantasy hockey managers to make informed roster decisions, improve their teams, and increase their chances of winning it all.</p>
        <p style={{ margin: 0 }}>
          Managers can explore how their rosters align with upcoming NHL schedules across multiple time horizons, compare games by team and date, identify lineup opportunities, and evaluate how their custom
          roster and league settings shape their options.
        </p>
        <p style={{ margin: 0 }}>
          The normalized Player Rankings and Player Rater enable apples-to-apples player comparisons, even when there are significant differences in games played. This gives managers another perspective when
          evaluating potential trade targets, identifying emerging players, and recognizing production that might otherwise go overlooked.
        </p>
        <p style={{ margin: 0 }}>
          Trade Lab helps managers evaluate potential trades by showing how proposed moves affect their lineup and games gained or lost. It also projects player production across selectable time periods using each player’s production rate and scheduled games.
        </p>
        <p style={{ margin: 0 }}>No proprietary overall scores or arbitrary player grades. Just data.</p>
        <p style={{ margin: 0 }}>Created by Jeff Maser.</p>
      </div>
    </section>
  );
}
