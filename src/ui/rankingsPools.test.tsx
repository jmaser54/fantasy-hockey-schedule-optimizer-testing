// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { loadEvaluatorPrefs, saveEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import type { Player } from '../domain/types.ts';
import { EvaluatorView } from './Evaluator.tsx';
import { resetFilterSession } from './FiltersPanel.tsx';
import { Host, league, players, type HarnessBox } from './simHarness.tsx';

// Games played: a 20, b 12, c 8, d 30 (league max), x 25, y 10, z 15, w 5. Goalies gk (nhl 21) and gx (nhl 22).
const GP: Record<number, number> = { 1: 20, 2: 12, 3: 8, 4: 30, 11: 25, 12: 10, 13: 15, 14: 5 };
const line = (nhlId: number, name: string, gp: number): SkaterStatLine => ({
  nhlId, name, teams: ['AAA'], position: 'C', gamesPlayed: gp, goals: gp, assists: gp, points: 2 * gp, plusMinus: 0, penaltyMinutes: 2, ppPoints: 2, shPoints: 0, shots: 30, hits: 10, blockedShots: 5,
  faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000,
});
const long: Player[] = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, name: `Longlist ${String(i).padStart(2, '0')}`, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId: 100 + i }));
const file: SkaterStatsFile = {
  version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), source: 'test',
  skaters: [...players.filter((p) => GP[p.nhlId!]).map((p) => line(p.nhlId!, p.name, GP[p.nhlId!]!)), ...long.map((p, i) => line(p.nhlId!, p.name, 1 + (i % 7)))],
};
vi.mock('../data/evaluatorData.ts', async (orig) => ({ ...(await orig<typeof import('../data/evaluatorData.ts')>()), loadSkaterStats: async () => file }));
const grow = (gp: number) => ({ s: [gp, gp, 5, 400, 440, 40, 100000, 1, 3, 2] });
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({
    ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined,
    file: { gamesThrough: '2027-02-28', skaters: {}, goalies: { 'nhl-21': grow(28), 'nhl-22': grow(9) }, goalieNames: {} },
  }),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  resetFilterSession();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** My Team: a, c, gk active and b on IR. Alpha: x, gx active, y on IR. Beta: z, w. Gamma: nobody. */
