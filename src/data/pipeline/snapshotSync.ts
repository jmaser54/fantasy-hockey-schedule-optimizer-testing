/**
 * The snapshot consumer (2026-12-05; docs/PROJECT_SOURCE_OF_TRUTH.md §K "Release manifest and Live consumption", Phase 2). It takes a checkout of Testing's data
 * (a directory holding `data/release.json` and `public/data/`) and brings a destination checkout (Live, later) to that snapshot, or leaves the destination
 * completely unchanged and says why. Testing never runs it; it is authored and tested here and copied to Live at promotion.
 *
 * Order, and what can never be bypassed:
 *   1. read the source into memory; 2. HARD checks (never overridable, not even by a pin): supported contract, the destination's season, file integrity and
 *      completeness, one snapshot id everywhere, the stats / rater pair, honest reconciliation state, reconciliation level ok or pending only, the approved
 *      pipeline revision, a date that is not in the future; 3. POLICY checks that a pin (LIVE_DATA_PIN) overrides, and only these: at most 36 hours old, and
 *      strictly newer than the destination's current snapshot; 4. stage the WHOLE snapshot in a temporary directory (the destination's historical files and
 *      derived data around the new set) and run the destination's own check-data on it; 5. only then apply, in one journalled transaction that verifies what it
 *      wrote and rolls everything back on any failure.
 * Only the snapshot set can be written (public/data's six files and gamelogs/, plus data/release.json); nothing else in the destination (index.html and its
 * analytics tag, historical season files, workflows, source) is ever touched. No network access: fetching the source is the workflow's job.
 */
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { inSnapshotSet, RELEASE_CONTRACT, RELEASE_FIXED_FILES, verifyRelease, type Release } from './releaseManifest.ts';

export const MAX_AGE_HOURS = 36;
export const STALE_AFTER_HOURS = 48;

/** The only paths (relative to the destination root) a sync may write: the six data files, the game log directory, and the release manifest. */
export const ALLOWED_TARGETS = [
  ...RELEASE_FIXED_FILES.filter((p) => !p.startsWith('gamelogs/')).map((p) => `public/data/${p}`),
  'public/data/gamelogs',
  'data/release.json',
] as const;
export function assertAllowedTarget(rel: string): void {
  if (!(ALLOWED_TARGETS as readonly string[]).includes(rel) || posix.normalize(rel) !== rel) throw new Error(`refusing to write ${rel}: not part of the snapshot set`);
}

export interface SyncPolicy {
  /** The destination's season (its schedule.json). */
  season: string;
  /** The pipeline revision the owner approved (APPROVED_PIPELINE_REVISION); without one nothing is accepted. */
  approvedRevision?: string;
  /** LIVE_DATA_PIN is set: only the freshness limit and the newer-than-current requirement are skipped. */
  pinned: boolean;
  now?: Date;
  maxAgeHours?: number;
  supportedContracts?: readonly number[];
}
export interface CurrentSnapshot { snapshotId?: string; fetchedAt?: string }

const isoMs = (s: unknown) => (typeof s === 'string' ? Date.parse(s) : NaN);

/**
 * The policy a release must satisfy before its files are even looked at again. Returns `hard` (can never be overridden) and `soft` (overridden by a pin).
 * Pure.
 */
