// @vitest-environment jsdom
/**
 * Matchup Planner roster transactions (owner request 2027-01-02): the Lineups tab's Drop is dated at the day being viewed; the Rosters tab's Add and Drop apply to every date of the matchup. Both
 * Drops ask first. Past days are read through the planner's own day model (`buildTeamModel` + `teamDay`), which is what lineups, totals and production are calculated from.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { teamDay } from '../domain/matchupLineup.ts';
import { expandSeats } from '../domain/optimizer.ts';
import { statusOn } from '../domain/rosterTimeline.ts';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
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

/** "Today" is D1 or D2, so the other day of the period is ahead or already played. */
const today = (d: string) => vi.setSystemTime(new Date(`${d}T17:00:00Z`));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  today(D1);
  window.scrollTo = vi.fn() as never;
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Side = 'me' | 'opponent';
const SIDES: Side[] = ['me', 'opponent'];
const SEATS = expandSeats(league.slots);
const entry = (playerId: string) => ({ playerId, onIr: false });
const POOL = ['a', 'b', 'c', 'gk']; // two C seats for three C: one of them sits
const NAME: Record<string, string> = Object.fromEntries(players.map((p) => [p.id, p.name]));

function world(size = 6): AppState {
  let s: AppState = { ...initialState(), teamName: 'Ice Hawks', league: { ...league, rosterSize: size, irSlots: 1 } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: POOL });
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  return { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, name: 'Rivals', roster: POOL.map(entry) } } };
}
function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} /></Host>);
  return box as HarnessBox;
}
const dir = new Map(players.map((p) => [p.id, p]));
const pool = (s: AppState, side: Side) => (side === 'me' ? { roster: s.matchup.me.roster!, events: s.matchup.me.events ?? [] } : { roster: s.matchup.opponent.roster, events: s.matchup.opponent.events ?? [] });
const day = (s: AppState, side: Side, date: string) => {
  const model = buildTeamModel({ state: s, resolve: (id: string) => dir.get(id) } as unknown as AppCtx, side);
  const d = teamDay(date, model.input, SEATS, schedule);
  return { members: d.members.map((p) => p.id).sort(), lineup: Object.fromEntries(d.result.seats.map((x) => [x.seat.key, x.playerId ?? null])) };
};
const members = (s: AppState, side: Side, date: string) => day(s, side, date).members;
const other = (side: Side): Side => (side === 'me' ? 'opponent' : 'me');

