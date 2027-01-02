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

  it('a full roster: the guided Drop-and-Add from Lineups is dated on the day being viewed (today by default)', () => {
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

/** A Lineups day with no sheet open. */
const showDay = (side: Side, date: string) => {
  tab(side, 'Lineups');
  const n = Number(date.slice(-2));
  fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.lu button')].find((b) => new RegExp(`Mar\\s*${n}(?!\\d)`).test(`${b.getAttribute('aria-label') ?? ''} ${b.textContent}`))!);
};
const addOn = (side: Side, date: string, id: string) => {
  showDay(side, date);
  type('Find a player to add…', NAME[id]!);
};
/** My Team's saved Games Optimizer lineup on both days, deliberately not the automatic one: Carl and Bruno start in that order, Aaron sits. */
const CUSTOM = { 'C#0': 'c', 'C#1': 'b', 'G#0': 'gk' };
const inheritedWorld = (size = 6, ids: string[] = POOL): AppState => {
  let s: AppState = { ...initialState(), teamName: 'Ice Hawks', league: { ...league, rosterSize: size, irSlots: 1 } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids });
  for (const date of [D1, D2]) s = reducer(s, { type: 'setManual', date, override: { start: Object.values(CUSTOM), sit: [], lineup: { ...CUSTOM } } });
  s = reducer(s, { type: 'matchupCopyMyTeam' });
  return { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, name: 'Rivals', roster: POOL.map(entry) } } };
};
const lineupOn = (s: AppState, date: string) => day(s, 'me', date).lineup;

