/**
 * Freshness of the published snapshot (2026-12-06; docs §J "Completed-night cutoff", §K "Freshness monitor").
 *
 * A green refresh run does not mean the site is current: the published snapshot must contain the newest completed NHL night. This compares the newest night
 * whose games are all final (the NHL schedule) with the `dataThrough` of the published skater-stats.json and says WHY they differ:
 *   fresh             the snapshot ends at the newest completed night.
 *   waiting           a newer night has games not final yet (nothing to publish for it; not an incident).
 *   feeds-behind      the night is final but the NHL's statistics are not all there and consistent yet (cutoff.ts readiness); not ours to fix, alerts if it lasts.
 *   request-rejected  the night is final but the NHL Stats API refuses the pipeline's request (HTTP 4xx, readiness kind 'rejected'): ours to fix, alerts at once
 *                     (2026-12-18 incident: this used to read as feeds-behind and alerted only after 24 hours).
 *   not-published     the night is final and its statistics are ready, but no snapshot has it: waiting for the next refresh, alerts if it lasts.
 *   refresh-failing   as above, and the latest refresh run failed: alerts at once.
 *   inconsistent      the snapshot ends AFTER the newest completed night: alerts at once (no cutoff in the snapshot: a warning, until the rollout; a stale deploy: a warning).
 * Lateness is measured from the latest time the night can plausibly have ended (its last start + LATEST_GAME_END_MS): the schedule has no end times, so a real
 * delay is never overstated. Pure; scripts/check-freshness.ts fetches and reports.
 */
import { evaluateNights, type NightEvaluation } from './cutoff.ts';
import type { Game } from '../../domain/types.ts';

export const FRESHNESS_RULES = {
  /** The longest regular-season game on record is 3:16 and starts run late: a night is certainly over this long after its last start. */
  latestGameEndMs: 3.5 * 3_600_000,
  /** Final but the statistics are not there: warn after this, alert after the second. */
  feedsWarnMs: 90 * 60_000,
  feedsAlertMs: 4 * 3_600_000,
  /** Ready but not published: warn after the first, alert after the second (the refresh runs about every six hours). */
  publishWarnMs: 3.5 * 3_600_000,
  publishAlertMs: 7 * 3_600_000,
} as const;

export interface ScheduleGame extends Game {
  state: string;
  startUtc: string | null;
}

/** api-web /schedule/{date} → regular-season games that will be played (postponed, cancelled and suspended games are not on the schedule, as in nhl.ts). */
export function parseScheduleWeek(body: unknown): ScheduleGame[] {
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!obj(body) || !Array.isArray(body.gameWeek)) throw new Error('NHL schedule response has no gameWeek');
  const out: ScheduleGame[] = [];
  for (const day of body.gameWeek) {
    if (!obj(day) || typeof day.date !== 'string' || !Array.isArray(day.games)) throw new Error('NHL schedule response has a malformed gameWeek entry');
    for (const g of day.games) {
      if (!obj(g) || g.gameType !== 2) continue;
      if (typeof g.gameScheduleState === 'string' && ['PPD', 'CNCL', 'SUSP'].includes(g.gameScheduleState)) continue;
      const abbrev = (t: unknown) => (obj(t) ? (typeof t.abbrev === 'string' ? t.abbrev : obj(t.abbrev) && typeof t.abbrev.default === 'string' ? t.abbrev.default : '') : '');
      out.push({ id: String(g.id), date: day.date, home: abbrev(g.homeTeam), away: abbrev(g.awayTeam), state: typeof g.gameState === 'string' ? g.gameState : '', startUtc: typeof g.startTimeUTC === 'string' ? g.startTimeUTC : null });
    }
  }
  return out;
}

export type FreshnessState = 'fresh' | 'waiting' | 'feeds-behind' | 'request-rejected' | 'not-published' | 'refresh-failing' | 'inconsistent';
export type Severity = 'ok' | 'warn' | 'alert';
export interface FreshnessInput {
  nowMs: number;
  todayEt: string;
  games: readonly ScheduleGame[];
  /** The published skater-stats.json `dataThrough` (undefined: a snapshot from before the cutoff). */
  publishedThrough: string | undefined;
  /** Readiness of the newest completed night's statistics, evaluated only when it is newer than the published cutoff. */
  readiness?: { ok: true } | { ok: false; reason: string; kind?: 'totals' | 'rejected' };
  /** The newest refresh-data run. */
  lastRun?: { conclusion: string | null; status: string; createdAt: string; url: string };
  /** The deployed site's snapshot id and the committed one (when the site could be read). */
  deployedSnapshotId?: string;
  publishedSnapshotId?: string;
}
export interface FreshnessReport {
  state: FreshnessState;
  severity: Severity;
  latestCompletedNight: string | null;
  publishedThrough: string | null;
  openNights: string[];
  /** Milliseconds since the latest plausible end of the latest completed night (null when fresh / unknown). */
  lateMs: number | null;
  lines: string[];
}

const hm = (ms: number) => `${Math.floor(ms / 3_600_000)}h${String(Math.round((ms % 3_600_000) / 60_000)).padStart(2, '0')}`;

