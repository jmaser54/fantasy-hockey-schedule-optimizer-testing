// @vitest-environment jsdom
/**
 * The Matchup Planner's own working rosters obey the league's limits (owner request 2026-12-22). The actual planner flow: Matchup Planner > Rosters > Add New Opponent (or My Team) > import players.
 * Every recognized player joins the ordinary roster; the ordinary capacity warning shows; Lineups / Matchup Projections / Set Lineups / the other team stay blocked (also after a reload) until
 * Drop and Move to IR make the roster fit. The saved My Team and the persistent Opponent Teams are never touched.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { Host, league as harnessLeague, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import { blockedRoster } from '../domain/rosterResolve.ts';
import { appendEvent } from '../domain/rosterTimeline.ts';
import { IR_FULL_MESSAGE } from '../domain/irSwap.ts';
import type { Player } from '../domain/types.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

const FIRST = ['Liam', 'Noah', 'Oscar', 'Elias', 'Henry', 'Felix', 'Hugo', 'Isaac', 'Jasper', 'Kai', 'Leon', 'Milo', 'Nolan', 'Owen', 'Peter', 'Quentin', 'Rowan', 'Silas', 'Tobias', 'Ulrich', 'Victor', 'Wesley', 'Xander', 'Yannick', 'Zachary', 'Arlo'];
const LAST = ['Abbott', 'Barnes', 'Carver', 'Dawson', 'Ellison', 'Fletcher', 'Garrison', 'Holloway', 'Ingram', 'Jennings', 'Kendall', 'Lockhart', 'Merritt', 'Norwood', 'Oakley', 'Prescott', 'Quimby', 'Radcliffe', 'Sterling', 'Thornton', 'Underwood', 'Vance', 'Whitaker', 'Yardley', 'Zeller', 'Ashford'];
const SQUAD: Player[] = FIRST.map((f, i) => ({ id: `s${i + 1}`, name: `${f} ${LAST[i]}`, team: 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: 100 + i }));
const nameOf = (n: number) => SQUAD[n - 1]!.name;
const paste = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.name).join('\n');
const ids = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.id);
/** Two of the 22 who fit are IR-eligible (Out, NHL IR); the others carry statuses that are NOT eligible. */
const STATUS: Record<string, string> = { s3: 'OUT', s9: 'INJURY_RESERVE', s5: 'DAY_TO_DAY', s6: 'QUESTIONABLE', s7: 'ACTIVE' };
const league = (rosterSize: number, irSlots: number) => ({ ...harnessLeague, rosterSize, irSlots });
/** The one exact warning (owner wording 2026-12-22): the same for one or several players over. */
const OVER = 'Roster is over the limit. Drop or move a player to IR.';
const OVER2 = 'Roster is over the limit. Drop or move 2 players to IR.';

beforeEach(() => {
  window.scrollTo = vi.fn() as never;
});
afterEach(cleanup);

const world = (rosterSize = 22, irSlots = 2): AppState => {
  let s: AppState = { ...initialState(), league: league(rosterSize, irSlots) };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  return reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
};
/** The same world with My Team holding the 22 players (so the planner's working copy of it starts full). */
const myFull = (rosterSize = 22, irSlots = 2): AppState => reducer({ ...initialState(), league: league(rosterSize, irSlots) }, { type: 'addPlayers', source: 'import', ids: ids(1, 22) });

function mount(initial: AppState, status = STATUS) {
  const box: Partial<HarnessBox> = {};
  const r = render(<Host espn={status} initial={initial} box={box} extra={SQUAD}><MatchupView onGoSettings={() => {}} /></Host>);
  return { box: box as HarnessBox, ...r };
}
/** A reload: the saved state through the app's own serialization, mounted fresh. */
function reload(box: HarnessBox, status = STATUS) {
  const saved = serialize(box.state);
  cleanup();
  return mount(deserialize(saved).state, status);
}
const rows = () => [...document.querySelectorAll<HTMLElement>('.rrow')];
const row = (n: number) => rows().find((r) => r.textContent!.includes(nameOf(n)))!;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const disabled = (name: string | RegExp) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
const importPaste = (text: string) => {
  const more = screen.queryByRole('button', { name: 'Add Players' });
  if (more && !screen.queryByLabelText('Paste player names') && !screen.queryByRole('tab', { name: 'Paste Roster' })) fireEvent.click(more);
  fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
  fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: text } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
};
/** The matchup working roster shown (the planner has no confirmation step on its rows). */
const rowAct = (n: number, label: 'Drop' | 'Move to IR') => {
  fireEvent.click(within(row(n)).getByRole('button', { name: label }));
  const ok = screen.queryByRole('button', { name: 'Confirm' }); // a Drop asks first (2027-01-02)
  if (ok) fireEvent.click(ok);
};
const opp = (box: HarnessBox) => box.state.matchup.opponent;
const oppIds = (box: HarnessBox) => opp(box).roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const warning = (t: string) => screen.queryByText(t);
/** Opens Add New Opponent and imports 22 players, then two more (the actual planner flow). */
function opponentOver() {
  const m = mount(world());
  click('Add New Opponent');
  importPaste(paste(1, 22));
  expect(rows()).toHaveLength(22);
  expect(screen.queryByRole('alert')).toBeNull(); // 22 of 22: exact fit, nothing to resolve
  importPaste(paste(23, 24));
  return m;
}

