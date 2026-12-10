import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import {
  availableBases, customWindow, CUSTOM_DAYS_DEFAULT, defaultBasis, effectiveBasis, parseCustomDays, rateSampleFor, RATE_BASES, sampleFromGameLog, seasonAvailable,
  type RateSelection, type RateSources,
} from './productionRate.ts';
import { projectedImpact, remainingFrom, remainingGameDates, type ImpactPlayer } from './tradeImpact.ts';

// A skater game: values follow GAMELOG_SKATER_VALUES (g, a, ppp, ppg, shg, shp, sog, hit, blk, pim, pm, gwg, fow, fol, toi).
const game = (date: string, v: Partial<Record<'g' | 'a' | 'sog' | 'toi', number | null>> = {}, status: 'p' | 'm' = 'p'): GameLogRow =>
  status === 'm' ? [date, 'BOS', 1, 'EDM', 'm'] : [date, 'BOS', 1, 'EDM', 'p', v.g ?? 0, v.a ?? 0, 0, 0, 0, 0, 'sog' in v ? (v.sog as number | null) : 0, 1, 1, 0, 0, 0, 0, 0, v.toi ?? 1200];
const log = (nhlId: number, games: GameLogRow[], kind: 'S' | 'G' = 'S'): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-12-05', nhlId, kind, games });
const rater = (season: string, gamesThrough: string | null, skaters: PlayerRaterFile['skaters']): PlayerRaterFile =>
  ({ version: 2, season, generatedAt: 'x', gamesThrough, statsFetchedAt: 'x', periods: {}, skaters, goalies: {}, goalieNames: {} }) as unknown as PlayerRaterFile;
// A Player Rater `s` row: gp, g, a, pts, ppp, shp, sog, hit, blk, pim, pm, gwg, toi, fow, fol, ... (see skaterFromRow); only gp / g / a matter here.
const sRow = (gp: number, g: number, a: number) => [gp, g, a, g + a, 0, 0, 100, 10, 10, 4, 3, 1, 60000, 0, 0, 0, 0, 0] as never;

const current = rater('20262027', '2026-12-05', { 'nhl-1': { pos: 'F', s: sRow(20, 10, 20) } });
const last = rater('20252026', null, { 'nhl-1': { pos: 'F', s: sRow(80, 40, 50) }, 'nhl-9': { pos: 'F', s: sRow(60, 6, 12) } });

describe('production bases', () => {
  it('are Season, Last season, Last X days and Custom range, in that order', () => {
    expect(RATE_BASES.map((b) => b.label)).toEqual(['Season', 'Last season', 'Last X days', 'Custom range']);
  });
  it('current-season data present: all four are offered and the default is Season; before it, only Last Season, which is the default', () => {
    expect(seasonAvailable(current)).toBe(true);
    expect(availableBases(true)).toEqual(['season', 'last-season', 'days', 'range']);
    expect(defaultBasis(true)).toBe('season');
    expect(seasonAvailable(rater('20262027', null, {}))).toBe(false);
    expect(seasonAvailable(undefined)).toBe(false);
    expect(availableBases(false)).toEqual(['last-season']);
    expect(defaultBasis(false)).toBe('last-season');
  });
  it('a choice is used when offered; Last Season stays selectable during the season, and nothing switches by sample size', () => {
    expect(effectiveBasis(null, true)).toBe('season');
    expect(effectiveBasis('last-season', true)).toBe('last-season');
    expect(effectiveBasis('days', true)).toBe('days');
    // before the season Season and Custom are not available: the default applies (the choice itself is left alone by the caller)
    expect(effectiveBasis('season', false)).toBe('last-season');
    expect(effectiveBasis('days', false)).toBe('last-season');
    expect(effectiveBasis(null, false)).toBe('last-season');
  });
});

describe('Last X days', () => {
  it('accepts whole numbers 1 to 365 only', () => {
    expect(CUSTOM_DAYS_DEFAULT).toBe(30);
    for (const ok of ['1', '30', '365', ' 7 ', '007', 14]) expect(parseCustomDays(ok)).not.toBeNull();
    for (const bad of ['', '0', '366', '-5', '1.5', '1e2', 'abc', '30 days', '400']) expect(parseCustomDays(bad)).toBeNull();
    expect(parseCustomDays('365')).toBe(365);
  });
  it('the window ends on the snapshot anchor and includes it: 1 day is the anchor alone', () => {
    expect(customWindow('2026-12-05', 1)).toEqual({ from: '2026-12-05', to: '2026-12-05' });
    expect(customWindow('2026-12-05', 7)).toEqual({ from: '2026-11-29', to: '2026-12-05' });
    expect(customWindow('2026-12-05', 30)).toEqual({ from: '2026-11-06', to: '2026-12-05' });
    expect(customWindow('2026-03-02', 3)).toEqual({ from: '2026-02-28', to: '2026-03-02' }); // across a month end
    expect(customWindow('2026-12-05', 365).from).toBe('2025-12-06');
  });
  it('is the same window as the published 30 / 15 / 7 day periods (PR30, PR15, PR7)', () => {
    const real = JSON.parse(readFileSync('public/data/player-rater.json', 'utf8')) as { gamesThrough: string; periods: Record<string, { from: string; to: string }> };
    for (const [key, days] of [['d30', 30], ['d15', 15], ['d7', 7]] as const) expect(customWindow(real.gamesThrough, days)).toEqual(real.periods[key]);
  });
});

