import { ScheduleIndex } from '../domain/schedule.ts';
import type { Player, Team } from '../domain/types.ts';
import { GAMELOG_DIR, GAMELOG_MANIFEST_PATH, INSIGHTS_PATH, OWNERSHIP_PATH, PLAYER_RATER_PATH, historicalRaterPath, type GameLogFile, type GameLogManifest, type InsightsInputsFile, type OwnershipFile, type PlayerRaterFile, type PlayersFile, type ScheduleFile } from './format.ts';
import { validateGameLogs, validateInsightsInputs, validateOwnership, validatePlayerRater, validatePlayers, validateSchedule } from './validate.ts';

export type DirectoryPlayer = PlayersFile['players'][number];

export interface Dataset {
  schedule: ScheduleIndex;
  teams: Team[];
  season: string;
  scheduleFetchedAt: string;
  playersFetchedAt: string;
  eligibilityDetail: string;
  players: DirectoryPlayer[];
  warnings: string[];
}

export type DataStatus =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; data: Dataset; stale: boolean };

/** Data older than this is shown as stale. The refresh job runs daily. */
export const STALE_AFTER_MS = 3 * 86_400_000;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

export function buildDataset(scheduleRaw: unknown, playersRaw: unknown): Dataset {
  const sv = validateSchedule(scheduleRaw);
  if (sv.errors.length) throw new Error(`Schedule data failed validation: ${sv.errors[0]}`);
  const sched = scheduleRaw as ScheduleFile;
  const teamIds = new Set(sched.teams.map((t) => t.id));
  const pv = validatePlayers(playersRaw, teamIds);
  if (pv.errors.length) throw new Error(`Player data failed validation: ${pv.errors[0]}`);
  const players = playersRaw as PlayersFile;
  return {
    schedule: new ScheduleIndex(sched.games),
    teams: sched.teams,
    season: sched.season,
    scheduleFetchedAt: sched.fetchedAt,
    playersFetchedAt: players.fetchedAt,
    eligibilityDetail: players.sources.eligibility.detail,
    players: players.players,
    warnings: [...sv.warnings, ...pv.warnings],
  };
}

export async function loadDataset(base = import.meta.env.BASE_URL): Promise<Dataset> {
  const [s, p] = await Promise.all([getJson(`${base}data/schedule.json`), getJson(`${base}data/players.json`)]);
  return buildDataset(s, p);
}

export function isStale(data: Dataset, now = Date.now()): boolean {
  const t = Date.parse(data.scheduleFetchedAt);
  return Number.isNaN(t) || now - t > STALE_AFTER_MS;
}

/**
 * Resolve saved player ids. Ids can change when a player gains an NHL match
 * (espn-123 → nhl-456), so ids are also looked up by their source id.
 */
export function buildPlayerLookup(players: readonly Player[], custom: readonly Player[]) {
  const byId = new Map<string, Player>();
  const alias = new Map<string, Player>();
  for (const p of [...players, ...custom]) {
    byId.set(p.id, p);
    if (p.nhlId !== undefined) alias.set(`nhl-${p.nhlId}`, p);
    if (p.espnId !== undefined) alias.set(`espn-${p.espnId}`, p);
  }
  return {
    byId,
    resolve(id: string): Player | undefined {
      return byId.get(id) ?? alias.get(id);
    },
  };
}

/**
 * Insights candidate rule (owner decision 2026-11-27): a player must be on a current NHL roster at the
 * latest refresh (the NHL roster/{team}/current feed). Injured players still on that roster stay
 * eligible; players off it are not, whatever their games, AHL lines, ESPN team or ownership.
 */
export function isOnCurrentNhlRoster(p: Pick<DirectoryPlayer, 'nhlId' | 'inactive'>): boolean {
  return p.nhlId !== undefined && !p.inactive;
}

export interface OwnershipData {
  season: string;
  fetchedAt: string;
  /** Directory id ("nhl-<nhlId>") → ESPN ownership. A player with no entry has unknown ownership. */
  byPlayerId: ReadonlyMap<string, { espnId: number; pct: number }>;
}

/** Ownership older than this is stale and must not be used for ranking. The refresh runs four times a day. */
export const OWNERSHIP_STALE_AFTER_MS = 48 * 3_600_000;

/** Parse ownership.json for this season; undefined when it is invalid or for another season (never throws). */
export function buildOwnershipData(raw: unknown, season: string): OwnershipData | undefined {
  if (validateOwnership(raw, { season }).errors.length) return undefined;
  const file = raw as OwnershipFile;
  return { season: file.season, fetchedAt: file.fetchedAt, byPlayerId: new Map(Object.entries(file.players)) };
}

/** Optional: the app works without ownership. Missing, unreadable or invalid files give undefined. */
export async function loadOwnership(season: string, base = import.meta.env.BASE_URL): Promise<OwnershipData | undefined> {
  try {
    return buildOwnershipData(await getJson(`${base}${OWNERSHIP_PATH}`), season);
  } catch {
    return undefined;
  }
}

export function isOwnershipStale(o: OwnershipData, now = Date.now()): boolean {
  const t = Date.parse(o.fetchedAt);
  return Number.isNaN(t) || now - t > OWNERSHIP_STALE_AFTER_MS;
}

