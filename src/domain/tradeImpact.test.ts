import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import { appearanceShare, formatDelta, formatValue, perGameValue, projectedGames, projectedImpact, rateSample, RATE_WINDOWS, remainingFrom, remainingGameDates, type ImpactPlayer, type Sample } from './tradeImpact.ts';

const ALL_S = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'gwg', 'hat', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'fol', 'atoi'];
const ALL_G = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'];

// A skater sample: only the components a test cares about.
const skaterSample = (games: number, c: Record<string, number | null>): Sample => ({ games, c });
const player = (id: string, scheduled: number, season: Sample | undefined, extra: Partial<ImpactPlayer> = {}): ImpactPlayer => ({
  id, name: id, kind: 'S', defenseman: false, scheduled, share: 1, rate: season, ...extra,
});
const goalie = (id: string, scheduled: number, share: number | null, season: Sample | undefined, extra: Partial<ImpactPlayer> = {}): ImpactPlayer => ({
  id, name: id, kind: 'G', defenseman: false, scheduled, share, rate: season, ...extra,
});
const row = (r: ReturnType<typeof projectedImpact>['skater'], id: string) => r.find((x) => x.id === id)!;

// The spec's example: McDavid 1.5 A/G over 3 games, Hughes 1.3 A/G over 4 games.
const mcdavid = (games: number) => player('mcdavid', games, skaterSample(20, { g: 12, a: 30, ppp: 14, ppg: 5, shg: 0, shp: 0, sog: 80, hit: 10, blk: 8, pim: 6, pm: 9, gwg: 2, fow: 200, fol: 180, toi: 20 * 1250, hat: 1 }));
const hughes = (games: number) => player('hughes', games, skaterSample(20, { g: 10, a: 26, ppp: 8, ppg: 3, shg: 1, shp: 1, sog: 60, hit: 14, blk: 12, pim: 10, pm: 4, gwg: 1, fow: 0, fol: 0, toi: 20 * 1150, hat: 0 }));

describe('projected production: rate x scheduled games', () => {
  it('the spec example: 1.5 A/G x 3 games = 4.5 against 1.3 A/G x 4 games = 5.2, a gain of 0.7', () => {
    const p = projectedImpact([hughes(4)], [mcdavid(3)], ['a'], []);
    const a = row(p.skater, 'a');
    expect(a.out).toBeCloseTo(4.5, 10);
    expect(a.incoming).toBeCloseTo(5.2, 10);
    expect(a.net).toBeCloseTo(0.7, 10);
    expect(formatDelta('a', a.net!, false, 'total')).toEqual({ text: '+0.7', tone: 'good' });
  });
  it('a lower per-game rate can win on schedule, and the same players flip with different periods (different game counts)', () => {
    const win = projectedImpact([hughes(4)], [mcdavid(3)], ['a'], []).skater[0]!;
    const lose = projectedImpact([hughes(2)], [mcdavid(4)], ['a'], []).skater[0]!;
    expect(win.net!).toBeGreaterThan(0);
    expect(lose.out).toBeCloseTo(6, 10);
    expect(lose.incoming).toBeCloseTo(2.6, 10);
    expect(lose.net).toBeCloseTo(-3.4, 10);
    expect(formatDelta('a', lose.net!, false, 'total')).toEqual({ text: '−3.4', tone: 'bad' });
  });
  it('positive and negative impacts by category, with fewer-is-better categories reversed (FOL)', () => {
    const p = projectedImpact([hughes(3)], [mcdavid(3)], ALL_S, []);
    const tone = (id: string) => formatDelta(id, row(p.skater, id).net!, row(p.skater, id).lower, 'total').tone;
    expect(row(p.skater, 'g').net).toBeCloseTo(-0.3, 10);
    expect(tone('a')).toBe('bad');
    expect(tone('hit')).toBe('good');
    expect(row(p.skater, 'fol').lower).toBe(true);
    expect(row(p.skater, 'fol').net).toBeCloseTo(-27, 10); // 180/20*3 = 27 faceoffs lost removed, 0 added
    expect(tone('fol')).toBe('good'); // fewer faceoffs lost is favorable
    expect(row(p.skater, 'fow').net).toBeCloseTo(-30, 10);
    expect(tone('fow')).toBe('bad');
  });
  it('every skater category is projected from its parts; derived ones follow the normalizer definitions', () => {
    const p = projectedImpact([hughes(4)], [], ALL_S, []).skater;
    expect(p.map((r) => r.id)).toEqual(ALL_S);
    const inc = (id: string) => row(p, id).incoming!;
    expect(inc('pts')).toBeCloseTo((36 / 20) * 4, 10);
    expect(inc('ppa')).toBeCloseTo(((8 - 3) / 20) * 4, 10);
    expect(inc('sha')).toBeCloseTo(0, 10);
    expect(inc('stpg')).toBeCloseTo(((3 + 1) / 20) * 4, 10);
    expect(inc('stpa')).toBeCloseTo(((5 + 0) / 20) * 4, 10);
    expect(inc('stp')).toBeCloseTo(((8 + 1) / 20) * 4, 10);
    expect(inc('def')).toBe(0); // a forward
    expect(row(p, 'atoi').incoming).toBeNull(); // an average has no projected total
  });
  it('DEF counts only a defenseman\'s points; several players on a side are summed', () => {
    const d = player('d', 3, skaterSample(10, { g: 2, a: 8 }), { defenseman: true });
    const f = player('f', 3, skaterSample(10, { g: 5, a: 5 }));
    const p = projectedImpact([d, f], [], ['def', 'pts'], []).skater;
    expect(row(p, 'def').incoming).toBeCloseTo(3, 10); // d: 10/10 x 3
    expect(row(p, 'pts').incoming).toBeCloseTo(6, 10); // 3 + 3
  });
  it('a pure add (nothing dropped) is the incoming production against zero', () => {
    const p = projectedImpact([hughes(3)], [], ['a'], []).skater[0]!;
    expect(p.out).toBe(0);
    expect(p.net).toBeCloseTo(3.9, 10);
  });
});

