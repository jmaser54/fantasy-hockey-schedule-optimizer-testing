// @vitest-environment jsdom
// Player timeframes (PP-002; docs/PROJECT_SOURCE_OF_TRUTH.md §P "Player timeframes"): inheritance, isolation, all four options through the app's real rate loading, PP-001 edits on top, persistence.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, PlayerRaterFile } from '../data/format.ts';
import { GAMELOG_SKATER_VALUES } from '../data/format.ts';
import { deserialize, reducer, serialize, type Action, type AppState } from '../state/appState.ts';
import { matchupHasWork, scenarioChanged, type SavedRate } from '../state/matchupScenarios.ts';
import { matchupOwner } from '../state/projectionEdits.ts';
import type { PlayerRates } from '../state/playerRates.ts';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { Host, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
import type { LeaveGuard } from './useLeaveGuard.ts';
import type { RateChoice } from './TradeImpact.tsx';

// gp g a pts ppp shp sog hit blk pim pm fow toi ppg shg gwg fol hat, over 10 games.
const row = (g: number, a = 5): [number, ...number[]] => [10, g, a, g + a, 0, 0, 30, 0, 0, 0, 0, 0, 12000, 0, 0, 0, 0, 0];
const file = (g: Record<number, number>) => ({ gamesThrough: '2027-02-28', skaters: Object.fromEntries(Object.entries(g).map(([id, n]) => [`nhl-${id}`, { pos: 'F', s: row(n) }])), goalies: {} }) as unknown as PlayerRaterFile;
// Goals a game. Season: Aaron 1, Bruno 2, Carl 3, Xavier 2. Last season: Aaron 5, Bruno 1, Xavier 4 (Carl did not play).
const FILE = file({ 1: 10, 2: 20, 3: 30, 11: 20 });
const LAST = file({ 1: 50, 2: 10, 11: 40 });
// Game logs. Aaron: 0 goals on Feb 26, 3 on Feb 20, 6 on Jan 10. Bruno and Xavier: 4 on Feb 27.
const LOGS: Record<number, [string, number][]> = { 1: [['2027-02-26', 0], ['2027-02-20', 3], ['2027-01-10', 6]], 2: [['2027-02-27', 4]], 11: [['2027-02-27', 4]] };
const h = vi.hoisted(() => ({ hold: null as Promise<void> | null }));
const logOf = (id: number) => ({ kind: 'S', games: (LOGS[id] ?? []).map(([d, g]) => [d, 'AAA', 'ZZZ', 1, 'p', ...GAMELOG_SKATER_VALUES.map((k) => (k === 'g' ? g : 0))]) }) as unknown as GameLogFile;
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: FILE }),
}));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadPlayerRater: async () => LAST }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async (id: number) => { await h.hold; return logOf(id); }, resetGameLogCache: () => {} }));
afterEach(() => {
  cleanup();
  h.hold = null;
  sessionStorage.clear();
});

const run = (s: AppState, ...actions: Action[]) => actions.reduce(reducer, s);
const at = '2026-12-24T12:00:00.000Z';
const save = (id: string, name = id): Action => ({ type: 'matchupScenarioSaveNew', id, name, savedAt: at });
const resave: Action = { type: 'matchupScenarioSave', savedAt: at };
const open = (id: string): Action => ({ type: 'matchupScenarioOpen', id });
const SKATER = ['g', 'a', 'pts', 'gwg', 'hat'] as AppState['scoring']['skater'];
const base = (skater = SKATER) => seeded((s) => run({ ...s, scoring: { ...s.scoring, skater } }, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['x', 'gx'] } }, { type: 'matchupCopyMyTeam' }));
const LAST_SEASON: SavedRate = { basis: 'last-season', customDays: 30 };
const SEASON: SavedRate = { basis: 'season', customDays: 30 };
const rate = (s: AppState, playerId: string, r: SavedRate | null, team: 'me' | 'opponent' = 'me') => run(s, { type: 'matchupSetPlayerRate', owner: matchupOwner(s.matchup)!, team, playerId, rate: r });
const [G1, G2] = schedule.games.filter((g) => g.home === 'AAA').map((g) => g.id) as [string, string];
const edit = (s: AppState, value: number | null, gameId = G2) => run(s, { type: 'matchupSetProjection', owner: matchupOwner(s.matchup)!, playerId: 'a', gameId, category: 'g', value });
const of = (s: AppState, id: string) => s.matchupScenarios.find((x) => x.id === id)!.matchup;
const outside = (s: AppState) => JSON.stringify({ ...s, matchup: 0, matchupScenarios: 0 });

