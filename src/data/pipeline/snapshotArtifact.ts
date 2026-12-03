/**
 * The hand-over between the refresh workflow's fetch job and its publish job (2026-12-01; .github/workflows/refresh-data.yml, docs §K):
 * the artifact's manifest, its integrity check, and the guards the publish job applies against the current branch before it may commit.
 * Pure functions; the CLIs are scripts/snapshot-manifest.ts and scripts/snapshot-guards.ts.
 */
import { createHash } from 'node:crypto';

/** The only files a snapshot artifact may hold, and the only files the publish job copies into public/data. */
export const SNAPSHOT_FILES = ['schedule.json', 'players.json', 'skater-stats.json', 'goalie-stats.json', 'ownership.json'] as const;
/** A publish-only retry may reuse an artifact only this long; after that the whole pipeline must run again (fresh fetch). */
export const MAX_ARTIFACT_AGE_MS = 60 * 60 * 1000;

/**
 * Where a change after the fetch job's commit means the data was produced by different code than the publish job would run: the pipeline's own code,
 * its dependencies and the workflow. Everything else (UI, state, docs) cannot change what the pipeline generates.
 */
export const PIPELINE_PATHS = ['src/data', 'src/domain', 'scripts/refresh-*.ts', 'scripts/snapshot-*.ts', 'scripts/check-data.ts', 'package.json', 'package-lock.json', '.github/workflows/refresh-data.yml'] as const;
/** What starts a refresh when pushed (the `on.push.paths` of refresh-data.yml; a test keeps the two in step). Narrower than PIPELINE_PATHS on purpose. */
export const PUSH_TRIGGER_PATTERNS = ['src/data/pipeline/**', 'src/data/snapshot.ts', 'src/data/validate.ts', 'src/data/format.ts', 'scripts/refresh-*.ts', 'scripts/snapshot-*.ts', '.github/workflows/refresh-data.yml'] as const;

const globToRegExp = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`);
const PUSH_RES = PUSH_TRIGGER_PATTERNS.map(globToRegExp);
/** True when pushing this file starts a refresh run by itself. */
export const startsRefresh = (file: string): boolean => PUSH_RES.some((r) => r.test(file));

export interface Manifest {
  version: 1;
  snapshotId: string;
  /** The commit the fetch job ran on; the publish job refuses if pipeline code has changed since. */
  codeSha: string;
  runId: string;
  runAttempt: string;
  createdAt: string;
  files: Record<string, { sha256: string; bytes: number }>;
}

export const sha256 = (text: string | Uint8Array): string => createHash('sha256').update(text).digest('hex');

export function buildManifest(files: Record<string, string>, meta: { snapshotId: string; codeSha: string; runId: string; runAttempt: string; now?: Date }): Manifest {
  return {
    version: 1,
    snapshotId: meta.snapshotId,
    codeSha: meta.codeSha,
    runId: meta.runId,
    runAttempt: meta.runAttempt,
    createdAt: (meta.now ?? new Date()).toISOString(),
    files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, { sha256: sha256(text), bytes: Buffer.byteLength(text) }])),
  };
}

/** Integrity problems (empty = the artifact is exactly what the fetch job built, complete and recent enough). Anything here is a hard failure. */
export function manifestProblems(manifest: unknown, files: Record<string, string>, opts: { now?: Date; maxAgeMs?: number; stats?: { snapshotId?: string; fetchedAt?: string } } = {}): string[] {
  const out: string[] = [];
  if (typeof manifest !== 'object' || manifest === null) return ['the artifact has no manifest.'];
  const m = manifest as Partial<Manifest>;
  if (m.version !== 1 || typeof m.snapshotId !== 'string' || typeof m.codeSha !== 'string' || typeof m.createdAt !== 'string' || typeof m.files !== 'object' || m.files === null) return ['the manifest is malformed.'];
  const expected = [...SNAPSHOT_FILES].sort().join();
  if (Object.keys(m.files).sort().join() !== expected) out.push(`the manifest lists ${Object.keys(m.files).sort().join(', ')}; expected ${expected}.`);
  if (Object.keys(files).sort().join() !== expected) out.push(`the artifact holds ${Object.keys(files).sort().join(', ')}; expected ${expected}.`);
  for (const name of SNAPSHOT_FILES) {
    const have = files[name];
    const want = m.files[name];
    if (have === undefined || !want) continue;
    if (sha256(have) !== want.sha256 || Buffer.byteLength(have) !== want.bytes) out.push(`${name} does not match its manifest hash.`);
  }
  if (!/^[0-9a-f]{40}$/.test(m.codeSha)) out.push('the manifest has no valid code commit.');
  const age = (opts.now ?? new Date()).getTime() - Date.parse(m.createdAt);
  if (!(age >= -60_000)) out.push('the manifest is dated in the future.');
  else if (age > (opts.maxAgeMs ?? MAX_ARTIFACT_AGE_MS)) out.push(`the artifact is ${Math.round(age / 60_000)} minutes old (limit ${Math.round((opts.maxAgeMs ?? MAX_ARTIFACT_AGE_MS) / 60_000)}): run the whole pipeline again for a fresh fetch.`);
  if (opts.stats && opts.stats.snapshotId !== m.snapshotId) out.push(`skater-stats.json carries snapshot ${String(opts.stats.snapshotId)}, the manifest ${m.snapshotId}.`);
  return out;
}

export type Verdict = 'proceed' | 'superseded' | 'already' | 'stale';
export interface GuardInput {
  manifestSnapshotId: string;
  artifactFetchedAt: string;
  /** The stats file currently on the branch (undefined: none yet). */
  published?: { snapshotId?: string; fetchedAt?: string };
  /** Files changed under PIPELINE_PATHS between the fetch job's commit and the branch head. */
  changedPipelineFiles: readonly string[];
}
export interface GuardResult {
  verdict: Verdict;
  reason: string;
  /** Superseded by a change that does not start a refresh run by itself: the publish job must start one. */
  redispatch: boolean;
}

/** The guards, in order: pipeline code unchanged, not already published, strictly newer than what is published. Nothing publishes unless all hold. */
export function guardVerdict(i: GuardInput): GuardResult {
  if (i.changedPipelineFiles.length) {
    return { verdict: 'superseded', reason: `pipeline code changed since the fetch (${i.changedPipelineFiles.slice(0, 5).join(', ')}); this snapshot is not published`, redispatch: i.changedPipelineFiles.some((f) => !startsRefresh(f)) };
  }
  if (i.published?.snapshotId === i.manifestSnapshotId) return { verdict: 'already', reason: `snapshot ${i.manifestSnapshotId} is already published`, redispatch: false };
  const pub = i.published?.fetchedAt ? Date.parse(i.published.fetchedAt) : NaN;
  if (Number.isFinite(pub) && !(Date.parse(i.artifactFetchedAt) > pub)) return { verdict: 'stale', reason: `the artifact (fetched ${i.artifactFetchedAt}) is not newer than the published stats (${i.published?.fetchedAt}); an older snapshot never replaces a newer one`, redispatch: false };
  return { verdict: 'proceed', reason: 'all guards hold', redispatch: false };
}
