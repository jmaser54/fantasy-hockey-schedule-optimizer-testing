// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { buildTeamModel, opponentRosterCtx, teamEditorCtx } from './matchupScope.ts';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { MatchupView } from './Matchup.tsx';
import { PlayerCardHost, PlayerName } from './PlayerCard.tsx';
import { TradesView } from './Trades.tsx';
import { Host, league, players, schedule, seeded, type HarnessBox } from './simHarness.tsx';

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
const NAMES: Record<string, [number, string]> = { a: [1, 'Aaron Able'], b: [2, 'Bruno Baker'], c: [3, 'Carl Cole'], x: [11, 'Xavier Xu'], y: [12, 'Yuri Young'], z: [13, 'Zane Zed'] };
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => players.find((p) => p.id === id) };

/** The saved state: mine = a (active), b (IR), c (not owned); the opponent's pool = x (active), y (IR), a is NOT on it, z is not on it. */
function base(extra?: (s: AppState) => AppState): AppState {
  let s = reducer({ ...initialState(), league }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'gk'] });
  s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y'] } });
  s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'updateEntry', id: 'y', patch: { onIr: true } } });
  return extra ? extra(s) : s;
}
const commit = (s: AppState, side: 'me' | 'opponent', ops: { kind: 'add' | 'drop' | 'toIr' | 'activate'; playerId: string; date: string }[]) =>
  reducer(s, { type: 'rosterTransaction', plan: planFor(s, side, env, { type: 'apply', ops, enforceLimits: false }), today: TODAY });

/** Names for every test player, rendered with the given props, in whatever context surrounds them. */
function Names(props: { team?: 'me' | 'opponent'; readOnly?: boolean }) {
  return (
    <ul>
      {Object.entries(NAMES).map(([id, [nhlId, name]]) => (
        <li key={id}><PlayerName nhlId={nhlId} name={name} {...props} /></li>
      ))}
    </ul>
  );
}
/** Renders `children` inside the context `scope` derives from the app's own, with the Player Card host mounted at the root as App does. */
function Scoped({ scope, children }: { scope?: (root: AppCtx) => AppCtx; children: React.ReactNode }) {
  const root = useApp();
  return <Ctx.Provider value={scope ? scope(root) : root}>{children}</Ctx.Provider>;
}
function mount(initial: AppState, ui: React.ReactNode, box: Partial<HarnessBox> = {}) {
  render(<Host initial={initial} box={box}>{ui}<PlayerCardHost /></Host>);
  return box;
}
const open = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const card = () => screen.getByRole('dialog');
const chips = () => [...card().querySelectorAll('.card-chip')].map((c) => c.textContent);
const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close' }));
const asOpponent = (root: AppCtx) => opponentRosterCtx(root);
const lineupOf = (key: 'me' | 'opponent') => (root: AppCtx) => teamEditorCtx(root, buildTeamModel(root, key), [], []);

describe('Player Card: the user’s team is the default', () => {
  it('a name opened with no team context is the user’s card: active, IR and unowned players', () => {
    mount(base(), <Names />);
    for (const [name, status] of [['Aaron Able', 'Your Team'], ['Bruno Baker', 'Your Team'], ['Carl Cole', null]] as const) {
      open(name);
      expect(card().getAttribute('data-team')).toBe('me');
      expect(chips()).toEqual(status ? [status] : []);
      close();
    }
  });
  it('shows no [IR] badge beside the positions, whatever the roster timeline says (IR placement is a roster decision, not a health status)', () => {
    // b's entry says IR, but the timeline activated him today
    const s = commit(base(), 'me', [{ kind: 'activate', playerId: 'b', date: TODAY }]);
    mount(s, <Names />);
    open('Bruno Baker');
    expect(chips()).toEqual(['Your Team']);
    expect(card().querySelector('.card-ir')).toBeNull();
  });
  it('a player placed on IR shows no [IR] badge on the card', () => {
    const s = commit(base(), 'me', [{ kind: 'toIr', playerId: 'a', date: TODAY }]);
    mount(s, <Names />);
    open('Aaron Able');
    expect(card().querySelector('.card-ir')).toBeNull();
    expect(card().textContent).not.toContain('[IR]');
  });
  it('a card opened from the user’s own Matchup Planner lineup is the user’s card', () => {
    mount(base(), <Scoped scope={lineupOf('me')}><Names /></Scoped>);
    open('Aaron Able');
    expect(card().getAttribute('data-team')).toBe('me');
    expect(card().getAttribute('data-read-only')).toBe('false');
    expect(chips()).toEqual(['Your Team']);
  });
});

