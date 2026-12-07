// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PERIODS } from '../domain/league.ts';
import { historicalBenchmark, savedFromHistorical, type BenchmarkChoice } from '../domain/evaluator.ts';
import { defaultEvaluatorPrefs, parseEvaluatorPrefs, serializeEvaluatorPrefs, type EvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { readScroll, restoreScroll, useKept } from './Evaluator.tsx';
import { AREAS } from './App.tsx';
import { sortKeyForSeason } from './evaluatorFormat.ts';
import { DEFAULT_PERIOD_MODE, FULL_PLAYOFFS_ID, PERIOD_MODES, periodSelection, roundChosen } from './periodModes.ts';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('benchmark across seasons', () => {
  const choices: BenchmarkChoice[] = [{ kind: 'league-max' }, { kind: 'roster-max' }, { kind: 'per-game' }, { kind: 'per-60' }, { kind: 'none' }, { kind: 'player', nhlId: 8478402 }, { kind: 'custom', gamesPlayed: 60 }];
  it('Actuals and Per game carry into a completed season; everything else shows as Actuals', () => {
    expect(historicalBenchmark({ kind: 'per-game' })).toEqual({ kind: 'per-game' });
    expect(historicalBenchmark({ kind: 'none' })).toEqual({ kind: 'full-season' });
    for (const c of choices.filter((c) => !['per-game', 'none'].includes(c.kind))) expect(historicalBenchmark(c)).toEqual({ kind: 'full-season' });
  });
  it('choosing Actuals or Per game on a completed season saves the same choice the current season uses', () => {
    expect(savedFromHistorical({ kind: 'per-game' })).toEqual({ kind: 'per-game' });
    expect(savedFromHistorical({ kind: 'full-season' })).toEqual({ kind: 'none' });
    // and it reads back as itself: a round trip never changes what the user picked
    for (const c of [{ kind: 'per-game' }, { kind: 'full-season' }] as BenchmarkChoice[]) expect(historicalBenchmark(savedFromHistorical(c)).kind).toBe(c.kind);
  });
  it('the saved choice is untouched by merely viewing a completed season, so it comes back with the current season', () => {
    for (const c of choices) {
      const prefs: EvaluatorPrefs = { ...defaultEvaluatorPrefs(), benchmark: c, season: '20252026' };
      historicalBenchmark(prefs.benchmark); // what the completed season shows
      expect(parseEvaluatorPrefs(serializeEvaluatorPrefs(prefs)).benchmark).toEqual(c);
    }
  });
});

describe('a sort the destination season cannot show', () => {
  it('falls back to the default order for the Player Rater columns a completed season lacks, and keeps everything else', () => {
    for (const k of ['pr7', 'pr15', 'pr30', 'rost']) {
      expect(sortKeyForSeason(k, true)).toBeNull(); // completed season: default order
      expect(sortKeyForSeason(k, false)).toBe(k); // current season: the choice is back
    }
    for (const k of ['pr', 'posrk', 'goals', 'hits', 'gamesPlayed']) expect(sortKeyForSeason(k, true)).toBe(k);
    expect(sortKeyForSeason(null, true)).toBeNull();
  });
});

describe('view settings are kept while the table is rebuilt (useKept)', () => {
  it('position, stat group, sort, direction and rows shown come back after a remount', () => {
    const store: Record<string, unknown> = {};
    const mount = () =>
      renderHook(() => ({
        position: useKept<string>(store, 'position', 'all'),
        group: useKept<string>(store, 'group', 'all'),
        stat: useKept<string | null>(store, 'stat', null),
        direction: useKept<'desc' | 'asc'>(store, 'direction', 'desc'),
        shown: useKept<number>(store, 'shown', 50),
      }));
    const first = mount();
    expect(first.result.current.position[0]).toBe('all');
    act(() => {
      first.result.current.position[1]('D');
      first.result.current.group[1]('peripherals');
      first.result.current.stat[1]('hits');
      first.result.current.direction[1]('asc');
      first.result.current.shown[1]((n: number) => n + 50);
    });
    first.unmount(); // the season change rebuilds the panel
    const second = mount();
    expect(second.result.current.position[0]).toBe('D');
    expect(second.result.current.group[0]).toBe('peripherals');
    expect(second.result.current.stat[0]).toBe('hits');
    expect(second.result.current.direction[0]).toBe('asc');
    expect(second.result.current.shown[0]).toBe(100);
  });
  it('a fresh store starts at the defaults, and each store is its own', () => {
    expect(renderHook(() => useKept({}, 'position', 'all')).result.current[0]).toBe('all');
    const a: Record<string, unknown> = {};
    const b: Record<string, unknown> = {};
    const ra = renderHook(() => useKept(a, 'x', 1));
    act(() => ra.result.current[1](2));
    expect(renderHook(() => useKept(b, 'x', 1)).result.current[0]).toBe(1);
  });
});

describe('scroll position survives the season change', () => {
  const page = () => {
    document.body.innerHTML = '<div class="evaluator"><div class="panel"><div class="sh-scroll"></div></div></div>';
    return document.querySelector('.sh-scroll') as HTMLElement;
  };
  it('reads the page scroll and the table\'s sideways scroll', () => {
    const table = page();
    table.scrollLeft = 150;
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(700);
    vi.spyOn(window, 'scrollX', 'get').mockReturnValue(0);
    expect(readScroll()).toMatchObject({ x: 0, y: 700, tableLeft: 150 });
  });
  it('puts both back on the rebuilt table: vertical on the page, horizontal on the table', () => {
    const table = page();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(0);
    restoreScroll({ x: 0, y: 700, tableLeft: 150, panelHeight: 900 });
    expect(table.scrollLeft).toBe(150);
    expect(scrollTo).toHaveBeenCalledWith(0, 700);
  });
  it('does not touch the page when it is already where it was, and tolerates a missing table', () => {
    document.body.innerHTML = '';
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(700);
    vi.spyOn(window, 'scrollX', 'get').mockReturnValue(0);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    expect(() => restoreScroll({ x: 0, y: 700, tableLeft: 40, panelHeight: 0 })).not.toThrow();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('Playoffs open on Full Playoffs; a round chosen this session is kept (2026-12-07)', () => {
  const first = DEFAULT_PERIODS[0]!.id;
  it('an untouched Playoffs period is Full Playoffs, whatever round an older visit saved (including the old default Round 1)', () => {
    expect(periodSelection('playoffs', null, first)).toBe(FULL_PLAYOFFS_ID);
    expect(periodSelection('playoffs', null, FULL_PLAYOFFS_ID)).toBe(FULL_PLAYOFFS_ID);
    for (const saved of DEFAULT_PERIODS.slice(1).map((p) => p.id)) expect(periodSelection('playoffs', null, saved)).toBe(FULL_PLAYOFFS_ID);
  });
  it('a deliberately chosen round, Round 1 included, is kept for the session and when Playoffs is entered again', () => {
    const chosen = roundChosen('playoffs', null, first);
    expect(chosen).toBe(first);
    expect(periodSelection('playoffs', chosen, first)).toBe(first);
    // leaving Playoffs and coming back: the choice is not touched by choices made in other modes
    const after = roundChosen('custom', chosen, 'custom-1');
    expect(after).toBe(first);
    expect(periodSelection('playoffs', after, 'custom-1')).toBe(first);
    // a later round replaces it
    const second = DEFAULT_PERIODS[1]!.id;
    expect(periodSelection('playoffs', roundChosen('playoffs', after, second), first)).toBe(second);
    // choosing Full Playoffs by hand is a choice too
    expect(periodSelection('playoffs', roundChosen('playoffs', after, FULL_PLAYOFFS_ID), first)).toBe(FULL_PLAYOFFS_ID);
  });
  it('other modes use the saved selection exactly as before', () => {
    for (const m of ['thisWeek', 'week', 'custom'] as const) expect(periodSelection(m, first, 'custom-1')).toBe('custom-1');
    expect(roundChosen('week', null, 'week')).toBeNull();
  });
  it('the Full Playoffs window id is the one the period bar builds', () => {
    expect(FULL_PLAYOFFS_ID).toBe('all');
  });
  it('a visit starts on Next Week and the toggle is unchanged: same options, order and labels', () => {
    expect(DEFAULT_PERIOD_MODE).toBe('week');
    expect(PERIOD_MODES.map((m) => [m.id, m.label])).toEqual([['thisWeek', 'This Week'], ['week', 'Next Week'], ['playoffs', 'Playoffs'], ['custom', 'Custom']]);
  });
});

describe('main navigation (2026-12-07)', () => {
  it('Games Optimizer, Stats Normalizer, Trade Lab, then Settings (the former My Team) on the far right', () => {
    expect(AREAS.map((a) => a.label)).toEqual(['Games Optimizer', 'Stats Normalizer', 'Trade Lab', 'Settings']);
    expect(AREAS[0]!.id).toBe('planner'); // Games Optimizer stays the landing area
    expect(AREAS.at(-1)).toMatchObject({ id: 'team', first: 'roster' }); // same destination, roster and League Settings
  });
});