describe('a game-log window', () => {
  const games = [game('2026-11-04', { g: 1 }), game('2026-11-05', { g: 3, a: 1 }), game('2026-11-08', {}, 'm'), game('2026-11-10', { g: 0, a: 2, sog: 4 }), game('2026-11-12', { g: 1 })];
  it('counts only played games inside the window, both boundaries inclusive', () => {
    const s = sampleFromGameLog(log(1, games), '2026-11-05', '2026-11-10')!;
    expect(s.games).toBe(2); // 11-05 and 11-10; the missed 11-08 game is not a game played
    expect(s.c).toMatchObject({ g: 3, a: 3, sog: 4 });
    expect(sampleFromGameLog(log(1, games), '2026-11-04', '2026-11-04')!.games).toBe(1); // one day
    expect(sampleFromGameLog(log(1, games), '2026-11-12', '2026-11-12')!.c.g).toBe(1);
    expect(sampleFromGameLog(log(1, games), '2026-11-06', '2026-11-09')).toBeUndefined(); // only the missed game: no games
  });
  it('hat tricks are the games with three or more goals; a missing value makes that component null, never zero', () => {
    expect(sampleFromGameLog(log(1, games), '2026-11-01', '2026-11-30')!.c.hat).toBe(1);
    const withNull = sampleFromGameLog(log(1, [game('2026-11-04', { g: 1 }), game('2026-11-05', { sog: null })]), '2026-11-01', '2026-11-30')!;
    expect(withNull.c.sog).toBeNull();
    expect(withNull.c.g).toBe(1);
  });
  it('a goalie log or no log has no sample', () => {
    expect(sampleFromGameLog(log(1, games, 'G'), '2026-11-01', '2026-11-30')).toBeUndefined();
    expect(sampleFromGameLog(undefined, '2026-11-01', '2026-11-30')).toBeUndefined();
  });
});

describe('the rate under each basis', () => {
  const games = [game('2026-11-20', { g: 2, a: 0 }), game('2026-11-25', { g: 0, a: 1 }), game('2026-12-05', { g: 1, a: 1 })];
  const src: RateSources = { current, last, gameLog: (id) => (id === 1 ? log(1, games) : undefined) };
  const sel = (basis: RateSelection['basis'], customDays = 30): RateSelection => ({ basis, customDays, from: '2026-11-01', to: '2026-12-05' });
  it('Season = current-season total / current-season GP; Last Season = previous-season total / previous-season GP', () => {
    const s = rateSampleFor(sel('season'), src, 1)!;
    expect([s.games, s.c.g, s.c.a]).toEqual([20, 10, 20]);
    const l = rateSampleFor(sel('last-season'), src, 1)!;
    expect([l.games, l.c.g, l.c.a]).toEqual([80, 40, 50]);
    expect(l.c.g! / l.games).toBe(0.5);
  });
  it('Custom = the window\'s total / the games played in it, anchored on the snapshot, not on today', () => {
    const c = rateSampleFor(sel('days', 30), src, 1)!; // 11-06..12-05: all three games
    expect([c.games, c.c.g, c.c.a]).toEqual([3, 3, 2]);
    const c7 = rateSampleFor(sel('days', 7), src, 1)!; // 11-29..12-05: the last game only
    expect([c7.games, c7.c.g, c7.c.a]).toEqual([1, 1, 1]);
    const c1 = rateSampleFor(sel('days', 1), src, 1)!; // the anchor night alone
    expect(c1.games).toBe(1);
    expect(rateSampleFor(sel('days', 30), { ...src, current: rater('20262027', '2026-11-26', current.skaters) }, 1)!.games).toBe(2); // a different anchor moves the window: 10-28..11-26
  });
  it('Custom range = the exact inclusive From and To dates; an unusable range has no rate', () => {
    const range = (from: string, to: string): RateSelection => ({ basis: 'range', customDays: 30, from, to });
    const r = rateSampleFor(range('2026-11-25', '2026-12-05'), src, 1)!; // both end dates are games
    expect([r.games, r.c.g, r.c.a]).toEqual([2, 1, 2]);
    expect(rateSampleFor(range('2026-11-26', '2026-12-04'), src, 1)).toBeUndefined(); // no game inside
    expect(rateSampleFor(range('2026-12-05', '2026-12-05'), src, 1)!.games).toBe(1); // one night
    expect(rateSampleFor(range('2026-12-06', '2026-12-06'), src, 1)).toBeUndefined(); // after the latest complete night
    expect(rateSampleFor(range('2026-12-05', '2026-11-25'), src, 1)).toBeUndefined(); // From after To
    expect(rateSampleFor({ basis: 'range', customDays: 30 }, src, 1)).toBeUndefined(); // dates not entered yet
  });
  it('zero qualifying games is no rate, with no fallback to Season or Last Season', () => {
    const noWindow: RateSources = { ...src, gameLog: () => log(1, [game('2026-10-01', { g: 5 })]) };
    expect(rateSampleFor(sel('days', 30), noWindow, 1)).toBeUndefined(); // he has a Season and a Last Season rate, but none here
    expect(rateSampleFor(sel('season'), noWindow, 1)).toBeDefined();
    expect(rateSampleFor(sel('days', 30), { ...src, gameLog: () => undefined }, 1)).toBeUndefined(); // no log loaded / no file
    expect(rateSampleFor(sel('season'), src, 9)).toBeUndefined(); // not in the current season
    expect(rateSampleFor(sel('last-season'), src, 9)!.games).toBe(60); // but played last season
    expect(rateSampleFor(sel('last-season'), { ...src, last: undefined }, 1)).toBeUndefined(); // no Last Season file
    expect(rateSampleFor(sel('days', 30), { ...src, current: rater('20262027', null, {}) }, 1)).toBeUndefined(); // no anchor yet
    expect(rateSampleFor(sel('season'), src, undefined)).toBeUndefined();
  });
  it('the Custom day count is untouched by choosing another basis (it is part of the selection, not of the basis)', () => {
    let choice = { basis: 'days' as RateSelection['basis'], customDays: 45 };
    choice = { ...choice, basis: 'season' };
    choice = { ...choice, basis: 'last-season' };
    choice = { ...choice, basis: 'days' };
    expect(choice.customDays).toBe(45);
    expect(rateSampleFor(choice, src, 1)!.games).toBe(3);
  });
  it('one read serves both sides: the same basis gives incoming and outgoing players the same kind of rate', () => {
    const both: RateSources = { current, last, gameLog: (id) => log(id, id === 1 ? games : [game('2026-12-01', { g: 1, a: 3 })]) };
    for (const basis of ['season', 'last-season', 'days', 'range'] as const) {
      const a = rateSampleFor(sel(basis), both, 1), b = rateSampleFor(sel(basis), both, 9);
      const mk = (id: string, s: typeof a): ImpactPlayer => ({ id, name: id, defenseman: false, scheduled: 2, rate: s });
      const p = projectedImpact([mk('in', b)], [mk('out', a)], ['g']).rows[0]!;
      if (basis === 'season') expect(p.incoming).toBeNull(); // nhl-9 has no current-season row: n/a, not a borrowed rate
      else expect(p.incoming).not.toBeNull();
      expect(p.outLines[0]!.rate).toBe(a!.c.g! / a!.games);
    }
  });
});

