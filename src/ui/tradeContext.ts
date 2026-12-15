import { createContext, useContext } from 'react';

/**
 * Opens Trade Lab with a player as the acquisition target (provided by the app). It adds the player to Trade Lab's draft (`scenario.adds`) exactly as Trade Lab's own search does and goes to
 * Trade Lab, where every existing check (roster limits, lineup issues) applies to the trade. It never writes a roster. Absent in isolated views: no Trade action is offered.
 */
export interface TradeTargetApi {
  start: (playerId: string) => void;
}
export const TradeTargetCtx = createContext<TradeTargetApi | null>(null);
export const useTradeTarget = () => useContext(TradeTargetCtx);
