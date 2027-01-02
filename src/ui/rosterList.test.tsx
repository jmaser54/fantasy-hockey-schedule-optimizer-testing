// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { planFor } from '../state/rosterRouting.ts';
import { Ctx, useApp, type AppCtx } from './context.ts';
import { opponentRosterCtx } from './matchupScope.ts';
import { PlayerCardHost } from './PlayerCard.tsx';
import { RosterView } from './Roster.tsx';
import { Host, league, players, schedule, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

afterEach(cleanup);
/** Fantasy IR needs an explicit injury designation (injuryIrEligibility.test.ts covers the rule): these tests are about limits and confirmations, so every player is reported OUT. */
const ALL_OUT = Object.fromEntries(players.map((q) => [q.id, 'OUT']));

const TODAY = easternToday();
const env = { today: TODAY, schedule, slots: league.slots, resolve: (id: string) => { const p = players.find((q) => q.id === id); return p && { ...p, injuryStatus: 'OUT' }; } };

/** My Team: a, c, gk active and b on IR. Limits: roster 4, IR 2 unless given. */
function team(roster = 4, ir = 2): AppState {
  let s: AppState = { ...initialState(), league: { ...league, rosterSize: roster, irSlots: ir } };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c', 'gk', 'b'] });
  return reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
}
function Scoped({ scope, children }: { scope: (root: AppCtx) => AppCtx; children: React.ReactNode }) {
  const root = useApp();
  return <Ctx.Provider value={scope(root)}>{children}</Ctx.Provider>;
}
function mount(s: AppState, scope?: (root: AppCtx) => AppCtx) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={ALL_OUT} initial={s} box={box}>{scope ? <Scoped scope={scope}><RosterView /></Scoped> : <RosterView />}<PlayerCardHost /></Host>);
  return box as HarnessBox;
}
const rows = () => [...document.querySelectorAll<HTMLElement>('.rrow')];
const row = (name: string) => rows().find((r) => r.textContent!.includes(name))!;
const btn = (r: HTMLElement, name: string | RegExp) => within(r).getByRole('button', { name });
const region = () => screen.getByRole('region', { name: /^Confirm:/ });
const external = (box: HarnessBox, ops: { kind: 'add' | 'drop' | 'toIr' | 'activate'; playerId: string; date: string }[]) =>
  act(() => box.dispatch({ type: 'rosterTransaction', plan: planFor(box.state, 'me', env, { type: 'apply', ops, enforceLimits: false }) }));