export function policyProblems(release: Release, current: CurrentSnapshot | undefined, policy: SyncPolicy): { hard: string[]; soft: string[] } {
  const hard: string[] = [];
  const soft: string[] = [];
  const now = (policy.now ?? new Date()).getTime();
  if (!(policy.supportedContracts ?? [RELEASE_CONTRACT]).includes(release.contract)) hard.push(`unsupported data contract ${String(release.contract)} (this destination supports ${(policy.supportedContracts ?? [RELEASE_CONTRACT]).join(', ')}).`);
  if (release.season !== policy.season) hard.push(`the snapshot is for season ${String(release.season)}, the destination serves ${policy.season}.`);
  if (release.reconcile?.level !== 'ok' && release.reconcile?.level !== 'pending') hard.push(`reconciliation level ${String(release.reconcile?.level)}: only ok or pending snapshots are accepted${release.reconcile?.level === 'escalate' ? ' (an NHL correction has outlasted its grace period; the last known-good snapshot is kept)' : ''}.`);
  if (!policy.approvedRevision) hard.push('APPROVED_PIPELINE_REVISION is not set: no pipeline revision is approved.');
  else if (release.pipelineRevision !== policy.approvedRevision) hard.push(`pipeline revision ${String(release.pipelineRevision)} is not the approved one (${policy.approvedRevision}); awaiting approval.`);
  const fetched = isoMs(release.fetchedAt);
  if (!(fetched <= now + 60_000)) hard.push(`the snapshot is dated in the future (${String(release.fetchedAt)}).`);
  if (!policy.pinned) {
    const ageH = (now - fetched) / 3_600_000;
    if (ageH > (policy.maxAgeHours ?? MAX_AGE_HOURS)) soft.push(`the snapshot is ${Math.round(ageH)} hours old (limit ${policy.maxAgeHours ?? MAX_AGE_HOURS}).`);
    const cur = isoMs(current?.fetchedAt);
    if (Number.isFinite(cur) && !(fetched > cur)) soft.push(`the snapshot (fetched ${String(release.fetchedAt)}) is not newer than the current one (${current?.fetchedAt}).`);
  }
  return { hard, soft };
}

/** Whether the destination's current snapshot is older than the failure limit (48 hours): the sync run is then reported as failed. */
export function currentIsStale(current: CurrentSnapshot | undefined, now: Date = new Date(), limitHours = STALE_AFTER_HOURS): boolean {
  const t = isoMs(current?.fetchedAt);
  return !Number.isFinite(t) || (now.getTime() - t) / 3_600_000 > limitHours;
}

export async function currentSnapshot(destDir: string): Promise<CurrentSnapshot | undefined> {
  try {
    const s = JSON.parse(await readFile(join(destDir, 'public/data/skater-stats.json'), 'utf8')) as { snapshotId?: string; fetchedAt?: string };
    return { snapshotId: s.snapshotId, fetchedAt: s.fetchedAt };
  } catch {
    return undefined;
  }
}

/** The source as the verifier needs it. Symlinks and anything that is not a regular file are refused, not followed. */
async function readSource(sourceDir: string): Promise<{ release: unknown; files: Record<string, string>; problems: string[] }> {
  const problems: string[] = [];
  const text = async (p: string): Promise<string | undefined> => {
    try {
      const st = await lstat(p);
      if (!st.isFile()) { problems.push(`${p} is not a regular file.`); return undefined; }
      return await readFile(p, 'utf8');
    } catch {
      return undefined;
    }
  };
  const relText = await text(join(sourceDir, 'data/release.json'));
  let release: unknown;
  if (relText === undefined) problems.push('data/release.json is missing in the source.');
  else {
    try {
      release = JSON.parse(relText);
    } catch {
      problems.push('data/release.json is not valid JSON.');
    }
  }
  const files: Record<string, string> = {};
  for (const p of RELEASE_FIXED_FILES) {
    const t = await text(join(sourceDir, 'public/data', p));
    if (t !== undefined) files[p] = t;
  }
  try {
    for (const f of await readdir(join(sourceDir, 'public/data/gamelogs'))) {
      if (f === 'manifest.json') continue;
      const t = await text(join(sourceDir, 'public/data/gamelogs', f));
      files[`gamelogs/${f}`] = t ?? '';
    }
  } catch {
    problems.push('public/data/gamelogs is missing in the source.');
  }
  return { release, files, problems };
}

export interface FsOps {
  rename: typeof rename;
  rm: typeof rm;
  cp: typeof cp;
  mkdir: typeof mkdir;
}
const realOps: FsOps = { rename, rm, cp, mkdir };

const exists = (p: string) => existsSync(p);

