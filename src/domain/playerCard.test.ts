import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, PlayerRaterFile } from '../data/format.ts';
import type { SkaterStatLine } from '../data/format.ts';
import { withCategoryStat } from './categoryStats.ts';
import { cardCategories, cardGameRows, cardSeasonRow, cardTable, cardTeamChanges, cardTimeline, formatCardValue, NOT_AVAILABLE, NOT_PLAYED } from './playerCard.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES } from './scoring.ts';

const base = { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-11-05', nhlId: 1 };
// G A PPP PPG SHG SHP SOG HIT BLK PIM +/- GWG FOW FOL TOI
const played = (date: string, v: (number | null)[], opp = 'BBB', home: 0 | 1 = 1): GameLogRow => [date, opp, home, 'AAA', 'p', ...v];
const skater = (games: GameLogRow[], d = false): GameLogFile => ({ ...base, kind: 'S', ...(d ? { d: true as const } : {}), games });
const goalie = (games: GameLogRow[]): GameLogFile => ({ ...base, kind: 'G', games });
const ALL_S = SKATER_CATEGORIES.map((c) => c.id);
const ALL_G = GOALIE_CATEGORIES.map((c) => c.id);
const cell = (f: GameLogFile, cat: string, col = 0) => cardTable(f, [cat]).rows[0]!.cells[col];

describe('cardTable: skaters', () => {
  // 2 goals (1 PP), 1 assist (a PP assist), a short-handed goal... G=3 PPG=1 SHG=1 PPP=2 SHP=1
  const game = played('2026-11-03', [3, 2, 2, 1, 1, 1, 6, 4, 2, 5, -2, 1, 8, 5, 1234]);
  const f = skater([game]);
  it('every skater category has a value for a complete game', () => {
    const t = cardTable(f, ALL_S);
    expect(t.rows.map((r) => r.id)).toEqual(ALL_S);
    expect(Object.fromEntries(t.rows.map((r) => [r.id, r.cells[0]]))).toEqual({
      g: '3', a: '2', pts: '5', ppg: '1', ppa: '1', ppp: '2', shg: '1', sha: '0', shp: '1', stpg: '2', stpa: '1', stp: '3', gwg: '1', hat: '1', def: '0',
      sog: '6', hit: '4', blk: '2', pim: '5', pm: '−2', fow: '8', fol: '5', atoi: '20:34',
    });
  });
  it('DEF is the points of a defenseman and 0 for a forward', () => {
    expect(cell(skater([game], true), 'def')).toBe('5');
    expect(cell(f, 'def')).toBe('0');
  });
  it('the derived categories equal the normalizer definitions (withCategoryStat) for the same game', () => {
    const line = { nhlId: 1, position: 'D', goals: 3, assists: 2, points: 5, ppGoals: 1, ppPoints: 2, shGoals: 1, shPoints: 1 } as unknown as SkaterStatLine;
    const w = withCategoryStat(line, () => 1);
    const t = Object.fromEntries(cardTable(skater([game], true), ALL_S).rows.map((r) => [r.id, Number(r.cells[0]!.replace('−', '-'))]));
    expect([t.ppa, t.sha, t.stpg, t.stpa, t.stp, t.def]).toEqual([w.ppAssists, w.shAssists, w.stGoals, w.stAssists, w.stPoints, w.defPoints]);
  });
  it('an actual zero is 0, +/- formats like the tables, and a game with no ice-time field is n/a', () => {
    const zero = skater([played('2026-11-03', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 900])]);
    expect(cardTable(zero, ALL_S).rows.every((r) => r.id === 'atoi' || r.cells[0] === '0')).toBe(true);
    expect(cell(skater([played('2026-11-03', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 900])]), 'pm')).toBe('+3');
    expect(cell(skater([played('2026-11-03', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, null])]), 'atoi')).toBe(NOT_AVAILABLE);
    expect(cell(zero, 'atoi')).toBe('15:00');
    expect(cell(zero, 'hat')).toBe('0');
  });
  it('GWG, FOW and FOL not available for an older stored game are n/a, never 0; the other categories of that game are real', () => {
    const old = skater([played('2026-10-03', [1, 0, 0, 0, 1, 0, 3, 1, 1, 0, 0, null, null, null, 1000])]);
    expect([cell(old, 'gwg'), cell(old, 'fow'), cell(old, 'fol')]).toEqual([NOT_AVAILABLE, NOT_AVAILABLE, NOT_AVAILABLE]);
    expect(cell(old, 'g')).toBe('1');
    expect(cell(old, 'shg')).toBe('1');
  });
  it('a hat trick needs 3 goals', () => {
    expect(cell(skater([played('d', [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]), 'hat')).toBe('0');
    expect(cell(skater([played('d', [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]), 'hat')).toBe('1');
  });
});

describe('cardTable: goalies', () => {
  // GS W L OTL SV SA GA TOI SO
  const win = played('2026-11-01', [1, 1, 0, 0, 30, 31, 1, 3600, 0]);
  const shutout = played('2026-11-02', [1, 1, 0, 0, 25, 25, 0, 3600, 1]);
  const relief = played('2026-11-03', [0, 0, 0, 0, 8, 8, 0, 1800, 0]);
  const pulled = played('2026-11-04', [1, 0, 0, 0, 10, 13, 3, 1500, 0]);
  const f = goalie([win, shutout, relief, pulled]);
  it('every goalie category, newest game first', () => {
    const t = cardTable(f, ALL_G);
    expect(t.columns.map((c) => c.date)).toEqual(['2026-11-04', '2026-11-03', '2026-11-02', '2026-11-01']);
    const col = (i: number) => Object.fromEntries(t.rows.map((r) => [r.id, r.cells[i]]));
    expect(col(3)).toEqual({ gs: '1', w: '1', l: '0', otl: '0', sv: '30', ga: '1', svpct: '.968', gaa: '1.00', so: '0' });
    expect(col(2)).toEqual({ gs: '1', w: '1', l: '0', otl: '0', sv: '25', ga: '0', svpct: '1.000', gaa: '0.00', so: '1' });
  });
  it('a relief appearance without an official result gets no win, loss or OTL, and no shutout', () => {
    const t = cardTable(f, ['gs', 'w', 'l', 'otl', 'so']);
    expect(t.rows.map((r) => r.cells[1])).toEqual(['0', '0', '0', '0', '0']);
  });
  it('single-game SV% and GAA: SV / SA and GA x 3600 / TOI; no shots against is n/a', () => {
    expect(cell(f, 'svpct', 0)).toBe('.769'); // 10 / 13
    expect(cell(f, 'gaa', 0)).toBe('7.20'); // 3 goals in 1500 s
    expect(cell(goalie([played('d', [0, 0, 0, 0, 0, 0, 0, 600, 0])]), 'svpct')).toBe(NOT_AVAILABLE);
    expect(cell(goalie([played('d', [1, 0, 0, 0, 5, 6, 1, 0, 0])]), 'gaa')).toBe(NOT_AVAILABLE);
  });
  it('a shutout not recorded for an older stored game is n/a, not 0', () => {
    expect(cell(goalie([played('d', [1, 1, 0, 0, 20, 20, 0, 3600, null])]), 'so')).toBe(NOT_AVAILABLE);
  });
});

describe('cardTable: games played, missed and unavailable', () => {
  const f = skater([played('2026-11-01', [1, 0, 0, 0, 1, 0, 3, 1, 1, 0, 0, 0, 0, 0, 1000]), ['2026-11-02', 'CCC', 0, 'AAA', 'm'], ['2026-11-03', 'DDD', 1, 'AAA', 'u']]);
  it('a team game the player missed is — in every cell; an unstored game is n/a in every cell; neither is 0', () => {
    const t = cardTable(f, ['g', 'a', 'sog', 'atoi']);
    expect(t.columns.map((c) => c.status)).toEqual(['u', 'm', 'p']);
    for (const r of t.rows) expect(r.cells.slice(0, 2)).toEqual([NOT_AVAILABLE, NOT_PLAYED]);
    expect(t.rows.find((r) => r.id === 'g')!.cells[2]).toBe('1');
  });
  it('columns carry the date, the opponent and home / away', () => {
    expect(cardTable(f, ['g']).columns[1]).toEqual({ date: '2026-11-02', opponent: 'CCC', home: false, team: 'AAA', status: 'm' });
  });
});

describe('cardCategories and formatting', () => {
  it('keeps League Settings order and drops what does not belong to this kind', () => {
    expect(cardCategories('S', ['sog', 'g', 'w', 'a'])).toEqual(['sog', 'g', 'a']);
    expect(cardCategories('G', ['sog', 'w', 'svpct', 'gs'])).toEqual(['w', 'svpct', 'gs']);
    expect(cardTable(skater([]), ['hit', 'g']).rows.map((r) => r.id)).toEqual(['hit', 'g']);
  });
  it('formats +/-, m:ss, SV% and GAA', () => {
    expect(formatCardValue('signed', -4)).toBe('−4');
    expect(formatCardValue('mmss', 59)).toBe('0:59');
    expect(formatCardValue('svpct', 0.9)).toBe('.900');
    expect(formatCardValue('gaa', 2.456)).toBe('2.46');
  });
});

describe('cardGameRows: one row per game, newest first', () => {
  const older = played('2026-11-01', [0, 0, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0, 0, 0, 900], 'XXX', 0);
  const missed: GameLogRow = ['2026-11-03', 'YYY', 1, 'AAA', 'm'];
  const newer = played('2026-11-05', [2, 1, 1, 1, 0, 0, 5, 0, 0, 2, 1, 0, 0, 0, 1200]);
  const f = skater([older, missed, newer]);
  const t = cardGameRows(f, ['sog', 'g', 'pm']);
  it('has ATOI first, then the League Settings categories in the given order', () => {
    expect(t.categories.map((c) => c.id)).toEqual(['atoi', 'sog', 'g', 'pm']);
  });
  it('lists the games newest first with date and opponent', () => {
    expect(t.games.map((g) => [g.date, g.opponent, g.home])).toEqual([['2026-11-05', 'BBB', true], ['2026-11-03', 'YYY', true], ['2026-11-01', 'XXX', false]]);
  });
  it('shows a real zero as 0 and a missed team game as the did-not-play mark', () => {
    expect(t.games[0]!.cells).toEqual(['20:00', '5', '2', '+1']);
    expect(t.games[1]!.cells).toEqual([NOT_PLAYED, NOT_PLAYED, NOT_PLAYED, NOT_PLAYED]);
    expect(t.games[2]!.cells).toEqual(['15:00', '2', '0', '0']);
  });
  it('holds exactly the values of cardTable', () => {
    const byCat = cardTable(f, ['atoi', 'sog', 'g', 'pm']);
    t.categories.forEach((_c, ci) => t.games.forEach((g, gi) => expect(g.cells[ci]).toBe(byCat.rows[ci]!.cells[gi])));
  });
});

describe('cardGameRows: ATOI is the first statistical column (Player Card only)', () => {
  const g = played('2026-11-05', [2, 1, 1, 1, 0, 0, 5, 0, 0, 2, 1, 0, 0, 0, 1200]);
  const f = skater([g]);
  it('moves a selected ATOI to the front without repeating it, keeping the rest in order', () => {
    expect(cardGameRows(f, ['sog', 'atoi', 'g']).categories.map((c) => c.id)).toEqual(['atoi', 'sog', 'g']);
  });
  it('adds ATOI first when it is not selected', () => {
    const t = cardGameRows(f, ['sog', 'g']);
    expect(t.categories.map((c) => c.id)).toEqual(['atoi', 'sog', 'g']);
    expect(t.games[0]!.cells).toEqual(['20:00', '5', '2']);
  });
  it('does not touch the selected order itself or a goalie card', () => {
    const sel = ['sog', 'atoi', 'g'];
    cardGameRows(f, sel);
    expect(sel).toEqual(['sog', 'atoi', 'g']);
    expect(cardGameRows(goalie([['2026-11-05', 'BBB', 1, 'AAA', 'p', 1, 1, 0, 0, 20, 22, 2, 3600, 0]]), ['w', 'sv']).categories.map((c) => c.id)).toEqual(['w', 'sv']);
  });
});

describe('cardSeasonRow: the complete season values, not the games shown', () => {
  // GP G A PTS PPP SHP SOG HIT BLK PIM +/- FOW TOI PPG SHG GWG FOL HAT
  const file = {
    skaters: {
      'nhl-1': { pos: 'F', s: [20, 10, 15, 25, 8, 2, 60, 12, 6, 8, -3, 100, 24000, 4, 1, 2, 90, 1] },
      'nhl-2': { pos: 'D', s: [10, 1, 4, 5, 1, 0, 20, 10, 15, 2, 5, 0, 15000, 0, 0, 0, 0, 0] },
    },
    goalies: { 'nhl-3': { s: [20, 18, 9, 480, 520, 40, 72000, 2, 7, 2] } },
  } as unknown as PlayerRaterFile;
  const ALL = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'gwg', 'hat', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'fol', 'atoi'];
  it('gives every skater category its season total, derived ones from the totals', () => {
    const row = cardSeasonRow(file, 1, 'S', ALL)!;
    expect(Object.fromEntries(ALL.map((c, i) => [c, row[i]]))).toEqual({
      g: '10', a: '15', pts: '25', ppg: '4', ppa: '4', ppp: '8', shg: '1', sha: '1', shp: '2', stpg: '5', stpa: '5', stp: '10', gwg: '2', hat: '1', def: '0', sog: '60', hit: '12', blk: '6', pim: '8', pm: '−3', fow: '100', fol: '90', atoi: '20:00',
    });
  });
  it('counts a defenseman\'s points as DEF and averages time on ice per game', () => {
    const row = cardSeasonRow(file, 2, 'S', ['def', 'pm', 'atoi'])!;
    expect(row).toEqual(['5', '+5', '25:00']);
  });
  it('keeps the requested column order', () => {
    expect(cardSeasonRow(file, 1, 'S', ['atoi', 'g', 'sog'])).toEqual(['20:00', '10', '60']);
  });
  it('recomputes a goalie\'s rates from the season totals', () => {
    const row = cardSeasonRow(file, 3, 'G', ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'])!;
    expect(row).toEqual(['18', '9', '7', '2', '480', '40', '.923', '2.00', '2']);
  });
  it('is n/a (never 0) for a value the file lacks, and absent without a season row', () => {
    const old = { skaters: { 'nhl-1': { pos: 'F', s: [20, 10, 15, 25, 8, 2, 60, 12, 6, 8, -3, 100, 24000] } }, goalies: {} } as unknown as PlayerRaterFile;
    expect(cardSeasonRow(old, 1, 'S', ['g', 'ppg', 'hat', 'fol', 'atoi'])).toEqual(['10', 'n/a', 'n/a', 'n/a', '20:00']);
    expect(cardSeasonRow(file, 99, 'S', ['g'])).toBeUndefined();
    expect(cardSeasonRow(undefined, 1, 'S', ['g'])).toBeUndefined();
  });
});

describe('cardTeamChanges', () => {
  // Newest first, as the card lists them.
  const g = (date: string, team: string) => ({ date, team });
  const games = [g('2026-12-15', 'NSH'), g('2026-12-13', 'NSH'), g('2026-11-28', 'WPG'), g('2026-11-26', 'WPG')];

  it('marks nothing when every game is for one team', () => {
    expect(cardTeamChanges([g('2026-11-28', 'WPG'), g('2026-11-26', 'WPG')]).size).toBe(0);
    expect(cardTeamChanges([]).size).toBe(0);
  });

  it('sits directly above the latest game for the old team, with the directory date when it falls between the two teams\' games', () => {
    const m = cardTeamChanges(games, [{ team: 'WPG', to: '2026-12-04' }, { team: 'NSH', from: '2026-12-05' }]);
    expect([...m.keys()]).toEqual([2]);
    expect(m.get(2)).toEqual({ before: 'WPG', after: 'NSH', lastBefore: '2026-11-28', firstAfter: '2026-12-13', date: '2026-12-05' });
  });

  it('accepts a roster date on the first game day for the new team, and rejects one that contradicts the games', () => {
    expect(cardTeamChanges(games, [{ team: 'WPG' }, { team: 'NSH', from: '2026-12-13' }]).get(2)!.date).toBe('2026-12-13');
    // After his first game for the new team, or on / before his last game for the old one: no date.
    expect(cardTeamChanges(games, [{ team: 'WPG' }, { team: 'NSH', from: '2026-12-14' }]).get(2)!.date).toBeUndefined();
    expect(cardTeamChanges(games, [{ team: 'WPG' }, { team: 'NSH', from: '2026-11-28' }]).get(2)!.date).toBeUndefined();
  });

  it('keeps the marker without a date when the directory has no matching move', () => {
    expect(cardTeamChanges(games).get(2)!.date).toBeUndefined();
    expect(cardTeamChanges(games, [{ team: 'NSH' }]).get(2)!.date).toBeUndefined();
    // The directory went WPG -> MIN -> NSH (no games for MIN): not the WPG -> NSH move the games show.
    const via = [{ team: 'WPG', to: '2026-12-01' }, { team: 'MIN', from: '2026-12-02', to: '2026-12-06' }, { team: 'NSH', from: '2026-12-07' }];
    expect(cardTeamChanges(games, via).get(2)).toEqual({ before: 'WPG', after: 'NSH', lastBefore: '2026-11-28', firstAfter: '2026-12-13' });
  });

  it('marks every change for a player who moved more than once, each with its own date', () => {
    const back = [g('2026-12-20', 'AAA'), g('2026-12-10', 'BBB'), g('2026-12-08', 'BBB'), g('2026-11-30', 'AAA')];
    const stints = [{ team: 'AAA', to: '2026-12-02' }, { team: 'BBB', from: '2026-12-03', to: '2026-12-14' }, { team: 'AAA', from: '2026-12-15' }];
    const m = cardTeamChanges(back, stints);
    expect([...m.entries()].map(([i, c]) => [i, c.before, c.after, c.date])).toEqual([[1, 'BBB', 'AAA', '2026-12-15'], [3, 'AAA', 'BBB', '2026-12-03']]);
  });

  it('marks the change across missed and unavailable rows, which carry their stint\'s team', () => {
    const file = skater([
      ['2026-11-01', 'BBB', 1, 'WPG', 'p', ...Array(15).fill(0)],
      ['2026-11-03', 'CCC', 0, 'WPG', 'm'],
      ['2026-11-09', 'DDD', 1, 'NSH', 'u'],
      ['2026-11-11', 'EEE', 1, 'NSH', 'p', ...Array(15).fill(0)],
    ]);
    const m = cardTeamChanges(cardGameRows(file, ['g']).games, [{ team: 'WPG', to: '2026-11-05' }, { team: 'NSH', from: '2026-11-06' }]);
    expect([...m.keys()]).toEqual([2]);
    expect(m.get(2)!.date).toBe('2026-11-06');
  });
});

describe('cardTimeline: the game timeline with the directory\'s team history', () => {
  const zero = Array(15).fill(0);
  const p = (date: string, team: string): GameLogRow => [date, 'OPP', 1, team, 'p', ...zero];
  // Team games by team (the schedule), oldest first.
  const SCHEDULE: Record<string, string[]> = {
    DET: ['2026-10-06', '2026-10-26', '2026-10-29', '2026-11-05', '2026-11-21', '2026-11-25'],
    MTL: ['2026-10-07', '2026-11-20', '2026-11-23', '2026-11-28', '2026-12-14'],
  };
  const teamGames = (team: string, a: string, b: string) => (SCHEDULE[team] ?? []).filter((d) => d >= a && d <= b).map((date) => ({ date, opponent: 'XXX', home: true }));
  // Larkin: played DET 10/06 and 10/26, injured, on the MTL roster from 11/23, played every MTL game since. The published log has no row between 10/26 and 11/23.
  const larkin: GameLogFile = { ...base, gamesThrough: '2026-12-14', kind: 'S', games: [p('2026-10-06', 'DET'), p('2026-10-26', 'DET'), p('2026-11-23', 'MTL'), p('2026-11-28', 'MTL'), p('2026-12-14', 'MTL')] };
  const stints = [{ team: 'DET', to: '2026-11-22' }, { team: 'MTL', from: '2026-11-23' }];
  const view = (t: { file: GameLogFile }) => [...t.file.games].reverse().map((r) => `${r[0].slice(5)} ${r[3]} ${r[4]}`);

  it('lists the old team\'s games he missed while still on its roster (the Larkin gap), then marks the move on the new team\'s roster date', () => {
    const t = cardTimeline(larkin, stints, teamGames, true);
    expect(view(t)).toEqual(['12-14 MTL p', '11-28 MTL p', '11-23 MTL p', '11-21 DET m', '11-05 DET m', '10-29 DET m', '10-26 DET p', '10-06 DET p']);
    expect([...t.moves]).toEqual([[3, { before: 'DET', after: 'MTL', lastBefore: '2026-11-21', firstAfter: '2026-11-23', date: '2026-11-23' }]]);
    // Every added game is a non-appearance with "—" cells, never a played game.
    expect(cardGameRows(t.file, ['g']).games.filter((g) => g.status === 'm').every((g) => g.cells[0] === NOT_PLAYED)).toBe(true);
  });

  it('adds the games as not available (n/a) when the log may be missing an appearance', () => {
    const t = cardTimeline(larkin, stints, teamGames, false);
    expect(view(t).filter((r) => r.includes('DET') && !r.endsWith('p'))).toEqual(['11-21 DET u', '11-05 DET u', '10-29 DET u']);
  });

  it('lists the new team\'s games before his first appearance from its roster date, and puts the marker on that date', () => {
    const late = { ...larkin, games: [p('2026-10-06', 'DET'), p('2026-11-28', 'MTL')] };
    const t = cardTimeline(late, [{ team: 'DET', to: '2026-11-19' }, { team: 'MTL', from: '2026-11-20' }], teamGames, true);
    expect(view(t)).toEqual(['12-14 MTL m', '11-28 MTL p', '11-23 MTL m', '11-20 MTL m', '11-05 DET m', '10-29 DET m', '10-26 DET m', '10-06 DET p']);
    expect(t.moves.get(4)?.date).toBe('2026-11-20');
  });

  it('marks a move whose new team has not played yet at the top', () => {
    const t = cardTimeline({ ...larkin, gamesThrough: '2026-12-14', games: [p('2026-10-06', 'DET'), p('2026-10-26', 'DET')] }, [{ team: 'DET', to: '2026-12-13' }, { team: 'MTL', from: '2026-12-14' }], teamGames, true);
    expect(view(t)[0]).toBe('12-14 MTL m');
    expect(t.moves.get(1)).toMatchObject({ before: 'DET', after: 'MTL', date: '2026-12-14' });
  });

  it('starts at the roster date of his first team and marks that move below the oldest game', () => {
    const t = cardTimeline({ ...larkin, games: [p('2026-11-28', 'MTL'), p('2026-12-14', 'MTL')] }, stints, teamGames, true);
    expect(view(t)).toEqual(['12-14 MTL p', '11-28 MTL p', '11-23 MTL m']);
    expect([...t.moves]).toEqual([[3, { before: 'DET', after: 'MTL', lastBefore: '', firstAfter: '2026-11-23', date: '2026-11-23' }]]);
  });

  it('marks every move for a player who moved twice, including a team he never played for', () => {
    const SCHED: Record<string, string[]> = { OTT: ['2026-10-10', '2026-10-20'], MIN: ['2026-10-25', '2026-11-01'], VAN: ['2026-11-05', '2026-11-12'] };
    const tg = (team: string, a: string, b: string) => (SCHED[team] ?? []).filter((d) => d >= a && d <= b).map((date) => ({ date, opponent: 'XXX', home: false }));
    const f: GameLogFile = { ...base, gamesThrough: '2026-11-12', kind: 'S', games: [p('2026-10-10', 'OTT'), p('2026-11-12', 'VAN')] };
    const t = cardTimeline(f, [{ team: 'OTT', to: '2026-10-22' }, { team: 'MIN', from: '2026-10-23', to: '2026-11-02' }, { team: 'VAN', from: '2026-11-03' }], tg, true);
    expect(view(t)).toEqual(['11-12 VAN p', '11-05 VAN m', '11-01 MIN m', '10-25 MIN m', '10-20 OTT m', '10-10 OTT p']);
    expect([...t.moves].map(([i, m]) => [i, `${m.before}>${m.after} ${m.date}`])).toEqual([[4, 'OTT>MIN 2026-10-23'], [2, 'MIN>VAN 2026-11-03']]);
  });

  it('keeps the published log, and game-only markers, when the history is missing or contradicts a game', () => {
    expect(cardTimeline(larkin, undefined, teamGames, true).file).toBe(larkin);
    expect(cardTimeline(larkin, [{ team: 'MTL' }], teamGames, true).file).toBe(larkin);
    // The roster date is after his first MTL game: the history disagrees with the games.
    const off = cardTimeline(larkin, [{ team: 'DET', to: '2026-11-24' }, { team: 'MTL', from: '2026-11-25' }], teamGames, true);
    expect(off.file).toBe(larkin);
    expect([...off.moves]).toEqual([[3, { before: 'DET', after: 'MTL', lastBefore: '2026-10-26', firstAfter: '2026-11-23' }]]);
  });

  it('leaves a one-team player\'s log exactly as published', () => {
    const one: GameLogFile = { ...base, kind: 'S', games: [p('2026-10-06', 'DET'), ['2026-10-26', 'OPP', 0, 'DET', 'm'], p('2026-10-29', 'DET')] };
    const t = cardTimeline(one, undefined, teamGames, true);
    expect(t.file).toBe(one);
    expect(t.moves.size).toBe(0);
  });
});
