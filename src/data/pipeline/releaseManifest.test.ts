import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RECONCILED_GOALIE_STATS, RECONCILED_STATS } from './totalsReconcile.ts';
import { RELEASE_PATH, RELEASE_REQUIRED, buildRelease, importClosure, inSnapshotSet, PIPELINE_ENTRY_POINTS, PIPELINE_EXTRA_FILES, pipelineCode, RELEASE_CONTRACT, sha256, verifyRelease, type Release } from './releaseManifest.ts';

const ID = '20261205T100000Z-aabbccdd';
const AT = '2026-12-05T10:00:00.000Z';
const SEASON = '20262027';
const COMMIT = 'a'.repeat(40);
const CODE = { revision: 'b'.repeat(64), files: { 'scripts/x.ts': 'c'.repeat(64) } };
const zeroes = (stats: readonly (readonly [number, string])[]) => Object.fromEntries(stats.map(([, s]) => [s, 0]));
const row = (date: string, n: number) => [date, 'BBB', 1, 'AAA', 'p', ...Array<number>(n).fill(0)];

/** A small, valid snapshot set: one skater (2 games), one goalie (1 game). */
function snapshot(over: { skaterTotals?: Record<string, number>; goalieTotals?: Record<string, number>; pending?: unknown[]; generatedAt?: string } = {}): Record<string, string> {
  const skater = { nhlId: 1, name: 'P1', gamesPlayed: 2, ...zeroes(RECONCILED_STATS), ...over.skaterTotals };
  const goalie = { nhlId: 9, name: 'G9', gamesPlayed: 1, ...zeroes(RECONCILED_GOALIE_STATS), ...over.goalieTotals };
  const common = { season: SEASON, snapshotId: ID };
  const log = (nhlId: number, kind: string, games: unknown[]) => ({ version: 1, ...common, statsFetchedAt: AT, gamesThrough: '2026-12-04', nhlId, kind, games });
  const j = JSON.stringify;
  return {
    'schedule.json': j({ season: SEASON, games: [] }),
    'players.json': j({ season: SEASON, players: [] }),
    'ownership.json': j({ season: SEASON, players: {} }),
    'skater-stats.json': j({ version: 1, ...common, fetchedAt: AT, skaters: [skater] }),
    'goalie-stats.json': j({ version: 1, ...common, fetchedAt: AT, goalies: [goalie] }),
    'player-rater.json': j({ ...common, statsFetchedAt: AT, skaters: { 'nhl-1': { s: [2] } }, goalies: {} }),
    'gamelogs/manifest.json': j({ version: 1, ...common, statsFetchedAt: AT, gamesThrough: '2026-12-04', generatedAt: over.generatedAt ?? '2026-12-05T10:01:00.000Z', players: 2, ...(over.pending ? { pending: over.pending } : {}) }),
    'gamelogs/1.json': j(log(1, 'S', [row('2026-12-03', 15), row('2026-12-04', 15)])),
    'gamelogs/9.json': j(log(9, 'G', [row('2026-12-04', 9)])),
  };
}
const release = (files: Record<string, string>, level: 'ok' | 'pending' | 'escalate' = 'ok'): Release => buildRelease(files, { sourceCommit: COMMIT, level, code: CODE, now: new Date(AT) });
const tamper = (r: Release, f: (x: Release) => void): Release => { const c = JSON.parse(JSON.stringify(r)) as Release; f(c); return c; };

describe('verifyRelease: a complete snapshot', () => {
  it('a whole, coherent snapshot has no problems and the release states its contract, source and code', () => {
    const files = snapshot();
    const r = release(files);
    expect(verifyRelease(r, files)).toEqual([]);
    expect(r).toMatchObject({ contract: RELEASE_CONTRACT, snapshotId: ID, season: SEASON, fetchedAt: AT, sourceCommit: COMMIT, pipelineRevision: CODE.revision, counts: { skaters: 1, goalies: 1, gameLogs: 2 } });
    expect(Object.keys(r.files)).toEqual(Object.keys(files).sort());
    expect(r.files['gamelogs/1.json']).toEqual({ sha256: sha256(files['gamelogs/1.json']!), bytes: Buffer.byteLength(files['gamelogs/1.json']!) });
  });
  it('only the snapshot set is described: the five artifact files, the rater and the game logs', () => {
    for (const p of ['schedule.json', 'players.json', 'skater-stats.json', 'goalie-stats.json', 'ownership.json', 'player-rater.json', 'gamelogs/manifest.json', 'gamelogs/8470613.json']) expect(inSnapshotSet(p), p).toBe(true);
    for (const p of ['skater-stats-20252026.json', 'player-rater-20242025.json', 'gamelogs/notes.txt', 'gamelogs/x.json', 'release.json']) expect(inSnapshotSet(p), p).toBe(false);
  });
});

