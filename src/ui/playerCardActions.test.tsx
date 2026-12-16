// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx } from './matchupScope.ts';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { MatchupView } from './Matchup.tsx';
import { PlayerCardHost, PlayerCardProvider, PlayerName } from './PlayerCard.tsx';
import { TradesView } from './Trades.tsx';
import { D1, Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TODAY = easternToday();
const FUTURE = '2099-01-10';
// nhl ids (simHarness): a 1, b 2, c 3, d 4 | x 11, y 12, z 13, w 14 | gk 21, gx 22
const NAMES: Record<string, [number, string]> = { a: [1, 'Aaron Able'], b: [2, 'Bruno Baker'], c: [3, 'Carl Cole'], d: [4, 'Dmitri Dale'], x: [11, 'Xavier Xu'], y: [12, 'Yuri Young'] };
/** Fantasy IR needs an explicit injury designation (injuryIrEligibility.test.ts covers the rule): these tests are about limits and confirmations, so every player is reported OUT. */
const ALL_OUT = Object.fromEntries(players.map((q) => [q.id, 'OUT']));
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => { const p = players.find((q) => q.id === id); return p && { ...p, injuryStatus: 'OUT' }; } };

/**
 * My Team: a, c, gk active and b on IR, with a saved lineup for D1 that seats a (C#0) and gk and leaves C#1 empty, so c is free to replace a. The opponent's pool: x active, y on IR.
 * `roster`/`ir` are the league limits.
 */
function team(roster = 4, ir = 2): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: roster, irSlots: ir } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c', 'gk', 'b'] });
  s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
  s = reducer(s, { type: 'setManual', date: D1, override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': null, 'G#0': 'gk' } } });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  return reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 'y', patch: { onIr: true } } });
}
const commit = (s: AppState, ops: { kind: 'add' | 'drop' | 'toIr' | 'activate'; playerId: string; date: string }[]) =>
  reducer(s, { type: 'rosterTransaction', plan: planFor(s, 'me', env, { type: 'apply', ops, enforceLimits: false }), today: TODAY });

function Names(props: { team?: 'me' | 'opponent'; readOnly?: boolean }) {
  return (
    <ul>
      {Object.entries(NAMES).map(([id, [nhlId, name]]) => (
        <li key={id}><PlayerName nhlId={nhlId} name={name} {...props} /></li>
      ))}
    </ul>
  );
}
function Scoped({ scope, children }: { scope: (root: AppCtx) => AppCtx; children: React.ReactNode }) {
  const root = useApp();
  return <Ctx.Provider value={scope(root)}>{children}</Ctx.Provider>;
}
function mount(initial: AppState, ui: React.ReactNode = <Names />) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ALL_OUT} initial={initial} box={box}>{ui}<PlayerCardHost /></Host>);
  return box as HarnessBox;
}
const open = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const card = () => screen.getByRole('dialog');
const actions = () => within(card()).queryByRole('group', { name: 'Change My Team' });
const actionNames = () => (actions() ? within(actions()!).getAllByRole('button').map((b) => b.textContent) : []);
const review = () => within(card()).getByRole('region', { name: /^Confirm:/ });
const choose = (label: string) => fireEvent.click(within(actions()!).getByRole('button', { name: label }));
const confirm = () => fireEvent.click(within(review()).getByRole('button', { name: 'Confirm' }));
const rosterIds = (s: AppState) => s.roster.map((e) => e.playerId);

describe('availability follows the player’s status on My Team', () => {
  it('active: Drop and Move to IR; IR: Activate; not on the roster: Add', () => {
    mount(team());
    open('Aaron Able');
    expect(card().getAttribute('data-target')).toBe('my-team');
    expect(actionNames()).toEqual(['Drop', 'Move to IR']);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Bruno Baker');
    expect(actionNames()).toEqual(['Activate']);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Dmitri Dale');
    expect(actionNames()).toEqual(['Add']);
  });
  it('the opponent’s players are not on My Team: they only offer Add (never Drop or IR), and only on a normal card', () => {
    mount(team());
    open('Xavier Xu'); // on the opponent's pool, not mine
    expect(actionNames()).toEqual(['Add']);
  });
  it('Move to IR is not offered when the league has no IR slots', () => {
    mount(team(4, 0));
    open('Aaron Able');
    expect(actionNames()).toEqual(['Drop']);
  });
  it('a scheduled drop does not change today’s actions', () => {
    mount(commit(team(), [{ kind: 'drop', playerId: 'a', date: FUTURE }]));
    open('Aaron Able');
    expect(actionNames()).toEqual(['Drop', 'Move to IR']);
  });
  it('opening the card and choosing an action commits nothing; Cancel leaves everything as it was', () => {
    const s0 = team();
    const box = mount(s0);
    open('Aaron Able');
    expect(box.state).toBe(s0);
    choose('Drop');
    expect(review()).toBeTruthy();
    expect(box.state).toBe(s0);
    fireEvent.click(within(review()).getByRole('button', { name: 'Cancel' }));
    expect(box.state).toBe(s0);
    expect(actionNames()).toEqual(['Drop', 'Move to IR']);
    expect(box.toast).not.toHaveBeenCalled();
  });
});

