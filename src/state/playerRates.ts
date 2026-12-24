/**
 * Player timeframes of one Matchup Planner scenario (PP-002, 2026-12-24; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Player timeframes").
 *
 * Every skater's projection uses the matchup's own production timeframe unless the user gave him one of his own. Only an explicit choice is stored (even one equal to the matchup's): no record
 * means "inherits". Records live only inside the `MatchupState` they were made in (`matchup.playerRates`), by team, like the manual projection edits (projectionEdits.ts): a saved scenario holds
 * its own deep copy. A timeframe never reads or writes an edit; the edits apply on top of whatever rate it gives.
 *
 * Pure: no storage, no React.
 */
import type { SavedRate } from './matchupScenarios.ts';

/** team → player id → his own timeframe. Never holds an empty object, so "none" always compares equal. */
export type PlayerRates = { me?: Record<string, SavedRate>; opponent?: Record<string, SavedRate> };
type Team = keyof PlayerRates;
const TEAMS: readonly Team[] = ['me', 'opponent'];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The player's own timeframe, or undefined while he inherits the matchup's. */
export const playerRate = (rates: PlayerRates | undefined, team: Team, playerId: string): SavedRate | undefined => {
  const list = rates?.[team];
  return list && Object.hasOwn(list, playerId) ? list[playerId] : undefined;
};

/** `rates` with one player's timeframe set, or removed (null: he inherits again). Undefined when nothing is left. */
export function setPlayerRate(rates: PlayerRates | undefined, team: Team, playerId: string, rate: SavedRate | null): PlayerRates | undefined {
  const { [playerId]: _old, ...others } = rates?.[team] ?? {};
  const list = rate ? { ...others, [playerId]: rate } : others;
  const { [team]: _team, ...rest } = rates ?? {};
  const next: PlayerRates = Object.keys(list).length ? { ...rest, [team]: list } : rest;
  return Object.keys(next).length ? next : undefined;
}

/** One player id rewritten on both teams; a timeframe already under the new id is kept. */
export function renameRatePlayer(rates: PlayerRates, from: string, to: string): PlayerRates {
  let out: PlayerRates | undefined = rates;
  for (const team of TEAMS) {
    const moved = playerRate(out, team, from);
    if (moved) out = setPlayerRate(setPlayerRate(out, team, from, null), team, to, playerRate(out, team, to) ?? moved);
  }
  return out ?? {};
}

export const ratePlayerIds = (rates: PlayerRates | undefined): string[] => TEAMS.flatMap((t) => Object.keys(rates?.[t] ?? {}));

/** Tolerant load through the scenarios' own rate loader; a record without a chosen timeframe is dropped (that is what inheriting is). */
export function loadPlayerRates(v: unknown, loadRate: (v: unknown) => SavedRate | undefined): PlayerRates | undefined {
  let out: PlayerRates | undefined;
  if (!isObj(v)) return out;
  for (const team of TEAMS) {
    const list = v[team];
    if (!isObj(list)) continue;
    for (const [id, x] of Object.entries(list)) {
      const rate = loadRate(x);
      if (id && rate && rate.basis !== null) out = setPlayerRate(out, team, id, rate);
    }
  }
  return out;
}