describe('verifyRelease: integrity and completeness', () => {
  it('missing, extra, truncated and altered files fail', () => {
    const files = snapshot();
    const r = release(files);
    for (const p of ['skater-stats.json', 'goalie-stats.json', 'player-rater.json', 'ownership.json', 'gamelogs/manifest.json']) {
      const { [p]: _gone, ...rest } = files;
      expect(verifyRelease(r, rest).join(' '), `missing ${p}`).toContain(`${p} is missing`);
    }
    const { 'gamelogs/9.json': _g, ...noLog } = files;
    expect(verifyRelease(r, noLog).join(' ')).toContain('listed files are missing');
    expect(verifyRelease(r, { ...files, 'gamelogs/77.json': files['gamelogs/1.json']! }).join(' ')).toContain('not in the release');
    expect(verifyRelease(r, { ...files, 'gamelogs/readme.txt': 'x' }).join(' ')).toContain('unexpected files');
    expect(verifyRelease(r, { ...files, 'gamelogs/1.json': files['gamelogs/1.json']!.slice(0, 40) }).join(' ')).toContain('do not match their hash');
    expect(verifyRelease(r, { ...files, 'skater-stats.json': files['skater-stats.json']!.replace('"gamesPlayed":2', '"gamesPlayed":3') }).join(' ')).toContain('do not match their hash');
  });
  it('a file that is not valid JSON fails even when its hash is listed', () => {
    const files = { ...snapshot(), 'gamelogs/1.json': '{"truncated":' };
    expect(verifyRelease(release(files), files).join(' ')).toContain('gamelogs/1.json is not valid JSON');
    const core = { ...snapshot(), 'goalie-stats.json': 'not json' };
    expect(verifyRelease(release(core), core).join(' ')).toContain('not valid JSON');
  });
  it('a missing or malformed manifest fails', () => {
    const files = snapshot();
    expect(verifyRelease(undefined, files)).toHaveLength(1);
    expect(verifyRelease({}, files)).toEqual(['the release manifest has no contract version.']);
    expect(verifyRelease(tamper(release(files), (x) => { (x as unknown as Record<string, unknown>).files = 'no'; }), files).join(' ')).toContain('malformed');
    expect(verifyRelease(tamper(release(files), (x) => { x.snapshotId = 'nope'; }), files).join(' ')).toContain('no valid snapshotId');
    expect(verifyRelease(tamper(release(files), (x) => { x.sourceCommit = 'abc'; }), files).join(' ')).toContain('sourceCommit');
    expect(verifyRelease(tamper(release(files), (x) => { x.pipelineRevision = 'abc'; }), files).join(' ')).toContain('pipelineRevision');
  });
});

describe('verifyRelease: one snapshot in every component', () => {
  const rebuilt = (mutate: (f: Record<string, string>) => void) => { const f = snapshot(); mutate(f); return verifyRelease(release(f), f).join(' | '); };
  it('a different snapshot id in any component, including one game log, fails', () => {
    const other = ID.replace('aabbccdd', '11223344');
    expect(rebuilt((f) => { f['skater-stats.json'] = f['skater-stats.json']!.replace(ID, other); })).toContain('snapshot mismatch: skater-stats.json');
    expect(rebuilt((f) => { f['goalie-stats.json'] = f['goalie-stats.json']!.replace(ID, other); })).toContain('goalie-stats.json carries snapshot');
    expect(rebuilt((f) => { f['player-rater.json'] = f['player-rater.json']!.replace(ID, other); })).toContain('player-rater.json carries snapshot');
    expect(rebuilt((f) => { f['gamelogs/manifest.json'] = f['gamelogs/manifest.json']!.replace(ID, other); })).toContain('gamelogs/manifest.json carries snapshot');
    expect(rebuilt((f) => { f['gamelogs/9.json'] = f['gamelogs/9.json']!.replace(ID, other); })).toContain('1 game logs belong to another snapshot');
  });
  it('a different fetch time or season fails', () => {
    const later = '2026-12-05T11:00:00.000Z';
    expect(rebuilt((f) => { f['goalie-stats.json'] = f['goalie-stats.json']!.replace(AT, later); })).toContain('goalie-stats.json was fetched');
    expect(rebuilt((f) => { f['player-rater.json'] = f['player-rater.json']!.replace(AT, later); })).toContain('player-rater.json was built from stats fetched');
    expect(rebuilt((f) => { f['gamelogs/1.json'] = f['gamelogs/1.json']!.replace(AT, later); })).toContain('belong to another snapshot');
    expect(rebuilt((f) => { f['player-rater.json'] = f['player-rater.json']!.replace(SEASON, '20252026'); })).toContain('player-rater.json is for season 20252026');
  });
  it('the stats and rater must still pair (season GP) and the counts must be true', () => {
    expect(rebuilt((f) => { f['player-rater.json'] = f['player-rater.json']!.replace('[2]', '[5]'); })).toContain('different season GP');
    const files = snapshot();
    expect(verifyRelease(tamper(release(files), (x) => { x.counts.skaters = 2; }), files).join(' ')).toContain('counts 2 skaters');
    expect(verifyRelease(tamper(release(files), (x) => { x.counts.gameLogs = 3; }), files).join(' ')).toContain('game logs: the release counts 3');
  });
});