describe('state: a timeframe belongs to one player of one scenario', () => {
  const start = () => run(base(), { type: 'matchupDraft', id: 'd1' });

  it('is stored for that player only, even when it equals the matchup\'s, and removed on inheriting; nothing else changes', () => {
    const s = start();
    expect(s.matchup.playerRates).toBeUndefined();
    const own = rate(s, 'a', SEASON);
    expect(own.matchup.playerRates).toEqual({ me: { a: SEASON } } satisfies PlayerRates);
    expect(outside(own)).toBe(outside(s));
    const { playerRates: _r, ...rest } = own.matchup;
    expect(rest).toEqual(s.matchup);
    expect(rate(own, 'a', SEASON)).toBe(own);
    expect(rate(own, 'a', null).matchup).toEqual(s.matchup);
    expect(rate(s, 'a', null)).toBe(s);
  });

  it('keeps the two teams apart, even for a player who is on both', () => {
    const s = rate(rate(start(), 'a', LAST_SEASON), 'a', SEASON, 'opponent');
    expect(rate(s, 'a', null).matchup.playerRates).toEqual({ opponent: { a: SEASON } });
  });

  it('refuses another scenario\'s owner and a choice that is not one of the four', () => {
    const s = start();
    for (const owner of ['draft:other', 'scenario:d1', '']) expect(run(s, { type: 'matchupSetPlayerRate', owner, team: 'me', playerId: 'a', rate: SEASON })).toBe(s);
    expect(rate(s, 'a', { basis: null, customDays: 30 })).toBe(s);
    expect(rate(s, 'a', { basis: 'week', customDays: 30 } as unknown as SavedRate)).toBe(s);
    const none = base();
    expect(run(none, { type: 'matchupSetPlayerRate', owner: 'null', team: 'me', playerId: 'a', rate: SEASON })).toBe(none);
  });

  it('never touches a manual edit: setting, changing and removing a timeframe leaves the same edits', () => {
    let s = edit(start(), 1.2);
    const edits = s.matchup.projections;
    for (const r of [SEASON, LAST_SEASON, { basis: 'days', customDays: 7 } as SavedRate, null, LAST_SEASON, null]) {
      s = rate(s, 'a', r);
      expect(s.matchup.projections).toBe(edits);
    }
  });

  it('save, reload, reopen, rename and copy keep it; copies are independent; a new matchup inherits', () => {
    const range: SavedRate = { basis: 'range', customDays: 30, from: '2027-02-01', to: '2027-02-20' };
    let s = run(edit(rate(start(), 'a', range), 1.2), save('A'));
    expect(matchupOwner(s.matchup)).toBe('scenario:A');
    expect(JSON.stringify(s.matchupScenarios)).not.toContain('d1'); // the unsaved identity stays out of the saved one
    s = deserialize(serialize(s)).state;
    expect([s.matchup.playerRates, of(s, 'A').playerRates]).toEqual([{ me: { a: range } }, { me: { a: range } }]);
    s = run(s, { type: 'matchupScenarioRename', id: 'A', name: 'Renamed' }, save('B'));
    s = run(rate(s, 'a', LAST_SEASON), resave);
    expect([of(s, 'A').playerRates, of(s, 'B').playerRates]).toEqual([{ me: { a: range } }, { me: { a: LAST_SEASON } }]);
    s = run(s, open('A'));
    expect(s.matchup.playerRates).toEqual({ me: { a: range } });
    s = run(rate(s, 'a', null), resave);
    expect([of(s, 'A').playerRates, of(s, 'B').playerRates]).toEqual([undefined, { me: { a: LAST_SEASON } }]);
    expect(of(s, 'A').projections).toEqual(of(s, 'B').projections);
    s = run(run(s, open('B')), { type: 'matchupNew' });
    expect(s.matchup.playerRates).toBeUndefined();
    expect(of(s, 'B').playerRates).toEqual({ me: { a: LAST_SEASON } });
  });

  it('is an unsaved change of an open scenario until saved, and work worth asking about', () => {
    const s = run(base(), save('A'));
    const own = rate(s, 'a', SEASON);
    expect(scenarioChanged(own.matchup, undefined, own.matchupScenarios[0]!)).toBe(true);
    expect(scenarioChanged(rate(own, 'a', null).matchup, undefined, own.matchupScenarios[0]!)).toBe(false);
    expect(run(own, open('A')).matchup.playerRates).toBeUndefined();
    const empty = seeded().matchup;
    expect([matchupHasWork(empty), matchupHasWork({ ...empty, playerRates: { me: { a: SEASON } } })]).toEqual([false, true]);
  });

  it('tolerates malformed data and follows a player id change', () => {
    const s = rate(start(), 'a', LAST_SEASON);
    const raw = JSON.parse(serialize(s));
    raw.matchup.playerRates.me = { ...raw.matchup.playerRates.me, b: { basis: null, customDays: 30 }, c: 5, d: { basis: 'days' } };
    raw.matchup.playerRates.opponent = [];
    raw.matchup.playerRates.other = { x: SEASON };
    expect(deserialize(JSON.stringify(raw)).state.matchup.playerRates).toEqual({ me: { a: LAST_SEASON } });
    expect(run(s, { type: 'matchupReplaceId', from: 'a', to: 'a2' }).matchup.playerRates).toEqual({ me: { a2: LAST_SEASON } });
  });
});

// ---------------------------------------------------------------------------
// The view

