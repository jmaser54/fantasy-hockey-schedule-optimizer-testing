import { describe, expect, it } from 'vitest';
import { HEALTHY, applyInjuries, injuryBadge, injuryLabel, isOutStatus, loadInjuryOverrides, reportedStatusOf, setInjuryOverride, withInjury } from './injury.ts';
import { expandSeats, optimizeDay, startPlayer, type LineupPlayer } from './optimizer.ts';
import { toLineupPlayers } from './roster.ts';
import { easternToday } from './dates.ts';
import { sched, slots } from './testUtils.ts';
import type { Player } from './types.ts';

const P = (id: string, nhlId: number, injuryStatus?: string): Player => ({ id, name: id.toUpperCase(), team: 'AAA', positions: ['C'], eligibilitySource: 'nhl', nhlId, ...(injuryStatus ? { injuryStatus } : {}) });

describe('injury status: ESPN and the user’s manual status', () => {
  it('ESPN’s reported status is the initial effective status (healthy when none)', () => {
    const [a, b] = applyInjuries([P('a', 1, 'OUT'), P('b', 2)], {});
    expect(a!.injuryStatus).toBe('OUT');
    expect(a!.injurySource).toBeUndefined();
    expect(b!.injuryStatus).toBeUndefined();
  });
  it('a manual status wins over ESPN’s and says where it came from; ESPN’s value is kept beside it', () => {
    const [a] = applyInjuries([P('a', 1, 'OUT')], { 'nhl-1': HEALTHY });
    expect(a!.injuryStatus).toBeUndefined();
    expect(a!.injurySource).toBe('manual');
    expect(reportedStatusOf(a!)).toBe('OUT');
    const [b] = applyInjuries([P('b', 2)], { 'nhl-2': 'DAY_TO_DAY' });
    expect(b).toMatchObject({ injuryStatus: 'DAY_TO_DAY', injurySource: 'manual' });
    expect(reportedStatusOf(b!)).toBeUndefined();
  });
  it('a data refresh never overwrites a manual status: new ESPN values change only players without one', () => {
    const overrides = { 'nhl-1': 'DAY_TO_DAY' };
    const before = applyInjuries([P('a', 1, 'OUT'), P('b', 2)], overrides);
    const refreshed = applyInjuries([P('a', 1, 'INJURY_RESERVE'), P('b', 2, 'OUT')], overrides);
    expect(before[0]!.injuryStatus).toBe('DAY_TO_DAY');
    expect(refreshed[0]!.injuryStatus).toBe('DAY_TO_DAY'); // still the user's
    expect(reportedStatusOf(refreshed[0]!)).toBe('INJURY_RESERVE'); // ESPN's latest is what “Use ESPN” returns to
    expect(refreshed[1]!.injuryStatus).toBe('OUT'); // untouched players follow ESPN
  });
  it('setting a status equal to ESPN’s, or clearing, removes the override and returns to ESPN’s status', () => {
    const espn = P('a', 1, 'OUT');
    let o = setInjuryOverride({}, espn, HEALTHY);
    expect(o).toEqual({ 'nhl-1': HEALTHY });
    const applied = applyInjuries([espn], o)[0]!;
    expect(setInjuryOverride(o, applied, null)).toEqual({});
    expect(applyInjuries([espn], setInjuryOverride(o, applied, null))[0]!.injuryStatus).toBe('OUT');
    expect(setInjuryOverride({}, espn, 'OUT')).toEqual({}); // same as ESPN: nothing to remember
    expect(withInjury(espn, { 'nhl-1': 'OUT' })).toBe(espn);
  });
  it('loads saved overrides tolerantly', () => {
    expect(loadInjuryOverrides({ 'nhl-1': 'OUT', '': 'OUT', 'nhl-2': 5, 'nhl-3': 'not valid!', 'nhl-4': 'ACTIVE' })).toEqual({ 'nhl-1': 'OUT', 'nhl-4': 'ACTIVE' });
    expect(loadInjuryOverrides(null)).toEqual({});
    expect(loadInjuryOverrides([1])).toEqual({});
  });
  it('uses ESPN’s own taxonomy: out statuses leave the default lineup, day-to-day and unknown ones do not', () => {
    for (const s of ['OUT', 'INJURY_RESERVE', 'SUSPENSION', 'FIFTEEN_DAY_DL']) expect(isOutStatus(s), s).toBe(true);
    for (const s of ['DAY_TO_DAY', 'QUESTIONABLE', 'SOMETHING_NEW', undefined, HEALTHY]) expect(isOutStatus(s), String(s)).toBe(false);
    expect(injuryLabel(undefined)).toBe('Healthy');
    expect(injuryBadge('INJURY_RESERVE')).toBe('NHL IR');
    expect(injuryLabel('SOMETHING_NEW')).toBe('Something new');
  });
});

describe('injury status informs the default lineup, never IR and never history', () => {
  const day = '2027-03-01';
  const past = '2020-01-01';
  const seats = expandSeats(slots({ C: [1, ['C']] }));
  const schedule = sched([[day, 'AAA', 'ZZZ'], [past, 'AAA', 'ZZZ']]);
  const star = (injuryStatus?: string): LineupPlayer => toLineupPlayers([{ playerId: 'star', onIr: false }], new Map([['star', P('star', 9, injuryStatus)]]))[0]!;
  const other: LineupPlayer = { id: 'other', name: 'other', team: 'AAA', positions: ['C'], onIr: false };

  it('an out player is left out of the default lineup on current and future dates, and is not placed on IR', () => {
    const p = star('OUT');
    expect(p.outFrom).toBe(easternToday());
    expect(p.onIr).toBe(false);
    const r = optimizeDay(day, [p, other], seats, schedule);
    expect(r.seats[0]!.playerId).toBe('other');
    expect(r.players.find((x) => x.playerId === 'star')!.reason).toEqual({ kind: 'injured' });
  });
  it('a healthy or day-to-day player plays as before', () => {
    for (const s of [undefined, 'DAY_TO_DAY']) {
      const r = optimizeDay(day, [star(s), other], seats, schedule);
      expect(['star', 'other']).toContain(r.seats[0]!.playerId);
      expect(r.players.find((x) => x.playerId === 'star')!.reason?.kind).not.toBe('injured');
    }
    expect(optimizeDay(day, [star('DAY_TO_DAY')], seats, schedule).seats[0]!.playerId).toBe('star');
  });
  it('an injured player with nobody else still leaves the seat open (no return date is invented)', () => {
    expect(optimizeDay(day, [star('OUT')], seats, schedule).seats[0]!.playerId).toBeUndefined();
  });
  it('history is untouched: a past date still counts the injured player’s game', () => {
    expect(optimizeDay(past, [star('OUT')], seats, schedule).seats[0]!.playerId).toBe('star');
  });
  it('a start the user chooses still seats an injured player (manual wins over the default)', () => {
    const r = optimizeDay(day, [star('OUT'), other], seats, schedule, startPlayer(undefined, 'star'));
    expect(r.seats[0]!.playerId).toBe('star');
  });
  it('an exact lineup the user set keeps an injured player', () => {
    const r = optimizeDay(day, [star('OUT'), other], seats, schedule, { start: [], sit: [], lineup: { 'C#0': 'star' } });
    expect(r.seats[0]!.playerId).toBe('star');
    expect(r.manualIssues).toEqual([]);
  });
});
