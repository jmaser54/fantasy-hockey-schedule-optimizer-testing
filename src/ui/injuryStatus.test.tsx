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
import { TeamsView } from './Teams.tsx';
import { selectTeam } from './teamsTestUtil.ts';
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
    for (const v of ['IR', 'Suspended', 'Healthy', 'Out']) pick(card, v);
    expect(rosters()).toBe(before);
    expect(box.state.roster.every((e) => !e.onIr)).toBe(true);
  });
});

describe('the bracketed health tags on My Team rows (owner decision 2026-12-22)', () => {
  const tagOf = (name: string) => [...document.querySelectorAll('.rrow')].find((r) => r.querySelector('.name-link')?.textContent === name)?.querySelector('.inj-badge') as HTMLElement | null;
  it('shows [IR] [DTD] [SSPD] [O] [Q] for the five statuses, red for Out / NHL IR / Suspended and amber for day-to-day / questionable, and nothing when healthy', () => {
    mountRoster({ a: 'OUT', b: 'INJURY_RESERVE', c: 'DAY_TO_DAY', gk: 'QUESTIONABLE' });
    expect(tagOf('Aaron Able')!.textContent).toBe('[O]');
    expect(tagOf('Bruno Baker')!.textContent).toBe('[IR]');
    expect(tagOf('Carl Cole')!.textContent).toBe('[DTD]');
    expect(tagOf('Gus Keeper')!.textContent).toBe('[Q]');
    expect(tagOf('Aaron Able')!.dataset.out).toBe('true');
    expect(tagOf('Bruno Baker')!.dataset.out).toBe('true');
    expect(tagOf('Carl Cole')!.dataset.out).toBe('false');
    expect(tagOf('Gus Keeper')!.dataset.out).toBe('false');
  });
  it('a suspended player shows [SSPD] in red, and an unrecognized status keeps a readable word instead of an approved label', () => {
    mountRoster({ a: 'SUSPENSION', b: 'DOUBTFUL' });
    expect(tagOf('Aaron Able')!.textContent).toBe('[SSPD]');
    expect(tagOf('Aaron Able')!.dataset.out).toBe('true');
    expect(tagOf('Bruno Baker')!.textContent).toBe('Doubtful');
  });
  it('a manual status on the Player Card wins over ESPN’s on the row, while the card editor keeps readable names', () => {
    mountRoster({ a: 'OUT' });
    const card = openCard('Aaron Able');
    expect(chipOf(card).textContent).toBe('Out'); // the editor chip is not a bracketed badge
    pick(card, 'Day-to-day');
    expect(chipOf(card).textContent).toBe('Day-to-day');
    expect(tagOf('Aaron Able')!.textContent).toBe('[DTD]');
    expect(within(menuOf(card)).getAllByRole('menuitemradio').map((b) => b.textContent)).toEqual(['Healthy', 'Day-to-day', 'Out', 'IR', 'Suspended']);
    pick(card, 'Healthy');
    expect(tagOf('Aaron Able')).toBeNull();
  });
  it('a fantasy IR slot adds no tag of its own: NHL injured reserve and the IR slot are separate', () => {
    const box = mountRoster({ b: 'INJURY_RESERVE' });
    expect(tagOf('Bruno Baker')!.textContent).toBe('[IR]'); // the NHL status, whether or not Bruno is in an IR slot
    expect(box.state.roster.find((e) => e.playerId === 'b')!.onIr).toBe(false);
  });
});