function world(): AppState {
  let s: AppState = { ...initialState(), league };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'gk'] });
  s = reducer(s, { type: 'updateEntry', id: 'b', patch: { onIr: true } });
  for (const [id, name, ids] of [['t1', 'Alpha', ['x', 'y', 'gx']], ['t2', 'Beta', ['z', 'w']], ['t3', 'Gamma', []]] as const) {
    s = reducer(s, { type: 'opponentCreate', id, name });
    if (ids.length) s = reducer(s, { type: 'opponentRoster', id, action: { type: 'addPlayers', source: 'import', ids: [...ids] } });
  }
  return reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'updateEntry', id: 'y', patch: { onIr: true } } });
}
function mount(state: AppState = world(), extra: Player[] = []) {
  const box: Partial<HarnessBox> = {};
  const r = render(<Host initial={state} box={box} extra={extra}><EvaluatorView page="rankings" onGoRoster={vi.fn()} /></Host>);
  return { box: box as HarnessBox, r };
}
const ready = () => screen.findByLabelText('Fantasy Team');
const pool = () => screen.getByLabelText('Fantasy Team') as HTMLSelectElement;
const choose = (v: string) => fireEvent.change(pool(), { target: { value: v } });
/** Rows of the rankings table (pinned rows included), each with its player name, shading and text. */
const rows = () => {
  // The visible table only: the sticky strip holds the pinned rows, the scrolling table the ranked ones (its hidden copies and the width probe are not rows the user sees).
  const trs = [...document.querySelectorAll<HTMLElement>('.sh-strip tbody.pinned-rows tr, .sh-scroll table > tbody:not(.pinned-rows) tr')];
  return trs.filter((r) => r.querySelector('.ev-name')).map((r) => ({ name: r.querySelector('.ev-name')!.textContent!, cls: r.className, text: r.textContent!, pinned: !!r.closest('.pinned-rows'), el: r }));
};
const names = () => rows().filter((r) => !r.pinned).map((r) => r.name).sort();
const shaded = () => rows().filter((r) => /roster-row|cmp-row/.test(r.cls)).map((r) => `${r.name}:${r.cls.match(/roster-row|cmp-row/)![0]}`).sort();
const bench = () => document.querySelector('.bench-value')!.textContent!;
const pin = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Pin ${name}` }));
/** Pool, position and the statistical conditions are in the Filters panel (2026-12-17): open it if it is closed. */
const openFilters = () => {
  const t = screen.getByRole('button', { name: /^Filters/ });
  if (t.getAttribute('aria-expanded') !== 'true') fireEvent.click(t);
};
const posButton = (label: string) => within(screen.getByRole('group', { name: 'Position' })).getByRole('button', { name: label, hidden: true });
const pos = (label: string) => {
  openFilters();
  fireEvent.click(posButton(label));
};
/** Adds "GP ≥ n" (what Min GP n was before 2026-12-17). */
const addGpAtLeast = (n: string) => {
  openFilters();
  fireEvent.click(screen.getByRole('button', { name: '+ Add Condition' }));
  const count = screen.getAllByLabelText(/^Condition \d+: value$/).length;
  fireEvent.change(screen.getByLabelText(`Condition ${count}: statistic`), { target: { value: 'gp' } });
  fireEvent.change(screen.getByLabelText(`Condition ${count}: comparison`), { target: { value: 'gte' } });
  fireEvent.change(screen.getByLabelText(`Condition ${count}: value`), { target: { value: n } });
};
const conditionValues = () => screen.queryAllByLabelText(/^Condition \d+: value$/).map((i) => (i as HTMLInputElement).value);

describe('Player Rankings pool selector (Batch C)', () => {
  it('offers All Players (the default), My Team and each Opponent Team, and follows teams created, renamed and deleted', async () => {
    const { box } = mount();
    await ready();
    expect(pool().value).toBe('all');
    expect([...pool().options].map((o) => o.text)).toEqual(['All Players', 'My Team', 'Alpha', 'Beta', 'Gamma']);
    act(() => box.dispatch({ type: 'setTeamName', name: 'The Mighty Ducks' }));
    act(() => box.dispatch({ type: 'opponentCreate', id: 't4', name: "Dave's Dynamos" }));
    act(() => box.dispatch({ type: 'opponentRename', id: 't2', name: 'Beta Prime' }));
    expect([...pool().options].map((o) => o.text)).toEqual(['All Players', 'The Mighty Ducks', 'Alpha', 'Beta Prime', 'Gamma', "Dave's Dynamos"]);
    act(() => box.dispatch({ type: 'opponentDelete', id: 't3' }));
    expect([...pool().options].map((o) => o.text)).toEqual(['All Players', 'The Mighty Ducks', 'Alpha', 'Beta Prime', "Dave's Dynamos"]);
  });
  it('the chosen pool is saved and is still chosen after leaving and coming back; a deleted team reads as All Players', async () => {
    const { box, r } = mount();
    await ready();
    choose('opp:t1');
    expect(loadEvaluatorPrefs().pool).toBe('opp:t1');
    r.unmount();
    const again = mount(box.state);
    await ready();
    expect(pool().value).toBe('opp:t1');
    act(() => again.box.dispatch({ type: 'opponentDelete', id: 't1' }));
    expect(pool().value).toBe('all');
  });
});

describe('player pools show the right players', () => {
  it('All Players is league-wide (skaters and goalies); only My Team’s players are shaded', async () => {
    mount();
    await ready();
    expect(names()).toEqual(expect.arrayContaining(['Aaron Able', 'Bruno Baker', 'Carl Cole', 'Dmitri Dale', 'Xavier Xu', 'Yuri Young', 'Zane Zed', 'Walt West', 'Gus Keeper', 'Gil Xeno']));
    expect(shaded()).toEqual(['Aaron Able:roster-row', 'Bruno Baker:roster-row', 'Carl Cole:roster-row', 'Gus Keeper:roster-row']);
  });
  it('My Team lists every player of the team, goalie and IR player included, and nobody else', async () => {
    mount();
    await ready();
    choose('me');
    expect(names()).toEqual(['Aaron Able', 'Bruno Baker', 'Carl Cole', 'Gus Keeper']);
    expect(rows().find((r) => r.name === 'Bruno Baker')!.text).not.toContain('[IR]'); // a fantasy IR slot is not marked (2026-12-22)
    expect(rows().find((r) => r.name === 'Aaron Able')!.text).not.toContain('[IR]');
    expect(shaded()).toEqual([]); // nothing pinned: nothing to shade
  });
  it('an Opponent Team lists its own players (goalie and IR included), without any IR mark', async () => {
    mount();
    await ready();
    choose('opp:t1');
    expect(names()).toEqual(['Gil Xeno', 'Xavier Xu', 'Yuri Young']);
    expect(rows().find((r) => r.name === 'Yuri Young')!.text).not.toContain('[IR]');
    expect(rows().find((r) => r.name === 'Xavier Xu')!.text).not.toContain('[IR]');
    choose('opp:t2');
    expect(names()).toEqual(['Walt West', 'Zane Zed']);
  });
  it('an empty Opponent Team says so', async () => {
    mount();
    await ready();
    choose('opp:t3');
    expect(screen.getByText('No players on this team yet.')).toBeTruthy();
  });
  it('the G position view of a team lists only that team’s goalies', async () => {
    mount();
    await ready();
    choose('opp:t1');
    pos('G');
    expect(names()).toEqual(['Gil Xeno']);
    choose('me');
    expect(names()).toEqual(['Gus Keeper']);
    choose('all');
    expect(names()).toEqual(expect.arrayContaining(['Gil Xeno', 'Gus Keeper']));
  });
  it('a rostered player the season has no stats for still has a row (no GP condition)', async () => {
    const rookie: Player = { id: 'rk', name: 'Rookie Nogames', team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId: 555 };
    const s = reducer(world(), { type: 'opponentRoster', id: 't2', action: { type: 'addPlayers', source: 'import', ids: ['rk'] } });
    mount(s, [rookie]);
    await ready();
    choose('opp:t2');
    expect(names()).toEqual(['Rookie Nogames', 'Walt West', 'Zane Zed']);
    addGpAtLeast('1');
    expect(names()).toEqual(['Walt West', 'Zane Zed']); // GP ≥ 1 leaves out a player without games, as Min GP always did
  });
});

describe('paging never hides a team’s players', () => {
  const big = () => {
    let s = world();
    s = reducer(s, { type: 'opponentCreate', id: 't9', name: 'Big Roster' });
    return reducer(s, { type: 'opponentRoster', id: 't9', action: { type: 'addPlayers', source: 'import', ids: long.map((p) => p.id) } });
  };
  it('All Players pages (50 rows, then Show more); a 60-player team shows all 60 with no Show more', async () => {
    mount(big(), long);
    await ready();
    expect(names()).toHaveLength(50);
    expect(screen.getByRole('button', { name: /^Show \d+ More/ })).toBeTruthy();
    choose('opp:t9');
    expect(names()).toHaveLength(60);
    expect(screen.queryByRole('button', { name: /^Show \d+ More/ })).toBeNull();
  });
  it('My Team shows every player too, however many', async () => {
    let s = big();
    s = reducer(s, { type: 'addPlayers', source: 'import', ids: long.map((p) => p.id) });
    mount(s, long);
    await ready();
    choose('me');
    expect(names()).toHaveLength(64); // a, b, c, gk and the 60
    expect(screen.queryByRole('button', { name: /^Show \d+ More/ })).toBeNull();
  });
});

describe('pool-specific shading of pinned players', () => {
  it('My Team: a pinned player outside My Team is shaded as a comparison; a pinned My Team player is not', async () => {
    mount();
    await ready();
    pin('Xavier Xu'); // pinned in All Players (the pinned list is shared by every pool)
    pin('Aaron Able');
    choose('me');
    expect(rows().filter((r) => r.pinned).map((r) => r.name).sort()).toEqual(['Aaron Able', 'Xavier Xu']);
    expect(shaded()).toEqual(['Xavier Xu:cmp-row']);
  });
  it('an Opponent Team: only pinned players outside that team are shaded, My Team’s included', async () => {
    mount();
    await ready();
    pin('Aaron Able'); // My Team
    pin('Zane Zed'); // another team
    pin('Xavier Xu'); // this team
    pin('Gus Keeper'); // a goalie of My Team
    choose('opp:t1');
    expect(shaded()).toEqual(['Aaron Able:cmp-row', 'Gus Keeper:cmp-row', 'Zane Zed:cmp-row']);
  });
  it('All Players: the shading is My Team’s alone, pinned or not; an Opponent Team’s players are not shaded', async () => {
    mount();
    await ready();
    pin('Xavier Xu');
    pin('Aaron Able');
    expect(shaded()).toEqual(['Aaron Able:roster-row', 'Bruno Baker:roster-row', 'Carl Cole:roster-row', 'Gus Keeper:roster-row']);
    expect(rows().find((r) => r.name === 'Xavier Xu')!.cls).not.toMatch(/roster-row|cmp-row/);
  });
  it('goalie rows follow the same rule in the G view', async () => {
    mount();
    await ready();
    pin('Gus Keeper');
    choose('opp:t1');
    pos('G');
    expect(shaded()).toEqual(['Gus Keeper:cmp-row']);
  });
});

describe('filters are the user’s, not the pool’s', () => {
  it('there is no statistical condition in any pool by default', async () => {
    mount();
    await ready();
    for (const v of ['all', 'me', 'opp:t1', 'opp:t2', 'opp:t3']) {
      choose(v);
      expect(conditionValues(), v).toEqual([]);
    }
  });
  it('a chosen GP condition, position, stat group, benchmark and pins survive pool changes; the condition is saved with them', async () => {
    const { box, r } = mount();
    await ready();
    addGpAtLeast('10');
    pos('C');
    fireEvent.change(screen.getByLabelText('Benchmark'), { target: { value: 'per-game' } });
    pin('Aaron Able');
    fireEvent.click(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }));
    for (const v of ['opp:t1', 'me', 'opp:t2', 'all']) {
      choose(v);
      expect(conditionValues(), v).toEqual(['10']);
      expect(posButton('C').getAttribute('aria-pressed'), v).toBe('true');
      expect((screen.getByLabelText('Benchmark') as HTMLSelectElement).value, v).toBe('per-game');
      expect(screen.getAllByRole('button', { name: 'Unpin Aaron Able' }).length, v).toBeGreaterThan(0);
      expect(within(screen.getByRole('group', { name: 'Stat group' })).getByRole('button', { name: 'Peripherals' }).getAttribute('aria-pressed'), v).toBe('true');
    }
    choose('opp:t1');
    expect(names()).toEqual(['Xavier Xu', 'Yuri Young']); // GP ≥ 10 keeps y (10 GP); the goalie is out of the C view
    choose('opp:t2');
    expect(names()).toEqual(['Zane Zed']); // w has 5 GP
    // Leaving and coming back keeps the condition, and so does a new page load (the filters are saved since 2026-12-22: a browser refresh must not clear them); the saved pool stays too.
    r.unmount();
    const again = mount(box.state);
    await ready();
    expect(conditionValues()).toEqual(['10']);
    expect(pool().value).toBe('opp:t2');
    again.r.unmount();
    resetFilterSession();
    mount(box.state);
    await ready();
    expect(conditionValues()).toEqual(['10']);
    expect(pool().value).toBe('opp:t2');
  });
});

describe('sorting survives a pool change', () => {
  it('a column sort stays on the same column and direction', async () => {
    mount();
    await ready();
    fireEvent.click(screen.getAllByRole('columnheader', { name: 'GP' })[0]!);
    const sorted = () => [...document.querySelectorAll('.sh-strip th[aria-sort]')].map((t) => `${t.textContent}:${t.getAttribute('aria-sort')}`);
    expect(sorted()).toEqual(['GP:descending']);
    choose('opp:t1');
    expect(sorted()).toEqual(['GP:descending']);
    expect(rows().map((r) => r.name)).toEqual(['Xavier Xu', 'Yuri Young', 'Gil Xeno']); // 25, 10, 9 games
    choose('me');
    expect(sorted()).toEqual(['GP:descending']);
  });
});

describe('Roster Max follows the pool', () => {
  const rosterMax = () => saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), benchmark: { kind: 'roster-max' } });
  it('All Players and My Team use My Team’s highest GP; each Opponent Team uses its own', async () => {
    rosterMax();
    mount();
    await ready();
    expect(bench()).toContain('20 GP'); // My Team: a, 20 GP (league max would be 30)
    choose('me');
    expect(bench()).toContain('20 GP');
    choose('opp:t1');
    expect(bench()).toContain('25 GP'); // Alpha: x
    choose('opp:t2');
    expect(bench()).toContain('15 GP'); // Beta: z
    choose('all');
    expect(bench()).toContain('20 GP');
  });
  it('it is the player with the most games, not the best producer, and IR players count', async () => {
    rosterMax();
    // Alpha: x 25 GP (more points would not matter), y on IR with 10 GP. Make the IR player the one with most games.
    const s = reducer(world(), { type: 'opponentRoster', id: 't2', action: { type: 'updateEntry', id: 'z', patch: { onIr: true } } });
    mount(s);
    await ready();
    choose('opp:t2');
    expect(bench()).toContain('15 GP'); // z is on IR and still sets the benchmark
  });
  it('the formula is unchanged: a normalized value is the player’s stat over his own GP times the benchmark GP', async () => {
    rosterMax();
    mount();
    await ready();
    const goals = (name: string) => rows().find((r) => r.name === name)!.el.querySelector('[title^="Goals:"]')!.getAttribute('title');
    choose('opp:t2'); // benchmark 15 GP (z); w scored 5 goals in 5 GP: 5 / 5 × 15 = 15
    expect(goals('Walt West')).toBe('Goals: 5 in 5 GP → 15.000');
    choose('me'); // benchmark 20 GP (a); c scored 8 goals in 8 GP: 8 / 8 × 20 = 20
    expect(goals('Carl Cole')).toBe('Goals: 8 in 8 GP → 20.000');
    choose('opp:t1'); // benchmark 25 GP (x); y scored 10 goals in 10 GP: 25
    expect(goals('Yuri Young')).toBe('Goals: 10 in 10 GP → 25.000');
  });
  it('the other benchmarks are the same in every pool', async () => {
    mount();
    await ready();
    for (const v of ['all', 'me', 'opp:t1']) {
      choose(v);
      fireEvent.change(screen.getByLabelText('Benchmark'), { target: { value: 'league-max' } });
      expect(bench(), v).toContain('30 GP');
      fireEvent.change(screen.getByLabelText('Benchmark'), { target: { value: 'per-game' } });
      expect(bench(), v).toContain('per game played');
    }
  });
  it('an empty Opponent Team falls back to League Max with the usual line; an empty My Team keeps its own panel', async () => {
    rosterMax();
    mount();
    await ready();
    choose('opp:t3');
    expect(screen.getByText('Roster max unavailable, using league max')).toBeTruthy();
    expect(bench()).toContain('30 GP');
    expect(screen.queryByText('Add your roster to use Roster Max benchmark')).toBeNull();
    cleanup();
    saveEvaluatorPrefs({ ...loadEvaluatorPrefs(), pool: 'all' });
    mount({ ...world(), roster: [] });
    await ready();
    expect(await screen.findByText('Add your roster to use Roster Max benchmark')).toBeTruthy();
    expect(within(document.body).queryByText('Roster max unavailable, using league max')).toBeNull();
  });
});
