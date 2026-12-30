// Test helper (not part of the app): a stateful host for the Matchup Planner and Trade Lab views over the real reducer, so tests can drive real clicks and watch the whole app state.
import { useMemo, useReducer, type ReactNode } from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { optimizeDates, summarize } from '../domain/optimizer.ts';
import { toLineupPlayers } from '../domain/roster.ts';
import { player, sched, slots } from '../domain/testUtils.ts';
import { applyInjuries } from '../domain/injury.ts';
import type { Player, Team } from '../domain/types.ts';
import { initialState, reducer, type Action, type AppState } from '../state/appState.ts';
import type { SaveProblem } from '../state/safeStore.ts';
import { savedPeriodOf } from './periodModes.ts';
import { Ctx, type AppCtx, type Window } from './context.ts';
import { planFor } from '../state/rosterRouting.ts';
import { easternToday } from '../domain/dates.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import type { TransactionRequest } from '../domain/rosterTransactions.ts';
import { PlayerCardProvider } from './PlayerCard.tsx';

export const D1 = '2027-03-01';
export const D2 = '2027-03-02';
export const league = { ...DEFAULT_LEAGUE, slots: slots({ C: [2, ['C']], G: ['G'] }) };
export const schedule = sched([D1, D2].flatMap((d) => [[d, 'AAA', 'ZZZ'], [d, 'BBB', 'YYY'], [d, 'CCC', 'XXX'], [d, 'GKA', 'GKZ']] as [string, string, string][]));
const P = (id: string, name: string, team: string, nhlId: number, pos: Player['positions'] = ['C']): Player => ({ id, name, team, positions: pos, eligibilitySource: 'nhl', nhlId });
export const players = [
  P('a', 'Aaron Able', 'AAA', 1), P('b', 'Bruno Baker', 'BBB', 2), P('c', 'Carl Cole', 'CCC', 3), P('d', 'Dmitri Dale', 'AAA', 4),
  P('x', 'Xavier Xu', 'ZZZ', 11), P('y', 'Yuri Young', 'YYY', 12), P('z', 'Zane Zed', 'XXX', 13), P('w', 'Walt West', 'ZZZ', 14),
  P('gk', 'Gus Keeper', 'GKA', 21, ['G']), P('gx', 'Gil Xeno', 'GKZ', 22, ['G']),
];
export const window2: Window = { id: 'thisWeek', name: 'This Week', start: D1, end: D2, dates: [D1, D2] };

/** The user's own team: a few skaters and a goalie, set as the saved roster. */
export function seeded(extra?: (s: AppState) => AppState): AppState {
  let s = { ...initialState(), league };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'gk'] });
  return extra ? extra(s) : s;
}

/**
 * The table the user sees on a sticky-header page (StickyHeadTable). Player Rankings also renders a hidden copy of its widest rows 300ms after it shows (`.sh-cap`, to fix the column widths),
 * so a player's name can be in the document twice: a lookup over the whole page then passes or fails with the speed of the machine. Look rows up in here instead.
 */
export function shownTable(): HTMLTableElement {
  const tables = document.querySelectorAll<HTMLTableElement>('.sh-scroll > table');
  if (tables.length !== 1) throw new Error(`expected one shown table, found ${tables.length}`);
  return tables[0]!;
}

/** Lets the full-roster screen's double-tap guard pass (GuidedAdd ignores an answer that comes at once after the tap that asked). */
export const settle = () => {
  const at = performance.now() + 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => at);
};
/** Answers the app's open question (ConfirmDialog). */
export const answer = (name: string) => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }));

export interface HarnessBox {
  state: AppState;
  dispatch: (a: Action) => void;
  setPeriodMode: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  /** Opening a saved Matchup scenario puts its period back (spy). */
  restorePeriod: ReturnType<typeof vi.fn>;
  /** Set true to simulate the browser refusing to store data. */
  saveProblem?: SaveProblem;
}

/** Hosts `children` in an app context whose state is the real reducer's; `box` always holds the latest state. `show` mounts or unmounts the view (navigating away and back). */
export function Host({ initial, box, show = true, current = false, extra = [], espn = {}, teams = [], children }: { initial: AppState; box: Partial<HarnessBox>; show?: boolean; /** The app's own view (2026-12-21): `state.roster` is today's roster, not the stored book (a drop leaves the book). */ current?: boolean; /** The schedule's NHL team list (none by default). */ teams?: readonly Team[]; /** More players for the directory (a test that needs a long list). */ extra?: readonly Player[]; /** ESPN's reported injury status by player id, as the published data would carry it (the user's manual statuses are applied on top, as the app does). */ espn?: Record<string, string>; children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initial);
  box.state = state;
  box.dispatch = dispatch;
  box.setPeriodMode ??= vi.fn();
  box.toast ??= vi.fn();
  box.restorePeriod ??= vi.fn();
  const ctx = useMemo<AppCtx>(() => {
    const raw = [...players, ...extra].map((p) => (espn[p.id] ? { ...p, injuryStatus: espn[p.id] } : p));
    const directory = [...applyInjuries(raw, state.injuryOverrides)];
    const dir = new Map(directory.map((p) => [p.id, p] as const));
    const roster = toLineupPlayers(state.roster, new Map(state.roster.flatMap((e) => (dir.has(e.playerId) ? [[e.playerId, dir.get(e.playerId)!] as const] : []))));
    const days = optimizeDates(window2.dates, roster, state.league, schedule, state.manual);
    return {
      state: current ? { ...state, roster: [...entriesOn(state.roster, state.rosterEvents, easternToday())] } : state, dispatch, data: { schedule, players: directory, teams: [...teams], season: '20262027' }, teams: new Map(), toast: box.toast as never, resolve: (id: string) => dir.get(id),
      windows: [window2], playoffWindows: [], weekWindow: window2, selected: window2, lineupPlayers: roster, days,
      summarizeWindow: (w: Window, d = days, r = roster) => summarize(w.dates.map((x) => d.get(x)!).filter(Boolean), r, w.start, w.end),
      transact: (req: TransactionRequest, extra?: readonly Player[]) => planFor(state, 'me', { today: easternToday(), schedule, slots: state.league.slots, resolve: (id: string) => dir.get(id) }, req, extra),
      transactOpponent: (req: TransactionRequest, extra?: readonly Player[]) => planFor(state, 'opponent', { today: easternToday(), schedule, slots: state.league.slots, resolve: (id: string) => dir.get(id) }, req, extra),
      transactMine: (req: TransactionRequest, extra?: readonly Player[]) => planFor(state, 'mine', { today: easternToday(), schedule, slots: state.league.slots, resolve: (id: string) => dir.get(id) }, req, extra),
      openSettings: vi.fn(), period: savedPeriodOf('thisWeek', null, window2), setPeriodMode: box.setPeriodMode as never, restoreMatchupPeriod: box.restorePeriod as never, saveProblem: box.saveProblem, periodBar: <div data-testid="period-bar" />,
    } as unknown as AppCtx;
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <PlayerCardProvider>
      <Ctx.Provider value={ctx}>{show ? children : null}</Ctx.Provider>
    </PlayerCardProvider>
  );
}
export { player };
