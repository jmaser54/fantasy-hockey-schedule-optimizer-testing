import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import { expandSeats } from './optimizer.ts';
import { teamDays, type TeamRoster } from './matchupLineup.ts';
import { buildScoreboard, byContribution, goalieParts, playerContributions, type TeamScoreInput } from './matchupScore.ts';
import type { GoalieSample } from './productionRate.ts';
import { player, sched, slots } from './testUtils.ts';

const D1 = '2027-03-01';
const D2 = '2027-03-02';
const D3 = '2027-03-03';
const dates = [D1, D2, D3];
const seats = expandSeats(slots({ C: ['C'], G: ['G'] }));
const schedule = sched(dates.flatMap((d) => [[d, 'AAA', 'BBB'], [d, 'GKA', 'GKB']] as [string, string, string][]));

// skater row values: g a ppp ppg shg shp sog hit blk pim pm gwg fow fol toi
const sRow = (date: string, status: 'p' | 'm' | 'u', v: (number | null)[] = []): GameLogRow => [date, 'OPP', 1, 'AAA', status, ...v] as GameLogRow;
const skaterVals = (g: number, toi: number): number[] => [g, 0, 0, 0, 0, 0, 3, 1, 1, 0, 0, 0, 0, 0, toi];
const skaterLog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: D1, nhlId, kind: 'S', games });
const rate = (g: number, toi: number, games = 10) => ({ games, c: { g, a: 0, toi } as Record<string, number> });

const roster = (...ps: ReturnType<typeof player>[]): TeamRoster => ({ players: ps, current: new Set(ps.map((p) => p.id)), intervals: [] });
const team = (r: TeamRoster, extra: Partial<TeamScoreInput>): TeamScoreInput => ({
  days: teamDays(dates, { roster: r, base: {}, overrides: {} }, seats, schedule),
  logs: new Map(), rates: new Map(), goalieRates: new Map(), isDefenseman: () => false, isGoalie: (id) => id.startsWith('gk'), ...extra,
});

const a = player('a', 'AAA', ['C']);
const x = player('x', 'BBB', ['C']);
const gkA = player('gkA', 'GKA', ['G']);
const gkB = player('gkB', 'GKB', ['G']);
const cats = { skaterCategories: ['g', 'atoi'], goalieCategories: ['gs', 'w', 'svpct', 'gaa'] as const };

describe('scoreboard attribution', () => {
  it('actuals through gamesThrough, projected rate x one seated game after, final = To date + Remaining', () => {
    const me = team(roster(a), { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(2, 1200))])]]), rates: new Map([['a', rate(5, 12000)]]) });
    const opp = team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', rate(10, 15000)]]) });
    const sb = buildScoreboard({ gamesThrough: D1, ...cats, me, opponent: opp });
    const g = sb.skaters.find((s) => s.id === 'g')!;
    expect(g.me).toEqual({ toDate: 2, remaining: 1, final: 3, missing: [] }); // 2 actual + 2 games x 0.5
    expect(g.opponent).toEqual({ toDate: 0, remaining: 2, final: 2, missing: [] }); // did not appear D1, 2 games x 1.0
    const atoi = sb.skaters.find((s) => s.id === 'atoi')!;
    expect(atoi.me.final).toBe(1200); // (1200 + 2 x 1200) / 3
    expect(atoi.opponent.final).toBe(1500);
    expect(sb.summary.columns.find((c) => c.id === 'g')?.winner).toBe('in');
    expect(sb.summary.columns.find((c) => c.id === 'atoi')?.winner).toBe('out');
    expect(sb.record).toMatchObject({ wins: 1, losses: 1, ties: 0, undetermined: 0 });
    expect(sb.gamesThrough).toBe(D1);
  });

  it('pools ATOI by games, never games x ATOI', () => {
    // one actual game of 600s, two projected at 1200s: (600 + 2400) / 3 = 1000.
    const me = team(roster(a), { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(0, 600))])]]), rates: new Map([['a', rate(0, 12000)]]) });
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: ['atoi'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(sb.skaters[0]!.me.final).toBe(1000);
  });

  it('unavailable data is n/a and undetermined, never zero: u row, missing file, missing rate, null component', () => {
    const base = { gamesThrough: D1, skaterCategories: ['g'], goalieCategories: [] as const, opponent: team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', rate(1, 100)]]) }) };
    const cases: Partial<TeamScoreInput>[] = [
      { logs: new Map([['a', skaterLog(1, [sRow(D1, 'u')])]]), rates: new Map([['a', rate(5, 100)]]) },
      { logs: new Map(), rates: new Map([['a', rate(5, 100)]]) },
      { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(1, 100))])]]), rates: new Map() },
      { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', [null, ...skaterVals(0, 100).slice(1)])])]]), rates: new Map([['a', rate(5, 100)]]) },
    ];
    for (const c of cases) {
      const sb = buildScoreboard({ ...base, me: team(roster(a), c) });
      expect(sb.skaters[0]!.me.final).toBeNull();
      expect(sb.record.undetermined).toBe(1);
    }
  });

  it('everything is projected when no night is covered; only seated players with a game count', () => {
    const me = team(roster(a), { rates: new Map([['a', rate(5, 100)]]) });
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['g'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(sb.skaters[0]!.me).toEqual({ toDate: 0, remaining: 1.5, final: 1.5, missing: [] });
    expect(sb.skaters[0]!.opponent.final).toBe(0);
  });

  it('a bench player contributes nothing', () => {
    const a2 = player('a2', 'AAA', ['C']); // the single C seat holds a; a2 sits
    const me = team(roster(a, a2), { rates: new Map([['a', rate(5, 100)], ['a2', rate(500, 100)]]) });
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['g'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(sb.skaters[0]!.me.final).toBe(1.5);
  });

  it('ties use the epsilon; lower-is-better categories invert', () => {
    const r = new Map([['a', rate(5, 100)]]);
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['g', 'pim'], goalieCategories: [], me: team(roster(a), { rates: r }), opponent: team(roster(x), { rates: new Map([['x', rate(5, 100)]]) }) });
    expect(sb.record.ties).toBeGreaterThanOrEqual(1);
    expect(sb.summary.columns.find((c) => c.id === 'g')?.winner).toBeNull();
  });
});