describe('percentage and ratio categories', () => {
  // 20 GP, 500 SA, 455 SV (.910), 45 GA over 20 x 3600 s: GAA 2.25
  const starter = (games: number, share = 1) => goalie('starter', games, share, { games: 20, c: { gs: 20, w: 12, l: 6, otl: 2, sv: 455, sa: 500, ga: 45, toi: 72000, so: 2 } });
  // 10 GP, 300 SA, 261 SV (.870), 39 GA over 10 x 3600 s: GAA 3.90
  const backup = (games: number, share = 1) => goalie('backup', games, share, { games: 10, c: { gs: 10, w: 3, l: 6, otl: 1, sv: 261, sa: 300, ga: 39, toi: 36000, so: 0 } });
  it('SV% and GAA come from projected components, not a percentage times games', () => {
    const p = projectedImpact([starter(3)], [backup(3)], [], ALL_G).goalie;
    const sv = row(p, 'svpct'), gaa = row(p, 'gaa');
    expect(sv.out).toBeCloseTo(0.87, 10);
    expect(sv.incoming).toBeCloseTo(0.91, 10);
    expect(sv.net).toBeCloseTo(0.04, 10);
    expect(gaa.out).toBeCloseTo(3.9, 10);
    expect(gaa.incoming).toBeCloseTo(2.25, 10);
    expect(gaa.net).toBeCloseTo(-1.65, 10);
    expect(sv.inDen).toBeCloseTo((500 / 20) * 3, 10); // projected shots against
    expect(gaa.inDen).toBeCloseTo(3, 10); // projected 60-minute games
    expect(formatDelta('gaa', gaa.net!, true, 'total').tone).toBe('good'); // a lower GAA is favorable
    expect(formatDelta('svpct', sv.net!, false, 'total')).toEqual({ text: '+.040', tone: 'good' });
  });
  it('two goalies on one side are combined by their components (weighted), not averaged', () => {
    const both = projectedImpact([starter(2), backup(6)], [], [], ['svpct']).goalie[0]!;
    const saves = (455 / 20) * 2 + (261 / 10) * 6, shots = (500 / 20) * 2 + (300 / 10) * 6;
    expect(both.incoming).toBeCloseTo(saves / shots, 10);
    expect(both.incoming).not.toBeCloseTo((0.91 + 0.87) / 2, 3);
  });
  it('counting goalie categories scale with expected starts: scheduled games x the share of team games he appears in', () => {
    const half = projectedImpact([starter(4, 0.5)], [], [], ['w', 'sv', 'ga', 'so', 'gs']).goalie;
    expect(projectedGames(starter(4, 0.5))).toBe(2);
    expect(row(half, 'w').incoming).toBeCloseTo((12 / 20) * 2, 10);
    expect(row(half, 'sv').incoming).toBeCloseTo((455 / 20) * 2, 10);
    expect(row(half, 'ga').lower).toBe(true);
    expect(row(half, 'gs').incoming).toBeCloseTo(2, 10);
  });
  it('a ratio with nobody on one side has no comparison (never 0 or a made-up rate)', () => {
    const p = projectedImpact([starter(3)], [], [], ['svpct', 'gaa', 'w']).goalie;
    expect(row(p, 'svpct').out).toBeNull();
    expect(row(p, 'svpct').net).toBeNull();
    expect(row(p, 'svpct').incoming).toBeCloseTo(0.91, 10);
    expect(row(p, 'w').out).toBe(0);
  });
  it('SV% and GAA per game are the ratios themselves; an empty denominator is unavailable', () => {
    expect(perGameValue('G', 'svpct', starter(3).rate, false)).toBeCloseTo(0.91, 10);
    expect(perGameValue('G', 'gaa', starter(3).rate, false)).toBeCloseTo(2.25, 10);
    expect(perGameValue('G', 'svpct', { games: 1, c: { sv: 0, sa: 0 } }, false)).toBeNull();
    expect(perGameValue('G', 'gaa', { games: 1, c: { ga: 0, toi: 0 } }, false)).toBeNull();
  });
});

