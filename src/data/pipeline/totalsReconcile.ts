/**
 * Season totals against game records (2026-12-04).
 *
 * The NHL revises official scoring 12 to 30 hours after a game, and both its season report and its per-game rows carry the revision.
 * We read per-game rows once, so a later revision leaves a stored game stale while the next season fetch already holds the new total
 * (measured 2026-12-04: 13 skaters, one stale game each, every NHL source agreeing with the others now). Every refresh therefore compares
 * the season totals with the sum of the stored games for every additive skater statistic, re-fetches the nights of the players that differ,
 * and tracks what is still different, so a temporary difference is retried and a persistent one cannot sit unnoticed.
 *
 * Pure functions only; the refresh script (scripts/refresh-insights.ts) does the fetching.
 */
import type { GameLogFile, SkaterStatsFile } from '../format.ts';
import type { WindowMeta } from './insightsWindow.ts';

/** Every additive skater statistic: the game log column (after the 5 leading fields: date, opponent, home, team, played) and the season-stats field. */
export const RECONCILED_STATS = [
  [0, 'goals'], [1, 'assists'], [2, 'ppPoints'], [3, 'ppGoals'], [4, 'shGoals'], [5, 'shPoints'], [6, 'shots'],
  [7, 'hits'], [8, 'blockedShots'], [9, 'penaltyMinutes'], [10, 'plusMinus'], [11, 'gameWinningGoals'], [12, 'faceoffWins'], [13, 'faceoffLosses'],
] as const;
export type ReconciledStat = (typeof RECONCILED_STATS)[number][1];

export interface Mismatch {
  nhlId: number;
  name: string;
  stat: ReconciledStat;
  /** The season total (NHL season report). */
  total: number;
  /** The sum of the stored games the player played. */
  logSum: number;
  /** Nights the player played, newest first (the games that can be stale). */
  nights: string[];
}

/** One tracked difference, kept in the window state across refreshes (private repository; nothing new is published except the declared list below). */
export interface PendingEntry {
  nhlId: number;
  name: string;
  stat: ReconciledStat;
  total: number;
  logSum: number;
  /** When it was first seen (ISO time and Eastern day). */
  firstSeenAt: string;
  firstSeenDayEt: string;
  /** The first |total − logSum|, and the largest since. */
  firstAbsDiff: number;
  maxAbsDiff: number;
  nights: string[];
}
export type PendingMap = Record<string, PendingEntry>;
export const pendingKey = (nhlId: number, stat: string) => `${nhlId}:${stat}`;

/** A declared difference as published in the game log manifest (what the coverage test accepts). */
export interface DeclaredMismatch {
  nhlId: number;
  name: string;
  stat: ReconciledStat;
  total: number;
  logSum: number;
  firstSeenDayEt: string;
}

/**
 * Rules (documented in docs/PROJECT_SOURCE_OF_TRUTH.md §J "Season totals and game records"), chosen from the measured NHL correction timing
 * (revisions appear 12 to 30 hours after the game, one stat of one game by one):
 *  - pending: a difference first seen at most GRACE_DAYS Eastern days ago. Published, retried every refresh, declared in the manifest.
 *  - escalate: a difference older than that, or one that has grown. Still published, but the run fails loudly after publishing until it is resolved.
 *  - block: a difference of BLOCK_ABS_DIFF or more in one statistic, or more than max(BLOCK_MIN_PLAYERS, BLOCK_SHARE of the skaters) players
 *    differing at once, which is not a scorer's correction but a pipeline fault. Nothing is published.
 */
export const RECONCILE_RULES = { graceDays: 3, blockAbsDiff: 3, blockMinPlayers: 25, blockShare: 0.05, lookbackNights: 14, maxRepairNights: 6, retryNewest: 3, refetchMinHours: 3 } as const;

export interface FileLike { games: GameLogFile['games'] }

/** Compare every additive statistic's season total with the sum of the played games. Players without a log, and statistics a played game lacks (null), are not compared. */
export function findMismatches(skaters: SkaterStatsFile['skaters'], files: ReadonlyMap<number, FileLike>): Mismatch[] {
  const out: Mismatch[] = [];
  for (const s of skaters) {
    const f = files.get(s.nhlId);
    if (!f) continue;
    const played = f.games.filter((g) => g[4] === 'p');
    const nights = [...new Set(played.map((g) => g[0] as string))].sort().reverse();
    for (const [i, stat] of RECONCILED_STATS) {
      const total = (s as unknown as Record<string, unknown>)[stat];
      if (typeof total !== 'number') continue;
      let sum = 0;
      let complete = true;
      for (const g of played) {
        const v = g[5 + i];
        if (typeof v !== 'number') complete = false;
        else sum += v;
      }
      if (complete && sum !== total) out.push({ nhlId: s.nhlId, name: s.name, stat, total, logSum: sum, nights });
    }
  }
  return out;
}

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

/**
 * Which nights to fetch again for these differences (at most maxRepairNights): only nights a differing player played, inside the lookback, not fetched in
 * this run and not within refetchMinHours. The newest retryNewest are always retried (a late NHL revision of a recent game); the rest go to nights not yet fetched since the
 * difference was first seen, newest first, so an older stale game is reached over the following refreshes instead of being starved.
 */
