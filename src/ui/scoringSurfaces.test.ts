import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import { withCategoryStat } from '../domain/categoryStats.ts';
import { rankPlayers } from '../domain/evaluator.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES, type GoalieCategory, type ScoringSkaterCategory } from '../domain/scoring.ts';
import { availableGroups, GOALIE_COLS, rankMixed, STAT_CATEGORY, STAT_GROUPS, STAT_SHORT, unavailableStats, visibleStats } from './evaluatorFormat.ts';

const allSkater = SKATER_CATEGORIES.map((c) => c.id);
const allGoalie = GOALIE_CATEGORIES.map((c) => c.id);
/** The skater categories that show a column: what the tables present for a league's selection (group All). */
const shownCats = (selected: readonly ScoringSkaterCategory[]) => visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, selected).map((k) => STAT_CATEGORY[k]);
const goalieShown = (selected: readonly GoalieCategory[], group?: string) => GOALIE_COLS.filter((c) => !!c.cat && selected.includes(c.cat) && (!group || c.group === group)).map((c) => c.cat);

describe('League Settings categories reach every player-stat table', () => {
  it('every skater category has exactly one column in the All group (nothing is silently omitted)', () => {
    expect([...shownCats(allSkater)].sort()).toEqual([...allSkater].sort());
    const stats = STAT_GROUPS.find((g) => g.id === 'all')!.stats.filter((k) => STAT_CATEGORY[k]);
    expect(new Set(stats.map((k) => STAT_CATEGORY[k])).size).toBe(stats.length);
    for (const k of stats) expect(STAT_SHORT[k]).toBeTruthy();
  });
  it('every goalie category has a column, and the default new-user goalie categories (W, SV%, GAA, SO) all show', () => {
    expect(goalieShown(allGoalie).sort()).toEqual([...allGoalie].sort());
    expect(goalieShown(['w', 'svpct', 'gaa', 'so']).sort()).toEqual(['gaa', 'so', 'svpct', 'w']);
    for (const c of GOALIE_COLS) if (c.cat) expect(c.group).toBeTruthy();
  });
  it('a league WITH D points shows DEF; one without it does not (and shows no unselected category)', () => {
    const withDef: ScoringSkaterCategory[] = ['g', 'a', 'def', 'sog'];
    const withoutDef: ScoringSkaterCategory[] = ['g', 'a', 'sog'];
    expect(shownCats(withDef)).toEqual(['g', 'a', 'def', 'sog']);
    expect(shownCats(withoutDef)).toEqual(['g', 'a', 'sog']);
    expect(visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, withDef)).toContain('defPoints');
    expect(visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, withoutDef)).not.toContain('defPoints');
  });
  it('several league configurations: columns are exactly the selection (the new-user set, the full set, a special-teams league, a goalie-only mix)', () => {
    const configs: ScoringSkaterCategory[][] = [
      ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'],
      allSkater,
      ['ppg', 'ppa', 'shg', 'sha', 'stpg', 'stpa', 'stp', 'gwg', 'hat'],
      ['pts', 'fol', 'atoi', 'pm', 'pim'],
      ['def'],
    ];
    for (const sel of configs) expect([...shownCats(sel)].sort()).toEqual([...sel].sort());
    expect(goalieShown(['gs', 'l', 'otl', 'ga']).sort()).toEqual(['ga', 'gs', 'l', 'otl']);
    expect(goalieShown(['w', 'so', 'sv'], 'scoring').sort()).toEqual(['so', 'w']);
  });
  it('stat groups are offered only when they keep a column', () => {
    expect(availableGroups(['def'], false).map((g) => g.id)).toEqual(['scoring', 'all']);
    expect(availableGroups(['hit'], false).map((g) => g.id)).toEqual(['peripherals', 'all']);
    expect(availableGroups(['pm'], true).map((g) => g.id)).toEqual(['rates', 'research', 'all']);
  });
  it('a selected category the season\'s data lacks is reported, not silently dashed', () => {
    const cur = [withCategoryStat({ nhlId: 1, name: 'A', teams: ['X'], position: 'C', gamesPlayed: 5, goals: 1, assists: 1, points: 2, plusMinus: 0, penaltyMinutes: 0, ppPoints: 1, shPoints: 0, shots: 1, hits: 0, blockedShots: 0, faceoffWins: 0, shootingPct: 0, faceoffWinPct: null, toiPerGame: 1, ppGoals: 1, shGoals: 0, gameWinningGoals: 0, faceoffLosses: 0 } as SkaterStatLine, () => 0)];
    const past = cur.map((s) => withCategoryStat({ ...s, ppGoals: undefined, shGoals: undefined, gameWinningGoals: undefined, faceoffLosses: undefined }));
    const shown = visibleStats(STAT_GROUPS.find((g) => g.id === 'all')!.stats, ['pts', 'ppg', 'gwg', 'stp', 'def', 'hat', 'fol']);
    expect(unavailableStats(shown, cur)).toEqual([]);
    expect(unavailableStats(shown, past)).toEqual(['ppGoals', 'gameWinningGoals', 'hatTricks', 'faceoffLosses']);
    expect(unavailableStats(shown, [])).toEqual([]);
  });
});

