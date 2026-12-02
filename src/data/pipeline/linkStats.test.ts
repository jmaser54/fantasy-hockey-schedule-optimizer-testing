import { describe, expect, it } from 'vitest';
import { linkStatsToDirectory } from './linkStats.ts';
import type { PlayersFile, SkaterStatLine } from '../format.ts';
type Player = PlayersFile['players'][number];

const p = (o: Partial<Player> & { id: string; name: string; team: string }) => ({ positions: ['D'], eligibilitySource: 'espn', ...o }) as Player;
const s = (nhlId: number, name: string, teams: string[]) => ({ nhlId, name, teams }) as SkaterStatLine;

describe('linkStatsToDirectory', () => {
  it('links an ESPN-only skater on an exact name + team match, keeping its id', () => {
    const r = linkStatsToDirectory([p({ id: 'espn-1', name: 'José Núñez', team: 'CAR', espnId: 1, inactive: true })], [s(900, 'Jose Nunez', ['CAR'])]);
    expect(r.players[0]).toMatchObject({ id: 'espn-1', nhlId: 900 });
    expect(r.linked).toHaveLength(1);
  });
  it('never guesses: a different team, two candidates, or two NHL ids stay unlinked and are reported', () => {
    const two = [p({ id: 'espn-1', name: 'A B', team: 'CAR', espnId: 1 }), p({ id: 'espn-2', name: 'A B', team: 'CAR', espnId: 2 })];
    const r = linkStatsToDirectory(two, [s(1, 'A B', ['CAR'])]);
    expect(r.players.every((x) => x.nhlId === undefined)).toBe(true);
    expect(r.ambiguous).toHaveLength(1);
    const t = linkStatsToDirectory([p({ id: 'espn-3', name: 'C D', team: 'CAR', espnId: 3 })], [s(2, 'C D', ['OTT'])]);
    expect(t.players[0]!.nhlId).toBeUndefined();
    expect(t.noEntry).toHaveLength(1);
  });
  it('leaves skaters already in the directory and goalies alone', () => {
    const r = linkStatsToDirectory([p({ id: 'nhl-5', name: 'E F', team: 'BOS', nhlId: 5 }), p({ id: 'espn-9', name: 'E F', team: 'BOS', espnId: 9, positions: ['G'] })], [s(5, 'E F', ['BOS'])]);
    expect(r.linked).toEqual([]);
    expect(r.players[1]!.nhlId).toBeUndefined();
  });
});
