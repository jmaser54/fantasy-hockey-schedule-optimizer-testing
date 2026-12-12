import { describe, expect, it } from 'vitest';
import { expandSeats } from './optimizer.ts';
import { isMemberOn, membersOn, repairVacancies, teamDay, type TeamRoster } from './matchupLineup.ts';
import { player, sched, slots } from './testUtils.ts';

const D = '2027-03-01';
const D2 = '2027-03-02';
const seats = expandSeats(slots({ C: [2, ['C']], U: ['C', 'LW', 'RW', 'D'] }));
const [C0, C1, U0] = seats.map((s) => s.key) as [string, string, string];
const schedule = sched([[D, 'AAA', 'ZZZ'], [D, 'BBB', 'YYY'], [D, 'CCC', 'XXX'], [D, 'DDD', 'WWW'], [D2, 'AAA', 'ZZZ']]);
const a = player('a', 'AAA', ['C']);
const b = player('b', 'BBB', ['C']);
const c = player('c', 'CCC', ['C']);
const d = player('d', 'DDD', ['D']);
const idle = player('idle', 'NOGAME', ['C']);
const rec = (seat: string, playerId: string, date = D) => ({ date, seat, playerId });

describe('membership', () => {
  const team = (intervals: TeamRoster['intervals'], current: string[]): TeamRoster => ({ players: [a, b, c], current: new Set(current), intervals });
  it('a current member with no intervals counts for the whole period; a former player only through intervals', () => {
    const t = team([{ playerId: 'c', from: D, to: D }], ['a', 'b']);
    expect(membersOn(t, D).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(membersOn(t, D2).map((p) => p.id)).toEqual(['a', 'b']);
  });
  it('several stretches and reacquisition; open boundaries', () => {
    const t = team([{ playerId: 'a', from: null, to: '2027-03-02' }, { playerId: 'a', from: '2027-03-05', to: null }], ['a']);
    expect(['2027-02-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05', '2027-04-01'].map((x) => isMemberOn(t, 'a', x))).toEqual([true, true, false, false, true, true]);
  });
});

describe('repairVacancies', () => {
  const members = [a, b, c, d, idle];
  const run = (lineup: Record<string, string | null>, vacated = [] as ReturnType<typeof rec>[], m = members) => repairVacancies(D, lineup, m, seats, schedule, vacated);

  it('fills an exact vacancy (a non-member) with the first eligible member who has a game, star first', () => {
    const starred = { ...c, preferred: true };
    const r = repairVacancies(D, { [C0]: 'gone', [C1]: 'a', [U0]: null }, [a, b, starred], seats, schedule);
    expect(r.lineup[C0]).toBe('c');
    expect(r.filled).toEqual([C0]);
    expect(r.lineup[C1]).toBe('a'); // a valid assignment never moves
    expect(r.lineup[U0]).toBeNull(); // an old unrecorded null is intentional
    expect(r.changed).toEqual([C0]);
  });
  it('treats IR, a seat the player cannot play, and a duplicate as vacancies', () => {
    const onIr = { ...b, onIr: true };
    const r = repairVacancies(D, { [C0]: 'b', [C1]: 'd', [U0]: 'a' }, [a, onIr, c, d], seats, schedule);
    expect(r.lineup[C0]).toBe('c'); // b on IR
    expect(r.lineup[C1]).toBeNull(); // d (D) cannot play C, and no other player with a game is left for C
    expect(r.lineup[U0]).toBe('a');
    const dup = repairVacancies(D, { [C0]: 'a', [C1]: 'a', [U0]: null }, [a, b], seats, schedule);
    expect(dup.lineup[C0]).toBe('a');
    expect(dup.lineup[C1]).toBe('b');
  });
  it('only players with a game fill; with no candidate the seat stays empty', () => {
    const r = repairVacancies(D, { [C0]: 'gone', [C1]: null, [U0]: null }, [idle], seats, schedule);
    expect(r.lineup[C0]).toBeNull();
    expect(r.filled).toEqual([]);
    expect(r.changed).toEqual([C0]); // the invalid id is cleared, nothing replaces it
  });
  it('a null seat with a record restores the recorded player when valid', () => {
    const r = run({ [C0]: null, [C1]: 'b', [U0]: null }, [rec(C0, 'a')]);
    expect(r.lineup[C0]).toBe('a');
    expect(r.restored).toEqual([C0]);
    expect(r.lineup[U0]).toBeNull(); // no record: intentional
  });
  it('restores even a recorded player with no game that day', () => {
    const r = run({ [C0]: null, [C1]: null, [U0]: null }, [rec(C0, 'idle')]);
    expect(r.lineup[C0]).toBe('idle');
  });
  it('refills when the recorded player is not valid that day (not a member, on IR, seated elsewhere)', () => {
    expect(run({ [C0]: null, [C1]: null, [U0]: null }, [rec(C0, 'zz')]).lineup[C0]).toBe('a');
    const onIr = { ...a, onIr: true };
    expect(repairVacancies(D, { [C0]: null, [C1]: null, [U0]: null }, [onIr, b], seats, schedule, [rec(C0, 'a')]).lineup[C0]).toBe('b');
    const seatedElsewhere = run({ [C0]: null, [C1]: 'a', [U0]: null }, [rec(C0, 'a')]);
    expect(seatedElsewhere.lineup[C1]).toBe('a');
    expect(seatedElsewhere.lineup[C0]).toBe('b');
  });
  it('a record from another date or seat does nothing', () => {
    const r = run({ [C0]: null, [C1]: null, [U0]: null }, [rec(C0, 'a', D2), rec('nope', 'a')]);
    expect(r.changed).toEqual([]);
  });
  it('fills several vacancies by a matching restricted to the vacant seats', () => {
    // d is the only D and can only take U; c and b can take C seats.
    const r = repairVacancies(D, { [C0]: 'x1', [C1]: 'x2', [U0]: 'x3' }, [b, c, d], seats, schedule);
    expect(Object.values(r.lineup).sort()).toEqual(['b', 'c', 'd']);
    expect(r.lineup[U0]).toBe('d');
  });
  it('a lineup that does not cover the league seats is returned as is', () => {
    const odd = { [C0]: 'gone' };
    expect(repairVacancies(D, odd, [a], seats, schedule).lineup).toBe(odd);
  });
});

describe('teamDay', () => {
  const roster: TeamRoster = { players: [a, b, c], current: new Set(['a', 'b', 'c']), intervals: [] };
  const exact = (lineup: Record<string, string | null>) => ({ start: [], sit: [], lineup });
  it('picks the matchup lineup over the inherited one, and automatic when neither exists', () => {
    const base = { [D]: exact({ [C0]: 'a', [C1]: 'b', [U0]: null }) };
    const overrides = { [D]: exact({ [C0]: 'c', [C1]: null, [U0]: null }) };
    expect(teamDay(D, { roster, base, overrides: {} }, seats, schedule).source).toBe('base');
    const m = teamDay(D, { roster, base, overrides }, seats, schedule);
    expect(m.source).toBe('matchup');
    expect(m.result.seats.map((x) => x.playerId ?? null)).toEqual([...seats.map((s) => ({ [C0]: 'c', [C1]: null, [U0]: null })[s.key] ?? null)]);
    const auto = teamDay(D2, { roster, base, overrides }, seats, schedule);
    expect(auto.source).toBe('automatic');
  });
  it('repairs an inherited lineup using provenance but never a matchup lineup', () => {
    const lineup = exact({ [C0]: null, [C1]: 'b', [U0]: null });
    const vacated = [rec(C0, 'a')];
    const inherited = teamDay(D, { roster, base: { [D]: lineup }, overrides: {}, vacated }, seats, schedule);
    expect(inherited.changed).toEqual([C0]);
    expect(inherited.result.seats.find((s) => s.seat.key === C0)?.playerId).toBe('a');
    const own = teamDay(D, { roster, base: {}, overrides: { [D]: lineup }, vacated }, seats, schedule);
    expect(own.changed).toEqual([]);
    expect(own.result.seats.find((s) => s.seat.key === C0)?.playerId).toBeUndefined();
  });
  it('a former player is seated only inside their interval; outside it the seat repairs', () => {
    const team: TeamRoster = { players: [a, b, c], current: new Set(['a', 'b']), intervals: [{ playerId: 'c', from: D, to: D }] };
    const lineup = { [D]: exact({ [C0]: 'c', [C1]: 'a', [U0]: null }), [D2]: exact({ [C0]: 'c', [C1]: 'a', [U0]: null }) };
    expect(teamDay(D, { roster: team, base: {}, overrides: lineup }, seats, schedule).result.seats[0]?.playerId).toBe('c');
    const later = teamDay(D2, { roster: team, base: {}, overrides: lineup }, seats, schedule);
    expect(later.result.seats.find((s) => s.seat.key === C0)?.playerId).toBeUndefined(); // no member with a game on D2 can fill it (a is seated; b has no game)
  });
  it('start/sit overrides pass through to the optimizer', () => {
    const t = teamDay(D, { roster, base: {}, overrides: { [D]: { start: [], sit: ['a'] } } }, seats, schedule);
    expect(t.source).toBe('matchup');
    expect(t.result.seats.some((s) => s.playerId === 'a')).toBe(false);
  });
});

describe('a roster resolved per date (the user\'s roster events, Matchup Planner 2.0)', () => {
  const players = [a, b, c];
  const rosterOn = (date: string) => (date < D2 ? [a, b] : [a, c]); // b is dropped and c added on the 2nd
  const timeline: TeamRoster = { players, current: new Set(['a', 'c']), intervals: [], playersOn: rosterOn };
  const legacy: TeamRoster = { players, current: new Set(['a', 'b', 'c']), intervals: [] };

  it('membersOn follows the per-date roster when there is one, and the legacy rule when there is not', () => {
    expect(membersOn(timeline, D).map((p) => p.id)).toEqual(['a', 'b']);
    expect(membersOn(timeline, D2).map((p) => p.id)).toEqual(['a', 'c']);
    expect(membersOn(legacy, D).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('a team day uses that date\'s members: an exact lineup naming a player who is not a member that day leaves the seat empty, and earlier days keep the player', () => {
    const base = { [D]: { start: [], sit: [], lineup: { [C0]: 'a', [C1]: 'b', [U0]: null } }, [D2]: { start: [], sit: [], lineup: { [C0]: 'a', [C1]: 'b', [U0]: null } } };
    const day1 = teamDay(D, { roster: timeline, base, overrides: {} }, seats, schedule);
    expect(day1.effectiveLineup![C1]).toBe('b'); // b is a member on the 1st: history is intact
    expect(day1.result.usable).toBe(2);
    const day2 = teamDay(D2, { roster: timeline, base, overrides: {} }, seats, schedule);
    expect(day2.members.map((p) => p.id)).toEqual(['a', 'c']);
    expect(day2.effectiveLineup![C1]).toBeNull(); // b is no longer on the roster on the 2nd (c has no game that day, so nobody fills the seat)
  });

  it('without a per-date roster the result is exactly the legacy result', () => {
    const base = { [D]: { start: [], sit: [], lineup: { [C0]: 'a', [C1]: 'b', [U0]: null } } };
    const x = teamDay(D, { roster: legacy, base, overrides: {} }, seats, schedule);
    const y = teamDay(D, { roster: { ...legacy, playersOn: () => [a, b, c] }, base, overrides: {} }, seats, schedule);
    expect(y).toEqual(x);
  });
});
