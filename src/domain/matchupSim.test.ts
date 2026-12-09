import { describe, expect, it } from 'vitest';
import { sameMatchupInputs, type MatchupSim } from '../state/simSnapshot.ts';
import { teamDays } from './matchupLineup.ts';
import { liveInputs, lineupsOf, simTeamDays, snapshotTeam } from './matchupSim.ts';
import { expandSeats } from './optimizer.ts';
import { player, sched, slots } from './testUtils.ts';
import type { Player } from './types.ts';

const D = ['2027-03-01', '2027-03-02'];
const seats = expandSeats(slots({ C: ['C'], G: ['G'] }));
const schedule = sched(D.flatMap((d) => [[d, 'AAA', 'BBB']] as [string, string, string][]));
const a = player('a', 'AAA', ['C']);
const b = player('b', 'BBB', ['C']);
const dir = new Map<string, Player>([[a.id, { id: a.id, name: 'a', team: 'AAA', positions: ['C'] } as Player], [b.id, { id: b.id, name: 'b', team: 'BBB', positions: ['C'] } as Player]]);
const resolve = (id: string) => dir.get(id);
const entries = [{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: false }];
const input = (overrides = {}) => ({ roster: { players: [a, b], current: new Set(['a', 'b']), intervals: [] }, base: {}, overrides });

describe('matchup simulation snapshot', () => {
  it('reproduces the simulated days from the stored lineups, whatever the live inputs do afterwards', () => {
    const days = teamDays(D, input({ [D[0]!]: { start: [], sit: [], lineup: { 'C#0': 'b', 'G#0': null } } }), seats, schedule);
    const team = snapshotTeam(days, entries);
    expect(team.days[D[0]!]).toEqual({ 'C#0': 'b', 'G#0': null });
    const again = simTeamDays(team, seats, schedule, resolve);
    expect(lineupsOf(again)).toEqual(lineupsOf(days));
    expect(again.map((d) => d.result.seats.map((s) => s.playerId))).toEqual(days.map((d) => d.result.seats.map((s) => s.playerId)));
  });
  it('stores only the players who appear in a lineup', () => {
    const days = teamDays(D, input({ [D[0]!]: { start: [], sit: [], lineup: { 'C#0': 'b', 'G#0': null } }, [D[1]!]: { start: [], sit: [], lineup: { 'C#0': 'b', 'G#0': null } } }), seats, schedule);
    expect(snapshotTeam(days, entries).entries.map((e) => e.playerId)).toEqual(['b']);
  });
  it('pending changes: the lineups, the opponent name and the dates are compared, nothing else', () => {
    const days = teamDays(D, input(), seats, schedule);
    const period = { mode: 'thisWeek' as const, round: null, start: D[0]!, end: D[1]!, name: 'This Week' };
    const sim: MatchupSim = { opponentName: 'Rivals', period, me: snapshotTeam(days, entries), opponent: snapshotTeam(days, entries) };
    const same = liveInputs(days, days, 'Rivals', period);
    expect(sameMatchupInputs(sim, same)).toBe(true);
    expect(sameMatchupInputs(sim, { ...same, opponentName: ' Rivals ' })).toBe(true); // spaces around a name are not a change
    expect(sameMatchupInputs(sim, { ...same, opponentName: 'Others' })).toBe(false);
    expect(sameMatchupInputs(sim, { ...same, period: { ...period, end: '2027-03-09' } })).toBe(false);
    const edited = teamDays(D, input({ [D[0]!]: { start: [], sit: [], lineup: { 'C#0': 'b', 'G#0': null } } }), seats, schedule);
    expect(sameMatchupInputs(sim, liveInputs(days, edited, 'Rivals', period))).toBe(false);
    expect(sameMatchupInputs(sim, liveInputs(edited, days, 'Rivals', period))).toBe(false);
  });
});
