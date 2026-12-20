import { describe, expect, it } from 'vitest';
import { firstGameReminder, formatStartTime, nextCheckDelay, reminderText } from './firstGame.ts';

const ET = 'America/New_York';
const PT = 'America/Los_Angeles';
const g = (date: string, start?: string) => ({ date, ...(start ? { start } : {}) });
const at = (iso: string) => Date.parse(iso);

// 2027-01-12 (Eastern): games at 7:00 PM ET (00:00Z next day), 10:00 PM ET (03:00Z); the 13th: 1:00 PM ET (18:00Z) and 7:30 PM ET.
const games = [
  g('2027-01-12', '2027-01-12T18:00:00Z'), // 1:00 PM ET
  g('2027-01-12', '2027-01-13T00:00:00Z'), // 7:00 PM ET
  g('2027-01-12', '2027-01-13T03:00:00Z'), // 10:00 PM ET
  g('2027-01-13', '2027-01-13T17:00:00Z'), // 12:00 PM ET
  g('2027-01-13', '2027-01-14T00:30:00Z'), // 7:30 PM ET
];

describe('first-game reminder: date selection and thresholds', () => {
  it('today\'s first game still upcoming → today', () => {
    const r = firstGameReminder(games, at('2027-01-12T14:00:00Z'), ET)!; // 9:00 AM ET
    expect(r.day).toBe('today');
    expect(reminderText(r, ET)).toBe('First game today · 1:00 PM');
  });
  it('once today\'s first game has started → tomorrow\'s first game, even with later games today', () => {
    const r = firstGameReminder(games, at('2027-01-12T18:00:00Z'), ET)!; // exactly at the start
    expect(r.day).toBe('tomorrow');
    expect(reminderText(r, ET)).toBe('First game tomorrow · 12:00 PM');
    expect(firstGameReminder(games, at('2027-01-12T23:00:00Z'), ET)!.day).toBe('tomorrow'); // 6 PM ET, evening games still ahead
    expect(firstGameReminder(games, at('2027-01-12T17:59:59Z'), ET)!.day).toBe('today'); // one second before
  });
  it('no games today but games tomorrow → tomorrow', () => {
    const r = firstGameReminder(games.slice(3), at('2027-01-12T15:00:00Z'), ET)!;
    expect(reminderText(r, ET)).toBe('First game tomorrow · 12:00 PM');
  });
  it('no games today or tomorrow → nothing; after the last game → nothing', () => {
    expect(firstGameReminder(games, at('2027-01-20T15:00:00Z'), ET)).toBeNull();
    expect(firstGameReminder(games, at('2027-01-13T20:00:00Z'), ET)).toBeNull(); // 3 PM ET on the 13th: its first game has started and the 14th has none
    expect(firstGameReminder([], at('2027-01-12T15:00:00Z'), ET)).toBeNull();
  });
});

describe('first-game reminder: local time zone and date boundaries', () => {
  it('shows the viewer\'s local time, not Eastern', () => {
    const r = firstGameReminder(games, at('2027-01-12T14:00:00Z'), PT)!; // 6:00 AM PT
    expect(reminderText(r, PT)).toBe('First game today · 10:00 AM');
    expect(formatStartTime(at('2027-01-12T18:00:00Z'), 'Europe/London')).toBe('6:00 PM');
  });
  it('"today" is the viewer\'s local day: a 10 PM ET game is still the 12th in Pacific, a 1 AM ET start is the previous local evening', () => {
    // 2027-01-13T03:00Z = 10 PM ET on the 12th = 7 PM PT on the 12th.
    const late = [g('2027-01-12', '2027-01-13T03:00:00Z'), g('2027-01-13', '2027-01-14T03:30:00Z')];
    const pt = firstGameReminder(late, at('2027-01-13T01:00:00Z'), PT)!; // 5 PM PT on the 12th
    expect(pt).toEqual({ day: 'today', startMs: at('2027-01-13T03:00:00Z') });
    // In Tokyo (UTC+9) the same 03:00Z game is noon on the 13th, so on the 12th's evening in Tokyo it is "tomorrow".
    const tk = firstGameReminder(late, at('2027-01-12T10:00:00Z'), 'Asia/Tokyo')!; // 7 PM on the 12th in Tokyo
    expect(tk.day).toBe('tomorrow');
    expect(reminderText(tk, 'Asia/Tokyo')).toBe('First game tomorrow · 12:00 PM');
  });
  it('crossing local midnight moves tomorrow\'s game to today', () => {
    const one = [g('2027-01-13', '2027-01-13T17:00:00Z')];
    expect(firstGameReminder(one, at('2027-01-13T04:59:00Z'), ET)!.day).toBe('tomorrow'); // 11:59 PM ET on the 12th
    expect(firstGameReminder(one, at('2027-01-13T05:01:00Z'), ET)!.day).toBe('today'); // 12:01 AM ET on the 13th
  });
  it('daylight-saving change: the local time follows the offset in force that day', () => {
    // US clocks change 2027-03-14; the same 7:00 PM ET slot is 23:00Z before and 23:00Z... 7 PM EDT = 23:00Z, 7 PM EST = 00:00Z.
    expect(formatStartTime(at('2027-03-13T00:00:00Z'), ET)).toBe('7:00 PM'); // EST
    expect(formatStartTime(at('2027-03-15T23:00:00Z'), ET)).toBe('7:00 PM'); // EDT
  });
});

describe('first-game reminder: never guess', () => {
  it('shows nothing when the schedule has no start times (old snapshot)', () => {
    expect(firstGameReminder([g('2027-01-12'), g('2027-01-13')], at('2027-01-12T14:00:00Z'), ET)).toBeNull();
  });
  it('withholds the reminder when a game near the two days has no start time, but ignores far-away ones', () => {
    expect(firstGameReminder([...games, g('2027-01-13')], at('2027-01-12T14:00:00Z'), ET)).toBeNull();
    expect(firstGameReminder([...games, g('2027-03-01')], at('2027-01-12T14:00:00Z'), ET)!.day).toBe('today');
  });
});

describe('first-game reminder: re-check timing', () => {
  it('waits for today\'s first start (plus a moment), otherwise a minute', () => {
    const now = at('2027-01-12T17:59:30Z');
    expect(nextCheckDelay({ day: 'today', startMs: at('2027-01-12T18:00:00Z') }, now)).toBe(30_250);
    expect(nextCheckDelay({ day: 'today', startMs: at('2027-01-12T20:00:00Z') }, now)).toBe(60_000);
    expect(nextCheckDelay({ day: 'tomorrow', startMs: at('2027-01-13T17:00:00Z') }, now)).toBe(60_000);
    expect(nextCheckDelay(null, now)).toBe(60_000);
  });
});