describe('Player Card: explicit opponent context', () => {
  it('the opponent’s roster entry opens the opponent’s card: active, IR and unowned players against the opponent’s pool', () => {
    mount(base(), <Scoped scope={asOpponent}><Names /></Scoped>);
    for (const [name, status] of [['Xavier Xu', 'On roster'], ['Yuri Young', 'IR'], ['Zane Zed', 'Not on roster']] as const) {
      open(name);
      expect(card().getAttribute('data-team')).toBe('opponent');
      expect(chips()).toEqual(['Opponent’s team', status]);
      expect(card().textContent).not.toContain('[IR]');
      close();
    }
  });
  it('the opponent’s lineup editor opens the opponent’s card too', () => {
    mount(base(), <Scoped scope={lineupOf('opponent')}><Names /></Scoped>);
    open('Yuri Young');
    expect(card().getAttribute('data-team')).toBe('opponent');
    expect(chips()).toEqual(['Opponent’s team', 'IR']);
  });
  it('an opponent card never reads the user’s roster: the user’s players are not on the opponent’s team, whatever their status for the user', () => {
    mount(base(), <Scoped scope={asOpponent}><Names /></Scoped>);
    open('Aaron Able'); // active for the user
    expect(chips()).toEqual(['Opponent’s team', 'Not on roster']);
    close();
    open('Bruno Baker'); // on the user's IR
    expect(chips()).toEqual(['Opponent’s team', 'Not on roster']);
    expect(card().querySelector('.card-ir')).toBeNull();
  });
  it('and the user’s card never reads the opponent’s pool', () => {
    mount(base(), <Names />);
    open('Xavier Xu');
    expect(card().getAttribute('data-team')).toBe('me');
    expect(chips()).toEqual([]);
  });
  it('the opponent’s scheduled additions and drops show beside the current status, and are the opponent’s own', () => {
    let s = commit(base(), 'opponent', [{ kind: 'drop', playerId: 'x', date: FUTURE }, { kind: 'add', playerId: 'z', date: FUTURE }]);
    s = commit(s, 'me', [{ kind: 'drop', playerId: 'a', date: '2099-02-01' }]);
    mount(s, <><Scoped scope={asOpponent}><Names /></Scoped><Names /></>);
    const opp = screen.getAllByRole('button', { name: 'Xavier Xu' })[0]!;
    fireEvent.click(opp);
    expect(chips()).toEqual(['Opponent’s team', 'On roster', 'Drop scheduled Jan 10']);
    close();
    fireEvent.click(screen.getAllByRole('button', { name: 'Zane Zed' })[0]!);
    expect(chips()).toEqual(['Opponent’s team', 'Not on roster', 'Add scheduled Jan 10']);
    close();
    // the user's own cards have only the user's schedule
    fireEvent.click(screen.getAllByRole('button', { name: 'Aaron Able' })[1]!);
    expect(chips()).toEqual(['Your Team', 'Drop scheduled Feb 1']);
    close();
    fireEvent.click(screen.getAllByRole('button', { name: 'Xavier Xu' })[1]!);
    expect(chips()).toEqual([]);
  });
  it('the user’s scheduled addition: not on the roster yet', () => {
    mount(commit(base(), 'me', [{ kind: 'add', playerId: 'c', date: FUTURE }]), <Names />);
    open('Carl Cole');
    expect(chips()).toEqual(['Add scheduled Jan 10']);
  });
});

describe('Player Card: ambiguous or missing context is the user’s team, and cannot be changed', () => {
  it('an opponent-scoped view whose name says "me" (or the reverse) is the user’s card, read-only', () => {
    mount(base(), <Scoped scope={asOpponent}><Names team="me" /></Scoped>);
    open('Xavier Xu');
    expect(card().getAttribute('data-team')).toBe('me');
    expect(card().getAttribute('data-read-only')).toBe('true');
    expect(chips()).toEqual([]); // never the opponent's roster
  });
  it('a name outside the Matchup Planner cannot select the opponent by itself being given an unknown team', () => {
    mount(base(), <Names team={'them' as never} />);
    open('Xavier Xu');
    expect(card().getAttribute('data-team')).toBe('me');
  });
  it('an explicit opponent name (Matchup Results) is the opponent’s card', () => {
    mount(base(), <Names team="opponent" readOnly />);
    open('Yuri Young');
    expect(card().getAttribute('data-team')).toBe('opponent');
    expect(card().getAttribute('data-read-only')).toBe('true');
    expect(chips()).toEqual(['Opponent’s team', 'IR']);
  });
});

