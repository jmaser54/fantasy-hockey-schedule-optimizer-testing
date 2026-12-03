import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import { appearanceShare, formatDelta, remainingFrom, remainingGameDates, formatValue, perGameComparison, perGameValue, projectedGames, projectedImpact, recentSample, seasonSample, type ImpactPlayer, type Sample } from './tradeImpact.ts';

const ALL_S = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'gwg', 'hat', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'fol', 'atoi'];
const ALL_G = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'];

// A skater sample: only the components a test cares about.
const skaterSample = (games: number, c: Record<string, number | null>): Sample => ({ games, c });
const player = (id: string, scheduled: number, season: Sample | undefined, extra: Partial<ImpactPlayer> = {}): ImpactPlayer => ({
  id, name: id, kind: 'S', defenseman: false, scheduled, share: 1, season, recent: {}, ...extra,
});
const goalie = (id: string, scheduled: number, share: number | null, season: Sample | undefined, extra: Partial<ImpactPlayer> = {}): ImpactPlayer => ({
  id, name: id, kind: 'G', defenseman: false, scheduled, share, season, recent: {}, ...extra,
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
    expect(perGameValue('G', 'svpct', starter(3).season, false)).toBeCloseTo(0.91, 10);
    expect(perGameValue('G', 'gaa', starter(3).season, false)).toBeCloseTo(2.25, 10);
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
  it('seasonSample reads the Player Rater file\'s season row; a player without one has none', () => {
    const file = {
      skaters: { 'nhl-1': { pos: 'F', s: [20, 12, 30, 42, 14, 0, 80, 10, 8, 6, 9, 200, 25000, 5, 0, 2, 180, 1] } },
      goalies: { 'nhl-2': { s: [10, 9, 5, 250, 280, 30, 36000, 1, 4, 1] } },
    } as unknown as PlayerRaterFile;
    const s = seasonSample(file, 1, 'S')!;
    expect(s.games).toBe(20);
    expect(s.c).toMatchObject({ g: 12, a: 30, ppp: 14, ppg: 5, hat: 1, toi: 25000, fol: 180 });
    const g = seasonSample(file, 2, 'G')!;
    expect(g.c).toMatchObject({ gs: 9, w: 5, sv: 250, sa: 280, ga: 30, toi: 36000, so: 1, l: 4, otl: 1 });
    expect(seasonSample(file, 3, 'S')).toBeUndefined();
    expect(seasonSample(undefined, 1, 'S')).toBeUndefined();
    expect(seasonSample(file, undefined, 'S')).toBeUndefined();
  });
});

