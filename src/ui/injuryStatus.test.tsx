// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expandSeats } from '../domain/optimizer.ts';
import { teamDays } from '../domain/matchupLineup.ts';
import { reducer, type AppState } from '../state/appState.ts';
import { useApp } from './context.ts';
import { buildTeamModel } from './matchupScope.ts';
import { PlayerCardHost } from './PlayerCard.tsx';
import { MatchupView } from './Matchup.tsx';
import { RosterView } from './Roster.tsx';
import { OpponentTeamsView } from './Teams.tsx';
import { Host, D1, league, schedule, seeded, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

/** Nothing on the card says where an injury status came from or that the user changed it. */
const SOURCE_TEXT = /ESPN|Set by you|set by you|From |manual|No injury reported/i;
afterEach(cleanup);

/** ESPN reports Aaron Able (a, on My Team) OUT and Xavier Xu (x, on Opponent Team t1) day-to-day. */
const ESPN = { a: 'OUT', x: 'DAY_TO_DAY' };
function world(): AppState {
  let s = seeded();
  s = reducer(s, { type: 'opponentCreate', id: 't1', name: 'Rivals' });
  return reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
}
const badges = () => [...document.querySelectorAll('.rrow')].map((r) => [r.querySelector('.name-link')?.textContent, r.querySelector('.inj-badge')?.textContent ?? null]);
const openCard = (name: string) => {
  fireEvent.click(screen.getAllByRole('button', { name }).find((b) => b.classList.contains('name-link'))!);
  return screen.getByRole('dialog', { name });
};
function mountRoster(extra: Record<string, string> = ESPN) {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={world()} box={box} espn={extra}><RosterView /><PlayerCardHost /></Host>);
  return box as HarnessBox;
}

/** The compact injury chip in the card header, its menu opened, and the menu. */
const chipOf = (card: HTMLElement) => within(card).getByRole('button', { name: /^Injury status:/ });
const menuOf = (card: HTMLElement) => {
  const chip = chipOf(card);
  if (chip.getAttribute('aria-expanded') !== 'true') fireEvent.click(chip);
  return within(card).getByRole('menu', { name: 'Injury status' });
};
const pick = (card: HTMLElement, label: string) => fireEvent.click(within(menuOf(card)).getByRole('menuitemradio', { name: label }));
const checked = (card: HTMLElement) => within(menuOf(card)).getAllByRole('menuitemradio').filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent);