describe('Matchup Planner opponent (Rosters > Add New Opponent): 22 + 2 imported into a 22 / 2 league', () => {
  it('all 24 appear immediately as ordinary rows with the exact two-player warning, no panel, Done, chevron, or success message', () => {
    const { box } = opponentOver();
    expect(rows()).toHaveLength(24);
    expect(new Set(rows().map((r) => r.className)).size).toBe(1);
    expect(screen.queryByText('NEW')).toBeNull();
    expect(warning(OVER2)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(opp(box).resolveImport).toBe(true);
    expect(oppIds(box)).toEqual(ids(1, 24));
    expect(box.toast).not.toHaveBeenCalled();
  });

  it('Set Lineups, Lineups, Matchup Projections and the other team are blocked; the roster tools cannot be folded away', () => {
    const { box } = opponentOver();
    expect(disabled('Set Lineups')).toBe(true);
    expect(disabled('Lineups')).toBe(true);
    expect(disabled('Matchup Projections')).toBe(true);
    expect(disabled('My Team')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Set Lineups' })); // a disabled button does nothing
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    expect(screen.queryByLabelText(/^Lineup for/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Collapse|Close/ })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Paste Roster' })).toBeTruthy(); // the import tools stay open
    expect(warning(OVER2)).toBeTruthy();
    expect(box.state.matchup.sim).toBeUndefined();
  });

  it('a reload keeps the warning and the lock, even when a simulation is saved and would open Results', () => {
    const first = opponentOver();
    const saved = { ...first.box.state, matchup: { ...first.box.state.matchup, sim: undefined } };
    expect(saved.matchup.opponent.resolveImport).toBe(true);
    const { box } = reload(first.box);
    expect(rows()).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    expect(opp(box).resolveImport).toBe(true);
    expect(disabled('Lineups')).toBe(true);
    expect(disabled('Set Lineups')).toBe(true);
    expect(disabled('My Team')).toBe(true);
  });

  it('moving the two IR-eligible players to IR updates the warning to one, then clears it and unlocks at that exact move', () => {
    const { box } = opponentOver();
    rowAct(3, 'Move to IR');
    expect(warning(OVER)).toBeTruthy(); // still one over
    expect(disabled('Lineups')).toBe(true); // still one too many
    expect(opp(box).resolveImport).toBe(true);
    rowAct(9, 'Move to IR');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(oppIds(box).filter((x) => x.endsWith('*')).sort()).toEqual(['s3*', 's9*']);
    expect(oppIds(box).filter((x) => !x.endsWith('*'))).toHaveLength(22);
    expect(opp(box).resolveImport).toBeUndefined(); // the flag is cleared with the warning
    expect(disabled('Lineups')).toBe(false);
    expect(disabled('Set Lineups')).toBe(false);
    expect(disabled('My Team')).toBe(false);
    click('Lineups');
    expect(screen.getByLabelText(/^Lineup for/)).toBeTruthy();
  });

  it('Drop plus Move to IR is an alternative resolution; nothing is chosen automatically', () => {
    const { box } = opponentOver();
    expect(oppIds(box)).toHaveLength(24); // nobody was dropped or moved by the import
    expect(oppIds(box).some((x) => x.endsWith('*'))).toBe(false);
    rowAct(1, 'Drop');
    expect(warning(OVER)).toBeTruthy();
    rowAct(9, 'Move to IR');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(oppIds(box)).not.toContain('s1');
    expect(oppIds(box)).toContain('s9*');
    expect(disabled('Lineups')).toBe(false);
  });

  it('only IR-eligible players (Out, NHL IR) are offered Move to IR; Healthy, ACTIVE, Day-To-Day and Questionable are not', () => {
    opponentOver();
    for (const n of [1, 2, 4, 5, 6, 7, 8]) expect(within(row(n)).queryByRole('button', { name: 'Move to IR' }), nameOf(n)).toBeNull();
    for (const n of [3, 9]) expect(within(row(n)).getByRole('button', { name: 'Move to IR' })).toBeTruthy();
    expect(within(row(5)).getByRole('button', { name: 'Drop' })).toBeTruthy();
  });

  it('being IR-eligible does not stop a player counting: only an actual move to an IR slot does', () => {
    const { box } = opponentOver();
    // s3 and s9 are Out / NHL IR yet still count as active players until moved.
    expect(oppIds(box).filter((x) => !x.endsWith('*'))).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    rowAct(3, 'Move to IR');
    expect(oppIds(box).filter((x) => !x.endsWith('*'))).toHaveLength(23);
  });

  it('with no IR slots nobody can be moved to IR: the user must drop both players', () => {
    const m = mount(world(22, 0));
    click('Add New Opponent');
    importPaste(paste(1, 22));
    importPaste(paste(23, 24));
    expect(warning(OVER2)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Move to IR' })).toBeNull();
    rowAct(1, 'Drop');
    expect(warning(OVER)).toBeTruthy();
    expect(disabled('Lineups')).toBe(true);
    rowAct(2, 'Drop');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(disabled('Lineups')).toBe(false);
    expect(opp(m.box).roster).toHaveLength(22);
  });

  it('with the IR full, Move to IR starts the existing swap (select a player to activate); the swap never exceeds the IR slots', () => {
    // 20 active + s3, s9 on IR (IR full); three more imported players leave 23 active: one too many.
    let s = world();
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ids(1, 22) } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 's3', patch: { onIr: true } } });
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 's9', patch: { onIr: true } } });
    const { box } = mount(s, { ...STATUS, s10: 'OUT' });
    click('Select Existing Opponent'); // the pool has players: the roster editor is shown whichever choice is open
    importPaste(paste(23, 25));
    expect(warning(OVER)).toBeTruthy(); // 20 + 3 imported = 23 active
    rowAct(10, 'Move to IR');
    expect(screen.getByText(IR_FULL_MESSAGE)).toBeTruthy(); // the existing full-IR swap, nothing moved yet
    expect(oppIds(box).filter((x) => x.endsWith('*')).sort()).toEqual(['s3*', 's9*']);
    fireEvent.click(within(row(3)).getByRole('button', { name: 'Activate' }));
    expect(oppIds(box).filter((x) => x.endsWith('*')).sort()).toEqual(['s10*', 's9*']); // one in, one out: IR still holds two
    expect(oppIds(box)).toContain('s3');
  });

  it('a resolved roster still opens Lineups and simulates, and the saved My Team and the persistent Opponent Teams are unchanged', () => {
    const start = world();
    const { box } = (() => {
      const m = mount(start);
      return m;
    })();
    const mineBefore = JSON.stringify([box.state.roster, box.state.rosterEvents, box.state.manual]);
    const teamsBefore = JSON.stringify(box.state.opponents);
    click('Add New Opponent');
    importPaste(paste(1, 22));
    importPaste(paste(23, 24));
    rowAct(3, 'Move to IR');
    rowAct(9, 'Move to IR');
    click('Lineups');
    expect(screen.getByLabelText(/^Lineup for/)).toBeTruthy();
    click('Simulate Matchup');
    expect(box.state.matchup.sim).toBeTruthy();
    expect(JSON.stringify([box.state.roster, box.state.rosterEvents, box.state.manual])).toBe(mineBefore);
    expect(JSON.stringify(box.state.opponents)).toBe(teamsBefore);
  });
});

