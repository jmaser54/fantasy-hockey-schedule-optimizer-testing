/**
 * The NHL-facing half of the completed-night cutoff (cutoff.ts): is the statistical data for a night all there and consistent?
 *
 * For a night whose games are all final: (1) every game assembles from the seven per-game reports (gamelog.ts: the same validation the game window applies),
 * (2) the skater and goalie season totals bounded at the night minus the totals bounded at the day before equal exactly that night's game rows. A failure of
 * either is a normal, temporary state (the NHL's reports trail the final horn by an unmeasured time; see §J), reported as a reason, never thrown.
 * Requests are paced: the NHL's CDN answers a burst with HTTP 429 (measured 2026-12-06).
 */
import { addDays } from '../../domain/dates.ts';
import { assembleGames, fetchRange, GAME_REPORTS, type GameReport, type GetJson } from './gamelog.ts';
import { fetchSeasonReport } from './insightsInputs.ts';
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

export async function nightReadiness(getJson: GetJson, season: string, night: NightEvaluation): Promise<Readiness> {
  const date = night.date;
  const rows = {} as Record<GameReport, Json[]>;
  for (const report of Object.keys(GAME_REPORTS) as GameReport[]) {
    try {
      rows[report] = await fetchRange(getJson, report, date, date);
    } catch (e) {
      // The faceoff report is optional everywhere else (games are stored without it); every other report is required.
      if (report === 'faceoff') rows[report] = [];
      else return { ok: false, reason: `per-game report ${report} unavailable: ${(e as Error).message}`.slice(0, 300) };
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
      const at = await fetchSeasonReport(getJson, path, season, 'playerId', date);
      const prev = await fetchSeasonReport(getJson, path, season, 'playerId', before);
      problems.push(...totalsCaughtUp({ at, before: prev, rows: gameRows, fields, label, gamesPlayed: gp }));
    } catch (e) {
      return { ok: false, reason: `${label} unavailable: ${(e as Error).message}`.slice(0, 300) };
    }
  }
  if (problems.length) return { ok: false, kind: 'totals', reason: `season totals have not caught up with the night's game rows (${problems.slice(0, 3).join('; ')})`.slice(0, 500) };
  return { ok: true };
}