describe('the confirmation is one short question naming the team (2026-12-14)', () => {
  const question = () => review().querySelector('.card-review-title')!.textContent;
  const withName = (name: string): AppState => reducer(team(), { type: 'setTeamName', name });
  it('all four actions, with the default name "Your Team"', () => {
    mount(team());
    open('Dmitri Dale');
    choose('Add');
    expect(question()).toBe('Add Dmitri Dale to Your Team?');
    fireEvent.click(within(review()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Aaron Able');
    choose('Drop');
    expect(question()).toBe('Drop Aaron Able from Your Team?');
    fireEvent.click(within(review()).getByRole('button', { name: 'Cancel' }));
    choose('Move to IR');
    expect(question()).toBe('Move Aaron Able to IR on Your Team?');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Bruno Baker');
    choose('Activate');
    expect(question()).toBe('Activate Bruno Baker on Your Team?');
  });
  it('uses the saved team name', () => {
    mount(withName('The Podfather II'));
    open('Dmitri Dale');
    choose('Add');
    expect(question()).toBe('Add Dmitri Dale to The Podfather II?');
  });
  it('Add always asks, even with roster space; nothing is committed before Confirm', () => {
    const s0 = team(9, 2);
    const box = mount(s0);
    open('Dmitri Dale');
    choose('Add');
    expect(box.state).toBe(s0);
    expect(within(review()).getByRole('button', { name: 'Confirm' })).toBeTruthy();
    expect(within(review()).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });
  it('shows no planner details: no roster counts, lineup seats, dates or notes; and no Move to IR advisory', () => {
    mount(team(4, 2));
    open('Aaron Able');
    choose('Move to IR');
    const t = review().textContent!;
    expect(t).not.toMatch(/Active roster|IR:|limit|Effective|Team:|Mar \d|replaced|decision|advis/i);
    expect(t).toBe('Move Aaron Able to IR on Your Team?ConfirmCancel');
    fireEvent.click(within(review()).getByRole('button', { name: 'Cancel' }));
    choose('Drop');
    expect(review().textContent).toBe('Drop Aaron Able from Your Team?ConfirmCancel');
  });
});

describe('successful transactions', () => {
  it('Add: the player joins My Team through a dated event and a transaction record; the opponent is untouched', () => {
    const s0 = team(4, 2);
    const box = mount(s0);
    open('Dmitri Dale');
    choose('Add');
    confirm();
    expect(rosterIds(box.state)).toContain('d');
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toEqual([expect.objectContaining({ date: TODAY, status: 'active', txId: expect.any(String) })]);
    expect(box.state.txLog.seq).toBe(s0.txLog.seq + 1);
    expect(box.state.matchup).toEqual(s0.matchup);
    expect(screen.queryByRole('dialog')).toBeNull(); // the card closes after a commit
    expect(box.toast).toHaveBeenCalledTimes(1);
  });
  it('Drop: the entry and its history stay; a dated drop event is added; the lineup seat is refilled by the planner; future events stay', () => {
    const s0 = commit(team(4, 2), [{ kind: 'add', playerId: 'd', date: FUTURE }]);
    const box = mount(s0);
    open('Aaron Able');
    choose('Drop');
    confirm();
    expect(rosterIds(box.state)).toContain('a'); // history is kept: the book entry stays
    const ev = box.state.rosterEvents.filter((e) => e.playerId === 'a');
    expect(ev.at(-1)).toMatchObject({ date: TODAY, status: 'out' });
    expect(ev.length).toBeGreaterThan(s0.rosterEvents.filter((e) => e.playerId === 'a').length);
    expect(box.state.manual[D1]!.lineup).toMatchObject({ 'C#0': 'c', 'G#0': 'gk' });
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'd')).toEqual(s0.rosterEvents.filter((e) => e.playerId === 'd')); // the scheduled add of d is intact
    for (const e of s0.rosterEvents) expect(box.state.rosterEvents).toContainEqual(e); // every earlier event is preserved
    expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
  });
  it('Move to IR and Activate', () => {
    const box = mount(team(4, 2));
    open('Carl Cole');
    choose('Move to IR');
    confirm();
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'c').at(-1)).toMatchObject({ date: TODAY, status: 'ir' });
    expect(box.state.roster.find((e) => e.playerId === 'c')!.onIr).toBe(true);
    open('Bruno Baker');
    choose('Activate');
    confirm();
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'b').at(-1)).toMatchObject({ date: TODAY, status: 'active' });
    expect(box.state.roster.find((e) => e.playerId === 'b')!.onIr).toBe(false);
  });
});

