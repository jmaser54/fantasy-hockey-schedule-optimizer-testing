import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PlayersFile } from './format.ts';
import { applyInjuries, HEALTHY } from '../domain/injury.ts';

const players = (JSON.parse(readFileSync(new URL('../../public/data/players.json', import.meta.url), 'utf8')) as PlayersFile).players;

/**
 * What the committed player data holds for injuries. ESPN's `players_wl` view returns no injury field, so snapshots from before the supplemental injury request (2026-12-15) carry no statuses (refresh log:
 * `ESPN fields: defaultPositionId droppable eligibleSlots firstName fullName id lastName lastNewsDate ownership proTeamId universeId`, `ESPN injury statuses: {"none":1736}`).
 * These checks hold either way: when ESPN (or a changed pipeline) supplies statuses, they must be well formed and reach the app; manual overrides still win.
 */
describe('committed player data: injury statuses', () => {
  it('any status present is an ESPN value (never ACTIVE, never empty) on a real directory player', () => {
    for (const p of players) if (p.injuryStatus !== undefined) expect(p.injuryStatus, p.id).toMatch(/^[A-Z][A-Z0-9_]*$/);
    expect(players.some((p) => p.injuryStatus === HEALTHY)).toBe(false);
  });
  it('whatever statuses the data carries reach the app unchanged, and a manual override replaces them without touching the data', () => {
    const hurt = players.filter((p) => p.injuryStatus).slice(0, 5);
    const sample = [...hurt, players.find((p) => !p.injuryStatus)!];
    const merged = applyInjuries(sample, {});
    expect(merged.map((p) => p.injuryStatus)).toEqual(sample.map((p) => p.injuryStatus));
    const victim = sample[sample.length - 1]!;
    const key = victim.nhlId !== undefined ? `nhl-${victim.nhlId}` : victim.id;
    const out = applyInjuries(sample, { [key]: 'OUT' }).find((p) => p.id === victim.id)!;
    expect(out).toMatchObject({ injuryStatus: 'OUT', injurySource: 'manual' });
    expect(victim.injuryStatus).toBeUndefined(); // the published record is unchanged
  });
});
