/**
 * Saved simulations (2026-12-10): the last simulated Trade Lab trade and the last simulated Matchup, kept apart from the inputs the user edits afterwards.
 *
 * A snapshot holds only what the results are derived from, never the results themselves: Trade Lab keeps the roster and the adds and drops that were tested; the Matchup Planner keeps
 * each team's exact lineup for every date of the period. The views then run the same calculations on that snapshot (with the current NHL data), so nothing is duplicated and the displayed
 * result stays the simulated one however the live inputs change. "Pending changes" is a comparison of the live inputs with the snapshot's (`sameTradeInputs`, `sameMatchupInputs`).
 * Pure: no storage, no React.
 */
import { isValidISODate } from '../domain/dates.ts';
import type { ISODate, RosterEntry } from '../domain/types.ts';
import type { SavedRate } from './matchupScenarios.ts';
import { loadProjectionEdits, type ProjectionEdits } from './projectionEdits.ts';

/** A period as the period bar had it: the mode and round to put back, and the dates and name to show or to fall back on. */
export interface SavedPeriod {
  mode: 'thisWeek' | 'week' | 'playoffs' | 'custom';
  /** The Playoffs round chosen (null: Full Playoffs, or a mode without rounds). */
  round: string | null;
  start: ISODate;
  end: ISODate;
  name: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function loadSavedPeriod(v: unknown): SavedPeriod | null {
  if (!isObj(v)) return null;
  const mode = v.mode;
  if (mode !== 'thisWeek' && mode !== 'week' && mode !== 'playoffs' && mode !== 'custom') return null;
  if (!isValidISODate(v.start) || !isValidISODate(v.end) || (v.start as string) > (v.end as string)) return null;
  return { mode, round: typeof v.round === 'string' ? v.round : null, start: v.start as string, end: v.end as string, name: typeof v.name === 'string' ? v.name.slice(0, 60) : '' };
}

export const samePeriod = (a: SavedPeriod | null | undefined, b: SavedPeriod | null | undefined): boolean =>
  !a || !b ? a === b : a.mode === b.mode && a.round === b.round && a.start === b.start && a.end === b.end && a.name === b.name;

// ---------------------------------------------------------------------------
// Trade Lab

/** The last simulated trade: the saved roster and the adds and drops as they were when "Simulate Trade" was pressed. */
export interface TradeSim {
  roster: RosterEntry[];
  adds: string[];
  drops: string[];
  period: SavedPeriod | null;
  /** The trade's own adjustments (PP-003, 2026-12-28), read nowhere outside Trade Lab. They are not inputs of the simulation, so changing one never marks the results as changed. `rate`: the timeframe of the whole trade, once chosen. */
  rate?: SavedRate;
  /** player id → a timeframe of his own, for all his projected statistics; no record: the trade's. */
  playerRates?: Record<string, SavedRate>;
  /** Manual values by player, NHL game and category, on top of whatever rate applies (projectionEdits.ts). */
  projections?: ProjectionEdits;
}

/** A newly simulated trade with the adjustments of the previous one: the timeframe, and those of every player who is still in the trade. */
export function keepTradeAdjustments(sim: TradeSim, before: TradeSim | null): TradeSim {
  if (!before) return sim;
  const still = new Set([...sim.adds, ...sim.drops]);
  const kept = <T>(all: Record<string, T> | undefined): Record<string, T> | undefined => {
    const list = Object.entries(all ?? {}).filter(([id]) => still.has(id));
    return list.length ? Object.fromEntries(list) : undefined;
  };
  const playerRates = kept(before.playerRates);
  const projections = kept(before.projections);
  return { ...(before.rate ? { rate: before.rate } : {}), ...(playerRates ? { playerRates } : {}), ...(projections ? { projections } : {}), ...sim };
}

const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);

