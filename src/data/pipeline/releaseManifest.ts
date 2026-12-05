/**
 * The release manifest (2026-12-05; docs/PROJECT_SOURCE_OF_TRUTH.md §K "Release manifest"): `data/release.json`, committed with every snapshot
 * (outside public/, so it is not deployed). It lets a consumer (the Live repository, later) prove that a complete set of published files is one
 * snapshot, produced by known code, and acceptable under the reconciliation rules, before it accepts anything.
 *
 *  - It lists every file of the snapshot set (the five artifact files, player-rater.json and every game log file) with SHA-256 and size.
 *  - `sourceCommit` is the commit the refresh run started on (GITHUB_SHA), fixed before the snapshot commit. The snapshot commit's own SHA can
 *    not be inside the commit and is never stored; a consumer records the ref it fetched.
 *  - `pipelineRevision` is a hash of the contents of every code file that can affect the published data or its gates: the import closure of the
 *    pipeline's entry points, plus the refresh workflow. Computed from the imports themselves, not from a path list, so a new import is covered.
 *
 * Pure functions (file contents are passed in); the CLI is scripts/snapshot-release.ts. Nothing here changes reconciliation: it only re-checks it.
 */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { GameLogManifest, GoalieStatsFile, PlayerRaterFile, SkaterStatsFile } from '../format.ts';
import { pairProblems, SNAPSHOT_ID_PATTERN } from '../snapshot.ts';
import { assess, findGoalieMismatches, findMismatches, pendingKey, type PendingMap } from './totalsReconcile.ts';

/** The data contract version. Bump only with an intentional, coordinated format change; a consumer accepts the versions it supports. */
export const RELEASE_CONTRACT = 1;
export const RELEASE_PATH = 'data/release.json';
/**
 * Whether data/release.json must exist (CI, the deploy build and the publish job's retry check). True since the first coordinated publication of a
 * release (snapshot 20261205T151623Z-58aa19d0, like SNAPSHOT_IDS_REQUIRED; do not turn it off); the publish job's own first check-data runs with RELEASE_PENDING=1, because the release is built after it.
 */
export const RELEASE_REQUIRED = true;

/** The snapshot set: these files, under public/data, plus gamelogs/manifest.json and gamelogs/<nhlId>.json. Paths are relative to public/data. */
export const RELEASE_FIXED_FILES = ['schedule.json', 'players.json', 'skater-stats.json', 'goalie-stats.json', 'ownership.json', 'player-rater.json', 'gamelogs/manifest.json'] as const;
export const GAMELOG_PATH = /^gamelogs\/\d+\.json$/;
export const inSnapshotSet = (path: string): boolean => (RELEASE_FIXED_FILES as readonly string[]).includes(path) || GAMELOG_PATH.test(path);

/** Everything that produces or gates the published data starts from these (repository-relative). Their import closure is the pipeline's code. */
export const PIPELINE_ENTRY_POINTS = [
  'scripts/refresh-data.ts',
  'scripts/refresh-insights.ts',
  'scripts/check-data.ts',
  'scripts/snapshot-guards.ts',
  'scripts/snapshot-manifest.ts',
  'scripts/snapshot-release.ts',
  'src/data/gamelogsCoverage.test.ts',
] as const;
/** Non-code files that decide what the pipeline does (Node version, gate order, steps). */
export const PIPELINE_EXTRA_FILES = ['.github/workflows/refresh-data.yml'] as const;

export const sha256 = (text: string | Uint8Array): string => createHash('sha256').update(text).digest('hex');

/** Relative imports of a TypeScript source: static, re-exports, side-effect and dynamic. Package and node: imports are not followed. */
function relativeImports(source: string): string[] {
  const out: string[] = [];
  const res = [/\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g, /^\s*import\s*['"]([^'"]+)['"]/gm, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g];
  for (const re of res) for (const m of source.matchAll(re)) if (m[1]!.startsWith('.')) out.push(m[1]!);
  return out;
}