describe('goalies: actual values, outcome undetermined', () => {
  const g = (o: Partial<GoalieSample> = {}): GoalieSample => ({ gp: 10, gs: 10, w: 6, l: 3, otl: 1, sv: 250, sa: 270, ga: 20, toi: 36000, so: 2, ...o });
  const seats2 = expandSeats(slots({ G: [2, ['G']] }));
  const goalieTeam = (gs: ReturnType<typeof player>[], goalieRates: Map<string, GoalieSample | undefined>): TeamScoreInput => ({
    days: teamDays(dates, { roster: roster(...gs), base: {}, overrides: {} }, seats2, schedule),
    logs: new Map(), rates: new Map(), goalieRates, isDefenseman: () => false, isGoalie: () => true,
  });
  const ids = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'] as const;
  const board = (me: TeamScoreInput, opponent: TeamScoreInput) => buildScoreboard({ gamesThrough: null, skaterCategories: ['g'], goalieCategories: [...ids], me, opponent });
  const by = (sb: ReturnType<typeof board>, id: string) => sb.goalies.find((x) => x.id === id)!;
  const none = goalieTeam([], new Map());

  it('one goalie: his own SV%, GAA and per-game rates, from the canonical totals', () => {
    const sb = board(goalieTeam([gkA], new Map([['gkA', g()]])), none);
    expect(by(sb, 'svpct').me.value).toBeCloseTo(250 / 270, 12);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((20 * 3600) / 36000, 12); // 2.00
    expect(by(sb, 'w').me.value).toBeCloseTo(0.6, 12); // 6 wins / 10 GP
    expect(by(sb, 'sv').me.value).toBeCloseTo(25, 12);
    expect(by(sb, 'so').me.value).toBeCloseTo(0.2, 12);
    expect(by(sb, 'l').me.value).toBeCloseTo(0.3, 12);
    expect(by(sb, 'svpct').unit).toBe('ratio');
    expect(by(sb, 'w').unit).toBe('perGame');
    expect(by(sb, 'w').opponent).toEqual({ value: null, missing: [] }); // nobody seated: n/a, not 0
  });

  it('several goalies: ratios from combined components, never an average of ratios; counting stats per combined GP', () => {
    const a = g({ gp: 10, sv: 250, sa: 270, ga: 20, toi: 36000, w: 6 }); // SV% .9259, GAA 2.00
    const b = g({ gp: 30, sv: 800, sa: 900, ga: 100, toi: 108000, w: 12 }); // SV% .8889, GAA 3.33
    const sb = board(goalieTeam([gkA, gkB], new Map([['gkA', a], ['gkB', b]])), none);
    expect(by(sb, 'svpct').me.value).toBeCloseTo(1050 / 1170, 12);
    expect(by(sb, 'svpct').me.value).not.toBeCloseTo((250 / 270 + 800 / 900) / 2, 6);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((120 * 3600) / 144000, 12); // 3.00, not the mean 2.67
    expect(by(sb, 'w').me.value).toBeCloseTo(18 / 40, 12); // combined wins / combined GP
  });

  it('missing components are excluded per category and named; a legitimate zero is a real zero', () => {
    const a = g({ gp: 10, sv: 250, sa: 270, ga: 20, toi: 36000, w: 0, so: 0 });
    const b = g({ gp: 10, sv: null, sa: 100, ga: 10, toi: 18000, w: null, so: 1 }); // saves and wins unknown
    const sb = board(goalieTeam([gkA, gkB], new Map([['gkA', a], ['gkB', b]])), none);
    expect(by(sb, 'svpct').me).toEqual({ value: 250 / 270, missing: ['gkB'] });
    expect(by(sb, 'w').me).toEqual({ value: 0, missing: ['gkB'] }); // gkA's real 0 wins, not n/a and not gkB's
    expect(by(sb, 'so').me).toEqual({ value: 1 / 20, missing: [] }); // gkB still counts where his data exists
    expect(by(sb, 'gaa').me.missing).toEqual([]);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((30 * 3600) / 54000, 12);
  });

  it('a goalie with no games under the basis has no sample: left out and named; nobody usable is n/a; no shots against is n/a, not 0', () => {
    const sb = board(goalieTeam([gkA, gkB], new Map([['gkA', g()], ['gkB', undefined]])), goalieTeam([gkB], new Map()));
    expect(by(sb, 'w').me).toEqual({ value: 0.6, missing: ['gkB'] });
    expect(by(sb, 'w').opponent).toEqual({ value: null, missing: ['gkB'] });
    const zeroShots = board(goalieTeam([gkA], new Map([['gkA', g({ sa: 0, sv: 0, toi: 0 })]])), none);
    expect(by(zeroShots, 'svpct').me.value).toBeNull();
    expect(by(zeroShots, 'gaa').me.value).toBeNull();
  });

  it('both teams have values; no winner, no delta and no goalie category in the record', () => {
    const sb = board(goalieTeam([gkA], new Map([['gkA', g({ w: 9 })]])), goalieTeam([gkB], new Map([['gkB', g({ w: 1 })]])));
    expect(by(sb, 'w').me.value).toBeGreaterThan(by(sb, 'w').opponent.value!);
    expect(sb.goalies.every((x) => x.outcome === 'Not projected')).toBe(true);
    expect(sb.goalies.every((x) => !('winner' in x) && !('delta' in x))).toBe(true);
    expect(sb.summary.columns).toHaveLength(1); // skater categories only
    expect(sb.record).toMatchObject({ wins: 0, losses: 0, ties: 1, undetermined: 0 }); // only the skater 'g' (0 = 0)
  });

  it('only goalies seated on a night their team plays count; the bench and idle goalies do not', () => {
    const seats1 = expandSeats(slots({ G: ['G'] }));
    const t: TeamScoreInput = { days: teamDays(dates, { roster: roster(gkA, gkB), base: {}, overrides: {} }, seats1, schedule), logs: new Map(), rates: new Map(), goalieRates: new Map([['gkA', g({ w: 9 })], ['gkB', g({ w: 1 })]]), isDefenseman: () => false, isGoalie: () => true };
    const sb = board(t, none);
    const seated = new Set(t.days.flatMap((d) => d.result.seats.flatMap((x) => (x.playerId ? [x.playerId] : []))));
    expect(by(sb, 'w').me.value).toBeCloseTo([...seated].reduce((a, id) => a + t.goalieRates.get(id)!.w!, 0) / (10 * seated.size), 12);
  });
});