describe('skaters and goalies together', () => {
  const g = goalie('g1', 3, 1, { games: 10, c: { gs: 10, w: 5, l: 4, otl: 1, sv: 250, sa: 280, ga: 30, toi: 36000, so: 1 } });
  it('skater rows appear only when a skater is involved and goalie rows only when a goalie is', () => {
    expect(projectedImpact([hughes(3)], [mcdavid(3)], ['g'], ['w'])).toMatchObject({ goalie: [] });
    expect(projectedImpact([g], [], ['g'], ['w']).skater).toEqual([]);
    const mixed = projectedImpact([g], [mcdavid(3)], ['g', 'a'], ['w', 'svpct']);
    expect(mixed.skater.map((r) => r.id)).toEqual(['g', 'a']);
    expect(mixed.goalie.map((r) => r.id)).toEqual(['w', 'svpct']);
    expect(row(mixed.skater, 'g').incoming).toBe(0); // the incoming side has no skater
    expect(row(mixed.goalie, 'w').out).toBe(0);
  });
  it('categories follow League Settings order and skip unknown ids; a skater category id never applies to a goalie', () => {
    expect(projectedImpact([hughes(3)], [], ['hit', 'g', 'nope'], ['w']).skater.map((r) => r.id)).toEqual(['hit', 'g']);
    expect(projectedImpact([g], [], ['g'], ['w']).goalie.map((r) => r.id)).toEqual(['w']);
  });
});

describe('missing or unavailable data', () => {
  it('a player with no season data makes that side unavailable and names the player', () => {
    const p = projectedImpact([player('rookie', 3, undefined)], [mcdavid(3)], ['a'], []).skater[0]!;
    expect(p.incoming).toBeNull();
    expect(p.net).toBeNull();
    expect(p.missing).toEqual(['rookie']);
    expect(p.out).toBeCloseTo(4.5, 10); // the other side still stands
  });
  it('only the categories whose parts are missing are unavailable (a null HAT tally does not hide goals)', () => {
    const noHat = player('x', 3, skaterSample(10, { g: 5, a: 5, hat: null }));
    const p = projectedImpact([noHat], [], ['g', 'hat'], []).skater;
    expect(row(p, 'g').incoming).toBeCloseTo(1.5, 10);
    expect(row(p, 'hat').incoming).toBeNull();
    expect(row(p, 'hat').missing).toEqual(['x']);
  });
  it('a goalie with an unknown appearance share, or a player with zero games, has no projection', () => {
    expect(projectedGames(goalie('g', 4, null, undefined))).toBeNull();
    expect(projectedImpact([goalie('g', 4, null, { games: 10, c: { w: 5 } })], [], [], ['w']).goalie[0]!.incoming).toBeNull();
    expect(projectedImpact([player('z', 3, skaterSample(0, { g: 0 }))], [], ['g'], []).skater[0]!.incoming).toBeNull();
  });
  it('a period with no scheduled games projects zero for counting categories', () => {
    expect(projectedImpact([hughes(0)], [mcdavid(4)], ['a'], []).skater[0]!.net).toBeCloseTo(-6, 10);
  });
  it('rateSample reads the chosen calendar-day window row of the Player Rater file; a player with no games in it has no rate (not zero)', () => {
    const file = {
      skaters: { 'nhl-1': { pos: 'F', s: [20, 12, 30, 42, 14, 0, 80, 10, 8, 6, 9, 200, 25000, 5, 0, 2, 180, 1], d7: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], d15: [4, 3, 5, 8, 2, 0, 12, 1, 1, 0, 1, 20, 4800, 1, 0, 0, 18, 0] } },
      goalies: { 'nhl-2': { s: [10, 9, 5, 250, 280, 30, 36000, 1, 4, 1] } },
    } as unknown as PlayerRaterFile;
    const s = rateSample(file, 1, 'S', 's')!;
    expect(s.games).toBe(20);
    expect(s.c).toMatchObject({ g: 12, a: 30, ppp: 14, ppg: 5, hat: 1, toi: 25000, fol: 180 });
    expect(rateSample(file, 1, 'S', 'd15')!.games).toBe(4);
    expect(rateSample(file, 1, 'S', 'd15')!.c.a).toBe(5);
    expect(rateSample(file, 1, 'S', 'd7')).toBeUndefined(); // row present, no games
    expect(rateSample(file, 1, 'S', 'd30')).toBeUndefined(); // no row
    const g = rateSample(file, 2, 'G', 's')!;
    expect(g.c).toMatchObject({ gs: 9, w: 5, sv: 250, sa: 280, ga: 30, toi: 36000, so: 1, l: 4, otl: 1 });
    expect(rateSample(file, 2, 'G', 'd7')).toBeUndefined();
    expect(rateSample(file, 3, 'S', 's')).toBeUndefined();
    expect(rateSample(undefined, 1, 'S', 's')).toBeUndefined();
    expect(rateSample(file, undefined, 'S', 's')).toBeUndefined();
    expect(RATE_WINDOWS.map((w) => w.label)).toEqual(['7D', '15D', '30D', 'Season']);
  });
});

