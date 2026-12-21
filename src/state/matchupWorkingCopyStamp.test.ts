import { describe, expect, it } from 'vitest';
import { easternToday } from '../domain/dates.ts';
import { entriesOn } from '../domain/rosterTimeline.ts';
import { emptyTxLog } from '../domain/txLog.ts';
import { myWorkingCopy, rosterStamp } from './matchupState.ts';

describe('the My Team working copy stamp', () => {
  it('is the stamp of today’s roster, so Sync from My Team goes away once a dropped player is synced', () => {
    const roster = [{ playerId: 'a', onIr: false }, { playerId: 'b', onIr: false }];
    const events = [{ playerId: 'b', date: '2000-01-01', status: 'out' as const, id: 'e1', txId: 't1' }];
    const copy = myWorkingCopy({ roster, events, txLog: emptyTxLog() });
    expect(copy.stamp).toBe(rosterStamp(entriesOn(roster, events, easternToday())));
    expect(copy.stamp).not.toBe(rosterStamp(roster));
  });
});