/** Every repository file reachable through relative imports from the entry points (entries included), sorted. `readText` returns undefined for a missing file. */
export function importClosure(entries: readonly string[], readText: (path: string) => string | undefined): string[] {
  const seen = new Set<string>();
  const visit = (path: string) => {
    if (seen.has(path)) return;
    const src = readText(path);
    if (src === undefined) return;
    seen.add(path);
    for (const spec of relativeImports(src)) {
      const base = posix.normalize(posix.join(posix.dirname(path), spec));
      for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) if (/\.tsx?$/.test(c) && readText(c) !== undefined) { visit(c); break; }
    }
  };
  for (const e of entries) visit(e);
  return [...seen].sort();
}

/** The code the published data depends on: closure plus the workflow, with each file's SHA-256, and one revision hash over all of them. */
export function pipelineCode(readText: (path: string) => string | undefined): { revision: string; files: Record<string, string>; missing: string[] } {
  const missing = [...PIPELINE_ENTRY_POINTS, ...PIPELINE_EXTRA_FILES].filter((p) => readText(p) === undefined);
  const paths = [...new Set([...importClosure(PIPELINE_ENTRY_POINTS, readText), ...PIPELINE_EXTRA_FILES.filter((p) => readText(p) !== undefined)])].sort();
  const files = Object.fromEntries(paths.map((p) => [p, sha256(readText(p)!)]));
  return { revision: sha256(paths.map((p) => `${p}:${files[p]}\n`).join('')), files, missing };
}

export type ReleaseLevel = 'ok' | 'pending' | 'escalate';
export interface DeclaredPending { nhlId: number; name: string; stat: string; kind?: 'G'; total: number; logSum: number; firstSeenDayEt: string }
export interface Release {
  contract: number;
  snapshotId: string;
  season: string;
  /** When the stats were fetched (the same instant in every component). */
  fetchedAt: string;
  createdAt: string;
  /** The commit the refresh run started on. */
  sourceCommit: string;
  pipelineRevision: string;
  /** Path → SHA-256 of every code file the revision covers (to show what changed between two revisions). */
  pipelineFiles: Record<string, string>;
  reconcile: { level: ReleaseLevel; pending: DeclaredPending[] };
  counts: { skaters: number; goalies: number; gameLogs: number };
  /** Path (relative to public/data) → SHA-256 and size, for the whole snapshot set. */
  files: Record<string, { sha256: string; bytes: number }>;
}

