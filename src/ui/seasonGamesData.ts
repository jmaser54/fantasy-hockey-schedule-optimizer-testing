import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GameLogFile } from '../data/format.ts';
import { playerGameLog, SEASON_GAMES_PATH, seasonGamesMismatch, seasonGamesProblems, type SeasonGamesFile } from '../build/seasonGamesFormat.ts';

/**
 * The combined current-season game file (2026-12-10; src/build/seasonGames.ts) for the Stats Normalizer's windows: loaded once, on first use, and cached for the visit. The build
 * derived and validated it, but the app never trusts that: it is used only if it is well formed and is the same snapshot (id, fetch time, season, latest night, and the Player Rater's
 * id when that is loaded) as the stats it is shown with. Anything else is "unavailable" with the reason, never combined with the stats.
 */
let cached: Promise<SeasonGamesFile> | undefined;

async function fetchSeasonGames(bust: boolean): Promise<SeasonGamesFile> {
  const res = await fetch(`${import.meta.env.BASE_URL}${SEASON_GAMES_PATH}${bust ? `?snapshot-retry=${Date.now()}` : ''}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const file = (await res.json()) as SeasonGamesFile;
  const problems = seasonGamesProblems(file);
  if (problems.length) throw new Error(problems[0]);
  return file;
}

/** The file (one request per visit). A failure is forgotten so the next call asks again. */
export function loadSeasonGames(bust = false): Promise<SeasonGamesFile> {
  if (bust || !cached) {
    const p = fetchSeasonGames(bust);
    cached = p;
    p.catch(() => {
      if (cached === p) cached = undefined;
    });
  }
  return cached;
}

/** Clears the cache (tests). */
export const resetSeasonGamesCache = (): void => {
  cached = undefined;
};

export interface SeasonGamesExpected {
  snapshotId?: string;
  fetchedAt: string;
  season: string;
  gamesThrough?: string | null;
  /** The Player Rater's snapshot id, once it is loaded and is for the same stats. */
  raterSnapshotId?: string;
}

const problemsFor = (file: SeasonGamesFile, e: SeasonGamesExpected): string[] => [
  ...seasonGamesMismatch(file, e),
  ...(e.raterSnapshotId !== undefined && e.raterSnapshotId !== file.snapshotId ? [`the combined game file is snapshot ${file.snapshotId}; the Player Rater is ${e.raterSnapshotId}`] : []),
];

export type SeasonGamesState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; file: SeasonGamesFile; logOf: (nhlId: number) => GameLogFile | undefined }
  | { status: 'unavailable'; reason: string };

/** Loads the file while `enabled`; a failed or mismatched file is fetched once more past the cache before it is called unavailable. */
export function useSeasonGames(enabled: boolean, expected: SeasonGamesExpected): SeasonGamesState & { retry: () => void } {
  const [state, setState] = useState<SeasonGamesState>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  const key = `${expected.snapshotId}|${expected.fetchedAt}|${expected.season}|${expected.gamesThrough ?? ''}|${expected.raterSnapshotId ?? ''}`;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((s) => (s.status === 'ready' && problemsFor(s.file, expected).length === 0 ? s : { status: 'loading' }));
    const check = (file: SeasonGamesFile): string[] => problemsFor(file, expected);
    (async () => {
      let reason = '';
      for (const bust of [attempt > 0, true]) {
        try {
          const file = await loadSeasonGames(bust);
          const problems = check(file);
          if (problems.length === 0) {
            const memo = new Map<number, GameLogFile | undefined>();
            const logOf = (id: number) => (memo.has(id) ? memo.get(id) : (memo.set(id, playerGameLog(file, id)), memo.get(id)));
            if (live) setState({ status: 'ready', file, logOf });
            return;
          }
          reason = problems[0]!;
        } catch (err) {
          reason = `the combined game file could not be loaded (${(err as Error).message})`;
        }
      }
      if (live) setState({ status: 'unavailable', reason });
    })();
    return () => {
      live = false;
    };
    // `expected` is read through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, attempt]);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return useMemo(() => ({ ...state, retry }), [state, retry]);
}