describe('remaining games are independent of the rate basis', () => {
  const rate = rateSampleFor({ basis: 'days', customDays: 30 }, { current, gameLog: () => log(1, [game('2026-11-20', { g: 2 }), game('2026-12-01', { g: 1 })]) }, 1)!; // 1.5 goals per game
  const period = ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  const from = (today: string) => remainingFrom(today, '2026-12-05');
  const proj = (today: string) => projectedImpact([{ id: 'p', name: 'p', defenseman: false, scheduled: remainingGameDates(period, from(today)).length, rate }], [], ['g']).rows[0]!.incoming;
  it('a period already under way counts only the games left: games that built the rate are never projected again', () => {
    expect(remainingGameDates(period, from('2026-12-06')).length).toBe(3); // 12-06..12-08
    expect(proj('2026-12-06')).toBeCloseTo(1.5 * 3, 10);
  });
  it('an entirely future period counts all its games; an entirely past one counts none', () => {
    expect(remainingGameDates(['2026-12-10', '2026-12-11'], from('2026-12-06')).length).toBe(2);
    expect(remainingGameDates(['2026-11-01', '2026-11-02'], from('2026-12-06')).length).toBe(0);
  });
  it('the snapshot can be ahead of the device date: the day after the latest complete night is the first counted', () => {
    expect(remainingFrom('2026-12-03', '2026-12-05')).toBe('2026-12-06');
    expect(proj('2026-12-03')).toBeCloseTo(1.5 * 3, 10);
  });
});

describe('Custom against the published Player Rater windows (real data)', () => {
  it('a 30-day Custom window from a real game log equals the Player Rater d30 row (games, goals, assists)', () => {
    const real = JSON.parse(readFileSync('public/data/player-rater.json', 'utf8')) as PlayerRaterFile;
    let checked = 0;
    for (const id of [8470613, 8478402, 8477934, 8479318]) {
      const e = real.skaters[`nhl-${id}`];
      const f = (() => { try { return JSON.parse(readFileSync(`public/data/gamelogs/${id}.json`, 'utf8')) as GameLogFile; } catch { return undefined; } })();
      if (!e?.d30 || !f) continue;
      const w = customWindow(real.gamesThrough!, 30);
      const s = sampleFromGameLog(f, w.from, w.to)!;
      expect([s.games, s.c.g, s.c.a]).toEqual([e.d30[0], e.d30[1], e.d30[2]]);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });
});
