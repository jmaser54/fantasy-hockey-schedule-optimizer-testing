import { describe, expect, it } from 'vitest';
import { DEFAULT_LEAGUE, NEW_USER_LEAGUE } from './league.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring.ts';
import { describeGaps, leagueGaps, stillNeededMessage } from './setupGaps.ts';
import { initialState, leagueSetupGaps, setupNeeds, type AppState } from '../state/appState.ts';
import type { LeagueConfig } from './types.ts';

const CONFIRMED: ScoringSettings = { ...DEFAULT_SCORING, confirmed: true };
const league = (patch: Partial<LeagueConfig> = {}, slotCount?: (i: number) => number): LeagueConfig => ({
  ...structuredClone(DEFAULT_LEAGUE),
  ...patch,
  ...(slotCount ? { slots: DEFAULT_LEAGUE.slots.map((s, i) => ({ ...s, count: slotCount(i) })) } : {}),
});
const state = (l: LeagueConfig, scoring: ScoringSettings, roster = 1): Pick<AppState, 'league' | 'scoring' | 'roster'> => ({ league: l, scoring, roster: new Array(roster).fill({ playerId: 'x' }) as AppState['roster'] });

describe('League Settings gaps: what the amber "!" is waiting for', () => {
  it('a new user: every blank field and the unconfirmed categories are named', () => {
    const s = initialState();
    const gaps = leagueSetupGaps(s);
    const ids = gaps.map((g) => g.id);
    expect(ids).toEqual(['rosterSize', 'irSlots', ...NEW_USER_LEAGUE.slots.map((_, i) => `slot:${i}:count`), 'scoring']);
    expect(gaps.find((g) => g.id === 'scoring')!.detail).toMatch(/Save to confirm/);
    expect(describeGaps(gaps)).toBe(`Roster Size, IR Slots, lineup slot counts (${DEFAULT_LEAGUE.slots.map((x) => x.label).join(', ')}), Scoring Categories (review them and press Save to confirm)`);
  });
  it('clears field by field as they are completed, and is empty when everything is complete', () => {
    let l = structuredClone(NEW_USER_LEAGUE);
    const step = () => leagueGaps(l, CONFIRMED).map((g) => g.id);
    l = { ...l, rosterSize: 20 };
    expect(step()).not.toContain('rosterSize');
    expect(step()).toContain('irSlots');
    expect(step()).toContain('slot:0:count');
    l = { ...l, irSlots: 2 };
    expect(step()).not.toContain('irSlots');
    l = { ...l, slots: l.slots.map((s, i) => (i === 0 ? { ...s, count: 2 } : s)) };
    // While no slot has a seat the blank counts are outlined (checked above); one seat is enough, a blank count is zero (2026-12-10).
    expect(step()).toEqual([]);
    // Blank counts next to entered ones stay blank (zero); a wrong number is still named.
    l = { ...l, slots: l.slots.map((s, i) => (i === 1 ? { ...s, count: -1 } : s)) };
    expect(step()).toEqual(['slot:1:count']);
  });
  it('categories: unconfirmed, none chosen, and confirmed', () => {
    const l = league();
    expect(leagueGaps(l, DEFAULT_SCORING).map((g) => g.id)).toEqual(['scoring']);
    const none = leagueGaps(l, { ...CONFIRMED, skater: [] });
    expect(none.map((g) => g.id)).toEqual(['scoring']);
    expect(none[0]!.detail).toMatch(/at least one skater/);
    expect(leagueGaps(l, CONFIRMED)).toEqual([]);
  });
  it('invalid (not just blank) values are named too', () => {
    expect(leagueGaps(league({ rosterSize: 0 }), CONFIRMED).map((g) => g.id)).toEqual(['rosterSize']);
    expect(leagueGaps(league({ irSlots: -1 }), CONFIRMED).map((g) => g.id)).toEqual(['irSlots']);
    const tooMany = leagueGaps(league({ rosterSize: 3 }), CONFIRMED);
    expect(tooMany.map((g) => g.id)).toEqual(['active-slots']);
    const noName = structuredClone(DEFAULT_LEAGUE);
    noName.slots[0]!.label = ' ';
    expect(leagueGaps(noName, CONFIRMED).map((g) => g.id)).toEqual(['slot:0:name']);
    const noPos = structuredClone(DEFAULT_LEAGUE);
    noPos.slots[1]!.accepts = [];
    expect(leagueGaps(noPos, CONFIRMED).map((g) => g.id)).toEqual(['slot:1:positions']);
  });
  it('is non-empty exactly when setupNeeds says League Settings needs input, whatever the combination', () => {
    const leagues = [league(), structuredClone(NEW_USER_LEAGUE), league({ rosterSize: NaN }), league({ irSlots: NaN }), league({ rosterSize: 2 }), league({}, (i) => (i === 0 ? NaN : 1)), league({}, () => 0)];
    const scorings: ScoringSettings[] = [DEFAULT_SCORING, CONFIRMED, { ...CONFIRMED, skater: [] }, { ...DEFAULT_SCORING, skater: [] }];
    for (const l of leagues) for (const sc of scorings) for (const roster of [0, 1]) {
      const st = state(l, sc, roster);
      expect(leagueSetupGaps(st).length > 0, JSON.stringify([l.rosterSize, l.irSlots, sc.confirmed, sc.skater.length])).toBe(setupNeeds(st).league);
    }
  });
  it('the roster is a separate need, never part of the League Settings gaps', () => {
    const st = state(league(), CONFIRMED, 0);
    expect(setupNeeds(st)).toEqual({ league: false, roster: true });
    expect(leagueSetupGaps(st)).toEqual([]);
  });

  it('the page note uses the owner wording: section names only, then how to finish', () => {
    expect(stillNeededMessage(leagueSetupGaps(initialState()))).toBe('Still needed: Roster Size, IR Slots, Daily Lineup Slots, Scoring Categories. Press save to confirm.');
    // Any slot problem reads as the section's own title, once; only the incomplete sections are named.
    expect(stillNeededMessage(leagueGaps(league({}, () => NaN), CONFIRMED))).toBe('Still needed: Daily Lineup Slots. Press save to confirm.');
    expect(stillNeededMessage(leagueGaps(league({}, () => 0), CONFIRMED))).toBe('Still needed: Daily Lineup Slots. Press save to confirm.');
    expect(stillNeededMessage(leagueGaps(league({ rosterSize: 3 }), CONFIRMED))).toBe('Still needed: Daily Lineup Slots. Press save to confirm.');
    expect(stillNeededMessage(leagueGaps(league({ rosterSize: NaN }), DEFAULT_SCORING))).toBe('Still needed: Roster Size, Scoring Categories. Press save to confirm.');
    // The words are new; the gap logic underneath is the one tested above.
    expect(stillNeededMessage(leagueSetupGaps(initialState()))).not.toMatch(/roster is separate|review them/);
  });
});
