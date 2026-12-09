// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LEAGUE } from '../domain/league.ts';
import { expandSeats, optimizeDay, type DayOverride, type LineupPlayer } from '../domain/optimizer.ts';
import { player, sched, slots } from '../domain/testUtils.ts';
import { initialState } from '../state/appState.ts';
import { Ctx, type AppCtx, type TeamCaps } from './context.ts';
import { DayLineup, FillSheet } from './Lineup.tsx';
import { PlayerCardProvider } from './PlayerCard.tsx';

afterEach(cleanup);

const D = '2027-03-01';
const league = { ...DEFAULT_LEAGUE, slots: slots({ C: [2, ['C']] }) };
const seats = expandSeats(league.slots);
const schedule = sched([[D, 'AAA', 'ZZZ'], [D, 'BBB', 'YYY'], [D, 'CCC', 'XXX']]);
const a: LineupPlayer = { ...player('a', 'AAA', ['C']), nhlId: 1 };
const b = player('b', 'BBB', ['C']);
const c = player('c', 'CCC', ['C']);

function setup(opts: { team?: TeamCaps; roster?: LineupPlayer[]; override?: DayOverride } = {}) {
  const roster = opts.roster ?? [a, b, c];
  const dispatch = vi.fn();
  const base = initialState();
  const day = optimizeDay(D, opts.team?.rosterOn?.(D) ?? roster, seats, schedule, opts.override);
  const ctx = {
    state: { ...base, league, roster: roster.map((p) => ({ playerId: p.id, onIr: false })) },
    dispatch, data: { schedule }, teams: new Map(), toast: vi.fn(), resolve: () => undefined,
    lineupPlayers: roster, days: new Map([[D, day]]), selected: { id: 'x', name: 'x', start: D, end: D, dates: [D] },
    team: opts.team,
  } as unknown as AppCtx;
  const view = (node: React.ReactNode) => render(<PlayerCardProvider><Ctx.Provider value={ctx}>{node}</Ctx.Provider></PlayerCardProvider>);
  return { dispatch, view };
}

describe('lineup editor pieces: defaults and scoped capabilities', () => {
  it('without team capabilities the editor is Games Optimizer exactly: stars shown, default header copy', () => {
    const { view } = setup();
    view(<DayLineup date={D} onPlayer={() => {}} onFill={() => {}} />);
    expect(screen.getAllByLabelText(/^Preferred:/)).toHaveLength(3);
    expect(screen.getByText('Optimized')).toBeTruthy();
  });

  it('rosterLocked hides the star and labels replace the copy; names open Player Cards', () => {
    const { view } = setup({ team: { rosterLocked: true, labels: { optimized: 'Automatic' } } });
    view(<DayLineup date={D} onPlayer={() => {}} onFill={() => {}} />);
    expect(screen.queryAllByLabelText(/^Preferred:/)).toHaveLength(0);
    expect(screen.getByText('Automatic')).toBeTruthy();
    expect(document.querySelectorAll('[role="link"]').length).toBeGreaterThan(0);
  });

  it('rosterOn decides who is on the team that day, and makeOverride decides what is stored', () => {
    const makeOverride = vi.fn((_d: string, next: Record<string, string | null>) => ({ start: [], sit: [], lineup: next }));
    const { dispatch, view } = setup({ roster: [a, b, c], override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': null } }, team: { rosterOn: () => [a, c], makeOverride } });
    view(<FillSheet date={D} seatKey="C#1" onClose={() => {}} />);
    expect(screen.queryByText('b')).toBeNull(); // b is not on the team that day
    fireEvent.click(screen.getByRole('button', { name: /^c/ }));
    expect(makeOverride).toHaveBeenCalledWith(D, { 'C#0': 'a', 'C#1': 'c' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'setManual', date: D, override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': 'c' } } });
  });

  it('without capabilities a fill saves through Games Optimizer\'s own override (unchanged path)', () => {
    const { dispatch, view } = setup({ override: { start: [], sit: [], lineup: { 'C#0': 'a', 'C#1': null } } });
    view(<FillSheet date={D} seatKey="C#1" onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /^b/ }));
    const call = dispatch.mock.calls[0]![0] as { type: string; date: string; override: DayOverride | null };
    expect(call.type).toBe('setManual');
    expect(call.override?.lineup).toEqual({ 'C#0': 'a', 'C#1': 'b' });
  });
});
