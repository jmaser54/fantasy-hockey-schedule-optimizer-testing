/**
 * Matchup Planner (2026-12-09): the category scoreboard and the default period. Pure.
 *
 * Attribution, per seated player and date (a player is counted only on a date he is seated in that team's lineup and his team has a game):
 *  - date <= gamesThrough: ACTUAL, from his game-log row. `p` counts its values; `m` or no row on a night the data covers is a genuine non-appearance (0); `u`, a missing file or a
 *    null value is unavailable (never a guess).
 *  - date > gamesThrough: PROJECTED, his production rate x 1 seated game (lineup-aware, unlike Trade Lab's capacity-ignoring projection, which is unchanged).
 * Projected final = To date + Remaining. Totals reuse Trade Lab's category definitions (`categoryTotal`, `perGameValue`) and its winner / record logic (`categorySummary`): a team's total
 * is the sum of its players' own; ATOI is pooled as (actual seconds + rate x remaining games) / total games, never games x ATOI. Goalies are actuals only and never projected.
 * This is not the league's official score: it is built from the NHL data the app has and the lineups the user entered.
 */
import type { GameLogFile } from '../data/format.ts';
import { GAMELOG_GOALIE_VALUES, GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { eachDate } from './dates.ts';
import { categorySummary, categoryTotal, categoryTraits, perGameValue, type CategorySummary, type Comps, type PlayerLine, type ProjectedRow, type Sample } from './tradeImpact.ts';
import { CATEGORY_SHORT, GOALIE_CATEGORIES, SKATER_CATEGORIES, type GoalieCategory } from './scoring.ts';
import type { TeamDay } from './matchupLineup.ts';
import type { ISODate } from './types.ts';

type N = number | null;
const addN = (a: N, b: N): N => (a === null || b === null ? null : a + b);

export interface TeamScoreInput {
  days: readonly TeamDay[];
  /** Game-log file by player id (absent: no file). Skaters and goalies. */
  logs: ReadonlyMap<string, GameLogFile | undefined>;
  /** The production rate of the chosen basis, by player id (absent: unavailable). Skaters only. */
  rates: ReadonlyMap<string, Sample | undefined>;
  isDefenseman: (id: string) => boolean;
  isGoalie: (id: string) => boolean;
}

export interface ScoreInput {
  /** The latest game night the data covers (the game logs' `gamesThrough`); null when there is none (everything is projected). */
  gamesThrough: ISODate | null;
  skaterCategories: readonly string[];
  goalieCategories: readonly GoalieCategory[];
  me: TeamScoreInput;
  opponent: TeamScoreInput;
}

/** One team's category: what happened (To date), what is still projected (Remaining) and the total (Projected final). Null: not available. */
export interface TeamCategory {
  toDate: N;
  remaining: N;
  final: N;
}

interface PlayerAcc {
  comps: Comps | null; // null: a night of his was unavailable
  actualGames: number;
  remainingGames: number;
}

/** A skater's actual components over the covered nights, and his remaining seated games. */
function accumulate(team: TeamScoreInput, through: ISODate | null): Map<string, PlayerAcc> {
  const acc = new Map<string, PlayerAcc>();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a) acc.set(id, (a = { comps: Object.fromEntries(GAMELOG_SKATER_VALUES.map((k) => [k, 0])), actualGames: 0, remainingGames: 0 }));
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
      const g = (row[5 + GAMELOG_SKATER_VALUES.indexOf('g')] as N | undefined) ?? 0;
      a.comps.hat = (a.comps.hat ?? 0) + (g >= 3 ? 1 : 0);
    }
  }
  return acc;
}

/** A team's skater category from its players' own actual and projected values. */
function skaterCategory(id: string, team: TeamScoreInput, acc: Map<string, PlayerAcc>): { cat: TeamCategory } {
  let toDate: N = 0;
  let remaining: N = 0;
  for (const [pid, a] of acc) {
    const d = team.isDefenseman(pid);
    toDate = addN(toDate, a.comps === null ? null : categoryTotal(id, a.comps, d));
    if (a.remainingGames === 0) continue;
    const per = perGameValue(id, team.rates.get(pid), d);
    remaining = addN(remaining, per === null ? null : per * a.remainingGames);
  }
  return { cat: { toDate, remaining, final: addN(toDate, remaining) } };
}

/** ATOI: actual seconds and games, projected seconds and games; the pooled average (null when any player's ATOI is unavailable or there are no games). */
function atoiCategory(team: TeamScoreInput, acc: Map<string, PlayerAcc>): TeamCategory {
  let actualSec: N = 0;
  let actualGames = 0;
  let remainingSec: N = 0;
  let remainingGames = 0;
  for (const [pid, a] of acc) {
    if (a.comps === null) actualSec = null;
    else {
      actualSec = addN(actualSec, a.comps.toi ?? null);
      actualGames += a.actualGames;
    }
    if (a.remainingGames > 0) {
      const per = perGameValue('atoi', team.rates.get(pid), team.isDefenseman(pid));
      remainingSec = addN(remainingSec, per === null ? null : per * a.remainingGames);
      remainingGames += a.remainingGames;
    }
  }
  const toDate = actualSec !== null && actualGames > 0 ? actualSec / actualGames : null;
  const remaining = remainingSec !== null && remainingGames > 0 ? remainingSec / remainingGames : null;
  const games = actualGames + remainingGames;
  const total = addN(actualSec, remainingSec);
  const final = total !== null && games > 0 ? total / games : null;
  return { toDate: actualGames > 0 ? toDate : null, remaining: remainingGames > 0 ? remaining : null, final };
}

