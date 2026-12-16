import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow, PlayersFile, PlayerRaterFile, ScheduleFile } from '../data/format.ts';
import { buildSequence } from '../data/pipeline/participation.ts';
import { cardAvailabilityLines, cardGameRows, NOT_PLAYED } from './playerCard.ts';
import { buildPlayerTimeline, timelineAvailability, type TimelinePlayer, type TimelineTeamGame } from './playerTimeline.ts';
import { teamOnDate } from './schedule.ts';
import { GOALIE_CATEGORIES } from './scoring.ts';

// Game-level tests for the Player Card timeline (2026-12-16). Real players come from a fixture frozen from the published Testing data at snapshot 20261216T201833Z-c970a512
// (games through 2026-12-15), so the daily data refreshes cannot change them. Every test asserts rows (date, team, status), not counts.

interface FxPlayer extends TimelinePlayer { name: string; nhlId: number; kind: 'S' | 'G'; seasonGp: number | null; games: GameLogRow[] }
const fx = JSON.parse(readFileSync(new URL('./__fixtures__/playerTimeline.snapshot.json', import.meta.url), 'utf8')) as { gamesThrough: string; schedule: [string, string, string][]; players: FxPlayer[] };
const fxGames = (games: readonly [string, string, string][]) => (team: string, start: string, end: string): TimelineTeamGame[] =>
  games.filter(([d, h, a]) => (h === team || a === team) && d >= start && d <= end).map(([date, h, a]) => ({ date, opponent: h === team ? a : h, home: h === team }));
const teamGames = fxGames(fx.schedule);
const fxPlayer = (name: string) => {
  const p = fx.players.find((x) => x.name === name);
  if (!p) throw new Error(`no fixture for ${name}`);
  return p;
};
const fxLog = (p: FxPlayer, gamesThrough = fx.gamesThrough): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough, nhlId: p.nhlId, kind: p.kind, games: p.games });
const real = (name: string) => {
  const p = fxPlayer(name);
  return buildPlayerTimeline({ log: fxLog(p), player: p, teamGames, seasonGp: p.seasonGp });
};
/** `MM-DD TEAM status`, oldest first. */
const rows = (games: readonly GameLogRow[]) => games.map((g) => `${g[0].slice(5)} ${g[3]} ${g[4]}`);
const run = (team: string, status: string, dates: string) => dates.split(' ').map((d) => `${d} ${team} ${status}`);
/** Markers as `index: BEFORE>AFTER@MM-DD`. */
const markers = (m: Map<number, { before: string; after: string; date?: string }[]>) =>
  [...m].sort((a, b) => a[0] - b[0]).flatMap(([i, l]) => l.map((x) => `${i}: ${x.before}>${x.after}${x.date ? `@${x.date.slice(5)}` : ''}`));