function App({ initial, box, leaveGuard }: { initial: AppState; box: Partial<HarnessBox>; leaveGuard?: LeaveGuard }) {
  const [choice, setChoice] = useState<RateChoice>({ basis: null, customDays: 30 }); // held by the app, as in App.tsx
  return <Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} rateChoice={choice} onRateChoice={setChoice} leaveGuard={leaveGuard} /></Host>;
}
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const click = async (name: string | RegExp, within_: HTMLElement = document.body) => {
  fireEvent.click(within(within_).getByRole('button', { name }));
  await settle();
};
async function mount(initial = base()) {
  const box: Partial<HarnessBox> = {};
  const view = render(<App initial={initial} box={box} />);
  await settle();
  if (!initial.matchup.sim) {
    await click('Lineups');
    await click('Simulate Matchup');
  }
  return { box, view };
}
const bd = () => document.getElementById('mp-breakdown')!;
const total = (side: 'in' | 'out') => bd().querySelector(`.pp-${side} .pp-total b`)!.textContent;
const cell = (side: 'in' | 'out', cat: string) => document.querySelector(`.tcs-table tbody tr[data-side="${side}"] td[data-cat="${cat}"]`)!.textContent;
const line_ = (name: string) => within(bd()).getByRole('button', { name: `Edit Projections for ${name}` }).closest('li')!;
const line = (name: string) => line_(name).querySelector('.pp-calc')!.textContent;
const top = () => document.querySelector<HTMLElement>('.tcs-section')!;
const page = () => document.querySelector<HTMLElement>('.ipa')!;
const adjust = () => click('Set Player Production Rates', top());
/** Shows the team a player is on (Xavier is the opponent's), as the user would with the team switch. */
const team = (side: 'in' | 'out') => page().querySelectorAll<HTMLButtonElement>('.ipa-teams button')[side === 'in' ? 0 : 1]!;
const rowOf = (name: string) => {
  fireEvent.click(team(name === 'Xavier Xu' ? 'out' : 'in'));
  return within(page()).getByRole('group', { name });
};
const choice = (name: string) => within(rowOf(name)).getByRole<HTMLSelectElement>('combobox', { name: `Production Timeframe for ${name}` });
const shown = (name: string) => choice(name).selectedOptions[0]!.textContent;
const box_ = (name: string) => rowOf(name).querySelector<HTMLElement>('.ipa-rate')!;
const own = (name: string) => box_(name).classList.contains('own');
const stage = (name: string, option: string) => {
  fireEvent.change(choice(name), { target: { value: [...choice(name).options].find((o) => o.textContent === option)!.value } });
};
const back = () => click('Back', page());
const savePage = () => click('Save', page());
const pick = async (name: string, option: string) => {
  await adjust();
  stage(name, option);
  await savePage();
  await back();
};
const DEFAULT = 'Matchup default';
const RESET = 'Reset Player Production Rates';
const ask = () => screen.queryByRole('alertdialog');
/** On the main page. */
const resetAll = async () => {
  await click(RESET);
  await click('Reset', ask()!);
};
const tile = (cat: string, game: number) => document.querySelectorAll<HTMLElement>('.mpj-game')[game]!.querySelector<HTMLElement>(`.mpj-tile[data-cat="${cat}"]`)!;
const vals = (cat: string) => [0, 1].map((g) => tile(cat, g).querySelector('.mpj-value')!.textContent);
const set = async (cat: string, value: string, game: number) => {
  const head = document.querySelectorAll('.mpj-game-head')[game]!;
  if (head.getAttribute('aria-expanded') === 'false') fireEvent.click(head);
  fireEvent.click(tile(cat, game).querySelector('.mpj-open')!);
  fireEvent.change(tile(cat, game).querySelector('input')!, { target: { value } });
  await click('Save');
  await settle();
};
const editor = async (name: string, f: () => void | Promise<void>) => {
  await click(`Edit Projections for ${name}`);
  await f();
  await click(/Back/);
};

