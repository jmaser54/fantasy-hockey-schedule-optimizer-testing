import { createContext, useContext } from 'react';

/** Starts the guided full-roster Add for a player (provided by the app; absent in isolated views, where the planner's message is shown instead). */
export interface GuidedAddApi {
  start: (playerId: string) => void;
}
export const GuidedAddCtx = createContext<GuidedAddApi | null>(null);
export const useGuidedAdd = () => useContext(GuidedAddCtx);

/** The full-IR swap (2026-12-16): `start` begins it for the player whose Move to IR found the IR full; My Team shows it while `outgoingId` is set. Absent in isolated views. */
export interface IrSwapApi {
  outgoingId: string | null;
  start: (playerId: string) => void;
  end: () => void;
}
export const IrSwapCtx = createContext<IrSwapApi | null>(null);
export const useIrSwap = () => useContext(IrSwapCtx);
