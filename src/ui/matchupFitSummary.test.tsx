// @vitest-environment jsdom
/**
 * Matchup Planner shows the Games Optimizer's scheduled-games-fit summary on the Lineups stage (2026-12-22): the same calculation and wording, for the team shown and the matchup's own dates.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { D1, Host, seeded, type HarnessBox } from './simHarness.tsx';
import { MatchupView } from './Matchup.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(cleanup);

function mount() {
  const box: Partial<HarnessBox> = {};
  render(<Host initial={seeded()} box={box}><MatchupView onGoSettings={vi.fn()} /></Host>);
  return box as HarnessBox;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const addMine = (box: HarnessBox, ...ids: string[]) => act(() => box.dispatch({ type: 'matchupOpponentRoster', team: 'me', action: { type: 'addPlayers', source: 'import', ids } }));
const addOpp = (box: HarnessBox, ...ids: string[]) => act(() => box.dispatch({ type: 'matchupOpponentRoster', action: { type: 'addPlayers', source: 'import', ids } }));
/** The summary in Matchup Planner: headline numbers, owner wording, and the skater / goalie facts. */
const summary = () => {
  const s = document.querySelector('.lu-summary');
  if (!s) return null;
  const head = /(\d+) of (\d+)\s*scheduled games fit (.+) lineup/.exec(s.querySelector('h2')!.textContent!.replace(/\s+/g, ' '))!;
  const facts = /Skaters (\d+)\/(\d+) · Goalies (\d+)\/(\d+)/.exec(s.querySelector('.lu-facts')!.textContent!)!;
  return { usable: +head[1]!, scheduled: +head[2]!, owner: head[3], sk: [+facts[1]!, +facts[2]!], g: [+facts[3]!, +facts[4]!] };
};

describe('Matchup Planner scheduled-games-fit summary', () => {
  it('is on the Lineups stage, for the team shown, with skaters and goalies counted separately and adding up to the headline', () => {
    const box = mount();
    addOpp(box, 'x', 'y');
    expect(summary()).toBeNull(); // not on the Rosters stage
    click('Lineups');
    click('My Team');
    const mine = summary()!;
    expect(mine.owner).toBe('your');
    expect(mine.sk[1]).toBeGreaterThan(0);
    expect(mine.g[1]).toBeGreaterThan(0); // Gus Keeper plays on both days
    expect(mine.usable).toBe(mine.sk[0]! + mine.g[0]!);
    expect(mine.scheduled).toBe(mine.sk[1]! + mine.g[1]!);
    expect(mine.usable).toBeLessThanOrEqual(mine.scheduled);
    expect(screen.getByText(/scheduled games fit your lineup/).closest('section')!.getAttribute('aria-label')).toBe('Scheduled games that fit your lineup');
  });
  it('updates when the roster or the lineup changes, and follows the My Team / Opponent switch', () => {
    const box = mount();
    addOpp(box, 'x');
    click('Lineups');
    click('My Team');
    const before = summary()!;
    addMine(box, 'd'); // another skater whose team plays on both days
    const more = summary()!;
    expect(more.sk[1]).toBeGreaterThan(before.sk[1]!);
    expect(more.g).toEqual(before.g);
    // Sitting a starter out on a night lowers what fits (the lineup changed, not the schedule), and it is the same number the Lineups stage computes.
    act(() => box.dispatch({ type: 'matchupSetOverride', team: 'me', date: D1, override: { start: [], sit: ['a', 'b', 'c'] } }));
    const sat = summary()!;
    expect(sat.scheduled).toBe(more.scheduled);
    expect(sat.sk[0]).toBeLessThan(more.sk[0]!);
    expect(sat.g).toEqual(more.g);
    click('Opponent');
    const opp = summary()!;
    expect(opp.owner).not.toBe('your'); // the opponent's own wording
    expect(opp.scheduled).toBe(2); // one skater (Xavier Xu) with a game on each of the two nights, no goalie
    expect(opp.g).toEqual([0, 0]);
    expect(opp.sk[1]).toBe(2);
    click('My Team');
    expect(summary()).toEqual(sat);
  });
  it('reads the shown team\'s own roster, not the Games Optimizer roster events (headline and Skaters / Goalies facts agree)', () => {
    const box: Partial<HarnessBox> = {};
    // The user's Games Optimizer roster has roster events (a timeline); the matchup's My Team is a separate working copy.
    render(<Host initial={{ ...seeded(), rosterEvents: [{ playerId: 'a', date: null, status: 'active' }, { playerId: 'a', date: D1, status: 'ir' }] }} box={box}><MatchupView onGoSettings={vi.fn()} /></Host>);
    addMine(box as HarnessBox, 'x', 'gx');
    addOpp(box as HarnessBox, 'y');
    click('Lineups');
    click('My Team');
    const mine = summary()!;
    expect(mine.scheduled).toBe(mine.sk[1]! + mine.g[1]!);
    expect(mine.usable).toBe(mine.sk[0]! + mine.g[0]!);
    expect(mine.sk[1]).toBeGreaterThan(0);
    click('Opponent');
    expect(summary()!.owner).not.toBe('your');
  });
  it('an opponent with no players does not crash the Lineups stage, and My Team still shows its summary', () => {
    const box = mount();
    addMine(box, 'x');
    click('Lineups');
    click('Opponent');
    expect(document.body.textContent!.length).toBeGreaterThan(0);
    click('My Team');
    expect(summary()!.owner).toBe('your');
  });
});
