// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SCORING } from '../domain/scoring.ts';
import type { ImpactPlayer } from '../domain/tradeImpact.ts';
import { Ctx, type AppCtx } from './context.ts';
import type { RateBasis } from '../domain/productionRate.ts';
import { CategorySummary, ProductionControls, TradeSummary, type RateInfo, type TradeEntry } from './TradeImpact.tsx';
import { PlayerCardProvider } from './PlayerCard.tsx';

afterEach(() => {
  document.body.innerHTML = '';
});

const impact = (id: string, scheduled: number, c: Record<string, number>): ImpactPlayer => ({ id, name: id, defenseman: false, scheduled, rate: { games: 10, c } });
const entry = (p: ImpactPlayer): TradeEntry => ({ id: p.id, name: p.name, positions: ['C'], onIr: false, impact: p });
const rate = { ready: true, basis: 'season', bases: ['season', 'last-season', 'days', 'range'], customDays: 30, from: '2026-11-08', to: '2026-12-07', window: undefined, seasonData: true, lastSeason: '20252026', anchor: '2026-12-07' } as RateInfo;
const rater = { ready: true, file: {} } as never;

function renderSummary(ins: ImpactPlayer[], outs: ImpactPlayer[], skater: string[], periodOver = false, onBasis: (b: RateBasis) => void = () => {}) {
  const ctx = { state: { scoring: { ...DEFAULT_SCORING, confirmed: true, skater } }, resolve: () => undefined } as unknown as AppCtx;
  return render(
    <Ctx.Provider value={ctx}>
      <CategorySummary ins={ins.map(entry)} outs={outs.map(entry)} rater={rater} rate={rate} onBasis={onBasis} onCustomDays={() => {}} onRange={() => {}} periodOver={periodOver} />
    </Ctx.Provider>,
  );
}
const cells = (root: ParentNode, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent);

