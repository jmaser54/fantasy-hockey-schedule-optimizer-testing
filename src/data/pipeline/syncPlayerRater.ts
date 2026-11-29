/**
 * Player Rater data sync (2026-11-29; docs/PROJECT_SOURCE_OF_TRUTH.md §K): copies the finished
 * player-rater.json and ownership.json that the Testing repository publishes into another checkout (the Live
 * repository, once the Player Rater is promoted there), so that checkout needs neither the Insights pipeline nor
 * its private game history. Each file is downloaded, validated with the app's own validators, checked for season,
 * format version, coverage and freshness, and written only when its content changed. On any failure the existing
 * destination file is kept and the reason is reported; nothing stale is treated as current.
 *
 * Never run by Testing's own refresh: Testing generates these files itself. The CLI is scripts/sync-player-rater.ts.
 */
import { readFile, rename, writeFile } from 'node:fs/promises';
import { addDays } from '../../domain/dates.ts';
import { OWNERSHIP_STALE_AFTER_MS } from '../load.ts';
import type { OwnershipFile, PlayerRaterFile } from '../format.ts';
import { validateOwnership, validatePlayerRater } from '../validate.ts';
import { playerRaterProblems, sameRaterContent } from './playerRater.ts';

/** Testing's published files (the default source; Live uses these too). */
export const DEFAULT_RATER_URL = 'https://raw.githubusercontent.com/jmaser54/fantasy-hockey-schedule-optimizer-testing/main/public/data/player-rater.json';
export const DEFAULT_OWNERSHIP_URL = 'https://raw.githubusercontent.com/jmaser54/fantasy-hockey-schedule-optimizer-testing/main/public/data/ownership.json';
/** A source whose latest night is more than this many days before the latest past game night is stale. */
export const DEFAULT_MAX_LAG_DAYS = 2;
/** Fewer ownership entries than this means a broken source (the directory has about 900 NHL players). */
export const MIN_OWNERSHIP_PLAYERS = 300;

export type GetJson = (url: string) => Promise<unknown>;

/** JSON over HTTP with a timeout and a few retries (network errors, timeouts and non-2xx responses). */
export function httpGetJson(opts: { attempts?: number; delayMs?: number; timeoutMs?: number; fetchImpl?: typeof fetch } = {}): GetJson {
  const { attempts = 3, delayMs = 1000, timeoutMs = 30_000, fetchImpl = fetch } = opts;
  return async (url) => {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * 2 ** (i - 1)));
      try {
        const res = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer data sync' }, signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(`download failed after ${attempts} attempts: ${(lastErr as Error)?.message ?? String(lastErr)}`);
  };
}

export interface SyncConfig {
  raterUrl: string;
  ownershipUrl: string;
  /** Directory holding the destination files (public/data). */
  outDir: string;
  /** The season the destination serves, e.g. "20262027"; both files must be for it. */
  season: string;
  /** Latest game night before today (Eastern) in the destination's own schedule; null before the season's first night. */
  latestPastNight: string | null;
  maxLagDays?: number;
  now?: Date;
  getJson: GetJson;
}

export type SyncStatus = 'updated' | 'unchanged' | 'kept';
export interface SyncOutcome {
  file: 'player-rater.json' | 'ownership.json';
  status: SyncStatus;
  /** Why the existing file was kept, or what was written. */
  message: string;
  /** True when the source was unavailable, invalid, stale or older than the existing file (worth a warning). */
  failed: boolean;
}

/** The latest game night before `todayEt` (YYYY-MM-DD), from the schedule's games. */
export function latestPastNight(games: readonly { date: string }[], todayEt: string): string | null {
  let best: string | null = null;
  for (const g of games) if (g.date < todayEt && (best === null || g.date > best)) best = g.date;
  return best;
}

const isoMs = (s: string | undefined) => (typeof s === 'string' ? Date.parse(s) : NaN);
const readJson = async (path: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return undefined;
  }
};
async function writeAtomic(path: string, text: string) {
  await writeFile(`${path}.tmp`, text);
  await rename(`${path}.tmp`, path);
}