describe('missing data: partial totals, never zero (Last Season regression)', () => {
  const b2 = player('b2', 'AAA', ['C']);
  const y = player('y', 'BBB', ['C']);
  const seats2 = expandSeats(slots({ C: [2, ['C']] }));
  const teamTwo = (ps: ReturnType<typeof player>[], extra: Partial<TeamScoreInput>): TeamScoreInput => ({
    days: teamDays(dates, { roster: roster(...ps), base: {}, overrides: {} }, seats2, schedule),
    logs: new Map(), rates: new Map(), goalieRates: new Map(), isDefenseman: () => false, isGoalie: () => false, ...extra,
  });
  const noRateTeam = () => teamTwo([a, b2], { rates: new Map([['a', rate(5, 100)]]) }); // b2 has no rate under the basis
  const input = (me: TeamScoreInput, opponent: TeamScoreInput) => ({ gamesThrough: null, skaterCategories: ['g'], goalieCategories: [] as const, me, opponent });

  it('a player with no rate is left out and listed; the others still count (not the whole side n/a, not zero)', () => {
    const sb = buildScoreboard(input(noRateTeam(), teamTwo([x], { rates: new Map([['x', rate(2, 100)]]) })));
    expect(sb.skaters[0]!.me).toEqual({ toDate: 0, remaining: 1.5, final: 1.5, missing: ['b2'] }); // a: 5/10 x 3 games
    expect(sb.skaters[0]!.opponent.missing).toEqual([]);
  });
  it('the same holds for either side', () => {
    const sb = buildScoreboard(input(teamTwo([x], { rates: new Map([['x', rate(2, 100)]]) }), noRateTeam()));
    expect(sb.skaters[0]!.opponent).toMatchObject({ final: 1.5, missing: ['b2'] });
    expect(sb.skaters[0]!.me.missing).toEqual([]);
  });
  it('a partial category is still compared on its usable totals: winner, difference and record are calculated', () => {
    const sb = buildScoreboard(input(noRateTeam(), teamTwo([x], { rates: new Map([['x', rate(0, 100)]]) })));
    const col = sb.summary.columns[0]!;
    expect(sb.skaters[0]!.me.missing).toEqual(['b2']); // disclosed
    expect(col.incoming).toBe(1.5);
    expect(col.out).toBe(0);
    expect(col.winner).toBe('in');
    expect(col.delta).toEqual({ text: '+1.5', tone: 'good' });
    expect(sb.record).toMatchObject({ wins: 1, losses: 0, ties: 0, undetermined: 0 });
  });
  it('both teams can have missing players at once; each side is a partial total and they are still compared', () => {
    const sb = buildScoreboard(input(noRateTeam(), teamTwo([x, y], { rates: new Map([['x', rate(5, 100)]]) })));
    expect(sb.skaters[0]!.me).toMatchObject({ final: 1.5, missing: ['b2'] });
    expect(sb.skaters[0]!.opponent).toMatchObject({ final: 1.5, missing: ['y'] });
    expect(sb.summary.columns[0]!.delta?.tone).toBe('even');
    expect(sb.record).toMatchObject({ wins: 0, losses: 0, ties: 1, undetermined: 0 });
  });
  it('missing is per category: a missing component loses only that category, and a player with no row loses all of them', () => {
    const noHat = { games: 10, c: { g: 10, a: 5, toi: 12000 } as Record<string, number> }; // no hat-trick count in this basis
    const me = teamTwo([a], { rates: new Map([['a', noHat]]) });
    const sb = buildScoreboard({ ...input(me, teamTwo([x], { rates: new Map([['x', noHat]]) })), skaterCategories: ['g', 'a', 'hat'] });
    const by = (id: string) => sb.skaters.find((r) => r.id === id)!;
    expect(by('g').me).toMatchObject({ missing: [] });
    expect(by('a').me).toMatchObject({ missing: [] });
    expect(by('hat').me).toMatchObject({ final: null, missing: ['a'] }); // nothing usable: unavailable, not 0
    expect(by('g').me.final).toBeCloseTo(3); // 1.0 x 3 games
    expect(sb.summary.columns.find((c) => c.id === 'hat')).toMatchObject({ delta: null, winner: null });
    expect(sb.record).toMatchObject({ wins: 0, losses: 0, ties: 2, undetermined: 1 }); // g and a tie (same rates); hat undecided
    const gone = buildScoreboard({ ...input(teamTwo([a, b2], { rates: new Map([['a', noHat]]) }), teamTwo([x], { rates: new Map([['x', noHat]]) })), skaterCategories: ['g', 'a'] });
    expect(gone.skaters.map((r) => r.me.missing)).toEqual([['b2'], ['b2']]);
  });
  it('no player has data: n/a (null), not zero; everyone has data: a legitimate zero stays zero and decides', () => {
    const none = buildScoreboard(input(teamTwo([a], { rates: new Map() }), teamTwo([x], { rates: new Map([['x', rate(2, 100)]]) })));
    expect(none.skaters[0]!.me.final).toBeNull();
    const zero = buildScoreboard(input(teamTwo([a], { rates: new Map([['a', rate(0, 100)]]) }), teamTwo([x], { rates: new Map([['x', rate(2, 100)]]) })));
    expect(zero.skaters[0]!.me).toEqual({ toDate: 0, remaining: 0, final: 0, missing: [] });
    expect(zero.summary.columns[0]!.winner).toBe('out');
    expect(zero.record).toMatchObject({ wins: 0, losses: 1 });
  });
  it('ATOI pools only the players with a rate; a team with nobody seated has a real 0 in counting categories', () => {
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['atoi', 'g'], goalieCategories: [], me: noRateTeam(), opponent: teamTwo([], {}) });
    expect(sb.skaters[0]!.me).toMatchObject({ final: 10, missing: ['b2'] });
    expect(sb.skaters[1]!.opponent.final).toBe(0);
  });
  it('actual stats still count when only the projection rate is missing', () => {
    const me = teamTwo([a], { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(2, 1200))])]]), rates: new Map() });
    const sb = buildScoreboard({ ...input(me, teamTwo([], {})), gamesThrough: D1 });
    expect(sb.skaters[0]!.me).toMatchObject({ toDate: 2, remaining: null, final: null, missing: ['a'] });
  });
});