describe('CategorySummary', () => {
  const out = impact('Out Skater', 2, { g: 10, a: 30, fol: 40 }); // per game 1.0 / 3.0 / 4.0 -> 2 / 6 / 8
  const inn = impact('In Skater', 3, { g: 20, a: 10, fol: 10 }); // 2.0 / 1.0 / 1.0 -> 6 / 3 / 3
  it('one table: a row per side with the player names, a column per category, the impact row aligned under it and the record last', () => {
    const { container } = renderSummary([inn], [out], ['g', 'a', 'fol']);
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect(container.querySelectorAll('.table-wrap')).toHaveLength(1); // one scroll container: table and impact row scroll together
    expect(cells(container, 'tr.tcs-head th.tcs-num')).toEqual(['G', 'A', 'FOL']);
    expect(cells(container, 'tbody tr[data-side] th.tcs-names')).toEqual(['Outgoing PlayersOut Skater', 'Incoming PlayersIn Skater']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')).toEqual(['2.0', '6.0', '8.0']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')).toEqual(['6.0', '3.0', '3.0']);
    // every row has the same category columns (the record is one cell spanning both player rows), so nothing can misalign
    expect(new Set([...container.querySelectorAll('tr.tcs-head, tbody tr[data-side], tfoot tr')].map((r) => r.querySelectorAll('.tcs-num').length)).size).toBe(1);
    // the record is one cell in the LAST column of the header row, spanning the header and both player rows (centred across the whole shaded table)
    expect(container.querySelectorAll('tbody td.tcs-recc[rowspan]')).toHaveLength(1);
    const rc = container.querySelector('td.tcs-recc[rowspan]')!;
    expect(rc.getAttribute('rowspan')).toBe('3');
    expect(rc.parentElement!.classList.contains('tcs-head')).toBe(true);
    expect(rc.parentElement!.lastElementChild).toBe(rc);
    expect(cells(container, 'tfoot td[data-impact]')).toEqual(['+4.0', '−3.0', '−5.0']);
    expect(container.querySelector('[data-record]')!.textContent).toBe('2–1–0');
    expect(container.querySelector('tfoot [data-record]')).toBeNull(); // the record is with the players, not in the impact row
    expect(container.querySelector('h3')!.textContent).toBe('Projected Production');
  });
  it('bolds the winning total per category (the lower FOL wins) and colors the impact by benefit', () => {
    const { container } = renderSummary([inn], [out], ['g', 'a', 'fol']);
    const bold = (side: string) => [...container.querySelectorAll(`tbody tr[data-side="${side}"] td.tcs-num`)].map((td) => td.querySelector('b') !== null);
    expect(bold('in')).toEqual([true, false, true]); // G higher, A lower, FOL lower (better)
    expect(bold('out')).toEqual([false, true, false]);
    const tone = (c: string) => container.querySelector(`tfoot td[data-cat="${c}"] .tcs-delta`)!.className;
    expect(tone('G')).toContain('delta-pos');
    expect(tone('A')).toContain('delta-neg');
    expect(tone('FOL')).toContain('delta-pos'); // FOL fell 5.0: favorable although the arithmetic change is negative
  });
  it('a tie bolds neither side and is neutral; several players per side list all names', () => {
    const a2 = impact('A Two', 2, { g: 10 });
    const { container } = renderSummary([impact('In One', 2, { g: 10 }), impact('In Two', 2, { g: 10 })], [out, a2], ['g']);
    expect(cells(container, 'tbody tr[data-side] th.tcs-names .tcs-name')).toEqual(['Out Skater', 'A Two', 'In One', 'In Two']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')).toEqual(['4.0']); // 2 + 2 against 2 + 2
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')).toEqual(['4.0']);
    expect(container.querySelectorAll('tbody b')).toHaveLength(0);
    expect(container.querySelector('tfoot .tcs-delta')!.className).toContain('impact-even');
    expect(container.querySelector('[data-record]')!.textContent).toBe('0–0–1');
  });
  it('a real change that displays as 0.0 still picks a winner (bold), shows a signed colored impact and counts in the record; a genuine tie does not', () => {
    const base = impact('Base', 1, { g: 50, fol: 50 }), up = impact('Up', 1, { g: 50.4, fol: 50.4 }); // per game 5.0 vs 5.04: one decimal shows 5.0 for both
    const { container } = renderSummary([up], [base], ['g', 'fol', 'a']);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num').slice(0, 2)).toEqual(['5.0', '5.0']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num').slice(0, 2)).toEqual(['5.0', '5.0']);
    expect(cells(container, 'tfoot td[data-impact]').slice(0, 2)).toEqual(['+0.04', '+0.04']); // never "+0.0": a real change gets the digits it needs
    const bold = (side: string) => [...container.querySelectorAll(`tbody tr[data-side="${side}"] td.tcs-num`)].map((td) => td.querySelector('b') !== null);
    expect(bold('in').slice(0, 2)).toEqual([true, false]); // G: higher wins; FOL: higher is worse, so In does not win...
    expect(bold('out').slice(0, 2)).toEqual([false, true]); // ...Out has the lower FOL
    const tone = (c: string) => container.querySelector(`tfoot td[data-cat="${c}"] .tcs-delta`)!.className;
    expect(tone('G')).toContain('delta-pos');
    expect(tone('FOL')).toContain('delta-neg');
  });
  it('the record is green when better categories outnumber worse ones, crimson when worse outnumber better, and neutral when equal (whatever the ties)', () => {
    const o = impact('O', 1, { g: 10, a: 10, sog: 10, hit: 10 });
    const state = (c: Record<string, number>, ids: string[]) => {
      const { container } = renderSummary([impact('I', 1, c)], [o], ids);
      const r = container.querySelector('[data-record]')!;
      return [r.textContent, r.getAttribute('data-state'), r.className];
    };
    expect(state({ g: 20, a: 20, sog: 5 }, ['g', 'a', 'sog'])).toEqual(['2–1–0', 'good', 'tcs-rec good']);
    expect(state({ g: 5, a: 5, sog: 20 }, ['g', 'a', 'sog'])).toEqual(['1–2–0', 'bad', 'tcs-rec bad']);
    expect(state({ g: 20, a: 5, sog: 10, hit: 10 }, ['g', 'a', 'sog', 'hit'])).toEqual(['1–1–2', 'even', 'tcs-rec even']); // ties do not tip it
    expect(state({ g: 10 }, ['g'])).toEqual(['0–0–1', 'even', 'tcs-rec even']);
  });
  it('the production controls sit with Projected Production (in its heading row), with every basis, and choosing one reports it; they stay when there is no table', () => {
    const picked: string[] = [];
    const { container } = renderSummary([impact('I', 1, { g: 20 })], [impact('O', 1, { g: 10 })], ['g'], false, (b) => picked.push(b));
    const section = container.querySelector('.tcs-section')!;
    expect(section.querySelector('.tl-card-head h3')!.textContent).toBe('Projected Production');
    expect(section.querySelector('.tl-card-head .impact-controls .impact-window')).not.toBeNull();
    expect([...section.querySelectorAll('.impact-window button')].map((b) => b.textContent)).toEqual(['Season', 'Last Season', 'Last X Days', 'Custom Range']);
    (section.querySelectorAll('.impact-window button')[1] as HTMLButtonElement).click();
    expect(picked).toEqual(['last-season']);
    const none = renderSummary([], [], ['g'], true).container;
    expect(none.querySelector('table')).toBeNull();
    expect(none.querySelector('.impact-window')).not.toBeNull();
  });
  it('shows nothing when the period has no games left or nobody is projected', () => {
    expect(renderSummary([inn], [out], ['g'], true).container.querySelector('table')).toBeNull();
    expect(renderSummary([], [], ['g']).container.querySelector('table')).toBeNull();
  });
  it('ATOI is a rate: the higher package ATOI is bold, m:ss, no multiplication by games, and it counts in the record', () => {
    const hi = impact('Hi', 9, { g: 10, toi: 12600 }), lo = impact('Lo', 1, { g: 10, toi: 11400 }); // 21:00 vs 19:00 per game; games remaining differ and must not matter
    const { container } = renderSummary([hi], [lo], ['g', 'atoi']);
    expect(cells(container, 'tr.tcs-head th.tcs-num')).toEqual(['G', 'ATOI']);
    expect(container.querySelector('tr.tcs-head th[title]:last-of-type, tr.tcs-head th.tcs-last')!.getAttribute('title')).toMatch(/time on ice/i);
    expect(cells(container, 'tbody tr[data-side="out"] td.tcs-num')[1]).toBe('19:00');
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')[1]).toBe('21:00');
    expect(container.querySelector('tbody tr[data-side="in"] td[data-cat="ATOI"] b')).not.toBeNull();
    expect(container.querySelector('tbody tr[data-side="out"] td[data-cat="ATOI"] b')).toBeNull();
    expect(cells(container, 'tfoot td[data-impact]')[1]).toBe('+2:00');
    expect(container.querySelector('[data-record]')!.textContent).toBe('2–0–0'); // G is better (9 games vs 1) and so is ATOI
  });
  it('ATOI with no ice time reads n/a, with no bold side', () => {
    const { container } = renderSummary([impact('In', 3, { g: 10 })], [impact('Out', 3, { g: 10, toi: 12000 })], ['atoi']);
    expect(cells(container, 'tbody tr[data-side="in"] td.tcs-num')).toEqual(['n/a']);
    expect(container.querySelectorAll('tbody b')).toHaveLength(0);
  });
});

