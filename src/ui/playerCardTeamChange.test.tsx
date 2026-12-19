// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import type { Player } from '../domain/types.ts';
import { PlayerCardHost, PlayerName } from './PlayerCard.tsx';
import { Host, seeded } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: undefined }),
}));
const zero = Array(15).fill(0);
const row = (date: string, team: string, opp: string): GameLogRow => [date, opp, 1, team, 'p', ...zero];
const LOGS: Record<number, GameLogFile> = {
  // Aaron Able (nhl 1): two games for WPG, then two for NSH.
  1: { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-12-15', nhlId: 1, kind: 'S', games: [row('2026-11-26', 'WPG', 'BOS'), row('2026-11-28', 'WPG', 'TOR'), row('2026-12-13', 'NSH', 'DAL'), row('2026-12-15', 'NSH', 'CHI')] },
  // Bruno Baker (nhl 2): one team all season.
  2: { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-12-15', nhlId: 2, kind: 'S', games: [row('2026-11-26', 'BBB', 'BOS'), row('2026-11-28', 'BBB', 'TOR')] },
  // Carl Cole (nhl 3): played once, then missed his team's last two games.
  3: { version: 1, season: '20262027', statsFetchedAt: 'x', gamesThrough: '2026-12-15', nhlId: 3, kind: 'S', games: [row('2026-11-26', 'BBB', 'BOS'), ['2026-11-28', 'TOR', 1, 'BBB', 'm'], ['2026-11-30', 'TOR', 1, 'BBB', 'm']] },
};
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: async (id: number) => ({ status: 'ok' as const, file: LOGS[id] }) }));

afterEach(cleanup);

// Nino Nash (nhl 99): the directory's team history has the WPG -> NSH move on 12/5, between his last WPG game and his first NSH game.
const NASH: Player = { id: 'n', name: 'Nino Nash', team: 'NSH', positions: ['RW'], eligibilitySource: 'nhl', nhlId: 99, stints: [{ team: 'WPG', to: '2026-12-04' }, { team: 'NSH', from: '2026-12-05' }] };
LOGS[99] = { ...LOGS[1]!, nhlId: 99 };

function open(nhlId: number, name: string) {
  render(
    <Host initial={seeded()} box={{}} extra={[NASH]}>
      <PlayerName nhlId={nhlId} name={name} />
      <PlayerCardHost />
    </Host>,
  );
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('Player Card team-change marker', () => {
  it('sits between the last game for the old team and the first for the new one', async () => {
    open(1, 'Aaron Able');
    const dialog = screen.getByRole('dialog');
    const marker = await within(dialog).findByText(/WPG → NSH/);
    const rows = [...dialog.querySelectorAll('tbody tr')];
    const at = rows.indexOf(marker.closest('tr')!);
    // Newest first: the two NSH games above, the two WPG games below.
    expect(rows.slice(0, at).map((r) => r.querySelector('.card-c-date')?.textContent)).toEqual(['12/15', '12/13']);
    expect(rows.slice(at + 1).map((r) => r.querySelector('.card-c-date')?.textContent)).toEqual(['11/28', '11/26']);
    expect(dialog.querySelectorAll('.card-move')).toHaveLength(1);
    // The simulated directory has no team history for him: no date is shown.
    expect(marker.textContent).toBe('WPG → NSH');
  });

  it('shows team abbreviations only, with no date, even when the directory has the NHL roster date (owner requirement 2026-12-18)', async () => {
    open(99, 'Nino Nash');
    const dialog = screen.getByRole('dialog');
    const marker = await within(dialog).findByText(/WPG → NSH/);
    expect(marker.textContent).toBe('WPG → NSH');
    const tr = marker.closest('tr')!;
    expect(tr.textContent).toBe('WPG → NSH');
    expect(tr.getAttribute('title')).toBe('WPG to NSH');
    expect(tr.textContent).not.toMatch(/\d+\/\d+|·/);
    // The dated move still places the marker between the WPG and NSH games.
    const rows = [...dialog.querySelectorAll('tbody tr')];
    const at = rows.indexOf(tr);
    expect(rows.slice(0, at).map((r) => r.querySelector('.card-c-date')?.textContent)).toEqual(['12/15', '12/13']);
    expect(rows.slice(at + 1).map((r) => r.querySelector('.card-c-date')?.textContent)).toEqual(['11/28', '11/26']);
  });

  it('shows no marker for a player with one team', async () => {
    open(2, 'Bruno Baker');
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByText('11/28');
    expect(dialog.querySelector('.card-move')).toBeNull();
  });

  it('shows no generated availability commentary; missed games stay timeline rows (owner decision 2026-12-17)', async () => {
    for (const [id, name] of [[2, 'Bruno Baker'], [3, 'Carl Cole'], [99, 'Nino Nash']] as const) {
      open(id, name);
      const dialog = screen.getByRole('dialog');
      await within(dialog).findByText('11/28');
      expect(dialog.querySelector('.card-avail')).toBeNull();
      expect(dialog.textContent).not.toMatch(/reason unknown|hasn.t played|played in \d+ of|team.s last \d* ?games?|dressed for/i);
      if (id === 3) expect([...dialog.querySelectorAll('tbody tr.card-off')]).toHaveLength(2); // his two missed games are still rows with — in every cell
      cleanup();
    }
  });
});
