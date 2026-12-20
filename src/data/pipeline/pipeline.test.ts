// Parser/reconciliation tests on tiny hand-written fixtures shaped like the
// NHL and ESPN responses. These verify logic, not real-world data.
import { describe, expect, it } from 'vitest';
import type { PlayersFile } from '../format.ts';
import { validatePlayers, validateSchedule } from '../validate.ts';
import { applyInjuries } from '../../domain/injury.ts';
import { ESPN_INJURY_FILTER, espnInjuriesUrl, espnPlayersUrl, mergeEspnInjuries, parseEspnInjuries, espnPositions, inferSlotMapping, parseEspnPlayers, type EspnPlayer } from './espn.ts';
import { mergeClubSchedules, parseClubSchedule, parseRoster, parseStandingsTeams } from './nhl.ts';
import { applyHistory, reconcilePlayers } from './reconcile.ts';
import type { NhlRosterPlayer } from './nhl.ts';

const game = (id: number, date: string, home: string, away: string, extra: Record<string, unknown> = {}) => ({
  id,
  season: 20262027,
  gameType: 2,
  gameDate: date,
  startTimeUTC: `${date}T23:00:00Z`,
  easternUTCOffset: '-05:00',
  gameScheduleState: 'OK',
  homeTeam: { id: 1, abbrev: home },
  awayTeam: { id: 2, abbrev: away },
  ...extra,
});

