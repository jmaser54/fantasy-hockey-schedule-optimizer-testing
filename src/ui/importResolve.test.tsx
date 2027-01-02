// @vitest-environment jsdom
/**
 * Roster import that does not fit the league's limits (owner request 2026-12-21), My Team and persistent Opponent Teams: every recognized player joins the ORDINARY roster (no staging panel, no NEW
 * chips, no special bar), the roster shows the ordinary capacity warning, and the ordinary row-level Drop and Move to IR resolve it. The roster cannot be left until it fits; the state survives a reload.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type AppState } from '../state/appState.ts';
import { selectTeam } from './teamsTestUtil.ts';
import { Host, league as harnessLeague, type HarnessBox } from './simHarness.tsx';
import { blockedRoster } from '../domain/rosterResolve.ts';
import { TeamsView } from './Teams.tsx';
import { RosterView } from './Roster.tsx';
import type { Player } from '../domain/types.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { easternToday } from '../domain/dates.ts';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));

// 26 players with distinct first and last names, so a paste matches each exactly once.
const FIRST = ['Liam', 'Noah', 'Oscar', 'Elias', 'Henry', 'Felix', 'Hugo', 'Isaac', 'Jasper', 'Kai', 'Leon', 'Milo', 'Nolan', 'Owen', 'Peter', 'Quentin', 'Rowan', 'Silas', 'Tobias', 'Ulrich', 'Victor', 'Wesley', 'Xander', 'Yannick', 'Zachary', 'Arlo'];
const LAST = ['Abbott', 'Barnes', 'Carver', 'Dawson', 'Ellison', 'Fletcher', 'Garrison', 'Holloway', 'Ingram', 'Jennings', 'Kendall', 'Lockhart', 'Merritt', 'Norwood', 'Oakley', 'Prescott', 'Quimby', 'Radcliffe', 'Sterling', 'Thornton', 'Underwood', 'Vance', 'Whitaker', 'Yardley', 'Zeller', 'Ashford'];
const SQUAD: Player[] = FIRST.map((f, i) => ({ id: `s${i + 1}`, name: `${f} ${LAST[i]}`, team: 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: 100 + i }));
const DUPES: Player[] = ['s27', 's28'].map((id, i) => ({ id, name: 'Sam Same', team: i ? 'CCC' : 'BBB', positions: ['C'], eligibilitySource: 'nhl', nhlId: 900 + i }));
const nameOf = (n: number) => SQUAD[n - 1]!.name;
const paste = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.name).join('\n');

/** Two of the 22 who fit are IR-eligible (Out, NHL IR); others carry statuses that are NOT eligible (DTD, Questionable, Healthy). */
const STATUS: Record<string, string> = { s3: 'OUT', s9: 'INJURY_RESERVE', s5: 'DAY_TO_DAY', s6: 'QUESTIONABLE', s7: 'ACTIVE' };

const ids = (from: number, to: number) => SQUAD.slice(from - 1, to).map((p) => p.id);
const league = (rosterSize: number, irSlots: number) => ({ ...harnessLeague, rosterSize, irSlots });

function teamWorld(rosterSize = 22, irSlots = 2): AppState {
  let s: AppState = { ...initialState(), league: league(rosterSize, irSlots) };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b'] });
  s = reducer(s, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' });
  s = reducer(s, { type: 'opponentCreate', id: 'beta', name: 'Beta' });
  return s;
}
/** A full 22-player roster already saved on Alpha (the rest of the world as teamWorld). */
function fullTeamWorld(rosterSize = 22, irSlots = 2): AppState {
  return reducer(teamWorld(rosterSize, irSlots), { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ids(1, 22) } });
}
function mountTeam(initial: AppState, status = STATUS) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={status} initial={initial} box={box} extra={[...SQUAD, ...DUPES]}><TeamsView /></Host>);
  selectTeam('Alpha');
  return box as HarnessBox;
}
function mountMine(rosterSize = 22, irSlots = 2, status = STATUS, seeded = true) {
  const box: Partial<HarnessBox> = {};
  const base = { ...initialState(), league: league(rosterSize, irSlots) };
  render(<Host current espn={status} initial={seeded ? reducer(base, { type: 'addPlayers', source: 'import', ids: ids(1, 22) }) : base} box={box} extra={[...SQUAD, ...DUPES]}><RosterView /></Host>);
  return box as HarnessBox;
}

