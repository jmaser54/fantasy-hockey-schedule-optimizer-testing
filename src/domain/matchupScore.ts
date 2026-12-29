/**
 * Matchup Planner (2026-12-09): the category scoreboard and the default period. Pure.
 *
 * Attribution, per seated player and date (a player is counted only on a date he is seated in that team's lineup and his team has a game):
 *  - date <= gamesThrough: ACTUAL, from his game-log row. `p` counts its values; `m` or no row on a night the data covers is a genuine non-appearance (0); `u`, a missing file or a
 *    null value is unavailable (never a guess).
 *  - date > gamesThrough: PROJECTED, his production rate x 1 seated game (lineup-aware, unlike Trade Lab's capacity-ignoring projection, which is unchanged).
 * Projected final = To date + Remaining. Totals reuse Trade Lab's category definitions (`categoryTotal`, `perGameValue`) and its winner / record logic (`categorySummary`): a team's total
 * is the sum of its players' own; ATOI is pooled as (actual seconds + rate x remaining games) / total games, never games x ATOI. A player the data does not cover is left out and listed (`missing`), never counted as 0; a partly covered category decides no winner. Goalie categories show actual per-goalie-game / combined-ratio values (the goalies' accumulated matchup statistics once days have been played, else their production-basis totals) and are not projected: never projected, compared or in the record.
 * This is not the league's official score: it is built from the NHL data the app has and the lineups the user entered.
 */
