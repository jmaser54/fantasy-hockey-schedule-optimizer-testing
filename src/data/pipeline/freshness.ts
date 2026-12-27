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
 *   refresh-failing   the latest refresh run failed BEFORE it published (fetch, publication or reconciliation): alerts at once. A run whose snapshot was published and
 *                     whose smoke test failed is a verification problem, and a failed deployment a deployment problem: warnings, named as such (2026-12-27).
 *   inconsistent      the snapshot ends AFTER the newest completed night: alerts at once (no cutoff in the snapshot: a warning, until the rollout).
 *   site-behind       the public site has not served a snapshot published more than an hour ago (evaluateSite); a warning until then.
 *   site-unverified   which snapshot the public site serves could not be established: never read as current; a warning, an alert after the same hour.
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
  /** A published snapshot normally reaches the public site in about a minute: a site still without it after this is an alert. */
  siteBehindMs: 3_600_000,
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

export type FreshnessState = 'fresh' | 'waiting' | 'feeds-behind' | 'request-rejected' | 'not-published' | 'refresh-failing' | 'inconsistent' | 'site-behind' | 'site-unverified';
export type Severity = 'ok' | 'warn' | 'alert';

/** One job of a refresh run, as the Actions API lists it (a job of the called deploy workflow is "deploy / <job>"). */
export interface RunJob {
  name: string;
  status: string;
  conclusion: string | null;
  steps?: { name: string; conclusion: string | null }[];
}
/**
 * What a refresh run did: `data-failure` nothing trustworthy was published (fetch, publication or reconciliation failed); `deploy-failure` published, not deployed;
 * `verification-failure` published and deployed, only the smoke test failed; `running` nothing decided yet; `unknown` failed, but its jobs do not say where.
 */
export type RunOutcome = 'ok' | 'running' | 'data-failure' | 'deploy-failure' | 'verification-failure' | 'unknown';
export interface RunAssessment {
  outcome: RunOutcome;
  /** The stage that failed, in words. */
  detail?: string;
}
const failed = (conclusion: string | null | undefined) => !!conclusion && !['success', 'skipped', 'neutral'].includes(conclusion);

/** Judges a run by its jobs, not by its overall result. Jobs of refresh-data.yml and deploy-pages.yml (a test keeps the names in step). Undefined jobs: they could not be read. */
export function assessRun(run: { status: string; conclusion: string | null }, jobs: readonly RunJob[] | undefined): RunAssessment {
  const completed = run.status === 'completed';
  if (completed && !failed(run.conclusion)) return { outcome: 'ok' };
  if (!jobs) return completed ? { outcome: 'unknown', detail: 'its jobs could not be read' } : { outcome: 'running' };
  const job = (name: string) => jobs.find((j) => j.name === name);
  const bad = (j: RunJob | undefined) => !!j && failed(j.conclusion);
  const what = (j: RunJob) => {
    const step = j.steps?.find((s) => failed(s.conclusion))?.name;
    return `${j.conclusion}${step ? ` at "${step}"` : ''}`;
  };
  const fetch = job('fetch'), publish = job('publish'), escalate = job('escalate');
  if (bad(fetch)) return { outcome: 'data-failure', detail: `the NHL data fetch failed (${what(fetch!)})` };
  if (bad(publish)) {
    const gate = publish!.steps?.some((s) => failed(s.conclusion) && /^reconciliation/i.test(s.name));
    return { outcome: 'data-failure', detail: `${gate ? 'reconciliation' : 'publication'} failed (${what(publish!)})` };
  }
  if (bad(escalate)) return { outcome: 'data-failure', detail: 'reconciliation failed (season totals still differ from their game records)' };
  if (publish?.conclusion === 'success') {
    const deploy = jobs.find((j) => ['deploy', 'deploy / build', 'deploy / deploy'].includes(j.name) && bad(j));
    if (deploy) return { outcome: 'deploy-failure', detail: `job "${deploy.name}" ${what(deploy)}` };
    const others = jobs.filter(bad);
    if (others.length && others.every((j) => j.name === 'deploy / smoke-test')) return { outcome: 'verification-failure', detail: `smoke test ${what(others[0]!)}` };
    if (!completed && !others.length) return { outcome: 'ok' }; // published already; only later steps are still going
  }
  return completed ? { outcome: 'unknown', detail: 'its jobs do not show which stage failed' } : { outcome: 'running' };
}

