/**
 * Structural and consistency checks for the bundled dataset. Used by the
 * refresh script (a failing check aborts the write) and by the app at load
 * time (a failing check is surfaced as a data-status error, never ignored).
 */
import { SNAPSHOT_ID_PATTERN } from './snapshot.ts';
import { PP_RULE } from '../domain/insightsSettings.ts';
import { easternToday, isValidISODate } from '../domain/dates.ts';
import { POSITIONS } from '../domain/types.ts';
import { DATA_VERSION, GAMELOG_GOALIE_VALUES, GAMELOG_SKATER_VALUES, GAMELOG_VERSION, INSIGHTS_VERSION, OWNERSHIP_VERSION, PLAYER_RATER_VERSION, type GoalieStatsFile, type PlayersFile, type ScheduleFile, type SkaterStatsFile } from './format.ts';

export interface ValidationResult {
  errors: string[];
  warnings: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateSchedule(data: unknown, opts: { expectedGamesPerTeam?: number } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Schedule file is not an object.'], warnings };
  if (data.version !== DATA_VERSION) errors.push(`Unsupported schedule version ${String(data.version)}.`);
  if (!Array.isArray(data.teams) || !Array.isArray(data.games)) {
    errors.push('Schedule file is missing teams or games.');
    return { errors, warnings };
  }
  const file = data as unknown as ScheduleFile;
  const teamIds = new Set<string>();
  for (const t of file.teams) {
    if (!isObj(t) || typeof t.id !== 'string' || typeof t.name !== 'string') {
      errors.push('Malformed team record.');
      continue;
    }
    if (teamIds.has(t.id)) errors.push(`Duplicate team ${t.id}.`);
    teamIds.add(t.id);
  }
  const ids = new Set<string>();
  const teamDate = new Set<string>();
  const perTeam = new Map<string, number>([...teamIds].map((t) => [t, 0]));
  for (const g of file.games) {
    if (!isObj(g) || typeof g.id !== 'string' || !isValidISODate(g.date) || typeof g.home !== 'string' || typeof g.away !== 'string') {
      errors.push(`Malformed game record ${isObj(g) ? String(g.id) : ''}.`);
      continue;
    }
    if (ids.has(g.id)) errors.push(`Duplicate game ${g.id}.`);
    ids.add(g.id);
    if (g.home === g.away) errors.push(`Game ${g.id} has the same home and away team.`);
    if (g.start !== undefined) {
      // The start is a whole-second UTC instant whose Eastern calendar date is the game's date (the NHL dates its games that way); anything else would show a wrong time.
      if (typeof g.start !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(g.start) || Number.isNaN(Date.parse(g.start))) errors.push(`Game ${g.id} has a malformed start time.`);
      else if (easternToday(new Date(g.start)) !== g.date) errors.push(`Game ${g.id} starts ${g.start}, which is not on its date ${g.date} in Eastern time.`);
    }
    for (const t of [g.home, g.away]) {
      if (!teamIds.has(t)) errors.push(`Game ${g.id} references unknown team ${t}.`);
      const key = `${t}|${g.date}`;
      if (teamDate.has(key)) errors.push(`${t} has two games on ${g.date}.`);
      teamDate.add(key);
      perTeam.set(t, (perTeam.get(t) ?? 0) + 1);
    }
  }
  if (opts.expectedGamesPerTeam) {
    for (const [t, n] of perTeam) {
      if (n !== opts.expectedGamesPerTeam) errors.push(`${t} has ${n} games; expected ${opts.expectedGamesPerTeam}.`);
    }
  } else {
    const counts = new Set(perTeam.values());
    if (counts.size > 1) warnings.push(`Teams have unequal game counts (${[...counts].sort().join(', ')}).`);
  }
  const timed = file.games.filter((g) => isObj(g) && g.start !== undefined).length;
  if (timed > 0 && timed < file.games.length) warnings.push(`${file.games.length - timed} of ${file.games.length} games have no start time (the first-game reminder is withheld near them).`);
  if (file.games.length === 0) errors.push('Schedule has no games.');
  return { errors, warnings };
}

export function validatePlayers(data: unknown, teamIds: ReadonlySet<string>): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Players file is not an object.'], warnings };
  if (data.version !== DATA_VERSION) errors.push(`Unsupported players version ${String(data.version)}.`);
  if (!Array.isArray(data.players)) return { errors: [...errors, 'Players file has no players.'], warnings };
  const file = data as unknown as PlayersFile;
  const ids = new Set<string>();
  const nhlIds = new Set<number>();
  const espnIds = new Set<number>();
  for (const p of file.players) {
    if (!isObj(p) || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.team !== 'string' || !Array.isArray(p.positions)) {
      errors.push('Malformed player record.');
      continue;
    }
    if (ids.has(p.id)) errors.push(`Duplicate player ${p.id}.`);
    ids.add(p.id);
    if (p.nhlId !== undefined) {
      if (nhlIds.has(p.nhlId)) errors.push(`NHL id ${p.nhlId} appears twice.`);
      nhlIds.add(p.nhlId);
    }
    if (p.espnId !== undefined) {
      if (espnIds.has(p.espnId)) errors.push(`ESPN id ${p.espnId} appears twice.`);
      espnIds.add(p.espnId);
    }
    if (!teamIds.has(p.team)) errors.push(`${p.name} is on unknown team ${p.team}.`);
    if (p.positions.length === 0) warnings.push(`${p.name} has no eligible positions.`);
    if (p.positions.some((x) => !POSITIONS.includes(x))) errors.push(`${p.name} has an unknown position.`);
    if (p.defaultPosition !== undefined && !p.positions.includes(p.defaultPosition)) errors.push(`${p.name} has a default position (${String(p.defaultPosition)}) outside their eligible positions.`);
    for (const s of p.stints ?? []) {
      if (!teamIds.has(s.team)) errors.push(`${p.name} has a stint on unknown team ${s.team}.`);
      if ((s.from && !isValidISODate(s.from)) || (s.to && !isValidISODate(s.to))) errors.push(`${p.name} has a malformed stint.`);
    }
  }
  if (file.players.length < 500) warnings.push(`Only ${file.players.length} players in the directory.`);
  return { errors, warnings };
}