describe('buildPlayerTimeline: real players (frozen snapshot)', () => {
  it('1. Larkin (skater, DET -> MTL): the DET games after his last appearance are listed to the move; MTL games before 11-23 are not', () => {
    const t = real('Dylan Larkin');
    expect(rows(t.games)).toEqual([
      ...run('DET', 'p', '10-06 10-09 10-10 10-13 10-15 10-17 10-20 10-22 10-24 10-26'),
      ...run('DET', 'm', '10-29 10-31 11-02 11-03 11-05 11-07 11-10 11-12 11-14 11-18 11-21'),
      ...run('MTL', 'p', '11-23 11-25 11-28 11-30 12-02 12-05 12-06 12-08 12-10 12-12 12-14'),
    ]);
    // Newest first: 11 MTL rows above the marker, the DET rows below it.
    expect(markers(t.moves)).toEqual(['11: DET>MTL@11-23']);
  });

  it('2. Crotty (skater, OTT -> MIN -> VAN, never played for MIN): the boundary date belongs to the stint that holds it, two dated markers', () => {
    const t = real('Cameron Crotty');
    expect(rows(t.games)).toEqual([
      ...run('OTT', 'p', '10-05 10-06'), ...run('OTT', 'm', '10-08 10-10 10-12 10-13'), ...run('OTT', 'p', '10-15'),
      ...run('OTT', 'm', '10-17 10-21 10-22 10-24 10-27 10-29'),
      ...run('MIN', 'm', '11-01 11-03 11-06 11-07 11-10'),
      ...run('VAN', 'p', '11-13 11-15 11-16 11-19'), ...run('VAN', 'm', '11-21 11-22 11-25 11-27 11-29'), ...run('VAN', 'p', '12-01'),
      ...run('VAN', 'm', '12-04 12-05 12-07 12-10 12-12 12-14'),
    ]);
    expect(t.games.filter((g) => g[0] === '2026-10-29')).toHaveLength(1); // OTT and MIN both played 10-29: one row, OTT's
    expect(markers(t.moves)).toEqual(['16: MIN>VAN@11-11', '21: OTT>MIN@10-30']);
  });

  it('3. Hellebuyck (goalie, WPG -> NJD before his NJD debut): NJD 10-24 is a missed game, no WPG rows, the move sits below the oldest row', () => {
    const t = real('Connor Hellebuyck');
    expect(rows(t.games).slice(0, 4)).toEqual(['10-24 NJD m', '10-27 NJD p', '10-28 NJD m', '10-30 NJD p']);
    expect(t.games).toHaveLength(24);
    expect(t.games.every((g) => g[3] === 'NJD')).toBe(true);
    expect(rows(t.games.slice(1))).toEqual(rows(fxPlayer('Connor Hellebuyck').games));
    expect(markers(t.moves)).toEqual(['24: WPG>NJD@10-24']);
  });

  it('4. Daws (goalie, NJD -> WPG): NJD ends with the stint, WPG starts on the roster date', () => {
    const t = real('Nico Daws');
    expect(rows(t.games).slice(0, 13)).toEqual([
      ...run('NJD', 'p', '10-03'), ...run('NJD', 'm', '10-06 10-10'), ...run('NJD', 'p', '10-12'), ...run('NJD', 'm', '10-13'), ...run('NJD', 'p', '10-15'),
      ...run('NJD', 'm', '10-17 10-20'), ...run('NJD', 'p', '10-22'), ...run('WPG', 'm', '10-25 10-27'), ...run('WPG', 'p', '10-29 10-30'),
    ]);
    expect(t.games.some((g) => g[0] === '2026-10-24')).toBe(false); // NJD 10-24 is after his NJD stint
    expect(t.games).toHaveLength(35);
    expect(markers(t.moves)).toEqual(['26: NJD>WPG@10-24']);
  });

  it('5. Hallander (no team history, PIT -> EDM before it began): the published log as is, an undated marker, no EDM games while he played for PIT', () => {
    const p = fxPlayer('Filip Hallander');
    const t = real('Filip Hallander');
    expect(rows(t.games)).toEqual(rows(p.games));
    expect(rows(t.games).slice(0, 3)).toEqual(['09-30 PIT p', '10-03 PIT p', '10-10 EDM p']);
    expect(t.games.some((g) => ['2026-10-01', '2026-10-05', '2026-10-07', '2026-10-08', '2026-10-09'].includes(g[0]))).toBe(false);
    expect(markers(t.moves)).toEqual(['32: PIT>EDM']);
  });

  it('6. Struble (no team history, MTL -> NSH): the published log as is; NSH games while he played for MTL are never missed games', () => {
    const t = real('Jayden Struble');
    expect(rows(t.games)).toEqual(rows(fxPlayer('Jayden Struble').games));
    expect(t.games.some((g) => g[3] === 'NSH' && g[0] < '2026-10-10')).toBe(false);
    expect(t.games.every((g) => g[4] === 'p')).toBe(true);
    expect(markers(t.moves)).toEqual(['30: MTL>NSH']);
  });

  it('7. Glendening (NYR -> CHI, both teams played on the move day and he appeared for neither): no row that night', () => {
    const t = real('Luke Glendening');
    expect(rows(t.games)).toEqual([
      ...run('NYR', 'p', '10-24 10-26 11-01'), ...run('NYR', 'm', '11-03 11-05 11-07'), ...run('NYR', 'p', '11-09'), ...run('NYR', 'm', '11-11 11-13 11-16'),
      ...run('CHI', 'p', '11-25 11-27 11-29 11-30 12-03 12-04 12-06 12-08 12-10 12-12'),
    ]);
    expect(teamGames('NYR', '2026-11-22', '2026-11-22')).toHaveLength(1);
    expect(teamGames('CHI', '2026-11-22', '2026-11-22')).toHaveLength(1);
    expect(t.games.some((g) => g[0] === '2026-11-22')).toBe(false);
    expect(markers(t.moves)).toEqual(['10: NYR>CHI@11-22']);
  });

  it('8. one-team players (an injured goalie, active skaters with missed games): the published log unchanged, no marker', () => {
    const oneTeam = fx.players.filter((p) => !p.stints && !p.inactive && new Set(p.games.map((g) => g[3])).size === 1);
    expect(oneTeam.length).toBeGreaterThan(10);
    expect(oneTeam.some((p) => p.name === 'Igor Shesterkin')).toBe(true);
    for (const p of oneTeam) {
      const t = buildPlayerTimeline({ log: fxLog(p), player: p, teamGames, seasonGp: p.seasonGp });
      expect(t.games, p.name).toEqual(p.games);
      expect(t.moves.size, p.name).toBe(0);
    }
  });
});

