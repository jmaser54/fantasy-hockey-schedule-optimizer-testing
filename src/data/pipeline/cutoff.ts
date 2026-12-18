/**
 * The completed-night cutoff (2026-12-06; docs/PROJECT_SOURCE_OF_TRUTH.md §J "Completed-night cutoff").
 *
 * One date, `dataThrough`, decided once per refresh, is the end of every dataset the refresh publishes: the skater and goalie season totals, the game logs,
 * the Player Rater (its periods and `gamesThrough`), the Insights season reports and window. It is the newest ET game night that is eligible:
 *   1. every scheduled game of the night is final (NHL `gameState` FINAL or OFF in every team listing). A postponed, cancelled or suspended game is not
 *      on the schedule (nhl.ts drops it), and a rescheduled game is on its new date, so neither blocks a night it no longer belongs to; and
 *   2. the statistics are there and agree: all seven per-game reports assemble every game of the night (gamelog.ts assembleGames), and the season totals
 *      bounded at the night differ from the totals bounded at the day before by exactly that night's game rows (`totalsCaughtUp`).
 * A night that fails either test is skipped and the newest earlier eligible night is used, for every dataset. Games dated after the cutoff are in none of them.
 * The NHL keeps a game's start date after midnight, in the schedule and in `gameDate` of every report, so a game that ends after midnight ET still belongs to
 * its own night and the night simply stays open until it is final.
 *
 * Pure functions only; scripts/refresh-data.ts fetches. Used by the freshness monitor too (freshness.ts).
 */
import type { Game } from '../../domain/types.ts';

export const FINAL_STATES: ReadonlySet<string> = new Set(['FINAL', 'OFF']);
export const isFinalState = (state: string | undefined): boolean => state !== undefined && FINAL_STATES.has(state);

/** One game's state across the team listings it appears in: the shared state, or every distinct state joined with "|" (never final) when they differ. */
export function combineStates(listings: readonly (string | undefined)[]): string {
  const seen = [...new Set(listings.map((s) => s ?? ''))];
  return seen.length === 1 ? seen[0]! : seen.sort().join('|');
}

export interface NightEvaluation {
  date: string;
  /** The scheduled games' ids. */
  ids: string[];
  games: number;
  finalGames: number;
  /** Games of the night that are not final, with their state. */
  open: { id: string; state: string }[];
}

/** Nights (ET game dates up to and including today) with games, newest first, each with its final / not-final counts. */
export function evaluateNights(games: readonly Game[], states: Readonly<Record<string, string>>, todayEt: string): NightEvaluation[] {
  const byDate = new Map<string, Game[]>();
  for (const g of games) if (g.date <= todayEt) byDate.set(g.date, [...(byDate.get(g.date) ?? []), g]);
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([date, list]) => {
      const open = list.filter((g) => !isFinalState(states[g.id])).map((g) => ({ id: g.id, state: states[g.id] || 'unknown' }));
      return { date, ids: list.map((g) => g.id), games: list.length, finalGames: list.length - open.length, open };
    });
}

export type NightStatus = 'selected' | 'retained' | 'in-progress' | 'feeds-incomplete';
export interface NightVerdict {
  date: string;
  status: NightStatus;
  detail: string;
}
export interface CutoffDecision {
  /** The cutoff: the newest eligible night. */
  dataThrough: string;
  /** Every night examined, newest first, up to and including the selected one. */
  trail: NightVerdict[];
}
/**
 * `kind: 'totals'` marks the one failure that is a disagreement between the season totals and the night's game rows (a correction in flight), as opposed to missing
 * or unavailable data. `kind: 'rejected'` (2026-12-18) marks a request the NHL refused outright (HTTP 4xx, not a rate limit): not a lag, so nothing waits for it.
 */
export type Readiness = { ok: true } | { ok: false; reason: string; kind?: 'totals' | 'rejected' };

/** How many nights, newest first, may be skipped before the refresh fails instead of publishing something old. */
export const MAX_SKIPPED_NIGHTS = 4;

/**
 * The cutoff: walk the nights newest first; a night with a game not final is skipped ('in-progress'), a final night whose statistics are not all there and
 * consistent (`ready`) is skipped ('feeds-incomplete'), the first night that passes both is the cutoff. Throws (publishing nothing) if none of the newest
 * MAX_SKIPPED_NIGHTS + 1 nights qualifies, or when there is no night at all.
 *
 * `published` is the cutoff of the snapshot already published. When that night is final but only its totals and rows disagree (an NHL scoring correction reached
 * one before the other; `kind: 'totals'`), it stays the cutoff ('retained') and the existing reconcile grace / pending / block rules decide what happens to the
 * difference. Falling back to an older night instead would be refused anyway (the cutoff never moves back) and would stall publication without a reason the
 * reconcile can state. Missing or unavailable data on that night is not retained, and nothing relaxes the reconcile thresholds.
 */
