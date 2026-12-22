import { describe, expect, it } from 'vitest';
import { HEALTHY, IR_INELIGIBLE_HINT, applyInjuries, injuryBadge, injuryLabel, injuryTag, isOutStatus, loadInjuryOverrides, reportedStatusOf, setInjuryOverride, withInjury } from './injury.ts';
import { dailyGroupCounts, lineupGroupTotals } from './capacity.ts';
import { expandSeats, optimizeDay, optimizeRange, startPlayer, type LineupPlayer } from './optimizer.ts';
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
    expect(injuryBadge('INJURY_RESERVE')).toBe('IR'); // the Player Card chip
    expect([injuryBadge('OUT'), injuryBadge('DAY_TO_DAY'), injuryBadge('SUSPENSION')]).toEqual(['Out', 'Day-to-day', 'Suspended']);
    expect(injuryLabel('INJURY_RESERVE')).toBe('IR'); // one word everywhere: menu, tooltip, ARIA label, health-reset preview (2026-12-22)
    expect(IR_INELIGIBLE_HINT).toBe('Only a player with an Out, IR or Suspended designation can move to IR.');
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

describe('Games Optimizer totals leave out injured players in every calculation path', () => {
  const start = '2027-03-01';
  const end = '2027-03-07';
  const schedule = sched([['2027-03-01', 'AAA', 'ZZZ'], ['2027-03-03', 'AAA', 'ZZZ'], ['2027-03-02', 'BBB', 'YYY']]);
  const league = { slots: slots({ C: [2, ['C']] }) };
  const entry = (id: string) => ({ playerId: id, onIr: false });
  const roster = (injuredStatus?: string, overrides = {}) => {
    const dir = applyInjuries([{ ...P('hurt', 1, injuredStatus), team: 'AAA' }, { ...P('fine', 2), team: 'BBB' }], overrides);
    return toLineupPlayers([entry('hurt'), entry('fine')], new Map(dir.map((p) => [p.id, p])));
  };
  const totalOf = (r: ReturnType<typeof optimizeRange>, id: string) => r.players.find((p) => p.playerId === id)!;

  it('non-day-by-day path (per-player totals): an injured player has zero scheduled and usable games, and the range totals agree', () => {
    const r = optimizeRange(start, end, roster('OUT'), league, schedule);
    expect(totalOf(r, 'hurt')).toMatchObject({ scheduled: 0, usable: 0 });
    expect(totalOf(r, 'fine')).toMatchObject({ scheduled: 1, usable: 1 });
    expect(r.scheduled).toBe(1);
    const t = lineupGroupTotals(r.players, roster('OUT')); // no `days`: today's per-player totals decide
    expect(t.all).toEqual({ inLineup: 1, scheduled: 1 });
  });
  it('day-by-day path: every day leaves him out and counts no game for him', () => {
    const r = optimizeRange(start, end, roster('OUT'), league, schedule);
    const t = lineupGroupTotals(r.players, roster('OUT'), r.days);
    expect(t.all).toEqual({ inLineup: 1, scheduled: 1 });
    for (const d of r.days) expect(d.seats.some((x) => x.playerId === 'hurt')).toBe(false);
    expect(dailyGroupCounts(r.days.find((d) => d.date === '2027-03-01')!, roster('OUT'), league.slots).skaters.available).toBe(0);
  });
  it('a manual healthy override restores his games in both paths; day-to-day and healthy players are treated as before', () => {
    for (const r of [roster('OUT', { 'nhl-1': HEALTHY }), roster('DAY_TO_DAY'), roster()]) {
      const res = optimizeRange(start, end, r, league, schedule);
      expect(totalOf(res, 'hurt')).toMatchObject({ scheduled: 2, usable: 2 });
      expect(lineupGroupTotals(res.players, r).all.scheduled).toBe(3);
      expect(lineupGroupTotals(res.players, r, res.days).all.scheduled).toBe(3);
    }
  });
  it('a manual injury (ESPN healthy) removes his games the same way', () => {
    const r = roster(undefined, { 'nhl-1': 'OUT' });
    expect(totalOf(optimizeRange(start, end, r, league, schedule), 'hurt').scheduled).toBe(0);
  });
  it('history is intact: games on past dates still count for an injured player', () => {
    const past = sched([['2020-01-01', 'AAA', 'ZZZ'], ['2020-01-02', 'AAA', 'ZZZ']]);
    const r = optimizeRange('2020-01-01', '2020-01-07', roster('OUT'), league, past);
    expect(totalOf(r, 'hurt')).toMatchObject({ scheduled: 2, usable: 2 });
  });
  it('a game of an injured player the user chose to seat counts, like any seated game', () => {
    const r = optimizeRange(start, end, roster('OUT'), league, schedule, { '2027-03-01': startPlayer(undefined, 'hurt') });
    expect(totalOf(r, 'hurt')).toMatchObject({ scheduled: 1, usable: 1 });
    expect(r.days[0]!.scheduled).toBe(1);
  });
  it('the schedule-fit total (scheduled vs usable) is the same with and without the injured player when he adds nothing', () => {
    const withHurt = optimizeRange(start, end, roster('OUT'), league, schedule);
    const without = optimizeRange(start, end, roster('OUT').filter((p) => p.id !== 'hurt'), league, schedule);
    expect([withHurt.scheduled, withHurt.usable, withHurt.optimalUsable]).toEqual([without.scheduled, without.usable, without.optimalUsable]);
  });
});