// Synthetic fixtures: teams AAA / BBB / CCC, opponents ZZZ, one game a day where listed.
const sched = (spec: Record<string, string>): [string, string, string][] =>
  Object.entries(spec).flatMap(([team, days]) => days.split(' ').map((d) => [`2026-11-${d}`, team, 'ZZZ'] as [string, string, string]));
const P = (d: string, team: string, v: (number | null)[] = [1, 0, 0, 0, 0, 0, 2, 1, 0, 0, 1, 0, 0, 0, 900]): GameLogRow => [`2026-11-${d}`, 'ZZZ', 1, team, 'p', ...v];
const M = (d: string, team: string): GameLogRow => [`2026-11-${d}`, 'ZZZ', 1, team, 'm'];
const logOf = (games: GameLogRow[], kind: 'S' | 'G' = 'S', through = '2026-11-20'): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: through, nhlId: 1, kind, games });
const synth = (games: GameLogRow[], player: TimelinePlayer | undefined, spec: Record<string, string>, extra: { seasonGp?: number | null; kind?: 'S' | 'G'; through?: string; offRoster?: (d: string) => boolean } = {}) =>
  buildPlayerTimeline({ log: logOf(games, extra.kind, extra.through), player, teamGames: fxGames(sched(spec)), seasonGp: extra.seasonGp === undefined ? games.filter((g) => g[4] === 'p').length : extra.seasonGp, offRoster: extra.offRoster });
const moveAB = { team: 'BBB', stints: [{ team: 'AAA', to: '2026-11-09' }, { team: 'BBB', from: '2026-11-10' }] };