describe('limits and validation: blocked, explained, nothing committed', () => {
  const blocked = (s0: AppState, name: string, action: string, text: RegExp) => {
    const box = mount(s0);
    open(name);
    choose(action);
    expect(within(review()).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(within(review()).getByRole('alert').textContent).toMatch(text);
    expect(box.state).toBe(s0);
  };
  it('Add when the active roster is full', () => blocked(team(3, 2), 'Dmitri Dale', 'Add', /active roster would have 4 players.*limit is 3/i));
  it('Activate when the active roster is full', () => blocked(team(3, 2), 'Bruno Baker', 'Activate', /active roster would have 4 players.*limit is 3/i));
  it('Move to IR when the IR slots are full', () => blocked(team(4, 1), 'Aaron Able', 'Move to IR', /IR would have 2 players.*limit is 1/i));
  it('nothing is dropped or replaced automatically to make room', () => {
    const s0 = team(3, 2);
    const box = mount(s0);
    open('Dmitri Dale');
    choose('Add');
    expect(box.state.roster).toBe(s0.roster);
    expect(box.state.rosterEvents).toBe(s0.rosterEvents);
  });
});

describe('stale reviews', () => {
  const external = (box: HarnessBox, ops: Parameters<typeof commit>[1]) =>
    act(() => box.dispatch({ type: 'rosterTransaction', plan: planFor(box.state, 'me', env, { type: 'apply', ops, enforceLimits: false }) }));
  it('a change under an open review is not committed: the review is recomputed and needs another Confirm', () => {
    const box = mount(team(4, 2));
    open('Aaron Able');
    choose('Drop');
    external(box, [{ kind: 'add', playerId: 'd', date: TODAY }]); // My Team changes while the review is open
    const before = box.state;
    confirm();
    expect(box.state).toBe(before); // nothing was committed
    expect(review().textContent).toMatch(/Your roster changed\. Please confirm again/);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'a' && e.status === 'out')).toHaveLength(0);
    confirm(); // the updated review, confirmed
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'a').at(-1)).toMatchObject({ status: 'out', date: TODAY });
  });
  it('Add of a player who became rostered meanwhile is refused', () => {
    const box = mount(team(4, 2));
    open('Dmitri Dale');
    choose('Add');
    external(box, [{ kind: 'add', playerId: 'd', date: TODAY }]);
    const before = box.state;
    confirm();
    expect(box.state).toBe(before);
    expect(within(review()).getByRole('alert').textContent).toMatch(/already on the roster/);
    expect(within(review()).queryByRole('button', { name: 'Confirm' })).toBeNull();
  });
  it('Drop of a player no longer on the roster is refused', () => {
    const box = mount(team(4, 2));
    open('Aaron Able');
    choose('Drop');
    external(box, [{ kind: 'drop', playerId: 'a', date: TODAY }]);
    const before = box.state;
    confirm();
    expect(box.state).toBe(before);
    expect(within(review()).getByRole('alert').textContent).toMatch(/not on the roster/);
  });
  it('Activate of a player not on IR, and Move to IR of a player who is no longer active, are refused', () => {
    const box = mount(team(4, 2));
    open('Bruno Baker');
    choose('Activate');
    external(box, [{ kind: 'activate', playerId: 'b', date: TODAY }]);
    confirm();
    expect(within(review()).getByRole('alert').textContent).toMatch(/Only a player on IR can be activated/);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Carl Cole');
    choose('Move to IR');
    external(box, [{ kind: 'drop', playerId: 'c', date: TODAY }]);
    confirm();
    expect(within(review()).getByRole('alert').textContent).toMatch(/Only an active player can move to IR/);
  });
  it('a double click commits exactly once', () => {
    const box = mount(team(4, 2));
    open('Aaron Able');
    choose('Drop');
    const btn = within(review()).getByRole('button', { name: 'Confirm' });
    const seq = box.state.txLog.seq;
    act(() => {
      btn.click();
      btn.click();
    });
    expect(box.state.txLog.seq).toBe(seq + 1);
    expect(box.state.rosterEvents.filter((e) => e.playerId === 'a' && e.status === 'out')).toHaveLength(1);
    expect(box.toast).toHaveBeenCalledTimes(1);
  });
});