describe('playerContributions', () => {
  const b = player('b', 'AAA', ['C']);
  const lines = () => {
    const me = team(roster(a), {
      logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(2, 1200))])]]),
      rates: new Map([['a', rate(5, 12000)]]),
    });
    return me;
  };
  it('splits a player into what happened and what is projected, and sums to the scoreboard total', () => {
    const me = lines();
    const opp = team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', rate(10, 15000)]]) });
    const sb = buildScoreboard({ gamesThrough: D1, ...cats, me, opponent: opp });
    const mine = playerContributions(me, D1, cats.skaterCategories);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: 'a', actualGames: 1, remainingGames: 2 });
    expect(mine[0]!.categories.g).toEqual({ toDate: 2, remaining: 1, final: 3, rate: 0.5 });
    const total = (c: string) => mine.reduce((t, p) => t + p.categories[c]!.final!, 0);
    expect(total('g')).toBeCloseTo(sb.skaters.find((s) => s.id === 'g')!.me.final!, 9);
    // ATOI: his own pooled average, equal to the team's when he is the only player
    expect(mine[0]!.categories.atoi!.final).toBeCloseTo(sb.skaters.find((s) => s.id === 'atoi')!.me.final!, 9);
  });
  it('a player who did not appear on a covered night has no actual games, and a player outside the lineup is absent', () => {
    const opp = team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', rate(10, 15000)]]) });
    const c = playerContributions(opp, D1, ['g']);
    expect(c[0]).toMatchObject({ id: 'x', actualGames: 0, remainingGames: 2 });
    expect(c[0]!.categories.g).toEqual({ toDate: 0, remaining: 2, final: 2, rate: 1 });
    // b has a game every day but only one C seat: he is never in the lineup, so he contributes nothing
    const two = team(roster(a, b), { logs: new Map(), rates: new Map([['a', rate(5, 12000)], ['b', rate(5, 12000)]]) });
    expect(playerContributions(two, null, ['g']).map((p) => p.id)).toEqual(['a']);
  });
  it('unavailable data stays null: no rate, no log', () => {
    const me = team(roster(a), { logs: new Map(), rates: new Map() });
    const c = playerContributions(me, D1, ['g'])[0]!;
    expect(c.categories.g).toEqual({ toDate: null, remaining: null, final: null, rate: null });
  });
});