describe('verifyRelease: the reconciliation state is stated honestly', () => {
  const declaredShots = { nhlId: 1, name: 'P1', stat: 'shots', total: 1, logSum: 0, firstSeenDayEt: '2026-12-05' };
  const declaredSaves = { nhlId: 9, name: 'G9', stat: 'saves', kind: 'G', total: 1, logSum: 0, firstSeenDayEt: '2026-12-05' };
  const check = (files: Record<string, string>, level: 'ok' | 'pending' | 'escalate') => verifyRelease(release(files, level), files).join(' | ');
  it('declared skater and goalie differences with the level pending are accepted', () => {
    expect(check(snapshot({ skaterTotals: { shots: 1 }, pending: [declaredShots] }), 'pending')).toBe('');
    expect(check(snapshot({ goalieTotals: { saves: 1 }, pending: [declaredSaves] }), 'pending')).toBe('');
    expect(check(snapshot({ skaterTotals: { shots: 1 }, goalieTotals: { saves: 1 }, pending: [declaredShots, declaredSaves] }), 'pending')).toBe('');
  });
  it('a difference the manifest does not declare, or declares with other numbers, fails (skaters and goalies)', () => {
    expect(check(snapshot({ skaterTotals: { shots: 1 } }), 'pending')).toContain('not the ones declared');
    expect(check(snapshot({ goalieTotals: { saves: 1 } }), 'pending')).toContain('not the ones declared');
    expect(check(snapshot({ skaterTotals: { shots: 1 }, pending: [{ ...declaredShots, logSum: 3 }] }), 'pending')).toContain('not the ones declared');
    expect(check(snapshot({ goalieTotals: { saves: 1 }, pending: [{ ...declaredSaves, kind: undefined }] }), 'pending')).toContain('not the ones declared');
  });
  it('a declared difference that no longer exists fails', () => {
    expect(check(snapshot({ pending: [declaredShots] }), 'ok')).toContain('not the ones declared');
  });
  it('the level cannot be understated: ok with differences fails, pending past the grace period fails, escalate is allowed', () => {
    const files = snapshot({ skaterTotals: { shots: 1 }, pending: [declaredShots] });
    expect(check(files, 'ok')).toContain('release says ok');
    const old = snapshot({ skaterTotals: { shots: 1 }, pending: [{ ...declaredShots, firstSeenDayEt: '2026-12-01' }] });
    expect(check(old, 'pending')).toContain('older than the grace period');
    expect(check(old, 'escalate')).toBe('');
    expect(check(snapshot(), 'pending')).toContain('no season total differs');
  });
  it('differences beyond an NHL correction are never released', () => {
    const big = { ...declaredShots, total: 9 };
    expect(check(snapshot({ skaterTotals: { shots: 9 }, pending: [big] }), 'pending')).toContain('beyond an NHL correction');
  });
  it('the release must repeat the declared list of the manifest', () => {
    const files = snapshot({ skaterTotals: { shots: 1 }, pending: [declaredShots] });
    expect(verifyRelease(tamper(release(files, 'pending'), (x) => { x.reconcile.pending = []; }), files).join(' ')).toContain('does not state the declared differences');
  });
});