describe('context isolation: only a normal card can change My Team', () => {
  const asOpponent = (root: AppCtx) => opponentRosterCtx(root);
  const lineupOf = (key: 'me' | 'opponent') => (root: AppCtx) => teamEditorCtx(root, buildTeamModel(root, key), [], []);
  it('Matchup Planner, own side (lineup editor): no actions', () => {
    render(<Host espn={ALL_OUT} initial={team()} box={{}}><Scoped scope={lineupOf('me')}><Names /></Scoped><PlayerCardHost /></Host>);
    open('Aaron Able');
    expect(card().getAttribute('data-target')).toBe('none');
    expect(actions()).toBeNull();
  });
  it('Matchup Planner, opponent side (roster entry and lineup editor): no actions, and never My Team', () => {
    for (const scope of [asOpponent, lineupOf('opponent')]) {
      const box: Partial<HarnessBox> = {};
      render(<Host espn={ALL_OUT} initial={team()} box={box}><Scoped scope={scope}><Names /></Scoped><PlayerCardHost /></Host>);
      for (const name of ['Xavier Xu', 'Yuri Young', 'Dmitri Dale']) {
        open(name);
        expect(card().getAttribute('data-target')).toBe('none');
        expect(actions()).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      }
      cleanup();
    }
  });
  it('an opponent-named or conflicting name falls closed, not back to My Team', () => {
    const s0 = team();
    mount(s0, <><Names team="opponent" /><Scoped scope={asOpponent}><Names team="me" /></Scoped></>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Aaron Able' })[0]!);
    expect(card().getAttribute('data-target')).toBe('none');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Aaron Able' })[1]!);
    expect(card().getAttribute('data-target')).toBe('none');
    expect(card().getAttribute('data-read-only')).toBe('true');
  });
  it('read-only names (Matchup Results, Trade Lab) offer no actions', () => {
    mount(team(), <Names readOnly />);
    open('Aaron Able');
    noActionsCheck();
  });
  function noActionsCheck() {
    expect(card().getAttribute('data-target')).toBe('none');
    expect(actions()).toBeNull();
  }
  it('Trade Lab exploration cards offer no actions, and Update Roster still applies the simulated trade to My Team', () => {
    const box: Partial<HarnessBox> = {};
    const s0 = { ...team(), scenario: { adds: ['x'], drops: ['a'] } };
    render(<Host espn={ALL_OUT} initial={s0} box={box}><TradesView onGoRoster={() => {}} /><PlayerCardHost /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Xavier Xu' }));
    noActionsCheck();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Trade' }));
    const summary = document.querySelector('.trade-summary') as HTMLElement;
    fireEvent.click(within(summary).getByRole('button', { name: 'Aaron Able' }));
    noActionsCheck();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(box.state!.roster.map((e) => e.playerId)).toEqual(s0.roster.map((e) => e.playerId)); // exploring changed nothing
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Update Roster' }));
    expect(box.state!.roster.map((e) => e.playerId)).toContain('x');
    expect(box.state!.roster.map((e) => e.playerId)).not.toContain('a');
    expect(box.state!.scenario).toEqual({ adds: [], drops: [] });
  });
  it('Matchup Planner Results lines offer no actions', () => {
    const box: Partial<HarnessBox> = {};
    const s0 = reducer(team(), { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['gx'] } });
    render(<Host initial={s0} box={box}><MatchupView onGoSettings={() => {}} onGoRoster={() => {}} onGoLineup={() => {}} /><PlayerCardHost /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Daily Lineup' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Matchup' }));
    for (const sel of ['.pp-side.pp-in .pp-line .name-link', '.pp-side.pp-out .pp-line .name-link']) {
      const el = document.querySelector(sel) as HTMLElement | null;
      expect(el).toBeTruthy();
      act(() => el!.click());
      noActionsCheck();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    }
    expect(box.state!.roster).toBe(s0.roster);
  });
  it('a page that does not allow My Team changes (Matchup Planner, Trade Lab) suppresses them even for a normal name', () => {
    const box: Partial<HarnessBox> = {};
    render(<Host espn={ALL_OUT} initial={team()} box={box}><PlayerCardProvider actionsAllowed={false}><Names /><PlayerCardHost /></PlayerCardProvider></Host>);
    open('Aaron Able');
    noActionsCheck();
  });
  it('navigating to another page closes the card and its review, so a review cannot be confirmed in another context', () => {
    const box: Partial<HarnessBox> = {};
    let setKey: (k: string) => void = () => {};
    function Nav() {
      const [key, set] = useState('roster');
      setKey = set;
      return <PlayerCardProvider contextKey={key}><Names /><PlayerCardHost /></PlayerCardProvider>;
    }
    render(<Host espn={ALL_OUT} initial={team()} box={box}><Nav /></Host>);
    open('Aaron Able');
    choose('Drop');
    const before = box.state!;
    act(() => setKey('matchup'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box.state).toBe(before);
  });
  it('the root dispatch is never reached by the opponent’s roster: My Team actions leave matchup.opponent exactly as it was', () => {
    const s0 = team(4, 2);
    const box = mount(s0);
    open('Aaron Able');
    choose('Drop');
    confirm();
    expect(box.state.matchup.opponent).toBe(s0.matchup.opponent);
  });
});

