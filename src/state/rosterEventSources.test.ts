import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { initialState, reducer, type Action, type AppState } from './appState.ts';

/**
 * Who may create, change or delete roster events (Matchup Planner 2.0, Batch 2). The UI may dispatch the membership actions only from the sites listed here; every other site is a failure,
 * so a new legacy path cannot bypass the effective-dated rules. Update the table only together with docs/PROJECT_SOURCE_OF_TRUTH.md "Roster timeline".
 */
const uiFiles = (dir = join(__dirname, '..', 'ui')): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? uiFiles(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) && !/\.test\.|simHarness/.test(e.name) ? [join(dir, e.name)] : []));
const sources = uiFiles().map((f) => ({ name: f.split('/').pop()!, text: readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n') }));
const count = (re: RegExp) => Object.fromEntries(sources.map((s) => [s.name, (s.text.match(re) ?? []).length]).filter(([, n]) => (n as number) > 0));

describe('roster event sources: UI dispatch sites', () => {
  it('addPlayers is import-only: every dispatch names source: import, and only the paste/screenshot import sites use it', () => {
    const all = sources.flatMap((s) => s.text.match(/type: 'addPlayers'(?! \|)[^}]*/g) ?? []);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((m) => /source: 'import'/.test(m))).toBe(true);
    expect(count(/type: 'addPlayers'(?! \|)/g)).toEqual({ 'Roster.tsx': 2 }); // importText, the import review's Done
  });
  it('search, custom-player and opponent search additions are roster transactions', () => {
    expect(count(/kind: 'add'/g)).toEqual({ 'Roster.tsx': 2, 'Matchup.tsx': 1 });
    // CardActions.tsx (Batch 2): the Player Card's My Team actions, planned by the shared planner and committed only from the card's Confirm. GuidedAdd.tsx (Batch 3): the guided full-roster Add, one combined planner transaction committed only from its final Confirm.
    expect(count(/type: 'rosterTransaction'/g)).toEqual({ 'Roster.tsx': 2, 'Matchup.tsx': 1, 'CardActions.tsx': 1, 'GuidedAdd.tsx': 1 });
  });
  it('legacy membership actions are dispatched only from the documented sites', () => {
    expect(count(/type: 'removePlayer'/g)).toEqual({ 'Roster.tsx': 2 }); // the ✕ buttons: routed to a drop on a save with a timeline
    expect(count(/type: 'applyIrChange'/g)).toEqual({ 'Lineup.tsx': 1 }); // routed to an IR move
    expect(count(/type: 'scenarioApply'/g)).toEqual({ 'Trades.tsx': 1 }); // routed to one multi-operation transaction
    expect(count(/type: 'clearRoster'/g)).toEqual({ 'Roster.tsx': 1 }); // a deliberate full reset; keeps history on a save with a timeline
    expect(count(/type: 'replacePlayer'/g)).toEqual({ 'App.tsx': 1 }); // an id change, not membership
    expect(count(/type: 'matchupReplaceId'/g)).toEqual({ 'App.tsx': 1 });
    // updateEntry: stars, position overrides (common.tsx, Roster.tsx) and the IR select (routed).
    expect(count(/type: 'updateEntry'/g)).toEqual({ 'common.tsx': 1, 'Roster.tsx': 3 });
    expect(sources.find((s) => s.name === 'Roster.tsx')!.text.match(/type: 'updateEntry'[^)]*onIr/g)).toHaveLength(1);
  });
  it('the app’s dispatch routes the legacy membership actions through the planner, and the opponent’s scope does the same', () => {
    expect(sources.find((s) => s.name === 'App.tsx')!.text).toMatch(/routeRosterAction\(storedRef\.current, a/);
    expect(sources.find((s) => s.name === 'matchupScope.ts')!.text).toMatch(/routeRosterAction\(root\.state, a, .*'opponent'\)/);
  });
});

/** @ts-expect-error: addPlayers without a source does not typecheck (npm run typecheck covers this file). */
export const noSource = (): Action => ({ type: 'addPlayers', ids: ['x'] });

describe('roster event sources: the reducer', () => {
  const base = (): AppState => ({
    ...initialState(),
    league: { rosterSize: 5, irSlots: 1, slots: initialState().league.slots },
    roster: [{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: false }],
    rosterEvents: [{ playerId: 'a', date: null, status: 'active' }, { playerId: 'a', date: '2027-03-05', status: 'out' }],
  });
  it('only the membership actions can change roster events; everything else leaves them untouched', () => {
    const s = base();
    const others: Action[] = [
      { type: 'select', selection: 'all' },
      { type: 'setLeague', league: s.league },
      { type: 'setManual', date: '2027-03-02', override: { start: ['a'], sit: [] } },
      { type: 'clearManual' },
      { type: 'updateEntry', id: 'a', patch: { preferred: true } },
      { type: 'addCustomPlayer', player: { id: 'x', name: 'x', team: 'AAA', positions: ['C'] } as never },
      { type: 'scenario', scenario: { drops: ['b'], adds: [] } },
      { type: 'matchupNew' },
      { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['q'] } },
      { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'q' } },
    ];
    for (const a of others) expect(reducer(s, a).rosterEvents, a.type).toBe(s.rosterEvents);
  });
  it('the user’s events and the opponent’s are separate lists: an opponent action never reaches the user’s and the reverse', () => {
    const s = { ...base(), matchup: { ...base().matchup, opponent: { ...base().matchup.opponent, roster: [{ playerId: 'q', onIr: false }], events: [{ playerId: 'q', date: null, status: 'active' as const }] } } };
    const dropped = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'removePlayer', id: 'q', date: '2027-03-05' } });
    expect(dropped.rosterEvents).toBe(s.rosterEvents);
    expect(dropped.matchup.opponent.events!.at(-1)).toEqual({ playerId: 'q', date: '2027-03-05', status: 'out' });
    expect(dropped.matchup.opponent.roster).toHaveLength(1); // dated, never deleted
    const mine = reducer(s, { type: 'removePlayer', id: 'b', date: '2027-03-05' });
    expect(mine.matchup.opponent).toBe(s.matchup.opponent);
  });
});
