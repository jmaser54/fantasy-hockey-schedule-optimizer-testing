import { describe, expect, it } from 'vitest';
import type { Game } from '../../domain/types.ts';
import { assembleGames, fetchRange, GAME_REPORTS, rangeUrl, type GameReport } from './gamelog.ts';
import { buildGameLogs } from './gamelogs.ts';
import { applyFetched, contiguousRanges, DEFAULT_CONFIG, emptyWindow, pastNights, planNights } from './insightsWindow.ts';
import { chooseCutoff, combineStates, evaluateNights, FINAL_STATES, isFinalState, MAX_SKIPPED_NIGHTS, totalsCaughtUp } from './cutoff.ts';
import { nightReadiness } from './cutoffFetch.ts';
import { fetchSeasonReport } from './insightsInputs.ts';
import { dateRangeFilter, seasonFilter, seasonReportUrl, seasonToDateUrl, statsPageUrl } from './stats.ts';
import { assess, findGoalieMismatches, findMismatches, updatePending } from './totalsReconcile.ts';
import { addDays } from '../../domain/dates.ts';
import { HttpError } from './http.ts';

type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// A scripted NHL: games with a state, a per-game feed that may lag the final horn, and a season-total feed that may lag too. Both feeds are served the way the
// real endpoints behave since 2026-12-17 (verified against the live API 2026-12-18): cayenneExp clauses must be in canonical (sorted) order or the request is
// refused with HTTP 400 CANONICAL_ORDER; a season report (isGame=false) refuses any gameDate clause (GAME_DATE); season totals bounded at a date come from the
// season-to-date aggregate (isAggregate=true, isGame=true, a gameDate range), which carries no seasonId and no teamAbbrevs; per-game rows by a date range.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
interface FakeGame { id: string; date: string; away: string; home: string; state: string; rows: boolean; totals: boolean; /** season reports (paths) that do not carry this game yet */ lag?: string[]; /** the date the NHL stamps on the rows and totals, when it is not the start date */ stamped?: string }
const effective = (g: FakeGame) => g.stamped ?? g.date;
const TEAMS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'];
const SEASON = '20262027';
const skaterId = (team: string, n: number) => (TEAMS.indexOf(team) + 1) * 100 + n;
const goalieId = (team: string) => (TEAMS.indexOf(team) + 1) * 100 + 90;

/** One game's per-player lines, deterministic from the game id. */
function lines(g: FakeGame) {
  const k = Number(g.id.slice(-4));
  const skaters: Json[] = [];
  const gf: Record<string, number> = {};
  for (const [team, hr] of [[g.home, 'H'], [g.away, 'R']] as const) {
    let goals = 0;
    for (let n = 0; n < 18; n++) {
      if (n === 17 && g.date < '2026-12-05') continue; // the 18th skater of every team makes his NHL debut on Dec 5
      const sc = n === 0 ? k % 3 : n === 1 ? (k + 1) % 2 : 0;
      goals += sc;
      skaters.push({ playerId: skaterId(team, n), team, hr, goals: sc, assists: n === 2 ? 1 + (k % 2) : 0, shots: 2 + ((n + k) % 3), hits: n % 4, blocks: (n + k) % 2, pim: n === 5 ? 2 : 0, pm: n % 3 === 0 ? 1 : 0, gwg: n === 0 && k % 3 > 0 ? 1 : 0, fow: n < 4 ? 5 + n : 0, fol: n < 4 ? 4 : 0 });
    }
    gf[team] = goals;
  }
  const goalies = [[g.home, g.away], [g.away, g.home]].map(([team, opp]) => ({ playerId: goalieId(team!), team: team!, ga: gf[opp!]!, sa: 20 + (k % 5) }));
  return { skaters, gf, goalies };
}