describe('recent form (last 20 / 10 / 5 games)', () => {
  const base = { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-11-05', nhlId: 1 };
  const g = (day: number, status: 'p' | 'm' | 'u', v: (number | null)[]): GameLogRow => [`2026-10-${String(day).padStart(2, '0')}`, 'BBB', 1, 'AAA', status, ...v];
  // G A PPP PPG SHG SHP SOG HIT BLK PIM +/- GWG FOW FOL TOI
  const line = (goals: number, assists: number) => [goals, assists, 0, 0, 0, 0, 3, 1, 1, 0, 0, 0, 0, 0, 1000];
  // 26 team games: appearances in 1..24 except a missed game at 10, plus an unknown one at 25, plus a hat trick on the last night
  const games: GameLogRow[] = [];
  for (let d = 1; d <= 24; d++) games.push(g(d, d === 10 ? 'm' : 'p', line(d === 24 ? 3 : 0, d > 19 ? 2 : 0)));
  games.push(g(25, 'u', line(9, 9)));
  const log: GameLogFile = { ...base, kind: 'S', games };
  it('uses the most recent games he appeared in: missed and unknown games are skipped, and the window is counted in appearances', () => {
    const l5 = recentSample(log, 5)!;
    expect(l5.games).toBe(5);
    expect(l5.c.g).toBe(3); // the hat trick night is inside the last 5
    expect(l5.c.a).toBe(10); // days 20-24, 2 assists each
    expect(l5.c.hat).toBe(1);
    expect(recentSample(log, 10)!.games).toBe(10);
    const l20 = recentSample(log, 20)!;
    expect(l20.games).toBe(20); // 23 appearances, the last 20
    expect(l20.c.a).toBe(10);
    expect(appearanceShare(log)).toBeCloseTo(23 / 25, 10);
  });
  it('fewer appearances than the window gives a shorter sample, and none gives no sample', () => {
    const few = recentSample({ ...log, games: games.slice(0, 3) }, 10)!;
    expect(few.games).toBe(3);
    expect(recentSample({ ...log, games: [g(1, 'm', line(0, 0))] }, 5)).toBeUndefined();
    expect(recentSample(undefined, 5)).toBeUndefined();
    expect(appearanceShare({ ...log, games: [] })).toBeNull();
  });
  it('a missing value in any of the games leaves that component unavailable, and the others intact', () => {
    const holes: GameLogFile = { ...log, games: [g(1, 'p', line(1, 1)), g(2, 'p', [1, 1, 0, 0, 0, 0, 3, 1, 1, 0, 0, null, null, null, 1000])] };
    const s = recentSample(holes, 5)!;
    expect(s.c.g).toBe(2);
    expect(s.c.gwg).toBeNull();
    expect(s.c.fow).toBeNull();
  });
  it('goalie games are summed into SV, SA, GA and TOI, so recent SV% and GAA are ratios of sums', () => {
    // GS W L OTL SV SA GA TOI SO
    const gl: GameLogFile = { ...base, kind: 'G', games: [g(1, 'p', [1, 1, 0, 0, 30, 32, 2, 3600, 0]), g(2, 'p', [1, 0, 1, 0, 20, 30, 10, 3600, 0])] };
    const s = recentSample(gl, 5)!;
    expect(perGameValue('G', 'svpct', s, false)).toBeCloseTo(50 / 62, 10);
    expect(perGameValue('G', 'gaa', s, false)).toBeCloseTo(6, 10);
    expect(perGameValue('G', 'w', s, false)).toBeCloseTo(0.5, 10);
  });
  const withRecent = (p: ImpactPlayer, l20: Sample | undefined, l10: Sample | undefined, l5: Sample | undefined): ImpactPlayer => ({ ...p, recent: { l20, l10, l5 } });
  it('per-game comparison: season baseline plus last 20 / 10 / 5, with differences incoming minus outgoing and the sample sizes', () => {
    const out = withRecent(mcdavid(3), skaterSample(20, { a: 30, g: 12 }), skaterSample(10, { a: 18, g: 6 }), skaterSample(5, { a: 10, g: 2 }));
    const inc = withRecent(hughes(4), skaterSample(20, { a: 26, g: 10 }), skaterSample(10, { a: 14, g: 5 }), skaterSample(3, { a: 6, g: 3 }));
    const a = perGameComparison(out, inc, ['a', 'g']).find((r) => r.id === 'a')!;
    expect(a.cells.season.out).toBeCloseTo(1.5, 10);
    expect(a.cells.season.incoming).toBeCloseTo(1.3, 10);
    expect(a.cells.season.delta).toBeCloseTo(-0.2, 10);
    expect(a.cells.l10.delta).toBeCloseTo(1.4 - 1.8, 10);
    expect(a.cells.l5.out).toBeCloseTo(2, 10);
    expect(a.cells.l5.incoming).toBeCloseTo(2, 10);
    expect(a.cells.l5.delta).toBeCloseTo(0, 10);
    expect(a.cells.l5.short).toBe(true); // the incoming player has only 3 games in the sample
    expect(a.cells.l5.inGames).toBe(3);
    expect(a.cells.l10.short).toBe(false);
    expect(a.cells.season.short).toBe(false);
    expect(perGameComparison(out, inc, ['g'])[0]!.cells.season.delta).toBeCloseTo(10 / 20 - 12 / 20, 10);
  });
  it('recent form is context only: it never changes the projection, which stays on the season rate', () => {
    const hot = withRecent(hughes(4), skaterSample(20, { a: 99 }), skaterSample(10, { a: 99 }), skaterSample(5, { a: 99 }));
    expect(projectedImpact([hot], [], ['a'], []).skater[0]!.incoming).toBeCloseTo((26 / 20) * 4, 10);
  });
  it('a basis with no sample, or missing parts, is unavailable (null), not zero', () => {
    const out = mcdavid(3);
    const cells = perGameComparison(out, withRecent(hughes(4), undefined, undefined, skaterSample(5, { a: null })), ['a'])[0]!.cells;
    expect(cells.l20.delta).toBeNull();
    expect(cells.l5.delta).toBeNull();
    expect(cells.season.delta).not.toBeNull();
  });
  it('ATOI is compared per game (seconds) and never projected', () => {
    const c = perGameComparison(mcdavid(3), hughes(4), ['atoi'])[0]!;
    expect(c.cells.season.out).toBeCloseTo(1250, 10);
    expect(c.cells.season.delta).toBeCloseTo(-100, 10);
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
