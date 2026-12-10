import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import { expandSeats } from './optimizer.ts';
import { teamDays, type TeamRoster } from './matchupLineup.ts';
import { buildScoreboard, playerContributions, type TeamScoreInput } from './matchupScore.ts';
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
// goalie row values: gs w l otl sv sa ga toi so
const goalieLog = (nhlId: number, games: GameLogRow[]): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: D1, nhlId, kind: 'G', games });
const rate = (g: number, toi: number, games = 10) => ({ games, c: { g, a: 0, toi } as Record<string, number> });

const roster = (...ps: ReturnType<typeof player>[]): TeamRoster => ({ players: ps, current: new Set(ps.map((p) => p.id)), intervals: [] });
const team = (r: TeamRoster, extra: Partial<TeamScoreInput>): TeamScoreInput => ({
  days: teamDays(dates, { roster: r, base: {}, overrides: {} }, seats, schedule),
  logs: new Map(), rates: new Map(), isDefenseman: () => false, isGoalie: (id) => id.startsWith('gk'), ...extra,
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
    expect(sb.record).toEqual({ wins: 1, losses: 1, ties: 0, undetermined: 0 });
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

describe('goalies: undetermined', () => {
  it('lists the league goalie categories with no totals, winners or appearances, whatever the goalies did', () => {
    const row = (date: string, v: number[]): GameLogRow => [date, 'OPP', 1, 'GKA', 'p', ...v] as GameLogRow;
    const me = team(roster(gkA), { logs: new Map([['gkA', goalieLog(9, [row(D1, [1, 1, 0, 0, 30, 32, 2, 3600, 0])])]]) });
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: [], goalieCategories: ['gs', 'w', 'svpct', 'gaa'], me, opponent: team(roster(gkB), {}) });
    expect(sb.goalies.map((g) => g.id)).toEqual(['gs', 'w', 'svpct', 'gaa']);
    for (const g of sb.goalies) expect(Object.keys(g).sort()).toEqual(['id', 'label', 'lower', 'title']); // nothing numeric to show or compare
    expect(sb.record).toMatchObject({ wins: 0, losses: 0, ties: 0 });
  });
});

describe('missing data: partial totals, never zero (Last Season regression)', () => {
  const b2 = player('b2', 'AAA', ['C']);
  const seats2 = expandSeats(slots({ C: [2, ['C']] }));
  const teamTwo = (ps: ReturnType<typeof player>[], extra: Partial<TeamScoreInput>): TeamScoreInput => ({
    days: teamDays(dates, { roster: roster(...ps), base: {}, overrides: {} }, seats2, schedule),
    logs: new Map(), rates: new Map(), isDefenseman: () => false, isGoalie: () => false, ...extra,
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
  it('a partial category decides no winner and is not in the record', () => {
    const sb = buildScoreboard(input(noRateTeam(), teamTwo([x], { rates: new Map([['x', rate(0, 100)]]) })));
    const col = sb.summary.columns[0]!;
    expect(col.winner).toBeNull();
    expect(col.delta).toBeNull();
    expect(col.incoming).toBe(1.5); // shown, marked partial by the page
    expect(sb.record).toEqual({ wins: 0, losses: 0, ties: 0, undetermined: 1 });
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