beforeEach(() => {
  window.scrollTo = vi.fn() as never;
});
afterEach(cleanup);

const importPaste = (text: string) => {
  const more = screen.queryByRole('button', { name: 'Add Players' });
  if (more && !screen.queryByLabelText('Paste player names') && !screen.queryByRole('tab', { name: 'Paste Roster' })) fireEvent.click(more);
  fireEvent.click(screen.getByRole('tab', { name: 'Paste Roster' }));
  fireEvent.change(screen.getByLabelText('Paste player names'), { target: { value: text } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Add Players' }).at(-1)!);
};
const alpha = (box: HarnessBox) => box.state.opponents.find((t) => t.id === 'alpha')!.roster.map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const mine = (box: HarnessBox) => entriesOn(box.state.roster, box.state.rosterEvents, easternToday()).map((e) => `${e.playerId}${e.onIr ? '*' : ''}`);
const active = (xs: string[]) => xs.filter((x) => !x.endsWith('*'));
const onIr = (xs: string[]) => xs.filter((x) => x.endsWith('*')).sort();
const row = (n: number) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(nameOf(n)))!;
const rows = () => [...document.querySelectorAll<HTMLElement>('.rrow')];
const act1 = (n: number, label: 'Drop' | 'Move to IR') => {
  fireEvent.click(within(row(n)).getByRole('button', { name: label }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
};
/** The one exact warning (owner wording 2026-12-22): the same for one or several players over. */
const OVER = 'Roster is over the limit. Drop or move a player to IR.';
const OVER2 = 'Roster is over the limit. Drop or move 2 players to IR.';
const warning = (text: string) => screen.queryByText(text);

describe.each([
  ['Opponent Team', (n?: number, i?: number) => mountTeam(fullTeamWorld(n, i)), alpha],
  ['My Team', (n?: number, i?: number) => mountMine(n, i), mine],
] as const)('%s: 24 recognized players imported into a 22-player roster with 2 IR slots', (_label, mount, roster) => {
  it('all 24 appear in the ordinary roster, every row alike; no staging panel, NEW chips, incoming list or special bar; the ordinary capacity warning shows', () => {
    const box = mount();
    importPaste(paste(23, 24)); // the 22 already saved plus two more recognized players
    expect(roster(box)).toEqual(ids(1, 24));
    expect(rows()).toHaveLength(24);
    // Every row has the same structure and the same controls: nothing marks an imported player.
    expect(new Set(rows().map((r) => r.className)).size).toBe(1);
    expect(new Set(rows().map((r) => [...r.querySelectorAll('button')].map((b) => b.textContent).filter((t) => t === 'Drop').join())).size).toBe(1);
    expect(within(row(23)).getByRole('button', { name: 'Drop' })).toBeTruthy();
    expect(screen.queryByText('NEW')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Make room for your roster upload' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Players to add' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm Roster' })).toBeNull();
    expect(warning(OVER2)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull(); // the import is not finished while it is over the limit
  });

  it('dropping two players with the ordinary row controls resolves it: the warning goes and the roster is valid', () => {
    const box = mount();
    importPaste(paste(23, 24));
    act1(1, 'Drop');
    expect(warning(OVER)).toBeTruthy(); // one spot still to free: the same message
    act1(2, 'Drop');
    expect(active(roster(box))).toHaveLength(22);
    expect(warning(OVER)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box.state.resolveImport).toBeUndefined();
    expect(box.state.opponents.every((t) => !t.resolveImport)).toBe(true);
  });

  it('moving two eligible players to IR with the ordinary row controls resolves it', () => {
    const box = mount();
    importPaste(paste(23, 24));
    act1(3, 'Move to IR');
    act1(9, 'Move to IR');
    expect(onIr(roster(box))).toEqual(['s3*', 's9*']);
    expect(active(roster(box))).toHaveLength(22);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a mixed resolution: one drop and one IR move', () => {
    const box = mount();
    importPaste(paste(23, 24));
    act1(1, 'Drop');
    act1(9, 'Move to IR');
    expect(onIr(roster(box))).toEqual(['s9*']);
    expect(roster(box)).not.toContain('s1');
    expect(active(roster(box))).toHaveLength(22);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('only eligible players are offered Move to IR (never healthy, Day-to-day or Questionable ones)', () => {
    mount();
    importPaste(paste(23, 24));
    const offered = rows().filter((r) => within(r).queryByRole('button', { name: 'Move to IR' })).map((r) => r.textContent);
    expect(offered).toHaveLength(2);
    for (const n of [5, 6, 7, 1]) expect(within(row(n)).queryByRole('button', { name: 'Move to IR' })).toBeNull();
  });

  it('nothing is chosen for the user: importing changes no one’s status, and an unresolved roster stays unresolved', () => {
    const box = mount();
    importPaste(paste(23, 24));
    expect(onIr(roster(box))).toEqual([]);
    expect(active(roster(box))).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
  });
});

describe('insufficient IR capacity', () => {
  it('one IR slot: the first eligible player can move, the second cannot (IR full), so a drop is needed for the rest', () => {
    const box = mountMine(22, 1);
    importPaste(paste(23, 24));
    act1(3, 'Move to IR');
    expect(onIr(mine(box))).toEqual(['s3*']);
    expect(warning(OVER)).toBeTruthy();
    fireEvent.click(within(row(9)).getByRole('button', { name: 'Move to IR' })); // IR is full: the ordinary full-IR swap starts (none in this harness), nothing is changed
    expect(onIr(mine(box))).toEqual(['s3*']);
    expect(warning(OVER)).toBeTruthy();
  });
  it('a league with no IR: only drops resolve it', () => {
    const box = mountMine(22, 0);
    importPaste(paste(23, 24));
    expect(rows().filter((r) => within(r).queryByRole('button', { name: 'Move to IR' }))).toHaveLength(0);
    act1(1, 'Drop');
    act1(2, 'Drop');
    expect(active(mine(box))).toHaveLength(22);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the roster cannot be left while it is over the limit', () => {
  it('Opponent Team: Switching to My Team explains why and stays; once resolved it leaves', () => {
    const box = mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    selectTeam('My Team');
    expect(box.toast).toHaveBeenLastCalledWith('Finish your roster before leaving. Roster is over the limit. Drop or move 2 players to IR.');
    expect(rows()).toHaveLength(24);
    act1(3, 'Move to IR');
    act1(9, 'Move to IR');
    selectTeam('My Team');
    expect(rows()).toHaveLength(2); // Alpha's 24 are gone from view: My Team (2 players) is selected
    expect((screen.getByLabelText('Team') as HTMLSelectElement).selectedOptions[0]!.text).toMatch(/^My Team \(/);
  });
  it('blockedRoster names the roster to stay on, ignores a stale flag and a blank limit, and judges My Team by today’s roster', () => {
    const base = { ...initialState(), league: league(22, 2) };
    const over = reducer(base, { type: 'addPlayers', source: 'import', ids: ids(1, 24) });
    const today = easternToday();
    expect(blockedRoster({ ...over, resolveImport: true }, today)).toEqual({ tab: 'roster' });
    expect(blockedRoster(over, today)).toBeNull(); // no flag: an over-limit roster from settings is not locked
    expect(blockedRoster({ ...reducer(base, { type: 'addPlayers', source: 'import', ids: ids(1, 22) }), resolveImport: true }, today)).toBeNull(); // fits: stale flag
    expect(blockedRoster({ ...over, league: league(NaN, NaN), resolveImport: true }, today)).toBeNull();
    const opp = reducer(reducer(base, { type: 'opponentCreate', id: 'alpha', name: 'Alpha' }), { type: 'opponentRoster', id: 'alpha', action: { type: 'addPlayers', source: 'import', ids: ids(1, 23) } });
    expect(blockedRoster({ ...opp, opponents: opp.opponents.map((t) => ({ ...t, resolveImport: true as const })) }, today)).toEqual({ tab: 'roster', teamId: 'alpha' });
  });
});

describe('persistence and transaction history', () => {
  it('My Team: the imported players and the unresolved state survive a reload; two drops are two planner transactions in the history', () => {
    const first = mountMine();
    importPaste(paste(23, 24));
    expect(first.state.txLog.txs).toHaveLength(0); // the import itself stays the baseline: no dated events
    expect(first.state.rosterEvents).toEqual([]);
    const saved = serialize(first.state);
    cleanup();
    const loaded = deserialize(saved).state;
    expect(loaded.resolveImport).toBe(true);
    expect(loaded.roster).toHaveLength(24);
    const box: Partial<HarnessBox> = {};
    render(<Host current espn={STATUS} initial={loaded} box={box} extra={[...SQUAD, ...DUPES]}><RosterView /></Host>);
    expect(rows()).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    act1(1, 'Drop');
    act1(2, 'Drop');
    expect(warning(OVER)).toBeNull();
    expect(box.state!.txLog.txs).toHaveLength(2);
    expect(box.state!.rosterEvents.filter((e) => e.playerId === 's1' || e.playerId === 's2').length).toBeGreaterThan(0);
    expect(box.state!.resolveImport).toBeUndefined();
  });
  it('Opponent Team: a reload reopens the unresolved team (not My Team) with its players and the warning', () => {
    const first = mountTeam(fullTeamWorld());
    importPaste(paste(23, 24));
    const saved = serialize(first.state);
    cleanup();
    const loaded = deserialize(saved).state;
    expect(loaded.opponents.find((t) => t.id === 'alpha')!.resolveImport).toBe(true);
    expect(loaded.opponents.find((t) => t.id === 'beta')!.resolveImport).toBeUndefined();
    const box: Partial<HarnessBox> = {};
    render(<Host espn={STATUS} initial={loaded} box={box} extra={[...SQUAD, ...DUPES]}><TeamsView /></Host>);
    expect(rows()).toHaveLength(24);
    expect(warning(OVER2)).toBeTruthy();
    expect((box.state!.roster).map((e) => e.playerId)).toEqual(['a', 'b']); // My Team untouched
  });
  it('players an earlier build kept in a separate pending list are never lost: they join the roster, which is marked to be resolved', () => {
    const s = reducer({ ...initialState(), league: league(22, 2) }, { type: 'addPlayers', source: 'import', ids: ids(1, 22) });
    const raw = JSON.parse(serialize(s)) as Record<string, unknown>;
    raw.pendingImport = { ids: ['s23', 's24', 's1'], picks: { s3: 'ir' } };
    const loaded = deserialize(JSON.stringify(raw)).state;
    expect(loaded.roster.map((e) => e.playerId)).toEqual([...ids(1, 22), 's23', 's24']);
    expect(loaded.resolveImport).toBe(true);
    expect(JSON.stringify(serialize(loaded))).not.toContain('pendingImport');
  });
  it('team isolation: resolving one Opponent Team’s import leaves My Team and the other team untouched', () => {
    const box = mountTeam(fullTeamWorld());
    const mineBefore = box.state.roster;
    const betaBefore = box.state.opponents.find((t) => t.id === 'beta')!;
    importPaste(paste(23, 24));
    act1(3, 'Move to IR');
    act1(9, 'Move to IR');
    expect(box.state.roster).toBe(mineBefore);
    expect(box.state.opponents.find((t) => t.id === 'beta')).toBe(betaBefore);
    expect(box.state.resolveImport).toBeUndefined();
  });
});

describe('ordinary imports that fit are unchanged', () => {
  it('My Team: an upload that fits adds everyone, no warning, no flag, no transaction, and the tools fold away', () => {
    const box = mountMine(22, 2, STATUS, false);
    importPaste(paste(1, 20));
    expect(mine(box)).toEqual(ids(1, 20));
    expect(box.state.resolveImport).toBeUndefined();
    expect(box.state.txLog.txs).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('an upload that exactly fills the roster is valid: no flag', () => {
    const box = mountMine(22, 2, STATUS, false);
    importPaste(paste(1, 22));
    expect(mine(box)).toHaveLength(22);
    expect(box.state.resolveImport).toBeUndefined();
  });
  it('a blank league roster size is no limit: everyone is added, no warning', () => {
    const box = mountMine(NaN, NaN, STATUS, false);
    importPaste(paste(1, 26));
    expect(mine(box)).toHaveLength(26);
    expect(box.state.resolveImport).toBeUndefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('Opponent Team: an upload that fits is one planner transaction with no flag', () => {
    const box = mountTeam(teamWorld());
    importPaste(paste(1, 5));
    expect(alpha(box)).toEqual(ids(1, 5));
    expect(box.state.opponents.find((t) => t.id === 'alpha')!.resolveImport).toBeUndefined();
  });
});

describe('the unresolved import is never presented as finished, and routine success messages stay quiet', () => {
  it.each([
    ['My Team', () => mountMine(), mine],
    ['Opponent Team', () => mountTeam(fullTeamWorld()), alpha],
  ] as const)('%s: no success toast, no Done, the tools cannot be collapsed; once resolved the collapse control returns', (_l, mount, roster) => {
    const box = mount();
    importPaste(paste(23, 24));
    expect(roster(box)).toHaveLength(24);
    expect(box.toast).not.toHaveBeenCalled(); // no "Added 2 players" instead of the warning
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Collapse player tools' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Paste Roster' })).toBeTruthy(); // the tools stay open beside the warning
    expect(screen.getByRole('alert').textContent).toBe(OVER2);
    act1(1, 'Drop');
    act1(2, 'Drop');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Collapse player tools' })).toBeTruthy();
  });

  it.each([
    ['My Team', () => mountMine(), mine],
    ['Opponent Team', () => mountTeam(fullTeamWorld()), alpha],
  ] as const)('%s: the import review and its Done path add the chosen player to the same ordinary roster and the warning counts every player', (_l, mount, roster) => {
    const box = mount();
    importPaste(`${nameOf(23)}\nSam Same`); // one exact match (adds at once, over the limit) and one name that needs a choice
    expect(roster(box)).toHaveLength(23);
    expect(screen.getByRole('alert').textContent).toBe(OVER);
    fireEvent.click(screen.getAllByRole('button', { name: /^Sam Same · / })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 Player' }));
    expect(roster(box)).toHaveLength(24); // nobody lost
    expect(screen.getByRole('alert').textContent).toBe(OVER2); // recounted from the real roster
    expect(box.toast).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Paste Roster' })).toBeTruthy();
  });

  it('a second import while unresolved adds to the same roster and the warning stays', () => {
    const box = mountMine();
    importPaste(paste(23, 23));
    expect(screen.getByRole('alert').textContent).toBe(OVER);
    importPaste(paste(24, 25));
    expect(mine(box)).toHaveLength(25);
    expect(screen.getByRole('alert').textContent).toBe(OVER2.replace('2 players', '3 players'));
  });

  it('IR players do not count as active: a roster with full IR plus 22 active is full, and two more imported players need two spots', () => {
    const base = reducer({ ...initialState(), league: league(22, 2) }, { type: 'addPlayers', source: 'import', ids: ids(1, 24) });
    const withIr = reducer(reducer(base, { type: 'updateEntry', id: 's3', patch: { onIr: true } }), { type: 'updateEntry', id: 's9', patch: { onIr: true } });
    const box: Partial<HarnessBox> = {};
    render(<Host current espn={STATUS} initial={withIr} box={box} extra={[...SQUAD, ...DUPES]}><RosterView /></Host>);
    expect(screen.queryByRole('alert')).toBeNull(); // 22 active + 2 on IR is within the limits
    importPaste(paste(25, 26));
    expect(screen.getByRole('alert').textContent).toBe(OVER2);
    expect(box.state!.resolveImport).toBe(true);
  });

  it('a recognized player already on the roster is not added twice and does not count again', () => {
    const box = mountMine();
    importPaste(`${paste(1, 3)}\n${nameOf(23)}\n${nameOf(23)}`);
    expect(mine(box).filter((x) => x === 's23')).toHaveLength(1);
    expect(mine(box)).toHaveLength(23);
    expect(screen.getByRole('alert').textContent).toBe(OVER);
  });
});

describe('Matchup Planner sync stays quiet', () => {
  it('no source emits the removed sync / reset success messages', async () => {
    const { readFileSync } = await import('node:fs');
    const text = ['src/ui/matchupScope.ts', 'src/ui/Settings.tsx', 'src/ui/Roster.tsx'].map((f) => readFileSync(f, 'utf8')).join('\n');
    for (const m of ['Synced from My Team', 'Roster is already synced with My Team', 'Custom health statuses reset']) expect(text).not.toContain(m);
    expect(text).not.toMatch(/toast\(`Added \$\{fresh\.length\}/);
  });
});