describe('the Player Card is the one injury editor (a compact chip and menu)', () => {
  it('is a small chip in the header line, with no persistent explanatory text and no extra section', () => {
    mountRoster();
    const card = openCard('Aaron Able');
    const chip = chipOf(card);
    expect(chip.textContent).toBe('Out');
    expect(card.querySelector('.card-sub')!.contains(chip)).toBe(true); // in the existing header line
    expect(card.querySelector('.card-injury')).toBeNull(); // no separate injury section
    expect(card.textContent).not.toMatch(SOURCE_TEXT); // explanations live inside the menu only
    expect(card.querySelector('[role="menu"]')).toBeNull();
  });
  it('a healthy player shows a quiet “Healthy” chip, not an empty area', () => {
    mountRoster();
    const card = openCard('Bruno Baker');
    expect(chipOf(card).textContent).toBe('Healthy');
    expect(card.querySelector('.card-injury')).toBeNull();
    expect(card.textContent).not.toMatch(SOURCE_TEXT);
    expect(menuOf(card).textContent).not.toMatch(SOURCE_TEXT); // opening the menu adds no source text for a healthy player either
  });
  it('the menu shows the status with no source text, and a change is a manual status that persists in the saved state', () => {
    const box = mountRoster();
    const card = openCard('Aaron Able');
    expect(checked(card)).toEqual(['Out']);
    expect(within(card).getByRole('menu').textContent).not.toMatch(SOURCE_TEXT);
    expect(within(card).queryByRole('menuitem', { name: 'Reset' })).toBeNull(); // nothing to reset while no manual status is set
    pick(card, 'Healthy');
    expect(box.state.injuryOverrides).toEqual({ 'nhl-1': 'ACTIVE' });
    expect(within(card).queryByRole('menu')).toBeNull(); // picking closes the menu
    expect(chipOf(card).textContent).toBe('Healthy'); // no marker for a status set by the user
    expect(card.textContent).not.toMatch(SOURCE_TEXT);
    expect(menuOf(card).textContent).not.toMatch(SOURCE_TEXT);
  });
  it('“Reset” clears the manual status and returns to ESPN’s reported one, with no source text', () => {
    const box = mountRoster();
    const card = openCard('Aaron Able');
    pick(card, 'Healthy');
    fireEvent.click(within(menuOf(card)).getByRole('menuitem', { name: 'Reset' }));
    expect(box.state.injuryOverrides).toEqual({});
    expect(chipOf(card).textContent).toBe('Out');
    expect(menuOf(card).textContent).not.toMatch(SOURCE_TEXT);
  });
  it('a player ESPN reports healthy can be marked injured by hand and restored', () => {
    const box = mountRoster({});
    const card = openCard('Bruno Baker');
    expect(menuOf(card).textContent).not.toMatch(SOURCE_TEXT);
    pick(card, 'Out');
    expect(box.state.injuryOverrides).toEqual({ 'nhl-2': 'OUT' });
    expect(menuOf(card).textContent).not.toMatch(SOURCE_TEXT); // manually injured over ESPN's healthy: still no source text
    expect(card.textContent).not.toMatch(SOURCE_TEXT);
    fireEvent.click(within(menuOf(card)).getByRole('menuitem', { name: 'Reset' }));
    expect(box.state.injuryOverrides).toEqual({});
  });
  it('Escape closes the menu first and the card second; an outside click closes the menu', () => {
    mountRoster();
    const card = openCard('Aaron Able');
    menuOf(card);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(within(card).queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Aaron Able' })).toBeTruthy();
    menuOf(card);
    fireEvent.mouseDown(card.querySelector('.card-metrics') ?? card);
    expect(within(card).queryByRole('menu')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Aaron Able' })).toBeNull();
  });
  it('changing injury status never moves anyone to IR or touches a roster', () => {
    const box = mountRoster();
    const rosters = () => JSON.stringify({ roster: box.state.roster, opponents: box.state.opponents, matchup: box.state.matchup, manual: box.state.manual });
    const before = rosters();
    const card = openCard('Aaron Able');
    for (const v of ['NHL injured reserve', 'Suspended', 'Healthy', 'Out']) pick(card, v);
    expect(rosters()).toBe(before);
    expect(box.state.roster.every((e) => !e.onIr)).toBe(true);
  });
});

describe('the same effective status shows everywhere the player is listed', () => {
  it('My Team rows carry the badge, and a manual change shows at once', () => {
    mountRoster();
    expect(badges().find((r) => r[0] === 'Aaron Able')![1]).toBe('Out');
    expect(badges().find((r) => r[0] === 'Bruno Baker')![1]).toBeNull();
    const card = openCard('Aaron Able');
    pick(card, 'Day-to-day');
    expect(badges().find((r) => r[0] === 'Aaron Able')![1]).toBe('DTD');
  });
  it('an Opponent Team’s rows show the same effective status, and the card edited from there changes it for every view', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={world()} box={box} espn={ESPN}><OpponentTeamsView /><PlayerCardHost /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Rivals, 2 players' })); // the page opens on the overview of all teams (2026-12-17)
    expect(badges().find((r) => r[0] === 'Xavier Xu')![1]).toBe('DTD');
    expect(badges().find((r) => r[0] === 'Yuri Young')![1]).toBeNull();
    const card = openCard('Xavier Xu');
    pick(card, 'Out');
    expect(badges().find((r) => r[0] === 'Xavier Xu')![1]).toBe('Out');
    expect(box.state!.opponents[0]!.roster.every((e) => !e.onIr)).toBe(true); // IR placement unchanged
  });
});

describe('roster rows: the full name on the first line, the team and then the badge on the second', () => {
  it('the name line holds only the name; the badge follows the team on the line beneath (owner request 2026-12-17)', () => {
    mountRoster();
    const row = [...document.querySelectorAll('.rrow')].find((r) => r.textContent?.includes('Aaron Able'))!;
    const line = row.querySelector('.r-name-line')!;
    expect(line.children.length).toBe(1);
    expect(line.textContent).toBe('Aaron Able');
    const meta = row.querySelector('.r-meta')!;
    expect([...meta.children].map((c) => c.className)).toEqual(['r-team', 'inj-badge']); // [team, badge]
    expect([...row.querySelectorAll('.r-name-text > *')].map((c) => c.className)).toEqual(['r-name-line', 'r-meta']);
  });
  it('a healthy player’s row has no badge element at all', () => {
    mountRoster();
    const row = [...document.querySelectorAll('.rrow')].find((r) => r.textContent?.includes('Bruno Baker'))!;
    expect(row.querySelector('.inj-badge')).toBeNull();
  });
});

describe('Matchup Planner: scenario availability', () => {
  it('lists injured players of both teams and lets the user treat them as available in this matchup only', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box} espn={{ a: 'OUT', x: 'OUT', y: 'DAY_TO_DAY' }}><MatchupView onGoSettings={vi.fn()} onGoRoster={vi.fn()} onGoLineup={vi.fn()} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Daily Lineup' }));
    const panel = screen.getByRole('region', { name: 'Injured players in this matchup' });
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(2); // Aaron (mine) and Xavier (opponent); day-to-day Yuri is not out
    const before = JSON.stringify({ o: box.state!.injuryOverrides, r: box.state!.roster, opp: box.state!.opponents, ir: box.state!.matchup.opponent.roster });
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Aaron Able/ }));
    expect(box.state!.matchup.me.available).toEqual(['a']);
    expect(box.state!.matchup.opponent.available).toBeUndefined();
    expect(JSON.stringify({ o: box.state!.injuryOverrides, r: box.state!.roster, opp: box.state!.opponents, ir: box.state!.matchup.opponent.roster })).toBe(before);
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Aaron Able/ }));
    expect(box.state!.matchup.me.available).toBeUndefined();
  });
  it('the planner’s lineup uses an injured player when the scenario says available, while Games Optimizer’s default still leaves him out', () => {
    const seats = expandSeats(league.slots);
    // Aaron is a ★ so he would play whenever he is allowed to; ESPN says he is out.
    const initial = seeded((st) => reducer(st, { type: 'updateEntry', id: 'a', patch: { preferred: true } }));
    const box: Partial<HarnessBox> = {};
    const seen: { go?: boolean; planner?: boolean; plannerAvailable?: boolean; state?: AppState } = {};
    const Probe = () => {
      const root = useApp();
      const seated = (m: ReturnType<typeof buildTeamModel>) => teamDays([D1], m.input, seats, schedule)[0]!.result.seats.map((x) => x.playerId);
      seen.go = root.days.get(D1)!.seats.some((x) => x.playerId === 'a');
      seen.planner = seated(buildTeamModel(root, 'me')).includes('a');
      seen.state = root.state;
      return null;
    };
    render(<Host initial={initial} box={box} espn={{ a: 'OUT' }}><Probe /></Host>);
    expect(seen.go).toBe(false); // Games Optimizer: injured, so out of the default lineup
    expect(seen.planner).toBe(false); // the planner starts from the same default
    act(() => box.dispatch!({ type: 'matchupSetAvailable', team: 'me', playerId: 'a', available: true }));
    expect(seen.planner).toBe(true); // this scenario expects him back
    expect(seen.go).toBe(false); // ...without changing the persistent default
    expect(seen.state!.injuryOverrides).toEqual({});
    expect(seen.state!.roster.find((e) => e.playerId === 'a')!.onIr).toBe(false);
  });
  it('a scenario can also be undone: unchecking returns the planner to the injury default', () => {
    const seats = expandSeats(league.slots);
    const initial = seeded((st) => reducer(reducer(st, { type: 'updateEntry', id: 'a', patch: { preferred: true } }), { type: 'matchupSetAvailable', team: 'me', playerId: 'a', available: true }));
    const box: Partial<HarnessBox> = {};
    let planner = false;
    const Probe = () => {
      const root = useApp();
      planner = teamDays([D1], buildTeamModel(root, 'me').input, seats, schedule)[0]!.result.seats.some((x) => x.playerId === 'a');
      return null;
    };
    render(<Host initial={initial} box={box} espn={{ a: 'OUT' }}><Probe /></Host>);
    expect(planner).toBe(true);
    act(() => box.dispatch!({ type: 'matchupSetAvailable', team: 'me', playerId: 'a', available: false }));
    expect(planner).toBe(false);
  });
});
