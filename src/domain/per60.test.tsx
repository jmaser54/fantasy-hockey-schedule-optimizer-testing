import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SkaterStatLine } from '../data/format.ts';
import { parseEvaluatorPrefs } from '../state/evaluatorPrefs.ts';
import { adjustedDecimals, formatAdjusted } from '../ui/evaluatorFormat.ts';
import { StatCell } from '../ui/Evaluator.tsx';
import { benchmarkValue, buildStatsIndex, evaluateSubject, isScaledStat, per60Value, rankPlayers, resolveBenchmark, STAT_DEFINITIONS, type Subject } from './evaluator.ts';

/** toiPerGame is seconds per game: 1200 minutes in 20 games is 60 min a game = 3600 s. */
const line = (nhlId: number, gamesPlayed: number, toiPerGame: number, extra: Partial<SkaterStatLine> = {}): SkaterStatLine => ({
  nhlId, name: `Skater ${nhlId}`, teams: ['TOR'], position: 'C', gamesPlayed, goals: 20, assists: 9, points: 29, plusMinus: 3, penaltyMinutes: 4, ppPoints: 5, shPoints: 1, shots: 40, hits: 12, blockedShots: 8,
  faceoffWins: 0, shootingPct: 0.5, faceoffWinPct: 0.5, toiPerGame, ...extra,
});
const subject = (s: SkaterStatLine): Subject => ({ source: 'comparison', nhlId: s.nhlId, name: s.name, status: 'ok', stats: s });
const per60 = { kind: 'per-60' as const };

describe('Per 60 calculation', () => {
  it('is stat ÷ total ice minutes × 60, total ice time being GP × average TOI (not double counted)', () => {
    // 20 goals, 1,200 minutes of ice time (20 GP × 3,600 s): 20 / 1200 × 60 = 1.00
    expect(per60Value(20, 20, 3600)).toBeCloseTo(1, 12);
    // 30 GP at 20:00 (1200 s) = 600 minutes; 15 hits → 1.5 per 60
    expect(per60Value(15, 30, 1200)).toBeCloseTo(1.5, 12);
    expect(per60Value(0, 30, 1200)).toBe(0);
  });
  it('is null, never a guess, without games or ice time', () => {
    expect(per60Value(20, 0, 3600)).toBeNull();
    expect(per60Value(20, undefined, 3600)).toBeNull();
    expect(per60Value(20, 20, 0)).toBeNull();
    expect(per60Value(20, 20, undefined)).toBeNull();
    expect(per60Value(20, 20, NaN)).toBeNull();
    expect(per60Value(NaN, 20, 3600)).toBeNull();
    expect(per60Value(20, 20, -5)).toBeNull();
  });
  it('resolves as a benchmark that scales by each player\'s own ice time', () => {
    const stats = buildStatsIndex([line(1, 20, 3600), line(2, 40, 1200)]);
    const bm = resolveBenchmark(per60, [], stats);
    expect(bm).toMatchObject({ available: true, basis: 'per-60', choice: per60 });
    expect(resolveBenchmark(per60, [], buildStatsIndex([]))).toMatchObject({ available: false, reason: 'no-stats' });
    expect(benchmarkValue(20, stats.get(1)!, bm)).toBeCloseTo(1, 12);
    expect(benchmarkValue(20, stats.get(2)!, bm)).toBeCloseTo(1.5, 12); // 40 GP × 1200 s = 800 min
  });
});