describe('the same effective status shows everywhere the player is listed', () => {
  it('My Team rows carry the badge, and a manual change shows at once', () => {
    mountRoster();
    expect(badges().find((r) => r[0] === 'Aaron Able')![1]).toBe('[O]');
    expect(badges().find((r) => r[0] === 'Bruno Baker')![1]).toBeNull();
    const card = openCard('Aaron Able');
    pick(card, 'Day-to-day');
    expect(badges().find((r) => r[0] === 'Aaron Able')![1]).toBe('[DTD]');
  });
  it('an Opponent Team’s rows show the same effective status, and the card edited from there changes it for every view', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={world()} box={box} espn={ESPN}><TeamsView /><PlayerCardHost /></Host>);
    selectTeam('Rivals'); // the page opens on My Team; the selector switches
    expect(badges().find((r) => r[0] === 'Xavier Xu')![1]).toBe('[DTD]');
    expect(badges().find((r) => r[0] === 'Yuri Young')![1]).toBeNull();
    const card = openCard('Xavier Xu');
    pick(card, 'Out');
    expect(badges().find((r) => r[0] === 'Xavier Xu')![1]).toBe('[O]');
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

describe('Matchup Planner: no "Injured Players" section (removed 2026-12-21)', () => {
  it('the Lineups stage shows no Injured Players section, treat-as-available checkboxes or explanatory copy, with injured players on both teams', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host initial={seeded()} box={box} espn={{ a: 'OUT', x: 'OUT', y: 'DAY_TO_DAY' }}><MatchupView onGoSettings={vi.fn()} /></Host>);
    act(() => box.dispatch!({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    expect(screen.queryByRole('region', { name: 'Injured players in this matchup' })).toBeNull();
    expect(screen.queryByText('Injured Players')).toBeNull();
    expect(screen.queryByText(/Out of the default lineup/)).toBeNull();
    expect(screen.queryByText(/treat as available/)).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
  it('an obsolete saved "available" list cannot bring an injured player into the planner lineup', () => {
    const seats = expandSeats(league.slots);
    const initial = seeded((st) => reducer(st, { type: 'updateEntry', id: 'a', patch: { preferred: true } }));
    const stale = { ...initial, matchup: { ...initial.matchup, me: { ...initial.matchup.me, available: ['a'] } } } as AppState;
    const box: Partial<HarnessBox> = {};
    let planner = true;
    const Probe = () => {
      const root = useApp();
      planner = teamDays([D1], buildTeamModel(root, 'me').input, seats, schedule)[0]!.result.seats.some((x) => x.playerId === 'a');
      return null;
    };
    render(<Host initial={stale} box={box} espn={{ a: 'OUT' }}><Probe /></Host>);
    expect(planner).toBe(false); // ESPN says out: the planner leaves him out, as Games Optimizer does
  });
});

describe('Player Card status labels (owner decision 2026-12-22)', () => {
  it('the chip reads Healthy / Out / IR / Day-to-day / Suspended, and the menu offers Healthy, Day-to-day, Out, IR, Suspended', () => {
    for (const [espn, chip] of [[undefined, 'Healthy'], ['OUT', 'Out'], ['INJURY_RESERVE', 'IR'], ['DAY_TO_DAY', 'Day-to-day'], ['SUSPENSION', 'Suspended']] as const) {
      mountRoster(espn ? { a: espn } : {});
      const card = openCard('Aaron Able');
      expect(chipOf(card).textContent, String(espn)).toBe(chip);
      expect(within(menuOf(card)).getAllByRole('menuitemradio').map((b) => b.textContent), String(espn)).toEqual(['Healthy', 'Day-to-day', 'Out', 'IR', 'Suspended']);
      cleanup();
    }
  });
  it('selecting each status stores the same underlying value and shows its label', () => {
    for (const [label, value] of [['Day-to-day', 'DAY_TO_DAY'], ['Out', 'OUT'], ['IR', 'INJURY_RESERVE'], ['Suspended', 'SUSPENSION']] as const) {
      const box = mountRoster({});
      const card = openCard('Aaron Able');
      pick(card, label);
      expect(Object.values(box.state.injuryOverrides), label).toEqual([value]);
      expect(chipOf(card).textContent, label).toBe(label);
      expect(chipOf(card).getAttribute('data-status'), label).toBe(value === 'DAY_TO_DAY' ? 'dtd' : 'out'); // the same colour hooks as before
      cleanup();
    }
    const box = mountRoster({ a: 'OUT' });
    const card = openCard('Aaron Able');
    pick(card, 'Healthy');
    expect(chipOf(card).textContent).toBe('Healthy');
    expect(Object.values(box.state.injuryOverrides)).toEqual(['ACTIVE']);
  });
  it('the chip\'s ARIA label and the row badge\'s tooltip say IR', () => {
    mountRoster({ a: 'INJURY_RESERVE' });
    expect(chipOf(openCard('Aaron Able')).getAttribute('aria-label')).toBe('Injury status: IR');
    expect(document.querySelector('.rrow .inj-badge')!.getAttribute('title')).toBe('IR');
  });
});
