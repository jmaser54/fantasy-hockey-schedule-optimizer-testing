/**
 * Protection of the saved data (owner request 2026-12-26; docs/PROJECT_SOURCE_OF_TRUTH.md "Saved data is never overwritten unread"). Saving replaces the whole save, so anything this build could not
 * read would be lost with the next change. This file finds that out and keeps copies; `readSave`, `storedIssue` and `saveToStorage` in appState.ts are the only places that act on it.
 *
 *  - `unreadable`: not a save at all (broken JSON, not an object, a loader failed). Saving is paused until the user chooses.
 *  - `newer`: written by a newer version of the app. Paused the same way; a refresh with the newer app reads it again.
 *  - `partial`: readable except for some pieces (malformed, or a field this build does not know). The original is copied first, then the app goes on as usual.
 */
export type SaveIssue = 'unreadable' | 'newer' | 'partial';
export interface ProtectedSave {
  reason: SaveIssue;
  /** The saved text exactly as found. */
  raw: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether a save says it was written by a newer app: a higher save version, or a higher version of the scenario collection inside it. */
export function isNewerSave(data: Record<string, unknown>, stateVersion: number, scenariosVersion: number): boolean {
  const scenarios = data.matchupScenarios;
  return Number(data.version) > stateVersion || (isObj(scenarios) && Number(scenarios.v) > scenariosVersion);
}

/**
 * The fields this app itself leaves out when they hold nothing, by the object they are in (list items belong to their list's name). Only these may be missing from what is written back, and only while
 * blank: a field this build does not know is lost even when it is false, null or empty. Add a field here when its loader starts leaving it out.
 */
const OMITTED_WHEN_BLANK: Record<string, readonly string[]> = {
  '': ['resolveImport'],
  roster: ['positionsOverride', 'preferred'],
  entries: ['positionsOverride', 'preferred'],
  rosterEvents: ['id', 'txId'],
  events: ['id', 'txId'],
  opponents: ['resolveImport'],
  matchup: ['period', 'sim', 'scenarioId', 'draftId', 'projections', 'playerRates', 'rate'],
  me: ['roster', 'events', 'txLog', 'stamp', 'resolveImport'],
  opponent: ['name', 'source', 'events', 'txLog', 'resolveImport'],
  intervals: ['estimated'],
  txLog: ['seq', 'txs', 'userSet', 'review'], // an empty log is left out as a whole
  ops: ['createdEntry'],
  generated: ['userSet'],
  sim: ['opponentName'],
  tradeSim: ['rate', 'playerRates', 'projections'],
  playerRates: ['me', 'opponent'],
  items: ['createdAt', 'rate'], // saved scenarios
  rate: ['from', 'to'],
  day: ['start', 'sit', 'lineup', 'notes'],
};
/** The kind of the object under a key: a day of lineup choices is keyed by its date. */
const kindOf = (parent: string, key: string) => (parent === 'manual' || parent === 'overrides' ? 'day' : key);
const mayOmit = (kind: string, key: string, v: unknown): boolean => (kindOf(kind, key) === 'day' || !!OMITTED_WHEN_BLANK[kind]?.includes(key)) && holdsNothing(v, kindOf(kind, key));

function holdsNothing(v: unknown, kind: string): boolean {
  if (Array.isArray(v)) return v.every((x) => holdsNothing(x, kind));
  if (isObj(v)) return Object.entries(v).every(([k, x]) => mayOmit(kind, k, x));
  return v === null || v === false || (typeof v === 'string' && !v.trim()) || (kind === 'seq' && v === 0);
}

function lost(before: unknown, after: unknown, kind = ''): boolean {
  if (before === undefined) return false; // taken out by `withoutLegacy`
  if (Array.isArray(before)) return Array.isArray(after) ? after.length < before.length || before.some((x, i) => lost(x, after[i], kind)) : !holdsNothing(before, kind);
  if (isObj(before)) {
    if (!isObj(after)) return !holdsNothing(before, kind);
    return Object.entries(before).some(([k, v]) => {
      const key = [k, `old:${k}`].find((x) => Object.hasOwn(after, x)); // `old:` = an archived projection edit (projectionEdits.ts)
      return key === undefined ? v !== undefined && !mayOmit(kind, k, v) : lost(v, after[key], kindOf(kind, k));
    });
  }
  return !holdsNothing(before, kind) && typeof after !== typeof before; // a known field: a blank value read as its default is no loss
}

/** Shapes an earlier version wrote on purpose and this one converts or drops on purpose: not a loss. */
function withoutLegacy(data: Record<string, unknown>): Record<string, unknown> {
  const { pendingImport: _staged, scenarioHistory: _history, version: _v, ...rest } = data;
  const out: Record<string, unknown> = { ...rest };
  if (isObj(out.league)) out.league = { ...out.league, irEligibility: undefined };
  if (Array.isArray(out.roster)) out.roster = out.roster.map((e) => (isObj(e) ? { ...e, markedInjured: undefined } : e));
  if (Array.isArray(out.opponents)) out.opponents = out.opponents.map((t) => (isObj(t) ? { ...t, pendingImport: undefined } : t));
  if (Array.isArray(out.matchupScenarios)) out.matchupScenarios = { items: out.matchupScenarios };
  // A day saved as seat -> player (before starts and sits) is converted; only the day itself must still be there.
  if (isObj(out.manual)) out.manual = Object.fromEntries(Object.entries(out.manual).map(([d, o]) => [d, isObj(o) && Object.keys(o).every((k) => k.includes('#')) ? { start: Object.values(o).filter((x) => typeof x === 'string') } : o]));
  // Vacancy records and the link to a deleted scenario are cleaned up on every load.
  if (isObj(out.matchup)) out.matchup = { ...out.matchup, scenarioId: undefined, ...(isObj(out.matchup.me) ? { me: { ...out.matchup.me, vacated: undefined } } : {}) };
  return out;
}

/** Whether something in the save did not make it into what this build would write back. `written` is the re-saved form. */
export const losesData = (data: Record<string, unknown>, written: Record<string, unknown>): boolean => lost(withoutLegacy(data), written);

// ---------------------------------------------------------------------------
// Copies of replaced saves, each under its own key: never overwritten or deleted by the app

const copyPrefix = (key: string) => `${key}:kept:`;

/** The keys of the copies kept for a save, oldest first. */
export function keptCopies(key: string): string[] {
  try {
    const store = globalThis.localStorage;
    return Array.from({ length: store?.length ?? 0 }, (_, i) => store.key(i) ?? '').filter((k) => k.startsWith(copyPrefix(key))).sort();
  } catch {
    return [];
  }
}

export const hasCopy = (key: string, raw: string): boolean => keptCopies(key).some((k) => globalThis.localStorage.getItem(k) === raw);

/** Keep a copy of the exact text, once. False when the browser has no room or refuses: the original must then not be replaced. */
export function keepCopy(key: string, raw: string): boolean {
  try {
    if (hasCopy(key, raw)) return true;
    let at = Date.now();
    const name = () => `${copyPrefix(key)}${new Date(at).toISOString()}`;
    while (globalThis.localStorage.getItem(name()) !== null) at++;
    globalThis.localStorage.setItem(name(), raw);
    return globalThis.localStorage.getItem(name()) === raw;
  } catch {
    return false;
  }
}
