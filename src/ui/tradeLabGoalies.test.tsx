// @vitest-environment jsdom
/**
 * Trade Lab goalie categories (2026-12-20): the league's goalie categories appear in Projected Production as reference-only columns, built by the Matchup Planner's own `goalieColumnsFor` and
 * presentation (`goalieReference.tsx`): the goalies' actual totals under the selected production basis, clearly marked as not projected, never in the category record, with no winner.
 * The skater categories are unchanged.
 */
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { goalieColumnsFor } from '../domain/matchupScore.ts';
import type { GoalieSample } from '../domain/productionRate.ts';
import { DEFAULT_SCORING, type GoalieCategory } from '../domain/scoring.ts';
import type { ImpactPlayer } from '../domain/tradeImpact.ts';
import { Ctx, type AppCtx } from './context.ts';
import { CategorySummary, type RateInfo, type TradeEntry } from './TradeImpact.tsx';

afterEach(() => {
  document.body.innerHTML = '';
});

const impact = (id: string, scheduled: number, c: Record<string, number>): ImpactPlayer => ({ id, name: id, defenseman: false, scheduled, rate: { games: 10, c } });
const skater = (p: ImpactPlayer): TradeEntry => ({ id: p.id, name: p.name, positions: ['C'], onIr: false, impact: p });
const goalie = (id: string, sample: GoalieSample | undefined): TradeEntry => ({ id, name: id, positions: ['G'], onIr: false, goalie: { sample } });
// gp gs w l otl sv sa ga toi so
const sample = (gp: number, w: number, sv: number, sa: number, ga: number, toi: number): GoalieSample => ({ gp, gs: gp, w, l: gp - w, otl: 0, sv, sa, ga, toi, so: 0 });
const rate = { ready: true, basis: 'season', bases: ['season', 'last-season', 'days', 'range'], customDays: 30, from: '', to: '', window: undefined, seasonData: true, lastSeason: '20252026', anchor: '2026-12-07' } as unknown as RateInfo;
const rater = { ready: true, file: {} } as never;

function renderSummary(ins: TradeEntry[], outs: TradeEntry[], skaterCats: string[], goalieCats: GoalieCategory[]) {
  const ctx = { state: { scoring: { ...DEFAULT_SCORING, confirmed: true, skater: skaterCats, goalie: goalieCats } }, resolve: () => undefined } as unknown as AppCtx;
  return render(
    <Ctx.Provider value={ctx}>
      <CategorySummary ins={ins} outs={outs} rater={rater} rate={rate} onBasis={() => {}} onCustomDays={() => {}} onRange={() => {}} periodOver={false} />
    </Ctx.Provider>,
  );
}
const cells = (root: ParentNode, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent);

describe('Trade Lab goalie categories', () => {
  const outS = impact('Out Skater', 2, { g: 10, a: 30 });
  const inS = impact('In Skater', 3, { g: 20, a: 10 });
  const outG = goalie('Out Goalie', sample(10, 6, 270, 300, 30, 36000)); // SV% .900, GAA 3.00, W/GP 0.60
  const inG = goalie('In Goalie', sample(5, 4, 140, 150, 10, 18000)); // SV% .933, GAA 2.00, W/GP 0.80

  it('adds the league’s goalie categories after the skater columns, from the goalies’ actual totals, with the unit in the label, and marks them not projected', () => {
    const { container } = renderSummary([skater(inS), inG], [skater(outS), outG], ['g', 'a'], ['w', 'svpct', 'gaa']);
    expect(cells(container, 'tr.tcs-head th.tcs-num').map((t) => t!.replace(/\*.*$/, ''))).toEqual(['G', 'A', 'W/GP', 'SV%', 'GAA']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')).toEqual(['2.0', '6.0', '0.60', '0.900', '3.00']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')).toEqual(['6.0', '3.0', '0.80', '0.933', '2.00']);
    // marked not projected: header title and screen-reader text, the table's own marker, the page note
    const refHeads = [...container.querySelectorAll('th.tcs-ref')];
    expect(refHeads).toHaveLength(3);
    for (const h of refHeads) {
      expect(h.getAttribute('title')).toBeNull(); // the visible note and screen-reader text say it; no extra tooltip (copy cleanup 2026-12-23)
      expect(h.textContent).toContain('(actual statistics, not projected)');
    }
    expect(container.querySelector('[data-goalie-note]')!.textContent).toMatch(/Goalies are not projected and are not included in the category record/);
    expect(container.querySelectorAll('td[data-not-projected]').length).toBeGreaterThan(0);
  });

  it('goalie categories decide nothing: no bold winner, no difference (a dash), and the category record counts only the skater categories', () => {
    const { container } = renderSummary([skater(inS), inG], [skater(outS), outG], ['g', 'a'], ['w', 'svpct', 'gaa']);
    expect(container.querySelector('[data-record]')!.textContent).toBe('1–1–0'); // G up, A down; the three goalie categories are not in it
    const refBold = [...container.querySelectorAll('tbody td.tcs-ref')].map((td) => td.querySelector('b') !== null);
    expect(refBold.every((b) => !b)).toBe(true);
    expect(cells(container, 'tfoot td.tcs-ref')).toEqual(['—', '—', '—']);
  });

  it('a goalie with no games in the basis reads n/a; a side missing one of two goalies is flagged ** with its note, never counted as zero', () => {
    const none = renderSummary([skater(inS), goalie('Rookie', undefined)], [skater(outS), outG], ['g'], ['svpct']).container;
    expect(cells(none, 'tbody tr[data-side="in"] td.tcs-ref')).toEqual(['n/a']);
    expect(none.querySelector('[data-goalie-missing-note]')).toBeNull();
    document.body.innerHTML = '';
    const partial = renderSummary([skater(inS), inG, goalie('Rookie', undefined)], [skater(outS), outG], ['g'], ['svpct']).container;
    expect(cells(partial, 'tbody tr[data-side="in"] td.tcs-ref')[0]).toMatch(/^0\.933\*\*/); // only In Goalie's numbers; Rookie is left out
    expect(partial.querySelector('[data-goalie-missing-note]')!.textContent).toMatch(/left out of that total/);
  });

  it('a goalie-only trade still shows the goalie categories (nothing is projected)', () => {
    const { container } = renderSummary([inG], [outG], ['g', 'a'], ['svpct', 'gaa']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-ref')).toEqual(['0.900', '3.00']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-ref')).toEqual(['0.933', '2.00']);
  });

  it('skater regression: a trade with no goalies, or a league with no goalie categories, shows exactly the skater table and no goalie note', () => {
    for (const goalies of [[], ['svpct'] as GoalieCategory[]]) {
      document.body.innerHTML = '';
      const { container } = renderSummary([skater(inS)], [skater(outS)], ['g', 'a'], goalies);
      expect(cells(container, 'tr.tcs-head th.tcs-num')).toEqual(['G', 'A']);
      expect(container.querySelector('[data-goalie-note]')).toBeNull();
      expect(container.querySelectorAll('.tcs-ref')).toHaveLength(0);
      expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')).toEqual(['2.0', '6.0']);
      expect(cells(container, 'tfoot td[data-impact]')).toEqual(['+4.0', '−3.0']);
    }
  });
});