describe('NHL parsers', () => {
  it('parses standings into teams', () => {
    expect(parseStandingsTeams({ standings: [{ teamAbbrev: { default: 'TOR' }, teamName: { default: 'Toronto Maple Leafs' } }] })).toEqual([
      { id: 'TOR', name: 'Toronto Maple Leafs' },
    ]);
    expect(() => parseStandingsTeams({})).toThrow(/standings/);
  });

  it('keeps regular-season games and skips preseason/postponed ones', () => {
    const r = parseClubSchedule(
      {
        games: [
          game(1, '2026-09-20', 'TOR', 'MTL', { gameType: 1 }),
          game(2, '2026-10-01', 'TOR', 'MTL'),
          game(3, '2026-10-03', 'BOS', 'TOR', { gameScheduleState: 'PPD' }),
          game(4, '2026-10-05', 'BOS', 'TOR', { gameDate: undefined, startTimeUTC: '2026-10-06T02:30:00Z', easternUTCOffset: '-04:00' }),
        ],
      },
      '20262027',
    );
    expect(r.games).toEqual([
      { id: '2', date: '2026-10-01', home: 'TOR', away: 'MTL', start: '2026-10-01T23:00:00Z' },
      { id: '4', date: '2026-10-05', home: 'BOS', away: 'TOR', start: '2026-10-06T02:30:00Z' }, // date derived from UTC + Eastern offset
    ]);
    expect(r.skipped).toEqual([{ id: '3', reason: 'schedule state PPD' }]);
  });
  it('keeps the start time only when the feed gives a valid UTC instant (never guessed)', () => {
    const r = parseClubSchedule({ games: [
      game(1, '2026-10-01', 'TOR', 'MTL', { startTimeUTC: '2026-10-01T23:00:00.000Z' }),
      game(2, '2026-10-02', 'TOR', 'MTL', { startTimeUTC: undefined }),
      game(3, '2026-10-03', 'TOR', 'MTL', { startTimeUTC: '2026-10-03 19:00' }),
      game(4, '2026-10-04', 'TOR', 'MTL', { startTimeUTC: '2026-13-45T25:00:00Z' }),
    ] }, '20262027');
    expect(r.games.map((g) => g.start)).toEqual(['2026-10-01T23:00:00Z', undefined, undefined, undefined]);
    expect('start' in r.games[1]!).toBe(false);
  });
  it('reports each kept game\'s NHL gameState ("" when absent) for the completed-night cutoff', () => {
    const r = parseClubSchedule({ games: [game(2, '2026-10-01', 'TOR', 'MTL', { gameState: 'OFF' }), game(4, '2026-10-05', 'BOS', 'TOR', { gameState: 'LIVE' }), game(5, '2026-10-06', 'BOS', 'TOR')] }, '20262027');
    expect(r.states).toEqual({ '2': 'OFF', '4': 'LIVE', '5': '' });
  });

  it('rejects unexpected shapes', () => {
    expect(() => parseClubSchedule({ gameWeek: [] }, '20262027')).toThrow(/games/);
    expect(() => parseClubSchedule({ games: [game(1, 'soon', 'A', 'B')] }, '20262027')).toThrow(/date/);
    expect(() => parseRoster({ forwards: [] }, 'TOR')).toThrow(/defensemen/);
  });

  it('merges team schedules, deduplicating and cross-checking', () => {
    const a = { id: '9', date: '2027-03-01', home: 'TOR', away: 'MTL' };
    const ok = mergeClubSchedules(new Map([['TOR', [a]], ['MTL', [a]]]));
    expect(ok.games).toEqual([a]);
    expect(ok.errors).toEqual([]);
    const conflict = mergeClubSchedules(new Map([['TOR', [a]], ['MTL', [{ ...a, date: '2027-03-02' }]]]));
    expect(conflict.errors[0]).toMatch(/differs/);
    // The start time survives the merge; when the two clubs' feeds disagree it is dropped rather than guessed.
    const t = { ...a, start: '2027-03-01T23:00:00Z' };
    expect(mergeClubSchedules(new Map([['TOR', [{ ...t }]], ['MTL', [{ ...t }]]])).games).toEqual([t]);
    const moved = mergeClubSchedules(new Map([['TOR', [{ ...t }]], ['MTL', [{ ...t, start: '2027-03-01T22:00:00Z' }]]]));
    expect(moved.errors).toEqual([]);
    expect(moved.games[0]!.start).toBeUndefined();
    const missing = mergeClubSchedules(new Map([['TOR', [a]], ['MTL', []]]));
    expect(missing.errors[0]).toMatch(/missing from MTL/);
  });

  it('parses rosters', () => {
    const body = {
      forwards: [{ id: 8478483, firstName: { default: 'Mitch' }, lastName: { default: 'Marner' }, positionCode: 'R' }],
      defensemen: [],
      goalies: [{ id: 1, firstName: { default: 'A' }, lastName: { default: 'B' }, positionCode: 'G' }],
    };
    expect(parseRoster(body, 'TOR')).toEqual([
      { nhlId: 8478483, name: 'Mitch Marner', team: 'TOR', positionCode: 'R' },
      { nhlId: 1, name: 'A B', team: 'TOR', positionCode: 'G' },
    ]);
  });
});