describe('buildPlayerTimeline: synthetic cases', () => {
  it('9. played rows are carried over with their values unchanged; the played count equals the season GP', () => {
    const games = [P('02', 'AAA'), P('04', 'AAA', [0, 2, 1, 0, 0, 0, 3, 0, 1, 2, -1, 0, 5, 4, 1100]), P('12', 'BBB')];
    const t = synth(games, moveAB, { AAA: '02 04 06 08', BBB: '10 12 14' });
    for (const g of games) expect(t.games.find((r) => r[0] === g[0])).toEqual(g);
    expect(t.games.filter((g) => g[4] === 'p')).toHaveLength(3);
    expect(rows(t.games)).toEqual(['11-02 AAA p', '11-04 AAA p', '11-06 AAA m', '11-08 AAA m', '11-10 BBB m', '11-12 BBB p', '11-14 BBB m']);
  });

  it('10. never two rows on one date, also when both teams play around the move and he appeared for one of them', () => {
    // Both teams play 11-09 and 11-10; he played for BBB on 11-09 (the directory was a day late) and for AAA nowhere after 11-04.
    const t = synth([P('04', 'AAA'), P('09', 'BBB'), P('12', 'BBB')], moveAB, { AAA: '04 06 09 10', BBB: '06 09 10 12' });
    const dates = t.games.map((g) => g[0]);
    expect(new Set(dates).size).toBe(dates.length);
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-06 AAA m', '11-09 BBB p', '11-12 BBB p']);
    // 11-10 is the move day, AAA also played: left out. The 11-09 BBB appearance on the old stint's last day does not contradict the history.
    expect(markers(t.moves)).toEqual(['2: AAA>BBB@11-10']);
  });

  it('11. a one-day stint gives exactly that team\'s game that day', () => {
    const player = { team: 'CCC', stints: [{ team: 'AAA', to: '2026-11-09' }, { team: 'BBB', from: '2026-11-10', to: '2026-11-10' }, { team: 'CCC', from: '2026-11-11' }] };
    const t = synth([P('04', 'AAA'), P('12', 'CCC')], player, { AAA: '04 08 11', BBB: '10 12', CCC: '12 14' });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-08 AAA m', '11-10 BBB m', '11-12 CCC p', '11-14 CCC m']);
    expect(markers(t.moves)).toEqual(['2: BBB>CCC@11-11', '3: AAA>BBB@11-10']);
  });

  it('12. a stint contradicted by an appearance is ignored, and no published row is dropped', () => {
    // The history says BBB from 11-10, but he played for AAA on 11-14: the BBB stint is not used (no BBB games added), the AAA stint still is.
    const published = [P('04', 'AAA'), M('06', 'AAA'), P('14', 'AAA')];
    const t = synth(published, moveAB, { AAA: '04 06 08 14', BBB: '10 12 16' });
    for (const g of published) expect(t.games).toContainEqual(g);
    expect(t.games.some((g) => g[3] === 'BBB')).toBe(false);
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-06 AAA m', '11-08 AAA m', '11-14 AAA p']);
    expect(t.moves.size).toBe(0);
  });

  it('13. when the log is incomplete (played rows short of the season GP) an added game is not available, never missed; a published u row stays u', () => {
    const t = synth([P('04', 'AAA'), ['2026-11-06', 'ZZZ', 1, 'AAA', 'u'], P('12', 'BBB')], moveAB, { AAA: '04 06 08', BBB: '12 14' }, { seasonGp: 3 });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-06 AAA u', '11-08 AAA u', '11-12 BBB p', '11-14 BBB u']);
    const t2 = synth([P('04', 'AAA'), P('12', 'BBB')], moveAB, { AAA: '04 08', BBB: '12' }, { seasonGp: null });
    expect(rows(t2.games)).toEqual(['11-04 AAA p', '11-08 AAA u', '11-12 BBB p']);
  });

  it('14. no row after gamesThrough; a past stint ends at its to; the current one runs to gamesThrough', () => {
    const t = synth([P('04', 'AAA'), P('12', 'BBB')], moveAB, { AAA: '04 08 10 12', BBB: '12 16 22 24' }, { through: '2026-11-22' });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-08 AAA m', '11-12 BBB p', '11-16 BBB m', '11-22 BBB m']);
  });

  it('15. a player not in the directory, or without a dated move, keeps the published log', () => {
    const published = [P('04', 'AAA'), M('06', 'AAA'), P('08', 'AAA')];
    const spec = { AAA: '02 04 06 08 10' };
    expect(synth(published, undefined, spec).games).toEqual(published);
    expect(synth(published, { team: 'AAA' }, spec).games).toEqual(published);
    expect(synth(published, { team: 'AAA', stints: [{ team: 'AAA' }] }, spec).games).toEqual(published);
  });

  it('16. goalies follow the same rules; a missed row shows — in every goalie category and a relief appearance without a decision stays played', () => {
    const relief: GameLogRow = ['2026-11-04', 'ZZZ', 1, 'AAA', 'p', 0, 0, 0, 0, 10, 11, 1, 1200, 0];
    const start: GameLogRow = ['2026-11-12', 'ZZZ', 1, 'BBB', 'p', 1, 1, 0, 0, 30, 32, 2, 3600, 0];
    const t = synth([relief, start], moveAB, { AAA: '04 08', BBB: '10 12' }, { kind: 'G' });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-08 AAA m', '11-10 BBB m', '11-12 BBB p']);
    const ids = GOALIE_CATEGORIES.map((c) => c.id);
    const card = cardGameRows({ ...logOf(t.games, 'G') }, ids);
    expect(card.games.filter((g) => g.status === 'm').every((g) => g.cells.every((c) => c === NOT_PLAYED))).toBe(true);
    expect(card.games.find((g) => g.date === '2026-11-04')!.cells.slice(0, 4)).toEqual(['0', '0', '0', '0']);
  });

  it('a player on no NHL roster today: no games after his last appearance (the day he left the roster is unknown)', () => {
    const published = [P('04', 'AAA'), M('06', 'AAA'), P('08', 'AAA'), M('10', 'AAA'), M('12', 'AAA')];
    expect(rows(synth(published, { team: 'AAA', inactive: true }, { AAA: '04 06 08 10 12' }).games)).toEqual(['11-04 AAA p', '11-06 AAA m', '11-08 AAA p']);
    // With a dated move: the past stint keeps its roster tenure, the current one ends at his last appearance for it.
    const t = synth([P('04', 'AAA'), P('12', 'BBB')], { ...moveAB, inactive: true }, { AAA: '04 08', BBB: '10 12 14 16' });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-08 AAA m', '11-10 BBB m', '11-12 BBB p']);
  });

  it('a roster-status source (not in today\'s data) keeps off-roster dates from being missed games', () => {
    const off = (d: string) => d >= '2026-11-06' && d <= '2026-11-09';
    const t = synth([P('04', 'AAA'), M('06', 'AAA'), P('12', 'BBB')], moveAB, { AAA: '04 06 08', BBB: '10 12' }, { offRoster: off });
    expect(rows(t.games)).toEqual(['11-04 AAA p', '11-10 BBB m', '11-12 BBB p']);
  });
});