describe('the player timeframe in Matchup Projections', () => {
  it('everyone inherits: changing the matchup\'s timeframe updates every skater and stores nothing', async () => {
    const { box } = await mount();
    expect([line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu')]).toEqual(['1.00 × 2 = 2.0', '2.00 × 2 = 4.0', '2.00 × 2 = 4.0']);
    await click('Last Season', top());
    expect([line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu')]).toEqual(['5.00 × 2 = 10.0', '1.00 × 2 = 2.0', '4.00 × 2 = 8.0']);
    await adjust();
    for (const n of ['Aaron Able', 'Bruno Baker', 'Xavier Xu']) expect([shown(n), own(n)]).toEqual([DEFAULT, false]);
    expect(box.state!.matchup.playerRates).toBeUndefined();
  });

  it('one player\'s own timeframe changes his projection and his team\'s totals only, and stays when the matchup\'s changes', async () => {
    const { box } = await mount();
    const opponent = [cell('out', 'G'), cell('out', 'PTS')];
    await pick('Aaron Able', 'Last Season');
    expect([line('Aaron Able'), line('Bruno Baker'), total('in')]).toEqual(['5.00 × 2 = 10.0', '2.00 × 2 = 4.0', '14.0']);
    expect([cell('out', 'G'), cell('out', 'PTS')]).toEqual(opponent);
    expect(cell('in', 'G')).toContain('14.0');
    expect(cell('in', 'PTS')).toContain('16.0'); // goals 10 + 4, assists 1 + 1
    await adjust();
    expect([shown('Aaron Able'), own('Aaron Able'), shown('Bruno Baker'), own('Bruno Baker')]).toEqual(['Last Season', true, DEFAULT, false]);
    await back();
    await click('Last X Days', top());
    expect([line('Aaron Able'), line('Bruno Baker')]).toEqual(['5.00 × 2 = 10.0', '4.00 × 2 = 8.0']);
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON } });
  });

  it('Reset All Stat Adjustments returns every edit to the timeframe in use: his own where he has one, the matchup\'s for the rest, and keeps both choices', async () => {
    const { box } = await mount();
    await pick('Aaron Able', 'Last Season');
    await click('Last X Days', top());
    const clean = [line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu'), total('in'), total('out'), cell('in', 'PTS')];
    expect(clean.slice(0, 3)).toEqual(['5.00 × 2 = 10.0', '4.00 × 2 = 8.0', '4.00 × 2 = 8.0']);
    for (const n of ['Aaron Able', 'Bruno Baker', 'Xavier Xu']) await editor(n, () => set('g', '9', 1));
    expect(total('in')).not.toBe(clean[3]);
    await click('Reset All Stat Adjustments');
    await click('Reset', screen.getByRole('alertdialog'));
    await editor('Bruno Baker', () => expect(vals('g')).toEqual(['4.00', '4.00']));
    await editor('Aaron Able', () => expect(vals('g')).toEqual(['5.00', '5.00']));
    expect([line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu'), total('in'), total('out'), cell('in', 'PTS')]).toEqual(clean);
    expect(box.state!.matchup.projections).toBeUndefined();
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON } });
  });

  it('choosing the timeframe the matchup already has is still his own; Matchup default gives it back', async () => {
    const { box } = await mount();
    await pick('Aaron Able', 'Season');
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: SEASON } });
    await click('Last Season', top());
    expect([line('Aaron Able'), line('Bruno Baker')]).toEqual(['1.00 × 2 = 2.0', '1.00 × 2 = 2.0']);
    await pick('Aaron Able', DEFAULT);
    expect(line('Aaron Able')).toBe('5.00 × 2 = 10.0');
    expect(box.state!.matchup.playerRates).toBeUndefined();
  });

  it('an opponent\'s player works the same and leaves the user\'s team alone', async () => {
    const { box } = await mount();
    await pick('Xavier Xu', 'Last Season');
    expect([total('in'), total('out')]).toEqual(['6.0', '8.0']);
    expect(box.state!.matchup.playerRates).toEqual({ opponent: { x: LAST_SEASON } });
  });

  it.each([
    ['Season', async () => {}, '1.00 × 2 = 2.0'],
    ['Last Season', async () => {}, '5.00 × 2 = 10.0'],
    ['Last X Days', async (box_: HTMLElement) => { fireEvent.change(within(box_).getByLabelText('Last X Days: number of days'), { target: { value: '14' } }); }, '1.50 × 2 = 3.0'], // Feb 15-28: 0 and 3
    ['Custom Range', async (box_: HTMLElement) => {
      fireEvent.change(within(box_).getByLabelText('Custom Range: from date'), { target: { value: '2027-01-01' } });
      fireEvent.change(within(box_).getByLabelText('Custom Range: to date'), { target: { value: '2027-02-20' } });
    }, '4.50 × 2 = 9.0'], // 3 and 6
  ])('%s gives a player exactly what it gives everyone at the matchup level, in every projected game', async (option, more, want) => {
    await mount();
    await click(option, top());
    await more(top());
    await settle();
    const matchup = line('Aaron Able');
    cleanup();
    const { box } = await mount();
    await adjust();
    stage('Aaron Able', option);
    await more(rowOf('Aaron Able'));
    await savePage();
    await back();
    expect([matchup, line('Aaron Able')]).toEqual([want, want]);
    expect(line('Bruno Baker')).toBe('2.00 × 2 = 4.0');
    expect(Object.keys(box.state!.matchup.playerRates!.me!)).toEqual(['a']);
    await click('Edit Projections for Aaron Able');
    expect(vals('g')).toEqual([want.slice(0, 4), want.slice(0, 4)]);
    expect(vals('pts')).toEqual([0, 1].map((g) => (Number(vals('g')[g]) + Number(vals('a')[g])).toFixed(2)));
  });

  it('a custom period keeps the matchup selector\'s rules: an unusable count is not taken, an unusable range projects nothing and says why', async () => {
    const { box } = await mount();
    await adjust();
    stage('Aaron Able', 'Last X Days');
    fireEvent.change(within(rowOf('Aaron Able')).getByLabelText('Last X Days: number of days'), { target: { value: '0' } });
    await savePage();
    expect(box.state!.matchup.playerRates!.me!.a!.customDays).toBe(30);
    stage('Aaron Able', 'Custom Range');
    expect((within(rowOf('Aaron Able')).getByLabelText('Custom Range: from date') as HTMLInputElement).value).toBe('2027-01-30');
    fireEvent.change(within(rowOf('Aaron Able')).getByLabelText('Custom Range: from date'), { target: { value: '2027-02-28' } });
    fireEvent.change(within(rowOf('Aaron Able')).getByLabelText('Custom Range: to date'), { target: { value: '2027-02-01' } });
    expect(rowOf('Aaron Able').textContent).toContain('Date range is invalid');
    await savePage();
    await back();
    expect(line('Aaron Able')).toBe('n/a');
    expect(document.querySelector('.pp-missing')!.textContent).toContain('(Aaron Able');
  });

  it('a manual edit takes precedence over every timeframe, in its own game only; Restore returns to the baseline of now', async () => {
    const { box } = await mount();
    await editor('Aaron Able', () => set('g', '1.2', 1));
    expect(line('Aaron Able')).toBe('1.00 × 1 + 1.20 = 2.2');
    const edits = JSON.stringify(box.state!.matchup.projections);
    await pick('Aaron Able', 'Last Season');
    expect(line('Aaron Able')).toBe('5.00 × 1 + 1.20 = 6.2');
    await click('Last X Days', top());
    expect([line('Aaron Able'), line('Bruno Baker')]).toEqual(['5.00 × 1 + 1.20 = 6.2', '4.00 × 2 = 8.0']);
    await pick('Aaron Able', 'Season');
    await pick('Aaron Able', 'Last Season');
    expect(JSON.stringify(box.state!.matchup.projections)).toBe(edits);
    await resetAll();
    expect(line('Aaron Able')).toBe('1.50 × 1 + 1.20 = 2.7'); // inheriting Last 30 Days again, the edit kept
    expect(JSON.stringify(box.state!.matchup.projections)).toBe(edits);
    await pick('Aaron Able', 'Last Season');
    await editor('Aaron Able', async () => {
      expect([vals('g'), vals('a'), vals('pts')]).toEqual([['5.00', '1.20'], ['0.50', '0.50'], ['5.50', '1.70']]);
      expect([0, 1].map((g) => tile('g', g).classList.contains('edited'))).toEqual([false, true]);
      expect(tile('pts', 1).querySelector('.mpj-open')).toBeNull(); // still calculated, never typed in
      fireEvent.click(document.querySelectorAll('.mpj-game-head')[1]!);
      await click('Restore Goals to 5.00');
      await click('Save');
      expect(vals('g')).toEqual(['5.00', '5.00']);
    });
    expect(box.state!.matchup.projections).toBeUndefined();
    await click('Season', top());
    await pick('Aaron Able', 'Season');
    expect(line('Aaron Able')).toBe('1.00 × 2 = 2.0'); // the restored edit does not come back
  });

  it('the per-game limits follow the timeframe: a hat-trick edit never exceeds the goals of the new baseline', async () => {
    const { box } = await mount();
    await pick('Aaron Able', 'Last Season'); // 5 goals a game: one hat trick at most
    await editor('Aaron Able', () => set('hat', '0.9', 0));
    await pick('Aaron Able', 'Season'); // 1 goal a game: a third of one
    await editor('Aaron Able', () => { expect(vals('hat')).toEqual(['0.33', '0.00']); });
    await pick('Aaron Able', 'Last Season');
    await editor('Aaron Able', () => { expect(vals('hat')).toEqual(['0.90', '0.00']); });
    expect(box.state!.matchup.projections).toEqual({ a: { [G1]: { hat: 0.9 } } });
  });

  it('the pencil is the only control on a row and opens his corrections, not the adjustments', async () => {
    await mount();
    expect([...line_('Aaron Able').querySelectorAll('button')].map((b) => b.className)).toEqual(['name-link', 'mp-open']);
    expect(document.querySelector('.mp-trend, [data-timeframe]')).toBeNull();
    await click('Edit Projections for Aaron Able');
    expect(page()).toBeNull();
    expect(document.querySelector('.mpj-player')!.textContent).toBe('Aaron Able');
  });

  it('goalies have neither a pencil nor an adjustment, and a stored goalie timeframe would change nothing', async () => {
    const { box } = await mount();
    expect(bd().querySelector('[data-projections="gk"]')).toBeNull();
    await adjust();
    expect(page().querySelector('[data-player="gk"], [data-player="gx"]')).toBeNull();
    await back();
    const table = document.querySelector('.tcs-table')!.textContent;
    act(() => box.dispatch!(save('A')));
    act(() => box.dispatch!({ type: 'matchupSetPlayerRate', owner: 'scenario:A', team: 'me', playerId: 'gk', rate: LAST_SEASON }));
    await settle();
    expect(document.querySelector('.tcs-table')!.textContent).toBe(table);
    fireEvent.click(document.querySelector<HTMLElement>('.tcs-ref button.tcs-cat')!);
    expect(bd().querySelector('.mp-open')).toBeNull();
  });

  it('reads back after a reload, belongs to its scenario, and the page closes when another one opens', async () => {
    const { box, view } = await mount();
    await pick('Aaron Able', 'Last Season');
    act(() => box.dispatch!(save('A')));
    act(() => box.dispatch!(save('B')));
    await resetAll();
    await adjust();
    act(() => box.dispatch!(resave));
    act(() => box.dispatch!(open('A')));
    await settle();
    expect(page()).toBeNull();
    expect(total('in')).toBe('14.0');
    act(() => box.dispatch!(open('B')));
    await settle();
    expect(total('in')).toBe('6.0');
    act(() => box.dispatch!(open('A')));
    const { state } = deserialize(serialize(box.state!));
    view.unmount();
    sessionStorage.clear();
    await mount(state);
    expect(total('in')).toBe('14.0');
    await adjust();
    expect([shown('Aaron Able'), shown('Bruno Baker')]).toEqual(['Last Season', DEFAULT]);
  });

  it('while the new timeframe loads the page keeps its place and says so', async () => {
    let go = () => {};
    await mount();
    h.hold = new Promise((done) => (go = done));
    await pick('Aaron Able', 'Last X Days');
    expect(bd()).toBeTruthy();
    expect(document.querySelector('.mp-hint')!.textContent).toBe('Loading player statistics…');
    go();
    await settle();
    expect(line('Aaron Able')).toBe('1.50 × 2 = 3.0');
    expect(document.querySelector('.mp-hint')!.textContent).toContain('Select a category');
  });
});