describe('rate window', () => {
  const win = (w: Sample | undefined) => ({ ...mcdavid(3), rate: w });
  it('the window changes the production but never the games it is multiplied by', () => {
    const season = mcdavid(3);
    const d7 = win(skaterSample(5, { a: 10 })); // 2 A/G over the last 7 days
    expect(projectedGames(season)).toBe(3);
    expect(projectedGames(d7)).toBe(3);
    expect(projectedImpact([season], [], ['a'], []).skater[0]!.incoming).toBeCloseTo(4.5, 10);
    expect(projectedImpact([d7], [], ['a'], []).skater[0]!.incoming).toBeCloseTo(6, 10);
  });
  it('a player with no games in the window is unavailable and named, never zero or a substituted season rate', () => {
    const r = projectedImpact([win(undefined)], [hughes(4)], ['a'], []);
    expect(r.skater[0]!.incoming).toBeNull();
    expect(r.skater[0]!.net).toBeNull();
    expect(r.skater[0]!.missing).toEqual(['mcdavid']);
    expect(r.noRate).toEqual(['mcdavid']);
    expect(r.skater[0]!.out).toBeCloseTo((26 / 20) * 4, 10);
  });
  it('several players on a side are summed, each at their own rate x their own remaining games', () => {
    const both = projectedImpact([mcdavid(3), hughes(2), win(skaterSample(5, { a: 10 }))].map((p, i) => ({ ...p, id: `p${i}` })), [], ['a'], []).skater[0]!;
    expect(both.incoming).toBeCloseTo(1.5 * 3 + 1.3 * 2 + 2 * 3, 10);
  });
  it('the single-player basis shows rate and games; it is hidden with several players', () => {
    const one = projectedImpact([mcdavid(3)], [], ['a'], []).skater[0]!;
    expect(one.inBasis).toBeDefined();
    const two = projectedImpact([mcdavid(3), { ...hughes(2) }], [], ['a'], []).skater[0]!;
    expect(two.inBasis).toBeUndefined();
  });
});