describe('Trade Lab player names include goalies (2026-12-20)', () => {
  const outS = impact('Out Skater', 2, { g: 10, a: 30 });
  const inS = impact('In Skater', 3, { g: 20, a: 10 });
  const outG = goalie('Out Goalie', sample(10, 6, 270, 300, 30, 36000)); // SV% .900
  const inG = goalie('In Goalie', sample(5, 4, 140, 150, 10, 18000)); // SV% .933
  const names = (c: ParentNode, side: string) => [...c.querySelectorAll(`tbody tr[data-side="${side}"] th.tcs-names .tcs-name`)].map((e) => e.textContent);
  const label = (c: ParentNode, side: string) => c.querySelector(`tbody tr[data-side="${side}"] th.tcs-names .tcs-side`)!.textContent;

  it('a goalie-only, single-player trade names the goalie on each side, labelled Outgoing / Incoming Players, beside that side’s own statistic', () => {
    const { container } = renderSummary([inG], [outG], ['g', 'a'], ['svpct']);
    expect(names(container, 'out')).toEqual(['Out Goalie']);
    expect(names(container, 'in')).toEqual(['In Goalie']);
    expect(label(container, 'out')).toBe('Outgoing Players');
    expect(label(container, 'in')).toBe('Incoming Players');
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-ref')).toEqual(['0.900']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-ref')).toEqual(['0.933']);
    expect(container.querySelectorAll('[data-goalie-note]')).toHaveLength(1);
  });

  it('a mixed multi-player trade names every skater and goalie on the right side, with each side’s statistics on its own row', () => {
    const outS2 = impact('Out Skater B', 1, { g: 5, a: 5 });
    const { container } = renderSummary([skater(inS), inG], [skater(outS), skater(outS2), outG], ['g', 'a'], ['svpct']);
    expect(names(container, 'out')).toEqual(['Out Skater', 'Out Skater B', 'Out Goalie']);
    expect(names(container, 'in')).toEqual(['In Skater', 'In Goalie']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')).toEqual(['2.5', '6.5', '0.900']); // out: skaters' summed projection, then the goalie's actual SV%
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')).toEqual(['6.0', '3.0', '0.933']);
  });

  it('a goalie with no games is still named; a trade with a goalie on one side only names the other side’s players and says none for an empty side', () => {
    const { container } = renderSummary([skater(inS)], [outG], ['g'], ['svpct']);
    expect(names(container, 'out')).toEqual(['Out Goalie']);
    expect(names(container, 'in')).toEqual(['In Skater']);
    const empty = renderSummary([], [skater(outS)], ['g'], ['svpct']).container;
    expect(empty.querySelector('tbody tr[data-side="in"] th.tcs-names')!.textContent).toMatch(/No players/);
  });
});

describe('goalieColumnsFor (shared with the Matchup Planner)', () => {
  const line = (id: string, s: GoalieSample) => ({ id, sample: s, dates: [] });
  it('ratios come from the combined components; counts are per goalie game, or summed on the matchup basis; the outcome is never decided', () => {
    const a = [line('a', sample(10, 6, 270, 300, 30, 36000)), line('b', sample(5, 4, 140, 150, 10, 18000))];
    const [w, sv, gaa] = goalieColumnsFor(['w', 'svpct', 'gaa'], a, [], false);
    expect(w!.unit).toBe('perGame');
    expect(w!.me.value).toBeCloseTo(10 / 15, 6);
    expect(sv!.me.value).toBeCloseTo(410 / 450, 6); // never the average of .900 and .933
    expect(gaa!.me.value).toBeCloseTo((40 * 3600) / 54000, 6);
    expect(w!.opponent.value).toBeNull();
    expect(w!.outcome).toBe('Not projected');
    const [wTotal] = goalieColumnsFor(['w'], a, [], true);
    expect(wTotal!.unit).toBe('total');
    expect(wTotal!.me.value).toBe(10);
  });
});