describe('ownership wording and styling (2026-12-14)', () => {
  const chipTexts = () => [...card().querySelectorAll('.card-chip')].map((c) => c.textContent);
  it('a player on My Team (active or IR) reads "Your Team"; nobody reads "On roster" or "Not on roster"', () => {
    mount(team());
    for (const name of ['Aaron Able', 'Bruno Baker']) {
      open(name);
      expect(chipTexts()).toEqual(['Your Team']);
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    }
    open('Dmitri Dale');
    expect(chipTexts()).toEqual([]); // not known to belong to anyone: no claim that he is a free agent
    expect(card().textContent).not.toMatch(/On roster|Not on roster|free agent/i);
  });
  it('an owned card shows the saved team name, and renaming updates it without a reload', () => {
    const box = mount(reducer(team(), { type: 'setTeamName', name: 'The Podfather II' }));
    open('Aaron Able');
    expect(chipTexts()).toEqual(['The Podfather II']);
    act(() => box.dispatch({ type: 'setTeamName', name: 'Renamed' }));
    expect(chipTexts()).toEqual(['Renamed']);
    act(() => box.dispatch({ type: 'setTeamName', name: '' }));
    expect(chipTexts()).toEqual(['Your Team']);
    expect(box.state.teamName).toBe(''); // read from the one stored value; nothing duplicated
  });
  it('the Add button reads exactly "Add"', () => {
    mount(team());
    open('Dmitri Dale');
    expect(actionNames()).toEqual(['Add']);
    expect(within(actions()!).getByRole('button').textContent).toBe('Add');
  });
  it('Drop (13px) and Move to IR (15px) icons are drawn a little larger than Add’s 12px, as their artwork is lighter', () => {
    mount(team());
    open('Aaron Able');
    for (const [label, size] of [['Drop', '13'], ['Move to IR', '15']]) {
      const svg = within(actions()!).getByRole('button', { name: label! }).querySelector('svg')!;
      expect(svg.getAttribute('width')).toBe(size);
      expect(svg.getAttribute('height')).toBe(size);
    }
  });
  it('a player who is only in the Matchup Planner scenario opponent’s pool is not shown as owned by anyone on a normal card', () => {
    mount(team());
    open('Xavier Xu'); // x is in matchup.opponent.roster
    expect(chipTexts()).toEqual([]);
    expect(card().textContent).not.toMatch(/Opponent/);
    expect(actionNames()).toEqual(['Add']);
  });
  it('the four actions have their own treatments: Add green with a plus, Drop destructive with a minus, IR and Activate distinct', () => {
    mount(team());
    const cls = (label: string) => within(actions()!).getByRole('button', { name: label }).className;
    open('Dmitri Dale');
    expect(cls('Add')).toContain('act-add');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Aaron Able');
    expect(cls('Drop')).toContain('danger');
    expect(cls('Move to IR')).toContain('act-ir');
    for (const b of within(actions()!).getAllByRole('button')) expect(b.querySelector('svg')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    open('Bruno Baker');
    expect(cls('Activate')).toContain('act-activate');
  });
});