const COUNTING_STATS = ['gamesPlayed', 'goals', 'assists', 'points', 'penaltyMinutes', 'ppPoints', 'shPoints', 'shots', 'hits', 'blockedShots', 'faceoffWins'] as const;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isFraction = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

/** Goalie season totals (public/data/goalie-stats.json): structure, per-goalie relations, and no sudden loss of goalies against the previous same-season file. */
export function validateGoalieStats(data: unknown, opts: { season?: string; previous?: GoalieStatsFile; completeSeason?: boolean } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Goalie stats file is not an object.'], warnings };
  if (data.version !== DATA_VERSION) errors.push(`Unsupported goalie stats version ${String(data.version)}.`);
  if (typeof data.season !== 'string' || !/^\d{8}$/.test(data.season)) errors.push('Goalie stats file has no season.');
  else if (opts.season && data.season !== opts.season) errors.push(`Goalie stats are for season ${data.season}; expected ${opts.season}.`);
  if (data.gameType !== 2) errors.push(`Goalie stats are for game type ${String(data.gameType)}; expected 2 (regular season).`);
  if (typeof data.fetchedAt !== 'string' || Number.isNaN(Date.parse(data.fetchedAt))) errors.push('Goalie stats file has no valid fetchedAt.');
  if (data.snapshotId !== undefined && (typeof data.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(data.snapshotId))) errors.push('Goalie stats file has a malformed snapshotId.');
  if (data.dataThrough !== undefined && (typeof data.dataThrough !== 'string' || !ISO_DAY.test(data.dataThrough))) errors.push('Goalie stats file has a malformed dataThrough date.');
  if (!Array.isArray(data.goalies)) return { errors: [...errors, 'Goalie stats file has no goalies.'], warnings };
  const file = data as unknown as GoalieStatsFile;
  const ids = new Set<number>();
  for (const g of file.goalies) {
    if (!isObj(g) || !isInt(g.nhlId) || typeof g.name !== 'string' || !g.name || typeof g.team !== 'string') {
      errors.push('Malformed goalie stats record.');
      continue;
    }
    const who = `${g.name} (${g.nhlId})`;
    if (ids.has(g.nhlId)) errors.push(`Goalie ${g.nhlId} appears twice.`);
    ids.add(g.nhlId);
    const bad = GOALIE_COUNTS.filter((k) => !isInt(g[k]) || (g[k] as number) < 0);
    if (bad.length) {
      errors.push(`${who} has invalid ${bad.join(', ')}.`);
      continue;
    }
    const n = g as unknown as GoalieStatsFile['goalies'][number];
    if (n.gamesPlayed < 1) errors.push(`${who} has ${n.gamesPlayed} games played.`);
    if (n.gamesStarted > n.gamesPlayed) errors.push(`${who}: games started exceed games played.`);
    if (n.wins + n.losses + n.otLosses > n.gamesPlayed) errors.push(`${who}: decisions exceed games played.`);
    if (n.shutouts > n.gamesPlayed) errors.push(`${who}: shutouts exceed games played.`);
    if (n.saves > n.shotsAgainst) errors.push(`${who}: saves exceed shots against.`);
  }
  if (file.goalies.length === 0) errors.push('Goalie stats file has no goalies.');
  const prev = opts.previous;
  if (prev && prev.season === file.season && Array.isArray(prev.goalies)) {
    if (file.goalies.length < prev.goalies.length * 0.9) errors.push(`Only ${file.goalies.length} goalies; the previous snapshot had ${prev.goalies.length}.`);
    else if (file.goalies.length < prev.goalies.length) warnings.push(`${prev.goalies.length - file.goalies.length} fewer goalies than the previous snapshot.`);
    const was = new Map(prev.goalies.map((g) => [g.nhlId, g.gamesPlayed] as const));
    const backwards = file.goalies.filter((g) => (was.get(g.nhlId) ?? 0) > g.gamesPlayed);
    if (backwards.length) errors.push(`${backwards.length} goalies have fewer games played than the previous snapshot (e.g. ${backwards[0]!.name}).`);
  }
  return { errors, warnings };
}
const GOALIE_COUNTS = ['gamesPlayed', 'gamesStarted', 'wins', 'losses', 'otLosses', 'saves', 'shotsAgainst', 'goalsAgainst', 'timeOnIce', 'shutouts'] as const;