/** A snapshot published to the branch: its id and when its commit landed. */
export interface Publication {
  snapshotId: string;
  publishedMs: number;
}
/** Snapshot ids start with their UTC time (snapshot.ts), so they sort by age. */
export const isSnapshotId = (v: unknown): v is string => typeof v === 'string' && /^\d{8}T\d{6}Z-[0-9a-f]+$/.test(v);
/** The published snapshots, newest first, from the commits API's list for data/release.json (only the refresh's own commits name a snapshot), plus the checked-out one. */
export function parsePublications(commits: unknown, checkedOut?: Publication): Publication[] {
  const byId = new Map<string, number>();
  if (checkedOut && isSnapshotId(checkedOut.snapshotId) && Number.isFinite(checkedOut.publishedMs)) byId.set(checkedOut.snapshotId, checkedOut.publishedMs);
  for (const c of Array.isArray(commits) ? commits : []) {
    const id = /^data: refresh snapshot (\S+)/.exec(String(c?.commit?.message ?? ''))?.[1];
    const ms = Date.parse(String(c?.commit?.committer?.date ?? ''));
    if (isSnapshotId(id) && Number.isFinite(ms)) byId.set(id, ms);
  }
  return [...byId].map(([snapshotId, publishedMs]) => ({ snapshotId, publishedMs })).sort((a, b) => (a.snapshotId < b.snapshotId ? 1 : -1));
}

export interface SiteReport {
  state: 'current' | 'behind' | 'unverified';
  severity: Severity;
  line: string;
}
/**
 * The snapshot the public site serves against the published ones, by identity. Behind counts from the first publication the site is missing, not from the newest: later
 * publications, or an old deployment that finishes late, do not restart the hour. No history is kept: once the site serves the newest snapshot the condition is gone.
 */
export function evaluateSite(nowMs: number, served: { snapshotId?: unknown; error?: string }, publications: readonly Publication[]): SiteReport {
  const latest = publications[0];
  const unverified = (line: string): SiteReport => ({ state: 'unverified', severity: latest && nowMs - latest.publishedMs > FRESHNESS_RULES.siteBehindMs ? 'alert' : 'warn', line: `the public site could not be verified: ${line}` });
  if (served.error !== undefined) return unverified(served.error);
  const id = served.snapshotId;
  if (id === undefined || id === null || id === '') return unverified('its data has no snapshot id');
  if (!isSnapshotId(id)) return unverified(`the deployed site serves snapshot ${String(id).slice(0, 60)}, which is not a valid snapshot id`);
  if (!latest) return unverified(`the deployed site serves snapshot ${id}, but the latest published snapshot could not be identified`);
  if (id === latest.snapshotId) return { state: 'current', severity: 'ok', line: `the public site serves the latest published snapshot ${id}` };
  const missed = publications.filter((p) => p.snapshotId > id);
  // Newer than everything published: never seen in normal operation (the site is read before the list), so it is not taken as proof of anything.
  if (!missed.length) return { state: 'unverified', severity: 'warn', line: `the public site could not be verified: the deployed site serves snapshot ${id}, which is not among the published snapshots (latest ${latest.snapshotId})` };
  const behindMs = Math.max(0, nowMs - missed.at(-1)!.publishedMs);
  const late = behindMs > FRESHNESS_RULES.siteBehindMs;
  return {
    state: 'behind',
    severity: late ? 'alert' : 'warn',
    line: `the deployed site serves snapshot ${id}, but ${latest.snapshotId} is published: the site has been missing published data for ${hm(behindMs)}${late ? '; check the latest "Deploy to GitHub Pages" and "Refresh NHL data" runs, and redeploy if none is running' : ' (a deployment is allowed one hour)'}`,
  };
}

export interface LastRun {
  conclusion: string | null;
  status: string;
  createdAt: string;
  url: string;
  /** Which stages worked (assessRun). Without it a failed run is judged by its overall result, as a failed refresh. */
  assessment?: RunAssessment;
  /** A newer run is queued or running and has not published yet. */
  newerRunning?: boolean;
}
export interface FreshnessInput {
  nowMs: number;
  todayEt: string;
  games: readonly ScheduleGame[];
  /** The published skater-stats.json `dataThrough` (undefined: a snapshot from before the cutoff). */
  publishedThrough: string | undefined;
  /** Readiness of the newest completed night's statistics, evaluated only when it is newer than the published cutoff. */
  readiness?: { ok: true } | { ok: false; reason: string; kind?: 'totals' | 'rejected' };
  /** The newest refresh-data run that decided anything (pickDecidingRun). */
  lastRun?: LastRun;
  /** The public site against the published snapshots (evaluateSite). */
  site?: SiteReport;
  /** Without `site`: the deployed site's snapshot id and the committed one. A difference of unknown age is a warning. */
  deployedSnapshotId?: string;
  publishedSnapshotId?: string;
}
export interface Problem {
  severity: Severity;
  title: string;
  text: string;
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
  /** Everything wrong, each on its own: one kind of problem never hides another. */
  problems: Problem[];
}

