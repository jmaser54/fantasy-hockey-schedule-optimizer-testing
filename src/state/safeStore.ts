/**
 * How the app writes what the user saved in the browser (2026-12-29, owner requirement: an update, a failed read or write, or an older open tab must never lose it). Used for both saves: the app state
 * (appState.ts) and the Stats Normalizer preferences (evaluatorPrefs.ts). docs/PROJECT_SOURCE_OF_TRUTH.md §E "Saved-data safety".
 *
 * 1. A page never writes its whole state over the browser's. It applies what the user changed on this page (`base` → now) to what is stored at that moment (`mergeSaves`), so a field, record or value
 *    this version does not know or cannot read, and a change made in another tab, stay as they are.
 * 2. Stored data that cannot be read, or that a newer version wrote in a format this one does not know, is never written over. Saving pauses, says so, and goes on by itself once it can be read.
 * 3. Versions released before this module write their whole state over the key they know. They cannot be changed, so this one has a key of its own; it starts from the old key and takes over a change an
 *    old tab still makes there. It writes there only what `legacy` gives (the roster, so that an old tab shows the current one), never anything it has not taken over first.
 *
 * No React here.
 */
export type SaveProblem = 'storage' | 'unreadable' | 'newer';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Equal as JSON, whatever the order of the keys. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/** What a list item is known by: a plain value itself, a record its id. Undefined: it has none. */
function keyOf(x: unknown): string | undefined {
  if (typeof x === 'string' || typeof x === 'number') return `${typeof x}:${x}`;
  if (isObj(x)) for (const k of ['id', 'opId', 'txId', 'playerId']) if (typeof x[k] === 'string' && x[k]) return `${k}:${x[k] as string}`;
  return undefined;
}
/** A list by its items' keys, or null when it cannot be read that way (an item without a key, or two with the same). */
function byKey(list: readonly unknown[]): Map<string, unknown> | null {
  const out = new Map<string, unknown>();
  for (const x of list) {
    const k = keyOf(x);
    if (k === undefined || out.has(k)) return null;
    out.set(k, x);
  }
  return out;
}

/** Fields the app always works out itself: `version` and `vacated`, and two old lists that loading turns into other fields (they would be converted again at every load). */
const OWN = new Set(['version', 'vacated', 'pendingImport', 'comparisons']);

/**
 * The stored data in this version's form, with nothing left out: `read` is the same data as the app read it. What only `raw` has (unknown to this version, or not readable) is kept, and what only `read`
 * has (a default, a converted field) is added. `migrated`: the data is from an older format, so the app's reading of a value replaces the old one.
 */
export function complete(raw: unknown, read: unknown, migrated: boolean): unknown {
  if (raw === undefined || (raw === null && read !== undefined)) return read;
  if (isObj(raw) && isObj(read)) {
    // A link to a scenario that is gone, with its rate, and a number that was replaced (`old:`, projectionEdits.ts) are dropped by loading on purpose.
    const unlinked = raw.scenarioId !== undefined && read.scenarioId === undefined;
    const dropped = (k: string) => (OWN.has(k) || (unlinked && (k === 'scenarioId' || k === 'rate')) || Object.hasOwn(read, `old:${k}`)) && !Object.hasOwn(read, k);
    const keys = [...new Set([...Object.keys(raw), ...Object.keys(read)])].filter((k) => !dropped(k));
    return Object.fromEntries(keys.map((k) => [k, OWN.has(k) || !Object.hasOwn(raw, k) ? read[k] : Object.hasOwn(read, k) ? complete(raw[k], read[k], migrated) : raw[k]]));
  }
  if (Array.isArray(raw) && Array.isArray(read)) {
    const mine = byKey(read);
    if (!mine) return raw;
    const seen = new Set<string>();
    const out = raw.flatMap((x) => {
      const k = keyOf(x);
      if (k === undefined) return [x];
      if (seen.has(k)) return [];
      seen.add(k);
      return [mine.has(k) ? complete(x, mine.get(k), migrated) : x];
    });
    return [...out, ...[...mine].filter(([k]) => !seen.has(k)).map(([, x]) => x)];
  }
  return migrated ? read : raw;
}

/** Fields of one record that are one choice (a date range, a day's lineup, a timeframe): the later change takes them all, so two changes never mix into something nobody chose. */
const TOGETHER = ['start', 'end', 'mode', 'round', 'sit', 'lineup', 'notes', 'basis', 'customDays', 'from', 'to'];
/** A list of positions (a player's, or what a lineup slot takes) is one choice too. */
const isPosition = (x: unknown) => typeof x === 'string' && /^(C|LW|RW|D|G)$/.test(x);

