/**
 * Saved Matchup Planner scenarios (owner request 2026-12-18, pre-launch Workstream C; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Saved Matchup scenarios").
 *
 * A saved Opponent Team (`AppState.opponents`) is a reusable roster. A saved scenario is a saved ANALYSIS: a named, frozen copy of the Matchup Planner's working state (`AppState.matchup`:
 * the period, the opponent's pool with its name, saved-team source, lineups, dated changes and transaction log, both teams' matchup-only choices and the last simulation) plus the
 * production basis chosen on Results. The working matchup remembers which scenario it was opened from or saved as (`matchup.scenarioId`), so the page can say whether it has unsaved
 * changes, and Save writes it back. Nothing here reads or writes `opponents`, the user's roster or Games Optimizer's lineups.
 *
 * Copies are deep (JSON) in both directions: editing the working matchup never changes a saved scenario until Save, and opening a scenario never ties the two objects together.
 * `me.vacated` (Games Optimizer's vacancy provenance, about the user's live lineups) is not part of a scenario: it stays with the working state.
 *
 * Pure: no storage, no React.
 */
import type { MatchupState } from './matchupState.ts';

/** The version of the saved collection's format (`matchupScenarios: { v, items }` in the saved state). */
export const SCENARIOS_VERSION = 1;
export const SCENARIOS_MAX = 20;
export const SCENARIO_NAME_MAX = 40;

/** The Results production-basis choice saved with a scenario. Structural copy of the UI's `RateChoice` (this file does not import UI code). */
export interface SavedRate {
  basis: 'season' | 'last-season' | 'days' | 'range' | null;
  customDays: number;
  from?: string;
  to?: string;
}

export interface MatchupScenario {
  id: string;
  name: string;
  /** When it was last saved (ISO timestamp, from the caller so the reducer stays pure). */
  savedAt: string;
  /** When it was first saved (PP-021). Scenarios saved before it was recorded get it from their id on loading (`createdFromId`), or stay without it. */
  createdAt?: string;
  /** The analysis, without `scenarioId` or `draftId` and with `me.vacated` empty. */
  matchup: MatchupState;
  rate?: SavedRate;
}

/** A scenario name as stored: trimmed, single-spaced, at most `SCENARIO_NAME_MAX` characters. */
export const cleanScenarioName = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, SCENARIO_NAME_MAX);

export type ScenarioNameIssue = 'empty' | 'taken';
export function scenarioNameIssue(list: readonly MatchupScenario[], name: string, exceptId?: string): ScenarioNameIssue | null {
  const key = cleanScenarioName(name).toLowerCase();
  if (!key) return 'empty';
  return list.some((s) => s.id !== exceptId && s.name.toLowerCase() === key) ? 'taken' : null;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export type ScenarioSort = 'saved' | 'created' | 'name';

const timeOf = (iso: string | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -Infinity : t; // no usable time: after every dated one
};

/**
 * The list in the order to show it; the stored list is not touched. It is stored in the order the scenarios were created (a new one is added at the end, and nothing moves one), which settles
 * every tie, newest first, and orders those saved before `createdAt` existed: they are all older than any that has it. Names sort without regard to case, with numbers by value (2 before 10).
 */
export function sortScenarios(list: readonly MatchupScenario[], by: ScenarioSort): MatchupScenario[] {
  const newer = (x: string | undefined, y: string | undefined) => {
    const [a, b] = [timeOf(x), timeOf(y)];
    return a === b ? 0 : a > b ? -1 : 1;
  };
  const compare = (a: MatchupScenario, b: MatchupScenario) =>
    by === 'name' ? a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) : by === 'created' ? newer(a.createdAt, b.createdAt) : newer(a.savedAt, b.savedAt);
  return list.map((s, i) => ({ s, i })).sort((a, b) => compare(a.s, b.s) || b.i - a.i).map((x) => x.s);
}

/** The part of the working matchup a scenario keeps: a deep copy without the link and with no vacancy records. */
export function scenarioSnapshot(m: MatchupState): MatchupState {
  const { scenarioId: _link, draftId: _draft, rate: _rate, ...rest } = m;
  const copy = clone(rest);
  const { untouchedEmpty: _u, ...me } = copy.me; // says something about the working copy only
  return { ...copy, me: { ...me, vacated: [] } };
}

/** The working matchup for an opened scenario: a deep copy, linked to it, keeping the current vacancy records (they describe the user's live lineups, not the scenario). */
export function openScenario(s: MatchupScenario, current: MatchupState): MatchupState {
  const copy = clone(s.matchup);
  return { ...copy, me: { ...copy.me, vacated: current.me.vacated }, scenarioId: s.id, ...(s.rate ? { rate: { ...s.rate } } : {}) };
}