describe('byContribution: the Category Breakdown order (2026-12-22)', () => {
  const nm = (id: string) => ({ p1: 'Zed', p2: 'Moe', p3: 'Abe', p4: 'Cal', p5: 'Bob' })[id] ?? id;
  const share = (final: number | null, rate = 0) => ({ toDate: 0, remaining: final, final, rate });
  const pc = (id: string, remainingGames: number, categories: Record<string, ReturnType<typeof share>>, actualGames = 0) => ({ id, actualGames, remainingGames, categories });
  const ids = (list: ReturnType<typeof pc>[], cat: string) => byContribution(list, cat, nm).map((p) => p.id);
  it('most projected total first, in every counting category, whatever the per-game rate, name or source order', () => {
    // p1 scores more per game (1.0) but plays once; p2 (0.5 x 4 = 2) contributes more. Hits order the other way round.
    const list = [pc('p1', 1, { g: share(1, 1), hit: share(6, 6), pm: share(-2, -2) }), pc('p2', 4, { g: share(2, 0.5), hit: share(4, 1), pm: share(1, 0.25) }), pc('p3', 3, { g: share(1.5, 0.5), hit: share(0), pm: share(0) })];
    expect(ids(list, 'g')).toEqual(['p2', 'p3', 'p1']);
    expect(ids(list, 'hit')).toEqual(['p1', 'p2', 'p3']);
    expect(ids(list, 'pm')).toEqual(['p2', 'p3', 'p1']); // a negative total is a real value, last
  });
  it('ATOI: total ice time over the period, not the per-game average', () => {
    expect(ids([pc('p1', 1, { atoi: share(1500) }), pc('p2', 2, { atoi: share(900) }, 1)], 'atoi')).toEqual(['p2', 'p1']); // 2,700 s against 1,500 s
  });
  it('ties go by name then id; unavailable totals go last (below a real zero and a negative), whatever the input order; the input is not changed', () => {
    const list = [pc('p1', 3, { g: share(null) }), pc('p2', 3, { g: share(0.1 * 3) }), pc('p3', 2, { g: share(null) }), pc('p4', 2, { g: share(0.15 * 2) }), pc('p5', 1, { g: share(-1) })];
    const want = ['p4', 'p2', 'p5', 'p3', 'p1'];
    expect(ids(list, 'g')).toEqual(want);
    expect(ids([...list].reverse(), 'g')).toEqual(want);
    expect(list.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(byContribution([pc('b', 1, { g: share(1) }), pc('a', 1, { g: share(1) })], 'g', () => 'Same').map((p) => p.id)).toEqual(['a', 'b']);
    expect(ids(list, 'nope')).toHaveLength(5); // a category nobody has: no crash, nothing invented
  });
  it('the timeframe and the lineup change the order; the totals stay the same', () => {
    // hot (1.0/game) plays only on D1; steady (0.6/game) plays every day.
    const hot = player('hot', 'CCC', ['C']);
    const steady = player('steady', 'AAA', ['C']);
    const two = expandSeats(slots({ C: ['C'], F: ['C', 'LW', 'RW'] }));
    const sch = sched([[D1, 'CCC', 'DDD'], ...dates.map((d) => [d, 'AAA', 'BBB'])] as [string, string, string][]);
    const rates = new Map([['hot', rate(10, 12000)], ['steady', rate(6, 12000)]]);
    const side = (ds: string[], overrides: Parameters<typeof teamDays>[1]['overrides'] = {}) => team(roster(hot, steady), { rates, days: teamDays(ds, { roster: roster(hot, steady), base: {}, overrides }, two, sch) });
    const order = (t: TeamScoreInput) => byContribution(playerContributions(t, null, ['g']), 'g', (id) => id).map((p) => p.id);
    expect(order(side([D1]))).toEqual(['hot', 'steady']); // 1.0 against 0.6
    expect(order(side(dates))).toEqual(['steady', 'hot']); // 1.8 against 1.0
    const benched = Object.fromEntries([D2, D3].map((d) => [d, { start: [], sit: [], lineup: { [two[0]!.key]: null, [two[1]!.key]: null } }]));
    expect(order(side(dates, benched))).toEqual(['hot', 'steady']); // steady benched on D2 and D3: 0.6 again
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['g'], goalieCategories: [], me: side(dates), opponent: side([D1]) });
    expect(sb.skaters[0]!.me.final).toBeCloseTo(2.8, 9);
    expect(sb.skaters[0]!.opponent.final).toBeCloseTo(1.6, 9);
  });
});

