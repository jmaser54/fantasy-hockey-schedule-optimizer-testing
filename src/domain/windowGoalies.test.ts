import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameLogFile, GameLogRow } from '../data/format.ts';
import { buildWindowedGoalies, goalieRates, windowedGoalieLine } from './windowStats.ts';

// date, opp, home, team, status, gs,w,l,otl,sv,sa,ga,toi,so
type V = [number, number, number, number, number, number, number, number, number | null];
const g = (date: string, v: V, status: 'p' | 'm' | 'u' = 'p'): GameLogRow => (status === 'p' ? [date, 'BBB', 1, 'AAA', 'p', ...v] : [date, 'BBB', 1, 'AAA', status]);
const log = (games: GameLogRow[], kind: 'S' | 'G' = 'G', nhlId = 7): GameLogFile => ({ version: 1, season: '20262027', statsFetchedAt: '', gamesThrough: '2026-11-10', nhlId, kind, games });

describe('goalieRates', () => {
  it('GAA is goals against x 3600 / seconds and SV% is saves / shots against, null without the inputs', () => {
    expect(goalieRates(7, 48, 55, 8400)).toEqual({ gaa: 3, svpct: 48 / 55 });
    expect(goalieRates(0, 0, 0, 0)).toEqual({ gaa: null, svpct: null });
    expect(goalieRates(null, null, null, null)).toEqual({ gaa: null, svpct: null });
    expect(goalieRates(2, 30, 32, 3600)).toEqual({ gaa: 2, svpct: 30 / 32 });
  });
});

describe('windowedGoalieLine', () => {
  const l = log([
    g('2026-11-01', [1, 1, 0, 0, 30, 31, 1, 3600, 0]),
    g('2026-11-03', [1, 0, 1, 0, 20, 25, 5, 3600, 0]),
    g('2026-11-05', [0, 0, 0, 0, 0, 0, 0, 0, 0], 'm'),
    g('2026-11-07', [1, 0, 0, 1, 18, 18, 0, 3600, 1]),
    g('2026-11-09', [0, 0, 0, 0, 10, 12, 2, 1200, 0]),
  ]);
  it('sums every component of the played games in an inclusive window', () => {
    const s = windowedGoalieLine(l, '2026-11-03', '2026-11-09')!;
    expect(s).toMatchObject({ gp: 3, gs: 2, w: 0, l: 1, otl: 1, so: 1, sv: 48, sa: 55, ga: 7, toi: 8400 }); // the missed game is not a game played
  });
  it('GAA and SV% come from the summed components, not an average of the per-game rates', () => {
    const s = windowedGoalieLine(l, '2026-11-03', '2026-11-09')!;
    expect(s.gaa).toBeCloseTo(3.0);
    expect(s.svpct).toBeCloseTo(48 / 55);
    // the per-game rates would average 3.67 (5.00, 0.00, 6.00) and .878 (.800, 1.000, .833)
    expect(s.gaa).not.toBeCloseTo(11 / 3, 1);
    expect(Math.abs(s.svpct! - (0.8 + 1 + 10 / 12) / 3)).toBeGreaterThan(0.004);
  });
  it('includes both ends, and a single night works', () => {
    expect(windowedGoalieLine(l, '2026-11-01', '2026-11-01')).toMatchObject({ gp: 1, w: 1, sv: 30, gaa: 1, svpct: 30 / 31 });
    expect(windowedGoalieLine(l, '2026-11-09', '2026-11-09')).toMatchObject({ gp: 1, gs: 0, so: 0, ga: 2 });
    expect(windowedGoalieLine(l, '2026-11-02', '2026-11-02')).toBeUndefined();
    expect(windowedGoalieLine(l, '2026-11-05', '2026-11-05')).toBeUndefined(); // a missed game
  });
  it('has no line without a log, with a skater’s log, or with no game in the window', () => {
    expect(windowedGoalieLine(undefined, '2026-11-01', '2026-11-09')).toBeUndefined();
    expect(windowedGoalieLine(log(l.games, 'S'), '2026-11-01', '2026-11-09')).toBeUndefined();
    expect(windowedGoalieLine(l, '2026-12-01', '2026-12-09')).toBeUndefined();
  });
  it('a component missing from a played game makes only the statistics built from it null', () => {
    const m = log([g('2026-11-01', [1, 1, 0, 0, 30, 31, 1, 3600, 1]), g('2026-11-03', [1, 0, 1, 0, 20, 25, 5, 3600, null])]);
    const s = windowedGoalieLine(m, '2026-11-01', '2026-11-03')!;
    expect(s.so).toBeNull();
    expect(s).toMatchObject({ gp: 2, w: 1, l: 1, sv: 50, ga: 6, gaa: (6 * 3600) / 7200, svpct: 50 / 56 }); // nothing else is guessed or blanked
  });
  it('a goalie with no shots or no ice time has no rates, never a divide by zero', () => {
    const z = windowedGoalieLine(log([g('2026-11-01', [0, 0, 0, 0, 0, 0, 0, 0, 0])]), '2026-11-01', '2026-11-01')!;
    expect(z).toMatchObject({ gp: 1, gaa: null, svpct: null });
  });
});

