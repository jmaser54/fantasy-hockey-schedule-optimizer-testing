import { describe, expect, it } from 'vitest';
import type { LeagueRatings } from '../domain/playerRater.ts';
import { raterNotes } from './usePlayerRater.ts';

const none = { skaters: 0, goalies: 0, maxGp: 0 };
const ratings = (unavailable: LeagueRatings['unavailable']): LeagueRatings => ({ byId: new Map(), unavailable, periods: { s: none, d30: none, d15: none, d7: none } });

describe('raterNotes', () => {
  it('says which categories the ratings leave out, never silently', () => {
    expect(raterNotes(undefined)).toEqual([]);
    expect(raterNotes(ratings({}))).toEqual([]);
    expect(raterNotes(ratings({ d7: ['fow'], d15: ['fow'], d30: ['fow'] }))).toEqual(['PR7, PR15 and PR30 leave out FOW for now (not in the recent game data yet).']);
    expect(raterNotes(ratings({ s: ['so'] }))).toEqual(['PR leaves out SO for now (no season data yet).']);
  });
});
