import { describe, expect, it } from 'vitest';
import { lineupGroupTotals } from './capacity.ts';
import { optimizeDatesOn, summarize, type LineupPlayer } from './optimizer.ts';
import { player, sched, slots } from './testUtils.ts';

const DATES = ['2027-03-01', '2027-03-02', '2027-03-03'];
const s = sched(DATES.flatMap((d) => [[d, 'AAA', 'ZZZ'], [d, 'BBB', 'YYY']] as [string, string, string][]));
const league = { slots: slots({ C: [2, ['C']] }) };
const p1 = (onIr: boolean): LineupPlayer => player('p1', 'AAA', ['C'], onIr);
const p2 = player('p2', 'BBB', ['C']);

/** The period summary the Lineup tab shows, with p1's IR status given by date. */
function totals(irOn: (date: string) => boolean, flagToday: boolean, byDate = true) {
  const rosterOn = (d: string) => [p1(irOn(d)), p2];
  const days = optimizeDatesOn(DATES, rosterOn, league, s);
  const list = DATES.map((d) => days.get(d)!);
  const book = [p1(flagToday), p2];
  const summary = summarize(list, book, DATES[0]!, DATES[2]!);
  return lineupGroupTotals(summary.players, book, byDate ? summary.days : undefined).all;
}

describe('period summary with a player whose IR status changes by date', () => {
  it('a player on IR today but active earlier still counts the games he was active for', () => {
    const today = (d: string) => d === '2027-03-03';
    expect(totals(today, true, false)).toEqual({ inLineup: 3, scheduled: 3 }); // today's flag: p1's games are all dropped (the old, wrong, count)
    expect(totals(today, true)).toEqual({ inLineup: 5, scheduled: 5 }); // by date: p1 counts on 03-01 and 03-02
  });
  it('a player active today but on IR earlier does not count the games he sat out on IR', () => {
    const early = (d: string) => d === '2027-03-01';
    expect(totals(early, false, false)).toEqual({ inLineup: 5, scheduled: 6 }); // today's flag counts the IR game as scheduled
    expect(totals(early, false)).toEqual({ inLineup: 5, scheduled: 5 });
  });
  it('without roster events (no days passed) the totals are exactly what they were', () => {
    expect(totals(() => false, false, false)).toEqual({ inLineup: 6, scheduled: 6 });
    expect(totals(() => false, false)).toEqual({ inLineup: 6, scheduled: 6 });
    expect(totals(() => true, true, false)).toEqual({ inLineup: 3, scheduled: 3 });
    expect(totals(() => true, true)).toEqual({ inLineup: 3, scheduled: 3 });
  });
});
