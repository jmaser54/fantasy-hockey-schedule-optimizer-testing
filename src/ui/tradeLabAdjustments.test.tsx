// @vitest-environment jsdom
// Trade Lab player adjustments (PP-003; docs/PROJECT_SOURCE_OF_TRUTH.md §B "Trade Lab"): a skater's own production rate, manual corrections of single games, and their isolation from the Matchup Planner.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerRaterFile } from '../data/format.ts';
import { deserialize, readSave, reducer, serialize, type Action, type AppState } from '../state/appState.ts';
import type { TradeSim } from '../state/simSnapshot.ts';
import { Host, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { TradesView } from './Trades.tsx';
import type { LeaveGuard } from './useLeaveGuard.ts';

// gp g a pts ppp shp sog hit blk pim pm fow toi ppg shg gwg fol hat
const row = (g: number, toi = 12000): [number, ...number[]] => [10, g, 5, g + 5, 0, 0, 30, 0, 0, 0, 0, 0, toi, 0, 0, 0, 0, 0];
const FILE = { gamesThrough: '2027-02-28', skaters: { 'nhl-1': { pos: 'F', s: row(10) }, 'nhl-2': { pos: 'F', s: row(20) }, 'nhl-11': { pos: 'F', s: row(20) }, 'nhl-12': { pos: 'F', s: row(5) } }, goalies: {} } as unknown as PlayerRaterFile;
const LAST = { ...FILE, skaters: { 'nhl-1': { pos: 'F', s: row(50) }, 'nhl-11': { pos: 'F', s: row(20) } } } as unknown as PlayerRaterFile;
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: FILE }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => '20252026', useRateSources: () => ({ ready: true, lastSeason: '20252026', sources: { current: FILE, last: LAST } }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const gamesOf = (team: string) => schedule.games.filter((g) => g.home === team || g.away === team).map((g) => g.id);
const A1 = gamesOf('AAA')[0]!; // the first of Aaron's two games
const run = (s: AppState, ...actions: Action[]) => actions.reduce(reducer, s);
const PLAIN = ['g', 'a', 'atoi'] as AppState['scoring']['skater'];
const start = (adds = ['x'], drops = ['a'], skater = PLAIN, more: (s: AppState) => AppState = (s) => s) =>
  seeded((s0) => {
    const s = more({ ...s0, scoring: { ...s0.scoring, skater, confirmed: true }, scenario: { adds, drops } });
    return run(s, { type: 'tradeSimulate', sim: { roster: s.roster, adds, drops, period: null } });
  });
const edit = (value: number | null, gameId = A1, category = 'g', playerId = 'a'): Action => ({ type: 'tradeSetProjection', playerId, gameId, category, value });
const days = (customDays: number) => ({ basis: 'days' as const, customDays });
const LS = { basis: 'last-season' as const, customDays: 30 };
/** Everything in the app but the simulated trade. */
const outside = (s: AppState) => JSON.stringify({ ...s, tradeSim: 0 });

function mount(initial: AppState) {
  const box: Partial<HarnessBox> = {};
  const guard: LeaveGuard = { current: null };
  const r = render(<Host initial={initial} box={box}><TradesView leaveGuard={guard} onGoRoster={() => {}} /></Host>);
  return { box, guard, ...r };
}
const sim = (box: Partial<HarnessBox>) => box.state!.tradeSim!;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const cell = (side: 'out' | 'in', cat = 'G') => document.querySelector(`tbody tr[data-side="${side}"] td[data-cat="${cat}"]`)!.textContent;
const calc = (side: 'out' | 'in', cat = 'G') => [...document.querySelectorAll(`.pp-row[data-cat="${cat}"] .pp-${side} .pp-calc`)].map((e) => e.textContent);
const pencil = (name: string) => screen.queryByRole('button', { name: `Edit Projections for ${name}` });
const rate = (name: string) => screen.getByLabelText(`Production Timeframe for ${name}`) as HTMLSelectElement;
const pick = (name: string, basis: string) => fireEvent.change(rate(name), { target: { value: basis } });
const type = (stat: string, value: string) => {
  fireEvent.click(document.querySelector(`.mpj-game.open .mpj-tile[data-cat="${stat}"] .mpj-open`)!);
  fireEvent.change(document.querySelector('.mpj-tile.editing input')!, { target: { value } });
};
const dialog = () => within(screen.getByRole('alertdialog'));

describe('state: the adjustments belong to the simulated trade', () => {
  it('a rate or a correction changes the simulated trade and nothing else, the Matchup Planner included', () => {
    const s = run(start(), { type: 'matchupDraft', id: 'd1' }, { type: 'matchupSetProjection', owner: 'draft:d1', playerId: 'a', gameId: A1, category: 'g', value: 7 }, { type: 'matchupSetPlayerRate', owner: 'draft:d1', team: 'me', playerId: 'a', rate: days(7) });
    const next = run(s, edit(1.5), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }, { type: 'tradeSetRate', rate: days(14) });
    expect(outside(next)).toBe(outside(s));
    expect(next.tradeSim).toEqual({ ...s.tradeSim, projections: { a: { [A1]: { g: 1.5 } } }, playerRates: { a: LS }, rate: days(14) });
    // and the other way round: nothing the Matchup Planner does reaches the trade
    const back = run(next, { type: 'matchupResetProjections', owner: 'draft:d1' }, { type: 'matchupResetPlayerRates', owner: 'draft:d1' }, { type: 'matchupNew' });
    expect(back.tradeSim).toBe(next.tradeSim);
  });
  it('refuses a player who is not in the trade, a value that is not a number and a category that is calculated or a goalie’s', () => {
    const s = start();
    for (const a of [edit(1, A1, 'g', 'b'), edit(Number.NaN), edit(1, A1, 'pts'), edit(1, A1, 'svpct'), { type: 'tradeSetPlayerRate', playerId: 'b', rate: LS }, { type: 'tradeSetPlayerRate', playerId: 'a', rate: { basis: null, customDays: 30 } }] as Action[]) expect(run(s, a)).toBe(s);
    const none = { ...s, tradeSim: null };
    for (const a of [edit(1), { type: 'tradeSetRate', rate: LS }, { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }, { type: 'tradeResetPlayerRates' }, { type: 'tradeResetProjections' }] as Action[]) expect(run(none, a)).toBe(none);
  });
  it('the two resets are independent, and one player’s reset leaves the others', () => {
    const s = run(start(), edit(1), edit(2, gamesOf('ZZZ')[0]!, 'g', 'x'), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS });
    const rates = run(s, { type: 'tradeResetPlayerRates' });
    expect([rates.tradeSim!.playerRates, rates.tradeSim!.projections]).toEqual([undefined, s.tradeSim!.projections]);
    const stats = run(s, { type: 'tradeResetProjections' });
    expect([stats.tradeSim!.playerRates, stats.tradeSim!.projections]).toEqual([{ a: LS }, undefined]);
    expect(Object.keys(run(s, { type: 'tradeResetProjections', playerId: 'a' }).tradeSim!.projections!)).toEqual(['x']);
  });
  it('simulating a changed trade keeps the adjustments of the players still in it; applying it clears them', () => {
    const s = run(start(['x', 'y'], ['a']), edit(1), edit(2, gamesOf('YYY')[0]!, 'g', 'y'), { type: 'tradeSetPlayerRate', playerId: 'y', rate: LS }, { type: 'tradeSetRate', rate: days(9) });
    const again = run(s, { type: 'tradeSimulate', sim: { roster: s.roster, adds: ['x'], drops: ['a'], period: null } });
    expect(again.tradeSim).toEqual({ roster: s.roster, adds: ['x'], drops: ['a'], period: null, rate: days(9), projections: { a: { [A1]: { g: 1 } } } });
    expect(run(again, { type: 'scenarioApply' }).tradeSim).toBeNull();
  });
  it('survives a reload unchanged with no protected copy; a save without adjustments loads as before; unusable ones are dropped', () => {
    const s = run(start(), edit(1.5), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }, { type: 'tradeSetRate', rate: { basis: 'range', customDays: 30, from: '2027-01-01', to: '2027-02-01' } });
    const back = readSave(serialize(s));
    expect(back.state.tradeSim).toEqual(s.tradeSim);
    expect(back.protect).toBeUndefined();
    expect(deserialize(serialize(start())).state.tradeSim).toEqual(start().tradeSim);
    const raw = JSON.parse(serialize(start())) as { tradeSim: Record<string, unknown> };
    Object.assign(raw.tradeSim, { rate: 'x', playerRates: { a: { basis: 'nope', customDays: 3 }, x: 4 }, projections: { a: { [A1]: { g: 'x', pts: 3 } } } });
    expect(deserialize(JSON.stringify(raw)).state.tradeSim).toEqual(start().tradeSim);
  });
  it('a manual total of Goals stops applying when the league starts scoring its parts', () => {
    const s = run(start(), edit(1.5));
    const split = run(s, { type: 'setScoring', scoring: { ...s.scoring, skater: ['g', 'a', 'ppg'] } });
    expect(split.tradeSim!.projections).toEqual({ a: { [A1]: { 'old:g': 1.5 } } });
  });
});

