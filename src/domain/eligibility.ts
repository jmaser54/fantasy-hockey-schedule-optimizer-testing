import { normalizeName } from './names.ts';
import { POSITIONS, type Player, type Position } from './types.ts';

/**
 * League eligibility overrides (2026-12-02): the user's own position eligibility for a player, saved in the browser with League Settings
 * (`AppState.eligibility`) and never written to the published data. Three concepts stay apart: the data source's default eligibility
 * (`Player.positions` as published), this league override, and a roster entry's own `positionsOverride` (My Roster), which still wins for that entry.
 * Keyed by the stable id: `nhl-<nhlId>` when the player has an NHL id, else the directory id (`espn-<espnId>` or a custom id).
 */
export type EligibilityOverrides = Record<string, Position[]>;

export const SKATER_POSITIONS: readonly Position[] = ['C', 'LW', 'RW', 'D'];

export const isGoaliePositions = (positions: readonly Position[]) => positions.length > 0 && positions.every((x) => x === 'G');

/** The key an override is saved under. */
export const eligibilityKey = (p: Pick<Player, 'id' | 'nhlId'>): string => (p.nhlId !== undefined ? `nhl-${p.nhlId}` : p.id);

/**
 * The positions a player may be given, or null when not allowed: a skater needs at least one of C, LW, RW, D and never G; a goalie is always exactly G
 * (a goalie cannot become a skater or the reverse). Duplicates collapse and the order is the standard C, LW, RW, D, G.
 */
export function validEligibility(defaults: readonly Position[], proposed: readonly Position[]): Position[] | null {
  if (!Array.isArray(proposed) || proposed.some((x) => !POSITIONS.includes(x))) return null;
  const set = new Set(proposed);
  if (isGoaliePositions(defaults)) return set.size === 1 && set.has('G') ? ['G'] : null;
  if (set.has('G') || set.size === 0) return null;
  return POSITIONS.filter((x) => set.has(x));
}

const sameSet = (a: readonly Position[], b: readonly Position[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The player with the override applied; unchanged when there is none, it is invalid for him, or it equals the default. */
export function withEligibility(p: Player, overrides: EligibilityOverrides): Player {
  const keys = [eligibilityKey(p), p.id, ...(p.nhlId !== undefined ? [`nhl-${p.nhlId}`] : []), ...(p.espnId !== undefined ? [`espn-${p.espnId}`] : [])];
  const found = keys.map((k) => overrides[k]).find((v) => v !== undefined);
  if (!found) return p;
  const positions = validEligibility(p.positions, found);
  if (!positions || sameSet(positions, p.positions)) return p;
  const defaultPosition = p.defaultPosition && positions.includes(p.defaultPosition) ? p.defaultPosition : positions[0]!;
  return { ...p, positions, defaultPosition, defaultPositions: p.positions };
}

/** The whole directory with the user's overrides applied (the same array when there are none, so existing users are untouched). Stale ids match nobody and are ignored. */
export function applyEligibility(players: readonly Player[], overrides: EligibilityOverrides): readonly Player[] {
  return Object.keys(overrides).length === 0 ? players : players.map((p) => withEligibility(p, overrides));
}

/** The data source's own positions for a player, whether or not an override is applied. */
export const defaultPositionsOf = (p: Player): Position[] => p.defaultPositions ?? p.positions;

/** Set (or, when it equals the default or is null, remove) one player's override. Invalid positions leave the overrides as they were. */
export function setOverride(overrides: EligibilityOverrides, p: Player, positions: readonly Position[] | null): EligibilityOverrides {
  const key = eligibilityKey(p);
  const next = { ...overrides };
  for (const k of [key, p.id, ...(p.espnId !== undefined ? [`espn-${p.espnId}`] : [])]) delete next[k];
  if (positions === null) return next;
  const defaults = defaultPositionsOf(p);
  const valid = validEligibility(defaults, positions);
  if (!valid) return overrides;
  if (!sameSet(valid, defaults)) next[key] = valid;
  return next;
}

/** Tolerant load: only well-formed, non-empty, G-free-or-G-only position lists survive; anything else is dropped. */
export function loadEligibility(v: unknown): EligibilityOverrides {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  const out: EligibilityOverrides = {};
  for (const [k, list] of Object.entries(v)) {
    if (!Array.isArray(list) || list.length === 0 || list.some((x) => !POSITIONS.includes(x as Position))) continue;
    const set = new Set(list as Position[]);
    if (set.has('G') && set.size > 1) continue;
    out[k] = POSITIONS.filter((x) => set.has(x));
  }
  return out;
}

/** Directory players (skaters and goalies, rostered or not) whose name has a word starting with each word of the query; current NHL players first, then by name. */
export function searchDirectory(query: string, players: readonly Player[], limit = 8): Player[] {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (words.length === 0 || words.join('').length < 2) return [];
  const out = players.filter((p) => {
    const parts = normalizeName(p.name).split(' ');
    return words.every((w) => parts.some((x) => x.startsWith(w)));
  });
  const current = (p: Player) => (p.nhlId !== undefined && !(p as { inactive?: boolean }).inactive ? 0 : 1);
  return out.sort((a, b) => current(a) - current(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).slice(0, limit);
}

/** What the editor shows for a player: the draft override when it is valid for him, else the data source's own positions. */
export function draftPositions(p: Player, draft: EligibilityOverrides): Position[] {
  return withEligibility({ ...p, positions: defaultPositionsOf(p), ...(p.defaultPositions ? { defaultPositions: undefined } : {}) } as Player, draft).positions;
}