const sk = (nhlId: number, name: string, gamesPlayed: number, points: number, position: SkaterStatLine['position'] = 'C'): SkaterStatLine =>
  withCategoryStat({ nhlId, name, teams: ['X'], position, gamesPlayed, goals: points, assists: 0, points, plusMinus: 0, penaltyMinutes: 0, ppPoints: 0, shPoints: 0, shots: 0, hits: 0, blockedShots: 0, faceoffWins: 0, shootingPct: null, faceoffWinPct: null, toiPerGame: 0 });

describe('comparison players in Player Rankings: placed by value, ranked like the filtered list', () => {
  // Per game (benchmark 1 GP): A 1.0, B 0.5, C 2.0 (only 3 GP, below a Min GP of 10), D 0.25 (a D-man).
  const players = [sk(1, 'A', 20, 20), sk(2, 'B', 20, 10), sk(3, 'C', 3, 6), sk(4, 'D', 20, 5, 'D')];
  const rank = (o: object) => rankPlayers(players, { stat: 'points', benchmarkGp: 1, minGamesPlayed: 10, ...o }).map((r) => `${r.name}:${r.rank}`);

  it('without comparison players the filters decide the rows', () => {
    expect(rank({})).toEqual(['A:1', 'B:2', 'D:3']);
    expect(rank({ positions: ['D'] })).toEqual(['D:1']);
  });
  it('a comparison player the Min GP or position filter excludes is added in sorted position without moving anyone else\'s rank', () => {
    expect(rank({ alwaysInclude: new Set([3]) })).toEqual(['C:1', 'A:1', 'B:2', 'D:3']); // C (2.0) sits first and would rank 1; A keeps 1
    expect(rank({ alwaysInclude: new Set([3]), direction: 'asc' })).toEqual(['D:1', 'B:2', 'A:3', 'C:4']);
    expect(rank({ positions: ['D'], alwaysInclude: new Set([1]) })).toEqual(['A:1', 'D:1']);
  });
  it('a comparison player already in the list is just ranked (nothing is added twice)', () => {
    expect(rank({ alwaysInclude: new Set([1, 2]) })).toEqual(['A:1', 'B:2', 'D:3']);
  });
  it('the sorting basis decides where a comparison player sits: normalized (per-game) or actual totals', () => {
    // Under Regular Stats the actual points decide: A 20, B 10, C 6, D 5. Under Normalized: C 2.0 first.
    const actual = rankPlayers(players, { stat: 'points', benchmarkGp: 1, minGamesPlayed: 10, alwaysInclude: new Set([3]), sortBy: 'actual' }).map((r) => r.name);
    const normalized = rankPlayers(players, { stat: 'points', benchmarkGp: 1, minGamesPlayed: 10, alwaysInclude: new Set([3]), sortBy: 'normalized' }).map((r) => r.name);
    expect(actual).toEqual(['A', 'B', 'C', 'D']);
    expect(normalized).toEqual(['C', 'A', 'B', 'D']);
  });
  it('the All table (skaters and goalies) places and ranks extras the same way', () => {
    const rows = [
      { name: 'A', gamesPlayed: 20, v: 5 },
      { name: 'G', gamesPlayed: 20, v: 4 },
      { name: 'C', gamesPlayed: 3, v: 4.5 }, // comparison player below Min GP
      { name: 'B', gamesPlayed: 20, v: 3 },
    ];
    const out = rankMixed(rows, (r) => r.v, 'desc', (r) => r.name === 'C').map((r) => `${r.name}:${r.rank}`);
    expect(out).toEqual(['A:1', 'C:2', 'G:2', 'B:3']);
    expect(rankMixed(rows, (r) => r.v, 'asc', (r) => r.name === 'C').map((r) => `${r.name}:${r.rank}`)).toEqual(['B:1', 'G:2', 'C:3', 'A:3']);
    expect(rankMixed(rows.filter((r) => r.name !== 'C'), (r) => r.v, 'desc').map((r) => `${r.name}:${r.rank}`)).toEqual(['A:1', 'G:2', 'B:3']);
  });
});
