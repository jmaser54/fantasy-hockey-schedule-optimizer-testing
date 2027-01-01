// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialState, reducer, type AppState } from '../state/appState.ts';
import { PlayerCardHost } from './PlayerCard.tsx';
import { RosterView } from './Roster.tsx';
import { Host, league, type HarnessBox } from './simHarness.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {}, goalies: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));
vi.mock('../data/load.ts', async (orig) => ({ ...(await orig<typeof import('../data/load.ts')>()), loadGameLog: () => new Promise(() => {}) }));
afterEach(cleanup);

// The rule itself is the planner's (injuryIrEligibility.test.ts); here, only that the row offers Move to IR to exactly the players who qualify.
const seeded = (): AppState => reducer({ ...initialState(), league: { ...league, irSlots: 2 } }, { type: 'addPlayers', source: 'import', ids: ['a', 'b', 'c', 'gk'] });
function offered(espn: Record<string, string>, overrides: Record<string, string> = {}) {
  const box: Partial<HarnessBox> = {};
  render(<Host espn={espn} initial={{ ...seeded(), injuryOverrides: overrides }} box={box}><RosterView /><PlayerCardHost /></Host>);
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.rrow')].find((r) => r.textContent!.includes(name))!;
  return (name: string) => !!within(row(name)).queryByRole('button', { name: 'Move to IR' });
}

describe('Move to IR is offered only with an explicit injury designation', () => {
  it('ESPN statuses: Out and NHL injured reserve qualify; healthy, Day-to-day, Suspended and unknown do not', () => {
    const has = offered({ a: 'OUT', b: 'DAY_TO_DAY', c: 'SOMETHING_NEW', gk: 'INJURY_RESERVE' });
    expect([has('Aaron Able'), has('Bruno Baker'), has('Carl Cole'), has('Gus Keeper')]).toEqual([true, false, false, true]);
  });
  it('a Suspended player is not offered Move to IR, whether ESPN reports it', () => {
    expect(offered({ a: 'SUSPENSION' })('Aaron Able')).toBe(false);
  });
  it('a Suspended player is not offered Move to IR, whether the user sets it', () => {
    expect(offered({}, { a: 'SUSPENSION' })('Aaron Able')).toBe(false);
  });
  it('a manual status counts like ESPN’s: Healthy removes the offer, a qualifying one adds it', () => {
    const has = offered({ a: 'OUT' }, { a: 'ACTIVE', b: 'OUT' });
    expect([has('Aaron Able'), has('Bruno Baker'), has('Carl Cole')]).toEqual([false, true, false]);
  });
});