export function planRepair(
  mismatches: readonly Mismatch[],
  pending: PendingMap,
  meta: Pick<WindowMeta, 'nights'>,
  windowNights: readonly string[],
  fetchedThisRun: ReadonlySet<string>,
  nowIso: string,
  rules: Pick<typeof RECONCILE_RULES, 'lookbackNights' | 'maxRepairNights' | 'retryNewest' | 'refetchMinHours'> = RECONCILE_RULES,
): string[] {
  const inWindow = new Set(windowNights.slice(-rules.lookbackNights));
  const now = Date.parse(nowIso);
  const firstSeen = new Map<string, string>(); // night → earliest firstSeenAt of a differing player who played it
  for (const m of mismatches) {
    const since = pending[pendingKey(m.nhlId, m.stat)]?.firstSeenAt ?? nowIso;
    for (const n of m.nights) if (inWindow.has(n) && (firstSeen.get(n) === undefined || since < firstSeen.get(n)!)) firstSeen.set(n, since);
  }
  const candidates = [...firstSeen.keys()]
    .filter((n) => !fetchedThisRun.has(n))
    .filter((n) => {
      const st = meta.nights[n];
      return !st || now - Date.parse(st.fetchedAt) >= rules.refetchMinHours * 3_600_000;
    })
    .sort()
    .reverse();
  const picked = candidates.slice(0, rules.retryNewest);
  for (const n of candidates.slice(rules.retryNewest)) {
    if (picked.length >= rules.maxRepairNights) break;
    const st = meta.nights[n];
    if (!st || st.fetchedAt < firstSeen.get(n)!) picked.push(n);
  }
  return picked.sort();
}

/** The tracked differences after a refresh: resolved ones leave, new ones are recorded with their first sighting, remaining ones are updated. */
export function updatePending(prev: PendingMap | undefined, mismatches: readonly Mismatch[], nowIso: string, todayEt: string): PendingMap {
  const next: PendingMap = {};
  for (const m of mismatches) {
    const key = pendingKey(m.nhlId, m.stat);
    const old = prev?.[key];
    const abs = Math.abs(m.total - m.logSum);
    next[key] = {
      nhlId: m.nhlId, name: m.name, stat: m.stat, total: m.total, logSum: m.logSum,
      firstSeenAt: old?.firstSeenAt ?? nowIso,
      firstSeenDayEt: old?.firstSeenDayEt ?? todayEt,
      firstAbsDiff: old?.firstAbsDiff ?? abs,
      maxAbsDiff: Math.max(old?.maxAbsDiff ?? 0, abs),
      nights: m.nights.slice(0, rulesNights),
    };
  }
  return next;
}
const rulesNights = 30;

export type ReconcileLevel = 'ok' | 'pending' | 'escalate' | 'block';
export interface Assessment {
  level: ReconcileLevel;
  /** Human-readable lines for the run log, one per problem (the reason first). */
  lines: string[];
}

export function assess(pending: PendingMap, skaterCount: number, todayEt: string, rules: typeof RECONCILE_RULES = RECONCILE_RULES): Assessment {
  const entries = Object.values(pending);
  if (entries.length === 0) return { level: 'ok', lines: [] };
  const describe = (e: PendingEntry) => `${e.name} (${e.nhlId}) ${e.stat}: season total ${e.total}, game sum ${e.logSum} (${e.total - e.logSum > 0 ? '+' : ''}${e.total - e.logSum}); first seen ${e.firstSeenDayEt}; games on ${e.nights.slice(0, 6).join(', ')}`;
  const players = new Set(entries.map((e) => e.nhlId)).size;
  const limit = Math.max(rules.blockMinPlayers, Math.ceil(skaterCount * rules.blockShare));
  const big = entries.filter((e) => Math.abs(e.total - e.logSum) >= rules.blockAbsDiff);
  if (players > limit || big.length > 0) {
    return {
      level: 'block',
      lines: [
        ...(players > limit ? [`${players} skaters differ at once (limit ${limit}): not an NHL scoring correction, nothing is published`] : []),
        ...big.map((e) => `difference of ${Math.abs(e.total - e.logSum)} or more: ${describe(e)}`),
      ],
    };
  }
  const persistent = entries.filter((e) => dayNumber(todayEt) - dayNumber(e.firstSeenDayEt) > rules.graceDays || e.maxAbsDiff > e.firstAbsDiff);
  if (persistent.length > 0) {
    return { level: 'escalate', lines: persistent.map((e) => `${e.maxAbsDiff > e.firstAbsDiff ? 'growing' : `still different after ${rules.graceDays} days`}: ${describe(e)}`) };
  }
  return { level: 'pending', lines: entries.map((e) => `pending NHL correction: ${describe(e)}`) };
}

export const toDeclared = (pending: PendingMap): DeclaredMismatch[] =>
  Object.values(pending).map((e) => ({ nhlId: e.nhlId, name: e.name, stat: e.stat, total: e.total, logSum: e.logSum, firstSeenDayEt: e.firstSeenDayEt }));
