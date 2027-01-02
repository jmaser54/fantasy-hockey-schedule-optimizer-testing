import { eligibilityKey } from './eligibility.ts';
import type { Player } from './types.ts';

/**
 * Player injury status (2026-12-15). Injury belongs to the PLAYER, not to any team, and is kept apart from fantasy IR placement (a roster decision per team).
 *
 * Two sources, one effective status:
 *  - ESPN's reported status, already in the data (`Player.injuryStatus`, ESPN's own values; ESPN's "ACTIVE" is stored as no status). The data refresh rewrites it freely.
 *  - the user's manual override (`AppState.injuryOverrides`, browser-local, never in the published data). A manual status always wins over ESPN's while it is set, and a data refresh never
 *    touches it. "Healthy" is a manual status too (ESPN says injured, the user knows better). Clearing the override returns to ESPN's reported status.
 *
 * `applyInjuries` merges both once, at the root, like the eligibility overrides: every view then reads `Player.injuryStatus` (effective) plus `injurySource` / `reportedInjuryStatus`.
 */
export const HEALTHY = 'ACTIVE';

/** The user's manual statuses: player key → an ESPN status value (HEALTHY included). Same keys as the eligibility overrides (`nhl-<id>` when the player has an NHL id). */
export type InjuryOverrides = Record<string, string>;

/** The statuses the Player Card offers: ESPN's own taxonomy (the values the data pipeline passes through). Other ESPN values are shown but not offered. */
export const INJURY_CHOICES: readonly { status: string; label: string }[] = [
  { status: HEALTHY, label: 'Healthy' },
  { status: 'DAY_TO_DAY', label: 'Day-to-day' },
  { status: 'OUT', label: 'Out' },
  { status: 'INJURY_RESERVE', label: 'IR' },
  { status: 'SUSPENSION', label: 'Suspended' },
];

/** The Player Card's status chip (owner decision 2026-12-22, superseding the compact O / DTD / SSPD): Out, IR, Day-to-day, Suspended; healthy reads Healthy. Row tags use `injuryTag` instead. */
const SHORT: Record<string, string> = { DAY_TO_DAY: 'Day-to-day', OUT: 'Out', INJURY_RESERVE: 'IR', SUSPENSION: 'Suspended' };

const pretty = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const injuryLabel = (status: string | undefined): string => (!status || status === HEALTHY ? 'Healthy' : INJURY_CHOICES.find((c) => c.status === status)?.label ?? pretty(status));
/**
 * The bracketed tag shown beside a player's name in rosters, lineups and schedules (owner decision 2026-12-22): [IR] NHL injured reserve, [DTD] day-to-day, [SSPD] suspended,
 * [O] out, [Q] questionable. Healthy / no status: nothing. Any other value is NOT mapped to one of these: it keeps the explicit readable fallback of `injuryBadge` (e.g. "Doubtful"),
 * so an unknown status is never shown as a different one. This is a NHL health status only; a fantasy IR slot (a roster decision) has no tag.
 */
const TAGS: Record<string, string> = { INJURY_RESERVE: '[IR]', DAY_TO_DAY: '[DTD]', SUSPENSION: '[SSPD]', OUT: '[O]', QUESTIONABLE: '[Q]' };
export const injuryTag = (status: string | undefined): string => (!status || status === HEALTHY ? '' : TAGS[status] ?? injuryBadge(status));
/** The compact form shown in the Player Card's status chip (no brackets). */
export const injuryBadge = (status: string | undefined): string => (status ? SHORT[status] ?? pretty(status) : '');

/**
 * Whether a status takes the player out of the DEFAULT lineup: ESPN's OUT, INJURY_RESERVE, SUSPENSION and its disabled-list values. Day-to-day (and QUESTIONABLE, DOUBTFUL, PROBABLE) players stay
 * in: nothing establishes they will miss a game. An unknown value never excludes anyone.
 */
export const isOutStatus = (status: string | undefined): boolean => !!status && (status === 'OUT' || status === 'INJURY_RESERVE' || status === 'SUSPENSION' || /_DL$/.test(status));