const hm = (ms: number) => `${Math.floor(ms / 3_600_000)}h${String(Math.round((ms % 3_600_000) / 60_000)).padStart(2, '0')}`;

/** The snapshot against the newest completed night (the public site and the state of the latest run are added by evaluateFreshness). */
function evaluateData(input: FreshnessInput): Omit<FreshnessReport, 'problems'> {
  const rules = FRESHNESS_RULES;
  const states = Object.fromEntries(input.games.map((g) => [g.id, g.state]));
  const nights = evaluateNights(input.games, states, input.todayEt);
  const latest: NightEvaluation | undefined = nights.find((n) => n.open.length === 0);
  const newerOpen = nights.filter((n) => n.open.length > 0 && (!latest || n.date > latest.date)).map((n) => n.date);
  const base = { latestCompletedNight: latest?.date ?? null, publishedThrough: input.publishedThrough ?? null, openNights: newerOpen };
  const done = (state: FreshnessState, severity: Severity, lines: string[], lateMs: number | null = null): Omit<FreshnessReport, 'problems'> => ({ state, severity, ...base, lateMs, lines });
  // No completed night in the schedule window (a break in the schedule, or the season start): nothing is due.
  if (!latest) {
    return done('waiting', 'ok', ['the NHL schedule shows no completed night in the last days: nothing is due']);
  }
  // Only until the cutoff is rolled out: the validators refuse a file without one after a snapshot that had one.
  if (!input.publishedThrough) return done('inconsistent', 'warn', ['the published snapshot has no cutoff (dataThrough): it is from before the completed-night cutoff, so its freshness cannot be checked']);
  if (input.publishedThrough > latest.date) return done('inconsistent', 'alert', [`the published snapshot ends at ${input.publishedThrough}, after the newest completed night ${latest.date}: a game of that night is not final in the NHL schedule`]);
  if (input.publishedThrough === latest.date) {
    const w = newerOpen.length ? ` Night(s) ${newerOpen.join(', ')} still have games not final.` : '';
    return done(newerOpen.length ? 'waiting' : 'fresh', 'ok', [`the published snapshot ends at ${latest.date}, the newest completed night.${w}`]);
  }
  // The published snapshot is older than the newest completed night.
  const starts = input.games.filter((g) => g.date === latest.date && g.startUtc).map((g) => Date.parse(g.startUtc!));
  const lateMs = starts.length ? Math.max(0, input.nowMs - (Math.max(...starts) + rules.latestGameEndMs)) : 0;
  const head = `the night ${latest.date} is final (${latest.games} games) but the published snapshot ends at ${input.publishedThrough}`;
  if (input.readiness && !input.readiness.ok && input.readiness.kind === 'rejected') {
    return done('request-rejected', 'alert', [`${head}; the NHL Stats API refuses the pipeline's request, so no refresh can publish it until the request is fixed: ${input.readiness.reason}`, `${hm(lateMs)} after the night can last have ended`], lateMs);
  }
  if (input.readiness && !input.readiness.ok) {
    const sev: Severity = lateMs >= rules.feedsAlertMs ? 'alert' : lateMs >= rules.feedsWarnMs ? 'warn' : 'ok';
    return done('feeds-behind', sev, [`${head}; the NHL's statistics for it are not complete and consistent yet: ${input.readiness.reason}`, `${hm(lateMs)} after the night can last have ended`], lateMs);
  }
  const r = input.lastRun;
  if (r && refreshFailed(r) && !r.newerRunning) {
    return done('refresh-failing', 'alert', [`${head}; its statistics are ready, and the latest refresh run ${r.conclusion} (${r.createdAt}, ${r.url})${r.assessment?.detail ? `: ${r.assessment.detail}` : ''}`, `${hm(lateMs)} after the night can last have ended`], lateMs);
  }
  const sev: Severity = lateMs >= rules.publishAlertMs ? 'alert' : lateMs >= rules.publishWarnMs ? 'warn' : 'ok';
  const lastOk = r ? `latest refresh run: ${r.status}${r.conclusion ? ` / ${r.conclusion}` : ''} at ${r.createdAt}` : 'no refresh run found';
  return done('not-published', sev, [`${head}; its statistics are ready and no snapshot has it yet (${lastOk})`, `${hm(lateMs)} after the night can last have ended`], lateMs);
}