function fakeNhl(games: FakeGame[]) {
  const requests: string[] = [];
  const serve = (rows: Json[], u: URL) => {
    const start = Number(u.searchParams.get('start') ?? 0);
    return { data: rows.slice(start, start + 100), total: rows.length };
  };
  const getJson = async (url: string): Promise<unknown> => {
    requests.push(url);
    const u = new URL(url);
    const path = u.pathname.replace('/stats/rest/en/', '');
    const isGame = u.searchParams.get('isGame') === 'true';
    const isAggregate = u.searchParams.get('isAggregate') === 'true';
    const cay = u.searchParams.get('cayenneExp') ?? '';
    nhlContract(url);
    const upTo = /gameDate<="(\d{4}-\d{2}-\d{2}) 23:59:59"/.exec(cay)?.[1];
    const from = /gameDate>="(\d{4}-\d{2}-\d{2})"/.exec(cay)?.[1];
    if (isGame && !isAggregate) {
      const rows: Json[] = [];
      for (const g of games.filter((x) => x.rows && (!upTo || effective(x) <= upTo) && (!from || effective(x) >= from)).sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const l = lines(g);
        const base = { gameId: Number(g.id), gameDate: effective(g) };
        if (path === 'team/powerplay') for (const [t, hr] of [[g.home, 'H'], [g.away, 'R']] as const) rows.push({ ...base, teamId: TEAMS.indexOf(t) + 1, homeRoad: hr, ppOpportunities: 2, powerPlayGoalsFor: 0, ppTimeOnIcePerGame: 120 });
        else if (path === 'team/summary') for (const [t, hr] of [[g.home, 'H'], [g.away, 'R']] as const) rows.push({ ...base, teamId: TEAMS.indexOf(t) + 1, homeRoad: hr, goalsFor: l.gf[t], shotsForPerGame: 30 });
        else if (path === 'goalie/summary') for (const x of l.goalies) rows.push({ ...base, playerId: x.playerId, teamAbbrev: x.team, gamesPlayed: 1, gamesStarted: 1, saves: x.sa - x.ga, shotsAgainst: x.sa, goalsAgainst: x.ga, timeOnIce: 3600, wins: 1, losses: 0, otLosses: 0, shutouts: x.ga === 0 ? 1 : 0 });
        else
          for (const s of l.skaters) {
            const c = { ...base, playerId: s.playerId, teamAbbrev: s.team, homeRoad: s.hr, gamesPlayed: 1 };
            if (path === 'skater/summary') rows.push({ ...c, goals: s.goals, assists: s.assists, points: (s.goals as number) + (s.assists as number), evPoints: (s.goals as number) + (s.assists as number), ppPoints: 0, shots: s.shots, penaltyMinutes: s.pim, plusMinus: s.pm, evGoals: s.goals, ppGoals: 0, shPoints: 0, gameWinningGoals: s.gwg });
            else if (path === 'skater/scoringpergame') rows.push({ ...c, goals: s.goals, totalPrimaryAssists: s.assists, totalSecondaryAssists: 0, hits: s.hits, blockedShots: s.blocks });
            else if (path === 'skater/timeonice') rows.push({ ...c, timeOnIce: 1000, evTimeOnIce: 900, ppTimeOnIce: 0, shTimeOnIce: 100 });
            else if (path === 'skater/faceoffwins') rows.push({ ...c, totalFaceoffWins: s.fow, totalFaceoffLosses: s.fol });
          }
      }
      return serve(rows, u);
    }
    // Season totals (the season report, or the season-to-date aggregate through the bound): every game whose totals have been published.
    const counted = games.filter((g) => g.totals && !(g.lag ?? []).includes(path) && (!upTo || effective(g) <= upTo) && (!from || effective(g) >= from));
    const acc = new Map<number, Json>();
    const add = (id: number, init: Json, inc: Json) => {
      const row = acc.get(id) ?? { seasonId: Number(SEASON), playerId: id, gamesPlayed: 0, ...init };
      row.gamesPlayed = (row.gamesPlayed as number) + 1;
      for (const [f, v] of Object.entries(inc)) row[f] = ((row[f] as number | undefined) ?? 0) + (v as number);
      acc.set(id, row);
    };
    for (const g of counted) {
      const l = lines(g);
      if (path === 'goalie/summary') for (const x of l.goalies) add(x.playerId, { goalieFullName: `G${x.playerId}`, teamAbbrevs: x.team }, { gamesStarted: 1, wins: 1, losses: 0, otLosses: 0, saves: x.sa - x.ga, shotsAgainst: x.sa, goalsAgainst: x.ga, shutouts: x.ga === 0 ? 1 : 0, timeOnIce: 3600 });
      else
        for (const s of l.skaters) {
          const who = { skaterFullName: `S${s.playerId}`, teamAbbrevs: s.team };
          if (path === 'skater/summary') add(s.playerId as number, who, { goals: s.goals, assists: s.assists, points: (s.goals as number) + (s.assists as number), ppPoints: 0, ppGoals: 0, shGoals: 0, shPoints: 0, shots: s.shots, penaltyMinutes: s.pim, plusMinus: s.pm, gameWinningGoals: s.gwg });
          else if (path === 'skater/realtime') add(s.playerId as number, who, { hits: s.hits, blockedShots: s.blocks });
          else if (path === 'skater/faceoffwins') add(s.playerId as number, who, { totalFaceoffWins: s.fow, totalFaceoffLosses: s.fol });
        }
    }
    const out = [...acc.values()].sort((a, b) => (a.playerId as number) - (b.playerId as number));
    // The aggregate has no seasonId and no teamAbbrevs (only the season report does).
    return serve(isAggregate ? out.map(({ seasonId: _s, teamAbbrevs: _t, ...r }) => r) : out, u);
  };
  return { getJson, requests };
}

/**
 * The NHL Stats REST request contract since 2026-12-17, as measured 2026-12-18 (docs §J): throws the HttpError the real API's 400 becomes. Every scripted request in
 * this file goes through it, so a pipeline change that sends a refused request fails these tests the way the refresh failed in production.
 */
/** A season-totals request: the season report, or the season-to-date aggregate that bounds it. */
const isTotalsUrl = (u: URL) => u.searchParams.get('isGame') === 'false' || u.searchParams.get('isAggregate') === 'true';

function nhlContract(url: string): void {
  const u = new URL(url);
  const refuse = (code: string) => {
    throw new HttpError(400, `{"message":"Unsupported request (${code})"}`, url);
  };
  const cay = u.searchParams.get('cayenneExp') ?? '';
  const clauses = cay.split(' and ');
  const hasDate = clauses.some((c) => c.startsWith('gameDate'));
  const hasSeason = clauses.some((c) => c.startsWith('seasonId'));
  // A season report with a gameDate clause is refused in every clause order (GAME_DATE), so that rule comes first.
  if (u.searchParams.get('isGame') === 'false' && hasDate) refuse('GAME_DATE');
  if (clauses.join(' and ') !== [...clauses].sort().join(' and ')) refuse('CANONICAL_ORDER');
  const sort = u.searchParams.get('sort') ?? '';
  if (sort !== JSON.stringify(JSON.parse(sort || '[]'))) refuse('SORT');
  if (u.searchParams.get('isGame') === 'true' && hasSeason && hasDate) refuse('SEASON_AND_DATE');
  if (hasDate && !clauses.some((c) => /^gameDate<="\d{4}-\d{2}-\d{2} 23:59:59"$/.test(c))) refuse('GAME_DATE');
}