export interface GoalieColumn {
  id: GoalieCategory;
  label: string;
  title: string;
  lower: boolean;
  me: N;
  opponent: N;
  /** Goalies are never projected (the owner's decision): what has happened, nothing more. */
  outcome: 'Not projected';
}

const GOALIE_INDEX = Object.fromEntries(GAMELOG_GOALIE_VALUES.map((k, i) => [k, i])) as Record<(typeof GAMELOG_GOALIE_VALUES)[number], number>;

/** A team's goalie actuals over the covered nights: sums of the components, then the rates from the sums (SV% = saves / shots, GAA = goals against x 3600 / seconds). */
function goalieTotals(team: TeamScoreInput, through: ISODate | null): Record<GoalieCategory, N> {
  const sum: Record<string, N> = Object.fromEntries(GAMELOG_GOALIE_VALUES.map((k) => [k, 0]));
  for (const day of team.days) {
    if (through === null || day.date > through) continue;
    for (const { seat, playerId } of day.result.seats) {
      if (!playerId || !team.isGoalie(playerId) || !seat.accepts.includes('G')) continue;
      if (!day.result.players.find((p) => p.playerId === playerId)?.game) continue;
      const log = team.logs.get(playerId);
      if (!log || log.kind !== 'G') {
        for (const k of GAMELOG_GOALIE_VALUES) sum[k] = null;
        continue;
      }
      const row = log.games.find((r) => r[0] === day.date);
      if (!row || row[4] === 'm') continue;
      if (row[4] === 'u') {
        for (const k of GAMELOG_GOALIE_VALUES) sum[k] = null;
        continue;
      }
      for (const k of GAMELOG_GOALIE_VALUES) sum[k] = addN(sum[k] ?? null, (row[5 + GOALIE_INDEX[k]] as N | undefined) ?? null);
    }
  }
  const ratio = (num: N, den: N, scale = 1): N => (num === null || den === null || den <= 0 ? null : (num * scale) / den);
  return { gs: sum.gs!, w: sum.w!, l: sum.l!, otl: sum.otl!, sv: sum.sv!, ga: sum.ga!, so: sum.so!, svpct: ratio(sum.sv!, sum.sa!), gaa: ratio(sum.ga!, sum.toi!, 3600) };
}

export interface Scoreboard {
  /** Every skater category in the user's League Settings order, with both teams' To date / Remaining / Projected final. */
  skaters: { id: string; label: string; title: string; lower: boolean; kind: 'count' | 'average'; me: TeamCategory; opponent: TeamCategory }[];
  /** Winners and the record, by Trade Lab's `categorySummary` (you = "in", the opponent = "out"). */
  summary: CategorySummary;
  /** "3–4–2": my wins, losses, ties of the categories both teams have totals for. */
  record: { wins: number; losses: number; ties: number; undetermined: number };
  goalies: GoalieColumn[];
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
    const mine = traits.average ? atoiCategory(me, accMe) : skaterCategory(id, me, accMe).cat;
    const theirs = traits.average ? atoiCategory(opponent, accOpp) : skaterCategory(id, opponent, accOpp).cat;
    const kind = traits.average ? 'average' : 'count';
    const label = CATEGORY_SHORT[id as keyof typeof CATEGORY_SHORT];
    const title = labelOf.get(id) ?? id;
    skaters.push({ id, label, title, lower: traits.lower, kind, me: mine, opponent: theirs });
    // The user's team is the "incoming" side, the opponent the "outgoing" one: categorySummary then reads as my wins and losses. ATOI carries each side's pooled rate as one line.
    rows.push({
      id, label, title, kind, lower: traits.lower,
      out: kind === 'average' ? null : theirs.final, incoming: kind === 'average' ? null : mine.final,
      net: kind === 'average' ? null : mine.final === null || theirs.final === null ? null : mine.final - theirs.final,
      outLines: kind === 'average' ? [lineOf('opponent', theirs.final)] : [], inLines: kind === 'average' ? [lineOf('me', mine.final)] : [], missing: [],
    });
  }
  const summary = categorySummary(rows);
  const decided = summary.record.wins + summary.record.losses + summary.record.ties;
  const record = { ...summary.record, undetermined: skaters.length - decided };
  const tm = goalieTotals(me, gamesThrough);
  const to = goalieTotals(opponent, gamesThrough);
  const goalies: GoalieColumn[] = input.goalieCategories.map((id) => {
    const meta = GOALIE_CATEGORIES.find((c) => c.id === id)!;
    return { id, label: CATEGORY_SHORT[id], title: meta.label, lower: 'lower' in meta && meta.lower === true, me: tm[id], opponent: to[id], outcome: 'Not projected' };
  });
  return { skaters, summary, record, goalies, gamesThrough };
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
 * category is the sum of these, and its ATOI the games-weighted pool of them. Goalies are not here (actuals only; see the goalie totals).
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
        const total = a.comps === null || (a.remainingGames > 0 && rate === null) ? null : (a.comps.toi ?? 0) + (rate ?? 0) * a.remainingGames;
        const games = a.actualGames + a.remainingGames;
        categories[cat] = { toDate, remaining: a.remainingGames > 0 ? rate : null, final: total === null || games === 0 ? null : total / games, rate };
        continue;
      }
      const toDate = a.comps === null ? null : categoryTotal(cat, a.comps, d);
      const remaining = a.remainingGames === 0 ? 0 : rate === null ? null : rate * a.remainingGames;
      categories[cat] = { toDate, remaining, final: addN(toDate, remaining), rate };
    }
    return { id, actualGames: a.actualGames, remainingGames: a.remainingGames, categories };
  });
}

/** The dates of a period (inclusive), for the scoreboard. */
export const matchupDates = (start: ISODate, end: ISODate): ISODate[] => eachDate(start, end);