/** Every key a player's manual status may be saved under, in the order they are read. */
export const injuryKeysOf = (p: Pick<Player, 'id' | 'nhlId' | 'espnId'>): string[] => [eligibilityKey(p), p.id, ...(p.nhlId !== undefined ? [`nhl-${p.nhlId}`] : []), ...(p.espnId !== undefined ? [`espn-${p.espnId}`] : [])];

/** The manual status saved under any of a player's keys (`injuryKeysOf`), or undefined: the one way an override is read, by the directory and by a transaction's final check. */
export const overrideOf = (keys: readonly string[], overrides: Readonly<InjuryOverrides>): string | undefined => keys.map((k) => overrides[k]).find((v) => v !== undefined);

/** The status ESPN reports for a player, whether or not an override is applied (undefined: healthy or unknown). */
export const reportedStatusOf = (p: Pick<Player, 'injuryStatus' | 'injurySource' | 'reportedInjuryStatus'>): string | undefined => (p.injurySource === 'manual' ? p.reportedInjuryStatus : p.injuryStatus);

/** The player with his manual status applied; unchanged when there is none or it equals what ESPN reports. */
export function withInjury(p: Player, overrides: InjuryOverrides): Player {
  const found = overrideOf(injuryKeysOf(p), overrides);
  if (found === undefined) return p;
  const reported = p.injuryStatus;
  if ((found === HEALTHY ? undefined : found) === reported) return p;
  const { injuryStatus: _drop, ...rest } = p;
  return { ...rest, ...(found === HEALTHY ? {} : { injuryStatus: found }), injurySource: 'manual', ...(reported ? { reportedInjuryStatus: reported } : {}) };
}

/** The whole directory with the user's statuses applied (the same array when there are none). */
export function applyInjuries(players: readonly Player[], overrides: InjuryOverrides): readonly Player[] {
  return Object.keys(overrides).length === 0 ? players : players.map((p) => withInjury(p, overrides));
}

/** Set one player's manual status, or clear it (`status` null) to return to ESPN's. A status equal to ESPN's reported one is the same as clearing. */
export function setInjuryOverride(overrides: InjuryOverrides, p: Player, status: string | null): InjuryOverrides {
  const next = { ...overrides };
  for (const k of injuryKeysOf(p)) delete next[k];
  if (status === null) return next;
  if ((status === HEALTHY ? undefined : status) === reportedStatusOf(p)) return next;
  next[eligibilityKey(p)] = status;
  return next;
}

/** Saved overrides, tolerantly: only non-empty string values for non-empty keys survive. */
export function loadInjuryOverrides(v: unknown): InjuryOverrides {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  const out: InjuryOverrides = {};
  for (const [k, s] of Object.entries(v)) if (k && typeof s === 'string' && /^[A-Z0-9_]{1,40}$/.test(s)) out[k] = s;
  return out;
}

/**
 * Fantasy IR eligibility (2026-12-16). A player may be MOVED to a fantasy IR slot only while his EFFECTIVE injury status (ESPN's, or the user's manual one, which wins) is explicitly one of these.
 * They are the statuses that mean "unavailable for games": OUT and INJURY_RESERVE (the NHL's own injured reserve, which includes long-term IR). SUSPENSION is NOT eligible (owner correction,
 * post-launch): a suspended player is not injured, so he is not placed on fantasy IR. Healthy (no status, ESPN's ACTIVE, or a manual Healthy), DAY_TO_DAY and any other or unknown value are not eligible.
 * Eligibility gates only the move INTO IR: a player already on IR stays there when his status changes, and can always be activated.
 */
export const IR_ELIGIBLE_STATUSES: readonly string[] = ['OUT', 'INJURY_RESERVE'];
export const isIrEligibleStatus = (status: string | undefined): boolean => !!status && IR_ELIGIBLE_STATUSES.includes(status);
export const irEligible = (p: Pick<Player, 'injuryStatus'> | undefined): boolean => isIrEligibleStatus(p?.injuryStatus);
export const IR_INELIGIBLE_HINT = 'Only a player with an Out or IR designation can move to IR.';
