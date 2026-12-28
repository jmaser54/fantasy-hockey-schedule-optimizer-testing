/** About page, opened from the footer link (#about). Copy supplied by the owner: 2026-11-30; product descriptions and "How Our Data Is Updated" replaced 2026-12-28. */
export function AboutView() {
  return (
    <section className="panel about">
      <div className="panel-head">
        <h2>About Playoff Planner</h2>
      </div>
      <div className="panel-body stack">
        <p style={{ margin: 0 }}>Playoff Planner gives fantasy hockey managers the tools to make smarter roster decisions, from planning around NHL schedules to evaluating players, projections, and potential trades.</p>
        <p style={{ margin: 0 }}>Compare NHL games by team and date across upcoming time periods, and see how your roster and league settings affect lineup opportunities.</p>
        <p style={{ margin: 0 }}>Player Rankings and Player Rater provide normalized player comparisons that account for differences in games played.</p>
        <p style={{ margin: 0 }}>Trade Lab shows how proposed trades affect your lineup and games gained or lost, with projected player production across selectable time periods.</p>
        <h3>How Our Data Is Updated</h3>
        <p style={{ margin: 0 }}>Player statistics are updated using NHL game data after all games scheduled for the day are final and the statistics are available. Player ratings are recalculated with each update. Games currently in progress are not included.</p>
      </div>
    </section>
  );
}