/**
 * One journalled transaction: each target is first moved to a backup directory, then the new one is moved in; any failure (or a failed verification of what
 * was written) restores every backup and removes everything placed, so the destination ends exactly as it began. The staging copies live inside the
 * destination root so every move is a same-filesystem rename.
 */
export async function applyTransaction(destDir: string, stageDir: string, targets: readonly string[], verify: () => Promise<string[]>, ops: FsOps = realOps): Promise<void> {
  for (const t of targets) assertAllowedTarget(t);
  const applyDir = join(destDir, '.snapshot-apply');
  const backupDir = join(destDir, '.snapshot-backup');
  if (exists(applyDir) || exists(backupDir)) throw new Error('an interrupted earlier sync left .snapshot-apply or .snapshot-backup behind: restore from .snapshot-backup by hand, then remove both');
  const journal: { rel: string; hadOld: boolean; placed: boolean }[] = [];
  try {
    for (const t of targets) {
      await ops.mkdir(dirname(join(applyDir, t)), { recursive: true });
      await ops.cp(join(stageDir, t), join(applyDir, t), { recursive: true });
    }
    for (const t of targets) {
      const entry = { rel: t, hadOld: false, placed: false };
      journal.push(entry);
      const dest = join(destDir, t);
      if (exists(dest)) {
        await ops.mkdir(dirname(join(backupDir, t)), { recursive: true });
        await ops.rename(dest, join(backupDir, t));
        entry.hadOld = true;
      }
      await ops.mkdir(dirname(dest), { recursive: true });
      await ops.rename(join(applyDir, t), dest);
      entry.placed = true;
    }
    const problems = await verify();
    if (problems.length) throw new Error(`the written files failed verification: ${problems[0]}`);
  } catch (err) {
    for (const e of [...journal].reverse()) {
      const dest = join(destDir, e.rel);
      if (e.placed) await rm(dest, { recursive: true, force: true });
      if (e.hadOld) await rename(join(backupDir, e.rel), dest);
    }
    await rm(applyDir, { recursive: true, force: true });
    await rm(backupDir, { recursive: true, force: true });
    throw err;
  }
  await rm(applyDir, { recursive: true, force: true });
  await rm(backupDir, { recursive: true, force: true });
}

/** The destination's own check-data, run on the staged copy (it reads relative to its working directory). Returns the reasons it failed, if it did. */
export async function runCheckData(destDir: string, stageRoot: string): Promise<string[]> {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(destDir, 'scripts/check-data.ts')], { cwd: stageRoot, encoding: 'utf8', timeout: 180_000 });
  if (r.status === 0) return [];
  return [`check-data failed on the staged snapshot: ${(r.stderr || r.stdout || String(r.error ?? 'no output')).trim().split('\n').slice(0, 6).join(' | ')}`];
}

export type SyncStatus = 'accepted' | 'unchanged' | 'rejected' | 'dry-run';
export interface SyncResult {
  status: SyncStatus;
  snapshotId?: string;
  /** Why the snapshot was rejected (empty otherwise). */
  reasons: string[];
  /** Policy checks a pin skipped, so the summary says so. */
  overridden: string[];
  /** The destination paths written (accepted), or that would be (dry-run). */
  written: string[];
  current?: CurrentSnapshot;
}
export interface SyncOptions {
  sourceDir: string;
  destDir: string;
  policy: SyncPolicy;
  dryRun?: boolean;
  /** Validation of the staged snapshot; the destination's check-data by default. */
  validateStage?: (stageRoot: string) => Promise<string[]>;
  ops?: FsOps;
}