describe('buildWindowedGoalies', () => {
  it('lists goalies with games, leaves out those without, and reports ids with no log as missing', () => {
    const logs = new Map([
      [1, log([g('2026-11-01', [1, 1, 0, 0, 30, 31, 1, 3600, 0])], 'G', 1)],
      [2, log([g('2026-10-01', [1, 1, 0, 0, 30, 31, 1, 3600, 0])], 'G', 2)],
    ]);
    const r = buildWindowedGoalies([1, 2, 3], (id) => logs.get(id), '2026-11-01', '2026-11-30');
    expect(r.goalies.map((x) => x.nhlId)).toEqual([1]);
    expect(r.missing).toEqual([3]);
  });
});

// The whole season as a window must give each goalie's canonical season totals: goalie-stats.json (the NHL season report) and the Player Rater's season row, except for the
// differences the pipeline declares as pending corrections (none when the manifest lists none).
const root = new URL('../../', import.meta.url).pathname;
describe('a full-season window reconciles with the canonical goalie statistics and the Player Rater (committed data)', () => {
  const dir = `${root}public/data`;
  const have = existsSync(`${dir}/goalie-stats.json`) && existsSync(`${dir}/player-rater.json`) && existsSync(`${dir}/gamelogs/manifest.json`);
  (have ? it : it.skip)('every goalie: GP, GS, W, L, OTL, SV, SA, GA, TOI and SO equal, GAA and SV% from the same sums', () => {
    const stats = JSON.parse(readFileSync(`${dir}/goalie-stats.json`, 'utf8')) as { goalies: { nhlId: number; gamesPlayed: number; gamesStarted: number; wins: number; losses: number; otLosses: number; saves: number; shotsAgainst: number; goalsAgainst: number; timeOnIce: number; shutouts: number }[] };
    const rater = JSON.parse(readFileSync(`${dir}/player-rater.json`, 'utf8')) as { goalies: Record<string, { s?: (number | null)[] }> };
    const manifest = JSON.parse(readFileSync(`${dir}/gamelogs/manifest.json`, 'utf8')) as { reconcile?: { pending?: { nhlId: number; kind?: string }[] }; pending?: { nhlId: number; kind?: string }[] };
    const declared = new Set([...(manifest.reconcile?.pending ?? []), ...(manifest.pending ?? [])].filter((p) => p.kind === 'G').map((p) => p.nhlId));
    let compared = 0;
    for (const gs of stats.goalies) {
      const path = `${dir}/gamelogs/${gs.nhlId}.json`;
      if (!existsSync(path) || declared.has(gs.nhlId)) continue;
      const w = windowedGoalieLine(JSON.parse(readFileSync(path, 'utf8')) as GameLogFile, '0000-01-01', '9999-12-31');
      if (gs.gamesPlayed === 0) {
        expect(w).toBeUndefined();
        continue;
      }
      expect(w, String(gs.nhlId)).toBeDefined();
      expect(w, String(gs.nhlId)).toMatchObject({ gp: gs.gamesPlayed, gs: gs.gamesStarted, w: gs.wins, l: gs.losses, otl: gs.otLosses, sv: gs.saves, sa: gs.shotsAgainst, ga: gs.goalsAgainst, toi: gs.timeOnIce, so: gs.shutouts });
      // The Player Rater's season row: GP, GS, W, SV, SA, GA, TOI seconds, SO, L, OTL.
      const row = rater.goalies[`nhl-${gs.nhlId}`]?.s;
      if (row) {
        expect([w!.gp, w!.gs, w!.w, w!.sv, w!.sa, w!.ga, w!.toi, w!.so, w!.l, w!.otl]).toEqual(row);
        expect({ gaa: w!.gaa, svpct: w!.svpct }).toEqual(goalieRates(row[5] ?? null, row[3] ?? null, row[4] ?? null, row[6] ?? null));
      }
      compared++;
    }
    expect(compared).toBeGreaterThan(10);
  });
});
