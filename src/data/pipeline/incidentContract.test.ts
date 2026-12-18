/**
 * Regression tests for the 2026-12-18 incident (docs §G, §J "NHL Stats API request contract"): from 2026-12-17 the NHL Stats REST API refused the pipeline's
 * per-game query (clause order) and every season report bounded by a gameDate clause, and the refresh could not tell that from feed lag. The cutoff tests
 * (cutoff.test.ts) run the whole night check against a scripted NHL that enforces the same contract; these cover the pieces.
 */
import { describe, expect, it } from 'vitest';
import { fetchRange } from './gamelog.ts';
import { HttpError, httpError, isRequestRejected, isRetryableStatus } from './http.ts';
import { boundSeasonRows, fetchSeasonRows, fetchStatsReport, STATS_ROW_CAP } from './stats.ts';
import { evaluateFreshness, type ScheduleGame } from './freshness.ts';

type Json = Record<string, unknown>;
const SEASON = '20262027';

describe('HTTP failures keep the API reason and are not retried when the request itself is refused', () => {
  it('puts the status and the start of the body ahead of the URL', async () => {
    const e = await httpError({ status: 400, text: async () => '{"message":"Unsupported request (CANONICAL_ORDER)"}' }, 'https://api.nhle.com/stats/rest/en/skater/summary?x=1');
    expect(e).toBeInstanceOf(HttpError);
    expect(e.message.startsWith('HTTP 400 {"message":"Unsupported request (CANONICAL_ORDER)"}')).toBe(true);
    expect(e.status).toBe(400);
  });
  it('a 4xx is a refusal; a timeout, a rate limit or a 5xx can pass', () => {
    for (const s of [400, 403, 404, 422]) expect(isRetryableStatus(s)).toBe(false);
    for (const s of [408, 429, 500, 502, 503]) expect(isRetryableStatus(s)).toBe(true);
    expect(isRequestRejected(new HttpError(400, '', 'u'))).toBe(true);
    expect(isRequestRejected(new HttpError(429, '', 'u'))).toBe(false);
    expect(isRequestRejected(new HttpError(503, '', 'u'))).toBe(false);
    expect(isRequestRejected(new Error('HTTP 400'))).toBe(false); // a bare message is not enough
    expect(isRequestRejected(Object.assign(new Error('x'), { status: 400 }))).toBe(true);
  });
});

describe('the 10,000-row cap of isGame=true results', () => {
  const capped = async (url: string) => {
    const start = Number(new URL(url).searchParams.get('start'));
    // The API reports total 10000 for a range that holds more; the pages stop there.
    return { data: start < STATS_ROW_CAP ? Array.from({ length: 100 }, (_, i) => ({ gameId: 2026020000 + Math.floor((start + i) / 40), playerId: (start + i) % 40, gameDate: '2026-11-15' })) : [], total: STATS_ROW_CAP };
  };
  it('a per-game range that reaches the cap is refused, never taken as complete', async () => {
    await expect(fetchRange(capped, 'summary', '2026-11-01', '2026-12-17')).rejects.toThrow(/cap: use a shorter range/);
  });
});