describe('Per 60 evaluation: primary Per 60, secondary the actual season total', () => {
  const s = line(1, 20, 3600);
  const bm = resolveBenchmark(per60, [], buildStatsIndex([s]));
  const ev = evaluateSubject(subject(s), bm);

  it('converts every scaled counting stat and leaves the reported stats alone', () => {
    expect(ev.adjusted!.goals).toBeCloseTo(1, 12);
    expect(ev.adjusted!.assists).toBeCloseTo(9 / 20, 12);
    expect(ev.adjusted!.hits).toBeCloseTo(12 / 20, 12);
    expect(ev.stats!.goals).toBe(20); // the season total is untouched
    expect(ev.stats!.gamesPlayed).toBe(20);
    expect(ev.stats!.toiPerGame).toBe(3600);
  });
  it('excluded stats (GP, TOI, plus/minus, percentages) never get a Per 60 value', () => {
    const excluded = STAT_DEFINITIONS.filter((d) => d.treatment === 'unchanged').map((d) => d.key);
    expect(excluded.sort()).toEqual(['faceoffWinPct', 'gamesPlayed', 'plusMinus', 'shootingPct', 'toiPerGame']);
    for (const k of excluded) {
      expect(isScaledStat(k)).toBe(false);
      expect(Object.keys(ev.adjusted!)).not.toContain(k);
    }
    expect(Object.keys(ev.adjusted!).every((k) => isScaledStat(k as never))).toBe(true);
  });
  it('no ice time: no Per 60 values at all (the actual totals are still there)', () => {
    const none = evaluateSubject(subject(line(2, 20, 0)), bm);
    expect(none.adjusted).toEqual({});
    expect(none.stats!.goals).toBe(20);
    expect(evaluateSubject(subject(line(3, 0, 3600)), bm).adjusted).toEqual({});
  });
  it('the primary cell shows the Per 60 value and the smaller one the ACTUAL total, never Per 60 twice', () => {
    const html = renderToStaticMarkup(createElement('table', null, createElement('tbody', null, createElement('tr', null, createElement(StatCell, { subject: ev, stat: 'goals', decimals: adjustedDecimals('per-60'), totals: false, per60: true })))));
    expect(html).toContain('<b>1</b>'); // 1.00 with the trailing zeros dropped
    expect(html).toContain('<span class="ev-actual">20</span>');
    expect(html).toContain('per 60 min');
    // a value with decimals keeps two places and the actual stays the integer total
    const h2 = renderToStaticMarkup(createElement('table', null, createElement('tbody', null, createElement('tr', null, createElement(StatCell, { subject: ev, stat: 'assists', decimals: 2, totals: false, per60: true })))));
    expect(h2).toContain('<b>0.45</b>');
    expect(h2).toContain('<span class="ev-actual">9</span>');
    // Display = Regular Stats only still shows the actual alone; no ice time shows a dash with the actual beneath
    const dash = renderToStaticMarkup(createElement('table', null, createElement('tbody', null, createElement('tr', null, createElement(StatCell, { subject: evaluateSubject(subject(line(2, 20, 0)), bm), stat: 'goals', decimals: 2, totals: false, per60: true })))));
    expect(dash).toContain('<b>—</b>');
    expect(dash).toContain('<span class="ev-actual">20</span>');
  });
  it('formatting: two decimals like the other normalized values, trailing zeros dropped, not three like Per game', () => {
    expect(adjustedDecimals('per-60')).toBe(2);
    expect(adjustedDecimals('per-game')).toBe(3);
    expect(formatAdjusted(per60Value(20, 20, 3600)!, 2)).toBe('1');
    expect(formatAdjusted(per60Value(11, 20, 3600)!, 2)).toBe('0.55');
    expect(formatAdjusted(per60Value(7, 13, 1111)!, 2)).toBe('1.74'); // 7 / (13 × 1111 / 3600) = 1.7448...
  });
});

