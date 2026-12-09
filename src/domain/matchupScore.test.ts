import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import { expandSeats } from './optimizer.ts';
import { teamDays, type TeamRoster } from './matchupLineup.ts';
import { buildScoreboard, defaultMatchupPeriod, type TeamScoreInput } from './matchupScore.ts';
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
    expect(g.me).toEqual({ toDate: 2, remaining: 1, final: 3 }); // 2 actual + 2 games x 0.5
    expect(g.opponent).toEqual({ toDate: 0, remaining: 2, final: 2 }); // did not appear D1, 2 games x 1.0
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
    expect(sb.skaters[0]!.me).toEqual({ toDate: 0, remaining: 1.5, final: 1.5 });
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

describe('goalies: actuals only', () => {
  it('sums components then derives SV% and GAA; nothing is projected; unavailable is null', () => {
    const row = (date: string, v: number[]): GameLogRow => [date, 'OPP', 1, 'GKA', 'p', ...v] as GameLogRow;
    const me = team(roster(gkA), { logs: new Map([['gkA', goalieLog(9, [row(D1, [1, 1, 0, 0, 30, 32, 2, 3600, 0])])]]) });
    const opp = team(roster(gkB), {}); // no file
    const sb = buildScoreboard({ gamesThrough: D1, skaterCategories: [], goalieCategories: ['gs', 'w', 'svpct', 'gaa'], me, opponent: opp });
    const by = Object.fromEntries(sb.goalies.map((g) => [g.id, g]));
    expect(by.gs!.me).toBe(1);
    expect(by.svpct!.me).toBeCloseTo(30 / 32);
    expect(by.gaa!.me).toBe(2);
    expect(by.gs!.opponent).toBeNull();
    expect(sb.goalies.every((g) => g.outcome === 'Not projected')).toBe(true);
    // Nothing after the covered nights is projected or counted.
    expect(buildScoreboard({ gamesThrough: null, skaterCategories: [], goalieCategories: ['gs'], me, opponent: opp }).goalies[0]!.me).toBe(0);
  });
});

describe('defaultMatchupPeriod', () => {
  const R = (id: string, start: string, end: string) => ({ id, name: id, start, end });
  const rounds = [R('r1', '2027-02-22', '2027-03-07'), R('r2', '2027-03-08', '2027-03-21'), R('r3', '2027-03-22', '2027-04-04')];
  it('unreviewed dates: Next Week plus the hint', () => expect(defaultMatchupPeriod('2027-03-10', rounds, false)).toEqual({ kind: 'next-week', hint: true }));
  it('the active round wins and keeps its final day', () => {
    expect(defaultMatchupPeriod('2027-03-10', rounds, true)).toMatchObject({ kind: 'round', round: { id: 'r2' } });
    expect(defaultMatchupPeriod('2027-03-21', rounds, true)).toMatchObject({ round: { id: 'r2' } });
  });
  it('overlapping active rounds: the latest start wins', () => {
    expect(defaultMatchupPeriod('2027-03-10', [R('a', '2027-03-01', '2027-03-20'), R('b', '2027-03-09', '2027-03-12')], true)).toMatchObject({ round: { id: 'b' } });
  });
  it('otherwise the earliest round that starts after today inside the Next Week window; else Next Week', () => {
    // 2027-03-04 is a Thursday; Next Week is Mon 03-08 .. Sun 03-14, so r2 (starts 03-08) is chosen.
    expect(defaultMatchupPeriod('2027-03-04', [R('r2', '2027-03-08', '2027-03-21')], true)).toMatchObject({ round: { id: 'r2' } });
    expect(defaultMatchupPeriod('2027-01-04', rounds, true)).toEqual({ kind: 'next-week', hint: false });
    expect(defaultMatchupPeriod('2027-06-01', rounds, true)).toEqual({ kind: 'next-week', hint: false });
  });
  it('drops invalid rounds and never returns Full Playoffs', () => {
    expect(defaultMatchupPeriod('2027-03-10', [R('bad', '2027-03-20', '2027-03-01'), R('junk', 'x', 'y')], true)).toEqual({ kind: 'next-week', hint: false });
    expect(['round', 'next-week']).toContain(defaultMatchupPeriod('2027-03-10', rounds, true).kind);
  });
});
