import { describe, expect, it } from 'vitest';
import { buildTimelines, isSettled, makeGetJson, MAX_UNAVAILABLE_POLLS, REQUEST_TIMEOUT_MS, parseStates, renderReport, runProbe, type Config, type Deps } from '../scripts/probe-feed-lag.ts';

// A scripted NHL: one game, four phases (scheduled, live, final with totals first, final with rows). The probe sees it only through getJson.
const DATE = '2026-12-06';
const GAME = '2026020500';
const REPORTS_BY_PATH = ['skater/summary', 'skater/scoringpergame', 'skater/timeonice', 'team/powerplay', 'team/summary', 'goalie/summary', 'skater/faceoffwins'];

function world() {
  let polls = 0; // incremented on every api-web state request (one per poll)
  let phase = 0;
  const body = (rows: unknown[]) => ({ data: rows, total: rows.length });
  const getJson = async (url: string): Promise<unknown> => {
    const u = new URL(url);
    if (u.hostname === 'api-web.nhle.com') {
      polls++;
      phase = polls; // state requests come last in a poll, so the next poll's other requests see the new phase
      const state = polls === 1 ? 'FUT' : polls === 2 ? 'LIVE' : 'FINAL';
      return { games: [{ id: Number(GAME), gameType: 2, gameState: state, startTimeUTC: '2026-12-07T03:30:00Z', awayTeam: { abbrev: 'AAA' }, homeTeam: { abbrev: 'BBB' } }] };
    }
    const path = u.pathname.replace('/stats/rest/en/', '');
    const isGame = u.searchParams.get('isGame') === 'true';
    const p = phase; // phase 0 = first poll (state not yet requested)
    if (!isGame) {
      // Season totals: the game is counted from the third poll's totals fetch on (phase >= 2 means two state requests happened).
      const counted = p >= 2 ? 1 : 0;
      if (path === 'goalie/summary') return body([{ playerId: 3, seasonId: 20262027, goalieFullName: 'G One', teamAbbrevs: 'AAA', gamesPlayed: 10 + counted, saves: 200 + 20 * counted, shotsAgainst: 220 + 22 * counted, goalsAgainst: 20 + 2 * counted, timeOnIce: 600 + counted }]);
      return body([
        { playerId: 1, seasonId: 20262027, skaterFullName: 'S One', teamAbbrevs: 'AAA', gamesPlayed: 10 + counted, goals: 5 + counted, assists: 5, points: 10 + counted, shots: 30 + 3 * counted, plusMinus: 0, penaltyMinutes: 0, hits: 4, totalFaceoffWins: 0 },
        { playerId: 2, seasonId: 20262027, skaterFullName: 'S Two', teamAbbrevs: 'BBB', gamesPlayed: 10 + counted, goals: 4, assists: 6 + 2 * counted, points: 10 + 2 * counted, shots: 20 + counted, plusMinus: 0, penaltyMinutes: 0, hits: 4, totalFaceoffWins: 0 },
      ]);
    }
    // Game rows exist only from the fourth poll (phase >= 3).
    if (p < 3 || !REPORTS_BY_PATH.includes(path)) return body([]);
    const base = { gameId: Number(GAME), gameDate: DATE };
    if (path === 'team/powerplay' || path === 'team/summary') return body([{ ...base, teamId: 1, teamAbbrev: 'AAA' }, { ...base, teamId: 2, teamAbbrev: 'BBB' }]);
    if (path === 'goalie/summary') return body([{ ...base, playerId: 3, teamAbbrev: 'AAA', saves: 20, shotsAgainst: 22, goalsAgainst: 2, timeOnIce: 1 }]);
    return body([
      { ...base, playerId: 1, teamAbbrev: 'AAA', goals: 1, assists: 0, points: 1, shots: 3, plusMinus: 0, penaltyMinutes: 0 },
      { ...base, playerId: 2, teamAbbrev: 'BBB', goals: 0, assists: 2, points: 2, shots: 1, plusMinus: 0, penaltyMinutes: 0 },
    ]);
  };
  return getJson;
}

