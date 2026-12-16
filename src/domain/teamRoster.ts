/**
 * Roster capacity for a persistent Opponent Team (owner request 2026-12-16, "Batch 1"). Pure: no UI, no storage, no clock.
 *
 * A persistent Opponent Team is a plain list of entries with no dated timeline, but it obeys the same league limits as My Team (active ≤ `rosterSize`, IR ≤ `irSlots`). The rules are NOT
 * written a second time: a request is planned by the same transaction planner My Team uses (`planRosterTransaction`), over this team's entries with no events, no lineups and no schedule.
 * That gives the same findings (a drop or IR move in the same transaction frees room, an IR slot never gives active room, a roster an old import left over the limit may still swap or drop,
 * the final roster is checked as a whole) and the same alternatives. Only the commit differs: the plan's events are folded into a plain roster (`rosterAfterPlan`), so the stored shape
 * (`OpponentTeam.roster`) and storage compatibility are unchanged.
 *
 * The plans carry side `'team'`, so one can never be committed on My Team or on the Matchup Planner's opponent.
 */
import type { ISODate, LeagueConfig, Player, RosterEntry } from './types.ts';
import { checkPlan, planRosterTransaction, type PlanInputs, type TransactionPlan, type TransactionRequest } from './rosterTransactions.ts';
import { entriesOn } from './rosterTimeline.ts';
import { ScheduleIndex } from './schedule.ts';
import { emptyTxLog } from './txLog.ts';

const NO_SCHEDULE = new ScheduleIndex([]);

/** The league's limits as the planner reads them. A blank (NaN) setting is no limit, exactly as for My Team. */
export const teamLimits = (league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>) => ({ roster: league.rosterSize, ir: league.irSlots });

export const teamPlanInputs = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>, today: ISODate): PlanInputs => ({
  side: 'team',
  book: roster,
  events: [],
  lineups: {},
  log: emptyTxLog(),
  limits: teamLimits(league),
  today,
});

/** Plans a request for one Opponent Team's roster. Nothing is written. */
export const planTeamRoster = (roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>, today: ISODate, resolve: (id: string) => Player | undefined, request: TransactionRequest): TransactionPlan =>
  planRosterTransaction(teamPlanInputs(roster, league, today), { schedule: NO_SCHEDULE, slots: [], resolve }, request);

/**
 * The roster a valid plan leaves (dropped players gone, IR moves flagged, new players appended), or null when the plan is invalid, stale (the roster, the league limits or the day moved since it
 * was made) or does not match its request.
 */
export function rosterAfterPlan(roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize' | 'irSlots'>, today: ISODate, plan: TransactionPlan, injuryOverrides?: Readonly<Record<string, string>>): RosterEntry[] | null {
  if (!checkPlan(teamPlanInputs(roster, league, today), plan, injuryOverrides).ok) return null;
  const fx = plan.effects;
  const gone = new Set(fx.bookRemoves);
  const book = [...roster.filter((e) => !gone.has(e.playerId)), ...fx.bookAdds].map((e) => (e.playerId in fx.entryFlags && e.onIr !== fx.entryFlags[e.playerId] ? { ...e, onIr: fx.entryFlags[e.playerId]! } : e));
  return [...entriesOn(book, fx.events, today)];
}

/** The active and IR counts of a plain roster. */
export const teamCounts = (roster: readonly RosterEntry[]) => ({ active: roster.filter((e) => !e.onIr).length, ir: roster.filter((e) => e.onIr).length });

/**
 * Several incoming players at once (a paste or screenshot import, or review choices): the longest prefix of `ids` (in order) that the planner accepts as ONE transaction, and the rest, which
 * did not fit. Players already on the roster are skipped (`skipped`). The returned plan is the whole transaction, validated as a whole; commit it with `rosterAfterPlan`. Nothing is
 * rearranged: a player who does not fit is simply not added, and the user decides what to drop or move to IR.
 */
export function planTeamAdds(
  roster: readonly RosterEntry[],
  today: ISODate,
  plan: (request: TransactionRequest) => TransactionPlan,
  ids: readonly string[],
): { plan: TransactionPlan | null; added: string[]; refused: string[]; skipped: string[] } {
  const on = new Set(roster.map((e) => e.playerId));
  const unique = [...new Set(ids)];
  const skipped = unique.filter((id) => on.has(id));
  const added: string[] = [];
  const refused: string[] = [];
  let best: TransactionPlan | null = null;
  for (const id of unique.filter((x) => !on.has(x))) {
    const p = plan({ type: 'apply', ops: [...added, id].map((playerId) => ({ kind: 'add' as const, playerId, date: today })), enforceLimits: true });
    if (p.valid) {
      added.push(id);
      best = p;
    } else refused.push(id);
  }
  return { plan: best, added, refused, skipped };
}