describe('dataset validation', () => {
  const teams = [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }, { id: 'C', name: 'C' }];
  it('flags duplicate games, double-booked teams and wrong game counts', () => {
    const base = { version: 1, season: 's', fetchedAt: '', source: '', teams };
    expect(validateSchedule({ ...base, games: [{ id: '1', date: '2027-03-01', home: 'A', away: 'B' }] }).errors).toEqual([]);
    // Start time is optional; when present it is a whole-second UTC instant on the game's Eastern date.
    const withStart = (start: unknown) => validateSchedule({ ...base, games: [{ id: '1', date: '2027-03-01', home: 'A', away: 'B', start } as never] }).errors;
    expect(withStart('2027-03-01T23:30:00Z')).toEqual([]);
    expect(withStart('2027-03-02T02:30:00Z')).toEqual([]); // 9:30pm Eastern is still March 1
    expect(withStart('2027-03-02T05:30:00Z')[0]).toMatch(/not on its date 2027-03-01 in Eastern time/);
    expect(withStart('soon')[0]).toMatch(/malformed start/);
    expect(withStart(1700000000)[0]).toMatch(/malformed start/);
    // Partial coverage is a warning, none or all is silent.
    const two = [{ id: '1', date: '2027-03-01', home: 'A', away: 'B', start: '2027-03-01T23:30:00Z' }, { id: '2', date: '2027-03-02', home: 'A', away: 'B' }];
    expect(validateSchedule({ ...base, games: two }).warnings.join()).toMatch(/1 of 2 games have no start time/);
    expect(validateSchedule({ ...base, games: two.slice(1) }).warnings.join()).not.toMatch(/start time/);
    const dup = validateSchedule({
      ...base,
      games: [
        { id: '1', date: '2027-03-01', home: 'A', away: 'B' },
        { id: '1', date: '2027-03-01', home: 'A', away: 'B' },
      ],
    });
    expect(dup.errors.some((e) => e.includes('Duplicate game'))).toBe(true);
    const twice = validateSchedule({
      ...base,
      games: [
        { id: '1', date: '2027-03-01', home: 'A', away: 'B' },
        { id: '2', date: '2027-03-01', home: 'C', away: 'A' },
      ],
    });
    expect(twice.errors).toContain('A has two games on 2027-03-01.');
    expect(validateSchedule({ ...base, games: [] }, { expectedGamesPerTeam: 84 }).errors).toContain('A has 0 games; expected 84.');
    expect(validateSchedule({ ...base, version: 99, games: [] }).errors[0]).toMatch(/version/);
  });

  it('flags players on unknown teams and duplicate ids', () => {
    const r = validatePlayers(
      {
        version: 1,
        players: [
          { id: 'x', name: 'X', team: 'A', positions: ['C'], nhlId: 1 },
          { id: 'y', name: 'Y', team: 'Z', positions: ['C'], nhlId: 1 },
        ],
      },
      new Set(['A']),
    );
    expect(r.errors).toEqual(['NHL id 1 appears twice.', 'Y is on unknown team Z.']);
  });
});

/** Synthetic league: 6 teams × (2C, 2LW, 2RW, 3D, 2G) = enough votes to infer mappings. */
function synthetic() {
  const nhl: NhlRosterPlayer[] = [];
  const espn: EspnPlayer[] = [];
  // ESPN-like ids (arbitrary here): default positions 1..5; slots C=0, LW=1, RW=2, F=3, D=4, G=5, UTIL=6, BE=7, IR=8.
  const def = { C: 1, L: 2, R: 3, D: 4, G: 5 } as const;
  const slotsFor = { C: [0, 3, 6, 7, 8], L: [1, 3, 6, 7, 8], R: [2, 3, 6, 7, 8], D: [4, 6, 7, 8], G: [5, 7, 8] } as const;
  const teams = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];
  let id = 100;
  teams.forEach((team, ti) => {
    for (const [code, n] of [['C', 2], ['L', 2], ['R', 2], ['D', 3], ['G', 2]] as const) {
      for (let i = 0; i < n; i++) {
        id++;
        const name = `${code}${i} Player${team}`;
        nhl.push({ nhlId: id, name, team, positionCode: code });
        espn.push({ espnId: id + 5000, name, proTeamId: ti + 1, defaultPositionId: def[code], eligibleSlots: [...slotsFor[code]] });
      }
    }
  });
  return { nhl, espn };
}

