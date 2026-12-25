import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import { teamDays } from './matchupLineup.ts';
import { buildScoreboard, projectedGames, projectionWrites, rosterProjectedGames, type TeamScoreInput } from './matchupScore.ts';
import { expandSeats } from './optimizer.ts';
import { player, sched, slots } from './testUtils.ts';

// Per-game limits of game-winning goals and hat tricks (PP-001, owner decision 2026-12-23): a finished game is a result, not an opportunity.
const dates = ['2027-03-01', '2027-03-02', '2027-03-03'];
const schedule = sched(dates.map((d) => [d, 'AAA', 'BBB'] as [string, string, string]));
const a = player('a', 'AAA', ['C']);
const ids = schedule.games.map((g) => g.id);
const log: GameLogFile = { version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: dates[0]!, nhlId: 1, kind: 'S', games: [[dates[0]!, 'BBB', 1, 'AAA', 'p', 3, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 1, 0, 0, 1200] as GameLogRow] };
/** 1 goal, 0.2 GWG and 0.1 hat tricks a game. */
const comps = { g: 10, a: 0, gwg: 2, hat: 1, ppp: 0, ppg: 0, shg: 0, shp: 0, toi: 12000 };
const scored = ['g', 'gwg', 'hat'];
const team = (edits: Record<string, Record<string, number>>): TeamScoreInput => ({
  days: teamDays(dates, { roster: { players: [a], current: new Set(['a']), intervals: [] }, base: {}, overrides: {} }, expandSeats(slots({ C: ['C'] })), schedule),
  logs: new Map([['a', log]]), rates: new Map([['a', { games: 10, c: comps }]]), goalieRates: new Map(), isDefenseman: () => false, isGoalie: () => false, scored,
  edited: (_p, game, cat) => edits[game]?.[cat],
});
const none: TeamScoreInput = { ...team({}), days: teamDays(dates, { roster: { players: [], current: new Set(), intervals: [] }, base: {}, overrides: {} }, expandSeats(slots({ C: ['C'] })), schedule) };
const board = (t: TeamScoreInput, through: string | null) => Object.fromEntries(buildScoreboard({ gamesThrough: through, skaterCategories: scored, goalieCategories: [], me: t, opponent: none }).skaters.map((r) => [r.id, r.me]));

describe('limits by remaining game', () => {
  const edits = { [ids[0]!]: { g: 9, gwg: 1, hat: 1 }, [ids[1]!]: { g: 6, gwg: 1, hat: 1 }, [ids[2]!]: { g: 0.6, gwg: 0.6, hat: 0.2 } };
  it('a finished game offers no opportunity and its edits stop counting; its actual result is not rewritten', () => {
    const t = team(edits);
    expect(board(t, null).hat!.remaining).toBeCloseTo(2.2, 10); // nothing played yet: three games
    const after = board(t, dates[0]!);
    expect(after.g!.toDate).toBe(3);
    expect(after.gwg!.toDate).toBe(1); // from the game log
    expect([after.g!.remaining, after.gwg!.remaining, after.hat!.remaining].map((v) => Number(v!.toFixed(10)))).toEqual([6.6, 1.6, 1.2]);
    const list = rosterProjectedGames(t, dates[0]!, () => [], schedule).get('a')!;
    expect(list.map((g) => g.date)).toEqual(dates.slice(1)); // the finished game cannot be opened
    expect(projectedGames(t, 'a', list).map((g) => g.categories.map((c) => c.max))).toEqual([[undefined, 1, 1], [undefined, 0.6, 0.6 / 3]]);
  });
  it('the matchup can never count more than the sum of the games\' own limits, whatever is stored', () => {
    const over = board(team({ [ids[1]!]: { g: 6, gwg: 5, hat: 2 }, [ids[2]!]: { g: 0.6, gwg: 5, hat: 2 } }), dates[0]!);
    expect([over.gwg!.remaining, over.hat!.remaining].map((v) => Number(v!.toFixed(10)))).toEqual([1.6, 1.2]);
  });
  it('what a save writes: reductions only, only for scored statistics, never on other games', () => {
    const t = team({});
    expect(projectionWrites(t, 'a', ids[1]!, { g: 0 })).toEqual([{ category: 'g', value: 0 }, { category: 'gwg', value: 0 }, { category: 'hat', value: 0 }]);
    expect(projectionWrites(t, 'a', ids[1]!, { g: 7 })).toEqual([{ category: 'g', value: 7 }]);
    expect(projectionWrites({ ...t, scored: ['g'] }, 'a', ids[1]!, { g: 0 })).toEqual([{ category: 'g', value: 0 }]);
    expect(projectionWrites(t, 'a', ids[1]!, { gwg: 1 })).toEqual([{ category: 'gwg', value: 1 }]);
    expect(projectionWrites({ ...t, scored: ['g', 'gwg'] }, 'a', ids[1]!, { g: 0.1, gwg: 0.1 })).toEqual([{ category: 'g', value: 0.1 }, { category: 'gwg', value: 0.1 }]); // typed together: it stands
    expect(projectionWrites({ ...t, scored: ['g', 'gwg'] }, 'a', ids[1]!, { gwg: null, g: 0 }).at(-1)).toEqual({ category: 'gwg', value: 0 }); // restored, then still held to the new Goals
  });
});