describe('Per 60 sorting', () => {
  // Same goals, different ice time: more minutes means a lower rate. Player 3 has the most goals but the least rate.
  const skaters = [line(1, 20, 3600, { goals: 20 }), line(2, 20, 1800, { goals: 20 }), line(3, 40, 3600, { goals: 30 }), line(4, 20, 0, { goals: 50 })];
  const rank = (dir: 'desc' | 'asc', sortBy: 'normalized' | 'actual') => rankPlayers(skaters, { stat: 'goals', per60: true, direction: dir, sortBy }).map((r) => r.nhlId);
  it('Sort by Normalized Stats orders by the Per 60 value, highest or lowest first; no ice time is last and unranked', () => {
    // rates: p1 1.0, p2 2.0, p3 0.75, p4 none
    expect(rank('desc', 'normalized')).toEqual([2, 1, 3, 4]);
    expect(rank('asc', 'normalized')).toEqual([3, 1, 2, 4]);
    const r = rankPlayers(skaters, { stat: 'goals', per60: true, sortBy: 'normalized' });
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, null]);
    expect(r.map((x) => x.value?.toFixed(2) ?? null)).toEqual(['2.00', '1.00', '0.75', null]);
  });
  it('Sort by Regular Stats orders by the actual totals while the displayed values stay Per 60', () => {
    expect(rank('desc', 'actual')).toEqual([4, 3, 1, 2]);
    const r = rankPlayers(skaters, { stat: 'goals', per60: true, sortBy: 'actual' });
    expect(r.find((x) => x.nhlId === 3)).toMatchObject({ actual: 30, value: 0.75 });
  });
  it('an unscaled stat (plus/minus) ranks on its reported value under Per 60, and needs no benchmark GP', () => {
    const r = rankPlayers([line(1, 20, 3600, { plusMinus: 9 }), line(2, 20, 1800, { plusMinus: -2 })], { stat: 'plusMinus', per60: true });
    expect(r.map((x) => [x.nhlId, x.value])).toEqual([[1, 9], [2, -2]]);
  });
  it('without Per 60 a scaled stat still requires a benchmark GP', () => {
    expect(() => rankPlayers(skaters, { stat: 'goals' })).toThrow(/benchmarkGp/);
  });
});

describe('Actuals and Per game are unchanged', () => {
  const s = line(1, 20, 3600, { goals: 20 });
  it('Per game is stat ÷ GP and Actuals the reported totals, whatever the ice time', () => {
    const stats = buildStatsIndex([s]);
    const pg = evaluateSubject(subject(s), resolveBenchmark({ kind: 'per-game' }, [], stats));
    expect(pg.adjusted!.goals).toBe(1);
    const act = evaluateSubject(subject(s), resolveBenchmark({ kind: 'none' }, [], stats));
    expect(act.adjusted!.goals).toBe(20);
    expect(benchmarkValue(20, s, resolveBenchmark({ kind: 'per-game' }, [], stats))).toBe(1);
    expect(benchmarkValue(20, s, resolveBenchmark({ kind: 'none' }, [], stats))).toBe(20);
    const e = evaluateSubject(subject(line(2, 20, 0, { goals: 20 })), resolveBenchmark({ kind: 'per-game' }, [], stats));
    expect(e.adjusted!.goals).toBe(1); // Per game does not depend on ice time
  });
  it('ranking under Per game and Actuals is as before', () => {
    expect(rankPlayers([line(1, 10, 3600, { goals: 5 }), line(2, 20, 3600, { goals: 8 })], { stat: 'goals', benchmarkGp: 1 }).map((r) => [r.nhlId, r.value])).toEqual([[1, 0.5], [2, 0.4]]);
    expect(rankPlayers([line(1, 10, 3600, { goals: 5 }), line(2, 20, 3600, { goals: 8 })], { stat: 'goals', benchmarkGp: 'own' }).map((r) => [r.nhlId, r.value])).toEqual([[2, 8], [1, 5]]);
  });
});

describe('Per 60 is a saved benchmark choice', () => {
  it('survives a reload', () => {
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 4, benchmark: { kind: 'per-60' } })).benchmark).toEqual({ kind: 'per-60' });
    expect(parseEvaluatorPrefs(JSON.stringify({ version: 4, benchmark: { kind: 'per-game' } })).benchmark).toEqual({ kind: 'per-game' });
  });
});