describe('goalies: actual accumulated matchup statistics once days have been played (2026-12-10)', () => {
  // goalie row values: gs w l otl sv sa ga toi so
  const gRow = (date: string, status: 'p' | 'm' | 'u', v: (number | null)[] = []): GameLogRow => [date, 'OPP', 1, 'GKA', status, ...v] as GameLogRow;
  const gLog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: D2, nhlId, kind: 'G', games });
  const ref = (o: Partial<GoalieSample> = {}): GoalieSample => ({ gp: 10, gs: 10, w: 6, l: 3, otl: 1, sv: 250, sa: 270, ga: 20, toi: 36000, so: 2, ...o });
  const seats1 = expandSeats(slots({ G: ['G'] }));
  const goalieTeam = (ps: ReturnType<typeof player>[], logs: Map<string, GameLogFile | undefined>, goalieRates: Map<string, GoalieSample | undefined> = new Map()): TeamScoreInput => ({
    days: teamDays(dates, { roster: roster(...ps), base: {}, overrides: {} }, seats1, schedule),
    logs, rates: new Map(), goalieRates, isDefenseman: () => false, isGoalie: () => true,
  });
  const ids = ['gs', 'w', 'sv', 'ga', 'so', 'svpct', 'gaa'] as const;
  const board = (through: string | null, me: TeamScoreInput, opp: TeamScoreInput) => buildScoreboard({ gamesThrough: through, skaterCategories: ['g'], goalieCategories: [...ids], me, opponent: opp });
  const by = (sb: ReturnType<typeof board>, id: string) => sb.goalies.find((x) => x.id === id)!;
  const empty = goalieTeam([], new Map());

  it('elapsed days: the goalie\'s own accumulated game-log totals, not his season totals; nothing after gamesThrough is counted', () => {
    // D1: 30 saves on 32 shots, 2 GA, 3600 s, a win; D2 (after gamesThrough, a future day) is in the log's future only through the schedule
    const log = gLog(21, [gRow(D1, 'p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])]);
    const sb = board(D1, goalieTeam([gkA], new Map([['gkA', log]]), new Map([['gkA', ref()]])), empty);
    expect(sb.goalieBasis).toBe('matchup');
    expect(by(sb, 'svpct').me.value).toBeCloseTo(30 / 32, 12);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((2 * 3600) / 3600, 12);
    expect(by(sb, 'w').me.value).toBe(1); // 1 win / 1 GP, not the season's 6 / 10
    expect(sb.goalieLines.me).toHaveLength(1);
    expect(sb.goalieLines.me[0]!.dates).toEqual([D1]); // only the elapsed day: D2 and D3 are not projected
    expect(sb.goalieLines.me[0]!.sample).toMatchObject({ gp: 1, sv: 30, sa: 32, ga: 2, toi: 3600, w: 1 });
  });

  it('SV% and GAA come from the combined components of several elapsed games and goalies, never an average of ratios', () => {
    const logA = gLog(21, [gRow(D1, 'p', [1, 1, 0, 0, 30, 32, 2, 3600, 0]), gRow(D2, 'p', [1, 0, 1, 0, 20, 30, 10, 3600, 0])]);
    const sb = board(D2, goalieTeam([gkA], new Map([['gkA', logA]])), empty);
    expect(by(sb, 'svpct').me.value).toBeCloseTo(50 / 62, 12);
    expect(by(sb, 'svpct').me.value).not.toBeCloseTo((30 / 32 + 20 / 30) / 2, 4);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((12 * 3600) / 7200, 12); // 6.00
    expect(by(sb, 'w').me.value).toBe(1); // 1 win in 2 games: an accumulated count, never 0.5 per game
    expect(by(sb, 'sv').me.value).toBe(50); // 30 + 20 saves, a sum
    expect(by(sb, 'ga').me.value).toBe(12);
    expect(by(sb, 'w').unit).toBe('total');
    expect(by(sb, 'svpct').unit).toBe('ratio');
    expect(goalieParts('svpct', sb.goalieLines.me[0]!.sample)).toEqual({ num: 50, den: 62 });
    expect(goalieParts('gaa', sb.goalieLines.me[0]!.sample)).toEqual({ num: 12 * 3600, den: 7200 });
  });

  it('a goalie seated on an elapsed night who did not appear is a real zero sample (0 GP), not missing: his counts are a real 0 and his ratios n/a', () => {
    const sb = board(D1, goalieTeam([gkA], new Map([['gkA', gLog(21, [gRow(D1, 'm')])]])), empty);
    expect(sb.goalieLines.me[0]!.sample).toMatchObject({ gp: 0, sv: 0, sa: 0 });
    expect(by(sb, 'w').me).toEqual({ value: 0, missing: [] }); // zero wins accumulated: a real zero, and nobody is "missing"
    expect(by(sb, 'svpct').me).toEqual({ value: null, missing: [] }); // no shots faced: n/a, not 0
  });

  it('an unavailable night (u), a missing log or a skater log leaves the goalie out and named; it is never zero', () => {
    for (const log of [gLog(21, [gRow(D1, 'u')]), undefined, skaterLog(21, [])]) {
      const sb = board(D1, goalieTeam([gkA], new Map([['gkA', log]]), new Map([['gkA', ref()]])), empty);
      expect(sb.goalieLines.me[0]!.sample).toBeUndefined(); // the basis totals are NOT substituted once days have been played
      expect(by(sb, 'w').me).toEqual({ value: null, missing: ['gkA'] });
    }
  });

  it('no day has been played (data not through the first day, or none): the production-basis reference totals as before', () => {
    for (const through of [null, '2027-02-28']) {
      const sb = board(through, goalieTeam([gkA], new Map([['gkA', gLog(21, [gRow(D1, 'p', [1, 1, 0, 0, 30, 32, 2, 3600, 0])])]]), new Map([['gkA', ref()]])), empty);
      expect(sb.goalieBasis).toBe('reference');
      expect(by(sb, 'w').me.value).toBeCloseTo(0.6, 12); // the season's 6 / 10, not the log
      expect(sb.goalieLines.me[0]!.dates).toEqual([D1, D2, D3]);
    }
  });

  it('goalies stay out of winners and the record, and the skater comparison is the same on either goalie basis', () => {
    const me = (g: ReturnType<typeof board>) => [[g.record.wins, g.record.losses, g.record.ties], g.summary.columns.map((c) => [c.id, c.out, c.incoming, c.winner])];
    const skaterMe = team(roster(a), { logs: new Map([['a', skaterLog(1, [sRow(D1, 'p', skaterVals(2, 1200))])]]), rates: new Map([['a', rate(5, 12000)]]) });
    const skaterOpp = team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', rate(10, 15000)]]) });
    const withGoalies = buildScoreboard({ gamesThrough: D1, skaterCategories: ['g'], goalieCategories: ['w', 'svpct'], me: { ...skaterMe, days: skaterMe.days }, opponent: skaterOpp });
    const without = buildScoreboard({ gamesThrough: D1, skaterCategories: ['g'], goalieCategories: [], me: skaterMe, opponent: skaterOpp });
    expect(me(withGoalies)).toEqual(me(without));
    expect(withGoalies.goalies.every((x) => x.outcome === 'Not projected' && !('winner' in x))).toBe(true);
  });
});

describe('goalies: elapsed totals are summed, future-only values stay per-game rates (2026-12-11)', () => {
  const gRow = (date: string, v: (number | null)[]): GameLogRow => [date, 'OPP', 1, 'GKA', 'p', ...v] as GameLogRow;
  const gLog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: D2, nhlId, kind: 'G', games });
  const seatsG = expandSeats(slots({ G: [2, ['G']] }));
  const ref = (o: Partial<GoalieSample> = {}): GoalieSample => ({ gp: 3, gs: 3, w: 1, l: 2, otl: 0, sv: 79, sa: 90, ga: 11, toi: 10800, so: 0, ...o });
  const mk = (logs: Map<string, GameLogFile | undefined>, rates: Map<string, GoalieSample | undefined>): TeamScoreInput => ({
    days: teamDays(dates, { roster: roster(gkA, gkB), base: {}, overrides: {} }, seatsG, schedule), logs, rates: new Map(), goalieRates: rates, isDefenseman: () => false, isGoalie: () => true,
  });
  const cats = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'so', 'svpct', 'gaa'] as const;
  const run = (through: string | null, t: TeamScoreInput) => buildScoreboard({ gamesThrough: through, skaterCategories: ['g'], goalieCategories: [...cats], me: t, opponent: mk(new Map(), new Map()) });
  const by = (sb: ReturnType<typeof run>, id: string) => sb.goalies.find((x) => x.id === id)!;
  // gkA: two games (W, saves 30/32, 2 GA, SO 0) and (L, 20/30, 10 GA); gkB: one game (W + SO, 25/25, 0 GA)
  const logs = new Map([
    ['gkA', gLog(21, [gRow(D1, [1, 1, 0, 0, 30, 32, 2, 3600, 0]), gRow(D2, [1, 0, 1, 0, 20, 30, 10, 3600, 0])])],
    ['gkB', gLog(22, [gRow(D1, [1, 1, 0, 0, 25, 25, 0, 3600, 1])])],
  ]);

  it('elapsed days: every counting category is the sum of the actual statistics (integers), not a per-game average', () => {
    const sb = run(D2, mk(logs, new Map([['gkA', ref()], ['gkB', ref()]])));
    expect(sb.goalieBasis).toBe('matchup');
    const v = (id: string) => by(sb, id).me.value;
    expect([v('gs'), v('w'), v('l'), v('otl'), v('sv'), v('ga'), v('so')]).toEqual([3, 2, 1, 0, 75, 12, 1]);
    for (const id of ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'so']) {
      expect(Number.isInteger(v(id))).toBe(true);
      expect(by(sb, id).unit).toBe('total');
    }
    expect(v('w')).not.toBeCloseTo(2 / 3, 6); // not wins per game
  });

  it('ratios stay combined components, never an average of the goalies\' ratios', () => {
    const sb = run(D2, mk(logs, new Map()));
    expect(by(sb, 'svpct').me.value).toBeCloseTo(75 / 87, 12);
    expect(by(sb, 'svpct').me.value).not.toBeCloseTo((30 / 32 + 20 / 30 + 25 / 25) / 3, 4);
    expect(by(sb, 'gaa').me.value).toBeCloseTo((12 * 3600) / 10800, 12); // 4.00
    expect(by(sb, 'svpct').unit).toBe('ratio');
    expect(by(sb, 'gaa').unit).toBe('ratio');
  });

  it('future-only: the production-basis per-game rates (combined total over combined games), not sums', () => {
    const sb = run(null, mk(logs, new Map([['gkA', ref({ gp: 10, w: 6, sv: 250 })], ['gkB', ref({ gp: 10, w: 2, sv: 200 })]])));
    expect(sb.goalieBasis).toBe('reference');
    expect(by(sb, 'w').me.value).toBeCloseTo(8 / 20, 12); // 0.40 per game
    expect(by(sb, 'sv').me.value).toBeCloseTo(450 / 20, 12); // 22.5 per game
    for (const id of ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'so']) expect(by(sb, id).unit).toBe('perGame');
    expect(by(sb, 'svpct').unit).toBe('ratio');
  });
});