const parse = (text: string | undefined): unknown => {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** The snapshot's own coherence, computed from the files themselves: counts and the declared differences. */
function readSnapshot(files: Record<string, string>) {
  const stats = parse(files['skater-stats.json']) as SkaterStatsFile | undefined;
  const goalies = parse(files['goalie-stats.json']) as GoalieStatsFile | undefined;
  const rater = parse(files['player-rater.json']) as PlayerRaterFile | undefined;
  const manifest = parse(files['gamelogs/manifest.json']) as GameLogManifest | undefined;
  const logs = new Map<number, { snapshotId?: string; statsFetchedAt?: string; season?: string; games: unknown[][] }>();
  for (const [p, text] of Object.entries(files)) if (GAMELOG_PATH.test(p)) logs.set(Number(p.slice('gamelogs/'.length, -'.json'.length)), (parse(text) ?? { games: [] }) as never);
  return { stats, goalies, rater, manifest, logs };
}

export function buildRelease(files: Record<string, string>, meta: { sourceCommit: string; level: ReleaseLevel; code: { revision: string; files: Record<string, string> }; now?: Date }): Release {
  const { stats, manifest, logs, goalies } = readSnapshot(files);
  return {
    contract: RELEASE_CONTRACT,
    snapshotId: String(stats?.snapshotId),
    season: String(stats?.season),
    fetchedAt: String(stats?.fetchedAt),
    createdAt: (meta.now ?? new Date()).toISOString(),
    sourceCommit: meta.sourceCommit,
    pipelineRevision: meta.code.revision,
    pipelineFiles: meta.code.files,
    reconcile: { level: meta.level, pending: ((manifest?.pending ?? []) as DeclaredPending[]).map((p) => ({ ...p })) },
    counts: { skaters: stats?.skaters.length ?? -1, goalies: goalies?.goalies.length ?? -1, gameLogs: logs.size },
    files: Object.fromEntries(Object.keys(files).sort().map((p) => [p, { sha256: sha256(files[p]!), bytes: Buffer.byteLength(files[p]!) }])),
  };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Problems with a release against the files it describes (empty = this is one complete, coherent snapshot). `files` holds the text of every file of the
 * snapshot set that is present, keyed by path relative to public/data. Everything here is a hard failure. It checks integrity, completeness, the snapshot
 * ids and fetch times of every component, the stats / rater pair, the counts, and that the reconciliation state is stated honestly (the declared
 * differences are exactly the differences in the files, and the level is not understated). It does not apply any policy a consumer adds (approved
 * revision, age, newer than current) and does not run the file-format validators (check-data does).
 */
export function verifyRelease(raw: unknown, files: Record<string, string>): string[] {
  if (!isObj(raw)) return ['the release manifest is missing or not an object.'];
  const r = raw as Partial<Release> & Record<string, unknown>;
  const out: string[] = [];
  if (typeof r.contract !== 'number') return ['the release manifest has no contract version.'];
  if (typeof r.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(r.snapshotId)) out.push('the release has no valid snapshotId.');
  if (typeof r.season !== 'string' || !/^\d{8}$/.test(r.season)) out.push('the release has no valid season.');
  for (const k of ['fetchedAt', 'createdAt'] as const) if (typeof r[k] !== 'string' || Number.isNaN(Date.parse(r[k] as string))) out.push(`the release has no valid ${k}.`);
  if (typeof r.sourceCommit !== 'string' || !/^[0-9a-f]{40}$/.test(r.sourceCommit)) out.push('the release has no valid sourceCommit.');
  if (typeof r.pipelineRevision !== 'string' || !/^[0-9a-f]{64}$/.test(r.pipelineRevision)) out.push('the release has no valid pipelineRevision.');
  if (!isObj(r.pipelineFiles) || !Object.keys(r.pipelineFiles).length) out.push('the release lists no pipeline files.');
  if (!isObj(r.files) || !isObj(r.reconcile) || !isObj(r.counts)) return [...out, 'the release is malformed (files, reconcile or counts missing).'];
  const listed = r.files as Release['files'];
  const level = (r.reconcile as { level?: unknown }).level;
  if (level !== 'ok' && level !== 'pending' && level !== 'escalate') out.push(`the release reconciliation level ${JSON.stringify(level)} is not ok, pending or escalate.`);

  // Completeness and integrity: exactly the snapshot set, each file as listed.
  const present = Object.keys(files).filter(inSnapshotSet).sort();
  for (const p of RELEASE_FIXED_FILES) if (files[p] === undefined) out.push(`${p} is missing.`);
  const extra = Object.keys(files).filter((p) => !inSnapshotSet(p));
  if (extra.length) out.push(`unexpected files in the snapshot set: ${extra.slice(0, 5).join(', ')}.`);
  const missingListed = Object.keys(listed).filter((p) => files[p] === undefined);
  const unlisted = present.filter((p) => !(p in listed));
  if (missingListed.length) out.push(`${missingListed.length} listed files are missing (e.g. ${missingListed.slice(0, 3).join(', ')}).`);
  if (unlisted.length) out.push(`${unlisted.length} files are not in the release (e.g. ${unlisted.slice(0, 3).join(', ')}).`);
  const bad: string[] = [];
  for (const [p, want] of Object.entries(listed)) {
    const have = files[p];
    if (have === undefined || !isObj(want)) continue;
    if (sha256(have) !== want.sha256 || Buffer.byteLength(have) !== want.bytes) bad.push(p);
  }
  if (bad.length) out.push(`${bad.length} files do not match their hash or size (e.g. ${bad.slice(0, 3).join(', ')}).`);
  if (out.length) return out; // the components below can only be compared when the set is whole

  const { stats, goalies, rater, manifest, logs } = readSnapshot(files);
  if (!stats || !goalies || !rater || !manifest) return ['a core snapshot file is not valid JSON.'];
  for (const [p, text] of Object.entries(files)) if (GAMELOG_PATH.test(p) && parse(text) === undefined) out.push(`${p} is not valid JSON.`);
  if (out.length) return out;

  // One snapshot: the id, the fetch time and the season in every component, every game log included.
  const id = r.snapshotId;
  const comps: [string, { snapshotId?: string; season?: string }][] = [['skater-stats.json', stats], ['goalie-stats.json', goalies], ['player-rater.json', rater], ['gamelogs/manifest.json', manifest]];
  for (const [name, c] of comps) {
    if (c.snapshotId !== id) out.push(`${name} carries snapshot ${String(c.snapshotId)}, the release ${id}.`);
    if (c.season !== r.season) out.push(`${name} is for season ${String(c.season)}, the release ${r.season}.`);
  }
  if (stats.fetchedAt !== r.fetchedAt) out.push(`skater-stats.json was fetched ${stats.fetchedAt}, the release says ${String(r.fetchedAt)}.`);
  if (goalies.fetchedAt !== r.fetchedAt) out.push(`goalie-stats.json was fetched ${goalies.fetchedAt}, the release says ${String(r.fetchedAt)}.`);
  if (rater.statsFetchedAt !== r.fetchedAt) out.push(`player-rater.json was built from stats fetched ${String(rater.statsFetchedAt)}, the release says ${String(r.fetchedAt)}.`);
  if (manifest.statsFetchedAt !== r.fetchedAt) out.push(`the game log manifest was built from stats fetched ${manifest.statsFetchedAt}, the release says ${String(r.fetchedAt)}.`);
  const wrong = [...logs].filter(([, f]) => f.snapshotId !== id || f.statsFetchedAt !== r.fetchedAt || f.season !== r.season).map(([n]) => n);
  if (wrong.length) out.push(`${wrong.length} game logs belong to another snapshot (e.g. ${wrong.slice(0, 3).join(', ')}).`);
  out.push(...pairProblems(stats, rater));

  const counts = r.counts as Release['counts'];
  if (counts.skaters !== stats.skaters.length) out.push(`the release counts ${counts.skaters} skaters, skater-stats.json has ${stats.skaters.length}.`);
  if (counts.goalies !== goalies.goalies.length) out.push(`the release counts ${counts.goalies} goalies, goalie-stats.json has ${goalies.goalies.length}.`);
  if (counts.gameLogs !== logs.size || manifest.players !== logs.size) out.push(`game logs: the release counts ${counts.gameLogs}, the manifest ${manifest.players}, ${logs.size} files exist.`);

  // Reconciliation, stated honestly: the declared differences are exactly the differences found in the files (same rule as the coverage test), the level is
  // consistent with them, and what the rules would call a pipeline fault is never released.
  const found = [...findMismatches(stats.skaters, logs as never), ...findGoalieMismatches(goalies.goalies, logs as never)];
  const key = (x: { kind?: string; nhlId: number; stat: string; total: number; logSum: number }) => `${x.kind ?? 'S'}:${x.nhlId}:${x.stat}:${x.total}:${x.logSum}`;
  const declared = manifest.pending ?? [];
  if (found.map(key).sort().join('|') !== declared.map((d) => key(d as never)).sort().join('|')) out.push(`the differences between season totals and game records (${found.length}) are not the ones declared in the game log manifest (${declared.length}).`);
  const rel = (r.reconcile as { pending?: unknown }).pending;
  if (!Array.isArray(rel) || JSON.stringify(rel) !== JSON.stringify(declared)) out.push('the release does not state the declared differences of the game log manifest.');
  if (found.length === 0 && level !== 'ok') out.push(`no season total differs from its games, but the release says ${String(level)}.`);
  if (found.length > 0) {
    const day = manifest.generatedAt.slice(0, 10);
    const pending: PendingMap = Object.fromEntries(declared.map((d) => [pendingKey(d.nhlId, d.stat), { ...d, firstSeenAt: d.firstSeenDayEt, firstAbsDiff: Math.abs(d.total - d.logSum), maxAbsDiff: Math.abs(d.total - d.logSum), nights: [] }])) as never;
    const verdict = assess(pending, stats.skaters.length, day).level;
    if (verdict === 'block') out.push('the declared differences are beyond an NHL correction (the refresh would not have published them).');
    if (level === 'ok') out.push('season totals differ from their games, but the release says ok.');
    if (verdict === 'escalate' && level === 'pending') out.push('the declared differences are older than the grace period, but the release says pending.');
  }
  return out;
}