function deps(getJson: Deps['getJson']): Deps & { clock: () => number } {
  let t = Date.parse('2026-12-07T03:00:00Z');
  let n = 0;
  return { getJson: async (u) => (n++, getJson(u)), now: () => t, sleep: async (ms) => void (t += ms), log: () => undefined, requests: () => n, clock: () => t };
}
const CFG: Config = { season: '20262027', date: DATE, intervalMs: 5 * 60_000, durationMs: 120 * 60_000, settleMs: 10 * 60_000, outDir: 'unused' };

describe('feed-lag probe', () => {
  it('records the states, when the totals moved before the rows existed, and when the two agree', async () => {
    const d = deps(world());
    const polls = await runProbe({ ...CFG, settleMs: 0, durationMs: 16 * 60_000 }, d);
    expect(polls).toHaveLength(4);
    const tl = buildTimelines(polls)[0]!;
    expect(tl.matchup).toBe('AAA@BBB');
    expect(tl.baselineState).toBe('FUT');
    // Poll 1 baseline (FUT), poll 2 live: nothing yet. Poll 3 final: totals already moved, rows not yet. Poll 4: rows and totals agree.
    expect(polls[1]!.games[0]!.state).toBe('LIVE');
    expect(polls[1]!.games[0]!.totalsMovedPlayers).toBe(0);
    expect(tl.inProgressLeak).toEqual([]);
    expect(polls[2]!.games[0]!).toMatchObject({ state: 'FINAL', totalsMovedPlayers: 3, movedWithoutRows: 3 });
    expect(tl.firstFinal).toBe(polls[2]!.finishedAt);
    expect(tl.firstTotalsMoved).toBe(polls[2]!.finishedAt);
    expect(tl.firstRows).toBe(polls[3]!.finishedAt);
    expect(tl.totalsAndRowsAgree).toBe(polls[3]!.finishedAt);
    expect(polls[3]!.games[0]).toMatchObject({ comparable: true, compared: 3, matched: 3, totalsAhead: 0, logsAhead: 0, movedWithoutRows: 0 });
  });

  it('reports a game whose totals differ from its rows, and in-progress leakage', async () => {
    const base = world();
    // Same world, but the skater S One's season goals are one too many once the game is counted, and the game is counted while LIVE.
    const getJson: Deps['getJson'] = async (url) => {
      const u = new URL(url);
      const out = (await base(url)) as { data?: Record<string, unknown>[] };
      if (u.searchParams.get('isGame') === 'false' && u.pathname.endsWith('skater/summary') && out.data) {
        const r = out.data.find((x) => x.playerId === 1)!;
        if ((r.gamesPlayed as number) > 10) r.goals = (r.goals as number) + 1;
      }
      return out;
    };
    const polls = await runProbe({ ...CFG, settleMs: 0, durationMs: 16 * 60_000 }, deps(getJson));
    const last = polls.at(-1)!.games[0]!;
    expect(last).toMatchObject({ compared: 3, matched: 2, totalsAhead: 1 });
    expect(last.examples[0]).toContain('S One');
    expect(last.examples[0]).toContain('goals: totals +2 vs game 1');
    expect(renderReport(CFG, polls, buildTimelines(polls))).toContain('totals ahead of rows 1');
  });

  it('stops early once every game has been final and unchanged for the settle time, and reports no games', async () => {
    const d = deps(world());
    const polls = await runProbe(CFG, d);
    expect(polls.length).toBeLessThan(10);
    expect(isSettled(CFG, polls, d.clock())).toBe(true);
    const none = await runProbe(CFG, deps(async (u) => (u.includes('api-web') ? { games: [] } : { data: [], total: 0 })));
    expect(none).toHaveLength(1);
  });

  it('parses both api-web shapes and ignores non-regular-season games', () => {
    const g = (id: number, type: number) => ({ id, gameType: type, gameState: 'OFF', startTimeUTC: 'x', awayTeam: { abbrev: 'A' }, homeTeam: { abbrev: 'H' } });
    expect(parseStates({ games: [g(1, 2), g(2, 3)] }, DATE).map((s) => s.id)).toEqual(['1']);
    expect(parseStates({ gameWeek: [{ date: '2026-12-05', games: [g(9, 2)] }, { date: DATE, games: [g(3, 2)] }] }, DATE).map((s) => s.id)).toEqual(['3']);
    expect(parseStates('nope', DATE)).toEqual([]);
  });

  // ---- Incomplete per-game reports (2026-12-06): a failed report is missing data, never a change.
  const longCfg = { ...CFG, settleMs: 0, durationMs: 26 * 60_000 }; // six polls
  /** The scripted NHL, with one per-game report failing during the given polls (1-based). */
  const failingReport = (report: string, polls: number[]): Deps['getJson'] => {
    const base = world();
    let stateCalls = 0;
    return async (url) => {
      const u = new URL(url);
      if (u.hostname === 'api-web.nhle.com') stateCalls++;
      else if (u.searchParams.get('isGame') === 'true' && u.pathname.endsWith(report) && polls.includes(stateCalls + 1)) throw new Error('HTTP 500');
      return base(url);
    };
  };

  it('keeps the last complete hash and flags the data when a per-game report fails after the game was final', async () => {
    const polls = await runProbe(longCfg, deps(failingReport('team/summary', [5])));
    expect(polls).toHaveLength(6);
    const g = (n: number) => polls[n - 1]!.games[0]!;
    expect(g(4).logHash).not.toBe('');
    expect(g(4).incompleteReports).toEqual([]);
    expect(g(5).incompleteReports).toEqual(['teamSum']);
    expect(g(5).logRows.teamSum).toBeUndefined(); // absent, not zero
    expect(g(5).logHash).toBe(g(4).logHash);
    expect(g(6).logHash).toBe(g(4).logHash);
    const tl = buildTimelines(polls)[0]!;
    expect(tl.rowChangesAfterFinal).toEqual([]);
    expect(tl.rowsStableSince).toBe(polls[3]!.finishedAt); // the stability timer is not reset by the missing data
    expect(tl.incompletePolls).toEqual([{ n: 5, at: polls[4]!.finishedAt, reports: ['teamSum'] }]);
    const report = renderReport(longCfg, polls, [tl]);
    expect(report).toContain('INCOMPLETE per-game data');
    expect(report).toContain('polls 5 (teamSum)');
    expect(polls.map((p) => p.failedReports)).toEqual([[], [], [], [], ['teamSum'], []]);
    expect(report).toContain('Per-game report failures in 1 of 6 polls: poll 5 (teamSum)');
  });

  it('does not invent a change when the first rows arrive in an incomplete poll', async () => {
    const polls = await runProbe(longCfg, deps(failingReport('team/summary', [4])));
    expect(polls[3]!.games[0]!.incompleteReports).toEqual(['teamSum']);
    expect(polls[3]!.games[0]!.logHash).toBe(''); // no complete hash yet
    expect(polls[4]!.games[0]!.logHash).not.toBe('');
    const tl = buildTimelines(polls)[0]!;
    expect(tl.rowChangesAfterFinal).toEqual([]);
    expect(tl.allReportsRows).toBe(polls[4]!.finishedAt); // "all 7 reports" is first seen in a complete poll
  });

  it('never claims "totals moved but no row" or a comparison when the player reports failed, and does not settle on incomplete data', async () => {
    const polls = await runProbe(longCfg, deps(failingReport('skater/summary', [4])));
    const v = polls[3]!.games[0]!;
    expect(v.incompleteReports).toEqual(['summary']);
    expect(v.movedWithoutRows).toBe(0);
    expect(v.compared).toBe(0);
    expect(isSettled({ ...CFG, settleMs: 60_000 }, polls.slice(0, 4), Date.parse(polls[3]!.finishedAt) + 3_600_000)).toBe(false);
  });

  // ---- State endpoint: unavailable is not the same as a confirmed empty schedule.
  it('keeps polling when the game-state endpoints fail on the first polls, and takes the baseline once they answer', async () => {
    const base = world();
    let stateCalls = 0;
    const getJson: Deps['getJson'] = async (url) => {
      if (new URL(url).hostname === 'api-web.nhle.com' && ++stateCalls <= 4) throw new Error('HTTP 503'); // polls 1 and 2: both sources fail
      return base(url);
    };
    const polls = await runProbe({ ...CFG, settleMs: 0, durationMs: 40 * 60_000 }, deps(getJson));
    expect(polls.length).toBeGreaterThanOrEqual(7);
    expect(polls.slice(0, 2).map((p) => [p.stateStatus, p.baselineSet, p.games.length])).toEqual([['unavailable', false, 0], ['unavailable', false, 0]]);
    expect(polls[2]).toMatchObject({ stateStatus: 'ok', baselineSet: true });
    const tl = buildTimelines(polls)[0]!;
    expect(tl.lastView?.comparable).toBe(true);
    expect(tl.totalsAndRowsAgree).not.toBeNull();
    expect(renderReport(CFG, polls, [tl])).toContain('Game-state endpoints unavailable in 2 of');
  });

  it('distinguishes a confirmed empty schedule (both sources answer, no games) from an unavailable one', async () => {
    const empty: Deps['getJson'] = async (u) => (u.includes('/score/') ? { games: [] } : u.includes('/schedule/') ? { gameWeek: [{ date: DATE, games: [] }] } : { data: [], total: 0 });
    const confirmed = await runProbe(CFG, deps(empty));
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]!.stateStatus).toBe('empty');
    expect(renderReport(CFG, confirmed, buildTimelines(confirmed))).toContain('CONFIRMED EMPTY SCHEDULE');

    // One source says "no games", the other fails: that is not a confirmation. The run retries, and gives up only after MAX_UNAVAILABLE_POLLS polls.
    const half: Deps['getJson'] = async (u) => {
      if (u.includes('/schedule/')) throw new Error('HTTP 503');
      return empty(u);
    };
    const unconfirmed = await runProbe({ ...CFG, durationMs: 24 * 3600_000 }, deps(half));
    expect(unconfirmed).toHaveLength(MAX_UNAVAILABLE_POLLS);
    expect(unconfirmed.every((p) => p.stateStatus === 'unavailable')).toBe(true);
    expect(renderReport(CFG, unconfirmed, [])).toContain('schedule UNAVAILABLE');
    // With every report failing and no game known, the report must still say so (not "every poll fetched all seven").
    const allFail = await runProbe({ ...CFG, durationMs: 6 * 60_000 }, deps(async () => { throw new Error('down'); }));
    expect(allFail[0]!.failedReports).toHaveLength(7);
    expect(renderReport(CFG, allFail, [])).toContain('Per-game report failures in 2 of 2 polls');
    expect(renderReport(CFG, allFail, [])).not.toContain('Every poll fetched all seven');

    // An unrecognised answer is also not a confirmation.
    const odd = await runProbe({ ...CFG, durationMs: 24 * 3600_000 }, deps(async (u) => (u.includes('api-web') ? { surprise: true } : { data: [], total: 0 })));
    expect(odd[0]!.stateStatus).toBe('unavailable');
    expect(odd[0]!.errors.join(' ')).toContain('response not recognised');
  });

  // ---- Request timeout (probe-owned getter; the pipeline functions only receive it as an argument).
  it('gives every request a 30 s timeout signal by default, aborts a hung request and its body read, and retries', async () => {
    const seen: AbortSignal[] = [];
    const ok = makeGetJson({ fetch: async (_u, init) => (seen.push(init.signal), { ok: true, status: 200, json: async () => ({ fine: true }) }), sleep: async () => undefined });
    expect(await ok('https://x/a')).toEqual({ fine: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.aborted).toBe(false);
    expect(REQUEST_TIMEOUT_MS).toBe(30_000);

    let hung = 0;
    const hangs = makeGetJson({ timeoutMs: 15, sleep: async () => undefined, onRequest: () => void hung++, fetch: (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) });
    await expect(hangs('https://x/b')).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(hung).toBe(3);

    // The signal stays attached while the body is read, so a body that never finishes is also cut off.
    const slowBody = makeGetJson({ timeoutMs: 15, attempts: 1, sleep: async () => undefined, fetch: async (_u, init) => ({ ok: true, status: 200, json: () => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) }) });
    await expect(slowBody('https://x/c')).rejects.toMatchObject({ name: 'TimeoutError' });

    const bad = makeGetJson({ attempts: 2, sleep: async () => undefined, fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
    await expect(bad('https://x/d')).rejects.toThrow('HTTP 503');
  });
});