/**
 * Player Evaluator skater statistics (public/data/skater-stats.json).
 * `teamIds` checks team codes; `previous` (same season) guards against a
 * snapshot that suddenly lost players, since a skater who has played never
 * drops out of the season's list.
 */
export function validateSkaterStats(
  data: unknown,
  opts: {
    season?: string;
    teamIds?: ReadonlySet<string>;
    previous?: SkaterStatsFile;
    /** Completed seasons only: games per team. The season must be finished (some skater played every game). */
    completeSeasonGames?: number;
  } = {},
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Skater stats file is not an object.'], warnings };
  if (data.version !== DATA_VERSION) errors.push(`Unsupported skater stats version ${String(data.version)}.`);
  if (typeof data.season !== 'string' || !/^\d{8}$/.test(data.season)) errors.push('Skater stats file has no season.');
  else if (opts.season && data.season !== opts.season) errors.push(`Skater stats are for season ${data.season}; expected ${opts.season}.`);
  if (data.gameType !== 2) errors.push(`Skater stats are for game type ${String(data.gameType)}; expected 2 (regular season).`);
  if (typeof data.fetchedAt !== 'string' || Number.isNaN(Date.parse(data.fetchedAt))) errors.push('Skater stats file has no valid fetchedAt.');
  if (data.snapshotId !== undefined && (typeof data.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(data.snapshotId))) errors.push('Skater stats file has a malformed snapshotId.');
  if (data.dataThrough !== undefined && (typeof data.dataThrough !== 'string' || !ISO_DAY.test(data.dataThrough))) errors.push('Skater stats file has a malformed dataThrough date.');
  if (!Array.isArray(data.skaters)) return { errors: [...errors, 'Skater stats file has no skaters.'], warnings };
  const file = data as unknown as SkaterStatsFile;
  const ids = new Set<number>();
  for (const s of file.skaters) {
    if (!isObj(s) || !isInt(s.nhlId) || typeof s.name !== 'string' || !s.name || !Array.isArray(s.teams) || s.teams.length === 0) {
      errors.push('Malformed skater stats record.');
      continue;
    }
    const who = `${s.name} (${s.nhlId})`;
    if (ids.has(s.nhlId)) errors.push(`Skater ${s.nhlId} appears twice.`);
    ids.add(s.nhlId);
    if (!['C', 'L', 'R', 'D'].includes(s.position as string)) errors.push(`${who} has unknown position ${String(s.position)}.`);
    for (const t of s.teams) if (typeof t !== 'string' || (opts.teamIds && !opts.teamIds.has(t))) errors.push(`${who} has unknown team ${String(t)}.`);
    const bad = COUNTING_STATS.filter((k) => !isInt(s[k]) || (s[k] as number) < 0);
    if (bad.length) {
      errors.push(`${who} has invalid ${bad.join(', ')}.`);
      continue;
    }
    if (!isInt(s.plusMinus)) errors.push(`${who} has invalid plusMinus.`);
    if (s.gamesPlayed < 1) errors.push(`${who} has ${s.gamesPlayed} games played.`);
    if (s.goals + s.assists !== s.points) errors.push(`${who}: goals + assists ≠ points.`);
    if (s.ppPoints + s.shPoints > s.points) errors.push(`${who}: PP + SH points exceed points.`);
    if (s.shots === 0 ? s.shootingPct !== null : !isFraction(s.shootingPct) || Math.abs(s.shootingPct - s.goals / s.shots) > 1e-3) {
      errors.push(`${who} has inconsistent shooting percentage.`);
    }
    if (s.faceoffWinPct !== null && !isFraction(s.faceoffWinPct)) errors.push(`${who} has invalid faceoff percentage.`);
    if (s.faceoffWins > 0 && !s.faceoffWinPct) errors.push(`${who} has faceoff wins but no faceoff percentage.`);
    if (typeof s.toiPerGame !== 'number' || !(s.toiPerGame > 0) || s.toiPerGame > 3600) errors.push(`${who} has invalid time on ice.`);
    for (const k of ['ppGoals', 'shGoals', 'gameWinningGoals', 'faceoffLosses'] as const) {
      const v = (s as Record<string, unknown>)[k];
      if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v < 0)) errors.push(`${who} has an invalid ${k}.`);
    }
  }
  if (file.skaters.length === 0) errors.push('Skater stats file has no skaters.');
  if (opts.completeSeasonGames && file.skaters.length > 0) {
    const maxGp = Math.max(...file.skaters.map((s) => (isObj(s) && isInt(s.gamesPlayed) ? s.gamesPlayed : 0)));
    if (maxGp < opts.completeSeasonGames) errors.push(`Season looks incomplete: the most games played is ${maxGp}; expected at least ${opts.completeSeasonGames}.`);
  }
  const prev = opts.previous;
  // The completed-night cutoff never moves back: older statistics must not replace newer published ones.
  if (prev && prev.season === file.season && prev.dataThrough !== undefined && file.dataThrough !== undefined && file.dataThrough < prev.dataThrough) errors.push(`The cutoff moved back from ${prev.dataThrough} to ${file.dataThrough}.`);
  if (prev && prev.season === file.season && prev.dataThrough !== undefined && file.dataThrough === undefined) errors.push(`The previous snapshot ended at the cutoff ${prev.dataThrough}; this file has none.`);
  if (prev && prev.season === file.season && Array.isArray(prev.skaters)) {
    if (file.skaters.length < prev.skaters.length * 0.9) {
      errors.push(`Only ${file.skaters.length} skaters; the previous snapshot had ${prev.skaters.length}.`);
    } else if (file.skaters.length < prev.skaters.length) {
      warnings.push(`${prev.skaters.length - file.skaters.length} fewer skaters than the previous snapshot.`);
    }
  }
  return { errors, warnings };
}

