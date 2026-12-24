import type { PlayerRaterFile } from '../data/format.ts';
import { availableBases, CUSTOM_DAYS_DEFAULT, effectiveBasis, goalieSampleFor, rateSampleFor, rateSelectionOf, seasonAvailable } from '../domain/productionRate.ts';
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

/**
 * The rates of players who have a production timeframe of their own (PP-002): each one's choice goes through exactly the functions the matchup's goes through (`effectiveBasis`, `rateSelectionOf`,
 * `rateSampleFor`), and only the files those choices need are loaded.
 */
export function usePlayerRates(own: readonly { nhlId: number | undefined; choice: RateChoice }[], file: PlayerRaterFile | undefined, raterReady: boolean) {
  const seasonData = raterReady ? seasonAvailable(file) : true;
  const selOf = (choice: RateChoice) => rateSelectionOf(choice, effectiveBasis(choice.basis, seasonData), file?.gamesThrough);
  const sels = own.map((o) => ({ nhlId: o.nhlId, sel: selOf(o.choice) }));
  const idle = rateSelectionOf({ customDays: CUSTOM_DAYS_DEFAULT }, 'season', undefined);
  const last = useRateSources(sels.some((s) => s.sel.basis === 'last-season') ? { ...idle, basis: 'last-season' } : idle, file, []);
  const logIds = sels.flatMap((s) => (s.nhlId !== undefined && (s.sel.basis === 'days' || s.sel.basis === 'range') ? [s.nhlId] : []));
  const logs = useRateSources({ ...idle, basis: 'days' }, file, logIds);
  const ready = last.ready && logs.ready;
  const sources = { current: file, last: last.sources.last, gameLog: logs.sources.gameLog };
  return {
    ready,
    /** What the shared `ProductionControls` shows for a choice. */
    infoOf: (choice: RateChoice) => {
      const sel = selOf(choice);
      return rateInfoOf(sel, sel.basis, availableBases(seasonData), seasonData, last.lastSeason, ready, file?.gamesThrough);
    },
    sampleOf: (choice: RateChoice, nhlId: number | undefined): Sample | undefined => rateSampleFor(selOf(choice), sources, nhlId),
  };
}