describe('Individual Player Production Rates', () => {
  const UNSAVED = 'Your player production rate adjustments have not been saved.';
  const save_ = () => within(page()).getByRole<HTMLButtonElement>('button', { name: 'Save' });
  const start = () => run(base(), { type: 'matchupDraft', id: 'd1' });

  it('opens from one button directly under the matchup\'s selector, with nothing else added there, and is a page of its own', async () => {
    await mount();
    const rate = document.querySelector('.mp-rate')!;
    expect([...rate.children].map((e) => e.className)).toEqual(['impact-controls', 'btn mp-adjust mp-soft']);
    expect(top().textContent).not.toMatch(/Choose a production rate|Reset Player|Adjust Players/);
    await adjust();
    expect([bd(), document.querySelector('.tcs-table'), screen.queryByRole('dialog')]).toEqual([null, null, null]);
    // The action row: the reference page's Back, then Save; no reset (2026-12-26). Title and description under it.
    expect([...page().querySelector('.mpj-bar')!.children].map((b) => [b.textContent, b.className])).toEqual([['‹ Back', 'mpj-back'], ['Save', 'btn small primary mpj-commit']]);
    expect(page().querySelector('.ipa-head')!.textContent).toBe('Individual Player Production RatesChoose a production rate timeframe to apply to all projected statistics for the selected player.');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Individual Player Production Rates' }));
    const ids = (side: 'in' | 'out') => {
      fireEvent.click(team(side));
      return [...page().querySelectorAll<HTMLElement>(`.ipa-team[data-side="${side}"] [data-player]`)].map((e) => e.dataset.player);
    };
    for (const side of ['in', 'out'] as const) expect(new Set(ids(side)).size).toBe(ids(side).length);
    expect(ids('in')).toEqual(expect.arrayContaining(['a', 'b']));
    expect(ids('out')).toContain('x');
    expect([...choice('Aaron Able').options].map((o) => o.textContent)).toEqual([DEFAULT, 'Season', 'Last Season', 'Last X Days', 'Custom Range']);
  });

  it('changes are staged until Save, which writes them all, for both teams, and nothing else', async () => {
    const { box } = await mount();
    await editor('Aaron Able', () => set('g', '1.2', 1));
    const before = box.state!;
    await adjust();
    expect(save_().disabled).toBe(true);
    stage('Aaron Able', 'Last Season');
    stage('Xavier Xu', 'Season');
    expect([save_().disabled, box.state!.matchup.playerRates]).toEqual([false, undefined]);
    await savePage();
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON }, opponent: { x: SEASON } });
    const { playerRates: _r, ...rest } = box.state!.matchup;
    expect(rest).toEqual(before.matchup); // the manual correction included
    expect(box.state!.matchupScenarios).toBe(before.matchupScenarios);
    expect(save_().disabled).toBe(true);
    stage('Aaron Able', 'Season');
    stage('Aaron Able', 'Last Season'); // back to what is saved: nothing to save
    expect(save_().disabled).toBe(true);
    await back(); // and Back does not ask
    expect([ask(), page()]).toEqual([null, null]);
    expect(line('Aaron Able')).toBe('5.00 × 1 + 1.20 = 6.2');
  });

  it('Back asks only with unsaved changes: Cancel stays, Discard writes nothing, Save writes and leaves', async () => {
    const { box } = await mount();
    await adjust();
    await back();
    expect(document.activeElement).toBe(within(top()).getByRole('button', { name: 'Set Player Production Rates' }));
    await adjust();
    stage('Aaron Able', 'Last Season');
    await back();
    expect(ask()!.querySelector('.confirm-msg')!.textContent).toBe(UNSAVED);
    expect([...ask()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancel', 'Discard', 'Save']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect([ask(), shown('Aaron Able')]).toEqual([null, 'Last Season']);
    await back();
    await click('Discard', ask()!);
    expect([page(), box.state!.matchup.playerRates, line('Aaron Able')]).toEqual([null, undefined, '1.00 × 2 = 2.0']);
    await adjust();
    expect(shown('Aaron Able')).toBe(DEFAULT);
    stage('Aaron Able', 'Last Season');
    await back();
    await click('Save', ask()!);
    expect([page(), line('Aaron Able')]).toEqual([null, '5.00 × 2 = 10.0']);
  });

  it('leaving some other way asks too, but only while something is unsaved', async () => {
    const guard: { current: (() => boolean) | null } = { current: null };
    render(<App initial={base()} box={{}} leaveGuard={guard} />);
    await settle();
    await click('Lineups');
    await click('Simulate Matchup');
    await adjust();
    expect(guard.current).toBeNull();
    stage('Aaron Able', 'Last Season');
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    expect(guard.current!()).toBe(false);
    expect(confirm).toHaveBeenCalledWith(`${UNSAVED}\n\nLeave without saving?`);
    confirm.mockRestore();
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false); // a refresh is held back too
    await savePage();
    expect(guard.current).toBeNull();
    expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  describe('the two resets of the matchup (owner 2026-12-26)', () => {
    const STATS = 'Reset All Stat Adjustments';
    const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
    /** Own timeframes and manual corrections on both teams, saved in scenarios A and B (B is open). */
    const both = async () => {
      const m = await mount();
      await click('Last Season', top());
      await editor('Aaron Able', () => set('g', '1.2', 1));
      await editor('Xavier Xu', () => set('g', '1.7', 1));
      await pick('Aaron Able', 'Season');
      await pick('Xavier Xu', 'Season');
      act(() => m.box.dispatch!(save('A')));
      act(() => m.box.dispatch!(save('B')));
      return m;
    };
    const basis = () => within(top()).getByRole('button', { name: 'Last Season' }).getAttribute('aria-pressed');

    it('one row directly above Projected Production Rate, rates left and stats right, off while there is nothing to reset', async () => {
      await mount();
      const row = document.querySelector('.mp-resets')!;
      expect([...row.children].map((b) => b.textContent)).toEqual([RESET, STATS]);
      expect(row.nextElementSibling).toBe(top());
      expect(top().querySelector('h3')!.textContent).toBe('Projected Production Rate');
      expect([screen.getAllByRole('button', { name: RESET }).length, screen.getAllByRole('button', { name: STATS }).length]).toEqual([1, 1]);
      expect([button(RESET).disabled, button(STATS).disabled]).toEqual([true, true]);
      await pick('Aaron Able', 'Season');
      expect([button(RESET).disabled, button(STATS).disabled]).toEqual([false, true]);
    });

    it.each([
      [RESET, 'Reset Player Production Rates?', 'All individual player production rates will be reset to the overall Matchup production rate.', 'playerRates'],
      [STATS, 'Reset All Manual Stat Adjustments?', 'All manual stat changes in this matchup will be cleared.', 'projections'],
    ] as const)('%s: asks in the owner\'s words, Cancel changes nothing, and confirming clears that layer alone for both teams, in this scenario only, through save and reopening', async (name, title, body, layer) => {
      const { box } = await both();
      const before = box.state!;
      expect([Object.keys(before.matchup.playerRates!), Object.keys(before.matchup.projections!)]).toEqual([['me', 'opponent'], ['a', 'x']]);
      await click(name);
      expect([within(ask()!).getByRole('heading').textContent, ask()!.querySelector('.confirm-msg')!.textContent]).toEqual([title, body]);
      await click('Cancel', ask()!);
      expect([ask(), box.state === before, document.activeElement]).toEqual([null, true, button(name)]);
      await click(name);
      await click('Reset', ask()!);
      const rest = { ...before.matchup };
      delete rest[layer];
      expect(box.state).toEqual({ ...before, matchup: rest }); // the other layer, rosters, lineups and every scenario as they were
      expect([basis(), button(RESET).disabled, button(STATS).disabled]).toEqual(['true', layer === 'playerRates', layer === 'projections']);
      const lines = layer === 'playerRates' ? ['5.00 × 1 + 1.20 = 6.2', '4.00 × 1 + 1.70 = 5.7'] : ['1.00 × 2 = 2.0', '2.00 × 2 = 4.0'];
      expect([line('Aaron Able'), line('Xavier Xu')]).toEqual(lines);
      // B is saved without that layer; A, reopened, has all of both; B, reopened after a reload, is still without it.
      act(() => box.dispatch!({ type: 'matchupScenarioSave', savedAt: '2026-12-26T00:00:00.000Z' }));
      const s = deserialize(serialize(box.state!)).state;
      const a = run(s, { type: 'matchupScenarioOpen', id: 'A' });
      expect([a.matchup.playerRates, a.matchup.projections]).toEqual([before.matchup.playerRates, before.matchup.projections]);
      const b = run(a, { type: 'matchupScenarioOpen', id: 'B' });
      expect([b.matchup.playerRates, b.matchup.projections]).toEqual([rest.playerRates, rest.projections]);
    });

    it('both, one after the other, leave the matchup as if neither had been used', async () => {
      const { box } = await both();
      await resetAll();
      await click(STATS);
      await click('Reset', ask()!);
      expect([line('Aaron Able'), line('Xavier Xu'), basis()]).toEqual(['5.00 × 2 = 10.0', '4.00 × 2 = 8.0', 'true']);
      expect([box.state!.matchup.playerRates, box.state!.matchup.projections]).toEqual([undefined, undefined]);
      await adjust();
      expect(['Aaron Able', 'Xavier Xu'].map(shown)).toEqual([DEFAULT, DEFAULT]);
    });
  });

  it('the reducer refuses another scenario\'s owner and an empty reset', () => {
    const s = rate(start(), 'a', LAST_SEASON);
    expect(run(s, { type: 'matchupResetPlayerRates', owner: 'draft:other' })).toBe(s);
    const clean = run(s, { type: 'matchupResetPlayerRates', owner: matchupOwner(s.matchup)! });
    expect(clean.matchup).toEqual(start().matchup);
    expect(run(clean, { type: 'matchupResetPlayerRates', owner: matchupOwner(clean.matchup)! })).toBe(clean);
  });

  it('the day count and the dates are inside the dropdown, on the player\'s one row', async () => {
    const { box } = await mount();
    await adjust();
    const kids = () => [...rowOf('Aaron Able').children].map((e) => e.className);
    const text = () => box_('Aaron Able').querySelector('.ipa-rate-text')!;
    const field = (label: string) => within(box_('Aaron Able')).getByLabelText<HTMLInputElement>(label);
    expect([kids(), text().textContent]).toEqual([['ipa-name', 'ipa-rate'], DEFAULT]);
    stage('Aaron Able', 'Last X Days');
    expect([kids(), text().textContent, text().querySelectorAll('input').length]).toEqual([['ipa-name', 'ipa-rate own'], 'LastDays', 1]); // Last [30] Days
    fireEvent.change(field('Last X Days: number of days'), { target: { value: '400' } });
    expect(field('Last X Days: number of days').getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field('Last X Days: number of days'), { target: { value: '14' } });
    stage('Aaron Able', 'Custom Range');
    expect([kids(), text().textContent]).toEqual([['ipa-name', 'ipa-rate own'], 'Jan 30–Feb 28']); // the short dates the phone layout shows
    fireEvent.change(field('Custom Range: from date'), { target: { value: '2027-02-28' } });
    fireEvent.change(field('Custom Range: to date'), { target: { value: '2027-02-01' } });
    expect(within(box_('Aaron Able')).getByRole('status').textContent).toBe('Date range is invalid');
    expect(kids()).toEqual(['ipa-name', 'ipa-rate own bad']); // the note is part of the control, not a line of the row
    expect(field('Custom Range: from date').getAttribute('aria-describedby')).toBe(within(box_('Aaron Able')).getByRole('status').id);
    fireEvent.change(field('Custom Range: from date'), { target: { value: '2027-01-01' } });
    expect(within(box_('Aaron Able')).queryByRole('status')).toBeNull();
    await savePage();
    expect(box.state!.matchup.playerRates!.me!.a).toMatchObject({ basis: 'range', from: '2027-01-01', to: '2027-02-01', customDays: 14 });
  });

  it('one team at a time, the user\'s first, under their real names; switching keeps what is staged on both', async () => {
    const s = base();
    const { box } = await mount({ ...s, teamName: 'Puck Dynasty', matchup: { ...s.matchup, opponent: { ...s.matchup.opponent, name: 'Rink Rats' } } });
    await adjust();
    const pressed = () => [team('in'), team('out')].map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
    const names = () => [...page().querySelectorAll('[data-player]')].map((e) => (e as HTMLElement).dataset.player);
    expect(pressed()).toEqual([['Puck Dynasty', 'true'], ['Rink Rats', 'false']]);
    expect([names().includes('a'), names().includes('x')]).toEqual([true, false]);
    stage('Aaron Able', 'Last Season');
    fireEvent.click(team('out'));
    expect(pressed()).toEqual([['Puck Dynasty', 'false'], ['Rink Rats', 'true']]);
    expect([names().includes('a'), names().includes('x')]).toEqual([false, true]);
    stage('Xavier Xu', 'Season');
    fireEvent.click(team('in'));
    expect(shown('Aaron Able')).toBe('Last Season');
    await savePage();
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON }, opponent: { x: SEASON } });
    await back();
    expect([...bd().querySelectorAll('.pp-side-label')].map((e) => e.textContent)).toEqual(['Puck Dynasty', 'Rink Rats']);
  });

  it('without a team name the user\'s team is My Team, on the page and in the breakdown', async () => {
    await mount();
    expect(bd().querySelector('.pp-in .pp-side-label')!.textContent).toBe('My Team');
    await adjust();
    expect(team('in').textContent).toBe('My Team');
  });

  it('the styles behind the look: both buttons share one treatment, names are a little larger than the dropdown\'s text, nothing wraps (2026-12-24)', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    expect(css).toMatch(/\.btn\.mp-soft, \.mpj \.mpj-reset\.mp-soft \{ border: 1\.5px/);
    const size = (sel: string) => Number(new RegExp(`^${sel.replace(/\./g, '\\.')} \\{[^}]*font-size: ([\\d.]+)px`, 'm').exec(css)![1]);
    const [name, control] = [size('.ipa-name'), size('.ipa-rate')];
    expect(name - control).toBeGreaterThan(0);
    expect(name - control).toBeLessThanOrEqual(2);
    expect(css).toMatch(/^\.ipa-name \{[^}]*white-space: nowrap/m);
    expect(css).not.toMatch(/^\.ipa-row \{[^}]*wrap/m);
  });
});