describe('availability line', () => {
  it('states the current missed run and a low played record, never a cause', () => {
    const games = [P('02', 'AAA'), M('04', 'AAA'), M('06', 'AAA'), P('08', 'AAA'), M('10', 'AAA'), M('12', 'AAA')];
    expect(timelineAvailability(games)).toEqual({ teamGames: 6, played: 2, streak: 2 });
    expect(cardAvailabilityLines(timelineAvailability(games))).toEqual(['Hasn’t played in his team’s last 2 games (reason unknown).', 'Played in 2 of his team’s last 6 games.']);
    expect(cardAvailabilityLines({ teamGames: 10, played: 9, streak: 1 })).toEqual(['Hasn’t played in his team’s last game (reason unknown).']);
    expect(cardAvailabilityLines({ teamGames: 10, played: 10, streak: 0 })).toEqual([]);
    // Unknown rows are not counted either way.
    expect(timelineAvailability([P('02', 'AAA'), M('04', 'AAA'), ['2026-11-06', 'ZZZ', 1, 'AAA', 'u']])).toEqual({ teamGames: 2, played: 1, streak: 1 });
  });
  it('Larkin: the restored DET games make the record line appear', () => {
    expect(cardAvailabilityLines(timelineAvailability(real('Dylan Larkin').games))).toEqual(['Played in 21 of his team’s last 32 games.']);
  });
});