/** JSON with object keys sorted, so equal content compares equal whatever order the reducers built it in. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

const rateKey = (r: SavedRate | undefined) => stable(r && r.basis !== null ? r : null);

/**
 * The comparison form of a matchup: the period by its dates only. Reopening a scenario whose This Week has since moved on shows its dates as a Custom period (periodModes.ts
 * `restoreSavedPeriod`), which is the same analysis, not an edit.
 */
function compareKey(m: MatchupState): string {
  const { period, ...rest } = scenarioSnapshot(m);
  return stable({ ...rest, period: period ? { start: period.start, end: period.end } : null });
}

/** Whether the working matchup (and Results' basis) differs from the saved scenario. */
export function scenarioChanged(working: MatchupState, rate: SavedRate | undefined, saved: MatchupScenario): boolean {
  return compareKey(working) !== compareKey(saved.matchup) || rateKey(rate) !== rateKey(saved.rate);
}

/** Whether a working matchup holds anything worth keeping (an opponent, a lineup, a choice or a simulation): an empty one can be replaced without asking. */
export function matchupHasWork(m: MatchupState): boolean {
  return m.opponent.roster.length > 0 || !!m.opponent.name?.trim() || !!m.sim || !!m.projections || !!m.playerRates || Object.keys(m.opponent.overrides).length > 0 || Object.keys(m.me.overrides).length > 0 || (m.me.events?.length ?? 0) > 0 || m.me.intervals.length > 0;
}

// ---------------------------------------------------------------------------
// Tolerant loading

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const BASES = new Set(['season', 'last-season', 'days', 'range']);

export function loadSavedRate(v: unknown): SavedRate | undefined {
  if (!isObj(v)) return undefined;
  const basis = v.basis === null || (typeof v.basis === 'string' && BASES.has(v.basis)) ? (v.basis as SavedRate['basis']) : null;
  const customDays = typeof v.customDays === 'number' && Number.isFinite(v.customDays) && v.customDays > 0 ? Math.round(v.customDays) : undefined;
  if (customDays === undefined) return undefined;
  return { basis, customDays, ...(typeof v.from === 'string' ? { from: v.from } : {}), ...(typeof v.to === 'string' ? { to: v.to } : {}) };
}

/** Saved scenarios first existed on this day (commit 578178378): no id can carry an earlier time. */
const SCENARIOS_SINCE = Date.parse('2026-12-21T00:00:00.000Z');

/**
 * The creation time a scenario's id records, for one saved before `createdAt` was (2026-12-26, owner approved). Every id is made once, at the first save, as
 * `sc-<Date.now() in base 36>-<up to 6 random characters>` (`newId` in MatchupScenarios.tsx; keep that form). Undefined unless the id has exactly that form and its time is possible: not
 * before scenarios existed, not in the future, and not after the scenario was last saved. `savedAt` only rules a time out; it is never used as one.
 */
export function createdFromId(id: string, savedAt: string, now: number): string | undefined {
  const stamp = /^sc-([1-9a-z][0-9a-z]*)-[0-9a-z]{0,6}$/.exec(id)?.[1];
  if (!stamp) return undefined;
  const t = parseInt(stamp, 36);
  const saved = Date.parse(savedAt);
  if (t < SCENARIOS_SINCE || t > now || t > saved) return undefined; // with no last-saved time, that comparison is false and rules nothing out
  return new Date(t).toISOString();
}

/** Load the saved scenarios: each validated on its own (a malformed one is dropped, never the list); the matchup through the app's own matchup loader. Duplicate ids and names keep the first. */
export function loadScenarios(raw: unknown, loadMatchup: (v: unknown) => MatchupState): MatchupScenario[] {
  const v = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : undefined;
  if (!v) return [];
  const out: MatchupScenario[] = [];
  for (const x of v) {
    if (out.length >= SCENARIOS_MAX) break;
    if (!isObj(x) || typeof x.id !== 'string' || !x.id || typeof x.name !== 'string' || !isObj(x.matchup)) continue;
    const name = cleanScenarioName(x.name);
    if (!name || out.some((s) => s.id === x.id || s.name.toLowerCase() === name.toLowerCase())) continue;
    const m = loadMatchup(x.matchup);
    const { scenarioId: _link, draftId: _draft, ...matchup } = m;
    const rate = loadSavedRate(x.rate);
    const savedAt = typeof x.savedAt === 'string' ? x.savedAt : '';
    const createdAt = typeof x.createdAt === 'string' && x.createdAt ? x.createdAt : createdFromId(x.id, savedAt, Date.now());
    out.push({ id: x.id, name, savedAt, ...(createdAt ? { createdAt } : {}), matchup: { ...matchup, me: { ...matchup.me, vacated: [] } }, ...(rate ? { rate } : {}) });
  }
  return out;
}