export async function syncSnapshot(opts: SyncOptions): Promise<SyncResult> {
  const { sourceDir, destDir, policy } = opts;
  const current = await currentSnapshot(destDir);
  const reject = (reasons: string[], snapshotId?: string, overridden: string[] = []): SyncResult => ({ status: 'rejected', snapshotId, reasons, overridden, written: [], current });

  const src = await readSource(sourceDir);
  if (src.problems.length || src.release === undefined) return reject(src.problems);
  const release = src.release as Release;
  const id = typeof release.snapshotId === 'string' ? release.snapshotId : undefined;
  if (typeof release.contract !== 'number') return reject(['the release has no contract version.'], id);

  // Policy first: an unsupported contract may use a format this verifier does not understand.
  const { hard, soft } = policyProblems(release, current, policy);
  const reasons = [...hard];
  const overridden = policy.pinned ? ['the 36-hour freshness limit and the newer-than-current requirement were skipped by LIVE_DATA_PIN'] : [];
  if (hard.some((h) => h.startsWith('unsupported data contract'))) return reject(reasons, id, overridden);
  reasons.push(...verifyRelease(release, src.files));
  // The snapshot Live already has is not "not newer": it is simply up to date (checked after integrity, so a damaged copy of it is still refused).
  if (!reasons.length && current?.snapshotId === release.snapshotId) return { status: 'unchanged', snapshotId: id, reasons: [], overridden, written: [], current };
  reasons.push(...soft);
  if (reasons.length) return reject(reasons, id, overridden);

  // Stage the whole snapshot: the destination's other files (historical seasons, derived data) around the new set, plus the release.
  const stageRoot = await mkdtemp(join(tmpdir(), 'snapshot-stage-'));
  try {
    for (const rel of ['public/data', 'data/derived']) if (exists(join(destDir, rel))) await cp(join(destDir, rel), join(stageRoot, rel), { recursive: true });
    await rm(join(stageRoot, 'public/data/gamelogs'), { recursive: true, force: true });
    for (const t of ALLOWED_TARGETS) {
      if (t === 'data/release.json' || t === 'public/data/gamelogs') continue;
      await rm(join(stageRoot, t), { force: true });
    }
    await mkdir(join(stageRoot, 'public/data/gamelogs'), { recursive: true });
    await mkdir(join(stageRoot, 'data'), { recursive: true });
    await cp(join(sourceDir, 'data/release.json'), join(stageRoot, 'data/release.json'));
    for (const rel of Object.keys(release.files)) {
      if (!inSnapshotSet(rel)) return reject([`${rel} is not part of the snapshot set.`], id, overridden);
      await cp(join(sourceDir, 'public/data', rel), join(stageRoot, 'public/data', rel));
    }
    // The staged copy must be exactly what the release describes before the destination's own validators look at it.
    const staged: Record<string, string> = {};
    for (const rel of Object.keys(release.files)) staged[rel] = await readFile(join(stageRoot, 'public/data', rel), 'utf8');
    const stagedProblems = verifyRelease(release, staged);
    if (stagedProblems.length) return reject(stagedProblems, id, overridden);
    const invalid = await (opts.validateStage ?? ((root: string) => runCheckData(destDir, root)))(stageRoot);
    if (invalid.length) return reject(invalid, id, overridden);

    const targets = [...ALLOWED_TARGETS];
    if (opts.dryRun) return { status: 'dry-run', snapshotId: id, reasons: [], overridden, written: targets, current };

    const verifyWritten = async (): Promise<string[]> => {
      const written: Record<string, string> = {};
      for (const rel of Object.keys(release.files)) written[rel] = await readFile(join(destDir, 'public/data', rel), 'utf8');
      const onDisk = (await readdir(join(destDir, 'public/data/gamelogs'))).filter((f) => f !== 'manifest.json').length;
      const problems = verifyRelease(release, written);
      if (onDisk !== release.counts.gameLogs) problems.push(`${onDisk} game log files on disk, the release has ${release.counts.gameLogs}.`);
      return problems;
    };
    try {
      await applyTransaction(destDir, stageRoot, targets, verifyWritten, opts.ops);
    } catch (err) {
      return reject([`applying the snapshot failed and was rolled back: ${(err as Error).message}`], id, overridden);
    }
    return { status: 'accepted', snapshotId: id, reasons: [], overridden, written: targets, current };
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

