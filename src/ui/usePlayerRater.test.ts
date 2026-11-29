import { describe, expect, it } from 'vitest';
import { raterNotes } from './usePlayerRater.ts';

describe('raterNotes', () => {
  it('says which categories the ratings leave out, never silently', () => {
    expect(raterNotes(undefined)).toEqual([]);
    expect(raterNotes({ byId: new Map(), unavailable: {} })).toEqual([]);
    expect(raterNotes({ byId: new Map(), unavailable: { d7: ['fow'], d15: ['fow'], d30: ['fow'] } })).toEqual(['PR7, PR15 and PR30 leave out FOW for now (not in the recent game data yet).']);
    expect(raterNotes({ byId: new Map(), unavailable: { s: ['so'] } })).toEqual(['PR leaves out SO for now (no season data yet).']);
  });
});