/** Problems that make a downloaded Player Rater file unusable now (empty = safe to write). */
export function raterSourceProblems(raw: unknown, cfg: Pick<SyncConfig, 'season' | 'latestPastNight' | 'maxLagDays'>): string[] {
  const v = validatePlayerRater(raw, { season: cfg.season });
  if (v.errors.length) return v.errors.slice(0, 3);
  const file = raw as PlayerRaterFile;
  const problems = playerRaterProblems(file);
  if (cfg.latestPastNight !== null) {
    const oldest = addDays(cfg.latestPastNight, -(cfg.maxLagDays ?? DEFAULT_MAX_LAG_DAYS));
    if (file.gamesThrough === null) problems.push(`no game nights yet but the schedule has played nights through ${cfg.latestPastNight}`);
    else if (file.gamesThrough < oldest) problems.push(`stale: games through ${file.gamesThrough}, latest game night ${cfg.latestPastNight} (allowed lag ${cfg.maxLagDays ?? DEFAULT_MAX_LAG_DAYS} days)`);
  }
  return problems;
}

/** Problems that make a downloaded ownership file unusable now (empty = safe to write). */
export function ownershipSourceProblems(raw: unknown, cfg: Pick<SyncConfig, 'season' | 'now'>): string[] {
  const v = validateOwnership(raw, { season: cfg.season });
  if (v.errors.length) return v.errors.slice(0, 3);
  const file = raw as OwnershipFile;
  const problems: string[] = [];
  const count = Object.keys(file.players).length;
  if (count < MIN_OWNERSHIP_PLAYERS) problems.push(`only ${count} players with ownership`);
  const age = (cfg.now ?? new Date()).getTime() - isoMs(file.fetchedAt);
  if (!(age <= OWNERSHIP_STALE_AFTER_MS)) problems.push(`stale: ESPN read ${file.fetchedAt} (more than ${OWNERSHIP_STALE_AFTER_MS / 3_600_000} hours ago)`);
  return problems;
}

const sameOwnershipContent = (a: OwnershipFile | undefined, b: OwnershipFile): boolean => !!a && JSON.stringify({ ...a, fetchedAt: '' }) === JSON.stringify({ ...b, fetchedAt: '' });

/** Download, check and (if changed) write one file; the existing file is never touched on a failure. */
async function syncOne<T>(
  cfg: SyncConfig,
  file: SyncOutcome['file'],
  url: string,
  check: (raw: unknown) => string[],
  compare: (prev: T | undefined, next: T) => { same: boolean; older: boolean },
): Promise<SyncOutcome> {
  const keep = (message: string): SyncOutcome => ({ file, status: 'kept', message: `kept the existing ${file}: ${message}`, failed: true });
  let raw: unknown;
  try {
    raw = await cfg.getJson(url);
  } catch (err) {
    return keep((err as Error).message);
  }
  let problems: string[];
  try {
    problems = check(raw);
  } catch (err) {
    problems = [`unreadable: ${(err as Error).message}`];
  }
  if (problems.length) return keep(problems.join('; '));
  const path = `${cfg.outDir}/${file}`;
  const prev = (await readJson(path)) as T | undefined;
  const next = raw as T;
  const { same, older } = compare(prev, next);
  if (same) return { file, status: 'unchanged', message: `${file} is up to date`, failed: false };
  if (older) return keep('the source is older than the existing file');
  await writeAtomic(path, JSON.stringify(next));
  return { file, status: 'updated', message: `wrote ${file}`, failed: false };
}

/** Sync both files. They are independent: one failing never blocks or reverts the other. */
export async function syncPlayerRaterFiles(cfg: SyncConfig): Promise<SyncOutcome[]> {
  const rater = await syncOne<PlayerRaterFile>(
    cfg,
    'player-rater.json',
    cfg.raterUrl,
    (raw) => raterSourceProblems(raw, cfg),
    (prev, next) => {
      const valid = prev && validatePlayerRater(prev, { season: cfg.season }).errors.length === 0;
      const p = valid ? prev : undefined;
      const older = !!p && ((p.gamesThrough !== null && (next.gamesThrough === null || next.gamesThrough < p.gamesThrough)) || (next.gamesThrough === p.gamesThrough && isoMs(next.generatedAt) < isoMs(p.generatedAt)));
      return { same: sameRaterContent(p, next), older };
    },
  );
  const ownership = await syncOne<OwnershipFile>(
    cfg,
    'ownership.json',
    cfg.ownershipUrl,
    (raw) => ownershipSourceProblems(raw, cfg),
    (prev, next) => {
      const valid = prev && validateOwnership(prev, { season: cfg.season }).errors.length === 0;
      const p = valid ? prev : undefined;
      return { same: sameOwnershipContent(p, next), older: !!p && isoMs(next.fetchedAt) < isoMs(p.fetchedAt) };
    },
  );
  return [rater, ownership];
}
