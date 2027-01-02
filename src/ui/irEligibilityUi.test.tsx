// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';
import type { Player } from '../domain/types.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { GuidedAdd } from './GuidedAdd.tsx';
import { MatchupView } from './Matchup.tsx';
import { selectTeam } from './teamsTestUtil.ts';
import { TeamsView } from './Teams.tsx';
import { PlayerCardHost } from './PlayerCard.tsx';
import { RosterView } from './Roster.tsx';
import { answer, Host, league, settle, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// The rule itself is the planner's (injuryIrEligibility.test.ts); here, only that the row offers Move to IR to exactly the players who qualify.
const seeded = (): AppState => reducer({ ...initialState(), league: { ...league, irSlots: 2 } }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'gk'] });
function offered(espn: Record<string, string>, overrides: Record<string, string> = {}) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={espn} initial={{ ...seeded(), injuryOverrides: overrides }} box={box}><RosterView /><PlayerCardHost /></Host>);
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!;
  return (name: string) => !!within(row(name)).queryByRole('button', { name: 'Move to IR' });
}

describe('Move to IR is offered only with an explicit injury designation', () => {
  it('ESPN statuses: Out and NHL injured reserve qualify; healthy, Day-to-day, Suspended and unknown do not', () => {
    const has = offered({ a: 'OUT', b: 'DAY_TO_DAY', c: 'SOMETHING_NEW', gk: 'INJURY_RESERVE' });
    expect([has('Aaron Able'), has('Bruno Baker'), has('Carl Cole'), has('Gus Keeper')]).toEqual([true, false, false, true]);
  });
  it('a Suspended player is not offered Move to IR, whether ESPN reports it', () => {
    expect(offered({ a: 'SUSPENSION' })('Aaron Able')).toBe(false);
  });
  it('a Suspended player is not offered Move to IR, whether the user sets it', () => {
    expect(offered({}, { a: 'SUSPENSION' })('Aaron Able')).toBe(false);
  });
  it('a manual status counts like ESPN’s: Healthy removes the offer, a qualifying one adds it', () => {
    const has = offered({ a: 'OUT' }, { a: 'ACTIVE', b: 'OUT' });
    expect([has('Aaron Able'), has('Bruno Baker'), has('Carl Cole')]).toEqual([false, true, false]);
  });
});

// A player rostered as `espn-<id>` whose manual status is saved under `nhl-<id>` (2027-01-02): Move to IR was offered and confirmed, and nothing happened.
describe('a Suspended player with two ids and a manual Out moves to IR from every roster', () => {
  const NIK = { id: 'espn-77', name: 'Nik Twoid', team: 'AAA', positions: ['C'], eligibilitySource: 'espn', nhlId: 900, espnId: 77 } as Player;
  const on = [{ playerId: 'a', onIr: false }, { playerId: NIK.id, onIr: false }];
  const world = (over: Partial<AppState> = {}): AppState => {
    const s = initialState();
    return { ...s, league: { ...league, rosterSize: 4, irSlots: 1 }, injuryOverrides: { 'nhl-900': 'OUT' }, roster: on, opponents: [{ id: 't', name: 'Rivals', roster: on }], matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster: on } }, ...over };
  };
  const mount = (view: React.ReactNode, initial = world()) => {
    const box: Partial<HarnessBox> = {};
    window.scrollTo = vi.fn() as never;
    sessionStorage.clear();
    render(<Host current espn={{ [NIK.id]: 'SUSPENSION' }} extra={[NIK]} initial={initial} box={box}>{view}</Host>);
    return box as HarnessBox;
  };
  const rowOf = () => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(NIK.name))!;
  const move = () => fireEvent.click(within(rowOf()).getByRole('button', { name: 'Move to IR' }));
  const ir = (roster: AppState['roster'] | undefined, events: AppState['rosterEvents'] | undefined) => entriesOn(roster ?? [], events ?? [], easternToday()).filter((e) => e.onIr).map((e) => e.playerId);

  it('My Team: asks, Cancel changes nothing, Confirm moves the player', () => {
    const box = mount(<RosterView />);
    const before = box.state;
    move();
    expect(screen.getByText(/^Move Nik Twoid to IR on /)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(box.state).toBe(before);
    move();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(ir(box.state.roster, box.state.rosterEvents)).toEqual([NIK.id]);
  });
  it('an Opponent Team', () => {
    const box = mount(<TeamsView />);
    selectTeam('Rivals');
    move();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(ir(box.state.opponents[0]!.roster, [])).toEqual([NIK.id]);
    expect(ir(box.state.roster, box.state.rosterEvents)).toEqual([]);
  });
  it.each(['me', 'opponent'] as const)('Matchup Planner: %s', (side) => {
    const box = mount(<MatchupView onGoSettings={() => {}} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: side === 'me' ? 'My Team' : 'Opponent' }));
    move();
    const other = side === 'me' ? 'opponent' : 'me';
    expect(ir(box.state.matchup[side].roster, box.state.matchup[side].events)).toEqual([NIK.id]);
    expect(ir(box.state.matchup[other].roster, box.state.matchup[other].events)).toEqual([]);
  });
  it('the full-roster Add: the move to IR and the addition go through together', () => {
    const done = vi.fn();
    const box = mount(<GuidedAdd incomingId="x" onDone={done} onCancel={() => {}} />, world({ league: { ...league, rosterSize: 2, irSlots: 1 } }));
    fireEvent.click(within(screen.getByText(NIK.name, { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Move to IR' }));
    settle();
    answer('Confirm');
    expect(done).toHaveBeenCalled();
    expect(ir(box.state.roster, box.state.rosterEvents)).toEqual([NIK.id]);
    expect(entriesOn(box.state.roster, box.state.rosterEvents, easternToday()).map((e) => e.playerId).sort()).toEqual(['a', NIK.id, 'x']);
  });
  it('without the manual Out it is not offered on any roster', () => {
    mount(<RosterView />, world({ injuryOverrides: {} }));
    expect(within(rowOf()).queryByRole('button', { name: 'Move to IR' })).toBeNull();
  });
});