describe('record accounts for every league category (2026-12-11)', () => {
  const goalieOnly = (n: number) => ['w', 'svpct', 'gaa', 'so', 'gs', 'l'].slice(0, n) as never;
  const board = (skaterCategories: string[], goalieCategories: readonly string[], me: TeamScoreInput, opp: TeamScoreInput) =>
    buildScoreboard({ gamesThrough: null, skaterCategories, goalieCategories: goalieCategories as never, me, opponent: opp });
  const a1 = team(roster(a), { rates: new Map([['a', rate(5, 12000)]]) });
  const x1 = team(roster(x), { rates: new Map([['x', rate(10, 15000)]]) });

  it('wins + losses + ties + NP = the configured categories; goalie categories are NP; a tie is not NP', () => {
    const sb = board(['g', 'atoi'], goalieOnly(4), a1, x1);
    expect(sb.record.categories).toBe(6);
    expect(sb.record.wins + sb.record.losses + sb.record.ties + sb.record.notProjected).toBe(6);
    expect(sb.record.notProjected).toBe(4); // the four goalie categories; both skater categories have outcomes
    expect(sb.record.losses).toBe(2);
    const tie = board(['g'], [], team(roster(a), { rates: new Map([['a', rate(5, 100)]]) }), team(roster(x), { rates: new Map([['x', rate(5, 100)]]) }));
    expect(tie.record).toMatchObject({ ties: 1, notProjected: 0, categories: 1 }); // a genuine tie / zero outcome is not "not projected"
  });

  it('a skater category with no usable comparison (no data for a side) is NP, not a win, loss or tie', () => {
    const sb = board(['g', 'atoi'], goalieOnly(2), team(roster(a), {}), x1);
    expect(sb.record.undetermined).toBe(2);
    expect(sb.record).toMatchObject({ wins: 0, losses: 0, ties: 0, notProjected: 4, categories: 4 });
  });

  it('no goalie categories and every category projected: no NP', () => {
    const sb = board(['g'], [], a1, x1);
    expect(sb.record).toMatchObject({ notProjected: 0, categories: 1 });
  });
});