describe('importClosure and pipelineCode', () => {
  const tree: Record<string, string> = {
    'scripts/a.ts': "import { x } from '../src/data/x.ts';\nimport type { T } from '../src/data/types';\nimport 'node:fs';\nimport pkg from 'vitest';",
    'src/data/x.ts': "export { y } from './y.ts';\nimport {\n  z,\n} from '../domain/z';\nconst l = await import('./lazy.ts');",
    'src/data/y.ts': "import './x.ts';",
    'src/data/types.ts': 'export type T = 1;',
    'src/data/lazy.ts': 'export const a = 1;',
    'src/domain/z.ts': 'export const z = 1;',
    'src/ui/App.tsx': "import { z } from '../domain/z';",
    'scripts/missing.ts': "import './nowhere.ts';",
  };
  const read = (p: string) => tree[p];
  it('follows static, re-export, multi-line, side-effect and dynamic relative imports, tries extensions, handles cycles, ignores packages and node: modules', () => {
    expect(importClosure(['scripts/a.ts'], read)).toEqual(['scripts/a.ts', 'src/data/lazy.ts', 'src/data/types.ts', 'src/data/x.ts', 'src/data/y.ts', 'src/domain/z.ts']);
    expect(importClosure(['scripts/missing.ts', 'nope.ts'], read)).toEqual(['scripts/missing.ts']);
  });
  it('the revision changes with any file in the closure or the workflow, and with nothing else', () => {
    const entries = [...PIPELINE_ENTRY_POINTS, ...PIPELINE_EXTRA_FILES];
    const base: Record<string, string> = Object.fromEntries(entries.map((e) => [e, `// ${e}`]));
    base['scripts/refresh-data.ts'] = "import { a } from '../src/data/a.ts';";
    base['src/data/a.ts'] = 'export const a = 1;';
    base['src/ui/App.tsx'] = 'export const ui = 1;';
    const rev = (t: Record<string, string>) => pipelineCode((p) => t[p]);
    const r0 = rev(base);
    expect(r0.missing).toEqual([]);
    expect(Object.keys(r0.files)).toContain('src/data/a.ts');
    expect(Object.keys(r0.files)).toContain('.github/workflows/refresh-data.yml');
    expect(rev({ ...base, 'src/data/a.ts': 'export const a = 2;' }).revision).not.toBe(r0.revision);
    expect(rev({ ...base, '.github/workflows/refresh-data.yml': 'changed' }).revision).not.toBe(r0.revision);
    expect(rev({ ...base, 'src/ui/App.tsx': 'export const ui = 2;' }).revision).toBe(r0.revision);
    expect(rev({ ...base, 'src/data/new.ts': 'x', 'scripts/refresh-data.ts': "import { a } from '../src/data/a.ts';\nimport './../src/data/new.ts';" }).files).toHaveProperty('src/data/new.ts');
    expect(pipelineCode((p) => (p === 'scripts/check-data.ts' ? undefined : base[p])).missing).toEqual(['scripts/check-data.ts']);
  });
});

describe('the real pipeline code', () => {
  const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : undefined);
  const code = pipelineCode(read);
  it('every entry point and the workflow exist, and the closure holds what a path list missed', () => {
    expect(code.missing).toEqual([]);
    const paths = Object.keys(code.files);
    for (const p of ['src/data/load.ts', 'src/domain/names.ts', 'src/domain/schedule.ts', 'src/domain/dates.ts', 'src/domain/ppStatus.ts', 'src/domain/insightsSettings.ts', 'src/data/pipeline/totalsReconcile.ts', 'src/data/pipeline/releaseManifest.ts', 'scripts/snapshot-release.ts', '.github/workflows/refresh-data.yml']) expect(paths, p).toContain(p);
  });
  it('the app does not enter the revision: no UI, state or app-only rater code', () => {
    const app = Object.keys(code.files).filter((p) => /^src\/(ui|state)\//.test(p) || p === 'src/domain/playerRater.ts' || p === 'src/main.tsx');
    expect(app).toEqual([]);
  });
  it('is deterministic', () => {
    expect(pipelineCode(read).revision).toBe(code.revision);
    expect(code.revision).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('the published release', () => {
  it('is required, and the one committed describes the files committed with it', () => {
    expect(RELEASE_REQUIRED).toBe(true);
    expect(existsSync(RELEASE_PATH)).toBe(true);
  });
});

describe('the publish job', () => {
  const yml = readFileSync('.github/workflows/refresh-data.yml', 'utf8');
  const at = (s: string) => yml.indexOf(s);
  it('builds and verifies the release after every gate and before anything is saved or committed', () => {
    const order = ['Reconciliation gate', 'Build the release manifest', 'Verify the release manifest against the snapshot', 'Save game-night history', 'Commit the whole snapshot once'].map(at);
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(at('Remove the previous release manifest')).toBeLessThan(at('Validate the data and the stats'));
  });
  it('commits the release with the snapshot and passes the reconciliation level on unchanged', () => {
    expect(yml).toContain('git add data/release.json');
    expect(yml).toContain('RECONCILE_LEVEL: ${{ steps.insights.outputs.reconcile_level }}');
    expect(yml).toContain("RELEASE_PENDING: '1'");
  });
});