describe('Matchup Planner My Team working roster', () => {
  it('the same enforcement applies to the hypothetical My Team: 22 + 2 imports are all rows, the other team and Lineups are locked, a reload keeps it, two IR moves unlock', () => {
    const start = myFull();
    const { box } = mount(start);
    const savedBefore = JSON.stringify([box.state.roster, box.state.rosterEvents, box.state.opponents]);
    click('My Team');
    expect(rows()).toHaveLength(22);
    importPaste(paste(23, 24));
    expect(rows()).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    expect(box.state.matchup.me.resolveImport).toBe(true);
    expect(box.state.matchup.opponent.resolveImport).toBeUndefined();
    expect(disabled('Lineups')).toBe(true);
    expect(disabled('Set Lineups')).toBe(true);
    expect(disabled(/^Opponent$/)).toBe(true);
    const again = reload(box);
    expect(rows()).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    expect(disabled('Lineups')).toBe(true);
    rowAct(3, 'Move to IR');
    expect(warning(OVER)).toBeTruthy();
    rowAct(9, 'Move to IR');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(disabled('Lineups')).toBe(false);
    expect(again.box.state.matchup.me.resolveImport).toBeUndefined();
    expect(JSON.stringify([again.box.state.roster, again.box.state.rosterEvents, again.box.state.opponents])).toBe(savedBefore); // the saved My Team and Opponent Teams were never written
  });
});

describe('dated roster membership', () => {
  it('a player dropped before today does not count against the roster limit; the book may hold more than the limit', () => {
    const base = world();
    const book = ids(1, 23).map((playerId) => ({ playerId, onIr: false }));
    const events = appendEvent([], { playerId: 's1', date: '2020-01-02', status: 'out' }, 'active');
    const st: AppState = { ...base, matchup: { ...base.matchup, opponent: { ...base.matchup.opponent, roster: book, events, resolveImport: true } } };
    expect(blockedRoster(st, '2027-03-01')).toBeNull(); // 23 in the book, 22 on the roster today
    const withoutDrop: AppState = { ...st, matchup: { ...st.matchup, opponent: { ...st.matchup.opponent, events: [] } } };
    expect(blockedRoster(withoutDrop, '2027-03-01')).toEqual({ tab: 'matchup', side: 'opponent' });
    const { box } = mount(st);
    click('Select Existing Opponent');
    expect(screen.queryByText(OVER)).toBeNull();
    expect(box.state.matchup.opponent.roster).toHaveLength(23); // history kept
    expect(disabled('Lineups')).toBe(false);
  });
});