describe('actual, projected and combined (2026-12-18)', () => {
  // skater row with a given number of goals (hat tricks come from the night's goals)
  const goals = (date: string, g: number | null): GameLogRow => sRow(date, 'p', [g, 1, 0, 0, 0, 0, 3, 1, 1, 0, 0, 0, 0, 0, 1000]);
  const hatRate = (games = 10) => ({ games, c: { g: 10, a: 5, hat: 1, toi: 10000 } as Record<string, number> });
  const by = (sb: ReturnType<typeof buildScoreboard>, id: string) => sb.skaters.find((s) => s.id === id)!;

  it('before the period starts every value is projected: HAT is rate x games, not n/a, and nobody is missing', () => {
    const me = team(roster(a), { rates: new Map([['a', hatRate()]]) });
    const sb = buildScoreboard({ gamesThrough: null, skaterCategories: ['g', 'hat'], goalieCategories: [], me, opponent: team(roster(x), { rates: new Map([['x', hatRate()]]) }) });
    expect(by(sb, 'hat').me.toDate).toBe(0);
    expect(by(sb, 'hat').me.remaining).toBeCloseTo(0.3, 12); // 0.1 per game x 3 games
    expect(by(sb, 'hat').me.final).toBeCloseTo(0.3, 12);
    expect(by(sb, 'hat').me.missing).toEqual([]);
    expect(sb.record.undetermined).toBe(0);
    const c = playerContributions(me, null, ['hat'])[0]!.categories.hat!;
    expect(c.toDate).toBe(0);
    expect(c.final).toBeCloseTo(0.3, 12);
  });

  it('mid-period: a skater who has not played yet is not missing in HAT; a 3-goal night is one actual hat trick', () => {
    // a played D1 with 3 goals; x's team played D1 but x did not appear
    const me = team(roster(a), { logs: new Map([['a', skaterLog(1, [goals(D1, 3)])]]), rates: new Map([['a', hatRate()]]) });
    const opp = team(roster(x), { logs: new Map([['x', skaterLog(2, [sRow(D1, 'm')])]]), rates: new Map([['x', hatRate()]]) });
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: ['g', 'hat'], goalieCategories: [], me, opponent: opp });
    expect(by(sb, 'hat').me).toMatchObject({ toDate: 1, missing: [] });
    expect(by(sb, 'hat').me.remaining).toBeCloseTo(0.2, 12);
    expect(by(sb, 'hat').me.final).toBeCloseTo(1.2, 12);
    expect(by(sb, 'hat').opponent).toMatchObject({ toDate: 0, missing: [] });
    expect(by(sb, 'hat').opponent.final).toBeCloseTo(0.2, 12);
    expect(by(sb, 'g').me).toEqual({ toDate: 3, remaining: 2, final: 5, missing: [] });
  });

  it('a night with no goals value leaves that skater\'s HAT unavailable (named, never a guess) while his other categories count', () => {
    const me = team(roster(a), { logs: new Map([['a', skaterLog(1, [goals(D1, null)])]]), rates: new Map([['a', hatRate()]]) });
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: ['a', 'hat'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(by(sb, 'hat').me.missing).toEqual(['a']);
    expect(by(sb, 'a').me).toMatchObject({ toDate: 1, missing: [] });
  });

  it('a fully played period is all actual: nothing remaining, final = actual', () => {
    const log = skaterLog(1, [goals(D1, 1), goals(D2, 0), goals(D3, 2)]);
    const me = team(roster(a), { logs: new Map([['a', log]]), rates: new Map([['a', hatRate()]]) });
    const sb = buildScoreboard({ gamesThrough: D3, skaterCategories: ['g', 'hat', 'atoi'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(by(sb, 'g').me).toEqual({ toDate: 3, remaining: 0, final: 3, missing: [] });
    expect(by(sb, 'hat').me).toEqual({ toDate: 0, remaining: 0, final: 0, missing: [] });
    expect(by(sb, 'atoi').me).toMatchObject({ toDate: 1000, remaining: null, final: 1000 });
    expect(playerContributions(me, D3, ['g'])[0]).toMatchObject({ actualGames: 3, remainingGames: 0 });
  });

  it('a night after gamesThrough is projected even when a row for it exists: data past the cutoff is never counted as actual', () => {
    const log = skaterLog(1, [goals(D1, 1), goals(D2, 4)]); // D2 is past the cutoff
    const me = team(roster(a), { logs: new Map([['a', log]]), rates: new Map([['a', hatRate()]]) });
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: ['g'], goalieCategories: [], me, opponent: team(roster(), {}) });
    expect(by(sb, 'g').me).toEqual({ toDate: 1, remaining: 2, final: 3, missing: [] }); // 1 actual + 1.0 x 2 projected, never the 4 goals of D2
  });
});
