/**
 * The order the Saved Scenarios list is shown in (PP-021, 2026-12-26). A viewing preference, not data: its own storage key, never part of the saved state, so changing it writes no scenario.
 */
import { STORAGE_KEY } from './appState.ts';
import type { ScenarioSort } from './matchupScenarios.ts';

export const SCENARIO_SORT_KEY = `${STORAGE_KEY}:scenario-sort`;

export function loadScenarioSort(): ScenarioSort {
  try {
    const v = globalThis.localStorage?.getItem(SCENARIO_SORT_KEY);
    return v === 'created' || v === 'name' ? v : 'saved';
  } catch {
    return 'saved';
  }
}

export function saveScenarioSort(v: ScenarioSort): void {
  try {
    globalThis.localStorage?.setItem(SCENARIO_SORT_KEY, v);
  } catch {
    /* storage blocked: the choice lasts while the page is open */
  }
}