export async function chooseCutoff(input: {
  games: readonly Game[];
  states: Readonly<Record<string, string>>;
  todayEt: string;
  ready: (night: NightEvaluation) => Promise<Readiness>;
  /** The cutoff (`dataThrough`) of the snapshot published before this refresh, when there is one. */
  published?: string;
}): Promise<CutoffDecision> {
  const nights = evaluateNights(input.games, input.states, input.todayEt);
  const trail: NightVerdict[] = [];
  for (const n of nights.slice(0, MAX_SKIPPED_NIGHTS + 1)) {
    if (n.open.length) {
      trail.push({ date: n.date, status: 'in-progress', detail: `${n.open.length} of ${n.games} games not final (${n.open.slice(0, 4).map((o) => `${o.id}:${o.state}`).join(', ')})` });
      continue;
    }
    const r = await input.ready(n);
    if (r.ok) {
      trail.push({ date: n.date, status: 'selected', detail: `${n.games} games final; statistics complete and consistent` });
      return { dataThrough: n.date, trail };
    }
    if (r.kind === 'totals' && n.date === input.published) {
      trail.push({ date: n.date, status: 'retained', detail: `already published; ${r.reason}; kept as the cutoff, reconciliation decides` });
      return { dataThrough: n.date, trail };
    }
    if (r.kind === 'rejected') {
      // Every older night would send the same refused request: stop with the API's reason instead of reporting five "incomplete" nights.
      throw new Error(`NHL Stats API request rejected while checking ${n.date}: ${r.reason}. This is not feed lag; the pipeline's request must be fixed. Nothing is published.`);
    }
    trail.push({ date: n.date, status: 'feeds-incomplete', detail: r.reason });
  }
  throw new Error(`No eligible completed night among the newest ${MAX_SKIPPED_NIGHTS + 1}: ${trail.map((t) => `${t.date} ${t.status} (${t.detail})`).join('; ') || 'no nights with games'}. Nothing is published.`);
}

type Json = Record<string, unknown>;
const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * The season totals have caught up with the night: for every player, the totals bounded at the night minus the totals bounded at the day before equal the
 * player's rows of that night (games played by the number of rows, and each given additive statistic by its sum), and nobody without a row of the night changed.
 * `fields` maps a totals field to the game-row field it sums. Returns the first few differences (empty = consistent).
 */
export function totalsCaughtUp(input: {
  at: readonly Json[];
  before: readonly Json[];
  /** The night's game rows (isGame=true, same report), one per player per game. */
  rows: readonly Json[];
  fields: Readonly<Record<string, string>>;
  label: string;
  /** Compare games played with the number of rows (default). Off for a report that lists only the players who have something to report (faceoffs). */
  gamesPlayed?: boolean;
}): string[] {
  const { at, before, rows, fields, label } = input;
  const checkGp = input.gamesPlayed ?? true;
  const byId = (list: readonly Json[]) => new Map(list.map((r) => [String(r.playerId), r]));
  const a = byId(at);
  const b = byId(before);
  const perPlayer = new Map<string, Json[]>();
  for (const r of rows) perPlayer.set(String(r.playerId), [...(perPlayer.get(String(r.playerId)) ?? []), r]);
  const out: string[] = [];
  let count = 0;
  const note = (s: string) => {
    if (count++ < 5) out.push(`${label}: ${s}`);
  };
  for (const id of new Set([...a.keys(), ...b.keys(), ...perPlayer.keys()])) {
    const now = a.get(id);
    const was = b.get(id);
    const games = perPlayer.get(id) ?? [];
    if (!now) {
      note(`player ${id} is in the earlier totals or the night's rows but not in the totals at the night`);
      continue;
    }
    const diffGp = n(now.gamesPlayed) - n(was?.gamesPlayed);
    if (checkGp && diffGp !== games.length) note(`player ${id}: totals gained ${diffGp} games, the night has ${games.length}`);
    for (const [field, rowField] of Object.entries(fields)) {
      const diff = n(now[field]) - n(was?.[field]);
      const sum = games.reduce((s, g) => s + n(g[rowField]), 0);
      if (diff !== sum) note(`player ${id}: totals gained ${diff} ${field}, the night has ${sum}`);
    }
  }
  if (count > 5) out.push(`${label}: ${count} differences in all`);
  return out;
}