/** `stored` with the changes made between `base` and `mine`, and nothing else changed. Undefined: removed. */
export function mergeSaves(base: unknown, mine: unknown, stored: unknown): unknown {
  if (base === stored) return mine; // nothing stored that this page does not have: the usual case, without comparing
  if (same(base, mine)) return stored;
  if ((isObj(base) || base === undefined) && isObj(mine) && isObj(stored)) {
    const before = base ?? {}; // new on both sides
    const together = TOGETHER.some((k) => !same(own(before, k), own(mine, k)));
    const merged = [...new Set([...Object.keys(stored), ...Object.keys(mine)])].map((k): [string, unknown] => [k, together && TOGETHER.includes(k) ? own(mine, k) : mergeSaves(own(before, k), own(mine, k), own(stored, k))]);
    return Object.fromEntries(merged.filter(([, v]) => v !== undefined));
  }
  if (Array.isArray(base) && Array.isArray(mine) && Array.isArray(stored)) {
    if ([...base, ...mine].every(isPosition)) return mine;
    const [b, m] = [byKey(base), byKey(mine)];
    if (!b || !m) return mine;
    const rest = new Map<string, unknown>();
    const unread: unknown[] = [];
    for (const x of stored) {
      const k = keyOf(x);
      if (k === undefined) unread.push(x);
      else if (!rest.has(k)) rest.set(k, x);
    }
    // This page's order; what it removed is gone, what it does not have stays, after the rest. A player removed in the meantime stays removed: a star or an IR move here is not an addition.
    const items = [...m].flatMap(([k, x]) => {
      if (k.startsWith('playerId:') && b.has(k) && !rest.has(k)) return [];
      const v = mergeSaves(b.get(k), x, rest.get(k));
      rest.delete(k);
      return v === undefined ? [] : [v];
    });
    return [...items, ...[...rest].filter(([k]) => !b.has(k)).map(([, x]) => x), ...unread];
  }
  return mine;
}

/**
 * `mergeSaves` of whole saves, never with a result that cannot be read: two good changes to one section can be impossible together (fewer roster spots here, more lineup slots there). Such a section is
 * then taken whole from the later change. Null: that does not help either.
 */