import type { GameLogFile } from '../data/format.ts';
import { GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { eachDate } from './dates.ts';
import { categorySummary, categoryTotal, categoryTraits, perGameValue, type CategorySummary, type Comps, type PlayerLine, type ProjectedRow, type Sample } from './tradeImpact.ts';
import { CATEGORY_SHORT, GOALIE_CATEGORIES, SKATER_CATEGORIES, type GoalieCategory } from './scoring.ts';
import { editPlan, EPS, evenStrength, GOAL_CAPPED, goalCap, gameValue } from './derivedStats.ts';
import type { LineupPlayer } from './optimizer.ts';
import { playerGameOn, type ScheduleIndex } from './schedule.ts';
import type { TeamDay } from './matchupLineup.ts';
import type { GoalieSample } from './productionRate.ts';
import { windowedGoalieLine } from './windowStats.ts';
import type { Game, ISODate } from './types.ts';

type N = number | null;
const addN = (a: N, b: N): N => (a === null || b === null ? null : a + b);

export interface TeamScoreInput {
  days: readonly TeamDay[];
  /** Game-log file by player id (absent: no file). Skaters and goalies. */
  logs: ReadonlyMap<string, GameLogFile | undefined>;
  /** The production rate of the chosen basis, by player id (absent: unavailable). Skaters only. */
  rates: ReadonlyMap<string, Sample | undefined>;
  /** A goalie's totals under the chosen basis, by player id (absent: unavailable). Goalies only. */
  goalieRates: ReadonlyMap<string, GoalieSample | undefined>;
  isDefenseman: (id: string) => boolean;
  isGoalie: (id: string) => boolean;
  /** The scenario's manual value for one projected game (PP-001), in place of the rate for that game and category only. Absent, or undefined: the rate. Derived categories follow (`gameEdit`). */
  edited?: (playerId: string, gameId: string, category: string) => number | undefined;
  /** The league's scored skater categories: they decide which stored edits apply (`editPlan`). Needed with `edited`. */
  scored?: readonly string[];
}

export interface ScoreInput {
  /** The latest game night the data covers (the game logs' `gamesThrough`); null when there is none (everything is projected). */
  gamesThrough: ISODate | null;
  skaterCategories: readonly string[];
  goalieCategories: readonly GoalieCategory[];
  me: TeamScoreInput;
  opponent: TeamScoreInput;
}

/**
 * One team's category: what happened (To date), what is still projected (Remaining) and the total (Projected final). Null: not available (no player of the team has the data).
 * `missing` lists the seated players the data does not cover for this category (no game log for a night, or no rate under the chosen basis): they are left out of the sums, never counted
 * as zero, and a category with any of them is PARTIAL: it is shown marked and decides no winner (2026-12-10).
 */
export interface TeamCategory {
  toDate: N;
  remaining: N;
  final: N;
  missing: string[];
}

interface PlayerAcc {
  comps: Comps | null; // null: a night of his was unavailable
  actualGames: number;
  remainingGames: number;
  /** The games behind `remainingGames`, in date order. */
  remaining: { date: ISODate; game: Game }[];
}

/** A skater's actual components over the covered nights, and his remaining seated games. */
function accumulate(team: TeamScoreInput, through: ISODate | null): Map<string, PlayerAcc> {
  const acc = new Map<string, PlayerAcc>();
  const get = (id: string) => {
    let a = acc.get(id);
    // Every component starts at a real 0, hat tricks included (2026-12-18): a skater with no played game yet has scored no hat trick, so his actual part is 0, never "unavailable".
    if (!a) acc.set(id, (a = { comps: { ...Object.fromEntries(GAMELOG_SKATER_VALUES.map((k) => [k, 0])), hat: 0 }, actualGames: 0, remainingGames: 0, remaining: [] }));
    return a;
  };
  for (const day of team.days) {
    for (const { seat, playerId } of day.result.seats) {
      if (!playerId || team.isGoalie(playerId) || seat.accepts.every((p) => p === 'G')) continue;
      const status = day.result.players.find((p) => p.playerId === playerId);
      if (!status?.game) continue;
      const a = get(playerId);
      if (through === null || day.date > through) {
        a.remainingGames++;
        a.remaining.push({ date: day.date, game: status.game });
        continue;
      }
      const log = team.logs.get(playerId);
      if (!log || log.kind !== 'S') {
        a.comps = null;
        continue;
      }
      const row = log.games.find((r) => r[0] === day.date);
      if (!row || row[4] === 'm') continue; // a covered night with no appearance: nothing
      if (row[4] === 'u' || !a.comps) {
        a.comps = null;
        continue;
      }
      a.actualGames++;
      GAMELOG_SKATER_VALUES.forEach((k, i) => {
        const v = row[5 + i] as N | undefined;
        a.comps![k] = a.comps![k] === null || a.comps![k] === undefined || v === null || v === undefined ? null : a.comps![k]! + v;
      });
      // A hat trick is read from the night's goals; a night without a goals value leaves the hat-trick count unavailable too, never a guess.
      const g = row[5 + GAMELOG_SKATER_VALUES.indexOf('g')] as N | undefined;
      a.comps.hat = g === null || g === undefined || a.comps.hat === null || a.comps.hat === undefined ? null : a.comps.hat + (g >= 3 ? 1 : 0);
    }
  }
  return acc;
}

/** One game's unedited projection of a statistic, even-strength goals and assists included. */
function originalOf(team: TeamScoreInput, pid: string, id: string): N {
  const per = (x: string) => perGameValue(x, team.rates.get(pid), team.isDefenseman(pid));
  return id === 'evg' ? evenStrength(per('g'), per('ppg'), per('shg')) : id === 'eva' ? evenStrength(per('a'), per('ppa'), per('sha')) : per(id);
}

/** One projected game's value of a category when the scenario's edits change it (its own edit, a changed part, or a cap by Goals); undefined: the rate stands. */
export function gameEdit(team: TeamScoreInput, pid: string, gameId: string, id: string): number | undefined {
  if (!team.edited) return undefined;
  const d = team.isDefenseman(pid);
  return gameValue(id, editPlan(team.scored ?? [], d), (x) => originalOf(team, pid, x), (x) => team.edited!(pid, gameId, x), d);
}

/**
 * One skater's projected part of a category: his rate for every remaining game, except the games the user has edited, which count their edited value. `games` is how many of them have a value
 * (all, unless he has no rate); `sum` is null when none has. Without edits this is exactly rate x remaining games.
 */
function projectedPart(team: TeamScoreInput, pid: string, a: PlayerAcc, id: string, per: N): { sum: N; games: number; edited: { games: number; sum: number } | null } {
  const values = team.edited ? a.remaining.flatMap((r) => gameEdit(team, pid, r.game.id, id) ?? []) : [];
  if (values.length === 0) return per === null ? { sum: null, games: 0, edited: null } : { sum: per * a.remainingGames, games: a.remainingGames, edited: null };
  const sum = values.reduce((t, v) => t + v, 0);
  const rest = a.remainingGames - values.length;
  return { sum: per === null || rest === 0 ? sum : per * rest + sum, games: per === null ? values.length : a.remainingGames, edited: { games: values.length, sum } };
}

/**
 * A team's skater category from its players' own actual and projected values. A player whose actual (a night without data) or projected (no rate) part is unavailable is left out of that
 * part's sum and listed in `missing`; his missing part is never read as zero. A part no player has data for is null (n/a); a team with nobody seated has a real total of 0.
 */
function skaterCategory(id: string, team: TeamScoreInput, acc: Map<string, PlayerAcc>): TeamCategory {
  let toDate = 0;
  let remaining = 0;
  let toDateHave = 0;
  let remainingHave = 0;
  let toDateAsked = 0;
  let remainingAsked = 0;
  const missing: string[] = [];
  for (const [pid, a] of acc) {
    const d = team.isDefenseman(pid);
    let gap = false;
    toDateAsked++;
    if (a.comps === null) gap = true;
    else {
      const v = categoryTotal(id, a.comps, d);
      if (v === null) gap = true;
      else {
        toDate += v;
        toDateHave++;
      }
    }
    if (a.remainingGames > 0) {
      remainingAsked++;
      const per = perGameValue(id, team.rates.get(pid), d);
      const p = projectedPart(team, pid, a, id, per);
      if (p.games < a.remainingGames) gap = true;
      if (p.sum !== null) {
        remaining += p.sum;
        remainingHave++;
      }
    }
    if (gap) missing.push(pid);
  }
  const part = (sum: number, have: number, asked: number): N => (asked > 0 && have === 0 ? null : sum);
  const td = part(toDate, toDateHave, toDateAsked);
  const rem = part(remaining, remainingHave, remainingAsked);
  return { toDate: td, remaining: rem, final: addN(td, rem), missing };
}

/** ATOI: actual seconds and games, projected seconds and games; the pooled average over the players who have the data (the others are listed in `missing`, never counted as zero). */
function atoiCategory(team: TeamScoreInput, acc: Map<string, PlayerAcc>): TeamCategory {
  let actualSec = 0;
  let actualGames = 0;
  let remainingSec = 0;
  let remainingGames = 0;
  const missing: string[] = [];
  for (const [pid, a] of acc) {
    let gap = false;
    if (a.comps === null || a.comps.toi === null || a.comps.toi === undefined) gap = true;
    else {
      actualSec += a.comps.toi;
      actualGames += a.actualGames;
    }
    if (a.remainingGames > 0) {
      const per = perGameValue('atoi', team.rates.get(pid), team.isDefenseman(pid));
      const p = projectedPart(team, pid, a, 'atoi', per);
      if (p.games < a.remainingGames) gap = true;
      if (p.sum !== null) {
        remainingSec += p.sum;
        remainingGames += p.games;
      }
    }
    if (gap) missing.push(pid);
  }
  const games = actualGames + remainingGames;
  return {
    toDate: actualGames > 0 ? actualSec / actualGames : null,
    remaining: remainingGames > 0 ? remainingSec / remainingGames : null,
    final: games > 0 ? (actualSec + remainingSec) / games : null,
    missing,
  };
}

/**
 * One team's value in a goalie category (2026-12-10): the goalies seated on a night their team plays, each counted once, from their totals under the selected production basis. Never a
 * projection: no goalie starts are forecast. `ratio` categories (SV%, GAA) are built from the combined components; `perGame` categories are the combined total per goalie game played.
 * Null: no usable data. `missing` lists the seated goalies the data does not cover for this category (never counted as zero).
 */
export interface GoalieValue {
  value: N;
  missing: string[];
}
/**
 * A goalie category of the league. Its outcome is UNDETERMINED (owner decision): the values are shown for both teams but no side wins and the category is never in the record.
 * SV% = saves / shots against; GAA = goals against x 3600 / seconds on ice (both over the combined goalies' components, never an average of their ratios); every other category
 * (GS, W, L, OTL, SV, GA, SO) is the combined total divided by the combined games played of the goalies that have it, a per-goalie-game rate.
 */
export interface GoalieColumn {
  id: GoalieCategory;
  label: string;
  title: string;
  lower: boolean;
  /** `ratio`: SV% / GAA. `total`: an actual accumulated count (matchup basis), summed over the elapsed days. `perGame`: a per-goalie-game rate (reference basis). */
  unit: 'ratio' | 'perGame' | 'total';
  me: GoalieValue;
  opponent: GoalieValue;
  outcome: 'Not projected';
}

/**
 * Where the goalie numbers come from (2026-12-10). `matchup`: the selected period already has elapsed days, so each goalie's numbers are the actual statistics he accumulated on the elapsed
 * days he was seated for a game of his team (his game-log rows; nothing after `gamesThrough`, no projection). `reference`: no day of the period has been played, so they are his totals under
 * the selected production basis (the earlier behaviour). Either way they are actual statistics, never projected, and never in the winners or the record.
 */
export type GoalieBasis = 'matchup' | 'reference';

/** One seated goalie and the totals his numbers are built from. `sample` undefined: no usable data (a basis with no games, or an unavailable game-log night): left out, never zero. */
export interface GoalieLine {
  id: string;
  sample: GoalieSample | undefined;
  /** The dates counted: the elapsed days he was seated for a game (matchup basis) or every such day of the period (reference basis). */
  dates: ISODate[];
}

/** The goalies seated on a night their team has a game (each once, in first-seated order) with those dates; `through` limits the dates to the elapsed days. */
function seatedGoalies(team: TeamScoreInput, through: ISODate | null): Map<string, ISODate[]> {
  const out = new Map<string, ISODate[]>();
  for (const day of team.days) {
    if (through !== null && day.date > through) continue;
    for (const { seat, playerId } of day.result.seats) {
      if (!playerId || !team.isGoalie(playerId) || !seat.accepts.includes('G')) continue;
      if (!day.result.players.find((p) => p.playerId === playerId)?.game) continue;
      const dates = out.get(playerId) ?? [];
      if (!dates.includes(day.date)) dates.push(day.date);
      out.set(playerId, dates);
    }
  }
  return out;
}

const COMPONENTS = ['gs', 'w', 'l', 'otl', 'sv', 'sa', 'ga', 'toi', 'so'] as const;

/**
 * A goalie's actual totals over the given elapsed dates, from his game log with the same per-game extraction as the Stats Normalizer's windows (`windowedGoalieLine`): a played game adds its
 * components (a component missing from a played game makes only that component null), a night with no row or a missed one is a non-appearance (adds nothing), and a night the data does not
 * cover (`u`, a missing log or a skater's log) makes the whole sample unavailable (undefined), never zero. A goalie who did not play has a real zero sample (0 games).
 */
function matchupGoalieSample(log: GameLogFile | undefined, dates: readonly ISODate[]): GoalieSample | undefined {
  if (!log || log.kind !== 'G') return undefined;
  const sample: GoalieSample = { gp: 0, gs: 0, w: 0, l: 0, otl: 0, sv: 0, sa: 0, ga: 0, toi: 0, so: 0 };
  for (const date of dates) {
    const row = log.games.find((r) => r[0] === date);
    if (!row || row[4] === 'm') continue;
    if (row[4] === 'u') return undefined;
    const line = windowedGoalieLine(log, date, date);
    if (!line) continue;
    sample.gp += line.gp;
    for (const k of COMPONENTS) sample[k] = sample[k] === null || line[k] === null ? null : sample[k]! + line[k]!;
  }
  return sample;
}

/** One goalie category's numerator and denominator from his totals: SV% = saves / shots against; GAA = goals against x 3600 / seconds; any other = total / games played. Null: a part is missing. */
export function goalieParts(id: GoalieCategory, g: GoalieSample | undefined): { num: number; den: number } | null {
  const parts: [N, N] | null =
    !g ? null
    : id === 'svpct' ? [g.sv, g.sa]
    : id === 'gaa' ? (g.ga === null ? null : [g.ga * 3600, g.toi])
    : [g[id], g.gp];
  return !parts || parts[0] === null || parts[1] === null ? null : { num: parts[0], den: parts[1] };
}

/** A team's value in one goalie category from the combined components of its seated goalies. */
function goalieValue(id: GoalieCategory, lines: readonly GoalieLine[], total: boolean): GoalieValue {
  const missing: string[] = [];
  let num = 0;
  let den = 0;
  let used = 0;
  for (const line of lines) {
    const parts = goalieParts(id, line.sample);
    if (!parts) {
      missing.push(line.id);
      continue;
    }
    num += parts.num;
    den += parts.den;
    used++;
  }
  // An accumulated count is the sum of the actual numbers (a goalie who did not play adds a real 0); every ratio and every reference rate is the combined numerator over the combined denominator.
  const summed = total && id !== 'svpct' && id !== 'gaa';
  return { value: summed ? (used > 0 ? num : null) : used > 0 && den > 0 ? num / den : null, missing };
}

/**
 * The goalie categories of a league as columns, from two sides' goalie lines (Trade Lab: the goalies coming in are `me` and the ones going out `opponent`; the Matchup Planner: you and the opponent).
 * `total` is true only for the Matchup Planner's matchup basis (actual accumulated counts over elapsed days); everywhere else a count is a per-goalie-game rate and SV% / GAA are ratios of the
 * combined components. Never a projection, never a winner (`outcome` is always "Not projected"). The one place goalie category values are built.
 */
export function goalieColumnsFor(categories: readonly GoalieCategory[], me: readonly GoalieLine[], opponent: readonly GoalieLine[], total: boolean): GoalieColumn[] {
  return categories.map((id) => {
    const meta = GOALIE_CATEGORIES.find((c) => c.id === id)!;
    return {
      id, label: CATEGORY_SHORT[id], title: meta.label, lower: 'lower' in meta && meta.lower === true,
      unit: id === 'svpct' || id === 'gaa' ? 'ratio' : total ? 'total' : 'perGame',
      me: goalieValue(id, me, total), opponent: goalieValue(id, opponent, total), outcome: 'Not projected',
    };
  });
}

export interface Scoreboard {
  /** Every skater category in the user's League Settings order, with both teams' To date / Remaining / Projected final. */
  skaters: { id: string; label: string; title: string; lower: boolean; kind: 'count' | 'average'; me: TeamCategory; opponent: TeamCategory }[];
  /** Winners and the record, by Trade Lab's `categorySummary` (you = "in", the opponent = "out"). */
  summary: CategorySummary;
  /** "3–4–2": my wins, losses, ties of the categories both teams have totals for. */
  /** Every configured category is counted once: wins + losses + ties + notProjected = `categories`. `undetermined` is the skater categories without a usable comparison; `notProjected` adds the goalie categories. */
  record: { wins: number; losses: number; ties: number; undetermined: number; notProjected: number; categories: number };
  goalies: GoalieColumn[];
  /** Which goalie numbers these are (see `GoalieBasis`) and the seated goalies' own totals behind them, for the breakdown. */
  goalieBasis: GoalieBasis;
  goalieLines: { me: GoalieLine[]; opponent: GoalieLine[] };
  /** The "data through" date and whether anything on the board is actual yet. */
  gamesThrough: ISODate | null;
}

const labelOf = new Map<string, string>(SKATER_CATEGORIES.map((c) => [c.id, c.label]));

const lineOf = (id: string, rate: N): PlayerLine => ({ id, name: id, rate, games: 1, value: null });

/** The scoreboard of a matchup over the days of both teams. */
export function buildScoreboard(input: ScoreInput): Scoreboard {
  const { gamesThrough, me, opponent } = input;
  const accMe = accumulate(me, gamesThrough);
  const accOpp = accumulate(opponent, gamesThrough);
  const skaters: Scoreboard['skaters'] = [];
  const rows: ProjectedRow[] = [];
  for (const id of input.skaterCategories) {
    const traits = categoryTraits(id);
    if (!traits) continue;
    const mine = traits.average ? atoiCategory(me, accMe) : skaterCategory(id, me, accMe);
    const theirs = traits.average ? atoiCategory(opponent, accOpp) : skaterCategory(id, opponent, accOpp);
    const kind = traits.average ? 'average' : 'count';
    const label = CATEGORY_SHORT[id as keyof typeof CATEGORY_SHORT];
    const title = labelOf.get(id) ?? id;
    skaters.push({ id, label, title, lower: traits.lower, kind, me: mine, opponent: theirs });
    // The user's team is the "incoming" side, the opponent the "outgoing" one: categorySummary then reads as my wins and losses. ATOI carries each side's pooled rate as one line.
    rows.push({
      id, label, title, kind, lower: traits.lower,
      out: kind === 'average' ? null : theirs.final, incoming: kind === 'average' ? null : mine.final,
      net: kind === 'average' || mine.final === null || theirs.final === null ? null : mine.final - theirs.final,
      outLines: kind === 'average' ? [lineOf('opponent', theirs.final)] : [], inLines: kind === 'average' ? [lineOf('me', mine.final)] : [], missing: [],
    });
  }
  // Each category is compared on its usable totals (a side's partial total included; `missing` and the page's asterisk disclose it): a missing player never blocks a winner or the record.
  const summary = categorySummary(rows);
  const decided = summary.record.wins + summary.record.losses + summary.record.ties;
  const record = { ...summary.record, undetermined: skaters.length - decided, notProjected: 0, categories: 0 };
  // Matchup basis when any day of the period is already over (the same `gamesThrough` cut as the skaters' actuals), else the production basis's reference totals.
  const elapsed = gamesThrough !== null && [...me.days, ...opponent.days].some((d) => d.date <= gamesThrough);
  const goalieBasis: GoalieBasis = elapsed ? 'matchup' : 'reference';
  const linesOf = (team: TeamScoreInput): GoalieLine[] =>
    [...seatedGoalies(team, elapsed ? gamesThrough : null)].map(([id, dates]) => ({
      id, dates,
      sample: elapsed ? matchupGoalieSample(team.logs.get(id), dates) : team.goalieRates.get(id),
    }));
  const goalieLines = { me: linesOf(me), opponent: linesOf(opponent) };
  const goalies = goalieColumnsFor(input.goalieCategories, goalieLines.me, goalieLines.opponent, elapsed);
  record.notProjected = record.undetermined + goalies.length;
  record.categories = skaters.length + goalies.length;
  return { skaters, summary, record, goalies, goalieBasis, goalieLines, gamesThrough };
}

// ---------------------------------------------------------------------------
// Per-player breakdown (2026-12-10)

/** One skater's share of a category: what he did in the lineup so far, what he is projected to add in his remaining lineup games, and his rate. Null: not available. */
export interface CategoryShare {
  toDate: N;
  remaining: N;
  final: N;
  /** Per-game rate behind `remaining` (ATOI: seconds per game, in which case toDate and final are his own average). */
  rate: N;
  /** The remaining games whose value the user's edits change, and their sum (inside `remaining`). Absent: none. */
  edited?: { games: number; sum: number };
}
export interface PlayerContribution {
  id: string;
  /** Games he was in the lineup for that have been played / are still to come. */
  actualGames: number;
  remainingGames: number;
  categories: Record<string, CategoryShare>;
}

/**
 * Each skater's contribution to each category, from the same attribution as `buildScoreboard` (a player counts only on the dates he is seated with a game): the team's total in a counting
 * category is the sum of these, and its ATOI the games-weighted pool of them. Goalies are not here (their categories are not projected; see `Scoreboard.goalieLines`).
 */
export function playerContributions(team: TeamScoreInput, gamesThrough: ISODate | null, skaterCategories: readonly string[]): PlayerContribution[] {
  const acc = accumulate(team, gamesThrough);
  return [...acc].map(([id, a]) => {
    const d = team.isDefenseman(id);
    const categories: Record<string, CategoryShare> = {};
    for (const cat of skaterCategories) {
      const traits = categoryTraits(cat);
      if (!traits) continue;
      const rate = perGameValue(cat, team.rates.get(id), d);
      if (traits.average) {
        const toDate = a.comps === null ? null : a.actualGames > 0 ? (a.comps.toi ?? 0) / a.actualGames : null;
        const p = projectedPart(team, id, a, cat, rate);
        const total = a.comps === null || (a.remainingGames > 0 && p.sum === null) ? null : (a.comps.toi ?? 0) + (p.sum ?? 0);
        const games = a.actualGames + p.games;
        categories[cat] = { toDate, remaining: a.remainingGames === 0 ? null : p.edited ? p.sum! / p.games : rate, final: total === null || games === 0 ? null : total / games, rate, ...(p.edited ? { edited: p.edited } : {}) };
        continue;
      }
      const toDate = a.comps === null ? null : categoryTotal(cat, a.comps, d);
      const p = projectedPart(team, id, a, cat, rate);
      const remaining = a.remainingGames === 0 ? 0 : p.sum;
      categories[cat] = { toDate, remaining, final: addN(toDate, remaining), rate, ...(p.edited ? { edited: p.edited } : {}) };
    }
    return { id, actualGames: a.actualGames, remainingGames: a.remainingGames, categories };
  });
}

/** Where a skater is for one projected game: in the simulated lineup (the only games the totals count), on the bench, or on the team's fantasy IR. */
export type GameSpot = 'lineup' | 'bench' | 'ir';
export interface RosterGame {
  date: ISODate;
  game: Game;
  spot: GameSpot;
}

/**
 * Every skater's projected games in the matchup, by player id, in date order: the simulated lineup games still to play, plus his team's other games on dates he is on the roster (`membersOn`: the
 * scenario's working roster), whatever his lineup or IR status. Reading only: which games count toward the totals stays `accumulate`'s, so nothing here changes a total. Goalies are never listed.
 */
export function rosterProjectedGames(team: TeamScoreInput, gamesThrough: ISODate | null, membersOn: (date: ISODate) => readonly LineupPlayer[], schedule: ScheduleIndex): Map<string, RosterGame[]> {
  const out = new Map<string, RosterGame[]>();
  for (const [id, a] of accumulate(team, gamesThrough)) if (a.remaining.length > 0) out.set(id, a.remaining.map((r) => ({ ...r, spot: 'lineup' })));
  for (const { date } of team.days) {
    if (gamesThrough !== null && date <= gamesThrough) continue;
    for (const m of membersOn(date)) {
      if (team.isGoalie(m.id) || out.get(m.id)?.some((g) => g.date === date)) continue;
      const game = playerGameOn(schedule, m, date);
      if (game) out.set(m.id, [...(out.get(m.id) ?? []), { date, game, spot: m.onIr ? 'ir' : 'bench' }]);
    }
  }
  for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

/**
 * One statistic of one projected game. `original`: his rate (null when he has none). `value`: what is projected now. `edited`: the stored value of an input. `input`: takes a manual value in this
 * league; otherwise it is calculated (or, for a part whose total is known but whose split is not, not available). `max`: the most this game's Goals allow (GWG, HAT). `restored`: what removing the
 * edit gives, which is the original unless Goals caps it.
 */
export interface ProjectedStat {
  id: string;
  original: N;
  value: N;
  edited: number | undefined;
  input: boolean;
  max?: number;
  restored: N;
}
export interface ProjectedGame extends RosterGame {
  categories: ProjectedStat[];
}

/** The statistics of a skater's projected games (`rosterProjectedGames`): the ones the league scores and the parts it takes to edit them, with the scenario's edits applied. */
export function projectedGames(team: TeamScoreInput, playerId: string, games: readonly RosterGame[]): ProjectedGame[] {
  const d = team.isDefenseman(playerId);
  const plan = editPlan(team.scored ?? [], d);
  const total: Record<string, string> = { evg: 'g', ppg: 'g', shg: 'g', eva: 'a', ppa: 'a', sha: 'a' };
  const original = plan.shown.filter((id) => id === 'evg' || id === 'eva' || categoryTraits(id)).map((id) => ({ id, original: originalOf(team, playerId, id) }));
  return games.map((g) => {
    const valueOf = (id: string) => gameEdit(team, playerId, g.game.id, id) ?? originalOf(team, playerId, id);
    return {
      ...g,
      categories: original.map((c) => {
        const max = goalCap(c.id, valueOf('g'));
        const input = plan.inputs.has(c.id) && !(c.original === null && total[c.id] !== undefined && originalOf(team, playerId, total[c.id]!) !== null);
        return { ...c, value: valueOf(c.id), edited: input ? team.edited?.(playerId, g.game.id, c.id) : undefined, input, ...(max === undefined ? {} : { max }), restored: max !== undefined && c.original !== null && c.original > max + EPS ? max : c.original };
      }),
    };
  });
}

/** `team` with some of one game's values set, or restored to the original (null), in place of the scenario's edits: what saving them would show. */
export function withChanges(team: TeamScoreInput, playerId: string, changes: Readonly<Record<string, Readonly<Record<string, number | null>>>>): TeamScoreInput {
  return {
    ...team,
    edited: (p, game, category) => {
      const change = p === playerId ? changes[game]?.[category] : undefined;
      return change === undefined ? team.edited?.(p, game, category) : change ?? undefined;
    },
  };
}

/**
 * What saving one game's values (null: restoring the original) writes. A change of Goals also writes the game's scored GWG and HAT that no longer fit (a value typed for them stands: the page has checked it): lowered to the
 * new limit as an edit of their own, so the reduction is visible and can be restored, and never undone by raising Goals again. They are never raised. The limit is that of the Goals all the changes
 * leave together, never of a step on the way.
 */
export function projectionWrites(team: TeamScoreInput, playerId: string, gameId: string, changes: Readonly<Record<string, number | null>>): { category: string; value: number | null }[] {
  const out = Object.entries(changes).map(([category, value]) => ({ category, value }));
  const d = team.isDefenseman(playerId);
  const plan = editPlan(team.scored ?? [], d);
  if (!['g', 'evg', 'ppg', 'shg'].some((c) => plan.inputs.has(c) && changes[c] !== undefined)) return out;
  const edited = (id: string) => team.edited?.(playerId, gameId, id);
  const after = withChanges(team, playerId, { [gameId]: changes });
  const original = (id: string) => originalOf(team, playerId, id);
  const goals = gameValue('g', plan, original, (id) => after.edited!(playerId, gameId, id), d) ?? original('g');
  for (const id of GOAL_CAPPED) {
    if (!plan.inputs.has(id) || typeof changes[id] === 'number') continue;
    const restored = changes[id] === null;
    const own = restored ? original(id) : edited(id) ?? original(id);
    const before = restored ? own : gameValue(id, plan, original, edited, d) ?? original(id);
    if (own === null || before === null) continue;
    const next = Math.min(before, goalCap(id, goals)!);
    if (next < own - EPS) out.push({ category: id, value: next });
  }
  return out;
}

/**
 * A team's players in the order the Category Breakdown lists them: the largest projected total contribution over the period first (actual to date + rate x lineup games left; for ATOI, an
 * average, his total ice time behind it: average x games). Ordering only: no value is changed. A player whose total is unavailable goes last (never read as zero); ties go by name, then id.
 */
export function byContribution(list: readonly PlayerContribution[], category: string, nameOf: (id: string) => string): PlayerContribution[] {
  const total = (p: PlayerContribution): number | null => {
    const final = p.categories[category]?.final ?? null;
    // Rounded so equal totals reached by different arithmetic (0.1 x 3, 0.15 x 2) are a tie.
    return final === null ? null : Math.round(final * (categoryTraits(category)?.average ? p.actualGames + p.remainingGames : 1) * 1e6);
  };
  return list
    .map((p) => ({ p, total: total(p), name: nameOf(p.id) }))
    .sort((a, b) => (a.total === null || b.total === null ? Number(a.total === null) - Number(b.total === null) : b.total - a.total) || a.name.localeCompare(b.name) || (a.p.id < b.p.id ? -1 : 1))
    .map((x) => x.p);
}

/** The dates of a period (inclusive), for the scoreboard. */
export const matchupDates = (start: ISODate, end: ISODate): ISODate[] => eachDate(start, end);