/**
 * ownership.json: structure, season and 0–100 percentages. A player id not in the directory is a
 * warning (the files can be a refresh apart); anything else wrong is an error.
 */
export function validateOwnership(data: unknown, opts: { season?: string; playerIds?: ReadonlySet<string> } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Ownership file is not an object.'], warnings };
  if (data.version !== OWNERSHIP_VERSION) errors.push(`Unsupported ownership version ${String(data.version)}.`);
  if (typeof data.season !== 'string' || !/^\d{8}$/.test(data.season)) errors.push('Ownership file has no season.');
  else if (opts.season && data.season !== opts.season) errors.push(`Ownership is for season ${data.season}; expected ${opts.season}.`);
  if (typeof data.fetchedAt !== 'string' || Number.isNaN(Date.parse(data.fetchedAt))) errors.push('Ownership file has no valid fetchedAt.');
  if (typeof data.source !== 'string' || !data.source) errors.push('Ownership file has no source.');
  if (!isObj(data.players)) return { errors: [...errors, 'Ownership file has no players.'], warnings };
  const espnIds = new Set<number>();
  let unknownIds = 0;
  for (const [id, entry] of Object.entries(data.players)) {
    if (!/^nhl-\d+$/.test(id)) {
      errors.push(`Ownership key ${id} is not an NHL player id.`);
      continue;
    }
    if (!isObj(entry)) {
      errors.push(`Ownership entry ${id} is not an object.`);
      continue;
    }
    const { espnId, pct } = entry;
    if (typeof espnId !== 'number' || !Number.isInteger(espnId) || espnId <= 0) errors.push(`Ownership entry ${id} has an invalid ESPN id.`);
    else if (espnIds.has(espnId)) errors.push(`ESPN id ${espnId} appears twice in ownership.`);
    else espnIds.add(espnId);
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 100) errors.push(`Ownership entry ${id} has an invalid percentage ${String(pct)}.`);
    if (opts.playerIds && !opts.playerIds.has(id)) unknownIds++;
  }
  if (unknownIds) warnings.push(`${unknownIds} ownership entries are not in the player directory.`);
  return { errors, warnings };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * player-rater.json: structure, keys, period rows and value ranges (2026-11-29). Rows are
 * [games, ...totals] with 18 (skater) or 10 (goalie) entries (version 2); totals are null when unavailable.
 */