const outcomeOf = (r: LastRun): RunOutcome => r.assessment?.outcome ?? (r.status !== 'completed' ? 'running' : failed(r.conclusion) ? 'unknown' : 'ok');
/** The run failed without a trustworthy publication, or nothing says that it published (then the safe reading is a failed refresh). */
const refreshFailed = (r: LastRun): boolean => ['data-failure', 'unknown'].includes(outcomeOf(r));

const RANK: Record<Severity, number> = { ok: 0, warn: 1, alert: 2 };

export function evaluateFreshness(input: FreshnessInput): FreshnessReport {
  const data = evaluateData(input);
  const problems: Problem[] = data.severity === 'ok' ? [] : [{ severity: data.severity, title: data.state, text: data.lines[0]! }];
  const rep: FreshnessReport = { ...data, lines: [...data.lines], problems };
  /** An alert names the state unless the data side already has one; its line comes first. */
  const add = (severity: Severity, title: string, text: string, state?: FreshnessState) => {
    if (severity === 'alert' && rep.severity !== 'alert' && state) {
      rep.state = state;
      rep.lines.unshift(text);
    } else rep.lines.push(text);
    if (RANK[severity] > RANK[rep.severity]) rep.severity = severity;
    if (severity !== 'ok') problems.push({ severity, title, text });
  };

  const site: SiteReport | undefined = input.site ?? (input.deployedSnapshotId !== undefined && input.publishedSnapshotId !== undefined && input.deployedSnapshotId !== input.publishedSnapshotId
    ? { state: 'behind', severity: 'warn', line: `the deployed site serves snapshot ${input.deployedSnapshotId}, the committed snapshot is ${input.publishedSnapshotId} (a deploy has not completed)` }
    : undefined);
  const r = input.lastRun;
  if (r) {
    const at = `(${r.createdAt}, ${r.url})${r.assessment?.detail ? `: ${r.assessment.detail}` : ''}`;
    const outcome = outcomeOf(r);
    if (refreshFailed(r) && data.state !== 'refresh-failing') {
      // A known data failure alerts even when no night is due; a run that cannot be read only warns then (it alerts above when a night is due).
      const severity: Severity = outcome === 'data-failure' && !r.newerRunning ? 'alert' : 'warn';
      add(severity, 'refresh failed', `the latest refresh run ${r.conclusion ?? 'failed'} ${at}${r.newerRunning ? '; a newer run is in progress' : ''}`, 'refresh-failing');
    } else if (outcome === 'verification-failure') {
      add('warn', 'verification failed', `the latest refresh run published and deployed its snapshot, but the check of the site afterwards failed ${at}. This is a verification problem, not a failed data refresh`);
    } else if (outcome === 'deploy-failure') {
      const caughtUp = site?.state === 'current';
      add(caughtUp ? 'ok' : 'warn', 'deployment failed', `the latest refresh run published its snapshot, but its deployment failed ${at}${caughtUp ? '. The public site has caught up since' : ''}`);
    }
  }
  if (site) add(site.severity, site.state === 'behind' ? 'site-behind' : 'site-unverified', site.line, site.state === 'behind' ? 'site-behind' : 'site-unverified');
  return rep;
}

export interface RunSummary {
  conclusion: string | null;
  status: string;
  createdAt: string;
  url: string;
  title: string;
}
export const isDryRun = (r: { title: string }): boolean => /\(dry run\)/i.test(r.title);
/** The newest refresh run that is not a dry run: a manual dry run (the workflow names it "(dry run)") neither fails the monitor nor hides a failing scheduled run. */
export function pickLastRun(runs: readonly RunSummary[]): RunSummary | undefined {
  return runs.find((r) => !isDryRun(r));
}
/** The run to judge the refresh by: the newest one that decided anything. A newer run that is still going and has not published is noted, not waited for. */
export function pickDecidingRun(runs: readonly (RunSummary & { assessment: RunAssessment })[]): LastRun | undefined {
  const i = runs.findIndex((r) => r.assessment.outcome !== 'running');
  const r = runs[i] ?? runs[0];
  return r && { conclusion: r.conclusion, status: r.status, createdAt: r.createdAt, url: r.url, assessment: r.assessment, ...(i > 0 ? { newerRunning: true } : {}) };
}