const tab = (side: Side, stage: 'Rosters' | 'Lineups') => {
  fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: side === 'me' ? 'Ice Hawks' : 'Rivals' }));
  fireEvent.click(screen.getByRole('button', { name: stage }));
};
const type = (placeholder: string, name: string) => {
  const input = screen.getByPlaceholderText(placeholder);
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: 'Enter' });
};
const rostersAdd = (side: Side, id: string) => {
  tab(side, 'Rosters');
  if (!screen.queryByRole('tab', { name: 'Search Players' })) fireEvent.click(screen.getByRole('button', { name: 'Add Players' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Search Players' }));
  type('Add a player by name…', NAME[id]!);
};
const lineupsAdd = (side: Side, id: string) => {
  tab(side, 'Lineups');
  type('Find a player to add…', NAME[id]!);
};
const row = (id: string) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(NAME[id]!))!;
const askRostersDrop = (side: Side, id: string) => {
  tab(side, 'Rosters');
  fireEvent.click(within(row(id)).getByRole('button', { name: 'Drop' }));
  return screen.getByRole('region', { name: `Confirm: Drop ${NAME[id]}` });
};
const press = (region: HTMLElement, name: 'Confirm' | 'Cancel') => fireEvent.click(within(region).getByRole('button', { name }));
const rostersDrop = (side: Side, id: string) => press(askRostersDrop(side, id), 'Confirm');
/** Shows the Lineups day `date` and opens the player's sheet. */
const openSheet = (side: Side, date: string, id: string) => {
  tab(side, 'Lineups');
  const n = Number(date.slice(-2));
  const dayButton = [...document.querySelectorAll<HTMLButtonElement>('.lu button')].find((b) => new RegExp(`Mar\\s*${n}(?!\\d)`).test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`))!;
  fireEvent.click(dayButton);
  const opener = [...document.querySelectorAll<HTMLButtonElement>('.lu-list button')].find((b) => `${b.getAttribute('aria-label') ?? ''} ${b.textContent}`.includes(NAME[id]!))!;
  fireEvent.click(opener);
  return screen.getByRole('dialog', { name: `${NAME[id]}: details and replacements` });
};
const askLineupsDrop = (side: Side, date: string, id: string) => {
  fireEvent.click(within(openSheet(side, date, id)).getByRole('button', { name: 'Drop' }));
  return screen.getByRole('region', { name: `Confirm: Drop ${NAME[id]}` });
};
const lineupsDrop = (side: Side, date: string, id: string) => press(askLineupsDrop(side, date, id), 'Confirm');

describe.each(SIDES)('%s: Lineups Drop (dated at the day being viewed)', (side) => {
  const teamName = side === 'me' ? 'Ice Hawks' : 'Rivals';

  it('asks first, naming the player, the team and the date; Cancel and closing the sheet change nothing', () => {
    today(D2);
    const box = mount(world());
    tab(side, 'Lineups');
    const before = box.state.matchup;
    const region = askLineupsDrop(side, D2, 'a');
    expect(region.textContent).toContain(`Drop Aaron Able from ${teamName}?`);
    expect(region.textContent).toMatch(/Effective Tue,? .*2\. Earlier days keep this player\./);
    expect(box.state.matchup).toBe(before);
    press(region, 'Cancel');
    expect(screen.queryByRole('region', { name: /^Confirm:/ })).toBeNull();
    expect(box.state.matchup).toBe(before);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Drop' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box.state.matchup).toBe(before);
  });

  it('a Drop on a later day keeps every earlier day exactly as it was, and only this side changes', () => {
    const box = mount(world());
    const first = day(box.state, side, D1);
    const theirs = pool(box.state, other(side));
    lineupsDrop(side, D2, 'a');
    expect(day(box.state, side, D1)).toEqual(first);
    expect(members(box.state, side, D2)).toEqual(['b', 'c', 'gk']);
    expect(pool(box.state, side).roster.map((e) => e.playerId)).toContain('a'); // a dated change, never a deletion
    expect(pool(box.state, other(side))).toEqual(theirs);
    expect(box.state.roster.map((e) => e.playerId)).toEqual(POOL); // the saved My Team
  });

  it('a Drop today takes effect today; the vacated seat is left empty and nobody is moved into it', () => {
    const box = mount(world());
    const before = day(box.state, side, D1).lineup;
    const seat = Object.keys(before).find((k) => before[k] === 'a')!;
    expect(seat).toBeTruthy();
    lineupsDrop(side, D1, 'a');
    expect(day(box.state, side, D1).lineup).toEqual({ ...before, [seat]: null });
    expect(members(box.state, side, D2)).toEqual(['b', 'c', 'gk']);
  });

  it('a Drop on a day already played keeps the earlier day, with its lineup', () => {
    today(D2);
    const s = world();
    const box = mount(s);
    const first = day(box.state, side, D1);
    lineupsDrop(side, D2, 'a');
    expect(day(box.state, side, D1)).toEqual(first);
    expect(members(box.state, side, D2)).toEqual(['b', 'c', 'gk']);
  });

  it('a later scheduled change stays: drop from D1, the scheduled re-add on D2 still stands', () => {
    const s = world();
    const events = [{ playerId: 'a', date: null, status: 'out' as const }, { playerId: 'a', date: D1, status: 'active' as const }, { playerId: 'a', date: D2, status: 'active' as const }];
    const withLater: AppState = side === 'me' ? { ...s, matchup: { ...s.matchup, me: { ...s.matchup.me, events } } } : { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, events } } };
    const box = mount(withLater);
    lineupsDrop(side, D1, 'a');
    expect(members(box.state, side, D1)).toEqual(['b', 'c', 'gk']);
    expect(members(box.state, side, D2)).toEqual(['a', 'b', 'c', 'gk']);
    expect(pool(box.state, side).events).toEqual(expect.arrayContaining([expect.objectContaining({ playerId: 'a', date: D2, status: 'active' })]));
  });

  it('Lineups Add and then Lineups Drop: added from D1, dropped from D2; the same day twice leaves one effective state', () => {
    const box = mount(world());
    lineupsAdd(side, 'd');
    lineupsDrop(side, D2, 'd');
    expect(members(box.state, side, D1)).toContain('d');
    expect(members(box.state, side, D2)).not.toContain('d');
    lineupsDrop(side, D1, 'd');
    expect(members(box.state, side, D1)).not.toContain('d');
    expect(members(box.state, side, D2)).not.toContain('d');
    // Added again today: the later change wins on that date (the established same-date rule).
    lineupsAdd(side, 'd');
    expect(statusOn(pool(box.state, side).events, pool(box.state, side).roster.find((e) => e.playerId === 'd'), 'd', D1)).toBe('active');
  });
});

describe.each(SIDES)('%s: Rosters Add and Drop (every date of the matchup)', (side) => {
  const teamName = side === 'me' ? 'Ice Hawks' : 'Rivals';

  it('Drop asks first with the Teams question; Cancel changes nothing', () => {
    const box = mount(world());
    tab(side, 'Rosters');
    const before = box.state.matchup;
    const region = askRostersDrop(side, 'a');
    expect(region.querySelector('.card-review-title')!.textContent).toBe(`Drop Aaron Able from ${teamName}?`);
    expect(box.state.matchup).toBe(before);
    press(region, 'Cancel');
    expect(box.state.matchup).toBe(before);
    expect(screen.queryByRole('region', { name: /^Confirm:/ })).toBeNull();
  });

  it('Confirm removes the player from every date, played days included, after dated changes too; others’ dated changes are kept', () => {
    today(D2);
    const box = mount(world());
    lineupsDrop(side, D2, 'b'); // an unrelated dated change
    lineupsDrop(side, D2, 'a');
    expect(members(box.state, side, D1)).toContain('a');
    today(D1); // a is on today's roster again, so the Rosters tab lists him
    cleanup();
    const again = mount(box.state);
    rostersDrop(side, 'a');
    for (const d of [D1, D2]) expect(members(again.state, side, d)).not.toContain('a');
    expect(pool(again.state, side).roster.map((e) => e.playerId)).not.toContain('a');
    expect(pool(again.state, side).events.some((e) => e.playerId === 'a')).toBe(false);
    expect(members(again.state, side, D1)).toContain('b');
    expect(members(again.state, side, D2)).not.toContain('b');
  });

  it('Add puts the player on every date, also after a dated Drop of them', () => {
    today(D2);
    const box = mount(world());
    rostersAdd(side, 'd');
    for (const d of [D1, D2]) expect(members(box.state, side, d)).toContain('d');
    expect(pool(box.state, side).events.some((e) => e.playerId === 'd')).toBe(false);
    lineupsDrop(side, D2, 'd');
    expect(members(box.state, side, D2)).not.toContain('d');
    rostersAdd(side, 'd');
    for (const d of [D1, D2]) expect(members(box.state, side, d)).toContain('d');
    expect(pool(box.state, side).roster.filter((e) => e.playerId === 'd')).toHaveLength(1);
  });

  it('a dated Drop after a team-wide Add changes membership from its date only', () => {
    const box = mount(world());
    rostersAdd(side, 'd');
    lineupsDrop(side, D2, 'd');
    expect(members(box.state, side, D1)).toContain('d');
    expect(members(box.state, side, D2)).not.toContain('d');
  });

  it('a full roster: the guided Drop-and-Add from Rosters is team-wide for both players', () => {
    today(D2);
    const box = mount(world(4));
    rostersAdd(side, 'd');
    fireEvent.click(within(screen.getByText('Aaron Able', { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
    for (const d of [D1, D2]) expect(members(box.state, side, d)).toEqual(['b', 'c', 'd', 'gk']);
  });

  it('a full roster: the guided Drop-and-Add from Lineups stays dated today', () => {
    today(D2);
    const box = mount(world(4));
    lineupsAdd(side, 'd');
    fireEvent.click(within(screen.getByText('Aaron Able', { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
    expect(members(box.state, side, D1)).toEqual(['a', 'b', 'c', 'gk']);
    expect(members(box.state, side, D2)).toEqual(['b', 'c', 'd', 'gk']);
  });
});

describe('persistence and saved scenarios', () => {
  it('a confirmed dated Drop and team-wide Add survive a reload; a cancelled Drop is not saved', () => {
    const box = mount(world());
    tab('me', 'Rosters');
    press(askRostersDrop('me', 'c'), 'Cancel');
    rostersAdd('me', 'd');
    lineupsDrop('me', D2, 'a');
    const again = deserialize(serialize(box.state)).state;
    expect(members(again, 'me', D1)).toEqual(['a', 'b', 'c', 'd', 'gk']);
    expect(members(again, 'me', D2)).toEqual(['b', 'c', 'd', 'gk']);
  });

  it('each saved scenario keeps its own roster timeline', () => {
    const box = mount(world());
    lineupsDrop('opponent', D2, 'a');
    let s = reducer(box.state, { type: 'matchupScenarioSaveNew', id: 's1', name: 'Dated', savedAt: '2027-03-01T00:00:00Z' });
    s = reducer(s, { type: 'matchupScenarioSaveNew', id: 's2', name: 'Wide', savedAt: '2027-03-01T00:00:00Z' });
    cleanup();
    const second = mount(s);
    rostersDrop('opponent', 'b');
    const edited = reducer(second.state, { type: 'matchupScenarioSave', savedAt: '2027-03-01T01:00:00Z' });
    const dated = reducer(edited, { type: 'matchupScenarioOpen', id: 's1' });
    expect(members(dated, 'opponent', D1)).toEqual(['a', 'b', 'c', 'gk']);
    expect(members(dated, 'opponent', D2)).toEqual(['b', 'c', 'gk']);
    const wide = reducer(dated, { type: 'matchupScenarioOpen', id: 's2' });
    expect(members(wide, 'opponent', D1)).toEqual(['a', 'c', 'gk']);
    expect(members(wide, 'opponent', D2)).toEqual(['c', 'gk']);
  });
});