describe('parity with the established participation model', () => {
  // participation.ts (Insights, skaters) counts every team game from the first appearance, the team on each date from the directory (teamOnDate). Known, deliberate differences:
  // players with no team history whose team changed (teamOnDate gives the current team for every date: wrong), players on no NHL roster today (participation runs to the
  // latest night), and a move day where both teams played and he appeared for neither (left out here).
  const KNOWN_WRONG = new Set(['Filip Hallander', 'Jayden Struble']);
  const allDates = [...new Set(fx.schedule.map((g) => g[0]))].sort();
  const compare = (p: FxPlayer) => {
    const t = buildPlayerTimeline({ log: fxLog(p), player: p, teamGames, seasonGp: p.seasonGp });
    const first = p.games.find((g) => g[4] === 'p')![0];
    const teamDates = allDates.filter((d) => teamGames(teamOnDate({ team: p.team, stints: p.stints ? [...p.stints] : undefined }, d), d, d).length > 0);
    const playedDates = new Set(p.games.filter((g) => g[4] === 'p').map((g) => g[0]));
    const seq = buildSequence(teamDates, playedDates);
    const seqDates = [...new Set([...teamDates.filter((d) => d >= first), ...playedDates])].sort();
    const expected = seqDates.map((d, i) => `${d} ${seq[i] ? 'p' : 'm'}`);
    const moveDays = new Set((p.stints ?? []).flatMap((s, k) => (k > 0 && s.from && teamGames(p.stints![k - 1]!.team, s.from, s.from).length > 0 && !playedDates.has(s.from) ? [s.from] : [])));
    const got = t.games.filter((g) => g[0] >= first).map((g) => `${g[0]} ${g[4]}`);
    return { expected: expected.filter((e) => !moveDays.has(e.slice(0, 10))), got };
  };
  it('17. skaters: the same (date, played) pairs as participation from the first appearance', () => {
    const skaters = fx.players.filter((p) => p.kind === 'S' && !p.inactive && !KNOWN_WRONG.has(p.name));
    expect(skaters.length).toBeGreaterThan(25);
    for (const p of skaters) {
      const { expected, got } = compare(p);
      expect(got, p.name).toEqual(expected);
    }
    // The known-wrong cases really differ (participation calls EDM games missed while Hallander played for PIT).
    expect(compare(fxPlayer('Filip Hallander')).got).not.toEqual(compare(fxPlayer('Filip Hallander')).expected);
  });
  it('18. goalies: the same model (participation\'s sequence builder applied to goalie appearances)', () => {
    const goalies = fx.players.filter((p) => p.kind === 'G' && !p.inactive);
    expect(goalies.length).toBeGreaterThan(5);
    for (const p of goalies) {
      const { expected, got } = compare(p);
      expect(got, p.name).toEqual(expected);
    }
  });
});

describe('19. invariants on the published data the site serves today', () => {
  const dir = new URL('../../public/data/', import.meta.url);
  const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, dir), 'utf8')) as T;
  const schedule = read<ScheduleFile>('schedule.json');
  const players = read<PlayersFile>('players.json').players;
  const rater = read<PlayerRaterFile>('player-rater.json');
  const liveGames = fxGames(schedule.games.map((g) => [g.date, g.home, g.away] as [string, string, string]));
  const byId = new Map(players.filter((p) => p.nhlId !== undefined).map((p) => [p.nhlId!, p]));
  const files = readdirSync(new URL('gamelogs/', dir)).filter((f) => /^\d+\.json$/.test(f)).map((f) => read<GameLogFile>(`gamelogs/${f}`));
  it('every log: one row per date, none after gamesThrough, every appearance kept as published, added rows only of the stint team', () => {
    expect(files.length).toBeGreaterThan(500);
    for (const f of files) {
      const p = byId.get(f.nhlId);
      const gp = (rater.skaters[`nhl-${f.nhlId}`] ?? rater.goalies[`nhl-${f.nhlId}`])?.s?.[0];
      const t = buildPlayerTimeline({ log: f, player: p, teamGames: liveGames, seasonGp: gp });
      const dates = t.games.map((g) => g[0]);
      expect(new Set(dates).size, `${f.nhlId}`).toBe(dates.length);
      expect(dates.every((d) => f.gamesThrough === null || d <= f.gamesThrough), `${f.nhlId}`).toBe(true);
      const played = f.games.filter((g) => g[4] === 'p');
      expect(t.games.filter((g) => g[4] === 'p'), `${f.nhlId}`).toEqual(played);
      const published = new Set(f.games.map((g) => g[0]));
      for (const g of t.games.filter((r) => !published.has(r[0]))) {
        expect(g[4] === 'm' || g[4] === 'u', `${f.nhlId} ${g[0]}`).toBe(true);
        expect(p?.stints?.some((s) => s.team === g[3] && (s.from === undefined || g[0] >= s.from) && (s.to === undefined || g[0] <= s.to)), `${f.nhlId} ${g[0]}`).toBe(true);
      }
    }
  });
});