const fg = (id: number, date: string, away: string, home: string, state = 'OFF', o: Partial<FakeGame> = {}): FakeGame => ({ id: String(2026020000 + id), date, away, home, state, rows: state === 'OFF', totals: state === 'OFF', ...o });
const asGames = (g: FakeGame[]): Game[] => g.map((x) => ({ id: x.id, date: x.date, home: x.home, away: x.away }));
const statesOf = (g: FakeGame[]) => Object.fromEntries(g.map((x) => [x.id, x.state]));

describe('states', () => {
  it('only FINAL and OFF are final; listings that disagree are never final', () => {
    expect([...FINAL_STATES].sort()).toEqual(['FINAL', 'OFF']);
    for (const s of ['FUT', 'PRE', 'LIVE', 'CRIT', '', undefined, 'unknown']) expect(isFinalState(s)).toBe(false);
    expect(combineStates(['OFF', 'OFF'])).toBe('OFF');
    expect(isFinalState(combineStates(['OFF', 'LIVE']))).toBe(false);
    expect(isFinalState(combineStates(['OFF', undefined]))).toBe(false);
  });
});

describe('the cutoff query', () => {
  it('season reports carry the season clauses only, in canonical order; bounded totals are the season-to-date aggregate over a canonical date range', () => {
    expect(seasonFilter(SEASON)).toBe('gameTypeId=2 and seasonId<=20262027 and seasonId>=20262027');
    expect(new URL(statsPageUrl('summary', SEASON, 0)).searchParams.get('cayenneExp')).toBe(seasonFilter(SEASON));
    const agg = new URL(seasonToDateUrl('skater/summary', SEASON, '2026-12-05', 0, 'playerId'));
    expect(agg.searchParams.get('isAggregate')).toBe('true');
    expect(agg.searchParams.get('isGame')).toBe('true');
    expect(agg.searchParams.get('cayenneExp')).toBe('gameDate<="2026-12-05 23:59:59" and gameDate>="2026-07-01" and gameTypeId=2');
    expect(dateRangeFilter('2026-12-17', '2026-12-17')).toBe('gameDate<="2026-12-17 23:59:59" and gameDate>="2026-12-17" and gameTypeId=2');
  });
});

// The 2026-12-18 incident: from 2026-12-17 the API refused the pipeline's per-game query (clauses not in canonical order, HTTP 400 CANONICAL_ORDER) and every
// season report bounded with a gameDate clause (GAME_DATE). The refresh reported five "feeds-incomplete" nights for 32 hours and the monitor blamed NHL lag.
describe('the NHL request contract (2026-12-18 incident)', () => {
  const OLD_PER_GAME = 'https://api.nhle.com/stats/rest/en/skater/summary?isAggregate=false&isGame=true&start=0&limit=100&sort=%5B%5D&cayenneExp=gameTypeId%3D2+and+gameDate%3C%3D%222026-12-17+23%3A59%3A59%22+and+gameDate%3E%3D%222026-12-17%22';
  const OLD_BOUNDED = 'https://api.nhle.com/stats/rest/en/skater/summary?isAggregate=false&isGame=false&start=0&limit=100&sort=%5B%5D&cayenneExp=gameTypeId%3D2+and+seasonId%3C%3D20262027+and+seasonId%3E%3D20262027+and+gameDate%3C%3D%222026-12-16+23%3A59%3A59%22';
  it('the scripted NHL refuses the two requests the pipeline sent before the fix, as the real one does', () => {
    expect(() => nhlContract(OLD_PER_GAME)).toThrow(/CANONICAL_ORDER/);
    expect(() => nhlContract(OLD_BOUNDED)).toThrow(/GAME_DATE/);
  });
  it('every URL the pipeline builds passes the contract', () => {
    for (const r of Object.keys(GAME_REPORTS) as GameReport[]) nhlContract(rangeUrl(r, '2026-12-13', '2026-12-17', 0));
    for (const p of ['skater/summary', 'skater/realtime', 'skater/faceoffwins', 'goalie/summary', 'team/summary']) {
      nhlContract(seasonReportUrl(p, SEASON, 0, p.startsWith('team') ? 'teamId' : 'playerId'));
      nhlContract(seasonToDateUrl(p, SEASON, '2026-12-17', 0, p.startsWith('team') ? 'franchiseId' : 'playerId'));
    }
  });
  it('a refused request stops the cutoff at once with the API reason, instead of five "feeds-incomplete" nights', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const { getJson } = fakeNhl(g);
    const refusing = async (url: string) => {
      if (new URL(url).searchParams.get('isGame') === 'true') throw new HttpError(400, '{"message":"Unsupported request (CANONICAL_ORDER)"}', url);
      return getJson(url);
    };
    const r = await nightReadiness(refusing, SEASON, evaluateNights(asGames(g), statesOf(g), '2026-12-05')[0]!);
    expect(r).toMatchObject({ ok: false, kind: 'rejected' });
    expect((r as { reason: string }).reason).toContain('CANONICAL_ORDER');
    await expect(chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(refusing, SEASON, n) })).rejects.toThrow(/request rejected while checking 2026-12-05.*CANONICAL_ORDER.*not feed lag/);
  });
  it('a 5xx or a rate limit is still an ordinary unavailable feed (the night waits)', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const { getJson } = fakeNhl(g);
    for (const status of [429, 503]) {
      const flaky = async (url: string) => {
        if (url.includes('/team/summary')) throw new HttpError(status, '', url);
        return getJson(url);
      };
      const r = await nightReadiness(flaky, SEASON, evaluateNights(asGames(g), statesOf(g), '2026-12-05')[0]!);
      expect(r).toMatchObject({ ok: false });
      expect((r as { kind?: string }).kind).toBeUndefined();
    }
  });
});