export function validatePlayerRater(data: unknown, opts: { season?: string } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Player Rater file is not an object.'], warnings };
  // Version 1 (13 / 8 values per row) is still read during the switch-over: its newer categories count as missing.
  if (data.version !== PLAYER_RATER_VERSION && data.version !== 1) errors.push(`Unsupported Player Rater version ${String(data.version)}.`);
  const [skLen, glLen] = data.version === 1 ? [13, 8] : [18, 10];
  if (typeof data.season !== 'string' || !/^\d{8}$/.test(data.season)) errors.push('Player Rater file has no season.');
  else if (opts.season && data.season !== opts.season) errors.push(`Player Rater file is for season ${data.season}; expected ${opts.season}.`);
  if (typeof data.generatedAt !== 'string' || Number.isNaN(Date.parse(data.generatedAt))) errors.push('Player Rater file has no valid generatedAt.');
  if (data.snapshotId !== undefined && (typeof data.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(data.snapshotId))) errors.push('Player Rater file has a malformed snapshotId.');
  if (data.statsFetchedAt !== undefined && (typeof data.statsFetchedAt !== 'string' || Number.isNaN(Date.parse(data.statsFetchedAt)))) errors.push('Player Rater file has no valid statsFetchedAt.');
  if (data.gamesThrough !== null && (typeof data.gamesThrough !== 'string' || !ISO_DAY.test(data.gamesThrough))) errors.push('Player Rater gamesThrough is not a date.');
  if (!isObj(data.periods)) errors.push('Player Rater file has no periods.');
  if (!isObj(data.skaters) || !isObj(data.goalies)) return { errors: [...errors, 'Player Rater file has no skaters or goalies.'], warnings };
  const PERIODS = ['s', 'd30', 'd15', 'd7'];
  const checkRow = (id: string, p: string, row: unknown, len: number, signed: number[]) => {
    if (!Array.isArray(row) || row.length !== len) return errors.push(`Player Rater ${id} ${p}: row is not ${len} values.`);
    if (!Number.isInteger(row[0]) || (row[0] as number) < 1) errors.push(`Player Rater ${id} ${p}: invalid games ${String(row[0])}.`);
    row.slice(1).forEach((v, i) => {
      if (v === null) return;
      if (typeof v !== 'number' || !Number.isFinite(v) || (!signed.includes(i + 1) && v < 0)) errors.push(`Player Rater ${id} ${p}: invalid value ${String(v)} at ${i + 1}.`);
    });
  };
  for (const [id, e] of Object.entries(data.skaters)) {
    if (!/^nhl-\d+$/.test(id) || !isObj(e)) { errors.push(`Player Rater skater key ${id} is invalid.`); continue; }
    if (e.pos !== 'F' && e.pos !== 'D') errors.push(`Player Rater skater ${id} has no position.`);
    for (const p of Object.keys(e)) if (p !== 'pos' && !PERIODS.includes(p)) errors.push(`Player Rater skater ${id} has an unknown period ${p}.`);
    for (const p of PERIODS) if (e[p] !== undefined) checkRow(id, p, e[p], skLen, [10]);
  }
  for (const [id, e] of Object.entries(data.goalies)) {
    if (!/^nhl-\d+$/.test(id) || !isObj(e)) { errors.push(`Player Rater goalie key ${id} is invalid.`); continue; }
    for (const p of Object.keys(e)) if (!PERIODS.includes(p)) errors.push(`Player Rater goalie ${id} has an unknown period ${p}.`);
    for (const p of PERIODS) if (e[p] !== undefined) checkRow(id, p, e[p], glLen, []);
  }
  if (data.goalieNames !== undefined) {
    if (!isObj(data.goalieNames)) errors.push('Player Rater goalieNames is not an object.');
    else for (const [id, v] of Object.entries(data.goalieNames)) if (!/^nhl-\d+$/.test(id) || !Array.isArray(v) || v.length !== 2 || v.some((x) => typeof x !== 'string' || !x.trim())) errors.push(`Player Rater goalieNames ${id} is not [name, team].`);
  }
  const seasonGoalies = Object.values(data.goalies).filter((g) => isObj(g) && g.s).length;
  if (seasonGoalies === 0) warnings.push('Player Rater file has no goalie season totals.');
  // A goalie with games and no season shutouts means stale season data (the rater then leaves SO out of PR).
  const noShutouts = Object.values(data.goalies).filter((g) => isObj(g) && Array.isArray(g.s) && g.s[7] === null).length;
  if (noShutouts) warnings.push(`${noShutouts} goalies have no season shutouts (SO is left out of the season rating until they are filled).`);
  if (data.version === PLAYER_RATER_VERSION && !errors.length) {
    // Missing values and impossible relations (warnings: they show in CI and the data check without blocking a deploy).
    const NAMES = ['GP', 'G', 'A', 'PTS', 'PPP', 'SHP', 'SOG', 'HIT', 'BLK', 'PIM', '+/-', 'FOW', 'TOI', 'PPG', 'SHG', 'GWG', 'FOL', 'HAT'];
    const nulls = new Map<string, number>();
    let relation = 0;
    let shrink = 0;
    const fo: Record<string, [number, number]> = {};
    for (const e of Object.values(data.skaters)) {
      if (!isObj(e)) continue;
      const rows = PERIODS.map((p) => e[p] as (number | null)[] | undefined);
      rows.forEach((row, pi) => {
        if (!row) return;
        row.forEach((x, i) => { if (x === null) nulls.set(`${PERIODS[pi]} ${NAMES[i]}`, (nulls.get(`${PERIODS[pi]} ${NAMES[i]}`) ?? 0) + 1); });
        const [, g, , , ppp, shp, , , , , , fow, , ppg, shg, gwg, fol, hat] = row;
        const gt = (x: number | null | undefined, y: number | null | undefined) => typeof x === 'number' && typeof y === 'number' && x > y;
        if (gt(ppg, ppp) || gt(shg, shp) || gt(gwg, g) || (typeof hat === 'number' && typeof g === 'number' && hat * 3 > g)) relation++;
        const f = (fo[PERIODS[pi]!] ??= [0, 0]);
        f[0] += typeof fow === 'number' ? fow : 0;
        f[1] += typeof fol === 'number' ? fol : 0;
      });
      // Shorter periods never hold more than longer ones (s, d30, d15, d7 order), except signed +/-.
      for (let pi = 1; pi < rows.length; pi++) {
        const long = rows[pi - 1], short = rows[pi];
        if (long && short && short.some((x, i) => i !== 10 && typeof x === 'number' && typeof long[i] === 'number' && x > (long[i] as number))) shrink++;
      }
    }
    if (nulls.size) warnings.push(`Player Rater skater rows have missing values: ${[...nulls].slice(0, 6).map(([k, n]) => `${k} ×${n}`).join(', ')}.`);
    if (relation) warnings.push(`${relation} Player Rater skater rows break PPG ≤ PPP, SHG ≤ SHP, GWG ≤ G or 3×HAT ≤ G.`);
    if (shrink) warnings.push(`${shrink} Player Rater skaters have a shorter period with more than a longer one.`);
    for (const [p, [w, l]] of Object.entries(fo)) if (Math.abs(w - l) > Math.max(5, 0.01 * w)) warnings.push(`Player Rater ${p}: faceoff wins (${w}) and losses (${l}) don't balance.`);
  }
  return { errors: errors.slice(0, 50), warnings };
}

