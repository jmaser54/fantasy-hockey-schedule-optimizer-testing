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

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || v === false || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) ? v.every(isBlank) : isObj(v) && Object.values(v).every(isBlank));

function lost(before: unknown, after: unknown): boolean {
  if (isBlank(before)) return false;
  if (Array.isArray(before)) return !Array.isArray(after) || after.length < before.length || before.some((x, i) => lost(x, after[i]));
  if (isObj(before)) return !isObj(after) || Object.entries(before).some(([k, v]) => lost(v, after[k] ?? after[`old:${k}`])); // `old:` = an archived projection edit (projectionEdits.ts)
  return typeof after !== typeof before;
}

/** Shapes an earlier version wrote on purpose and this one converts or drops on purpose: not a loss. */
function withoutLegacy(data: Record<string, unknown>): Record<string, unknown> {
  const { pendingImport: _staged, version: _v, ...rest } = data;
  const out: Record<string, unknown> = { ...rest };
  if (isObj(out.league)) out.league = { ...out.league, irEligibility: undefined };
  if (Array.isArray(out.opponents)) out.opponents = out.opponents.map((t) => (isObj(t) ? { ...t, pendingImport: undefined } : t));
  if (Array.isArray(out.matchupScenarios)) out.matchupScenarios = { items: out.matchupScenarios };
  // A day saved as seat -> player (before starts and sits) is converted; only the day itself must still be there.
  if (isObj(out.manual)) out.manual = Object.fromEntries(Object.entries(out.manual).map(([d, o]) => [d, isObj(o) && !('start' in o) && !('sit' in o) && !isBlank(o) ? {  start: Object.values(o).filter((x) => typeof x === 'string') } : o]));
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