describe('ESPN reconciliation', () => {
  it('infers slot ids and team ids from matched players', () => {
    const { nhl, espn } = synthetic();
    // Make one center also LW-eligible (a dual-position player).
    espn[0]!.eligibleSlots.push(1);
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    expect(res.eligibility.source).toBe('espn');
    const dual = res.players.find((p) => p.nhlId === nhl[0]!.nhlId)!;
    expect(dual.positions).toEqual(['C', 'LW']);
    expect(dual.espnId).toBe(espn[0]!.espnId);
    expect(dual.defaultPosition).toBe('C'); // ESPN's default position (for POS RK), one of his eligible positions
    expect(res.players.every((p) => p.eligibilitySource === 'espn' && p.defaultPosition !== undefined && p.positions.includes(p.defaultPosition))).toBe(true);
  });

  it('falls back to NHL positions when ESPN ids cannot be inferred cleanly', () => {
    const { nhl, espn } = synthetic();
    for (const e of espn) e.eligibleSlots = [7]; // no position-specific slots at all
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    expect(res.eligibility.source).toBe('nhl');
    expect(res.warnings[0]).toMatch(/ESPN eligibility not used/);
    expect(res.players.find((p) => p.nhlId === nhl[0]!.nhlId)!.positions).toEqual(['C']);
    expect(res.players.every((p) => p.defaultPosition === undefined)).toBe(true); // no ESPN data, no default position
  });

  it('separates same-name teammates by position, even with a middle initial', () => {
    const { nhl, espn } = synthetic();
    // Real case: two "Elias Pettersson"s on VAN (C and D); ESPN lists the D as "Elias N. Pettersson".
    nhl.push({ nhlId: 1, name: 'Elias Pettersson', team: 'AAA', positionCode: 'C' });
    nhl.push({ nhlId: 2, name: 'Elias Pettersson', team: 'AAA', positionCode: 'D' });
    espn.push({ espnId: 11, name: 'Elias Pettersson', proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8] });
    espn.push({ espnId: 12, name: 'Elias N. Pettersson', proTeamId: 1, defaultPositionId: 4, eligibleSlots: [4, 6, 7, 8] });
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    const ep = res.players.filter((p) => p.name.includes('Pettersson'));
    expect(ep.map((p) => [p.id, p.espnId, p.positions])).toEqual([
      ['nhl-1', 11, ['C']],
      ['nhl-2', 12, ['D']],
    ]);
  });

  it('never creates a duplicate record when same-name teammates cannot be resolved', () => {
    const { nhl, espn } = synthetic();
    nhl.push({ nhlId: 1, name: 'Sam Twin', team: 'AAA', positionCode: 'C' });
    nhl.push({ nhlId: 2, name: 'Sam Twin', team: 'AAA', positionCode: 'C' });
    espn.push({ espnId: 11, name: 'Sam Twin', proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8] });
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    expect(res.players.filter((p) => p.name === 'Sam Twin').map((p) => [p.id, p.eligibilitySource])).toEqual([
      ['nhl-1', 'nhl'],
      ['nhl-2', 'nhl'],
    ]);
    expect(res.warnings.some((w) => w.includes('Sam Twin'))).toBe(true);
  });

  it('a same-named prospect on another team does not steal the NHL player match', () => {
    const { nhl, espn } = synthetic();
    nhl.push({ nhlId: 1, name: 'Joe Common', team: 'AAA', positionCode: 'D' });
    espn.push({ espnId: 21, name: 'Joe Common', proTeamId: 2, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8] }); // prospect, BBB
    espn.push({ espnId: 22, name: 'Joe Common', proTeamId: 1, defaultPositionId: 4, eligibleSlots: [4, 6, 7, 8] });
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    const jc = res.players.filter((p) => p.name === 'Joe Common');
    expect(jc.map((p) => [p.id, p.team, p.positions])).toEqual([
      ['espn-21', 'BBB', ['C']],
      ['nhl-1', 'AAA', ['D']],
    ]);
  });

  it('injury status: the parser keeps every ESPN status value except ACTIVE, and reads only a top-level injuryStatus string', () => {
    const base = { fullName: 'A', proTeamId: 3, defaultPositionId: 1, eligibleSlots: [0] };
    const statuses = ['ACTIVE', 'DAY_TO_DAY', 'OUT', 'INJURY_RESERVE', 'SUSPENSION'];
    const parsed = parseEspnPlayers(statuses.map((injuryStatus, i) => ({ ...base, id: i + 1, injuryStatus })));
    expect(parsed.map((p) => p.injuryStatus)).toEqual([undefined, 'DAY_TO_DAY', 'OUT', 'INJURY_RESERVE', 'SUSPENSION']);
    // The shape the refresh currently receives from the players_wl view: no injury field at all, so nothing can be extracted (this is source data, not a parsing fault).
    expect(parseEspnPlayers([{ ...base, id: 9 }])[0]!.injuryStatus).toBeUndefined();
    // An injury field nested elsewhere (as another ESPN view nests it under `player`) is not read by this parser.
    expect(parseEspnPlayers([{ ...base, id: 10, player: { injuryStatus: 'OUT' } }])[0]!.injuryStatus).toBeUndefined();
  });

  it('injury status survives reconciliation: matched players, ESPN-only players, and healthy players left without one', () => {
    const { nhl, espn } = synthetic();
    espn[0]!.injuryStatus = 'OUT';
    espn[1]!.injuryStatus = 'DAY_TO_DAY';
    nhl.push({ nhlId: 7777, name: 'Matched Hurt', team: 'AAA', positionCode: 'C' });
    espn.push({ espnId: 7778, name: 'Matched Hurt', proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8], injuryStatus: 'INJURY_RESERVE' });
    espn.push({ espnId: 7779, name: 'Espn Only Hurt', proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8], injuryStatus: 'SUSPENSION' });
    const res = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    const byNhl = (n: number) => res.players.find((p) => p.nhlId === n)!;
    expect(byNhl(nhl[0]!.nhlId).injuryStatus).toBe('OUT');
    expect(byNhl(nhl[1]!.nhlId).injuryStatus).toBe('DAY_TO_DAY');
    expect(byNhl(7777).injuryStatus).toBe('INJURY_RESERVE'); // linked to the right player
    expect(res.players.find((p) => p.espnId === 7779)).toMatchObject({ inactive: true, injuryStatus: 'SUSPENSION' });
    const withStatus = res.players.filter((p) => p.injuryStatus);
    expect(withStatus).toHaveLength(4); // exactly the four ESPN reported; no status appears for anyone else
  });

  it('parses the ESPN player shape and ignores ACTIVE status', () => {
    const parsed = parseEspnPlayers([{ id: 1, fullName: 'A', proTeamId: 3, defaultPositionId: 1, eligibleSlots: [0], injuryStatus: 'ACTIVE' }]);
    expect(parsed[0]!.injuryStatus).toBeUndefined();
    expect(() => parseEspnPlayers({ players: [] })).toThrow();
    const inf = inferSlotMapping(synthetic().espn.map((e) => ({ espn: e, nhlPosition: (['C', 'LW', 'RW', 'D', 'G'] as const)[e.defaultPositionId - 1]! })));
    expect(espnPositions({ espnId: 1, name: '', proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 2, 6] }, inf.slotPosition)).toEqual(['C', 'RW']);
  });
});