describe('Player Card: legacy and replaced ids', () => {
  it('a roster saved under an older id resolves to the same player, for the user and for the opponent', () => {
    // the saved entries use espn-ids; the directory resolves them to the nhl players (a = nhl 1, x = nhl 11)
    const legacy = { ...base(), roster: [{ playerId: 'espn-1', onIr: true }], matchup: { ...base().matchup, opponent: { ...base().matchup.opponent, roster: [{ playerId: 'espn-11', onIr: false }] } } } as AppState;
    const alias = (root: AppCtx): AppCtx => ({ ...root, resolve: (id: string) => root.resolve(id) ?? (id === 'espn-1' ? root.resolve('a') : id === 'espn-11' ? root.resolve('x') : undefined) });
    render(<Host initial={legacy} box={{}}><Scoped scope={alias}><Names /><Scoped scope={asOpponent}><Names /></Scoped><PlayerCardHost /></Scoped></Host>);
    fireEvent.click(screen.getAllByRole('button', { name: 'Aaron Able' })[0]!);
    expect(chips()).toEqual(['Your Team']);
    close();
    fireEvent.click(screen.getAllByRole('button', { name: 'Xavier Xu' })[1]!);
    expect(chips()).toEqual(['Opponent’s team', 'On roster']);
  });
});

describe('Player Card: read-only surfaces', () => {
  it('Trade Lab names open a card that offers no roster changes, and the trade is still applied by Update Roster', () => {
    const box: Partial<HarnessBox> = {};
    const initial = seeded((s) => ({ ...s, scenario: { adds: ['x'], drops: ['a'] } }));
    render(<Host initial={initial} box={box}><TradesView onGoRoster={() => {}} /><PlayerCardHost /></Host>);
    // the builder's own lists
    fireEvent.click(screen.getByRole('button', { name: 'Xavier Xu' }));
    expect(card().getAttribute('data-read-only')).toBe('true');
    expect(card().getAttribute('data-team')).toBe('me');
    close();
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Trade' }));
    // the results' trade summary
    const summary = document.querySelector('.trade-summary') as HTMLElement;
    fireEvent.click(within(summary).getByRole('button', { name: 'Aaron Able' }));
    expect(card().getAttribute('data-read-only')).toBe('true');
    expect(chips()).toEqual(['Your Team']);
    close();
    expect(box.state!.roster.map((e) => e.playerId)).toEqual(['a', 'b', 'c', 'gk']); // exploring changed nothing
    // Update Roster still applies the simulated trade to the real roster
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Update Roster' }));
    expect(box.state!.roster.map((e) => e.playerId)).not.toContain('a');
    expect(box.state!.roster.map((e) => e.playerId)).toContain('x');
    expect(box.state!.scenario).toEqual({ adds: [], drops: [] });
  });
  it('Matchup Results lines open read-only cards for the team each line belongs to', () => {
    const box: Partial<HarnessBox> = {};
    const s0 = reducer(seeded(), { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'gx'] } });
    render(<Host initial={s0} box={box}><MatchupView onGoSettings={() => {}} /><PlayerCardHost /></Host>);
    fireEvent.click(screen.getByRole('button', { name: 'Lineups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Simulate Matchup' }));
    const mine = document.querySelector('.pp-side.pp-in .pp-line .name-link') as HTMLElement | null;
    const theirs = document.querySelector('.pp-side.pp-out .pp-line .name-link') as HTMLElement | null;
    expect(mine && theirs).toBeTruthy();
    act(() => mine!.click());
    expect(card().getAttribute('data-team')).toBe('me');
    expect(card().getAttribute('data-read-only')).toBe('true');
    close();
    act(() => theirs!.click());
    expect(card().getAttribute('data-team')).toBe('opponent');
    expect(card().getAttribute('data-read-only')).toBe('true');
    expect(chips()[0]).toBe('Opponent’s team');
  });
});

describe('Batch 3A adds no roster changes', () => {
  const src = (f: string) => readFileSync(join(process.cwd(), 'src/ui', f), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
  it('every name in Matchup Results and Trade Lab is read-only', () => {
    for (const f of ['MatchupResults.tsx', 'Trades.tsx', 'TradeImpact.tsx']) {
      const tags = src(f).match(/<PlayerName\b[^>]*\/>/g) ?? [];
      expect(tags.length, f).toBeGreaterThan(0);
      for (const t of tags) expect(t, `${f}: ${t}`).toMatch(/\breadOnly\b/);
    }
  });
  it('the Player Card itself dispatches nothing and plans nothing', () => {
    const card = src('PlayerCard.tsx');
    expect(card).not.toMatch(/\bdispatch\b|\btransact\w*\b|rosterTransaction|planRosterTransaction/);
  });
});
