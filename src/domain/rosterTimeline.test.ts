import { describe, expect, it } from 'vitest';
import { expandSeats, legacyFreezes, optimizeDates, optimizeDatesOn, optimizeDay, type DayOverride } from './optimizer.ts';
import { summarizeDays } from './lineupActions.ts';
import { appendEvent, entriesOn, eventsOf, hasEvents, isRosteredOn, loadEvents, renameEventPlayer, statusOn, timelineRosters, type RosterEvent } from './rosterTimeline.ts';
import { player, sched, slots } from './testUtils.ts';
import type { Player, RosterEntry } from './types.ts';

const D = (n: number) => `2027-03-${String(n).padStart(2, '0')}`;
const entry = (playerId: string, onIr = false): RosterEntry => ({ playerId, onIr });
const ev = (playerId: string, date: string | null, status: RosterEvent['status']): RosterEvent => ({ playerId, date, status });

describe('statusOn: a player\'s status on a date', () => {
  it('no events: the legacy behavior (active on every date, IR from the entry flag)', () => {
    expect(statusOn([], entry('a'), 'a', D(1))).toBe('active');
    expect(statusOn([], entry('a', true), 'a', D(1))).toBe('ir');
    expect(statusOn([], undefined, 'a', D(1))).toBe('out'); // not in the book
    expect(statusOn([ev('b', D(5), 'out')], entry('a'), 'a', D(1))).toBe('active'); // another player's events change nothing
  });

  it('the latest event dated on or before the date wins; before the first event the player is out', () => {
    const events = [ev('a', D(5), 'active'), ev('a', D(9), 'out'), ev('a', D(12), 'ir')];
    const s = (n: number) => statusOn(events, entry('a'), 'a', D(n));
    expect([s(4), s(5), s(8), s(9), s(11), s(12), s(20)]).toEqual(['out', 'active', 'active', 'out', 'out', 'ir', 'ir']);
  });

  it('a null-date baseline applies to every date until a dated event replaces it', () => {
    const events = [ev('a', null, 'active'), ev('a', D(9), 'out')];
    expect(statusOn(events, entry('a'), 'a', D(1))).toBe('active');
    expect(statusOn(events, entry('a'), 'a', D(8))).toBe('active');
    expect(statusOn(events, entry('a'), 'a', D(9))).toBe('out');
    // the baseline is the baseline wherever it sits in the list
    expect(statusOn([ev('a', D(9), 'out'), ev('a', null, 'ir')], entry('a'), 'a', D(10))).toBe('out');
    expect(statusOn([ev('a', D(9), 'out'), ev('a', null, 'ir')], entry('a'), 'a', D(2))).toBe('ir');
  });

  it('active and IR are different statuses over time', () => {
    const events = [ev('a', null, 'active'), ev('a', D(4), 'ir'), ev('a', D(8), 'active')];
    expect([1, 4, 7, 8, 9].map((n) => statusOn(events, entry('a'), 'a', D(n)))).toEqual(['active', 'ir', 'ir', 'active', 'active']);
  });

  it('events on the same date: the later array position wins', () => {
    expect(statusOn([ev('a', D(5), 'out'), ev('a', D(5), 'active')], entry('a'), 'a', D(5))).toBe('active');
    expect(statusOn([ev('a', D(5), 'active'), ev('a', D(5), 'out')], entry('a'), 'a', D(5))).toBe('out');
    expect(statusOn([ev('a', D(5), 'active'), ev('a', D(5), 'ir'), ev('a', D(5), 'out'), ev('a', D(5), 'ir')], entry('a'), 'a', D(6))).toBe('ir');
  });

  it('a scheduled transaction becomes effective naturally as the date advances (no write, no job)', () => {
    const book = [entry('a'), entry('b')];
    const events = [ev('b', D(14), 'out'), ev('a', null, 'active'), ev('a', D(14), 'active')];
    const on = (n: number) => entriesOn(book, events, D(n)).map((e) => e.playerId);
    // b has events with no baseline and only a departure: before it he is... out (not yet added); give him a baseline to be rostered until then
    expect(on(13)).toEqual(['a']);
    const withBaseline = [ev('b', null, 'active'), ev('b', D(14), 'out'), ev('c', D(14), 'active')];
    const book2 = [entry('a'), entry('b'), entry('c')];
    const roster = (n: number) => entriesOn(book2, withBaseline, D(n)).map((e) => e.playerId);
    expect(roster(13)).toEqual(['a', 'b']); // today (the 13th): the scheduled drop and add are not visible
    expect(roster(14)).toEqual(['a', 'c']); // the 14th arrives: the same saved state now resolves the other roster
    expect(roster(20)).toEqual(['a', 'c']);
  });
});