describe('ESPN supplemental injury request (2026-12-15)', () => {
  const ep = (espnId: number, extra: Partial<EspnPlayer> = {}): EspnPlayer => ({ espnId, name: `P${espnId}`, proTeamId: 1, defaultPositionId: 1, eligibleSlots: [0, 3, 6, 7, 8], ...extra });
  const row = (id: number, injuryStatus?: string) => ({ id, fullName: `P${id}`, ...(injuryStatus !== undefined ? { injuryStatus } : {}) });

  it('is a separate, lightweight request: the main players_wl request is unchanged and the supplemental one drops the per-player stats', () => {
    expect(espnPlayersUrl(2027)).toContain('view=players_wl');
    expect(espnInjuriesUrl(2027)).toContain('view=kona_player_info');
    expect(JSON.parse(ESPN_INJURY_FILTER)).toEqual({ filterActive: { value: true }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [] } });
  });

  it('parses by numeric ESPN id and skips malformed entries without failing', () => {
    const m = parseEspnInjuries([row(1, 'OUT'), row(2), row(3, 'ACTIVE'), { id: '4', injuryStatus: 'OUT' }, { fullName: 'No id', injuryStatus: 'OUT' }, row(5, 'out'), null, 7, row(6, '')]);
    expect([...m.entries()]).toEqual([[1, 'OUT'], [3, 'ACTIVE']]);
    expect(() => parseEspnInjuries({ players: [] })).toThrow();
  });

  it('every supported status reaches the player; ACTIVE clears; ids match, names never do', () => {
    const statuses = ['DAY_TO_DAY', 'OUT', 'INJURY_RESERVE', 'SUSPENSION', 'OUT_DL'];
    const players = [...statuses.map((_, i) => ep(i + 1)), ep(10, { injuryStatus: 'OUT' }), ep(11), ep(12)];
    const inj = new Map<number, string>([...statuses.map((s, i) => [i + 1, s] as [number, string]), [10, 'ACTIVE'], [12, 'DAY_TO_DAY']]);
    // A name collision with another id must not transfer a status.
    players.push(ep(13, { name: 'P1' }));
    for (let i = 14; i < 30; i++) { players.push(ep(i)); inj.set(i, 'ACTIVE'); }
    const merged = mergeEspnInjuries(players, inj);
    expect(merged.skipped).toBeUndefined();
    const by = (id: number) => merged.players.find((p) => p.espnId === id)!;
    expect(statuses.map((_, i) => by(i + 1).injuryStatus)).toEqual(statuses);
    expect(by(10).injuryStatus).toBeUndefined(); // explicit ACTIVE clears
    expect(by(11).injuryStatus).toBeUndefined(); // no record: unchanged
    expect(by(12).injuryStatus).toBe('DAY_TO_DAY');
    expect(by(13).injuryStatus).toBeUndefined(); // same name as id 1, different id
    expect(merged.injured).toBe(6);
  });

  it('only injuryStatus changes: every other field of every player is intact, and the input is not mutated', () => {
    const players = [ep(1, { percentOwned: 42 }), ep(2), ep(3)];
    const before = JSON.stringify(players);
    const merged = mergeEspnInjuries(players, new Map([[1, 'OUT'], [2, 'ACTIVE'], [3, 'ACTIVE']]));
    expect(JSON.stringify(players)).toBe(before);
    expect(merged.players[0]).toEqual({ ...players[0], injuryStatus: 'OUT' });
    expect(merged.players.slice(1)).toEqual(players.slice(1));
  });

  it('unavailable or unusable injury data leaves the players exactly as the main request gave them', () => {
    const players = Array.from({ length: 10 }, (_, i) => ep(i + 1, { percentOwned: i }));
    expect(mergeEspnInjuries(players, undefined)).toMatchObject({ players, injured: 0, skipped: 'no injury data' });
    // A response that covers too few of the players (truncated, wrong league view) is not read as "everyone healthy".
    const thin = mergeEspnInjuries(players, new Map([[1, 'OUT'], [2, 'ACTIVE']]));
    expect(thin.skipped).toMatch(/covers 2 of 10/);
    expect(thin.players).toBe(players);
    expect(mergeEspnInjuries([], new Map()).skipped).toBeDefined();
  });

  it('a failed or skipped injury request does not change the reconciled directory', () => {
    const { nhl, espn } = synthetic();
    const plain = reconcilePlayers({ nhl, espn, today: '2027-03-01' });
    const viaSkipped = reconcilePlayers({ nhl, espn: mergeEspnInjuries(espn, undefined).players, today: '2027-03-01' });
    expect(viaSkipped.players).toEqual(plain.players);
    expect(plain.players.some((p) => p.injuryStatus)).toBe(false);
  });

  it('merged statuses reach the directory (matched and ESPN-only), and the user\'s manual status, healthy included, still wins', () => {
    const { nhl, espn } = synthetic();
    nhl.push({ nhlId: 7777, name: 'Matched Hurt', team: 'AAA', positionCode: 'C' });
    espn.push(ep(7778, { name: 'Matched Hurt' }), ep(7779, { name: 'Espn Only Hurt' }));
    const inj = new Map<number, string>(espn.map((e) => [e.espnId, 'ACTIVE'] as [number, string]));
    inj.set(7778, 'INJURY_RESERVE');
    inj.set(7779, 'SUSPENSION');
    const merged = mergeEspnInjuries(espn, inj);
    expect(merged.skipped).toBeUndefined();
    const res = reconcilePlayers({ nhl, espn: merged.players, today: '2027-03-01' });
    const hurt = res.players.find((p) => p.nhlId === 7777)!;
    const only = res.players.find((p) => p.espnId === 7779)!;
    expect(hurt.injuryStatus).toBe('INJURY_RESERVE');
    expect(only).toMatchObject({ inactive: true, injuryStatus: 'SUSPENSION' });
    const app = (overrides: Record<string, string>) => applyInjuries(res.players as never, overrides) as unknown as typeof res.players;
    expect(app({}).find((p) => p.nhlId === 7777)!.injuryStatus).toBe('INJURY_RESERVE');
    expect(app({ 'nhl-7777': 'ACTIVE' }).find((p) => p.nhlId === 7777)!.injuryStatus).toBeUndefined();
    expect(app({ 'nhl-7777': 'ACTIVE' }).find((p) => p.nhlId === 7777)).toMatchObject({ injurySource: 'manual', reportedInjuryStatus: 'INJURY_RESERVE' }); // manual Healthy: no status at all
    expect(app({ 'nhl-7777': 'OUT' }).find((p) => p.nhlId === 7777)).toMatchObject({ injuryStatus: 'OUT', injurySource: 'manual' });
  });
});

