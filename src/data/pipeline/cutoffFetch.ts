/**
 * The NHL-facing half of the completed-night cutoff (cutoff.ts): is the statistical data for a night all there and consistent?
 *
 * For a night whose games are all final: (1) every game assembles from the seven per-game reports (gamelog.ts: the same validation the game window applies),
 * (2) the skater and goalie season totals bounded at the night minus the totals bounded at the day before equal exactly that night's game rows. A failure of
 * either is a normal, temporary state (the NHL's reports trail the final horn by an unmeasured time; see §J), reported as a reason, never thrown.
 * Requests are paced: the NHL's CDN answers a burst with HTTP 429 (measured 2026-12-06).
 *
 * A request the API refuses outright (a 4xx other than a timeout or rate limit: isRequestRejected) is NOT a lagging feed: it is reported with `kind: 'rejected'`,
 * which stops the cutoff at once and turns the freshness monitor red (2026-12-18 incident: a CANONICAL_ORDER 400 was reported as "feeds incomplete" for 32 hours).
 * The season totals are the season-to-date aggregates (stats.ts fetchSeasonToDate), the same numbers the refresh publishes.
 */
import { addDays } from '../../domain/dates.ts';
import { assembleGames, fetchRange, GAME_REPORTS, type GameReport, type GetJson } from './gamelog.ts';
import { isRequestRejected } from './http.ts';
import { fetchSeasonToDate } from './stats.ts';
import { totalsCaughtUp, type NightEvaluation, type Readiness } from './cutoff.ts';

type Json = Record<string, unknown>;

/** Totals field → the per-game row field it sums. Every one is an additive statistic the NHL reports under the same name in both. */
export const SKATER_CHECK_FIELDS: Readonly<Record<string, string>> = {
  goals: 'goals', assists: 'assists', points: 'points', shots: 'shots', penaltyMinutes: 'penaltyMinutes', plusMinus: 'plusMinus', ppPoints: 'ppPoints', gameWinningGoals: 'gameWinningGoals',
};
/** skater/realtime season totals against the scoring per-game report (hits, blocks): both feed the published skater-stats.json. */
export const REALTIME_CHECK_FIELDS: Readonly<Record<string, string>> = { hits: 'hits', blockedShots: 'blockedShots' };
/** skater/faceoffwins season totals against the faceoff per-game report (which lists only players with faceoffs). */
export const FACEOFF_CHECK_FIELDS: Readonly<Record<string, string>> = { totalFaceoffWins: 'totalFaceoffWins', totalFaceoffLosses: 'totalFaceoffLosses' };
export const GOALIE_CHECK_FIELDS: Readonly<Record<string, string>> = {
  gamesStarted: 'gamesStarted', wins: 'wins', losses: 'losses', otLosses: 'otLosses', saves: 'saves', shotsAgainst: 'shotsAgainst', goalsAgainst: 'goalsAgainst', shutouts: 'shutouts',
};

export function pacedGetJson(getJson: GetJson, delayMs = 300, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): GetJson {
  return async (url) => {
    const body = await getJson(url);
    if (delayMs > 0) await sleep(delayMs);
    return body;
  };
}

const refused = (what: string, e: unknown): Readiness => ({
  ok: false,
  kind: 'rejected',
  reason: `the NHL Stats API refused the ${what} request (${(e as Error).message}); waiting will not help, the request must change`.slice(0, 700),
});

export async function nightReadiness(getJson: GetJson, season: string, night: NightEvaluation): Promise<Readiness> {
  const date = night.date;
  const rows = {} as Record<GameReport, Json[]>;
  for (const report of Object.keys(GAME_REPORTS) as GameReport[]) {
    try {
      rows[report] = await fetchRange(getJson, report, date, date);
    } catch (e) {
      // The faceoff report is optional everywhere else (games are stored without it); every other report is required.
      if (isRequestRejected(e)) return refused(`per-game report ${report}`, e);
      if (report === 'faceoff') rows[report] = [];
      else return { ok: false, reason: `per-game report ${report} unavailable: ${(e as Error).message}`.slice(0, 600) };
    }
  }
  const { games, rejected } = assembleGames(rows);
  const missing = night.ids.filter((id) => !games.has(id));
  if (missing.length) {
    const why = rejected.filter((r) => missing.includes(r.gameId)).map((r) => `${r.gameId}: ${r.reason}`);
    return { ok: false, reason: `${missing.length} of ${night.games} final games are not in the per-game reports yet${why.length ? ` (${why.slice(0, 3).join('; ')})` : ''}`.slice(0, 400) };
  }
  const before = addDays(date, -1);
  const problems: string[] = [];
  for (const [path, fields, label, gameRows, gp] of [
    ['skater/summary', SKATER_CHECK_FIELDS, 'skater totals', rows.summary, true],
    ['skater/realtime', REALTIME_CHECK_FIELDS, 'skater hits and blocks totals', rows.scoring, true],
    // The per-game faceoff report is optional (a night is stored without faceoffs if it fails), but the season faceoff totals are published: when the night has no faceoff rows
    // the season totals must not have moved either, or the per-game report is lagging and the night waits.
    ['skater/faceoffwins', FACEOFF_CHECK_FIELDS, 'skater faceoff totals', rows.faceoff, false],
    ['goalie/summary', GOALIE_CHECK_FIELDS, 'goalie totals', rows.goalie, true],
  ] as const) {
    try {
      const at = await fetchSeasonToDate(getJson, path, season, date, 'playerId');
      const prev = await fetchSeasonToDate(getJson, path, season, before, 'playerId');
      problems.push(...totalsCaughtUp({ at, before: prev, rows: gameRows, fields, label, gamesPlayed: gp }));
    } catch (e) {
      if (isRequestRejected(e)) return refused(label, e);
      return { ok: false, reason: `${label} unavailable: ${(e as Error).message}`.slice(0, 600) };
    }
  }
  if (problems.length) return { ok: false, kind: 'totals', reason: `season totals have not caught up with the night's game rows (${problems.slice(0, 3).join('; ')})`.slice(0, 500) };
  return { ok: true };
}