describe('season totals bounded at the cutoff (season report + season-to-date aggregate)', () => {
  const seasonRow = (id: number, gp: number, o: Json = {}): Json => ({ playerId: id, seasonId: Number(SEASON), teamAbbrevs: 'BOS', gamesPlayed: gp, goals: gp, ...o });
  const aggRow = (id: number, gp: number, o: Json = {}): Json => ({ playerId: id, gamesPlayed: gp, goals: gp, ...o });

  it('takes the statistics from the aggregate and only seasonId / teamAbbrevs from the season report', () => {
    const out = boundSeasonRows('skater/summary', [seasonRow(1, 30, { teamAbbrevs: 'BOS,TOR' }), seasonRow(2, 10)], [aggRow(1, 29, { shootingPct: 0.1 }), aggRow(2, 10)]);
    expect(out).toEqual([
      { playerId: 1, gamesPlayed: 29, goals: 29, shootingPct: 0.1, seasonId: Number(SEASON), teamAbbrevs: 'BOS,TOR' },
      { playerId: 2, gamesPlayed: 10, goals: 10, seasonId: Number(SEASON), teamAbbrevs: 'BOS' },
    ]);
  });
  it('leaves out a player who has played only after the cutoff', () => {
    expect(boundSeasonRows('skater/summary', [seasonRow(1, 30), seasonRow(3, 1)], [aggRow(1, 29)]).map((r) => r.playerId)).toEqual([1]);
  });
  it('throws when the two disagree: a player only in the aggregate, or more games to date than in the season', () => {
    expect(() => boundSeasonRows('skater/summary', [seasonRow(1, 30)], [aggRow(1, 29), aggRow(9, 1)])).toThrow(/not in the season report/);
    expect(() => boundSeasonRows('skater/summary', [seasonRow(1, 30)], [aggRow(1, 31)])).toThrow(/31 games to date but 30/);
  });
  it('joins teams by franchise name (the aggregate has no teamId)', () => {
    const out = boundSeasonRows('team/summary', [{ teamId: 6, teamFullName: 'Boston Bruins', seasonId: Number(SEASON), gamesPlayed: 34 }], [{ franchiseId: 6, franchiseName: 'Boston Bruins', gamesPlayed: 33, goalsForPerGame: 3.1 }]);
    expect(out).toEqual([{ franchiseId: 6, franchiseName: 'Boston Bruins', gamesPlayed: 33, goalsForPerGame: 3.1, teamId: 6, teamFullName: 'Boston Bruins', seasonId: Number(SEASON) }]);
  });

  it('fetchStatsReport / fetchSeasonRows send no gameDate clause to a season report, and bound through the aggregate', async () => {
    const urls: URL[] = [];
    const getJson = async (url: string) => {
      const u = new URL(url);
      urls.push(u);
      const agg = u.searchParams.get('isAggregate') === 'true';
      const data = agg ? [aggRow(1, 29)] : [seasonRow(1, 30)];
      return { data, total: data.length };
    };
    const { rows } = await fetchStatsReport(getJson, 'summary', SEASON, '2026-12-16');
    expect(rows).toEqual([{ playerId: 1, gamesPlayed: 29, goals: 29, seasonId: Number(SEASON), teamAbbrevs: 'BOS' }]);
    for (const u of urls) {
      const cay = u.searchParams.get('cayenneExp')!;
      if (u.searchParams.get('isGame') === 'false') expect(cay).not.toContain('gameDate');
      else expect(cay).toBe('gameDate<="2026-12-16 23:59:59" and gameDate>="2026-07-01" and gameTypeId=2');
    }
    // Unbounded (a completed season): the season report alone.
    urls.length = 0;
    await fetchSeasonRows(getJson, 'goalie/summary', SEASON, 'playerId');
    expect(urls.map((u) => u.searchParams.get('isAggregate'))).toEqual(['false']);
  });
});

describe('freshness monitor: a refused request is ours to fix and alerts at once', () => {
  const g = (id: number, state: string, startUtc: string): ScheduleGame => ({ id: String(id), date: '2026-12-17', home: 'AAA', away: 'BBB', state, startUtc });
  it('request-rejected (alert) instead of feeds-behind, even right after the night ended', () => {
    const r = evaluateFreshness({
      nowMs: Date.parse('2026-12-18T07:00:00Z'), todayEt: '2026-12-18', games: [g(1, 'OFF', '2026-12-18T00:00:00Z'), g(2, 'OFF', '2026-12-18T03:00:00Z')], publishedThrough: '2026-12-16',
      readiness: { ok: false, kind: 'rejected', reason: 'the NHL Stats API refused the per-game report summary request (HTTP 400 {"message":"Unsupported request (CANONICAL_ORDER)"})' },
    });
    expect(r).toMatchObject({ state: 'request-rejected', severity: 'alert' });
    expect(r.lines[0]).toContain('CANONICAL_ORDER');
    expect(r.lines[0]).not.toContain('not complete and consistent yet');
  });
});
