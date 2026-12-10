import { availableBases, effectiveBasis, goalieSampleFor, rateSampleFor, rateSelectionOf, seasonAvailable } from '../domain/productionRate.ts';
import type { Sample } from '../domain/tradeImpact.ts';
import { rateInfoOf, type RateChoice } from './TradeImpact.tsx';
import { usePlayerRater } from './usePlayerRater.ts';
import { useRateSources } from './useRateSources.ts';

/**
 * The production rate of the chosen basis (Season by default, Last season when there is no season data, Last X days or Custom range) for the given players, plus the `RateInfo` the shared
 * `ProductionControls` shows. The Matchup Planner's own copy of what Trade Lab's `useTradeEntries` does for its rate (2026-12-09), so Trade Lab's hook is untouched; the choice is the
 * caller's local state, shared with nothing and never saved.
 */
export function useRateInfo(choice: RateChoice, nhlIds: number[]) {
  const rater = usePlayerRater();
  // Until the current season's file has loaded the default is the season's own (nothing else is fetched meanwhile).
  const seasonData = rater.ready ? seasonAvailable(rater.file) : true;
  const basis = effectiveBasis(choice.basis, seasonData);
  const sel = rateSelectionOf(choice, basis, rater.file?.gamesThrough);
  const { ready, sources, lastSeason } = useRateSources(sel, rater.file, nhlIds);
  const rate = rateInfoOf(sel, basis, availableBases(seasonData), seasonData, lastSeason, ready, rater.file?.gamesThrough);
  const rateOf = (nhlId: number | undefined): Sample | undefined => rateSampleFor(sel, sources, nhlId);
  const goalieOf = (nhlId: number | undefined) => goalieSampleFor(sel, sources, nhlId);
  const isDefenseman = (nhlId: number | undefined) => nhlId !== undefined && rater.file?.skaters[`nhl-${nhlId}`]?.pos === 'D';
  return { rate, rater, rateOf, goalieOf, isDefenseman, gamesThrough: rater.file?.gamesThrough ?? null };
}
