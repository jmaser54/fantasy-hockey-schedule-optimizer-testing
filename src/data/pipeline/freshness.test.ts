import { describe, expect, it } from 'vitest';
import { evaluateFreshness, FRESHNESS_RULES, parseScheduleWeek, pickLastRun, type ScheduleGame } from './freshness.ts';

const g = (id: number, date: string, state: string, startUtc: string): ScheduleGame => ({ id: String(id), date, home: 'AAA', away: 'BBB', state, startUtc });
// Night Dec 5: last start 03:00Z Dec 6 (10 PM ET). Latest plausible end 06:30Z.
const night5 = (state = 'OFF') => [g(1, '2026-12-05', state, '2026-12-06T00:00:00Z'), g(2, '2026-12-05', state, '2026-12-06T03:00:00Z')];
const at = (iso: string) => Date.parse(iso);
const base = { todayEt: '2026-12-06', games: night5(), publishedThrough: '2026-12-04' as string | undefined };

describe('freshness', () => {
  it('fresh: the snapshot ends at the newest completed night', () => {
    const r = evaluateFreshness({ ...base, nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: '2026-12-05' });
    expect(r).toMatchObject({ state: 'fresh', severity: 'ok', latestCompletedNight: '2026-12-05' });
  });
  it('waiting: a newer night still has games in progress (not an incident, even with a stale snapshot behind it)', () => {
    const games = [...night5(), g(3, '2026-12-06', 'LIVE', '2026-12-06T23:00:00Z'), g(4, '2026-12-06', 'OFF', '2026-12-06T20:00:00Z')];
    const r = evaluateFreshness({ ...base, games, nowMs: at('2026-12-07T01:00:00Z'), publishedThrough: '2026-12-05' });
    expect(r).toMatchObject({ state: 'waiting', severity: 'ok', openNights: ['2026-12-06'] });
  });
  it('a night with a game not final is not a completed night, so nothing is due for it', () => {
    const games = night5('OFF').map((x, i) => (i === 1 ? { ...x, state: 'LIVE' } : x));
    const r = evaluateFreshness({ ...base, games: [...games, g(0, '2026-12-04', 'OFF', '2026-12-05T00:00:00Z')], nowMs: at('2026-12-06T03:30:00Z') });
    expect(r).toMatchObject({ state: 'waiting', latestCompletedNight: '2026-12-04' });
  });
  it('feeds-behind: final, statistics not ready: quiet at first, warning, then alert; never blamed on the refresh', () => {
    const readiness = { ok: false as const, reason: '1 of 2 final games are not in the per-game reports yet' };
    const f = (iso: string) => evaluateFreshness({ ...base, readiness, nowMs: at(iso) });
    expect(f('2026-12-06T07:00:00Z')).toMatchObject({ state: 'feeds-behind', severity: 'ok' });
    expect(f('2026-12-06T08:30:00Z')).toMatchObject({ state: 'feeds-behind', severity: 'warn' });
    const late = f('2026-12-06T11:00:00Z');
    expect(late).toMatchObject({ state: 'feeds-behind', severity: 'alert' });
    expect(late.lines[0]).toContain('not in the per-game reports yet');
  });
  it('not-published: ready but no snapshot has it; warns, then alerts after one refresh gap', () => {
    const f = (iso: string) => evaluateFreshness({ ...base, readiness: { ok: true }, nowMs: at(iso), lastRun: { conclusion: 'success', status: 'completed', createdAt: '2026-12-06T02:17:00Z', url: 'u' } });
    expect(f('2026-12-06T08:00:00Z')).toMatchObject({ state: 'not-published', severity: 'ok' });
    expect(f('2026-12-06T10:30:00Z')).toMatchObject({ state: 'not-published', severity: 'warn' });
    expect(f('2026-12-06T14:00:00Z')).toMatchObject({ state: 'not-published', severity: 'alert' });
  });
  it('refresh-failing: ready, and the latest run failed: an alert at once, with the run', () => {
    const r = evaluateFreshness({ ...base, readiness: { ok: true }, nowMs: at('2026-12-06T07:00:00Z'), lastRun: { conclusion: 'failure', status: 'completed', createdAt: '2026-12-06T03:17:00Z', url: 'https://run/1' } });
    expect(r).toMatchObject({ state: 'refresh-failing', severity: 'alert' });
    expect(r.lines[0]).toContain('https://run/1');
    // A run that is still going is not a failure.
    expect(evaluateFreshness({ ...base, readiness: { ok: true }, nowMs: at('2026-12-06T07:00:00Z'), lastRun: { conclusion: null, status: 'in_progress', createdAt: 'x', url: 'u' } }).state).toBe('not-published');
  });
  it('inconsistent: a snapshot past the completed night, a snapshot without a cutoff (a warning, until rollout), or a site that is not the committed snapshot', () => {
    expect(evaluateFreshness({ ...base, nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: '2026-12-06' })).toMatchObject({ state: 'inconsistent', severity: 'alert' });
    expect(evaluateFreshness({ ...base, nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: undefined })).toMatchObject({ state: 'inconsistent', severity: 'warn' }); // until the cutoff is rolled out
    const stale = evaluateFreshness({ ...base, nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: '2026-12-05', deployedSnapshotId: 'A', publishedSnapshotId: 'B' });
    expect(stale).toMatchObject({ state: 'fresh', severity: 'warn' });
    expect(stale.lines.join()).toContain('deployed site serves snapshot A');
  });
  it('a game that ends after midnight keeps its night open: nothing is due until it is final', () => {
    const games = [g(1, '2026-12-08', 'OFF', '2026-12-09T00:00:00Z'), g(2, '2026-12-08', 'LIVE', '2026-12-09T03:00:00Z'), g(3, '2026-12-07', 'OFF', '2026-12-08T00:00:00Z')];
    expect(evaluateFreshness({ games, todayEt: '2026-12-09', nowMs: at('2026-12-09T05:20:00Z'), publishedThrough: '2026-12-07' })).toMatchObject({ state: 'waiting', latestCompletedNight: '2026-12-07' });
  });
  it('parses the NHL schedule week, dropping preseason and games that will not be played', () => {
    const body = { gameWeek: [{ date: '2026-12-05', games: [
      { id: 1, gameType: 2, gameState: 'OFF', startTimeUTC: 'z', homeTeam: { abbrev: 'AAA' }, awayTeam: { abbrev: 'BBB' } },
      { id: 2, gameType: 1, gameState: 'OFF' },
      { id: 3, gameType: 2, gameState: 'FUT', gameScheduleState: 'PPD', homeTeam: { abbrev: 'AAA' }, awayTeam: { abbrev: 'BBB' } },
    ] }] };
    expect(parseScheduleWeek(body)).toEqual([{ id: '1', date: '2026-12-05', home: 'AAA', away: 'BBB', state: 'OFF', startUtc: 'z' }]);
    expect(() => parseScheduleWeek({})).toThrow(/gameWeek/);
  });
  it('a stretch of the schedule with no completed night (a break, the season start) is quiet, not an alert', () => {
    expect(evaluateFreshness({ games: [], todayEt: '2026-12-06', nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: '2026-12-02' })).toMatchObject({ state: 'waiting', severity: 'ok' });
    expect(evaluateFreshness({ games: [g(1, '2026-12-06', 'FUT', '2026-12-06T23:00:00Z')], todayEt: '2026-12-06', nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: undefined })).toMatchObject({ state: 'waiting', severity: 'ok' });
  });
  it('no completed night but the latest refresh run failed: warns instead of staying silent', () => {
    const r = evaluateFreshness({ games: [], todayEt: '2026-12-06', nowMs: at('2026-12-06T09:00:00Z'), publishedThrough: '2026-12-02', lastRun: { status: 'completed', conclusion: 'failure', createdAt: '2026-12-06T08:20:00Z', url: 'u' } });
    expect(r).toMatchObject({ state: 'waiting', severity: 'warn' });
  });
  it('the latest refresh run ignores manual dry runs', () => {
    const run = (title: string, conclusion: string) => ({ title, conclusion, status: 'completed', createdAt: 'x', url: title });
    expect(pickLastRun([run('Refresh NHL data (dry run)', 'failure'), run('Refresh NHL data', 'success'), run('Refresh NHL data', 'failure')])!.url).toBe('Refresh NHL data');
    expect(pickLastRun([run('Refresh NHL data (dry run)', 'success')])).toBeUndefined();
  });
  it('rules: alerts come after warnings', () => {
    expect(FRESHNESS_RULES.feedsAlertMs).toBeGreaterThan(FRESHNESS_RULES.feedsWarnMs);
    expect(FRESHNESS_RULES.publishAlertMs).toBeGreaterThan(FRESHNESS_RULES.publishWarnMs);
  });
});