/**
 * insights-inputs.json: structure, keys, windows and value ranges. Missing evidence is null or an absent
 * key, never 0; a player id not in the directory is a warning (the files can be a refresh apart).
 */
export function validateInsightsInputs(data: unknown, opts: { season?: string; playerIds?: ReadonlySet<string> } = {}): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(data)) return { errors: ['Insights inputs file is not an object.'], warnings };
  if (data.version !== INSIGHTS_VERSION) errors.push(`Unsupported insights inputs version ${String(data.version)}.`);
  if (typeof data.season !== 'string' || !/^\d{8}$/.test(data.season)) errors.push('Insights inputs have no season.');
  else if (opts.season && data.season !== opts.season) errors.push(`Insights inputs are for season ${data.season}; expected ${opts.season}.`);
  if (typeof data.generatedAt !== 'string' || Number.isNaN(Date.parse(data.generatedAt))) errors.push('Insights inputs have no valid generatedAt.');
  for (const k of ['gamesThrough', 'settledThrough'] as const) if (data[k] !== null && !(typeof data[k] === 'string' && ISO_DAY.test(data[k] as string))) errors.push(`Insights inputs ${k} is not a date or null.`);
  if (!Number.isInteger(data.windowNights) || !Number.isInteger(data.windowTarget) || (data.windowNights as number) < 0 || (data.windowNights as number) > (data.windowTarget as number)) errors.push('Insights inputs window counts are invalid.');
  if (typeof data.complete !== 'boolean') errors.push('Insights inputs have no complete flag.');
  if (!isObj(data.settings) || !isObj(data.sources)) errors.push('Insights inputs have no settings or sources.');
  if (!isObj(data.players) || !isObj(data.teams) || !isObj(data.goalies)) return { errors: [...errors, 'Insights inputs have no players, teams or goalies.'], warnings };
  const nonNeg = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
  const intOrNull = (v: unknown, allowNeg = false) => v === null || (typeof v === 'number' && Number.isInteger(v) && (allowNeg || v >= 0));
  const checkWindow = (id: string, name: string, w: unknown, maxGp: number) => {
    if (!isObj(w) || !isObj(w.talent) || !isObj(w.opportunity)) return errors.push(`${id} ${name}: missing talent/opportunity.`);
    if (!Number.isInteger(w.gp) || (w.gp as number) < 1 || (w.gp as number) > maxGp) errors.push(`${id} ${name}: games ${String(w.gp)}.`);
    if (typeof w.from !== 'string' || typeof w.to !== 'string' || !ISO_DAY.test(w.from) || !ISO_DAY.test(w.to) || w.from > w.to) errors.push(`${id} ${name}: dates.`);
    for (const [k, v] of Object.entries(w.talent)) if (!intOrNull(v, k === 'pm')) errors.push(`${id} ${name}: talent.${k} ${String(v)}.`);
    for (const k of ['toi', 'evToi', 'ppToi', 'shToi', 'teamPpToi']) if (!nonNeg(w.opportunity[k])) errors.push(`${id} ${name}: opportunity.${k}.`);
    const share = w.opportunity.ppShare;
    if (share !== null && !(typeof share === 'number' && share >= 0 && share <= 1)) errors.push(`${id} ${name}: ppShare ${String(share)}.`);
    return 0;
  };
  const PP_STATES = ['insufficient', 'none', 'observed', 'confirmed'];
  const checkFeatures = (id: string, f: unknown) => {
    if (!isObj(f) || (f.group !== 'F' && f.group !== 'D') || !isObj(f.rates) || !isObj(f.minutes) || !isObj(f.pp)) return errors.push(`${id} features are malformed.`);
    for (const [k, v] of Object.entries(f.rates)) if (!(v === null || (typeof v === 'number' && Number.isFinite(v) && (k === 'pm' || v >= 0)))) errors.push(`${id} features.rates.${k} ${String(v)}.`);
    for (const c of ['nextWeek', 'playoffs']) {
      const m = f.minutes[c];
      if (!isObj(m) || !['toi', 'evToi', 'shToi'].every((k) => typeof m[k] === 'number' && (m[k] as number) >= 0 && (m[k] as number) < 70) || !(typeof m.ppShare === 'number' && m.ppShare >= 0 && m.ppShare <= 1)) errors.push(`${id} features.minutes.${c} is invalid.`);
    }
    if (!PP_STATES.includes(f.pp.state as string)) errors.push(`${id} features.pp.state ${String(f.pp.state)}.`);
    if (f.participation !== undefined) {
      const q = f.participation;
      const unit = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1;
      if (!isObj(q) || !unit(q.nextWeek) || !Number.isInteger(q.teamGames) || !Number.isInteger(q.streak) || (q.streak as number) > (q.teamGames as number) || !Number.isInteger(q.played) || (q.played as number) > (q.teamGames as number)) errors.push(`${id} features.participation is invalid.`);
    }
    // Rules that must hold in the data itself: only forwards are confirmed, and only with enough history.
    if (f.pp.state === 'confirmed' && f.group !== 'F') errors.push(`${id}: a defenceman has a confirmed PP promotion.`);
    if (f.pp.state !== 'insufficient' && !((f.pp.usableGames as number) >= PP_RULE.minUsableGames)) errors.push(`${id}: PP status without enough usable games.`);
    return 0;
  };
  let unknown = 0;
  for (const [id, p] of Object.entries(data.players)) {
    if (!/^nhl-\d+$/.test(id) || !isObj(p) || typeof p.team !== 'string' || !/^[A-Z]{3}$/.test(p.team)) { errors.push(`Insights player ${id} is malformed.`); continue; }
    if (opts.playerIds && !opts.playerIds.has(id)) unknown++;
    if (p.last5 !== undefined) checkWindow(id, 'last5', p.last5, 5);
    if (p.last10 !== undefined) checkWindow(id, 'last10', p.last10, 10);
    if (isObj(p.last5) && isObj(p.last10) && (p.last5.gp as number) > (p.last10.gp as number)) errors.push(`${id}: last5 has more games than last10.`);
    if (p.window !== undefined) checkWindow(id, 'window', p.window, 120);
    if (p.features !== undefined) checkFeatures(id, p.features);
    if (p.season !== undefined && (!isObj(p.season) || !Number.isInteger(p.season.gp) || (p.season.gp as number) < 1 || !isObj(p.season.talent) || !isObj(p.season.opportunity))) errors.push(`${id} season block is malformed.`);
  }
  for (const [id, g] of Object.entries(data.goalies)) {
    if (!/^nhl-\d+$/.test(id) || !isObj(g) || typeof g.team !== 'string') { errors.push(`Insights goalie ${id} is malformed.`); continue; }
    if (opts.playerIds && !opts.playerIds.has(id)) unknown++;
    for (const w of [g.last5, g.season]) {
      if (w === undefined) continue;
      if (!isObj(w) || (w.sv as number) > (w.sa as number) || !(w.svPct === null || (typeof w.svPct === 'number' && w.svPct >= 0 && w.svPct <= 1))) errors.push(`${id} goalie window is invalid.`);
    }
  }
  for (const id of Object.keys(data.teams)) if (!/^[A-Z]{3}$/.test(id)) errors.push(`Insights team key ${id} is invalid.`);
  if (unknown) warnings.push(`${unknown} insights entries are not in the player directory.`);
  return { errors, warnings };
}