describe('My Team rows (Batch B)', () => {
  it('My Team rows have stars, and the footer keeps the full star and IR hint (visual audit 2026-12-18)', () => {
    mount(team());
    expect(rows()[0]!.querySelector('.star')).toBeTruthy();
    expect(screen.getByText('★ Starred players get priority in automatically optimized lineups. Manual lineup changes take precedence. IR players don’t count toward the roster limit.')).toBeTruthy();
  });
  it('one row per player: name, NHL team, positions, Drop and Move to IR (Activate for IR); no analytics', () => {
    mount(team());
    expect(rows()).toHaveLength(4);
    const a = row('Aaron Able');
    expect(a.querySelector('.r-team')!.textContent).toBe('AAA');
    expect(btn(a, /positions/).textContent).toContain('C');
    expect(btn(a, 'Drop')).toBeTruthy();
    expect(btn(a, 'Move to IR')).toBeTruthy();
    expect(within(a).queryByRole('button', { name: 'Activate' })).toBeNull();
    const b = row('Bruno Baker');
    expect(btn(b, 'Activate')).toBeTruthy();
    expect(within(b).queryByRole('button', { name: 'Move to IR' })).toBeNull();
    // analytics are gone: no table, no games-next-week, no Player Rater values or labels
    expect(document.querySelector('table')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Games next week|games next week|PR7|PR15|PR30|%ROST|ROST|Eligible/);
    expect(screen.queryByRole('combobox')).toBeNull(); // the Active/IR dropdown is gone
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull(); // so is the ✕
  });
  it('Move to IR is not offered when the league has no IR slots; Drop still is', () => {
    mount(team(4, 0));
    expect(within(row('Aaron Able')).queryByRole('button', { name: 'Move to IR' })).toBeNull();
    expect(btn(row('Aaron Able'), 'Drop')).toBeTruthy();
  });
  it('Player Card access: the name opens the card', () => {
    mount(team());
    fireEvent.click(within(row('Aaron Able')).getByRole('button', { name: 'Aaron Able' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  describe('Drop, Move to IR and Activate use the shared confirmation', () => {
    it('Drop asks "Drop X from T?", Cancel changes nothing', () => {
      const s0 = reducer(team(), { type: 'setTeamName', name: 'The Podfather II' });
      const box = mount(s0);
      fireEvent.click(btn(row('Aaron Able'), 'Drop'));
      expect(region().querySelector('.card-review-title')!.textContent).toBe('Drop Aaron Able from The Podfather II?');
      expect(box.state).toBe(s0);
      fireEvent.click(within(region()).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('region', { name: /^Confirm:/ })).toBeNull();
      expect(box.state).toBe(s0);
    });
    it('Confirm drops with a dated event and a transaction; the entry and its history stay', () => {
      const s0 = team();
      const box = mount(s0);
      fireEvent.click(btn(row('Aaron Able'), 'Drop'));
      fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
      expect(box.state.rosterEvents.filter((e) => e.playerId === 'a').at(-1)).toMatchObject({ date: TODAY, status: 'out' });
      expect(box.state.txLog.txs.length).toBe(s0.txLog.txs.length + 1);
      expect(box.state.roster.map((e) => e.playerId)).toContain('a');
      expect(box.toast).not.toHaveBeenCalled(); // the dropped player visibly leaves the list
    });
    it('Move to IR and Activate', () => {
      const box = mount(team());
      fireEvent.click(btn(row('Carl Cole'), 'Move to IR'));
      expect(region().querySelector('.card-review-title')!.textContent).toBe('Move Carl Cole to IR on Your Team?');
      fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
      expect(box.state.rosterEvents.filter((e) => e.playerId === 'c').at(-1)).toMatchObject({ status: 'ir' });
      fireEvent.click(btn(row('Bruno Baker'), 'Activate'));
      expect(region().querySelector('.card-review-title')!.textContent).toBe('Activate Bruno Baker on Your Team?');
      fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
      expect(box.state.rosterEvents.filter((e) => e.playerId === 'b').at(-1)).toMatchObject({ status: 'active' });
    });
    it('a full IR blocks Move to IR with the planner’s message and no Confirm', () => {
      const s0 = team(4, 1);
      const box = mount(s0);
      fireEvent.click(btn(row('Aaron Able'), 'Move to IR'));
      expect(within(region()).queryByRole('button', { name: 'Confirm' })).toBeNull();
      expect(within(region()).getByRole('alert').textContent).toMatch(/limit is 1/);
      expect(box.state).toBe(s0);
    });
    it('a change under the open confirmation is not committed; it asks again, and a double click commits once', () => {
      const box = mount(team());
      fireEvent.click(btn(row('Aaron Able'), 'Drop'));
      external(box, [{ kind: 'drop', playerId: 'c', date: TODAY }]);
      const before = box.state;
      fireEvent.click(within(region()).getByRole('button', { name: 'Confirm' }));
      expect(box.state).toBe(before);
      expect(region().textContent).toMatch(/Your roster changed\. Please confirm again\./);
      const confirm = within(region()).getByRole('button', { name: 'Confirm' });
      const seq = box.state.txLog.seq;
      act(() => {
        confirm.click();
        confirm.click();
      });
      expect(box.state.txLog.seq).toBe(seq + 1);
      expect(box.state.rosterEvents.filter((e) => e.playerId === 'a' && e.status === 'out')).toHaveLength(1);
    });
  });

  describe('positions: a multi-select popover', () => {
    const open = (name: string) => {
      fireEvent.click(btn(row(name), /positions/));
      return screen.getByRole('group', { name: `${name} positions` });
    };
    it('offers all five positions and toggles several at once (positionsOverride)', () => {
      const box = mount(team());
      const pop = open('Aaron Able');
      expect(within(pop).getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed')).map((b) => b.textContent)).toEqual(['C', 'LW', 'RW', 'D', 'G']);
      fireEvent.click(within(pop).getByRole('button', { name: 'LW' }));
      fireEvent.click(within(pop).getByRole('button', { name: 'D' }));
      expect(box.state.roster.find((e) => e.playerId === 'a')!.positionsOverride).toEqual(['C', 'LW', 'D']);
      expect(btn(row('Aaron Able'), /positions/).textContent).toContain('C/LW/D');
    });
    it('Reset returns to the NHL-listed positions; the source is shown', () => {
      const box = mount(team());
      let pop = open('Aaron Able');
      expect(pop.textContent).toMatch(/NHL listed position/);
      expect(within(pop).queryByRole('button', { name: 'reset' })).toBeNull();
      fireEvent.click(within(pop).getByRole('button', { name: 'LW' }));
      pop = screen.getByRole('group', { name: 'Aaron Able positions' });
      expect(pop.textContent).toMatch(/Set by you/);
      fireEvent.click(within(pop).getByRole('button', { name: 'reset' }));
      expect(box.state.roster.find((e) => e.playerId === 'a')!.positionsOverride).toBeUndefined();
    });
    it('closes on Escape', () => {
      mount(team());
      open('Aaron Able');
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('group', { name: 'Aaron Able positions' })).toBeNull();
    });
  });

  it('the preferred star toggles', () => {
    const box = mount(team());
    fireEvent.click(within(row('Aaron Able')).getByRole('button', { name: 'Preferred: Aaron Able' }));
    expect(box.state.roster.find((e) => e.playerId === 'a')!.preferred).toBe(true);
  });

  it('a traded player has no Traded badge (the Player Card marks the team change); an unknown id is shown as Missing from Player Data and can be removed', () => {
    const traded = { ...players.find((p) => p.id === 'a')!, stints: [{ team: 'AAA', from: '2027-01-01' }, { team: 'BBB', to: '2027-01-01' }] };
    const base = reducer(team(), { type: 'addPlayers', source: 'import', ids: ['ghost'] });
    const box = mount(base, (root) => ({ ...root, resolve: (id) => (id === 'a' ? (traded as never) : root.resolve(id)) }));
    expect(within(row('Aaron Able')).queryByText('Traded')).toBeNull();
    expect(row('Aaron Able').querySelector('.badge')).toBeNull();
    const missing = rows().find((r) => r.classList.contains('missing'))!;
    expect(missing.textContent).toMatch(/Missing from Player Data/);
    fireEvent.click(within(missing).getByRole('button', { name: 'Remove' }));
    expect(box.state.roster.map((e) => e.playerId)).not.toContain('ghost');
  });

  it('Clear Roster still asks, and Remove all clears', () => {
    const box = mount(team());
    fireEvent.click(screen.getByRole('button', { name: 'Clear Roster' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Cancel/ }));
    expect(box.state.roster).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Roster' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Remove All/ }));
    expect(box.state.roster).toHaveLength(0);
  });
});

describe('Matchup opponent roster: the same rows, scenario-only actions', () => {
  function opp() {
    let s = team();
    s = reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'y', 'z'] } });
    return s;
  }
  it('shows the opponent’s players in the same compact rows, with no star and no My Team confirmation', () => {
    mount(opp(), opponentRosterCtx);
    expect(rows().map((r) => r.querySelector('.r-name-text .name-link')!.textContent)).toEqual(['Xavier Xu', 'Yuri Young', 'Zane Zed']);
    expect(screen.queryByRole('button', { name: /^Preferred:/ })).toBeNull(); // rosterLocked: no star
    expect(btn(row('Xavier Xu'), 'Drop')).toBeTruthy();
    expect(btn(row('Xavier Xu'), 'Move to IR')).toBeTruthy();
    expect(btn(row('Xavier Xu'), /positions/)).toBeTruthy();
  });
  it('Drop, Move to IR and Activate act on the scenario pool (Drop after a confirmation) and never touch My Team', () => {
    const s0 = opp();
    const box = mount(s0, opponentRosterCtx);
    fireEvent.click(btn(row('Xavier Xu'), 'Drop'));
    fireEvent.click(btn(screen.getByRole('region', { name: 'Confirm: Drop Xavier Xu' }), 'Confirm'));
    expect(screen.queryByText('Xavier Xu')).toBeNull();
    fireEvent.click(btn(row('Yuri Young'), 'Move to IR'));
    expect(btn(row('Yuri Young'), 'Activate')).toBeTruthy();
    fireEvent.click(btn(row('Yuri Young'), 'Activate'));
    expect(btn(row('Yuri Young'), 'Move to IR')).toBeTruthy();
    expect(box.state.roster).toBe(s0.roster); // My Team: the same objects
    expect(box.state.rosterEvents).toBe(s0.rosterEvents);
    expect(box.state.txLog).toBe(s0.txLog);
  });
  it('no My Team limit applies to the opponent, and no guided Add: a pool larger than My Team’s limit stays as it is', () => {
    const s0 = opp(); // My Team limit is 4; the opponent has 3 and my team is full
    const box = mount(s0, opponentRosterCtx);
    expect(rows()).toHaveLength(3);
    expect(box.toast).not.toHaveBeenCalled();
  });
});
