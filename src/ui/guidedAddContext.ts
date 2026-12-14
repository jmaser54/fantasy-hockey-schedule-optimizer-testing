import { createContext, useContext } from 'react';

/** Starts the guided full-roster Add for a player (provided by the app; absent in isolated views, where the planner's message is shown instead). */
export interface GuidedAddApi {
  start: (playerId: string) => void;
}
export const GuidedAddCtx = createContext<GuidedAddApi | null>(null);
export const useGuidedAdd = () => useContext(GuidedAddCtx);