describe('entriesOn: the roster of a date', () => {
  it('with no events it is the book itself (same array)', () => {
    const book = [entry('a'), entry('b', true)];
    expect(entriesOn(book, [], D(1))).toBe(book);
    expect(hasEvents([])).toBe(false);
  });

  it('keeps book order, drops players who are out, sets IR from the events, and reuses unchanged entries', () => {
    const a = { ...entry('a'), preferred: true as const };
    const b = entry('b');
    const c = entry('c', true);
    const events = [ev('b', null, 'active'), ev('b', D(5), 'ir'), ev('c', null, 'ir'), ev('c', D(5), 'out')];
    const day4 = entriesOn([a, b, c], events, D(4));
    expect(day4.map((e) => [e.playerId, e.onIr])).toEqual([['a', false], ['b', false], ['c', true]]);
    expect(day4[0]).toBe(a); // a player with no events: the same object (stars and overrides intact)
    expect(day4[1]).toBe(b); // active and unchanged: the same object
    const day5 = entriesOn([a, b, c], events, D(5));
    expect(day5.map((e) => [e.playerId, e.onIr])).toEqual([['a', false], ['b', true]]);
    expect(day5[1]).not.toBe(b);
    expect(b.onIr).toBe(false); // the book entry itself is never mutated
  });

  it('keeps attributes (stars, position overrides) of players who are out: they stay in the book', () => {
    const book: RosterEntry[] = [{ playerId: 'a', onIr: false, preferred: true, positionsOverride: ['C'] }];
    const events = [ev('a', null, 'active'), ev('a', D(5), 'out'), ev('a', D(9), 'active')];
    expect(entriesOn(book, events, D(6))).toEqual([]);
    expect(entriesOn(book, events, D(9))).toEqual(book); // back, with the star and override
    expect(isRosteredOn(book, events, 'a', D(6))).toBe(false);
    expect(isRosteredOn(book, events, 'a', D(9))).toBe(true);
  });
});

describe('appendEvent, renameEventPlayer and loadEvents', () => {
  it('appending the first event can seed a baseline so the past is unchanged', () => {
    const e1 = appendEvent([], ev('a', D(9), 'out'), 'active');
    expect(e1).toEqual([ev('a', null, 'active'), ev('a', D(9), 'out')]);
    expect(statusOn(e1, entry('a'), 'a', D(3))).toBe('active');
    expect(appendEvent([], ev('a', D(9), 'active'))).toEqual([ev('a', D(9), 'active')]); // a player being added: no baseline, out before
    const ir = appendEvent([], ev('a', D(9), 'active'), 'ir');
    expect(statusOn(ir, entry('a', true), 'a', D(3))).toBe('ir');
  });

  it('an event that repeats the status in force adds nothing; later events are left alone', () => {
    const events = [ev('a', null, 'active'), ev('a', D(12), 'out')];
    expect(appendEvent(events, ev('a', D(5), 'active'))).toEqual(events);
    const inserted = appendEvent(events, ev('a', D(8), 'ir'));
    expect(inserted).toEqual([...events, ev('a', D(8), 'ir')]);
    expect(statusOn(inserted, entry('a'), 'a', D(12))).toBe('out'); // the later scheduled drop still applies
    expect(statusOn(inserted, entry('a'), 'a', D(10))).toBe('ir');
  });

  it('a player id that now resolves under another id keeps their events, in order', () => {
    const events = [ev('old', null, 'active'), ev('x', D(2), 'ir'), ev('old', D(9), 'out')];
    expect(renameEventPlayer(events, 'old', 'new')).toEqual([ev('new', null, 'active'), ev('x', D(2), 'ir'), ev('new', D(9), 'out')]);
    expect(renameEventPlayer(events, 'none', 'new')).toEqual(events);
    expect(eventsOf(renameEventPlayer(events, 'old', 'x'), 'x').length).toBe(3);
    const merged = renameEventPlayer([ev('x', D(2), 'active'), ev('old', D(2), 'out')], 'old', 'x');
    expect(merged.map((e) => e.status)).toEqual(['out', 'active']); // the replaced player's events come first ...
    expect(statusOn(merged, entry('x'), 'x', D(2))).toBe('active'); // ... so the target's own win a tie
  });

  it('loads tolerantly: well-formed events in order, a missing or malformed list is no events', () => {
    expect(loadEvents(undefined)).toEqual([]);
    expect(loadEvents('x')).toEqual([]);
    expect(
      loadEvents([ev('a', null, 'active'), { playerId: 'a', date: '2027-03-09', status: 'out' }, { playerId: 'a' }, { playerId: '', date: D(1), status: 'out' }, { playerId: 'a', date: '2027-02-30', status: 'out' }, { playerId: 'a', date: D(1), status: 'bench' }, null, { playerId: 'b', status: 'ir' }]),
    ).toEqual([ev('a', null, 'active'), ev('a', D(9), 'out'), ev('b', null, 'ir')]);
  });
});

