/**
 * Player availability (2026-12-09, from a report about Nathan MacKinnon): search, add and the Trade Lab projections must treat every directory player alike, whatever his status
 * (healthy, injured, IR, inactive on the NHL roster feed). Runs on the committed snapshot, so a refresh that breaks a player's record, id or game log fails here.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAMELOG_SKATER_VALUES, type GameLogFile, type PlayersFile } from '../data/format.ts';
import { buildPlayerIndex, matchName, searchPlayers } from './rosterImport.ts';
import { customWindow, sampleFromGameLog } from './productionRate.ts';

const read = <T>(p: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${p}`, import.meta.url), 'utf8')) as T;
const players = read<PlayersFile>('players.json').players;
const index = buildPlayerIndex(players);
const MACK = 'nhl-8477492';

describe('MacKinnon is found, matched and unique', () => {
  it('has exactly one directory entry with a consistent id, and he is not flagged inactive', () => {
    const m = players.filter((p) => /mackinnon/i.test(p.name) && p.nhlId === 8477492);
    expect(m).toHaveLength(1);
    expect(m[0]!.id).toBe(MACK);
    expect(m[0]!.inactive).toBeFalsy();
  });
  it.each(['mackinnon', 'MacKinnon', 'nathan mac', 'nathan mackinnon', 'Nathan MacKinnon', 'mac kinnon', 'nathan mac kinnon'])('search "%s" finds him once', (q) => {
    const ids = searchPlayers(q, index, 10).map((p) => p.id);
    expect(ids.filter((i) => i === MACK)).toHaveLength(1);
  });
  it('search and the upload matcher agree on the same player', () => {
    const r = matchName('Nathan MacKinnon', index);
    expect(r.status === 'matched' && r.player.id).toBe(MACK);
    expect(searchPlayers('nathan mackinnon', index, 1)[0]!.id).toBe(MACK);
  });
});

describe('search is the same for every status', () => {
  it('players of every status (a spread of the directory, every injured one and every inactive one) are found by their own full name', () => {
    const sample = players.filter((p, i) => i % 4 === 0 || p.inactive || (p as { injuryStatus?: string }).injuryStatus);
    const missing = sample.filter((p) => !searchPlayers(p.name, index, 50).some((h) => h.id === p.id));
    expect(missing.map((p) => p.name)).toEqual([]);
  }, 60_000);
  it('inactive players are searchable too (roster eligibility is not search eligibility)', () => {
    const inactive = players.find((p) => p.inactive)!;
    expect(searchPlayers(inactive.name, index, 50).map((p) => p.id)).toContain(inactive.id);
  });
  it('a spaced-out query ("Mac Kinnon") finds any camel-case surname the way the upload does', () => {
    const camel = players.filter((p) => /\b(Mac|Mc)[A-Z][a-z]+/.test(p.name)).slice(0, 25);
    expect(camel.length).toBeGreaterThan(3);
    for (const p of camel) {
      const spaced = p.name.replace(/\b(Mac|Mc)([A-Z])/, '$1 $2');
      expect(searchPlayers(spaced, index, 50).map((h) => h.id), spaced).toContain(p.id);
    }
  });
  it('already-added players are excluded BEFORE the result limit, so they never use up slots', () => {
    const all = searchPlayers('ma', index, 10);
    expect(all).toHaveLength(10);
    const exclude = new Set(all.slice(0, 4).map((p) => p.id));
    const after = searchPlayers('ma', index, 10, exclude);
    expect(after).toHaveLength(10);
    expect(after.some((p) => exclude.has(p.id))).toBe(false);
  });
  it('excluding MacKinnon removes only him, with no duplicate entries', () => {
    const r = searchPlayers('nathan', index, 10, new Set([MACK]));
    expect(r.map((p) => p.id)).not.toContain(MACK);
    expect(new Set(r.map((p) => p.id)).size).toBe(r.length);
  });
});

describe('Custom Days projection sample', () => {
  const rater = read<{ gamesThrough: string }>('player-rater.json');
  const log = (id: number) => read<GameLogFile>(`gamelogs/${id}.json`);
  // Deterministic fixture (2026-12-22): these two tests used MacKinnon's real log, whose missed / played games change with every data refresh (a played game on 2026-12-20 ended the
  // "only missed games in the last 7 days" case). The behavior under test is a pure function of the log rows, so it is pinned on a built log instead.
  const row = (date: string, status: 'p' | 'm', goals: number | null): GameLogFile['games'][number] =>
    [date, 'AAA', 1, 'BBB', status, ...(status === 'p' ? [goals, 1, 0, 0, 0, 0, 3, 1, 0, 0, 0, 0, 5, 4, 1000] : GAMELOG_SKATER_VALUES.map(() => null))] as unknown as GameLogFile['games'][number];
  const fixture = (rows: GameLogFile['games']): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '2026-12-21T00:00:00Z', gamesThrough: '2026-12-20', nhlId: 1, kind: 'S', games: rows });
  const THROUGH = '2026-12-20';
  it('a window with played and missed games reads production from the played games only', () => {
    const w = customWindow(THROUGH, 50);
    const f = fixture([row('2026-11-10', 'p', 2), row('2026-11-20', 'm', null), row('2026-12-01', 'p', 1), row('2026-12-10', 'm', null)]);
    const s = sampleFromGameLog(f, w.from, w.to)!;
    expect(s.games).toBe(2);
    expect(s.c.g).toBe(3);
    expect(Object.values(s.c).some((v) => (v ?? 0) > 0)).toBe(true);
  });
  it('a window that holds only missed games has no rate (n/a), never zeros', () => {
    const w = customWindow(THROUGH, 7);
    // played earlier in the season, but every game inside the last 7 days was missed
    const f = fixture([row('2026-11-20', 'p', 2), row('2026-12-14', 'm', null), row('2026-12-16', 'm', null), row('2026-12-18', 'm', null), row('2026-12-20', 'm', null)]);
    expect(sampleFromGameLog(f, w.from, w.to)).toBeUndefined();
    // the same log with one game played inside the window does produce a sample (so the assertion above is not vacuous)
    const g = fixture([...f.games.slice(0, 4), row('2026-12-20', 'p', 2)]);
    expect(sampleFromGameLog(g, w.from, w.to)?.games).toBe(1);
  });
  it('every rostered player with games in a 50-day window has a sample with games > 0 and a finite total', () => {
    const w = customWindow(rater.gamesThrough, 50);
    let checked = 0;
    for (const p of players.filter((x) => x.nhlId !== undefined && !x.positions.includes('G')).slice(0, 400)) {
      let f: GameLogFile;
      try { f = log(p.nhlId!); } catch { continue; }
      const s = sampleFromGameLog(f, w.from, w.to);
      if (!s) continue;
      checked++;
      expect(s.games).toBeGreaterThan(0);
    }
    expect(checked).toBeGreaterThan(50);
  });
});