describe('Trade Lab names open Player Cards (presentation only)', () => {
  const ctxWith = (nhl: Record<string, number>) => ({ state: { scoring: { ...DEFAULT_SCORING, confirmed: true, skater: ['g'] } }, resolve: (id: string) => (nhl[id] ? { nhlId: nhl[id] } : undefined) }) as unknown as AppCtx;
  const inn = impact('In Skater', 3, { g: 20 });
  const out = impact('Out Skater', 2, { g: 10 });
  it('the trade summary and the category summary link each player who has an NHL id, and leave the others as plain text', () => {
    const { container } = render(
      <Ctx.Provider value={ctxWith({ 'In Skater': 11 })}>
        <PlayerCardProvider>
          <TradeSummary ins={[entry(inn)]} outs={[entry(out)]} />
          <CategorySummary ins={[entry(inn)]} outs={[entry(out)]} rater={rater} rate={rate} onBasis={() => {}} onCustomDays={() => {}} onRange={() => {}} periodOver={false} />
        </PlayerCardProvider>
      </Ctx.Provider>,
    );
    const links = [...container.querySelectorAll('button.name-link')].map((b) => b.textContent);
    expect(links).toEqual(['In Skater', 'In Skater']); // once in the summary bubbles, once in the category table
    expect(container.querySelector('.ts-out .ts-player')!.textContent).toContain('Out Skater');
    expect(container.querySelector('.ts-out button.name-link')).toBeNull();
  });
});