function mergeReadable(base: unknown, mine: unknown, stored: unknown, readable: (v: unknown) => boolean): unknown {
  const merged = mergeSaves(base, mine, stored);
  if (merged === mine || merged === stored || readable(merged)) return merged;
  if (!isObj(base) || !isObj(mine) || !isObj(stored) || !isObj(merged)) return null;
  const sections = Object.entries(merged).map(([k, v]): [string, unknown] => [k, Object.hasOwn(mine, k) && !same(base[k], mine[k]) && !readable({ ...stored, [k]: v }) ? mine[k] : v]);
  const next = Object.fromEntries(sections);
  return readable(next) ? next : null;
}
const own = (o: Json, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

export interface StoreFormat<T> {
  key: string;
  /** The key of the versions from before this module. */
  oldKey: string;
  version: number;
  /** Tolerant: always a usable value. `problem`: it is not what was stored, so nothing may be saved over that. */
  read: (raw: string | null) => { value: T; problem?: SaveProblem };
  write: (value: T) => string;
  /** Changes made in an old tab (`before` → `after`) that this version keeps in another way: made in `stored`, and in `before` so that they are not merged again (rosterMerge.ts). */
  takeOver?: (before: unknown, after: unknown, stored: unknown) => [before: unknown, stored: unknown];
  /** What an old tab is told of this version's changes, and how its save is then compared (rosterMerge.ts, `legacyRoster`). */
  legacy?: {
    mark: (old: unknown) => number;
    keep: (old: unknown) => unknown;
    compare: (before: unknown, after: unknown, kept: unknown) => [before: unknown, after: unknown];
    give: (old: unknown, stored: unknown, next: number, always?: boolean) => unknown;
  };
  /** `mine`, with the ids it gave to new records changed where `stored` has them for others (rosterMerge.ts). */
  renumber?: (base: unknown, mine: unknown, stored: unknown) => unknown;
}

export interface SaveResult<T> {
  problem?: SaveProblem;
  /** The value with what another tab had saved in the meantime, to be shown. */
  value?: T;
}

export interface SafeStore<T> {
  /** What was there when the page opened. */
  initial: T;
  save: (value: T) => SaveResult<T>;
  /** What another tab saved since this page last read or wrote; `value` absent: nothing. */
  refresh: (value: T, oldWrite?: OldWrite) => SaveResult<T>;
  /** Shows an old tab the changes made or taken over here (`give`). For a quiet moment: a busy page does not see yet what an old tab has just saved, and would write over it. */
  tell: () => void;
}

/** The browser's notice that an old tab wrote its save: what it replaced and what it wrote. */
export type OldWrite = Pick<StorageEvent, 'oldValue' | 'newValue'>;

/** One page's view of one saved item. */
export function openStore<T>(format: StoreFormat<T>): SafeStore<T> {
  const { key, oldKey } = format;
  const takenKey = `${oldKey}:taken`; // the old key's text as it was when it was last taken over ('' : there was none)
  const givenKey = `${oldKey}:given`; // what the old key was given (`legacy`), by its number; 0: what it had before
  const json = (value: T): unknown => JSON.parse(format.write(value));
  const storage = (): Storage => {
    const s = globalThis.localStorage;
    if (!s) throw new Error('no storage');
    return s;
  };

  let raw: string | null = null; // the stored text `doc` is
  let doc: unknown; // what is stored, `complete`; undefined: nothing
  let problem: SaveProblem | undefined;
  let hasKey = false; // the new key has been there
  let written = false; // this page has saved
  let due = true; // something for `tell`; at first: what an interruption left undone
  const replaced: string[] = []; // the old key's texts that this page last wrote over (`give`)
  const noteReplaced = (text: string) => void (replaced.push(text) > 10 && replaced.shift());

  const put = (text: string) => {
    storage().setItem(key, text);
    if (storage().getItem(key) !== text) throw new Error('not kept');
  };
  const merge = (from: unknown, mine: unknown, stored: unknown) => mergeReadable(from, format.renumber?.(from, mine, stored) ?? mine, stored, readable);
  const readable = (v: unknown) => !format.read(JSON.stringify(v)).problem;
  const parse = (text: string) => {
    const data = JSON.parse(text || '{}') as Json;
    const read = format.read(text || null);
    if (read.problem) throw new Error(read.problem);
    return { data, read: json(read.value), full: complete(data, json(read.value), data.version !== format.version) };
  };

  /** The stored text now, with a change an old tab made to its own key since it was taken over. */
  function current(): string | null {
    const s = storage();
    const now = s.getItem(key);
    const old = s.getItem(oldKey);
    if (now === null) return hasKey ? null : old;
    hasKey = true;
    const taken = s.getItem(takenKey);
    if (old === null || taken === null || old === taken) return now;
    return takeOver(now, taken, old);
  }

  /**
   * `now` with what an old tab changed between `taken` and `old`. `lost`: this page wrote over `old` before the browser showed it (`refresh`), so the old key gets it back, with what it has now.
   */
  function takeOver(now: string, taken: string, old: string, lost = false): string {
    const s = storage();
    try {
      const before = parse(taken);
      const theirs = JSON.parse(old) as Json;
      const mark = format.legacy?.mark(theirs) ?? 0;
      const given = readGiven();
      // A section the old version does not have is not one the user removed.
      const after = parse(JSON.stringify({ ...before.data, ...theirs }));
      const [was, is] = format.legacy?.compare(before.read, after.read, given[mark]) ?? [before.read, after.read];
      if (lost && same(was, is)) return now; // not an old tab's: another page's `give`
      const full = parse(now).full;
      const [from, to] = format.takeOver?.(was, is, full) ?? [was, full];
      const next = mergeReadable(from, is, to, readable);
      if (next === null) return now;
      const text = JSON.stringify(next);
      put(text);
      try {
        if (format.legacy && given[mark] !== undefined) s.setItem(givenKey, JSON.stringify({ ...given, [mark]: format.legacy.keep(theirs) }));
        if (!lost) s.setItem(takenKey, old);
      } catch {
        put(now); // not taken over: tried again at the next reading
        return now;
      }
      if (lost) give(next, mergeSaves(before.data, theirs, JSON.parse(s.getItem(oldKey) ?? old)));
      else due = true; // also when nothing changed: a tab that missed an update is shown it now
      return text;
    } catch {
      return now;
    }
  }

  const readGiven = (): Record<number, unknown> => {
    try {
      const v: unknown = JSON.parse(storage().getItem(givenKey) ?? '{}');
      return isObj(v) ? v : {};
    } catch {
      return {};
    }
  };

  /**
   * Gives an old tab what it should know of `stored` (`legacy`), when all of its own is taken over. What it gets is noted first, so stopped at any point its next save is still compared with what it
   * started from. When it cannot be written the old tab only stays behind, as a tab that missed it does.
   */
  function give(stored: unknown, from?: unknown): void {
    if (!format.legacy) return;
    try {
      const s = storage();
      const old = s.getItem(oldKey);
      if (!old || old !== s.getItem(takenKey)) return;
      const data = (from ?? JSON.parse(old)) as Json;
      const given = readGiven();
      const next = Math.max(0, ...Object.keys(given).map(Number)) + 1;
      const doc = format.legacy.give(data, stored, next, from !== undefined);
      if (!doc) return;
      const mark = format.legacy.mark(data);
      const recent = Object.entries(given).filter(([k]) => Number(k) === 0 || Number(k) > next - 100);
      s.setItem(givenKey, JSON.stringify({ ...Object.fromEntries(recent), ...(from === undefined ? { [mark]: format.legacy.keep(data) } : {}), [next]: format.legacy.keep(doc) }));
      const text = JSON.stringify(doc);
      s.setItem(oldKey, text);
      noteReplaced(old);
      s.setItem(takenKey, text);
    } catch {
      // Full or blocked: nothing of this version's own save depends on it.
    }
  }

  /** Read what is stored into `raw`, `doc` and `problem`. Returns it as a value, when it is new to this page and can be used. */
  function sync(): T | undefined {
    let text: string | null;
    try {
      text = current();
    } catch {
      problem = 'storage';
      return undefined;
    }
    if (text === raw && !problem) return undefined;
    let read: ReturnType<StoreFormat<T>['read']>;
    try {
      read = format.read(text);
    } catch {
      problem = 'unreadable';
      return undefined;
    }
    problem = read.problem;
    if (problem) return undefined;
    raw = text;
    const data = text === null ? undefined : (JSON.parse(text) as Json);
    doc = data && complete(data, json(read.value), data.version !== format.version);
    return read.value;
  }

  const initial = sync() ?? format.read(null).value;
  let base: unknown; // this page's value as it was last read or saved: what differs from it is what the user changed here
  const setBase = (v: unknown) => {
    base = v;
    if (same(doc, v)) doc = v;
  };
  setBase(json(initial));

  function refresh(value: T, oldWrite?: OldWrite): SaveResult<T> {
    // Tabs do not see each other's writes at once. An old tab that saved over the very text this page then replaced was written over unseen; the notice of its write still has it.
    if (oldWrite?.newValue && oldWrite.oldValue && replaced.includes(oldWrite.oldValue) && !replaced.includes(oldWrite.newValue)) {
      try {
        const now = current();
        if (now !== null) takeOver(now, oldWrite.oldValue, oldWrite.newValue, true);
        noteReplaced(oldWrite.newValue); // the next notice may be of a save over that one
      } catch {
        // No storage: said below.
      }
    }
    const theirs = sync();
    if (theirs === undefined || doc === undefined) return problem ? { problem } : {}; // (an emptied browser storage does not take the work off the screen)
    const merged = format.read(JSON.stringify(merge(base, json(value), doc) ?? doc)).value;
    setBase(json(theirs));
    return { value: merged };
  }

  /** Only the page that made or took over a change does this: pages that answered each other's writes would write over them. */
  function tell(): void {
    try {
      if (!due || !hasKey || !doc || storage().getItem(key) !== raw) return; // (something unseen: `refresh` is about to come)
      due = false;
      give(doc);
    } catch {
      // No storage: nobody to tell.
    }
  }

  function save(value: T): SaveResult<T> {
    const mine = json(value);
    if (written && same(mine, base)) return problem ? { problem } : {};
    const theirs = sync();
    if (problem) return { problem };
    const next = doc === undefined ? mine : merge(base, mine, doc);
    if (next === null) return { problem: 'unreadable' };
    const text = JSON.stringify(next);
    try {
      // Before the first save itself: stopped in between, there is no save under the new key yet, and the next opening starts from the old one again.
      if (!hasKey) storage().setItem(takenKey, raw ?? '');
      put(text);
    } catch {
      return { problem: 'storage' };
    }
    [raw, doc, hasKey, written] = [text, next, true, true];
    due = true;
    const shown = theirs === undefined ? value : format.read(text).value;
    setBase(theirs === undefined ? mine : json(shown));
    return theirs === undefined ? {} : { value: shown };
  }

  return { initial, save, refresh, tell };
}