describe('the bracketed health tag beside a player’s name (owner decision 2026-12-22)', () => {
  it('maps the five approved statuses and nothing else to their labels', () => {
    expect(injuryTag('INJURY_RESERVE')).toBe('[IR]');
    expect(injuryTag('DAY_TO_DAY')).toBe('[DTD]');
    expect(injuryTag('SUSPENSION')).toBe('[SSPD]');
    expect(injuryTag('OUT')).toBe('[O]');
    expect(injuryTag('QUESTIONABLE')).toBe('[Q]'); // absent from the published data today, supported all the same
  });
  it('healthy, ACTIVE and no status have no tag', () => {
    for (const s of [undefined, '', HEALTHY]) expect(injuryTag(s), String(s)).toBe('');
  });
  it('an unknown status keeps an explicit readable fallback and is never shown as an approved label', () => {
    const approved = ['[IR]', '[DTD]', '[SSPD]', '[O]', '[Q]'];
    for (const s of ['DOUBTFUL', 'PROBABLE', 'SOMETHING_NEW', 'FIFTEEN_DAY_DL']) {
      expect(approved, s).not.toContain(injuryTag(s));
      expect(injuryTag(s), s).toBe(injuryBadge(s));
      expect(injuryTag(s).length, s).toBeGreaterThan(0);
    }
    expect(injuryTag('DOUBTFUL')).toBe('Doubtful');
  });
  it('the tag follows the EFFECTIVE status: a manual status wins over ESPN’s, and a manual Healthy removes it', () => {
    const p = { id: 'x', name: 'X', team: 'AAA', positions: ['C'], injuryStatus: 'OUT' } as unknown as Player;
    expect(injuryTag(withInjury(p, {}).injuryStatus)).toBe('[O]');
    expect(injuryTag(withInjury(p, { x: 'DAY_TO_DAY' }).injuryStatus)).toBe('[DTD]');
    expect(injuryTag(withInjury(p, { x: 'QUESTIONABLE' }).injuryStatus)).toBe('[Q]');
    expect(injuryTag(withInjury(p, { x: HEALTHY }).injuryStatus)).toBe('');
  });
  it('colors follow isOutStatus: red for Out, NHL IR and Suspended; amber for day-to-day and questionable', () => {
    for (const s of ['OUT', 'INJURY_RESERVE', 'SUSPENSION']) expect(isOutStatus(s), s).toBe(true);
    for (const s of ['DAY_TO_DAY', 'QUESTIONABLE']) expect(isOutStatus(s), s).toBe(false);
  });
});

