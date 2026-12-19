// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import type { GameLogResult } from '../data/load.ts';
import { PlayerCardHost, PlayerName } from './PlayerCard.tsx';
import { Host, seeded } from './simHarness.tsx';

/**
 * The Player Card's game-log states are the contract the deployed smoke test waits on (`cardTable` in scripts/smoke-test.mjs, added after Refresh run 50497870493 timed out on a bare
 * `.card-table` wait): the table appears only for an `ok` log; every other state is a `.card-note` inside the dialog that says what is wrong, and "Loading…" is the only state that is
 * not final. If these change, the smoke test's diagnostics must change with them.
 */
vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));

const zero = Array(15).fill(0);
const row = (date: string, team: string, opp: string): GameLogRow => [date, opp, 1, team, 'p', ...zero];
const LOG: GameLogFile = { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-12-15', nhlId: 1, kind: 'S', games: [row('2026-11-26', 'WPG', 'BOS'), row('2026-11-28', 'WPG', 'TOR')] };

const loads = vi.hoisted(() => ({ next: [] as Array<() => Promise<GameLogResult>>, calls: 0 }));
vi.mock('../data/load.ts', async (orig) => ({
  ...(await orig<typeof import('../data/load.ts')>()),
  loadGameLog: async () => {
    loads.calls += 1;
    const step = loads.next.shift();
    if (!step) throw new Error('unexpected loadGameLog call');
    return step();
  },
}));

beforeEach(() => {
  loads.next = [];
  loads.calls = 0;
});
afterEach(cleanup);

function open() {
  render(
    <Host initial={seeded()} box={{}}>
      <PlayerName nhlId={1} name="Aaron Able" />
      <PlayerCardHost />
    </Host>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Aaron Able' }));
  return screen.getByRole('dialog');
}
const notes = (dialog: HTMLElement) => [...dialog.querySelectorAll('.card-note')].map((n) => n.textContent?.trim());

describe('Player Card game-log states (what the smoke test waits on)', () => {
  it('shows "Loading…" and no table until the log has arrived, then the table and no note', async () => {
    let arrive: (r: GameLogResult) => void = () => {};
    loads.next.push(() => new Promise<GameLogResult>((resolve) => (arrive = resolve)));
    const dialog = open();
    expect(notes(dialog)).toEqual(['Loading…']);
    expect(dialog.querySelector('.card-table')).toBeNull();
    await act(async () => arrive({ status: 'ok', file: LOG }));
    expect(dialog.querySelector('.card-table')).not.toBeNull();
    expect(notes(dialog)).toEqual([]);
  });

  it('a log that could not be loaded is a final note with a way to retry, never a table', async () => {
    loads.next.push(async () => ({ status: 'error', message: 'game log 1 → HTTP 503' }));
    const dialog = open();
    expect(await within(dialog).findByText(/Game data couldn’t be loaded/)).toBeTruthy();
    expect(dialog.querySelector('.card-table')).toBeNull();
    expect(notes(dialog).join(' ')).not.toMatch(/^Loading/);
    expect(within(dialog).getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('Try again reads the game log again and then shows the table', async () => {
    loads.next.push(async () => ({ status: 'error', message: 'game log manifest → HTTP 500' }), async () => ({ status: 'ok', file: LOG }));
    const dialog = open();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Try again' }));
    await act(async () => {});
    expect(dialog.querySelector('.card-table')).not.toBeNull();
    expect(loads.calls).toBe(2);
  });

  it('a player with no game log yet is a final note, never a table', async () => {
    loads.next.push(async () => ({ status: 'none' }));
    const dialog = open();
    expect(await within(dialog).findByText('No game data for this player yet.')).toBeTruthy();
    expect(dialog.querySelector('.card-table')).toBeNull();
  });
});