export function evaluateFreshness(input: FreshnessInput): FreshnessReport {
  const rules = FRESHNESS_RULES;
  const states = Object.fromEntries(input.games.map((g) => [g.id, g.state]));
  const nights = evaluateNights(input.games, states, input.todayEt);
  const latest: NightEvaluation | undefined = nights.find((n) => n.open.length === 0);
  const newerOpen = nights.filter((n) => n.open.length > 0 && (!latest || n.date > latest.date)).map((n) => n.date);
  const base = { latestCompletedNight: latest?.date ?? null, publishedThrough: input.publishedThrough ?? null, openNights: newerOpen };
  const done = (state: FreshnessState, severity: Severity, lines: string[], lateMs: number | null = null): FreshnessReport => ({ state, severity, ...base, lateMs, lines });
  const siteLines: string[] = [];
  let siteSeverity: Severity = 'ok';
  if (input.deployedSnapshotId !== undefined && input.publishedSnapshotId !== undefined && input.deployedSnapshotId !== input.publishedSnapshotId) {
    siteLines.push(`the deployed site serves snapshot ${input.deployedSnapshotId}, the committed snapshot is ${input.publishedSnapshotId} (a deploy has not completed)`);
    siteSeverity = 'warn';
  }
  const worst = (a: Severity, b: Severity): Severity => (a === 'alert' || b === 'alert' ? 'alert' : a === 'warn' || b === 'warn' ? 'warn' : 'ok');
  // No completed night in the schedule window (a break in the schedule, or the season start): nothing is due.
  if (!latest) {
    const failing = input.lastRun && input.lastRun.status === 'completed' && input.lastRun.conclusion && !['success', 'skipped'].includes(input.lastRun.conclusion);
    return done('waiting', worst(siteSeverity, failing ? 'warn' : 'ok'), ['the NHL schedule shows no completed night in the last days: nothing is due', ...(failing ? [`but the latest refresh run ${input.lastRun!.conclusion} (${input.lastRun!.url})`] : []), ...siteLines]);
  }
  // Only until the cutoff is rolled out: the validators refuse a file without one after a snapshot that had one.
  if (!input.publishedThrough) return done('inconsistent', 'warn', ['the published snapshot has no cutoff (dataThrough): it is from before the completed-night cutoff, so its freshness cannot be checked', ...siteLines]);
  if (input.publishedThrough > latest.date) return done('inconsistent', 'alert', [`the published snapshot ends at ${input.publishedThrough}, after the newest completed night ${latest.date}: a game of that night is not final in the NHL schedule`, ...siteLines]);
  if (input.publishedThrough === latest.date) {
    const w = newerOpen.length ? ` Night(s) ${newerOpen.join(', ')} still have games not final.` : '';
    return done(newerOpen.length ? 'waiting' : 'fresh', siteSeverity, [`the published snapshot ends at ${latest.date}, the newest completed night.${w}`, ...siteLines]);
  }
  // The published snapshot is older than the newest completed night.
  const starts = input.games.filter((g) => g.date === latest.date && g.startUtc).map((g) => Date.parse(g.startUtc!));
  const lateMs = starts.length ? Math.max(0, input.nowMs - (Math.max(...starts) + rules.latestGameEndMs)) : 0;
  const head = `the night ${latest.date} is final (${latest.games} games) but the published snapshot ends at ${input.publishedThrough}`;
  if (input.readiness && !input.readiness.ok && input.readiness.kind === 'rejected') {
    return done('request-rejected', 'alert', [`${head}; the NHL Stats API refuses the pipeline's request, so no refresh can publish it until the request is fixed: ${input.readiness.reason}`, `${hm(lateMs)} after the night can last have ended`, ...siteLines], lateMs);
  }
  if (input.readiness && !input.readiness.ok) {
    const sev: Severity = lateMs >= rules.feedsAlertMs ? 'alert' : lateMs >= rules.feedsWarnMs ? 'warn' : 'ok';
    return done('feeds-behind', worst(sev, siteSeverity), [`${head}; the NHL's statistics for it are not complete and consistent yet: ${input.readiness.reason}`, `${hm(lateMs)} after the night can last have ended`, ...siteLines], lateMs);
  }
  const r = input.lastRun;
  if (r && r.status === 'completed' && r.conclusion && !['success', 'skipped'].includes(r.conclusion)) {
    return done('refresh-failing', 'alert', [`${head}; its statistics are ready, and the latest refresh run ${r.conclusion} (${r.createdAt}, ${r.url})`, `${hm(lateMs)} after the night can last have ended`, ...siteLines], lateMs);
  }
  const sev: Severity = lateMs >= rules.publishAlertMs ? 'alert' : lateMs >= rules.publishWarnMs ? 'warn' : 'ok';
  const lastOk = r ? `latest refresh run: ${r.status}${r.conclusion ? ` / ${r.conclusion}` : ''} at ${r.createdAt}` : 'no refresh run found';
  return done('not-published', worst(sev, siteSeverity), [`${head}; its statistics are ready and no snapshot has it yet (${lastOk})`, `${hm(lateMs)} after the night can last have ended`, ...siteLines], lateMs);
}

export interface RunSummary {
  conclusion: string | null;
  status: string;
  createdAt: string;
  url: string;
  title: string;
}
/** The newest refresh run that is not a dry run: a manual dry run (the workflow names it "(dry run)") neither fails the monitor nor hides a failing scheduled run. */
export function pickLastRun(runs: readonly RunSummary[]): RunSummary | undefined {
  return runs.find((r) => !/\(dry run\)/i.test(r.title));
}
