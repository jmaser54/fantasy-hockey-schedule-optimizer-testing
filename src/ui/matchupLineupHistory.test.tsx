// @vitest-environment jsdom
/**
 * Matchup Planner: a roster change never rewrites a day already played (owner requirement 2027-01-02). The roster change is made through the real planner page; the past day is then read through the
 * planner's own day model (`buildTeamModel` + `teamDay`), which is what lineups, totals and production are calculated from.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { teamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import type { AppCtx } from './context.ts';
import { MatchupView } from './Matchup.tsx';
import { buildTeamModel } from './matchupScope.ts';
import { answer, D1, D2, Host, league, players, schedule, settle, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: D1, skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`${D2}T17:00:00Z`)); // D1 is a day already played
  window.scrollTo = vi.fn() as never;
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Side = 'me' | 'opponent';
const SEATS = expandSeats(league.slots);
const entry = (playerId: string) => ({ playerId, onIr: false });
const POOL = ['a', 'b', 'c', 'gk']; // two C seats for three C: one of them sits

/** Both working rosters filled alike. `dated`: they already have dated changes (a baseline event), as a roster that has made a transaction before. */
function world(dated: boolean, manual: boolean): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: 6, irSlots: 1 } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: POOL });
  const events = dated ? [{ playerId: 'a', date: null, status: 'active' as const }] : [];
  s = { ...s, rosterEvents: events };
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  s = { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: POOL.map(entry), ...(dated ? { events } : {}) } } };
  if (!manual) return s;
  // A past day set by hand: the optimizer's order would start `a` and `b`; the user started `c` and `a`.
  const lineup = { [SEATS[0]!.key]: 'c', [SEATS[1]!.key]: 'a', [SEATS[2]!.key]: 'gk' };
  for (const team of ['me', 'opponent'] as const) s = reducer(s, { type: 'matchupSetOverride', team, date: D1, override: { start: [], sit: [], lineup } });
  return s;
}
function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
  return box as HarnessBox;
}
const dir = new Map(players.map((p) => [p.id, p]));
/** A past day as the planner calculates it: who was on the team, who was seated. */
const pastDay = (s: AppState, side: Side) => {
  const model = buildTeamModel({ state: s, resolve: (id: string) => dir.get(id) } as unknown as AppCtx, side);
  const day = teamDay(D1, model.input, SEATS, schedule);
  return { members: day.members.map((p) => p.id).sort(), lineup: day.result.lineup, source: day.source };
};
const show = (side: Side, stage: 'Rosters' | 'Lineups') => {
  fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: side === 'me' ? 'My Team' : 'Opponent' }));
  fireEvent.click(screen.getByRole('button', { name: stage }));
};
const type = (placeholder: string, name: string) => {
  const input = screen.getByPlaceholderText(placeholder);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
};
const add = (side: Side, name: string) => {
  show(side, 'Rosters');
  if (!screen.queryByRole('tab', { name: 'Search Players' })) fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Search Players' }));
  type('Add a player by name…', name);
};
const drop = (side: Side, name: string) => {
  show(side, 'Rosters');
  fireEvent.click(within([...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!).getByRole('button', { name: 'Drop' }));
};

const CASES = (['me', 'opponent'] as const).flatMap((side) => [false, true].flatMap((dated) => [false, true].map((manual) => ({ side, dated, manual, name: `${side}, ${dated ? 'with' : 'without'} earlier dated changes, ${manual ? 'manual' : 'optimizer'} past lineup` }))));

describe.each(CASES)('$name', ({ side, dated, manual }) => {
  const start = () => {
    const box = mount(world(dated, manual));
    const before = pastDay(box.state, side);
    expect(before.source).toBe(manual ? 'matchup' : 'automatic');
    expect(before.members).toEqual(['a', 'b', 'c', 'gk']);
    return { box, before };
  };
  it('adding a player leaves the past day as it was', () => {
    const { box, before } = start();
    add(side, 'Dmitri Dale');
    expect(pastDay(box.state, side)).toEqual(before);
  });
  it('adding from Lineups leaves the past day as it was', () => {
    const { box, before } = start();
    show(side, 'Lineups');
    type('Find a player to add…', 'Dmitri Dale');
    expect(pastDay(box.state, side)).toEqual(before);
  });
  it.each(['Aaron Able', 'Carl Cole', 'Gus Keeper'])('dropping %s keeps him on the past day, in the same seats', (name) => {
    const { box, before } = start();
    drop(side, name);
    expect(pastDay(box.state, side)).toEqual(before);
  });
  it('a guided drop-and-add leaves the past day as it was', () => {
    const box = mount({ ...world(dated, manual), league: { ...league, rosterSize: 4, irSlots: 1 } });
    const before = pastDay(box.state, side);
    add(side, 'Dmitri Dale');
    fireEvent.click(within(screen.getByText('Aaron Able', { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
    expect(pastDay(box.state, side)).toEqual(before);
  });
});
