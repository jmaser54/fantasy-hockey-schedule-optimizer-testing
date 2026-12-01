import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import { withCategoryStat } from '../domain/categoryStats.ts';
import { GOALIE_CATEGORIES, SKATER_CATEGORIES, type GoalieCategory, type ScoringSkaterCategory } from '../domain/scoring.ts';
import { availableGroups, defaultRankKey, GOALIE_COLS, STAT_CATEGORY, STAT_GROUPS, STAT_SHORT, unavailableStats, visibleStats } from './evaluatorFormat.ts';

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

  it('the default ranking order is the Player Rater, whichever categories are selected, and never an unselected Points', () => {
    for (const selected of [['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'], ['def'], ['hit'], ['pts', 'g'], []] as const) {
      expect(defaultRankKey(true, selected)).toBe('pr'); // the same for All and every position: the key does not depend on the position
    }
  });
  it('without a Player Rater (completed seasons) the fallback is Points only when Points is selected, else the first selected category', () => {
    expect(defaultRankKey(false, ['g', 'a', 'pts'])).toBe('points');
    expect(defaultRankKey(false, ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'])).toBe('goals'); // Points not selected
    expect(defaultRankKey(false, ['a', 'sog'])).toBe('assists');
    expect(defaultRankKey(false, ['def'])).toBe('defPoints');
    expect(defaultRankKey(false, [])).toBe('points');
  });
});