describe('Trade Results', () => {
  it('names the two sides Outgoing Players and Incoming Players everywhere, and never "You"', () => {
    mount(start());
    expect([...document.querySelectorAll('.ts-label')].map((e) => e.textContent)).toEqual(['Outgoing Players', 'Incoming Players']);
    expect([...document.querySelectorAll('.tcs-side')].map((e) => e.textContent)).toEqual(['Outgoing Players', 'Incoming Players']);
    expect([...document.querySelectorAll('.pp-row[data-cat="G"] .pp-side-label')].map((e) => e.textContent)).toEqual(['Outgoing Players', 'Incoming Players']);
    expect(document.body.textContent).not.toMatch(/Giving up|Receiving|\bYou\b/);
  });
  it('without adjustments every figure is rate × remaining games, and both resets are off', () => {
    mount(start());
    expect([cell('out'), cell('in'), calc('out'), calc('in')]).toEqual(['2.0', '4.0', ['1.00 × 2 = 2.0'], ['2.00 × 2 = 4.0']]);
    for (const n of ['Reset Player Production Rates', 'Reset All Stat Adjustments']) expect((screen.getByRole('button', { name: n }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.textContent).not.toMatch(/own production rate|manual stat adjustments count/);
  });
  it('every skater has one pencil; a goalie has none and is not on the rates page', () => {
    mount(start(['x', 'gx'], ['a', 'gk']));
    expect(document.querySelectorAll('.trade-summary .mp-open')).toHaveLength(2);
    expect([!!pencil('Aaron Able'), !!pencil('Xavier Xu'), pencil('Gus Keeper'), pencil('Gil Xeno')]).toEqual([true, true, null, null]);
    click('Set Player Production Rates');
    expect(screen.queryByText('Gus Keeper')).toBeNull();
    click('Incoming Players');
    expect(screen.queryByText('Gil Xeno')).toBeNull();
  });
  it('a goalie-only trade has no adjustment controls', () => {
    mount(start(['gx'], ['gk']));
    for (const n of ['Reset Player Production Rates', 'Reset All Stat Adjustments', 'Set Player Production Rates']) expect(screen.queryByRole('button', { name: n })).toBeNull();
  });
  it('IR is the red text marker beside the name on both sides: the user’s own IR and a saved Opponent Team’s', () => {
    mount(start(['x'], ['a'], PLAIN, (s) => ({ ...s, roster: s.roster.map((e) => (e.playerId === 'a' ? { ...e, onIr: true } : e)), opponents: [{ id: 'o', name: 'Rivals', roster: [{ playerId: 'x', onIr: true }] }] })));
    const tags = [...document.querySelectorAll('.trade-summary .mp-ir')];
    expect(tags.map((e) => [e.textContent, e.previousElementSibling!.textContent])).toEqual([['[IR]', 'Aaron Able'], ['[IR]', 'Xavier Xu']]);
    expect(document.querySelector('.trade-summary .badge')).toBeNull();
  });
  it('counts every scheduled game, not the lineup: a player the lineup has no room for is projected and correctable for all of them', () => {
    // two C slots, and three centers stay on the roster: Yuri never fits every night, but both of his games count
    mount(start(['x', 'y'], ['a']));
    expect(calc('in')).toEqual(['2.00 × 2 = 4.0', '0.50 × 2 = 1.0']);
    fireEvent.click(pencil('Yuri Young')!);
    expect(document.querySelectorAll('.mpj-game')).toHaveLength(2);
    expect(document.querySelector('.mpj-spot')).toBeNull(); // no Bench or IR: a lineup has no part in it
  });
});

describe('Set Player Production Rates', () => {
  it('opens on Outgoing Players with everyone on the trade default; a saved choice covers all of his statistics and nobody else’s', () => {
    const { box } = mount(start());
    click('Set Player Production Rates');
    expect(document.activeElement?.textContent).toBe('Individual Player Production Rates');
    expect(document.querySelector('.tl-results')).toBeNull();
    expect(screen.getByRole('button', { name: 'Outgoing Players' }).getAttribute('aria-pressed')).toBe('true');
    expect(rate('Aaron Able').selectedOptions[0]!.textContent).toBe('Trade default');
    expect(document.body.textContent).not.toContain('Matchup default');
    pick('Aaron Able', 'last-season');
    expect(sim(box).playerRates).toBeUndefined(); // staged
    click('Save');
    expect(sim(box).playerRates).toEqual({ a: { basis: 'last-season', customDays: 30 } });
    click(/Back/);
    expect([cell('out'), cell('in')]).toEqual(['10.0', '4.0']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Set Player Production Rates' }));
    expect(document.querySelector('.impact-basis')!.textContent).toContain('Players with their own production rate use that rate instead.');
    // the trade's own timeframe moves the players who inherit it, not him
    act(() => box.dispatch!({ type: 'tradeSetRate', rate: LS }));
    expect(cell('out')).toBe('10.0');
  });
  it('keeps unsaved choices while switching sides, and Save writes both', () => {
    const { box } = mount(start());
    click('Set Player Production Rates');
    pick('Aaron Able', 'last-season');
    click('Incoming Players');
    expect(screen.queryByText('Aaron Able')).toBeNull();
    pick('Xavier Xu', 'days');
    click('Outgoing Players');
    expect(rate('Aaron Able').value).toBe('last-season');
    click('Incoming Players');
    expect(rate('Xavier Xu').value).toBe('days');
    click('Save');
    expect(sim(box).playerRates).toEqual({ a: { basis: 'last-season', customDays: 30 }, x: { basis: 'days', customDays: 30 } });
  });
  it('leaving with unsaved choices asks with the approved words: Cancel stays, Discard drops them, Save writes them', () => {
    const { box, guard } = mount(start());
    const open = () => { click('Set Player Production Rates'); pick('Aaron Able', 'last-season'); click(/Back/); };
    open();
    expect(screen.getByRole('alertdialog').textContent).toContain('Your player production rate adjustments have not been saved.');
    expect(dialog().getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Discard', 'Save']);
    expect(guard.current).not.toBeNull(); // another tab asks too
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(rate('Aaron Able').value).toBe('last-season');
    click(/Back/);
    fireEvent.click(dialog().getByRole('button', { name: 'Discard' }));
    expect([sim(box).playerRates, cell('out'), guard.current]).toEqual([undefined, '2.0', null]);
    open();
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    expect([sim(box).playerRates, cell('out')]).toEqual([{ a: { basis: 'last-season', customDays: 30 } }, '10.0']);
  });
  it('the reset asks first and never touches a manual correction', () => {
    const { box } = mount(run(start(), edit(3), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }));
    expect(calc('out')).toEqual(['5.00 × 1 + 3.00 = 8.0']);
    click('Reset Player Production Rates');
    expect(screen.getByRole('alertdialog').textContent).toContain('All individual player production rates will be reset to the overall Trade production rate.');
    fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(sim(box).playerRates).toBeDefined();
    click('Reset Player Production Rates');
    fireEvent.click(dialog().getByRole('button', { name: 'Reset' }));
    expect([sim(box).playerRates, sim(box).projections]).toEqual([undefined, { a: { [A1]: { g: 3 } } }]);
    expect(calc('out')).toEqual(['1.00 × 1 + 3.00 = 4.0']);
  });
});

describe('Player Stat Corrections', () => {
  it('a correction changes one statistic of one game of one player, on top of his rate', () => {
    const { box } = mount(start());
    fireEvent.click(pencil('Aaron Able')!);
    expect([...document.querySelectorAll('.mpj-head > *')].map((e) => e.textContent)).toEqual(['Trade Projections', 'Aaron Able', 'C, AAA · Outgoing Players', 'This Week · Mar 1 – Mar 2, 2027']);
    expect(document.querySelectorAll('.mpj-game')).toHaveLength(2);
    type('g', '2.5');
    expect(sim(box).projections).toBeUndefined(); // staged
    click('Save');
    expect(sim(box).projections).toEqual({ a: { [A1]: { g: 2.5 } } });
    click(/Back/);
    expect([cell('out'), calc('out'), cell('in'), cell('out', 'A')]).toEqual(['3.5', ['1.00 × 1 + 2.50 = 3.5'], '4.0', '1.0']);
    expect(document.activeElement).toBe(pencil('Aaron Able'));
    expect(document.querySelector('.tl-production')!.textContent).toContain('Games with manual stat adjustments count their own values.');
    // his rate changes only the game that was not corrected
    act(() => box.dispatch!({ type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }));
    expect(calc('out')).toEqual(['5.00 × 1 + 2.50 = 7.5']);
  });
  it('ice time stays an average: one corrected game moves his rate, not a total', () => {
    mount(run(start(), edit(1800, A1, 'atoi'))); // 30:00 and 20:00
    expect([cell('out', 'ATOI'), calc('out', 'ATOI')]).toEqual(['25:00', ['25:00 per game']]);
  });
  it('a player with no rate is n/a until every game has a value; then the total counts', () => {
    const only = (...ids: string[]) => { cleanup(); mount(run(start(['z'], ['a']), ...ids.map((id) => edit(1, id, 'g', 'z')))); return cell('in'); };
    const [Z1, Z2] = gamesOf('XXX') as [string, string]; // Zane is not in the statistics file
    expect([only(), only(Z1), only(Z1, Z2)]).toEqual(['n/a', 'n/a', '2.0']);
  });
  it('in a league that scores power-play points the parts are edited and the totals follow, hat tricks capped by the game’s goals', () => {
    const { box } = mount(start(['x'], ['a'], ['g', 'a', 'ppp', 'hat']));
    fireEvent.click(pencil('Aaron Able')!);
    expect(document.querySelector('.mpj-tile[data-cat="g"]')!.className).toContain('derived');
    type('hat', '1');
    click('Save');
    expect(document.querySelector('.mpj-errors')!.textContent).toContain('Maximum for this game is 0.33.');
    expect(sim(box).projections).toBeUndefined();
    type('evg', '3');
    click('Save');
    expect(sim(box).projections).toEqual({ a: { [A1]: { evg: 3, hat: 1 } } });
    click(/Back/);
    expect(cell('out')).toBe('4.0');
  });
  it('one player’s reset and the reset of everyone ask first and keep the rates', () => {
    const { box } = mount(run(start(), edit(3), edit(3, gamesOf('ZZZ')[1]!, 'g', 'x'), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }));
    fireEvent.click(pencil('Aaron Able')!);
    click('Reset Stat Adjustments');
    expect(screen.getByRole('alertdialog').textContent).toContain('All manual stat changes for Aaron Able in this trade will be cleared.');
    fireEvent.click(dialog().getByRole('button', { name: 'Reset' }));
    expect(Object.keys(sim(box).projections!)).toEqual(['x']);
    click(/Back/);
    click('Reset All Stat Adjustments');
    expect(screen.getByRole('alertdialog').textContent).toContain('All manual stat changes in this trade will be cleared.');
    fireEvent.click(dialog().getByRole('button', { name: 'Reset' }));
    expect([sim(box).projections, sim(box).playerRates]).toEqual([undefined, { a: LS }]);
  });
  it('a correction outside the selected period is kept but counts nothing in it', () => {
    mount(run(start(), edit(9, 'another-game')));
    expect([cell('out'), calc('out')]).toEqual(['2.0', ['1.00 × 2 = 2.0']]);
    expect((screen.getByRole('button', { name: 'Reset All Stat Adjustments' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the trade’s timeframe', () => {
  it('is saved with the simulated trade, kept through Edit Trade and Simulate, and shown again after a reload', () => {
    const { box } = mount(start());
    click('Last Season');
    expect(sim(box).rate).toEqual({ basis: 'last-season', customDays: 30 });
    expect(cell('out')).toBe('10.0');
    click('Edit Trade');
    click('Simulate Trade');
    expect(cell('out')).toBe('10.0');
    const saved = deserialize(serialize(box.state!)).state;
    cleanup();
    mount(saved);
    expect(screen.getByRole('button', { name: 'Last Season' }).getAttribute('aria-pressed')).toBe('true');
    expect(cell('out')).toBe('10.0');
  });
  it('changing it never marks the results as changed', () => {
    const { box } = mount(run(start(), edit(2), { type: 'tradeSetPlayerRate', playerId: 'a', rate: LS }));
    click('Last Season');
    expect(document.querySelector('.tl-pending')).toBeNull();
    expect((sim(box) as TradeSim).projections).toBeDefined();
  });
});
