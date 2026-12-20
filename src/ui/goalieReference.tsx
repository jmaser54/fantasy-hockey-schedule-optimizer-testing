/**
 * Goalie categories shown for reference only (2026-12-20): the one presentation used by the Matchup Planner's scoreboard and Trade Lab's Projected Production. The numbers are the goalies' own
 * actual statistics (`goalieColumnsFor`, domain), never a projection of starts, never a winner and never in a record. A cell is the value or "n/a"; a value built from fewer goalies than a
 * side has is flagged `**`.
 */
import type { GoalieColumn } from '../domain/matchupScore.ts';
import type { ReferenceColumn } from './TradeImpact.tsx';

export const GOALIE_NOTE_REFERENCE = 'Goalie statistics are actual stats shown for reference and are not projected; they are not included in the matchup record.';
export const GOALIE_NOTE_MATCHUP = 'Goalie statistics are actual accumulated matchup statistics, not projections, and are excluded from the matchup record.';
export const GOALIE_NOTE_TRADE = 'Goalie statistics are actual stats under the selected production-rate period, shown for reference. Goalies are not projected and are not included in the category record.';
export const GOALIE_MISSING_NOTE = 'A goalie with no games in the selected production-rate period is left out of that total.';

/** A goalie category's label: a per-game rate carries its unit in the label (W/GP), never in the cells; totals and ratios keep the plain label. */
export const goalieLabel = (g: Pick<GoalieColumn, 'label' | 'unit'>) => (g.unit === 'perGame' ? `${g.label}/GP` : g.label);

/**
 * A goalie category value as the scoreboard shows it: SV% to three places, GAA to two; an actual accumulated count as an integer; a per-game rate to two places (saves to one, 22.4), with no unit
 * in the cell (the header says /GP).
 */
export const goalieText = (g: Pick<GoalieColumn, 'id' | 'unit'>, v: number) =>
  g.id === 'svpct' ? v.toFixed(3) : g.id === 'gaa' ? v.toFixed(2) : g.unit === 'total' ? String(Math.round(v)) : v.toFixed(g.id === 'sv' ? 1 : 2);

/**
 * The goalie columns as the category table's reference columns. `out` is the `opponent` side of each column (Trade Lab: the goalies going out) and `incoming` the `me` side. `flagMissing`: mark a value
 * that leaves a seated goalie out (`**`); the Matchup Planner's matchup basis names such goalies in its note instead.
 */
export function goalieReferenceColumns(goalies: readonly GoalieColumn[], flagMissing: boolean): ReferenceColumn[] {
  const marked = (v: { value: number | null; missing: string[] }) => flagMissing && v.missing.length > 0 && v.value !== null;
  const val = (g: GoalieColumn, v: { value: number | null; missing: string[] }) => (v.value === null ? <span className="muted">n/a</span> : <span>{goalieText(g, v.value)}</span>);
  return goalies.map((g) => ({ id: g.id, label: goalieLabel(g), title: g.title, out: val(g, g.opponent), incoming: val(g, g.me), outFlag: marked(g.opponent), inFlag: marked(g.me) }));
}