/** Ownership the Insights ranking may use: none when it is missing, invalid or stale. */
export function ownershipForRanking(o: OwnershipData | undefined, now = Date.now()): OwnershipData | undefined {
  return o && !isOwnershipStale(o, now) ? o : undefined;
}

/** Parse player-rater.json for this season; undefined when invalid or for another season (never throws). */
export function parsePlayerRater(raw: unknown, season: string): PlayerRaterFile | undefined {
  return validatePlayerRater(raw, { season }).errors.length ? undefined : (raw as PlayerRaterFile);
}

/** Optional: the app works without Player Rater inputs (the columns show "—"). */
export async function loadPlayerRater(season: string, base = import.meta.env.BASE_URL, opts: { cacheBust?: boolean; historical?: boolean } = {}): Promise<PlayerRaterFile | undefined> {
  try {
    // A completed season's Player Rater inputs are a static file of season totals (2026-12-02), validated for that season.
    if (opts.historical) return parsePlayerRater(await getJson(`${base}${historicalRaterPath(season)}`), season);
    // cacheBust: the one refetch the Stats Normalizer makes when the stats and the rater carry different snapshot ids.
    return parsePlayerRater(await getJson(`${base}${PLAYER_RATER_PATH}${opts.cacheBust ? `?snapshot-retry=${Date.now()}` : ''}`), season);
  } catch {
    return undefined;
  }
}

/** Insights inputs older than this are stale; their trends must not be used for ranking. */
export const INSIGHTS_STALE_AFTER_MS = 48 * 3_600_000;

/** Parse insights-inputs.json for this season; undefined when invalid or for another season (never throws). */
export function parseInsightsInputs(raw: unknown, season: string): InsightsInputsFile | undefined {
  return validateInsightsInputs(raw, { season }).errors.length ? undefined : (raw as InsightsInputsFile);
}

/**
 * Optional: the app works without Insights inputs. Missing, unreadable or invalid files give undefined. Nothing calls this today:
 * the file is no longer published (it is committed at INSIGHTS_PATH outside public/), so a fetch from the site gives undefined.
 * A future Insights page needs the file published again or bundled at build time.
 */
export async function loadInsightsInputs(season: string, base = import.meta.env.BASE_URL): Promise<InsightsInputsFile | undefined> {
  try {
    return parseInsightsInputs(await getJson(`${base}${INSIGHTS_PATH}`), season);
  } catch {
    return undefined;
  }
}

/** Recent-game trends may be used only when the window is complete and the file is fresh. */
export function insightsTrendsUsable(f: InsightsInputsFile | undefined, now = Date.now()): boolean {
  if (!f || !f.complete) return false;
  const t = Date.parse(f.generatedAt);
  return !Number.isNaN(t) && now - t <= INSIGHTS_STALE_AFTER_MS;
}

/**
 * The Insights engine's data rule: the file is fresh (at most 48 hours old). It doesn't wait for a full
 * window: each insight checks its own evidence (for example, PP confirmation needs 28 usable games).
 */
export function insightsDataFresh(f: InsightsInputsFile | undefined, now = Date.now()): boolean {
  if (!f) return false;
  const t = Date.parse(f.generatedAt);
  return !Number.isNaN(t) && now - t <= INSIGHTS_STALE_AFTER_MS;
}

/** What opening a Player Card finds: the player's game log, nothing yet (no file for this player), or a failure (the files could not be read, or are not one snapshot). */
export type GameLogResult = { status: 'ok'; file: GameLogFile } | { status: 'none' } | { status: 'error'; message: string };

async function fetchGameLog(nhlId: number, base: string, cacheBust: boolean): Promise<GameLogResult> {
  const bust = cacheBust ? `?snapshot-retry=${Date.now()}` : '';
  const manifestRes = await fetch(`${base}${GAMELOG_MANIFEST_PATH}${bust}`, { cache: 'no-cache' });
  if (!manifestRes.ok) return { status: 'error', message: `game log manifest → HTTP ${manifestRes.status}` };
  const manifest = (await manifestRes.json()) as GameLogManifest;
  const res = await fetch(`${base}${GAMELOG_DIR}/${nhlId}.json${bust}`, { cache: 'no-cache' });
  if (res.status === 404) return { status: 'none' };
  if (!res.ok) return { status: 'error', message: `game log ${nhlId} → HTTP ${res.status}` };
  const file = (await res.json()) as GameLogFile;
  // One snapshot: the player's file must be the manifest's (the same refresh), and well formed.
  const v = validateGameLogs({ ...manifest, players: 1 }, new Map([[nhlId, file]]));
  if (v.errors.length) return { status: 'error', message: v.errors[0]! };
  return { status: 'ok', file };
}

/**
 * The derived game log of one NHL player (Player Cards, 2026-12-02). Read with the established cache bypass; if the player's file and the manifest are not one
 * snapshot (a refresh landed between the two requests, or a CDN served a stale file) it is read once more with a cache-busting query before giving up.
 */
export async function loadGameLog(nhlId: number, base = import.meta.env.BASE_URL): Promise<GameLogResult> {
  try {
    const first = await fetchGameLog(nhlId, base, false);
    return first.status === 'error' ? await fetchGameLog(nhlId, base, true) : first;
  } catch (err) {
    return { status: 'error', message: (err as Error).message };
  }
}