export function loadTradeSim(v: unknown, loadRoster: (v: unknown) => RosterEntry[] | undefined, loadRate: (v: unknown) => SavedRate | undefined): TradeSim | null {
  if (!isObj(v)) return null;
  const roster = loadRoster(v.roster);
  const adds = strs(v.adds);
  const drops = strs(v.drops);
  if (!roster || adds.length === 0 || drops.length === 0) return null;
  const rate = loadRate(v.rate);
  const own = isObj(v.playerRates) ? Object.entries(v.playerRates).flatMap(([id, x]): [string, SavedRate][] => { const r = loadRate(x); return id && r && r.basis !== null ? [[id, r]] : []; }) : [];
  const projections = loadProjectionEdits(v.projections);
  return { roster, adds, drops, period: loadSavedPeriod(v.period), ...(rate ? { rate } : {}), ...(own.length ? { playerRates: Object.fromEntries(own) } : {}), ...(projections ? { projections } : {}) };
}

const sorted = (a: readonly string[]) => [...a].sort();
const rosterKey = (r: readonly RosterEntry[]) => JSON.stringify(r.map((e) => [e.playerId, e.onIr, e.positionsOverride ? [...e.positionsOverride].sort() : null, !!e.preferred]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)));

/** Whether the live trade inputs (saved roster, adds, drops) are what the snapshot simulated. The period is a view of the results, not part of the trade. */
export function sameTradeInputs(sim: Pick<TradeSim, 'roster' | 'adds' | 'drops'>, live: Pick<TradeSim, 'roster' | 'adds' | 'drops'>): boolean {
  return JSON.stringify([sorted(sim.adds), sorted(sim.drops)]) === JSON.stringify([sorted(live.adds), sorted(live.drops)]) && rosterKey(sim.roster) === rosterKey(live.roster);
}

// ---------------------------------------------------------------------------
// Matchup Planner

/** One team as simulated: the players who appear in its lineups and the exact lineup (seat key → player id, null = empty) for every date. */
export interface SimTeam {
  entries: RosterEntry[];
  days: Record<ISODate, Record<string, string | null>>;
}
export interface MatchupSim {
  opponentName?: string;
  period: SavedPeriod;
  me: SimTeam;
  opponent: SimTeam;
}

function loadSimTeam(v: unknown, loadRoster: (v: unknown) => RosterEntry[] | undefined): SimTeam | null {
  if (!isObj(v) || !isObj(v.days)) return null;
  const entries = loadRoster(v.entries);
  if (!entries) return null;
  const days: SimTeam['days'] = {};
  for (const [date, lineup] of Object.entries(v.days)) {
    if (!isValidISODate(date) || !isObj(lineup)) continue;
    days[date] = Object.fromEntries(Object.entries(lineup).map(([seat, id]) => [seat, typeof id === 'string' ? id : null]));
  }
  return Object.keys(days).length > 0 ? { entries, days } : null;
}

export function loadMatchupSim(v: unknown, loadRoster: (v: unknown) => RosterEntry[] | undefined): MatchupSim | null {
  if (!isObj(v)) return null;
  const period = loadSavedPeriod(v.period);
  const me = loadSimTeam(v.me, loadRoster);
  const opponent = loadSimTeam(v.opponent, loadRoster);
  if (!period || !me || !opponent) return null;
  const name = typeof v.opponentName === 'string' && v.opponentName.trim() ? v.opponentName.trim().slice(0, 60) : undefined;
  return { ...(name ? { opponentName: name } : {}), period, me, opponent };
}

/** The lineups and names that decide a matchup's results, in a form that compares by value. */
export interface MatchupInputs {
  opponentName?: string;
  period: SavedPeriod;
  me: SimTeam['days'];
  opponent: SimTeam['days'];
}

const stable = (days: SimTeam['days']) => Object.keys(days).sort().map((d) => [d, Object.keys(days[d]!).sort().map((s) => [s, days[d]![s] ?? null])]);

/** Whether the live matchup inputs are what the snapshot simulated: the same dates, the same lineups for both teams, the opponent's name. */
export function sameMatchupInputs(sim: MatchupSim, live: MatchupInputs): boolean {
  const name = (n?: string) => n?.trim() ?? '';
  return (
    name(sim.opponentName) === name(live.opponentName) &&
    sim.period.start === live.period.start && sim.period.end === live.period.end &&
    JSON.stringify([stable(sim.me.days), stable(sim.opponent.days)]) === JSON.stringify([stable(live.me), stable(live.opponent)])
  );
}
