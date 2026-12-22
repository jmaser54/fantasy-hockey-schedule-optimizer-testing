import { describe, expect, it } from 'vitest';
import { rankTeams } from './rankings.ts';
import { defaultDir, toggleNight, formatRosteredPlayer, formatRosterList, gridCell, matchupsOn, nextSort, rosterPlayersByTeam, sortTeamRows } from './teamSchedules.ts';
import { sched } from './testUtils.ts';
import type { Player } from './types.ts';

const row = (team: string, games: number, light: number) => ({ team, values: { games, light } });

describe('team table sorting', () => {
  const rows = [row('BBB', 7, 3), row('AAA', 7, 5), row('CCC', 6, 6), row('DDD', 8, 1)];

  it('numeric columns default to most-first; team defaults to A→Z', () => {
    expect(defaultDir('games')).toBe('desc');
    expect(defaultDir('light')).toBe('desc');
    expect(defaultDir('team')).toBe('asc');
  });

  it('clicking the active column reverses it; another column starts in its default direction', () => {
    let s = { key: 'games', dir: 'desc' as const };
    s = nextSort(s, 'games') as typeof s;
    expect(s).toEqual({ key: 'games', dir: 'asc' });
    expect(nextSort(s, 'games')).toEqual({ key: 'games', dir: 'desc' });
    expect(nextSort(s, 'team')).toEqual({ key: 'team', dir: 'asc' });
    expect(nextSort({ key: 'team', dir: 'asc' }, 'light')).toEqual({ key: 'light', dir: 'desc' });
  });

  it('sorts both directions with stable tie-breaks', () => {
    const desc = sortTeamRows(rows, { key: 'games', dir: 'desc' }, ['games', 'light']);
    expect(desc.map((r) => r.team)).toEqual(['DDD', 'AAA', 'BBB', 'CCC']); // AAA/BBB tie on games → more light first
    const asc = sortTeamRows(rows, { key: 'games', dir: 'asc' }, ['games', 'light']);
    expect(asc.map((r) => r.team)).toEqual(['CCC', 'AAA', 'BBB', 'DDD']); // tie-break order unchanged when reversed
    expect(sortTeamRows(rows, { key: 'team', dir: 'desc' }).map((r) => r.team)).toEqual(['DDD', 'CCC', 'BBB', 'AAA']);
    expect(sortTeamRows(rows, { key: 'light', dir: 'asc' }).map((r) => r.team)).toEqual(['DDD', 'BBB', 'AAA', 'CCC']);
  });
});

describe('round filtering', () => {
  it('counts only games inside the selected round, inclusive of its first and last day', () => {
    const s = sched([
      ['2027-03-07', 'AAA', 'BBB'], // last day of round 1
      ['2027-03-08', 'AAA', 'CCC'], // first day of round 2
      ['2027-03-09', 'BBB', 'CCC'],
    ]);
    const [r2] = [rankTeams(s, ['AAA', 'BBB', 'CCC'], [{ start: '2027-03-08', end: '2027-03-21' }])];
    expect(Object.fromEntries(r2!.map((r) => [r.team, r.total]))).toEqual({ AAA: 1, BBB: 1, CCC: 2 });
  });
});

describe('matchup details', () => {
  const s = sched([
    ['2027-03-01', 'TOR', 'MTL'],
    ['2027-03-01', 'BOS', 'NYR'],
    ['2027-03-02', 'MTL', 'TOR'],
  ]);

  it('lists every game on a date as away @ home', () => {
    expect(matchupsOn(s, '2027-03-01').map((m) => `${m.away} @ ${m.home}`)).toEqual(['MTL @ TOR', 'NYR @ BOS']);
    expect(matchupsOn(s, '2027-03-05')).toEqual([]);
  });

  it('labels grid cells by opponent, home vs away, and leaves off-days empty', () => {
    expect(gridCell(s, 'TOR', '2027-03-01')).toEqual({ label: 'MTL', home: true, opponent: 'MTL' });
    expect(gridCell(s, 'MTL', '2027-03-01')).toEqual({ label: '@TOR', home: false, opponent: 'TOR' });
    expect(gridCell(s, 'BOS', '2027-03-02')).toBeNull();
  });
});