describe('a Lineups Drop keeps an inherited Games Optimizer lineup (2027-01-02 defect)', () => {
  it('the fixture is a genuinely inherited custom lineup, different from the automatic one', () => {
    const s = inheritedWorld();
    expect(s.matchup.me.overrides).toEqual({});
    expect(lineupOn(s, D1)).toEqual(CUSTOM);
    const automatic = day({ ...s, manual: {} }, 'me', D1).lineup;
    expect(automatic).not.toEqual(CUSTOM);
  });

  it.each([
    ['today', D1, D1],
    ['a past day', D2, D1],
    ['a future day', D1, D2],
  ])('dropping a starter on %s empties only that seat, and Games Optimizer keeps its lineup', (_, now, date) => {
    today(now);
    const s = inheritedWorld();
    const box = mount(s);
    lineupsDrop('me', date, 'b');
    expect(lineupOn(box.state, date)).toEqual({ ...CUSTOM, 'C#1': null });
    if (date === D2) expect(lineupOn(box.state, D1)).toEqual(CUSTOM); // the earlier day
    else expect(lineupOn(box.state, D2)).toEqual({ ...CUSTOM, 'C#1': null }); // the later inherited day keeps the other choices too
    expect(box.state.manual).toEqual(s.manual); // so Games Optimizer can show no new warning
  });

  it('dropping a benched player changes nobody', () => {
    const box = mount(inheritedWorld());
    lineupsDrop('me', D1, 'a');
    expect(lineupOn(box.state, D1)).toEqual(CUSTOM);
    expect(box.state.matchup.me.overrides).toEqual({});
  });

  it('later automatic days are still optimized', () => {
    const s = inheritedWorld();
    const { [D2]: _gone, ...manual } = s.manual;
    const box = mount({ ...s, manual });
    lineupsDrop('me', D1, 'b');
    expect(lineupOn(box.state, D1)).toEqual({ ...CUSTOM, 'C#1': null });
    expect(box.state.matchup.me.overrides[D2]).toBeUndefined();
    expect(Object.values(lineupOn(box.state, D2)).sort()).toEqual(['a', 'c', 'gk']); // Aaron, benched by the custom lineup, is picked up by the optimizer
  });

  it('a guided Drop-and-Add on another day keeps the other choices and leaves both days’ seats as asked', () => {
    const box = mount(inheritedWorld(4));
    addOn('me', D2, 'd');
    fireEvent.click(within(screen.getByText('Bruno Baker', { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
    expect(lineupOn(box.state, D1)).toEqual(CUSTOM);
    // The incoming player takes the seat the drop opened; nobody else moves.
    expect(lineupOn(box.state, D2)).toEqual({ ...CUSTOM, 'C#1': 'd' });
  });
});

describe.each(SIDES)('%s: Lineups Add is dated on the day being viewed', (side) => {
  /** Bruno and the goalie only: one C seat is free, so an optimizer would seat a new C. */
  const thin = (): AppState => {
    const s = world();
    const roster = ['b', 'gk'].map(entry);
    return side === 'me' ? { ...s, matchup: { ...s.matchup, me: { ...s.matchup.me, roster } } } : { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, roster } } };
  };

  it.each([
    ['today', D1, D1],
    ['a past day', D2, D1],
    ['a future day', D1, D2],
  ])('added on %s: on the roster from that day, not before, and in the open seat from that day with nobody moved', (_, now, date) => {
    today(now);
    const s = thin();
    const box = mount(s);
    const before: Record<string, ReturnType<typeof day>> = { [D1]: day(box.state, side, D1), [D2]: day(box.state, side, D2) };
    addOn(side, date, 'd');
    expect(members(box.state, side, date)).toEqual(['b', 'd', 'gk']);
    const open = Object.keys(before[date]!.lineup).find((k) => before[date]!.lineup[k] === null)!;
    expect(day(box.state, side, date).lineup).toEqual({ ...before[date]!.lineup, [open]: 'd' });
    if (date === D2) expect(day(box.state, side, D1)).toEqual(before[D1]);
    else expect(day(box.state, side, D2).lineup).toEqual({ ...before[D2]!.lineup, [open]: 'd' });
    expect(box.state.matchup.me.overrides).toEqual({});
    expect(box.state.matchup.opponent.overrides).toEqual({}); // no day is saved
    const again = deserialize(serialize(box.state)).state;
    expect(day(again, side, date)).toEqual(day(box.state, side, date));
    expect(pool(again, other(side))).toEqual(pool(box.state, other(side)));
  });

  it('a later scheduled Drop stands', () => {
    const box = mount(thin());
    addOn(side, D1, 'd');
    lineupsDrop(side, D2, 'd');
    lineupsDrop(side, D1, 'd');
    addOn(side, D1, 'd');
    expect(members(box.state, side, D1)).toContain('d');
    expect(members(box.state, side, D2)).not.toContain('d');
  });

  it('after a team-wide Drop, a dated Add finds the saved matchup lineup as the user left it', () => {
    const box = mount(world());
    showDay(side, D1);
    const seat = { date: D2, player: 'a' };
    const s0 = reducer(box.state, { type: 'matchupOpponentRoster', team: side === 'me' ? 'me' : undefined, action: { type: 'addPlayers', source: 'import', ids: [] } });
    cleanup();
    const lineup = { 'C#0': seat.player, 'C#1': 'b', 'G#0': 'gk' };
    const override = { start: Object.values(lineup), sit: [], lineup };
    const seeded: AppState = side === 'me' ? { ...s0, matchup: { ...s0.matchup, me: { ...s0.matchup.me, overrides: { [D2]: override } } } } : { ...s0, matchup: { ...s0.matchup, opponent: { ...s0.matchup.opponent, overrides: { [D2]: override } } } };
    const second = mount(seeded);
    rostersDrop(side, 'a');
    addOn(side, D2, 'a');
    expect(members(second.state, side, D2)).toContain('a');
    expect(day(second.state, side, D2).lineup).toEqual(lineup);
  });

  it.each([
    ['a past day', D2, D1],
    ['a future day', D1, D2],
  ])('the guided Drop-and-Add on %s is one dated transaction; Cancel and dismiss change nothing', (_, now, date) => {
    today(now);
    const box = mount(world(4));
    addOn(side, date, 'd');
    const before = box.state.matchup;
    const drop = () => {
      fireEvent.click(within(screen.getByText('Aaron Able', { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
      settle();
    };
    drop();
    answer('Cancel');
    drop();
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(box.state.matchup).toBe(before);
    drop();
    answer('Confirm');
    expect(members(box.state, side, date)).toEqual(['b', 'c', 'd', 'gk']);
    if (date === D2) expect(members(box.state, side, D1)).toEqual(['a', 'b', 'c', 'gk']);
    else expect(members(box.state, side, D2)).toEqual(['b', 'c', 'd', 'gk']);
    expect(pool(box.state, side).events.filter((e) => e.date !== null).map((e) => `${e.playerId}:${e.date}:${e.status}`).sort()).toEqual([`a:${date}:out`, `d:${date}:active`]);
  });
});

describe('a Lineups change copies no day, so the optimizer and Games Optimizer still reach it', () => {
  const games = (s: AppState, date: string, override: Record<string, string | null>) => reducer(s, { type: 'setManual', date, override: { start: [], sit: [], lineup: override } });

  it('after an Add and a Drop on inherited days, a later Games Optimizer edit still flows into both days', () => {
    const box = mount(inheritedWorld(6, ['b', 'c', 'gk', 'a']));
    addOn('me', D1, 'd');
    lineupsDrop('me', D1, 'b');
    expect(box.state.matchup.me.overrides).toEqual({});
    const swapped = games(games(box.state, D1, { 'C#0': 'b', 'C#1': 'a', 'G#0': 'gk' }), D2, { 'C#0': 'a', 'C#1': null, 'G#0': 'gk' });
    expect(lineupOn(swapped, D1)).toEqual({ 'C#0': 'd', 'C#1': 'a', 'G#0': 'gk' }); // Bruno's new seat is the one left open, and the added player takes it
    expect(lineupOn(swapped, D2)).toEqual({ 'C#0': 'a', 'C#1': 'd', 'G#0': 'gk' });
  });

  it('a player added where every seat is taken displaces nobody', () => {
    const s = inheritedWorld();
    const box = mount(s);
    addOn('me', D1, 'd');
    for (const d of [D1, D2]) expect(lineupOn(box.state, d)).toEqual(CUSTOM);
    expect(members(box.state, 'me', D2)).toContain('d');
  });

  it('a dropped player’s seat is empty on that day only, on automatic days, and stays so after a reload and a scenario reopen', () => {
    const box = mount(world());
    const before = day(box.state, 'me', D1).lineup;
    const seat = Object.keys(before).find((k) => before[k] === 'a')!;
    lineupsDrop('me', D1, 'a');
    expect(box.state.matchup.me.overrides).toEqual({});
    let s = reducer(box.state, { type: 'matchupScenarioSaveNew', id: 's1', name: 'Dated', savedAt: '2027-03-01T00:00:00Z' });
    s = reducer(deserialize(serialize(s)).state, { type: 'matchupScenarioOpen', id: 's1' });
    for (const state of [box.state, s]) {
      expect(day(state, 'me', D1).lineup).toEqual({ ...before, [seat]: null });
      expect(Object.values(day(state, 'me', D2).lineup).filter(Boolean).sort()).toEqual(['b', 'c', 'gk']); // refilled as usual
    }
  });

  it('a lineup the user edits afterwards is theirs: filling the emptied seat, or sitting the added player, sticks', () => {
    const box = mount(world());
    lineupsDrop('me', D1, 'a');
    const edited = reducer(box.state, { type: 'matchupSetOverride', team: 'me', date: D1, override: { start: [], sit: [], lineup: { 'C#0': 'c', 'C#1': 'b', 'G#0': null } } });
    expect(lineupOn(edited, D1)).toEqual({ 'C#0': 'c', 'C#1': 'b', 'G#0': null });
  });
});

describe.each(SIDES)('%s: Lineups Add on days that already have a saved matchup lineup', (side) => {
  type Line = Record<string, string | null>;
  const OPEN: Line = { 'C#0': 'c', 'C#1': null, 'G#0': 'gk' }; // Bruno is benched on purpose, one C seat is open
  const FULL: Line = { 'C#0': 'c', 'C#1': 'b', 'G#0': 'gk' };
  const exact = (lineup: Line) => ({ start: Object.values(lineup).filter((x): x is string => !!x), sit: [], lineup });
  /** A side with this roster and these saved matchup days; `star`: Dmitri is a ★ player the user had dropped. Games Optimizer's lineups (my team's inherited days) are `inherited`. */
  function savedWorld({ roster = ['b', 'c', 'gk'], saved = {} as Record<string, Line>, inherited = {} as Record<string, Line>, star = false, size = 6 } = {}): AppState {
    let s = world(size);
    for (const [date, lineup] of Object.entries(inherited)) s = reducer(s, { type: 'setManual', date, override: exact(lineup) });
    const team = {
      roster: [...roster.map(entry), ...(star ? [{ playerId: 'd', onIr: false, preferred: true }] : [])],
      events: star ? [{ playerId: 'd', date: null, status: 'out' as const }] : [],
      overrides: Object.fromEntries(Object.entries(saved).map(([d, l]) => [d, exact(l)])),
    };
    return side === 'me' ? { ...s, matchup: { ...s.matchup, me: { ...s.matchup.me, ...team } } } : { ...s, matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, ...team } } };
  }
  const shown = (s: AppState, date: string) => day(s, side, date).lineup;
  const savedDays = (s: AppState) => Object.keys(s.matchup[side].overrides).sort();
  const guidedDrop = (name: string) => {
    fireEvent.click(within(screen.getByText(name, { selector: '.guided-name' }).closest('li') as HTMLElement).getByRole('button', { name: 'Drop' }));
    settle();
    answer('Confirm');
  };

  it.each([['unstarred', false], ['★ starred', true]])('an %s player takes the open seat on the day and later saved days; nothing else moves and no day is added', (_, star) => {
    const box = mount(savedWorld({ saved: { [D1]: OPEN, [D2]: OPEN }, star }));
    addOn(side, D1, 'd');
    for (const d of [D1, D2]) expect(shown(box.state, d)).toEqual({ ...OPEN, 'C#1': 'd' });
    expect(savedDays(box.state)).toEqual([D1, D2]);
  });

  it('earlier days are untouched', () => {
    const box = mount(savedWorld({ saved: { [D1]: OPEN, [D2]: OPEN } }));
    addOn(side, D2, 'd');
    expect(shown(box.state, D1)).toEqual(OPEN);
    expect(shown(box.state, D2)).toEqual({ ...OPEN, 'C#1': 'd' });
  });

  it.each([['unstarred', false], ['★ starred', true]])('with no open seat an %s player joins the roster and the saved lineups are unchanged', (_, star) => {
    const box = mount(savedWorld({ saved: { [D1]: FULL, [D2]: FULL }, star }));
    addOn(side, D1, 'd');
    for (const d of [D1, D2]) expect(shown(box.state, d)).toEqual(FULL);
    expect(members(box.state, side, D2)).toContain('d');
  });

  it.each([['unstarred', false], ['★ starred', true]])('a later day without a saved lineup gives an %s player its open seat too, and stays unsaved', (_, star) => {
    const box = mount(savedWorld({ roster: ['c', 'gk'], saved: { [D1]: OPEN }, star }));
    addOn(side, D1, 'd');
    expect(Object.values(shown(box.state, D2)).sort()).toEqual(['c', 'd', 'gk']);
    expect(savedDays(box.state)).toEqual([D1]);
  });

  it('a player benched again by hand after the Add stays benched', () => {
    const box = mount(savedWorld({ saved: { [D1]: OPEN }, star: true }));
    addOn(side, D1, 'd');
    const edited = reducer(box.state, { type: 'matchupSetOverride', team: side, date: D1, override: exact(OPEN) });
    expect(shown(edited, D1)).toEqual(OPEN);
    expect(members(edited, side, D1)).toContain('d');
  });

  it.each([['saved', 'saved'], ['inherited', 'inherited']] as const)('a guided Drop-and-Add on %s days gives the incoming player the opened seat from that day only', (_, kind) => {
    if (side === 'opponent' && kind === 'inherited') return; // only my team inherits Games Optimizer's lineups
    const lines = { [D1]: FULL, [D2]: FULL };
    const box = mount(savedWorld({ [kind]: lines, size: 3 }));
    addOn(side, D2, 'd');
    guidedDrop('Bruno Baker');
    expect(shown(box.state, D1)).toEqual(FULL);
    expect(shown(box.state, D2)).toEqual({ ...FULL, 'C#1': 'd' });
    expect(savedDays(box.state)).toEqual(kind === 'saved' ? [D1, D2] : []);
  });

  it.each([['unstarred', false], ['★ starred', true]])('an %s player takes the open seat of an inherited day and of a saved later day', (_, star) => {
    if (side === 'opponent') return;
    const box = mount(savedWorld({ inherited: { [D1]: OPEN }, saved: { [D2]: OPEN }, star }));
    addOn(side, D1, 'd');
    for (const d of [D1, D2]) expect(shown(box.state, d)).toEqual({ ...OPEN, 'C#1': 'd' });
    expect(savedDays(box.state)).toEqual([D2]);
  });
});
