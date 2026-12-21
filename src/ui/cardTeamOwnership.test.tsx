// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkaterStatLine, SkaterStatsFile } from '../data/format.ts';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { EvaluatorView } from './Evaluator.tsx';
import { PlayerCardHost, PlayerCardProvider } from './PlayerCard.tsx';
import { Host, league, players, type HarnessBox } from './simHarness.tsx';
import { TradeTargetCtx } from './tradeContext.ts';

const line = (nhlId: number, name: string, gp: number): SkaterStatLine => ({
  nhlId, name, teams: ['AAA'], position: 'C', gamesPlayed: gp, goals: gp, assists: gp, points: 2 * gp, plusMinus: 0, penaltyMinutes: 2, ppPoints: 2, shPoints: 0, shots: 30, hits: 10, blockedShots: 5,
  faceoffWins: 50, shootingPct: 0.1, faceoffWinPct: 0.5, toiPerGame: 1000,
});
const file: SkaterStatsFile = { version: 1, season: '20262027', gameType: 2, fetchedAt: new Date().toISOString(), source: 'test', skaters: players.filter((p) => !p.positions.includes('G')).map((p) => line(p.nhlId!, p.name, 10 + (p.nhlId! % 10))) };
vi.mock('../data/evaluatorData.ts', async (orig) => ({ ...(await orig<typeof import('../data/evaluatorData.ts')>()), loadSkaterStats: async () => file }));
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {}, goalieNames: {} } }),
}));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** My Team "Ducks": a, c. Alpha: x. Beta: z. Matchup Planner pool (a scenario): d and w. */
function world(): AppState {
  let s: AppState = { ...initialState(), league, teamName: 'Ducks' };
  s = reducer(s, { type: 'addPlayers', source: 'import', ids: ['a', 'c'] });
  s = reducer(s, { type: 'opponentCreate', id: 't1', name: "Dave's Dynamos" });
  s = reducer(s, { type: 'opponentRoster', id: 't1', action: { type: 'addPlayers', source: 'import', ids: ['x'] } });
  s = reducer(s, { type: 'opponentCreate', id: 't2', name: 'Beta' });
  s = reducer(s, { type: 'opponentRoster', id: 't2', action: { type: 'addPlayers', source: 'import', ids: ['z'] } });
  return reducer(s, { type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids: ['d', 'w'] } });
}
function mount({ teamsShown = true, trade = vi.fn() } = {}) {
  const box: Partial<HarnessBox> = {};
  render(
    <Host initial={world()} box={box}>
      <TradeTargetCtx.Provider value={{ start: trade }}>
        <PlayerCardProvider teamsShown={teamsShown} actionsAllowed>
          <EvaluatorView page="rankings" onGoRoster={vi.fn()} />
          <PlayerCardHost />
        </PlayerCardProvider>
      </TradeTargetCtx.Provider>
    </Host>,
  );
  return { box: box as HarnessBox, trade };
}
const open = async (name: string) => {
  const link = (await screen.findAllByRole('button', { name })).find((b) => b.classList.contains('name-link'))!;
  fireEvent.click(link);
  return screen.getByRole('dialog', { name });
};
const chips = (card: HTMLElement) => [...card.querySelectorAll('.card-status .card-chip')].map((c) => c.textContent);

describe('the Stats Normalizer player card names the fantasy team (Batch C)', () => {
  it('a player on an Opponent Team: that team’s own name, and Trade instead of Add', async () => {
    const { trade } = mount();
    const card = await open('Xavier Xu');
    expect(chips(card)).toEqual(["Dave's Dynamos"]);
    expect(within(card).getByRole('button', { name: 'Trade' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Add' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Drop' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Trade' }));
    expect(trade).toHaveBeenCalledWith('x'); // Trade Lab's acquisition target; nothing is written here
    expect(screen.queryByRole('dialog', { name: 'Xavier Xu' })).toBeNull();
  });
  it('a player on My Team: the My Team name, and the usual Drop (no Trade; Move to IR only with an injury designation)', async () => {
    mount();
    const card = await open('Aaron Able');
    expect(chips(card)).toEqual(['Ducks']);
    expect(within(card).getByRole('button', { name: 'Drop' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Move to IR' })).toBeNull(); // healthy: fantasy IR needs an explicit designation (injuryIrEligibility.test.ts)
    expect(within(card).queryByRole('button', { name: 'Trade' })).toBeNull();
  });
  it('a player on no team the user entered: no team label, the usual Add, and never “Available”', async () => {
    mount();
    const card = await open('Yuri Young');
    expect(chips(card)).toEqual([]);
    expect(card.textContent).not.toMatch(/available|free agent/i);
    expect(within(card).getByRole('button', { name: 'Add' })).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Trade' })).toBeNull();
  });
  it('a player only in the Matchup Planner’s scenario pool has no team: Add, no label', async () => {
    mount();
    for (const name of ['Dmitri Dale', 'Walt West']) {
      const card = await open(name);
      expect(chips(card), name).toEqual([]);
      expect(within(card).getByRole('button', { name: 'Add' }), name).toBeTruthy();
      fireEvent.click(within(card).getByRole('button', { name: 'Close' }));
    }
  });
  it('a card opened anywhere else is unchanged: no opponent team label and no Trade', async () => {
    mount({ teamsShown: false });
    const card = await open('Xavier Xu');
    expect(chips(card)).toEqual([]);
    expect(within(card).queryByRole('button', { name: 'Trade' })).toBeNull();
    expect(within(card).getByRole('button', { name: 'Add' })).toBeTruthy();
  });
  it('a renamed team shows its new name on the card at once', async () => {
    const { box } = mount();
    const card = await open('Xavier Xu');
    act(() => box.dispatch({ type: 'opponentRename', id: 't1', name: 'Renamed FC' }));
    expect(chips(card)).toEqual(['Renamed FC']);
  });
});

describe('team names never appear in the player rows', () => {
  it('no owner column and no team name in any row, in any pool', async () => {
    mount();
    await screen.findByLabelText('Fantasy Team');
    const table = () => document.querySelector('.sh-scroll table')!.textContent!;
    for (const pool of ['all', 'me', 'opp:t1', 'opp:t2']) {
      fireEvent.change(screen.getByLabelText('Fantasy Team'), { target: { value: pool } });
      expect(table(), pool).not.toMatch(/Dave|Beta|Ducks|Owner/);
    }
    const heads = [...document.querySelectorAll('.sh-strip thead th')].map((t) => t.textContent);
    expect(heads.some((h) => /owner|fantasy|team name/i.test(h ?? ''))).toBe(false);
  });
});
