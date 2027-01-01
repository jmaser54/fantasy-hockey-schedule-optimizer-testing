import { useEffect, useState } from 'react';
import { refusedOnlyForFullRoster } from '../domain/guidedAdd.ts';
import { ROSTER_FULL_MESSAGE } from '../domain/irSwap.ts';
import type { TransactionPlan } from '../domain/rosterTransactions.ts';
import type { LeagueConfig, RosterEntry } from '../domain/types.ts';

/**
 * The yellow "Roster is full" warning where a full roster does not open the guided Add (the Matchup Planner's working rosters, 2027-01-01). `refuse` takes a refused single-player add and returns
 * true when this warning explains it (the caller then shows nothing else). It stays until a player is dropped or moved to IR; it never changes the roster. A roster already OVER the limit has its own warning.
 */
export function useRosterFullNotice(roster: readonly RosterEntry[], league: Pick<LeagueConfig, 'rosterSize'>): { text: string | null; refuse: (plan: TransactionPlan) => boolean } {
  const [asked, setAsked] = useState(false);
  const active = roster.filter((e) => !e.onIr).length;
  const full = active >= league.rosterSize;
  const exactly = active === league.rosterSize;
  useEffect(() => {
    if (asked && !exactly) setAsked(false); // room was made (or the over-limit warning took over): a later full roster starts without the warning
  }, [asked, exactly]);
  return {
    text: asked && exactly ? ROSTER_FULL_MESSAGE : null,
    refuse: (plan) => {
      if (!full || !refusedOnlyForFullRoster(plan)) return false;
      setAsked(true);
      return true;
    },
  };
}