describe('the rosters the app calculates with', () => {
  const dir = new Map<string, Player>(['a', 'b', 'c'].map((id) => [id, { id, name: id, team: 'AAA', positions: ['C'], eligibilitySource: 'nhl' } as Player]));
  it('with no events only today\'s roster exists: every date uses it', () => {
    const book = [entry('a'), entry('b')];
    const r = timelineRosters(book, [], book, dir);
    expect(r.lineupPlayers.map((p) => p.id)).toEqual(['a', 'b']);
    expect(r.rosterOn).toBeUndefined();
    expect(r.bookPlayers).toBeUndefined();
  });

  it('with events: the roster of each date, today\'s roster, and the book\'s players', () => {
    const book = [entry('a'), entry('b'), entry('c')];
    const events = [ev('b', null, 'active'), ev('b', D(14), 'out'), ev('c', D(14), 'active')];
    const today = entriesOn(book, events, D(13));
    const r = timelineRosters(book, events, today, dir);
    expect(r.lineupPlayers.map((p) => p.id)).toEqual(['a', 'b']);
    expect(r.rosterOn!(D(13)).map((p) => p.id)).toEqual(['a', 'b']);
    expect(r.rosterOn!(D(14)).map((p) => p.id)).toEqual(['a', 'c']);
    expect(r.rosterOn!(D(14))).toBe(r.rosterOn!(D(14))); // cached per date
    expect(r.bookPlayers!.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('per-date optimizer results', () => {
  const seats = expandSeats(slots({ C: [1, ['C']] }));
  const schedule = sched([D(1), D(2), D(3)].flatMap((d) => [[d, 'AAA', 'ZZZ'], [d, 'BBB', 'YYY']] as [string, string, string][]));
  const pa = player('a', 'AAA', ['C']);
  const pb = player('b', 'BBB', ['C']);
  const dates = [D(1), D(2), D(3)];

  it('a constant roster is exactly optimizeDates (the no-event path)', () => {
    const manual: Record<string, DayOverride> = { [D(2)]: { start: [], sit: [], lineup: { 'C#0': 'b' } } };
    const a = optimizeDates(dates, [pa, pb], { slots: slots({ C: [1, ['C']] }) }, schedule, manual);
    const b = optimizeDatesOn(dates, () => [pa, pb], { slots: slots({ C: [1, ['C']] }) }, schedule, manual);
    expect([...b.entries()]).toEqual([...a.entries()]);
  });

  it('a roster that changes on a date changes the results from that date, never before', () => {
    const league = { slots: slots({ C: [1, ['C']] }) };
    const rosterOn = (d: string) => (d < D(3) ? [pa] : [pa, pb]);
    const days = optimizeDatesOn(dates, rosterOn, league, schedule);
    expect(days.get(D(1))!.scheduled).toBe(1);
    expect(days.get(D(2))!.scheduled).toBe(1);
    expect(days.get(D(3))!.scheduled).toBe(2); // b arrives on the 3rd
    expect(days.get(D(1))).toEqual(optimizeDay(D(1), [pa], seats, schedule));
    expect(days.get(D(1))!.players.map((p) => p.playerId)).toEqual(['a']); // b is not on the day before he was added
  });

  it('IR by date: a player on IR on one date is benched that date and plays the others', () => {
    const league = { slots: slots({ C: [1, ['C']] }) };
    const days = optimizeDatesOn(dates, (d) => [{ ...pa, onIr: d === D(2) }], league, schedule);
    expect(days.get(D(1))!.usable).toBe(1);
    expect(days.get(D(2))!.usable).toBe(0);
    expect(days.get(D(3))!.usable).toBe(1);
  });

  it('summarizeDays with a roster per date equals the one-roster form when the roster is the same', () => {
    const league = { slots: slots({ C: [1, ['C']] }) };
    const days = [...optimizeDatesOn(dates, () => [pa, pb], league, schedule).values()];
    expect(summarizeDays(days, () => [pa, pb], seats)).toEqual(summarizeDays(days, [pa, pb], seats));
  });

  it('the older Start/Sit days are frozen against the roster of their own date (a scheduled change is not read back from today)', () => {
    const old: Record<string, DayOverride> = { [D(1)]: { start: ['b'], sit: [] }, [D(3)]: { start: ['b'], sit: [] }, [D(2)]: { start: [], sit: [], lineup: { 'C#0': 'a' } } };
    const rosterOn = (d: string) => (d < D(3) ? [pa] : [pa, pb]); // b joins on the 3rd
    const frozen = new Map(legacyFreezes(old, rosterOn, seats, schedule));
    expect([...frozen.keys()].sort()).toEqual([D(1), D(3)]); // the exact lineup on the 2nd is left alone
    expect(frozen.get(D(3))!.lineup).toEqual({ 'C#0': 'b' }); // b is a member on the 3rd, so his start is honoured
    expect(frozen.get(D(1))!.lineup).toEqual({ 'C#0': 'a' }); // b is not a member on the 1st
    const constant = new Map(legacyFreezes(old, () => [pa, pb], seats, schedule));
    expect(constant.get(D(1))!.lineup).toEqual({ 'C#0': 'b' }); // the same dates against a single roster, as before
  });
});
