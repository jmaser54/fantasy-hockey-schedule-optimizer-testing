// @vitest-environment jsdom
/** R1 (owner request 2026-12-28): the planner's copy of an EMPTY My Team is made again by itself once My Team has players, and only while the user has never edited it. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, initialState, reducer, serialize, type Action, type AppState } from '../state/appState.ts';
import { scenarioChanged } from '../state/matchupScenarios.ts';
import { addDays, easternToday } from '../domain/dates.ts';
import { planFor } from '../state/rosterRouting.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { D1, Host, league, players, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const empty = (): AppState => ({ ...initialState(), league });
const add = (...ids: string[]): Action => ({ type: 'addPlayers', source: 'import', ids });
const mine = (action: Extract<Action, { type: 'matchupOpponentRoster' }>['action']): Action => ({ type: 'matchupOpponentRoster', team: 'me', action });
const ids = (list: { playerId: string }[] | undefined) => (list ?? []).map((e) => e.playerId).sort();
const reload = (s: AppState) => deserialize(serialize(s)).state;

function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  const view = (show: boolean) => <Host initial={initial} box={box} current show={show}><MatchupView onGoSettings={vi.fn()} /></Host>;
  const r = render(view(true));
  const show = (on: boolean) => r.rerender(view(on));
  const go = (a: Action) => act(() => box.dispatch!(a));
  return { box: box as HarnessBox, show, go, me: () => box.state!.matchup.me };
}

describe('an untouched copy of an empty My Team', () => {
  it('the reported defect: planner opened first, players added to My Team later, planner opened again', () => {
    const { show, go, me } = mount(empty());
    expect(me().roster).toEqual([]);
    show(false); // to Teams
    go(add('a', 'b', 'gk'));
    expect(me().roster).toEqual([]); // nothing happens until the planner is shown
    show(true);
    expect(ids(me().roster)).toEqual(['a', 'b', 'gk']);
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    expect(screen.queryByRole('button', { name: 'Sync from My Team' })).toBeNull(); // in step
    go({ type: 'matchupOpponentRoster', action: add('x') as never });
    fireEvent.click(screen.getByRole('button', { name: 'Set Lineups' }));
    expect(screen.queryByText('Add your players first')).toBeNull();
  });

  it('also after a reload in between', () => {
    const first = mount(empty());
    const saved = reducer(reload(first.box.state), add('a'));
    cleanup();
    expect(ids(mount(reload(saved)).me().roster)).toEqual(['a']);
  });

  it('My Team still empty: nothing changes', () => {
    const { box, show, go } = mount(empty());
    const before = box.state;
    show(false);
    show(true);
    go({ type: 'matchupCopyMyTeam' });
    expect(box.state).toBe(before);
  });

  it('works when My Team was emptied through dated transactions', () => {
    const today = easternToday();
    let s = reducer(empty(), add('a'));
    s = { ...s, rosterEvents: [{ playerId: 'a', date: addDays(today, -3), status: 'out', id: 'e1', txId: 't1' }] as never };
    const { show, go, me } = mount(s);
    expect(me().untouchedEmpty).toBe(true);
    show(false);
    go(add('b'));
    show(true);
    expect(ids(me().roster)).toEqual(['a', 'b']); // the book, history included, as every copy
    expect(me().untouchedEmpty).toBeUndefined();
  });

  it('is filled once: later My Team changes wait for Sync, and visits and reloads change nothing', () => {
    const { box, show, go, me } = mount(empty());
    show(false);
    go(add('a'));
    show(true);
    const copy = me();
    go(add('b'));
    show(false);
    show(true);
    expect(me()).toBe(copy);
    fireEvent.click(screen.getByRole('button', { name: 'My Team' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sync from My Team' })); // still there, still works
    expect(ids(me().roster)).toEqual(['a', 'b']);
    const saved = reload(box.state);
    cleanup();
    expect(mount(saved).me()).toEqual(saved.matchup.me);
  });

  it('sets no lineup and moves nobody to or from IR; My Team, its lineups and Trade Lab are only read', () => {
    const { box, show, go, me } = mount(empty());
    show(false);
    go(add('a', 'b', 'gk'));
    go({ type: 'updateEntry', id: 'b', patch: { onIr: true } });
    go({ type: 'setManual', date: D1, override: { start: [], sit: [], lineup: { 'C-1': null } } } as Action); // an intentional vacancy
    const mineOnly = (s: AppState) => JSON.stringify({ ...s, matchup: null });
    const before = mineOnly(box.state);
    const irBefore = box.state.roster.map((e) => [e.playerId, e.onIr]);
    show(true);
    expect(me().roster!.map((e) => [e.playerId, e.onIr])).toEqual(irBefore);
    expect(irBefore).toContainEqual(['b', true]);
    expect(me().overrides).toEqual({});
    expect(mineOnly(box.state)).toBe(before);
  });
});

describe('never refilled', () => {
  it('a roster with players', () => {
    const { show, go, me } = mount(seeded());
    const copy = me();
    show(false);
    go(add('x'));
    show(true);
    expect(me()).toBe(copy);
  });

  it('a copied roster the user cleared', () => {
    const { show, go, me } = mount(seeded());
    go(mine({ type: 'clearRoster' }));
    show(false);
    go(add('x'));
    show(true);
    expect(me().roster).toEqual([]);
  });

  it.each<[string, Action]>([['cleared', mine({ type: 'clearRoster' })], ['removed one by one', mine({ type: 'removePlayer', id: 'z' })]])('players imported into the empty copy, then %s, also after a reload', (_n, undo) => {
    const first = mount(empty());
    first.go(mine(add('z') as never));
    first.go(undo);
    expect(first.me().roster).toEqual([]); // looks exactly like the untouched copy
    const saved = reducer(reload(first.box.state), add('a'));
    cleanup();
    expect(mount(saved).me().roster).toEqual([]);
  });

  it('a player added by a planner transaction (the Lineups page), then dropped the same day, also after a reload', () => {
    const { box, go, me } = mount(empty());
    const today = easternToday();
    const by = new Map(players.map((p) => [p.id, p]));
    const run = (kind: 'add' | 'drop') => {
      const plan = planFor(box.state, 'mine', { today, schedule, slots: league.slots, resolve: (id) => by.get(id) }, { type: 'apply', ops: [{ kind, playerId: 'z', date: today }] });
      expect(plan.valid).toBe(true);
      go({ type: 'rosterTransaction', plan });
    };
    run('add');
    expect(ids(me().roster)).toEqual(['z']);
    expect(me().untouchedEmpty).toBeUndefined();
    run('drop');
    const saved = reducer(reload(box.state), add('a'));
    cleanup();
    const again = mount(saved).me();
    expect(entriesOn(again.roster!, again.events ?? [], today)).toEqual([]);
    expect(ids(again.roster)).not.toContain('a');
  });

  it('an empty copy saved before the marker existed: it cannot be told from a cleared one', () => {
    const s = reducer(empty(), add('a'));
    const { me } = mount({ ...s, matchup: { ...s.matchup, me: { ...s.matchup.me, roster: [], stamp: '0:45h' } } });
    expect(me().roster).toEqual([]);
  });

  it('saved scenarios, and the matchup while one is open', () => {
    const { box, show, go, me } = mount(empty());
    go({ type: 'matchupOpponentRoster', action: add('x') as never });
    go({ type: 'matchupScenarioSaveNew', id: 'sc-1', name: 'One', savedAt: '2026-12-28T00:00:00.000Z' });
    const list = JSON.stringify(box.state.matchupScenarios);
    expect(list).not.toContain('untouchedEmpty');
    expect(scenarioChanged(box.state.matchup, undefined, box.state.matchupScenarios[0]!)).toBe(false);
    show(false);
    go(add('a'));
    show(true);
    expect(me().roster).toEqual([]);
    expect(JSON.stringify(box.state.matchupScenarios)).toBe(list);
    go({ type: 'matchupNew' }); // a new matchup copies My Team as always
    expect(ids(me().roster)).toEqual(['a']);
    go({ type: 'matchupScenarioOpen', id: 'sc-1' });
    expect(me().roster).toEqual([]);
    expect(JSON.stringify(box.state.matchupScenarios)).toBe(list);
  });
});
