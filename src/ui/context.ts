import { createContext, useContext, type Dispatch, type ReactNode } from 'react';
import type { SavedPeriod } from '../state/simSnapshot.ts';
import type { SaveProblem } from '../state/safeStore.ts';
import type { Dataset } from '../data/load.ts';
import type { DayOverride, DayResult, LineupPlayer, RangeResult } from '../domain/optimizer.ts';
import type { ISODate, Player, RosterEntry, Team } from '../domain/types.ts';
import type { Action, AppState } from '../state/appState.ts';
import type { TransactionPlan, TransactionRequest } from '../domain/rosterTransactions.ts';

/** A date window the user can analyze: next week, a playoff round, the full playoffs or a custom period. */
export interface Window {
  id: string;
  name: string;
  start: ISODate;
  end: ISODate;
  dates: ISODate[];
}

/**
 * Optional per-team capabilities (Matchup Planner, 2026-12-09). Absent (every Games Optimizer view), the lineup editor behaves exactly as before. A scoped context supplies them so the same
 * editor pieces can edit another team or a matchup-only lineup without writing to the saved roster or Games Optimizer's lineups.
 */
export interface TeamCaps {
  /** The team this scoped view belongs to (Batch 3A). The Player Card opened from inside it is for that team; absent (every unscoped view) it is for the user's team. */
  side?: 'me' | 'opponent';
  /** The team's players on a date (membership by date). Default: `lineupPlayers`. */
  rosterOn?: (date: ISODate) => LineupPlayer[];
  /** The override to store for a date from an edited lineup (null clears it, e.g. when it equals what the day would be without a matchup lineup). Default: Games Optimizer's `overrideFor`. */
  makeOverride?: (date: ISODate, next: Record<string, string | null>) => DayOverride | null;
  /** Hides the roster-level controls inside the day editor (★ and IR): the roster is edited elsewhere. */
  /** A Matchup Planner working roster's name in its confirmations. */
  name?: string;
  rosterLocked?: boolean;
  /** Keeps the ★ (Preferred) toggle in the day editor even though the roster is locked: the opponent's stars are the same roster-entry flag the optimizer already reads (2026-12-10). */
  starrable?: boolean;
  /** The roster entry's opening tool (default: paste). The opponent's opens on search: players are added by name. */
  entryMode?: 'search' | 'paste' | 'image';
  /**
   * A persistent Opponent Team's roster page (Batch C). Its additions, drops and IR moves are planner transactions with the league's roster and IR limits (2026-12-16), and a player on the user's
   * team or another Opponent Team cannot be added: `claimedElsewhere` names the team that has them (null: free to add).
   */
  persistent?: { claimedElsewhere: (playerId: string) => string | null };
  /** Present only on the user's matchup working roster when the saved My Team changed since the copy was made: a compact action in the roster controls that replaces the working copy. `confirm`: what to say first when there are changes on the copy to lose. */
  sync?: { run: () => void; confirm?: string };
  /** Copy for the day editor's header and reset note. Defaults are Games Optimizer's. */
  labels?: { changed?: string; optimized?: string; note?: string; reset?: string; /** Roster entry copy: "your" by default, "the opponent's" for the opponent's roster. */ owner?: string };
}

export interface AppCtx {
  state: AppState;
  dispatch: Dispatch<Action>;
  data: Dataset;
  resolve: (id: string) => Player | undefined;
  teams: Map<string, Team>;
  windows: Window[]; // the current period mode's windows: next week; rounds…, all; or custom periods (+ total)
  /** Playoff rounds and "Full Playoffs", whatever the mode. */
  playoffWindows: Window[];
  /** Next Monday–Sunday, whatever the mode (the Roster tab's Games column). */
  weekWindow: Window;
  selected: Window;
  /** The roster today: with roster events (Matchup Planner 2.0) the players rostered as of today, else the whole roster. */
  lineupPlayers: LineupPlayer[];
  /** The roster on a date (members and IR by date). Present only when the save has roster events; absent, `lineupPlayers` is the roster of every date. */
  rosterOn?: (date: ISODate) => LineupPlayer[];
  /** The stored roster book (every entry the user has had, has or has scheduled). Present only when the save has roster events; absent, `state.roster` is the whole roster. */
  rosterBook?: RosterEntry[];
  /** Every player in the roster book, rostered now, before or later (window totals count their games on the dates they were rostered). Absent: `lineupPlayers`. */
  bookPlayers?: LineupPlayer[];
  /** Results for every date in any window, with manual lineups applied. */
  days: Map<ISODate, DayResult>;
  summarizeWindow: (w: Window, days?: Map<ISODate, DayResult>, roster?: LineupPlayer[]) => RangeResult;
  toast: (msg: string) => void;
  /** Plans a roster transaction for the team this context edits (the user's, or the opponent's in the opponent's scoped context). Commit a valid plan with `{ type: 'rosterTransaction', plan }`. `extra`: players not yet in the directory (a custom player just created). */
  transact: (request: TransactionRequest, extra?: readonly Player[]) => TransactionPlan;
  /** The same for the opponent's roster, whatever the context (the Matchup Planner's own search uses it). */
  transactOpponent: (request: TransactionRequest, extra?: readonly Player[]) => TransactionPlan;
  /** The same for the user's hypothetical working roster in the Matchup Planner (2026-12-21), whatever the context. */
  transactMine: (request: TransactionRequest, extra?: readonly Player[]) => TransactionPlan;
  /** Opens League Settings. */
  openSettings: () => void;
  /** The period the period bar shows, as it is saved with a simulation (undefined while a Custom period has no dates). */
  period?: SavedPeriod;
  /** Chooses a period mode like a click on the period toggle (a deliberate choice). */
  setPeriodMode?: (mode: 'thisWeek' | 'week' | 'playoffs' | 'custom') => void;
  /** Puts a saved period back on the period bar as a deliberate choice (opening a saved Matchup scenario). */
  restoreMatchupPeriod?: (period: SavedPeriod) => void;
  /** Why changes are not being saved at the moment, while that is so: nothing shown as "saved" is then actually kept. */
  saveProblem?: SaveProblem | undefined;
  /** The period bar, for the Matchup Planner to place in its stages (the app's own placement is skipped there). */
  periodBar?: ReactNode;
  /** Per-team capabilities of a scoped context (Matchup Planner). Absent in the app's own context. */
  team?: TeamCaps;
}

export const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}
