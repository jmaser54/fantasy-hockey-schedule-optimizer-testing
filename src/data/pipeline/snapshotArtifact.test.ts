import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildManifest, guardVerdict, MAX_ARTIFACT_AGE_MS, manifestProblems, PIPELINE_PATHS, PUSH_TRIGGER_PATTERNS, SNAPSHOT_FILES, startsRefresh } from './snapshotArtifact.ts';

const SHA = 'a'.repeat(40);
const ID = '20261201T061112Z-a3f9c2e1';
const files = (): Record<string, string> => Object.fromEntries(SNAPSHOT_FILES.map((n) => [n, `{"file":"${n}"}`]));
const now = new Date('2026-12-01T06:20:00Z');
const manifest = () => buildManifest(files(), { snapshotId: ID, codeSha: SHA, runId: '1', runAttempt: '1', now: new Date('2026-12-01T06:12:00Z') });

describe('artifact manifest and integrity', () => {
  it('an artifact built by the fetch job verifies', () => {
    expect(manifestProblems(manifest(), files(), { now, stats: { snapshotId: ID } })).toEqual([]);
  });
  it('a changed, missing or extra file is rejected', () => {
    expect(manifestProblems(manifest(), { ...files(), 'players.json': '{"x":1}' }, { now }).join()).toMatch(/players.json does not match its manifest hash/);
    const missing = files();
    delete missing['ownership.json'];
    expect(manifestProblems(manifest(), missing, { now }).join()).toMatch(/artifact holds/);
    expect(manifestProblems(manifest(), { ...files(), 'player-rater.json': '{}' }, { now }).join()).toMatch(/artifact holds/);
  });
  it('the stats file must carry the manifest\'s snapshot id', () => {
    expect(manifestProblems(manifest(), files(), { now, stats: { snapshotId: '20261201T061112Z-00000000' } }).join()).toMatch(/carries snapshot/);
  });
  it('a malformed manifest, a bad commit and a future date are rejected', () => {
    expect(manifestProblems(null, files())).toEqual(['the artifact has no manifest.']);
    expect(manifestProblems({ version: 2 }, files())).toEqual(['the manifest is malformed.']);
    expect(manifestProblems({ ...manifest(), codeSha: 'xyz' }, files(), { now }).join()).toMatch(/no valid code commit/);
    expect(manifestProblems({ ...manifest(), createdAt: '2026-12-02T00:00:00Z' }, files(), { now }).join()).toMatch(/future/);
  });
  it('an artifact older than the limit cannot be reused by a publish-only retry', () => {
    const later = new Date(Date.parse('2026-12-01T06:12:00Z') + MAX_ARTIFACT_AGE_MS + 60_000);
    expect(manifestProblems(manifest(), files(), { now: later }).join()).toMatch(/run the whole pipeline again/);
  });
});

describe('publish guards', () => {
  const base = { manifestSnapshotId: ID, artifactFetchedAt: '2026-12-01T06:11:12.554Z', published: { snapshotId: '20261201T000000Z-11111111', fetchedAt: '2026-12-01T00:00:00.000Z' }, changedPipelineFiles: [] as string[] };
  it('proceeds when the code is unchanged and the artifact is newer', () => {
    expect(guardVerdict(base).verdict).toBe('proceed');
    expect(guardVerdict({ ...base, published: undefined }).verdict).toBe('proceed');
  });
  it('is superseded when pipeline code changed; it starts its own run only if the change would not have', () => {
    const a = guardVerdict({ ...base, changedPipelineFiles: ['src/data/pipeline/stats.ts'] });
    expect(a).toMatchObject({ verdict: 'superseded', redispatch: false }); // that push started a refresh itself
    const b = guardVerdict({ ...base, changedPipelineFiles: ['package.json'] });
    expect(b).toMatchObject({ verdict: 'superseded', redispatch: true });
  });
  it('is already published when the branch holds this snapshot id', () => {
    expect(guardVerdict({ ...base, published: { snapshotId: ID, fetchedAt: '2026-12-01T06:11:12.554Z' } }).verdict).toBe('already');
  });
  it('an older or equal artifact never replaces a newer published snapshot', () => {
    expect(guardVerdict({ ...base, published: { snapshotId: 'x', fetchedAt: '2026-12-01T07:00:00.000Z' } }).verdict).toBe('stale');
    expect(guardVerdict({ ...base, published: { snapshotId: 'x', fetchedAt: base.artifactFetchedAt } }).verdict).toBe('stale');
  });
  it('code changes outrank everything else, so a stale-and-changed artifact is superseded', () => {
    expect(guardVerdict({ ...base, published: { snapshotId: ID }, changedPipelineFiles: ['scripts/refresh-data.ts'] }).verdict).toBe('superseded');
  });
});

describe('trigger paths', () => {
  it('startsRefresh matches the push filter', () => {
    for (const f of ['src/data/pipeline/stats.ts', 'src/data/snapshot.ts', 'src/data/validate.ts', 'scripts/refresh-data.ts', 'scripts/refresh-insights.ts', 'scripts/snapshot-guards.ts', '.github/workflows/refresh-data.yml']) expect(startsRefresh(f), f).toBe(true);
    for (const f of ['src/data/evaluatorData.ts', 'src/data/evaluatorData.test.ts', 'src/ui/Evaluator.tsx', 'src/domain/playerRater.ts', 'package.json', 'scripts/smoke-test.mjs', 'docs/PROJECT_SOURCE_OF_TRUTH.md']) expect(startsRefresh(f), f).toBe(false);
  });
  it('the workflow\'s push paths are exactly PUSH_TRIGGER_PATTERNS, and every pattern is inside the guarded pipeline paths', () => {
    const yml = readFileSync('.github/workflows/refresh-data.yml', 'utf8');
    const block = /push:\s*\n(?:\s*#.*\n)*\s*paths:\s*\n((?:\s*- .+\n)+)/.exec(yml);
    expect(block, 'push.paths in refresh-data.yml').toBeTruthy();
    const paths = block![1]!.split('\n').map((l) => l.replace(/^\s*- /, '').replace(/^['"]|['"]$/g, '').trim()).filter(Boolean);
    expect(paths).toEqual([...PUSH_TRIGGER_PATTERNS]);
    for (const p of PUSH_TRIGGER_PATTERNS) expect(PIPELINE_PATHS.some((g) => p === g || p.startsWith(`${g}/`)), p).toBe(true);
  });
});