describe('chooseCutoff', () => {
  const ok = async () => ({ ok: true as const });
  const day = [fg(1, '2026-12-03', 'AAA', 'BBB'), fg(2, '2026-12-04', 'CCC', 'DDD'), fg(3, '2026-12-04', 'EEE', 'FFF')];
  it('is the newest night whose games are all final', async () => {
    const d = await chooseCutoff({ games: asGames(day), states: statesOf(day), todayEt: '2026-12-05', ready: ok });
    expect(d.dataThrough).toBe('2026-12-04');
    expect(d.trail.map((t) => [t.date, t.status])).toEqual([['2026-12-04', 'selected']]);
  });
  it('a night with a game in progress is skipped as a whole, and games of later nights never count', async () => {
    const g = [...day, fg(4, '2026-12-05', 'AAA', 'CCC'), fg(5, '2026-12-05', 'BBB', 'DDD', 'LIVE'), fg(6, '2026-12-06', 'AAA', 'DDD', 'FUT')];
    const d = await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-05', ready: ok });
    expect(d.dataThrough).toBe('2026-12-04');
    expect(d.trail[0]).toMatchObject({ date: '2026-12-05', status: 'in-progress' });
    expect(d.trail[0]!.detail).toContain('1 of 2 games not final');
  });
  it('a game that ends after midnight keeps its own night open, whatever the clock says', async () => {
    // It is 00:40 ET on Dec 9; the 10 PM ET game of Dec 8 is still live.
    const g = [fg(1, '2026-12-07', 'AAA', 'BBB'), fg(2, '2026-12-08', 'CCC', 'DDD'), fg(3, '2026-12-08', 'EEE', 'FFF', 'LIVE')];
    expect((await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-09', ready: ok })).dataThrough).toBe('2026-12-07');
    const done = g.map((x) => ({ ...x, state: 'OFF' }));
    expect((await chooseCutoff({ games: asGames(done), states: statesOf(done), todayEt: '2026-12-09', ready: ok })).dataThrough).toBe('2026-12-08');
  });
  it('a postponed game is not on the schedule so it cannot hold the night back; its rescheduled date is a night of its own', async () => {
    // nhl.ts drops PPD / CNCL / SUSP games; the game is in the schedule again on its new date, not final until it is played.
    const g = [fg(1, '2026-12-04', 'AAA', 'BBB'), fg(2, '2026-12-05', 'CCC', 'DDD'), fg(3, '2026-12-12', 'EEE', 'FFF', 'FUT')];
    expect((await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-06', ready: ok })).dataThrough).toBe('2026-12-05');
    expect((await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-12', ready: ok })).dataThrough).toBe('2026-12-05'); // played on the 12th: open until final
  });
  it('a game with no state at all is not final (fail closed)', async () => {
    const g = [fg(1, '2026-12-04', 'AAA', 'BBB'), fg(2, '2026-12-05', 'CCC', 'DDD')];
    const states = { [g[0]!.id]: 'OFF' };
    expect((await chooseCutoff({ games: asGames(g), states, todayEt: '2026-12-05', ready: ok })).dataThrough).toBe('2026-12-04');
  });
  it('falls back to the previous night when the newest final night is not ready, with the reason recorded', async () => {
    const g = [fg(1, '2026-12-04', 'AAA', 'BBB'), fg(2, '2026-12-05', 'CCC', 'DDD')];
    const d = await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-06', ready: async (n) => (n.date === '2026-12-05' ? { ok: false as const, reason: 'rows missing' } : { ok: true as const }) });
    expect(d.dataThrough).toBe('2026-12-04');
    expect(d.trail.map((t) => [t.date, t.status, t.detail])[0]).toEqual(['2026-12-05', 'feeds-incomplete', 'rows missing']);
  });
  it('throws, publishing nothing, when no recent night qualifies', async () => {
    const g = Array.from({ length: MAX_SKIPPED_NIGHTS + 2 }, (_, i) => fg(i + 1, addDays('2026-12-01', i), 'AAA', 'BBB'));
    await expect(chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: addDays('2026-12-01', g.length), ready: async () => ({ ok: false, reason: 'no rows' }) })).rejects.toThrow(/No eligible completed night/);
    await expect(chooseCutoff({ games: [], states: {}, todayEt: '2026-12-05', ready: ok })).rejects.toThrow(/No eligible completed night/);
  });
  it('evaluateNights ignores nights after today', () => {
    const g = [fg(1, '2026-12-05', 'AAA', 'BBB'), fg(2, '2026-12-06', 'CCC', 'DDD', 'FUT')];
    expect(evaluateNights(asGames(g), statesOf(g), '2026-12-05').map((n) => n.date)).toEqual(['2026-12-05']);
  });
});

describe('totalsCaughtUp', () => {
  const row = (playerId: number, gp: number, goals: number) => ({ playerId, gamesPlayed: gp, goals });
  const F = { goals: 'goals' };
  it('is consistent when every player changed by exactly their rows of the night, and a debut is not in the earlier totals', () => {
    const rows = [{ playerId: 1, goals: 2 }, { playerId: 2, goals: 0 }, { playerId: 3, goals: 1 }];
    expect(totalsCaughtUp({ at: [row(1, 5, 7), row(2, 4, 1), row(3, 1, 1), row(9, 8, 3)], before: [row(1, 4, 5), row(2, 3, 1), row(9, 8, 3)], rows, fields: F, label: 'x' })).toEqual([]);
  });
  it('flags totals that have not caught up, that include a later game, that moved by a correction, and a missing player', () => {
    const rows = [{ playerId: 1, goals: 2 }];
    expect(totalsCaughtUp({ at: [row(1, 4, 5)], before: [row(1, 4, 5)], rows, fields: F, label: 'x' }).join()).toContain('gained 0 games, the night has 1');
    expect(totalsCaughtUp({ at: [row(1, 5, 7), row(2, 4, 1)], before: [row(1, 4, 5), row(2, 3, 1)], rows, fields: F, label: 'x' }).join()).toContain('player 2: totals gained 1 games, the night has 0');
    expect(totalsCaughtUp({ at: [row(1, 5, 8)], before: [row(1, 4, 5)], rows, fields: F, label: 'x' }).join()).toContain('gained 3 goals, the night has 2');
    expect(totalsCaughtUp({ at: [], before: [], rows, fields: F, label: 'x' }).join()).toContain('not in the totals at the night');
  });
});

describe('nightReadiness against a scripted NHL', () => {
  const base = () => [fg(1, '2026-12-04', 'AAA', 'BBB'), fg(2, '2026-12-04', 'CCC', 'DDD'), fg(3, '2026-12-05', 'AAA', 'CCC'), fg(4, '2026-12-05', 'BBB', 'DDD')];
  const night = (g: FakeGame[], date: string) => evaluateNights(asGames(g), statesOf(g), date).find((n) => n.date === date)!;
  it('is ready when every game assembles and the totals moved by exactly the night', async () => {
    const g = base();
    expect(await nightReadiness(fakeNhl(g).getJson, SEASON, night(g, '2026-12-05'))).toEqual({ ok: true });
  });
  it('is not ready while a final game is missing from the per-game reports (delayed game-log publication)', async () => {
    const g = base();
    g[3]!.rows = false;
    const r = await nightReadiness(fakeNhl(g).getJson, SEASON, night(g, '2026-12-05'));
    expect(r).toMatchObject({ ok: false });
    expect((r as { reason: string }).reason).toContain('1 of 2 final games are not in the per-game reports yet');
  });
  it('is not ready while the season totals lag the per-game rows', async () => {
    const g = base();
    g[2]!.totals = false;
    g[3]!.totals = false;
    const r = await nightReadiness(fakeNhl(g).getJson, SEASON, night(g, '2026-12-05'));
    expect((r as { reason: string }).reason).toContain('season totals have not caught up');
  });
  it('is not ready when a report is down or a game is incomplete, and never throws', async () => {
    const g = base();
    const down = async (url: string) => {
      if (url.includes('/team/summary')) throw new Error('HTTP 500');
      return fakeNhl(g).getJson(url);
    };
    expect(await nightReadiness(down, SEASON, night(g, '2026-12-05'))).toMatchObject({ ok: false, reason: expect.stringContaining('teamSum') as unknown as string });
  });
  it('a correction that reaches the totals before the rows holds the night back until the rows catch up', async () => {
    const g = base();
    const world = fakeNhl(g);
    const corrected = async (url: string) => {
      const body = (await world.getJson(url)) as { data: Json[]; total: number };
      const u = new URL(url);
      // The season report already carries one extra shot for the first player of game 3; the per-game rows do not.
      if (isTotalsUrl(u) && u.pathname.endsWith('skater/summary') && !/gameDate<="2026-12-04/.test(u.searchParams.get('cayenneExp') ?? '')) {
        return { ...body, data: body.data.map((r) => (r.playerId === skaterId('AAA', 0) ? { ...r, shots: (r.shots as number) + 1 } : r)) };
      }
      return body;
    };
    const r = await nightReadiness(corrected, SEASON, night(g, '2026-12-05'));
    expect((r as { reason: string }).reason).toContain('gained');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The 2026-12-05/06 failures: at 16h and 22h ET the season totals held games already final that day while the game window held only earlier nights, so up to 226
// players differed (block limit 41) and nothing was published. Rebuilt on a scripted season: the old rules block, the cutoff publishes a consistent snapshot.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------
const PRIOR_NIGHTS = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
function season(todayStates: { finalToday: number; liveToday: number }): FakeGame[] {
  const out: FakeGame[] = [];
  let id = 1;
  for (const date of PRIOR_NIGHTS) for (let t = 0; t < 8; t += 2) out.push(fg(id++, date, TEAMS[t]!, TEAMS[t + 1]!));
  // 12 games on Dec 5 in the real feed; four here (every team plays), the NHL's totals and rows both carry the final ones.
  for (let t = 0; t < 8; t += 2) {
    const n = t / 2;
    const state = n < todayStates.finalToday ? 'OFF' : n < todayStates.finalToday + todayStates.liveToday ? 'LIVE' : 'FUT';
    // A live game is already in the season-total feed in its current state only if the NHL leaks it; the cutoff must not depend on that, so it is left out of both feeds here.
    out.push(fg(id++, '2026-12-05', TEAMS[t]!, TEAMS[t + 1]!, state));
  }
  return out;
}

/** The window the insights refresh would hold: fetch every night of `nights`, assemble, store. */
async function windowFor(getJson: (u: string) => Promise<unknown>, schedule: Game[], nightsMap: Map<string, string[]>) {
  const state = emptyWindow(SEASON);
  const target = [...nightsMap.keys()];
  for (const [from, to] of contiguousRanges(target, nightsMap)) {
    const rows = {} as Record<GameReport, Json[]>;
    for (const r of Object.keys(GAME_REPORTS) as GameReport[]) rows[r] = await fetchRange(getJson, r, from, to);
    const { games } = assembleGames(rows);
    applyFetched(state, games, target.filter((d) => d >= from && d <= to), nightsMap, target, '2026-12-05T20:00:00.000Z', '2026-12-05');
  }
  return { state, schedule };
}

/** Season totals in the shapes findMismatches / findGoalieMismatches read, from the (possibly bounded) season reports. */
async function totalsAt(getJson: (u: string) => Promise<unknown>, upTo?: string) {
  const summary = await fetchSeasonReport(getJson, 'skater/summary', SEASON, 'playerId', upTo);
  const realtime = new Map((await fetchSeasonReport(getJson, 'skater/realtime', SEASON, 'playerId', upTo)).map((r) => [r.playerId, r]));
  const faceoffs = new Map((await fetchSeasonReport(getJson, 'skater/faceoffwins', SEASON, 'playerId', upTo)).map((r) => [r.playerId, r]));
  const skaters = summary.map((r) => ({
    nhlId: r.playerId as number, name: String(r.skaterFullName), goals: r.goals, assists: r.assists, ppPoints: r.ppPoints, ppGoals: r.ppGoals, shGoals: r.shGoals, shPoints: r.shPoints, shots: r.shots,
    hits: realtime.get(r.playerId)!.hits, blockedShots: realtime.get(r.playerId)!.blockedShots, penaltyMinutes: r.penaltyMinutes, plusMinus: r.plusMinus, gameWinningGoals: r.gameWinningGoals,
    faceoffWins: faceoffs.get(r.playerId)!.totalFaceoffWins, faceoffLosses: faceoffs.get(r.playerId)!.totalFaceoffLosses, gamesPlayed: r.gamesPlayed,
  }));
  const goalies = (await fetchSeasonReport(getJson, 'goalie/summary', SEASON, 'playerId', upTo)).map((r) => ({
    nhlId: r.playerId as number, name: String(r.goalieFullName), gamesPlayed: r.gamesPlayed, gamesStarted: r.gamesStarted, wins: r.wins, losses: r.losses, otLosses: r.otLosses, saves: r.saves,
    shotsAgainst: r.shotsAgainst, goalsAgainst: r.goalsAgainst, timeOnIce: r.timeOnIce, shutouts: r.shutouts,
  }));
  return { skaters, goalies };
}

function verdictOf(totals: Awaited<ReturnType<typeof totalsAt>>, state: Awaited<ReturnType<typeof windowFor>>['state'], schedule: Game[], through: string, todayEt: string) {
  const players = {
    players: [...totals.skaters.map((s) => ({ id: `nhl-${s.nhlId}`, name: s.name, team: 'AAA', positions: ['C'], nhlId: s.nhlId })), ...totals.goalies.map((g) => ({ id: `nhl-${g.nhlId}`, name: g.name, team: 'AAA', positions: ['G'], nhlId: g.nhlId }))],
  };
  const built = buildGameLogs({ state, schedule: { games: schedule }, players: players as never, season: SEASON, snapshotId: '20261205T200000Z-aaaaaaaa', statsFetchedAt: '2026-12-05T20:00:00.000Z', gamesThrough: through });
  const found = [...findMismatches(totals.skaters as never, built.files), ...findGoalieMismatches(totals.goalies as never, built.files)];
  return { found, level: assess(updatePending({}, found, '2026-12-05T20:00:00.000Z', todayEt), totals.skaters.length, todayEt).level };
}

describe('regression: the 16h and 22h ET reconciliation failures', () => {
  it('22h ET: the old rules (totals to date, nights before today) block; the cutoff publishes a consistent snapshot through Dec 5', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const { getJson } = fakeNhl(g);
    const schedule = asGames(g);
    // Old: totals include Dec 5; the window holds nights before today (Dec 5).
    const oldNights = pastNights(schedule, '2026-12-05');
    const old = await windowFor(getJson, schedule, oldNights);
    const oldV = verdictOf(await totalsAt(getJson), old.state, schedule, '2026-12-04', '2026-12-05');
    expect(oldV.level).toBe('block');
    expect(new Set(oldV.found.map((m) => m.nhlId)).size).toBeGreaterThan(25);
    // New: the cutoff is Dec 5 (every game final, feeds ready); totals and window both end there.
    const cut = await chooseCutoff({ games: schedule, states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-05');
    const nights = pastNights(schedule, addDays(cut.dataThrough, 1));
    const win = await windowFor(getJson, schedule, nights);
    const v = verdictOf(await totalsAt(getJson, cut.dataThrough), win.state, schedule, cut.dataThrough, '2026-12-05');
    expect(v.found).toEqual([]);
    expect(v.level).toBe('ok');
  });
  it('16h ET: games still in progress; the old rules block (finished games of the day are in the totals), the cutoff stays on Dec 4 for every dataset', async () => {
    const g = season({ finalToday: 2, liveToday: 1 });
    const { getJson } = fakeNhl(g);
    const schedule = asGames(g);
    const old = await windowFor(getJson, schedule, pastNights(schedule, '2026-12-05'));
    expect((verdictOf(await totalsAt(getJson), old.state, schedule, '2026-12-04', '2026-12-05')).level).toBe('block');
    const cut = await chooseCutoff({ games: schedule, states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-04');
    expect(cut.trail[0]).toMatchObject({ date: '2026-12-05', status: 'in-progress' });
    const win = await windowFor(getJson, schedule, pastNights(schedule, addDays(cut.dataThrough, 1)));
    const v = verdictOf(await totalsAt(getJson, cut.dataThrough), win.state, schedule, cut.dataThrough, '2026-12-05');
    expect(v.found).toEqual([]);
    expect(v.level).toBe('ok');
  });
  it('the night is final but its rows have not been published: the cutoff falls back to Dec 4 for every dataset and still reconciles', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    g.filter((x) => x.date === '2026-12-05').forEach((x) => { x.rows = false; });
    const { getJson } = fakeNhl(g);
    const schedule = asGames(g);
    const cut = await chooseCutoff({ games: schedule, states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-04');
    expect(cut.trail[0]).toMatchObject({ date: '2026-12-05', status: 'feeds-incomplete' });
    const win = await windowFor(getJson, schedule, pastNights(schedule, addDays(cut.dataThrough, 1)));
    expect(verdictOf(await totalsAt(getJson, cut.dataThrough), win.state, schedule, cut.dataThrough, '2026-12-05').level).toBe('ok');
  });
  it('every dataset ends at the cutoff: stats, window nights, planned fetches, and gamesThrough', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const { getJson } = fakeNhl(g);
    const schedule = asGames(g);
    const cutoff = '2026-12-04';
    const nights = pastNights(schedule, addDays(cutoff, 1));
    expect([...nights.keys()]).toEqual(PRIOR_NIGHTS);
    const plan = planNights(emptyWindow(SEASON), nights, '2026-12-05', 20, DEFAULT_CONFIG);
    expect(plan.target).toEqual(PRIOR_NIGHTS);
    const totals = await totalsAt(getJson, cutoff);
    const win = await windowFor(getJson, schedule, nights);
    const logs = buildGameLogs({ state: win.state, schedule: { games: schedule }, players: { players: totals.skaters.map((s) => ({ id: `nhl-${s.nhlId}`, name: s.name, team: 'AAA', positions: ['C'], nhlId: s.nhlId })) } as never, season: SEASON, snapshotId: '20261205T200000Z-aaaaaaaa', statsFetchedAt: '2026-12-05T20:00:00.000Z', gamesThrough: cutoff });
    expect(logs.manifest.gamesThrough).toBe(cutoff);
    // A skater of a team that played on Dec 5 has no Dec 5 game in the totals or in the logs.
    const aaa = totals.skaters.find((s) => s.nhlId === skaterId('AAA', 0))!;
    expect(aaa.gamesPlayed).toBe(4);
    expect(logs.files.get(aaa.nhlId)!.games.filter((x) => x[4] === 'p')).toHaveLength(4);
  });
  it('a player making his NHL debut on the cutoff night is in both datasets from that night, and in neither before it', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const { getJson } = fakeNhl(g);
    const debut = skaterId('AAA', 17);
    expect((await totalsAt(getJson, '2026-12-04')).skaters.find((s) => s.nhlId === debut)).toBeUndefined();
    expect((await totalsAt(getJson, '2026-12-05')).skaters.find((s) => s.nhlId === debut)?.gamesPlayed).toBe(1);
    // The cutoff night is ready although the debutant is in no earlier totals, and the debutant reconciles.
    const schedule = asGames(g);
    const cut = await chooseCutoff({ games: schedule, states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-05');
    const win = await windowFor(getJson, schedule, pastNights(schedule, '2026-12-06'));
    expect(verdictOf(await totalsAt(getJson, cut.dataThrough), win.state, schedule, cut.dataThrough, '2026-12-05').found).toEqual([]);
  });
  it.each(['skater/realtime', 'skater/faceoffwins', 'goalie/summary', 'skater/summary'])('a night whose %s totals lag the others is not eligible; the cutoff falls back for every dataset', async (lagging) => {
    const g = season({ finalToday: 4, liveToday: 0 });
    g.filter((x) => x.date === '2026-12-05').forEach((x) => { x.lag = [lagging]; });
    const { getJson } = fakeNhl(g);
    const cut = await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-04');
    expect(cut.trail[0]).toMatchObject({ date: '2026-12-05', status: 'feeds-incomplete' });
  });
  it('a lagging per-game faceoff report is not hidden by the report being optional: the night waits', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    const night = g.filter((x) => x.date === '2026-12-05');
    const { getJson } = fakeNhl(g);
    // The per-game faceoff report returns nothing for the night while the season faceoff totals already include it.
    const lagging = (async (url: string) => {
      const u = new URL(url);
      const gameDate = u.searchParams.get('cayenneExp') ?? '';
      return u.pathname.includes('skater/faceoffwins') && u.searchParams.get('isGame') === 'true' && gameDate.includes('2026-12-05') ? { data: [], total: 0 } : getJson(url);
    }) as typeof getJson;
    const cut = await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-05', ready: (n) => nightReadiness(lagging, SEASON, n) });
    expect(night.length).toBeGreaterThan(0);
    expect(cut.dataThrough).toBe('2026-12-04');
    expect(cut.trail[0]).toMatchObject({ date: '2026-12-05', status: 'feeds-incomplete' });
  });
  // S1 (QA of b120972c): the night already published must not be dropped for a correction in flight (the cutoff can never move back), and the reconcile decides on it.
  describe('a correction reaches the season totals before the stored game rows, after the night was published', () => {
    /** Season totals at or after the night carry `delta` extra shots for the first `count` skaters of AAA; the per-game rows do not (the NHL corrected the totals first). */
    const corrected = (getJson: (u: string) => Promise<unknown>, count: number, delta: number) => async (url: string) => {
      const body = (await getJson(url)) as { data: Json[]; total: number };
      const u = new URL(url);
      const upTo = /gameDate<="(\d{4}-\d{2}-\d{2})/.exec(u.searchParams.get('cayenneExp') ?? '')?.[1];
      if (isTotalsUrl(u) && u.pathname.endsWith('skater/summary') && (!upTo || upTo >= '2026-12-05')) {
        const ids = new Set(Array.from({ length: count }, (_, i) => skaterId('AAA', i)));
        return { ...body, data: body.data.map((r) => (ids.has(r.playerId as number) ? { ...r, shots: (r.shots as number) + delta } : r)) };
      }
      return body;
    };
    const pick = (getJson: (u: string) => Promise<unknown>, schedule: Game[], g: FakeGame[], published?: string) =>
      chooseCutoff({ games: schedule, states: statesOf(g), todayEt: '2026-12-06', published, ready: (n) => nightReadiness(getJson as never, SEASON, n) });
    const reconcile = async (getJson: (u: string) => Promise<unknown>, schedule: Game[], cutoff: string) => {
      const win = await windowFor(getJson, schedule, pastNights(schedule, addDays(cutoff, 1)));
      return verdictOf(await totalsAt(getJson, cutoff), win.state, schedule, cutoff, '2026-12-06');
    };

    it('1. the night is eligible and published; 2-4. next refresh the correction is ahead of the rows: the cutoff is kept and reconcile calls it pending', async () => {
      const g = season({ finalToday: 4, liveToday: 0 });
      const schedule = asGames(g);
      const { getJson } = fakeNhl(g);
      // First refresh (todayEt Dec 6, the Dec 6 games not final / not played): Dec 5 is eligible and consistent; this is the published snapshot.
      const first = await pick(getJson, schedule, g);
      expect(first.dataThrough).toBe('2026-12-05');
      expect((await reconcile(getJson, schedule, first.dataThrough)).level).toBe('ok');
      // Next refresh: one player's season total already carries a one-shot correction, his game row does not.
      const ahead = corrected(getJson, 1, 1);
      expect((await nightReadiness(ahead as never, SEASON, evaluateNights(schedule, statesOf(g), '2026-12-06').find((n) => n.date === '2026-12-05')!)).ok).toBe(false);
      // Without the published cutoff the night falls back to Dec 4 (the validator would then refuse the move back); with it, the cutoff is kept.
      expect((await pick(ahead, schedule, g)).dataThrough).toBe('2026-12-04');
      const second = await pick(ahead, schedule, g, first.dataThrough);
      expect(second.dataThrough).toBe('2026-12-05');
      expect(second.trail[0]).toMatchObject({ date: '2026-12-05', status: 'retained' });
      // Every dataset is cut at Dec 5, and the reconcile sees the one-shot difference as a pending correction: not ok, not a block, not escalated.
      const v = await reconcile(ahead, schedule, second.dataThrough);
      expect(v.found).toHaveLength(1);
      expect(v.level).toBe('pending');
      // Once the rows catch up the difference is gone and the night is selected normally.
      const caught = await pick(getJson, schedule, g, first.dataThrough);
      expect(caught.trail[0]).toMatchObject({ status: 'selected' });
    });
    it('the reconcile thresholds still decide: a widespread or large difference on the kept night blocks the publication', async () => {
      const g = season({ finalToday: 4, liveToday: 0 });
      const schedule = asGames(g);
      const { getJson } = fakeNhl(g);
      for (const [count, delta] of [[1, 3], [8, 1]] as const) {
        const ahead = corrected(getJson, count, delta);
        const cut = await pick(ahead, schedule, g, '2026-12-05');
        expect(cut.dataThrough).toBe('2026-12-05');
        const v = await reconcile(ahead, schedule, cut.dataThrough);
        expect(v.found.length).toBeGreaterThan(0);
        // 3+ shots on one player is a block by size; the 8-player case stays under the 25-player limit (pending), the size case must block.
        if (delta >= 3) expect(v.level).toBe('block');
        else expect(v.level).toBe('pending');
      }
    });
    it('only a published night is kept, and only for a totals disagreement: another night, or missing rows, still fall back', async () => {
      const g = season({ finalToday: 4, liveToday: 0 });
      const schedule = asGames(g);
      const { getJson } = fakeNhl(g);
      const ahead = corrected(getJson, 1, 1);
      // Published Dec 4 (older): the Dec 5 totals disagreement is not retained; Dec 4 is selected, unchanged.
      expect((await pick(ahead, schedule, g, '2026-12-04')).dataThrough).toBe('2026-12-04');
      // The published night's rows are missing (not a correction): not kept, the cutoff falls back.
      g.filter((x) => x.date === '2026-12-05').forEach((x) => { x.rows = false; });
      const w = fakeNhl(g);
      expect((await pick(w.getJson, schedule, g, '2026-12-05')).dataThrough).toBe('2026-12-04');
    });
  });
  it('rows the NHL stamps with the end date of an after-midnight game never agree with the schedule: fail closed and fall back', async () => {
    const g = season({ finalToday: 4, liveToday: 0 });
    g.find((x) => x.date === '2026-12-05')!.stamped = '2026-12-06';
    const { getJson } = fakeNhl(g);
    const cut = await chooseCutoff({ games: asGames(g), states: statesOf(g), todayEt: '2026-12-06', ready: (n) => nightReadiness(getJson, SEASON, n) });
    expect(cut.dataThrough).toBe('2026-12-04');
    expect(cut.trail[0]!.detail).toContain('not in the per-game reports yet');
  });
});
