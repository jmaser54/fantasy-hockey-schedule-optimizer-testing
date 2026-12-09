// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deserialize, serialize, type AppState } from '../state/appState.ts';
import { Host, seeded, type HarnessBox } from './simHarness.tsx';
import { TradesView } from './Trades.tsx';

vi.mock('./usePlayerRater.ts', async (orig) => ({
  ...(await orig<typeof import('./usePlayerRater.ts')>()),
  usePlayerRater: () => ({ ready: true, of: () => undefined, historical: false, rostered: () => null, posRank: () => undefined, ratings: undefined, file: { gamesThrough: '2027-02-28', skaters: {} } }),
}));
vi.mock('./useRateSources.ts', () => ({ lastSeasonOf: () => undefined, useRateSources: () => ({ ready: true, sources: {}, lastSeason: undefined }) }));
vi.mock('./gameLogs.ts', () => ({ useGameLogs: () => ({ ready: true, logOf: () => undefined }), loadCachedGameLog: async () => null, resetGameLogCache: () => {} }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const view = <TradesView onGoRoster={() => {}} />;
function mount(initial: AppState, box: Partial<HarnessBox> = {}) {
  const r = render(<Host initial={initial} box={box}>{view}</Host>);
  const again = (show: boolean) => r.rerender(<Host initial={initial} box={box} show={show}>{view}</Host>);
  return { box, again, ...r };
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const withTrade = (adds: string[], drops: string[]) => seeded((s) => ({ ...s, scenario: { adds, drops } }));
const lineupText = () => ['lineup-current', 'lineup-proposed', 'lineup-change'].map((id) => screen.queryByTestId(id)?.textContent ?? '').join('|');

describe('Trade Lab keeps the last simulated trade', () => {
  it('needs an explicit Simulate Trade; the builder is the opening view until then', () => {
    const { box } = mount(withTrade(['x'], ['a']));
    expect(box.state!.tradeSim).toBeNull();
    expect(screen.queryByText('Simulate Again')).toBeNull();
    click('Simulate Trade');
    expect(box.state!.tradeSim).toMatchObject({ adds: ['x'], drops: ['a'] });
    expect(document.querySelector('.tl-results')).not.toBeNull();
  });
  it('returning to Trade Lab (and refreshing) opens on the last results', () => {
    const { box, again, unmount } = mount(withTrade(['x'], ['a']));
    click('Simulate Trade');
    again(false);
    again(true);
    expect(document.querySelector('.tl-results')).not.toBeNull();
    unmount();
    mount(deserialize(serialize(box.state!)).state);
    expect(document.querySelector('.tl-results')).not.toBeNull();
  });
  it('editing the trade keeps the previous results (flagged as changed) until Simulate Again; Update Roster waits for the new simulation', () => {
    const { box, again } = mount(withTrade(['x'], ['a']));
    click('Simulate Trade');
    const sim = JSON.stringify(box.state!.tradeSim);
    const shown = lineupText();
    expect(shown).toMatch(/\d.*\d.*\d/); // the Games in Your Lineup numbers are on screen
    expect(screen.getByRole('button', { name: 'Update Roster' })).toBeTruthy();
    click('Edit Trade');
    act(() => box.dispatch!({ type: 'scenario', scenario: { adds: ['y'], drops: ['b'] } }));
    expect(JSON.stringify(box.state!.tradeSim)).toBe(sim);
    click('Last Results');
    expect(document.querySelector('.tl-pending')?.textContent).toMatch(/changed since this simulation/);
    expect(lineupText()).toBe(shown); // the previous trade's numbers, not the edited one's
    expect(screen.queryByRole('button', { name: 'Update Roster' })).toBeNull();
    again(false);
    again(true);
    expect(document.querySelector('.tl-pending')).not.toBeNull();
    click('Simulate Again');
    expect(document.querySelector('.tl-pending')).toBeNull();
    expect(box.state!.tradeSim).toMatchObject({ adds: ['y'], drops: ['b'] });
    expect(screen.getByRole('button', { name: 'Update Roster' })).toBeTruthy();
  });
  it('Games Optimizer state is untouched by simulating or editing a trade, and applying the trade clears the saved result', () => {
    const { box } = mount(withTrade(['x'], ['a']));
    const before = JSON.stringify({ r: box.state!.roster, m: box.state!.manual, mu: box.state!.matchup });
    click('Simulate Trade');
    click('Edit Trade');
    act(() => box.dispatch!({ type: 'scenario', scenario: { adds: ['y'], drops: ['b'] } }));
    expect(JSON.stringify({ r: box.state!.roster, m: box.state!.manual, mu: box.state!.matchup })).toBe(before);
    act(() => box.dispatch!({ type: 'scenarioApply' }));
    expect(box.state!.tradeSim).toBeNull();
  });
});