describe('goalie appearance share', () => {
  const g = (day: number, status: 'p' | 'm' | 'u'): GameLogRow => [`2026-10-${String(day).padStart(2, '0')}`, 'BBB', 1, 'AAA', status, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const log: GameLogFile = { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-11-05', nhlId: 1, kind: 'G', games: [g(1, 'p'), g(2, 'm'), g(3, 'p'), g(4, 'm')] };
  it('is appearances divided by all team games in the log, and null without a log or games', () => {
    expect(appearanceShare(log)).toBe(0.5);
    expect(appearanceShare({ ...log, games: [] })).toBeNull();
    expect(appearanceShare(undefined)).toBeNull();
  });
  it('ATOI is compared per game (seconds) and never projected', () => {
    expect(perGameValue('S', 'atoi', mcdavid(3).rate, false)).toBeCloseTo(1250, 10);
    expect(formatDelta('atoi', -100, false, 'rate').text).toBe('−1:40');
  });
});


describe('formatting', () => {
  it('values: per-game rates 2 decimals, totals 1, ratios in their own format, ATOI m:ss, +/- signed', () => {
    expect(formatValue('a', 1.5, 'rate')).toBe('1.50');
    expect(formatValue('a', 4.5, 'total')).toBe('4.5');
    expect(formatValue('svpct', 0.9101, 'rate')).toBe('.910');
    expect(formatValue('gaa', 2.254, 'rate')).toBe('2.25');
    expect(formatValue('atoi', 1250, 'rate')).toBe('20:50');
    expect(formatValue('pm', 2.25, 'total')).toBe('+2.3');
    expect(formatValue('pm', -0.4, 'rate')).toBe('−0.40');
    expect(formatValue('g', -0.001, 'total')).toBe('0.0');
  });
  it('differences: signed with a real minus, favorable / unfavorable by direction, rounding to nothing is even', () => {
    expect(formatDelta('g', 0.34, false, 'rate')).toEqual({ text: '+0.34', tone: 'good' });
    expect(formatDelta('g', -0.34, false, 'rate')).toEqual({ text: '−0.34', tone: 'bad' });
    expect(formatDelta('fol', 2, true, 'total')).toEqual({ text: '+2.0', tone: 'bad' });
    expect(formatDelta('ga', -1.2, true, 'total')).toEqual({ text: '−1.2', tone: 'good' });
    expect(formatDelta('g', 0.004, false, 'rate')).toEqual({ text: '0.00', tone: 'even' });
    expect(formatDelta('svpct', -0.0123, false, 'rate')).toEqual({ text: '−.012', tone: 'bad' });
    expect(formatDelta('gaa', 0.3, true, 'rate')).toEqual({ text: '+0.30', tone: 'bad' });
  });
});

describe('remaining games only (completed games never count)', () => {
  // A week Mon 2026-12-07 .. Sun 2026-12-13 in which the team plays Mon, Wed, Fri, Sat.
  const week = ['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-12'];
  it('the first counted date is today, or the day after the latest complete night when that is today or later', () => {
    expect(remainingFrom('2026-12-09', '2026-12-08')).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', null)).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', undefined)).toBe('2026-12-09');
    expect(remainingFrom('2026-12-09', '2026-12-09')).toBe('2026-12-10'); // tonight's games are already complete in the data
    expect(remainingFrom('2026-12-09', '2026-12-05')).toBe('2026-12-09'); // a stale file never moves the date back
  });
  it('a period overlapping the current week counts only the games from today to its end', () => {
    expect(remainingGameDates(week, '2026-12-09')).toEqual(['2026-12-09', '2026-12-11', '2026-12-12']); // today counts
    expect(remainingGameDates(week, '2026-12-10')).toEqual(['2026-12-11', '2026-12-12']);
  });
  it('a playoff round that has started counts only its remaining games; one entirely in the future counts all; one over counts none', () => {
    const round = ['2027-02-22', '2027-02-24', '2027-02-26', '2027-02-28', '2027-03-02', '2027-03-04', '2027-03-06'];
    expect(remainingGameDates(round, '2027-02-27')).toEqual(['2027-02-28', '2027-03-02', '2027-03-04', '2027-03-06']);
    expect(remainingGameDates(round, '2026-12-03')).toEqual(round);
    expect(remainingGameDates(round, '2027-03-07')).toEqual([]);
  });
  it('the projection follows the remaining count: the same two players flip or vanish as the period is played out', () => {
    const at = (from: string, games: string[]) => remainingGameDates(games, from).length;
    const outGames = ['2026-12-07', '2026-12-09', '2026-12-11'], inGames = ['2026-12-10', '2026-12-12', '2026-12-13', '2026-12-14'];
    const net = (from: string) => projectedImpact([hughes(at(from, inGames))], [mcdavid(at(from, outGames))], ['a'], []).skater[0]!;
    expect(net('2026-12-07').out).toBeCloseTo(4.5, 10); // the full period: 3 games vs 4
    expect(net('2026-12-07').incoming).toBeCloseTo(5.2, 10);
    expect(net('2026-12-10').out).toBeCloseTo(1.5, 10); // two of his games are already played: only one remains
    expect(net('2026-12-10').incoming).toBeCloseTo(5.2, 10);
    expect(net('2026-12-14').incoming).toBeCloseTo(1.3, 10);
    expect(net('2026-12-15').net).toBeCloseTo(0, 10); // nothing left to play on either side
  });
});