const GAMELOG_KEYS = new Set(['version', 'season', 'snapshotId', 'statsFetchedAt', 'gamesThrough', 'nhlId', 'kind', 'd', 'games']);
const TEAM_CODE = /^[A-Z]{3}$/;

/**
 * Player Cards game logs (2026-12-02): the manifest and every player file. Structure, one snapshot (every file carries the manifest's id, which must be the
 * stats file's), only the documented keys (no private or raw data), chronological rows with the right number of values, and the played games against the
 * season GP of the stats file (a difference is reported as a warning: the logs can lag the stats by the night being played, or a night can be incomplete).
 */
export function validateGameLogs(
  manifest: unknown,
  files: ReadonlyMap<number, unknown>,
  opts: { season?: string; snapshotId?: string; statsFetchedAt?: string; seasonGp?: ReadonlyMap<number, number>; dataThrough?: string } = {},
): ValidationResult & { playedMatchesSeasonGp: number; playedDiffersFromSeasonGp: number } {
  const errors: string[] = [];
  const warnings: string[] = [];
  let matches = 0;
  let differs = 0;
  const done = () => ({ errors, warnings, playedMatchesSeasonGp: matches, playedDiffersFromSeasonGp: differs });
  if (!isObj(manifest)) return { ...done(), errors: ['Game log manifest is not an object.'] };
  if (manifest.version !== GAMELOG_VERSION) errors.push(`Unsupported game log version ${String(manifest.version)}.`);
  if (typeof manifest.season !== 'string' || !/^\d{8}$/.test(manifest.season)) errors.push('Game log manifest has no season.');
  else if (opts.season && manifest.season !== opts.season) errors.push(`Game log manifest is for season ${manifest.season}; expected ${opts.season}.`);
  if (manifest.snapshotId !== undefined && (typeof manifest.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(manifest.snapshotId))) errors.push('Game log manifest has a malformed snapshotId.');
  if (opts.snapshotId !== undefined && manifest.snapshotId !== opts.snapshotId) errors.push(`Game logs are snapshot ${String(manifest.snapshotId)}; the stats are ${opts.snapshotId}.`);
  if (opts.statsFetchedAt !== undefined && manifest.statsFetchedAt !== opts.statsFetchedAt) errors.push(`Game logs were built from stats fetched ${String(manifest.statsFetchedAt)}; the stats file was fetched ${opts.statsFetchedAt}.`);
  if (manifest.gamesThrough !== null && (typeof manifest.gamesThrough !== 'string' || !ISO_DAY.test(manifest.gamesThrough))) errors.push('Game log gamesThrough is not a date.');
  if (opts.dataThrough !== undefined && manifest.gamesThrough !== opts.dataThrough) errors.push(`Game logs end at ${String(manifest.gamesThrough)}; the stats end at the cutoff ${opts.dataThrough}.`);
  if (manifest.players !== files.size) errors.push(`Game log manifest lists ${String(manifest.players)} players; ${files.size} files exist.`);
  if (manifest.pending !== undefined && (!Array.isArray(manifest.pending) || manifest.pending.some((x) => !isObj(x) || typeof x.nhlId !== 'number' || typeof x.stat !== 'string' || (x.kind !== undefined && x.kind !== 'G') || typeof x.total !== 'number' || typeof x.logSum !== 'number' || typeof x.firstSeenDayEt !== 'string'))) errors.push('Game log manifest has a malformed pending list.');
  for (const [id, raw] of files) {
    const tag = `Game log ${id}`;
    if (!isObj(raw)) { errors.push(`${tag} is not an object.`); continue; }
    for (const k of Object.keys(raw)) if (!GAMELOG_KEYS.has(k)) errors.push(`${tag} has an unexpected field ${k}.`);
    if (raw.version !== GAMELOG_VERSION || raw.season !== manifest.season || raw.snapshotId !== manifest.snapshotId || raw.statsFetchedAt !== manifest.statsFetchedAt || raw.gamesThrough !== manifest.gamesThrough) { errors.push(`${tag} does not belong to the manifest's snapshot.`); continue; }
    if (raw.nhlId !== id || (raw.kind !== 'S' && raw.kind !== 'G')) { errors.push(`${tag} has a wrong id or kind.`); continue; }
    if (!Array.isArray(raw.games) || raw.games.length === 0) { errors.push(`${tag} has no games.`); continue; }
    const width = raw.kind === 'S' ? GAMELOG_SKATER_VALUES.length : GAMELOG_GOALIE_VALUES.length;
    let prev = '';
    let played = 0;
    for (const r of raw.games as unknown[]) {
      if (!Array.isArray(r) || r.length < 5 || typeof r[0] !== 'string' || !ISO_DAY.test(r[0]) || typeof r[1] !== 'string' || !TEAM_CODE.test(r[1]) || (r[2] !== 0 && r[2] !== 1) || typeof r[3] !== 'string' || !TEAM_CODE.test(r[3]) || !['p', 'm', 'u'].includes(r[4] as string)) { errors.push(`${tag} has a malformed row.`); break; }
      if (r[0] < prev) { errors.push(`${tag} rows are not in date order.`); break; }
      prev = r[0];
      if (r[4] === 'p') {
        played++;
        const v = r.slice(5);
        if (v.length !== width || v.some((x) => x !== null && (typeof x !== 'number' || !Number.isFinite(x)))) { errors.push(`${tag} has a played game without ${width} values.`); break; }
        if (v.some((x, i) => typeof x === 'number' && x < 0 && !(raw.kind === 'S' && GAMELOG_SKATER_VALUES[i] === 'pm'))) { errors.push(`${tag} has a negative count.`); break; }
      } else if (r.length !== 5) { errors.push(`${tag} has values on a game the player did not play.`); break; }
    }
    const gp = opts.seasonGp?.get(id);
    if (gp !== undefined && raw.kind === 'S') { if (played === gp) matches++; else differs++; }
  }
  if (differs > 0) warnings.push(`${differs} skaters' played games differ from their season GP (${matches} match).`);
  return done();
}
