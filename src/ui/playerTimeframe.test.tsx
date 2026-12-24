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
import { useState } from 'react';
import { Host, schedule, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';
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

function App({ initial, box }: { initial: AppState; box: Partial<HarnessBox> }) {
  const [choice, setChoice] = useState<RateChoice>({ basis: null, customDays: 30 }); // held by the app, as in App.tsx
  return <Host initial={initial} box={box}><MatchupView onGoSettings={() => {}} rateChoice={choice} onRateChoice={setChoice} /></Host>;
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
const line = (name: string) => within(bd()).getByRole('button', { name: `Edit Projections for ${name}` }).closest('li')!.querySelector('.pp-calc')!.textContent;
const trend = (name: string) => within(bd()).getByRole('button', { name: new RegExp(`^Production Timeframe for ${name}:`) });
const dialog = () => screen.getByRole('dialog');
const top = () => document.querySelector<HTMLElement>('.tcs-section')!;
const pick = async (name: string, option: string) => {
  fireEvent.click(trend(name));
  await click(option, dialog());
  await click('Save', dialog());
};
const tile = (cat: string, game: number) => document.querySelectorAll<HTMLElement>('.mpj-game')[game]!.querySelector<HTMLElement>(`.mpj-tile[data-cat="${cat}"]`)!;
const vals = (cat: string) => [0, 1].map((g) => tile(cat, g).querySelector('.mpj-value')!.textContent);
const set = async (cat: string, value: string, game: number) => {
  const head = document.querySelectorAll('.mpj-game-head')[game]!;
  if (head.getAttribute('aria-expanded') === 'false') fireEvent.click(head);
  fireEvent.click(tile(cat, game).querySelector('.mpj-open')!);
  fireEvent.change(tile(cat, game).querySelector('input')!, { target: { value } });
  fireEvent.click(within(tile(cat, game)).getByRole('button', { name: 'Save' }));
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
    expect(trend('Aaron Able').getAttribute('aria-label')).toBe('Production Timeframe for Aaron Able: Last Season');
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
    expect(trend('Aaron Able').className).toContain('own');
    expect(trend('Bruno Baker').className).not.toContain('own');
    await click('Last X Days', top());
    expect([line('Aaron Able'), line('Bruno Baker')]).toEqual(['5.00 × 2 = 10.0', '4.00 × 2 = 8.0']);
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON } });
  });

  it('Reset All returns every edit to the timeframe in use: his own where he has one, the matchup\'s for the rest, and keeps both choices', async () => {
    const { box } = await mount();
    await pick('Aaron Able', 'Last Season');
    await click('Last X Days', top());
    const clean = [line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu'), total('in'), total('out'), cell('in', 'PTS')];
    expect(clean.slice(0, 3)).toEqual(['5.00 × 2 = 10.0', '4.00 × 2 = 8.0', '4.00 × 2 = 8.0']);
    for (const n of ['Aaron Able', 'Bruno Baker', 'Xavier Xu']) await editor(n, () => set('g', '9', 1));
    expect(total('in')).not.toBe(clean[3]);
    await editor('Bruno Baker', async () => {
      await click('Reset All');
      await click('Reset All', screen.getByRole('alertdialog'));
      expect(vals('g')).toEqual(['4.00', '4.00']);
    });
    await editor('Aaron Able', () => expect(vals('g')).toEqual(['5.00', '5.00']));
    expect([line('Aaron Able'), line('Bruno Baker'), line('Xavier Xu'), total('in'), total('out'), cell('in', 'PTS')]).toEqual(clean);
    expect(box.state!.matchup.projections).toBeUndefined();
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: LAST_SEASON } });
    expect(trend('Bruno Baker').getAttribute('aria-label')).toMatch(/: Last 30 Days$|: Last X Days/);
  });

  it('choosing the timeframe the matchup already has is still his own; Reset gives it back', async () => {
    const { box } = await mount();
    fireEvent.click(trend('Aaron Able'));
    expect(dialog().textContent).toContain('Same as the matchup: Season.');
    expect(within(dialog()).queryByRole('button', { name: 'Reset' })).toBeNull();
    await click('Season', dialog());
    expect(dialog().textContent).toContain('Set for this player only. The matchup uses Season.');
    expect(box.state!.matchup.playerRates).toBeUndefined(); // written by Save, not before
    await click('Save', dialog());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box.state!.matchup.playerRates).toEqual({ me: { a: SEASON } });
    await click('Last Season', top());
    expect([line('Aaron Able'), line('Bruno Baker')]).toEqual(['1.00 × 2 = 2.0', '1.00 × 2 = 2.0']);
    fireEvent.click(trend('Aaron Able'));
    await click('Reset', dialog());
    expect(within(dialog()).getByRole('button', { name: 'Last Season' }).getAttribute('aria-pressed')).toBe('true');
    await click('Save', dialog());
    expect(line('Aaron Able')).toBe('5.00 × 2 = 10.0');
    expect(box.state!.matchup.playerRates).toBeUndefined();
  });

  it('Save writes only what was chosen, Reset only removes, and closing any other way keeps what was saved', async () => {
    const { box } = await mount();
    const rates = () => box.state!.matchup.playerRates;
    const pressed = () => [...dialog().querySelectorAll('.impact-window [aria-pressed="true"]')].map((b) => b.textContent);
    fireEvent.click(trend('Aaron Able'));
    await click('Save', dialog()); // nothing chosen: still inheriting
    expect(rates()).toBeUndefined();
    fireEvent.click(trend('Aaron Able'));
    await click('Last Season', dialog());
    fireEvent.keyDown(window, { key: 'Escape' }); // not saved
    expect([rates(), line('Aaron Able')]).toEqual([undefined, '1.00 × 2 = 2.0']);
    await pick('Aaron Able', 'Last Season');
    fireEvent.click(trend('Aaron Able'));
    await click('Season', dialog());
    fireEvent.mouseDown(document.querySelector('.confirm-backdrop')!);
    expect(rates()).toEqual({ me: { a: LAST_SEASON } });
    fireEvent.click(trend('Aaron Able'));
    expect(pressed()).toEqual(['Last Season']);
    await click('Last X Days', dialog()); // an unsaved choice on top of a saved one: Reset drops both
    await click('Reset', dialog());
    expect([rates(), pressed()]).toEqual([undefined, ['Season']]);
    expect(within(dialog()).queryByRole('button', { name: 'Reset' })).toBeNull();
    await click('Save', dialog());
    expect([rates(), line('Aaron Able')]).toEqual([undefined, '1.00 × 2 = 2.0']);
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
    fireEvent.click(trend('Aaron Able'));
    await click(option, dialog());
    await more(dialog());
    await settle();
    await click('Save', dialog());
    expect([matchup, line('Aaron Able')]).toEqual([want, want]);
    expect(line('Bruno Baker')).toBe('2.00 × 2 = 4.0');
    expect(Object.keys(box.state!.matchup.playerRates!.me!)).toEqual(['a']);
    await click('Edit Projections for Aaron Able');
    expect(vals('g')).toEqual([want.slice(0, 4), want.slice(0, 4)]);
    expect(vals('pts')).toEqual([0, 1].map((g) => (Number(vals('g')[g]) + Number(vals('a')[g])).toFixed(2)));
  });

  it('a custom period keeps the matchup selector\'s rules: an unusable count is not taken, an unusable range projects nothing and says why', async () => {
    const { box } = await mount();
    fireEvent.click(trend('Aaron Able'));
    await click('Last X Days', dialog());
    fireEvent.change(within(dialog()).getByLabelText('Last X Days: number of days'), { target: { value: '0' } });
    await click('Save', dialog());
    expect(box.state!.matchup.playerRates!.me!.a!.customDays).toBe(30);
    fireEvent.click(trend('Aaron Able'));
    await click('Custom Range', dialog());
    expect((within(dialog()).getByLabelText('Custom Range: from date') as HTMLInputElement).value).toBe('2027-01-30');
    fireEvent.change(within(dialog()).getByLabelText('Custom Range: from date'), { target: { value: '2027-02-28' } });
    fireEvent.change(within(dialog()).getByLabelText('Custom Range: to date'), { target: { value: '2027-02-01' } });
    await settle();
    expect(dialog().textContent).toContain('From is after To.');
    await click('Save', dialog());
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
    fireEvent.click(trend('Aaron Able'));
    await click('Reset', dialog());
    await click('Save', dialog());
    expect(line('Aaron Able')).toBe('1.50 × 1 + 1.20 = 2.7'); // inheriting Last 30 Days again, the edit kept
    expect(JSON.stringify(box.state!.matchup.projections)).toBe(edits);
    await pick('Aaron Able', 'Last Season');
    await editor('Aaron Able', async () => {
      expect([vals('g'), vals('a'), vals('pts')]).toEqual([['5.00', '1.20'], ['0.50', '0.50'], ['5.50', '1.70']]);
      expect([0, 1].map((g) => tile('g', g).classList.contains('edited'))).toEqual([false, true]);
      expect(tile('pts', 1).querySelector('.mpj-open')).toBeNull(); // still calculated, never typed in
      fireEvent.click(document.querySelectorAll('.mpj-game-head')[1]!);
      await click('Restore Goals to 5.00');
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

  it('Trend and the pencil never open one another, and the row and name keep their own', async () => {
    await mount();
    fireEvent.click(trend('Aaron Able'));
    expect(dialog().textContent).toContain('Aaron Able');
    expect(document.querySelector('.mpj')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trend('Aaron Able'));
    await click('Edit Projections for Aaron Able');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.mpj-player')!.textContent).toBe('Aaron Able');
  });

  it('goalies have neither control, and a stored goalie timeframe would change nothing', async () => {
    const { box } = await mount();
    expect(bd().querySelector('[data-timeframe="gk"], [data-timeframe="gx"], [data-projections="gk"]')).toBeNull();
    const table = document.querySelector('.tcs-table')!.textContent;
    act(() => box.dispatch!(save('A')));
    act(() => box.dispatch!({ type: 'matchupSetPlayerRate', owner: 'scenario:A', team: 'me', playerId: 'gk', rate: LAST_SEASON }));
    await settle();
    expect(document.querySelector('.tcs-table')!.textContent).toBe(table);
    fireEvent.click(document.querySelector<HTMLElement>('.tcs-ref button.tcs-cat')!);
    expect(bd().querySelector('.mp-trend, .mp-open')).toBeNull();
  });

  it('reads back after a reload, belongs to its scenario, and the dialog closes when another one opens', async () => {
    const { box, view } = await mount();
    await pick('Aaron Able', 'Last Season');
    act(() => box.dispatch!(save('A')));
    act(() => box.dispatch!(save('B')));
    fireEvent.click(trend('Aaron Able'));
    await click('Reset', dialog());
    act(() => box.dispatch!(resave));
    act(() => box.dispatch!(open('A')));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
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
    expect(trend('Aaron Able').getAttribute('aria-label')).toBe('Production Timeframe for Aaron Able: Last Season (This Player Only)');
  });

  it('while the new timeframe loads the page keeps its place and says so', async () => {
    let go = () => {};
    await mount();
    h.hold = new Promise((done) => (go = done));
    fireEvent.click(trend('Aaron Able'));
    await click('Last X Days', dialog());
    expect(bd()).toBeTruthy();
    expect(document.querySelector('.mp-hint')!.textContent).toBe('Loading player statistics…');
    expect(dialog().textContent).toContain('Loading player statistics…');
    await click('Save', dialog()); // saved while loading
    expect(bd()).toBeTruthy();
    go();
    await settle();
    expect(line('Aaron Able')).toBe('1.50 × 2 = 3.0');
    expect(document.querySelector('.mp-hint')!.textContent).toContain('Select a category');
  });
});
