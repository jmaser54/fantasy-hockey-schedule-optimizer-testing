/**
 * Manual projected-stat edits of one Matchup Planner scenario (PP-001, 2026-12-23; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Manual projection edits").
 *
 * An edit is one number for one player, in one projected game, in one skater category. Edits live only inside the `MatchupState` they were made in (`matchup.projections`), never in a shared or
 * global place: a saved scenario holds its own deep copy (matchupScenarios.ts), so two scenarios can never share one. Only the edited number is stored; the original projection is always
 * calculated (rate x one game), so removing an edit restores it. Only a statistic that is an input of the league can be given one (`editPlan`, derivedStats.ts); an edit left from other League Settings stays stored without effect. ATOI is stored in seconds, like the projection.
 *
 * Every edit names the scenario instance it was made in (`matchupOwner`); the reducer refuses one whose owner is not the working matchup's.
 *
 * Pure: no storage, no React.
 */

import { isEditableCategory } from '../domain/derivedStats.ts';

/** player id → NHL game id → category id → the edited per-game value. Never holds an empty object, so "no edits" always compares equal. */
export type ProjectionEdits = Record<string, Record<string, Record<string, number>>>;

/** Which scenario instance a working matchup is: the saved scenario it is linked to, else its own draft id (an unsaved matchup gets one when its projections are first opened). */
export const matchupOwner = (m: { scenarioId?: string; draftId?: string }): string | null => (m.scenarioId ? `scenario:${m.scenarioId}` : m.draftId ? `draft:${m.draftId}` : null);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Own keys only: a player, game or category id is data, never a prototype member. */
const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);

export const projectionEdit = (edits: ProjectionEdits | undefined, playerId: string, gameId: string, category: string): number | undefined => own(own(own(edits, playerId), gameId), category);

/** `edits` with one value set, or removed (null). Always a new object along the changed path; undefined when nothing is left. */
export function setProjectionEdit(edits: ProjectionEdits | undefined, playerId: string, gameId: string, category: string, value: number | null): ProjectionEdits | undefined {
  const { [category]: _value, ...cats } = own(own(edits, playerId), gameId) ?? {};
  const { [gameId]: _game, ...games } = own(edits, playerId) ?? {};
  const { [playerId]: _player, ...players } = edits ?? {};
  const nextCats = value === null ? cats : { ...cats, [category]: value };
  const nextGames = Object.keys(nextCats).length ? { ...games, [gameId]: nextCats } : games;
  const next = Object.keys(nextGames).length ? { ...players, [playerId]: nextGames } : players;
  return Object.keys(next).length ? next : undefined;
}

/** One player id rewritten. If both ids have an edit for the same value, the one already under the new id is kept. */
export function renameProjectionPlayer(edits: ProjectionEdits, from: string, to: string): ProjectionEdits {
  const moved = own(edits, from);
  if (!moved || from === to) return edits;
  const { [from]: _moved, ...rest } = edits;
  const games = { ...own(rest, to) };
  for (const [g, cats] of Object.entries(moved)) games[g] = { ...cats, ...own(games, g) };
  return { ...rest, [to]: games };
}

/** Tolerant load: anything that is not a finite number for an editable category is dropped (an edit of a derived category, possible for one day on Testing, included). */
export function loadProjectionEdits(v: unknown): ProjectionEdits | undefined {
  let out: ProjectionEdits | undefined;
  if (!isObj(v)) return out;
  for (const [player, games] of Object.entries(v)) {
    if (!player || !isObj(games)) continue;
    for (const [game, cats] of Object.entries(games)) {
      if (!game || !isObj(cats)) continue;
      for (const [cat, x] of Object.entries(cats)) if (isEditableCategory(cat) && typeof x === 'number' && Number.isFinite(x)) out = setProjectionEdit(out, player, game, cat, x);
    }
  }
  return out;
}
