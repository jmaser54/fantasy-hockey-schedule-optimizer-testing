// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PERIODS } from '../domain/league.ts';
import { historicalBenchmark, savedFromHistorical, seasonSupportsPer60, type BenchmarkChoice } from '../domain/evaluator.ts';
import { defaultEvaluatorPrefs, parseEvaluatorPrefs, serializeEvaluatorPrefs, type EvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { readScroll, restoreScroll, useKept } from './Evaluator.tsx';
import { AREAS } from './App.tsx';
import { HeaderWords } from './Rankings.tsx';
import { sortKeyForSeason } from './evaluatorFormat.ts';
import { DEFAULT_PERIOD_MODE, FULL_PLAYOFFS_ID, PERIOD_MODES, autoPeriodStep, periodSelection, restoreSavedPeriod, roundChosen, savedPeriodOf, shouldApplyTradeLabDefault, shouldRestoreAfterTradeLab } from './periodModes.ts';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('benchmark across seasons', () => {
  const choices: BenchmarkChoice[] = [{ kind: 'league-max' }, { kind: 'roster-max' }, { kind: 'per-game' }, { kind: 'per-60' }, { kind: 'none' }, { kind: 'player', nhlId: 8478402 }, { kind: 'custom', gamesPlayed: 60 }];
  it('Actuals and Per game carry into a completed season; Per 60 does too where the season has ice time; everything else shows as Actuals', () => {
    expect(historicalBenchmark({ kind: 'per-game' })).toEqual({ kind: 'per-game' });
    expect(historicalBenchmark({ kind: 'none' })).toEqual({ kind: 'full-season' });
    expect(historicalBenchmark({ kind: 'per-60' }, true)).toEqual({ kind: 'per-60' });
    for (const c of choices.filter((c) => !['per-game', 'none', 'per-60'].includes(c.kind))) expect(historicalBenchmark(c, true)).toEqual({ kind: 'full-season' });
  });
  it('a season without usable ice time falls back to Actuals for that season only; the saved Per 60 is untouched and returns with a supporting season', () => {
    expect(historicalBenchmark({ kind: 'per-60' }, false)).toEqual({ kind: 'full-season' });
    expect(historicalBenchmark({ kind: 'per-60' })).toEqual({ kind: 'full-season' });
    const prefs: EvaluatorPrefs = { ...defaultEvaluatorPrefs(), benchmark: { kind: 'per-60' }, season: '20242025' };
    historicalBenchmark(prefs.benchmark, false);
    expect(prefs.benchmark).toEqual({ kind: 'per-60' });
    expect(historicalBenchmark(prefs.benchmark, true)).toEqual({ kind: 'per-60' });
  });
  it('choosing Actuals, Per game or Per 60 on a completed season saves the same choice the current season uses', () => {
    expect(savedFromHistorical({ kind: 'per-game' })).toEqual({ kind: 'per-game' });
    expect(savedFromHistorical({ kind: 'per-60' })).toEqual({ kind: 'per-60' });
    expect(savedFromHistorical({ kind: 'full-season' })).toEqual({ kind: 'none' });
    // and it reads back as itself: a round trip never changes what the user picked
    for (const c of [{ kind: 'per-game' }, { kind: 'per-60' }, { kind: 'full-season' }] as BenchmarkChoice[]) expect(historicalBenchmark(savedFromHistorical(c), true).kind).toBe(c.kind);
  });
  it('seasonSupportsPer60 needs ice time for nearly every skater who played; a skater without it is not counted as a player who played with data', () => {
    const ok = Array.from({ length: 20 }, () => ({ gamesPlayed: 50, toiPerGame: 1000 }));
    expect(seasonSupportsPer60(ok)).toBe(true);
    expect(seasonSupportsPer60([...ok, { gamesPlayed: 0, toiPerGame: null }])).toBe(true); // no games: not part of the check
    expect(seasonSupportsPer60([...ok.slice(0, 10), ...Array.from({ length: 10 }, () => ({ gamesPlayed: 50, toiPerGame: null }))])).toBe(false);
    expect(seasonSupportsPer60([])).toBe(false);
  });
  it('the real completed-season snapshots carry ice time for every skater with games (2024-25, 2025-26)', () => {
    for (const season of ['20242025', '20252026']) {
      const file = JSON.parse(readFileSync(`public/data/skater-stats-${season}.json`, 'utf8')) as { skaters: Record<string, { gamesPlayed: number; toiPerGame: number | null }> };
      const rows = Object.values(file.skaters);
      expect(seasonSupportsPer60(rows)).toBe(true);
      expect(rows.filter((r) => r.gamesPlayed > 0 && !(r.toiPerGame && r.toiPerGame > 0))).toEqual([]);
    }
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

describe('Trade Lab keeps its own default, Playoffs → Full Playoffs (2026-12-06, restored 2026-12-07)', () => {
  it('applies on opening Trade Lab while nothing was chosen this visit, and only once it is in place', () => {
    expect(shouldApplyTradeLabDefault({ onTradeLab: true, deliberate: false, applied: false })).toBe(true);
    expect(shouldApplyTradeLabDefault({ onTradeLab: false, deliberate: false, applied: false })).toBe(false); // every other destination keeps the visit default (Next Week)
    expect(shouldApplyTradeLabDefault({ onTradeLab: true, deliberate: true, applied: false })).toBe(false); // a deliberate choice is respected
    expect(shouldApplyTradeLabDefault({ onTradeLab: true, deliberate: false, applied: true })).toBe(false); // already in place: not overridden again
  });
  it('leaving Trade Lab untouched gives the other destinations their period back; a deliberate choice is never undone', () => {
    expect(shouldRestoreAfterTradeLab({ onTradeLab: false, applied: true })).toBe(true);
    expect(shouldRestoreAfterTradeLab({ onTradeLab: true, applied: true })).toBe(false);
    expect(shouldRestoreAfterTradeLab({ onTradeLab: false, applied: false })).toBe(false); // a choice clears `applied`, so nothing is undone
  });
  it('Trade Lab lands on Full Playoffs even when an older visit saved Round 1', () => {
    expect(periodSelection('playoffs', null, DEFAULT_PERIODS[0]!.id)).toBe(FULL_PLAYOFFS_ID);
  });
});

describe('schedule header words (mobile wrapping, 2026-12-07)', () => {
  const words = (t: string) => {
    const { container, unmount } = render(<table><thead><tr><th><HeaderWords text={t} /></th></tr></thead></table>);
    const out = { text: container.textContent, parts: [...container.querySelectorAll('.hw-w')].map((e) => e.textContent) };
    unmount();
    return out;
  };
  it('keeps the heading text and keeps each word whole (no break inside Light-Night)', () => {
    expect(words('Light-Night Games')).toEqual({ text: 'Light-Night Games', parts: ['Light-Night', 'Games'] });
    expect(words('Round 1')).toEqual({ text: 'Round 1', parts: ['Round', '1'] });
  });
  it('works for any renamed round, including single words and several words', () => {
    expect(words('Finals')).toEqual({ text: 'Finals', parts: ['Finals'] });
    expect(words('Conference Finals Week 2')).toEqual({ text: 'Conference Finals Week 2', parts: ['Conference', 'Finals', 'Week', '2'] });
  });
});

describe('main navigation (2026-12-07)', () => {
  it('Games Optimizer, Stats Normalizer, Matchup Planner (2026-12-09), Trade Lab, Teams, then Settings on the far right (Teams added 2026-12-13)', () => {
    expect(AREAS.map((a) => a.label)).toEqual(['Games Optimizer', 'Stats Normalizer', 'Matchup Planner', 'Trade Lab', 'Teams', 'Settings']);
    expect(AREAS[0]!.id).toBe('planner'); // Games Optimizer stays the landing area
    expect(AREAS.at(-2)).toMatchObject({ id: 'teams', first: 'roster' }); // My Team keeps the id (and #roster)
    expect(AREAS.at(-1)).toMatchObject({ id: 'settings', first: 'league-settings' }); // League Settings only
  });
});

describe('saved periods (2026-12-10)', () => {
  const win = (id: string, start: string, end: string, name = id) => ({ id, name, start, end });
  const windows = { thisWeek: win('thisWeek', '2026-12-07', '2026-12-13', 'This Week'), week: win('week', '2026-12-14', '2026-12-20', 'Next Week'), rounds: [win('r1', '2027-02-22', '2027-03-07'), win('all', '2027-02-22', '2027-04-04', 'Full Playoffs')] };
  it('saves the mode, the round (Playoffs only), the dates and the name', () => {
    expect(savedPeriodOf('thisWeek', 'r1', windows.thisWeek)).toEqual({ mode: 'thisWeek', round: null, start: '2026-12-07', end: '2026-12-13', name: 'This Week' });
    expect(savedPeriodOf('playoffs', 'r1', windows.rounds[0]!)).toMatchObject({ mode: 'playoffs', round: 'r1' });
    expect(savedPeriodOf('playoffs', null, windows.rounds[1]!)).toMatchObject({ mode: 'playoffs', round: null });
  });
  it('restores a standard window while it still covers exactly the saved dates', () => {
    expect(restoreSavedPeriod(savedPeriodOf('thisWeek', null, windows.thisWeek), windows)).toEqual({ mode: 'thisWeek', round: null });
    expect(restoreSavedPeriod(savedPeriodOf('week', null, windows.week), windows)).toEqual({ mode: 'week', round: null });
    expect(restoreSavedPeriod(savedPeriodOf('playoffs', 'r1', windows.rounds[0]!), windows)).toEqual({ mode: 'playoffs', round: 'r1' });
    expect(restoreSavedPeriod(savedPeriodOf('playoffs', null, windows.rounds[1]!), windows)).toEqual({ mode: 'playoffs', round: null });
  });
  it('a window that has moved on (This Week next week, edited round dates) comes back as the exact saved dates in a Custom period', () => {
    const old = savedPeriodOf('thisWeek', null, win('thisWeek', '2026-11-30', '2026-12-06', 'This Week'));
    expect(restoreSavedPeriod(old, windows)).toEqual({ mode: 'custom', round: null, customPeriods: [{ id: 'c-saved-2026-11-30', name: 'This Week', start: '2026-11-30', end: '2026-12-06' }], customTotal: false });
    expect(restoreSavedPeriod(savedPeriodOf('playoffs', 'r1', win('r1', '2027-02-23', '2027-03-07')), windows)).toMatchObject({ mode: 'custom' });
    expect(restoreSavedPeriod({ mode: 'custom', round: null, start: '2026-12-01', end: '2026-12-02', name: 'Mine' }, windows)).toMatchObject({ mode: 'custom', customPeriods: [{ name: 'Mine', start: '2026-12-01', end: '2026-12-02' }] });
  });
  it('the step: saved work is applied after a deliberate choice, a default is not', () => {
    const cur = { mode: 'week' as const, round: null };
    const saved = { mode: 'playoffs' as const, round: 'r1' };
    const withSaved = autoPeriodStep({ owner: 'none', saved: null }, 'matchup', true, cur, () => ({ pick: saved, restored: true }));
    expect(withSaved).toEqual({ next: { owner: 'matchup', saved: cur }, apply: saved });
    const plain = autoPeriodStep({ owner: 'none', saved: null }, 'matchup', true, cur, () => ({ pick: { mode: 'thisWeek', round: null } }));
    expect(plain).toEqual({ next: { owner: 'none', saved: null }, apply: null });
  });
});