describe('roster players by team', () => {
  const dir: Record<string, Player> = {
    a: { id: 'a', name: 'Zed Alpha', team: 'TOR', positions: ['C'], eligibilitySource: 'espn' },
    b: { id: 'b', name: 'Amy Beta', team: 'TOR', positions: ['D'], eligibilitySource: 'espn' },
    c: { id: 'c', name: 'Cal Gamma', team: 'BOS', positions: ['G'], eligibilitySource: 'nhl' },
  };
  const resolve = (id: string) => dir[id];

  it('groups by team with names and effective positions, and stays in sync with the roster', () => {
    const entries = [
      { playerId: 'a', onIr: false, positionsOverride: ['C', 'LW'] as Player['positions'] },
      { playerId: 'b', onIr: true },
      { playerId: 'c', onIr: false },
      { playerId: 'missing', onIr: false },
    ];
    const m = rosterPlayersByTeam(entries, resolve);
    expect(m.get('TOR')).toEqual([
      { id: 'b', name: 'Amy Beta', positions: ['D'], onIr: true },
      { id: 'a', name: 'Zed Alpha', positions: ['C', 'LW'], onIr: false },
    ]);
    expect(m.get('BOS')?.length).toBe(1);
    expect(m.get('NYR')).toBeUndefined(); // teams with no rostered players have no entry
    // Removing a player updates the grouping.
    expect(rosterPlayersByTeam(entries.slice(1), resolve).get('TOR')?.map((p) => p.id)).toEqual(['b']);
  });
});

describe('compact rostered-player list (2026-11-26, revised)', () => {
  it('positions in parentheses after each name, no mark for a fantasy IR slot, players joined by commas', () => {
    expect(formatRosterList([])).toBe('');
    expect(formatRosterList([{ id: 'a', name: 'Leo Carlsson', positions: ['C'], onIr: false }])).toBe('Leo Carlsson (C)');
    expect(formatRosteredPlayer({ id: 'a', name: 'Player Name', positions: ['C', 'RW'], onIr: false })).toBe('Player Name (C, RW)');
    expect(formatRosteredPlayer({ id: 'a', name: 'Player Name', positions: ['C', 'RW'], onIr: true })).toBe('Player Name (C, RW)');
    // The NHL health tag follows the positions (not the fantasy IR slot); healthy players have none.
    expect(formatRosteredPlayer({ id: 'a', name: 'Player Name', positions: ['C', 'RW'], onIr: false, injuryStatus: 'INJURY_RESERVE' })).toBe('Player Name (C, RW [IR])');
    expect(formatRosteredPlayer({ id: 'a', name: 'Player Name', positions: ['C'], onIr: true, injuryStatus: 'DAY_TO_DAY' })).toBe('Player Name (C [DTD])');
    expect(
      formatRosterList([
        { id: 'a', name: 'Lukas Dostal', positions: ['G'], onIr: false },
        { id: 'b', name: 'Tristan Luneau', positions: ['D'], onIr: true },
      ]),
    ).toBe('Lukas Dostal (G), Tristan Luneau (D)');
  });
});

describe('Grid default order (2026-11-26)', () => {
  it('most games first, ties alphabetical by team; Your Players sorts by count both ways when chosen', () => {
    const rows = [
      { team: 'TOR', values: { games: 3, mine: 2 } },
      { team: 'ANA', values: { games: 4, mine: 0 } },
      { team: 'BOS', values: { games: 3, mine: 0 } },
      { team: 'EDM', values: { games: 4, mine: 1 } },
    ];
    expect(sortTeamRows(rows, { key: 'games', dir: 'desc' }, ['games']).map((r) => r.team)).toEqual(['ANA', 'EDM', 'BOS', 'TOR']);
    expect(sortTeamRows(rows, { key: 'mine', dir: 'desc' }, ['games']).map((r) => r.team)).toEqual(['TOR', 'EDM', 'ANA', 'BOS']);
    expect(sortTeamRows(rows, { key: 'mine', dir: 'asc' }, ['games']).map((r) => r.team)).toEqual(['ANA', 'BOS', 'EDM', 'TOR']);
  });
});

describe('Games per Night selection (2026-11-30: no ✕ button; the selected bar closes the list)', () => {
  it('tapping a bar selects it, tapping another moves the selection, tapping the selected one clears it', () => {
    expect(toggleNight(null, '2026-12-03')).toBe('2026-12-03');
    expect(toggleNight('2026-12-03', '2026-12-04')).toBe('2026-12-04');
    expect(toggleNight('2026-12-03', '2026-12-03')).toBeNull();
  });
});