describe('team history across refreshes', () => {
  const prevFile = (team: string, stints?: PlayersFile['players'][number]['stints']): PlayersFile => ({
    version: 1,
    season: '20262027',
    fetchedAt: '',
    sources: { rosters: '', eligibility: { source: 'nhl', detail: '' } },
    players: [{ id: 'nhl-7', name: 'Traded Guy', team, positions: ['C'], eligibilitySource: 'nhl', nhlId: 7, stints }],
  });

  it('records a trade as consecutive, non-overlapping stints', () => {
    const now: PlayersFile['players'] = [{ id: 'nhl-7', name: 'Traded Guy', team: 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: 7 }];
    applyHistory(now, prevFile('AAA'), '2027-03-05', []);
    expect(now[0]!.stints).toEqual([
      { team: 'AAA', to: '2027-03-04' },
      { team: 'BBB', from: '2027-03-05' },
    ]);
    // A later refresh with no change carries the history forward unchanged.
    const later: PlayersFile['players'] = [{ ...now[0]!, stints: undefined }];
    applyHistory(later, { ...prevFile('BBB'), players: [now[0]!] }, '2027-03-10', []);
    expect(later[0]!.stints).toEqual(now[0]!.stints);
  });

  it('does not resurrect an old record whose ids now belong to a current player', () => {
    const prev = prevFile('AAA');
    prev.players.push({ id: 'espn-55', name: 'Dup', team: 'AAA', positions: ['D'], eligibilitySource: 'espn', espnId: 55, inactive: true });
    const now: PlayersFile['players'] = [{ id: 'nhl-7', name: 'Traded Guy', team: 'AAA', positions: ['C'], eligibilitySource: 'espn', nhlId: 7 }, { id: 'nhl-9', name: 'Dup', team: 'AAA', positions: ['D'], eligibilitySource: 'espn', nhlId: 9, espnId: 55 }];
    applyHistory(now, prev, '2027-03-05', []);
    expect(now.map((p) => p.id)).toEqual(['nhl-7', 'nhl-9']);
  });

  it('keeps players who left every roster, flagged inactive', () => {
    const now: PlayersFile['players'] = [];
    applyHistory(now, prevFile('AAA'), '2027-03-05', []);
    expect(now).toHaveLength(1);
    expect(now[0]!.inactive).toBe(true);
  });
});