describe('ProductionControls: Last X days and Custom range (2026-12-10)', () => {
  const info = (over: Partial<RateInfo>): RateInfo => ({ ...rate, ...over });
  const show = (r: RateInfo, h = { b: vi.fn(), d: vi.fn(), r: vi.fn() }) => ({ h, ...render(<ProductionControls rate={r} onBasis={h.b} onCustomDays={h.d} onRange={h.r} />) });
  it('offers the four bases as one pressed-state group, and the inputs slot is there (empty) for Season and Last season', () => {
    const { container } = show(info({}));
    const group = container.querySelector('[role="group"][aria-label="Production basis"]')!;
    expect([...group.querySelectorAll('button')].map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Season', 'true'], ['Last Season', 'false'], ['Last X Days', 'false'], ['Custom Range', 'false']]);
    expect(container.querySelector('.impact-slot')!.children.length).toBe(0);
  });
  it('Last X days shows the day count, which only takes whole numbers from 1 to 365', () => {
    const { container, h } = show(info({ basis: 'days' }));
    const input = screen.getByLabelText('Last X Days: number of days') as HTMLInputElement;
    expect(input.value).toBe('30');
    fireEvent.change(input, { target: { value: '7' } });
    expect(h.d).toHaveBeenLastCalledWith(7);
    fireEvent.change(input, { target: { value: '400' } });
    expect(h.d).toHaveBeenCalledTimes(1); // out of range is not applied
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('.impact-range')).toBeNull();
  });
  it('Custom range shows labelled From and To dates (capped at the latest complete night) and reports both when one changes', () => {
    const { h } = show(info({ basis: 'range', window: { ok: true, from: '2026-11-08', to: '2026-12-07' } }));
    const from = screen.getByLabelText('Custom Range: from date') as HTMLInputElement;
    const to = screen.getByLabelText('Custom Range: to date') as HTMLInputElement;
    expect([from.value, to.value, from.type, to.max]).toEqual(['2026-11-08', '2026-12-07', 'date', '2026-12-07']);
    fireEvent.change(from, { target: { value: '2026-11-20' } });
    expect(h.r).toHaveBeenLastCalledWith('2026-11-20', '2026-12-07');
    fireEvent.change(to, { target: { value: '2026-12-01' } });
    expect(h.r).toHaveBeenLastCalledWith('2026-11-08', '2026-12-01');
  });
  it('an unusable range marks both date inputs invalid', () => {
    show(info({ basis: 'range', from: '2026-12-05', to: '2026-12-01', window: { ok: false, issue: 'order' } }));
    expect(screen.getByLabelText('Custom Range: from date').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Custom Range: to date').getAttribute('aria-invalid')).toBe('true');
  });
  it('choosing a basis reports it', () => {
    const { h } = show(info({}));
    fireEvent.click(screen.getByRole('button', { name: 'Custom Range' }));
    expect(h.b).toHaveBeenCalledWith('range');
    fireEvent.click(screen.getByRole('button', { name: 'Last X Days' }));
    expect(h.b).toHaveBeenLastCalledWith('days');
  });
});
