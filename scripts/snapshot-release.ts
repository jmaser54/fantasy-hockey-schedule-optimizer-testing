/**
 * Release manifest CLI (2026-12-05; docs/PROJECT_SOURCE_OF_TRUTH.md §K "Release manifest"). Run by the publish job of .github/workflows/refresh-data.yml
 * after every gate and before anything is committed or saved.
 *
 *   node --experimental-strip-types --no-warnings scripts/snapshot-release.ts build    writes data/release.json from the finished public/data files
 *   node --experimental-strip-types --no-warnings scripts/snapshot-release.ts verify   checks data/release.json against those files and against this code
 *
 * build: environment GITHUB_SHA (the commit the run started on) and RECONCILE_LEVEL (ok | pending | escalate, from the Player Rater step). It verifies what
 * it wrote before it finishes. verify: also recomputes the pipeline revision from the code in this checkout, which is the code that produced the data
 * (check-data.ts does not: after a code-only commit the revision legitimately differs until the next refresh).
 * Reads and writes only data/release.json. Never commits.
 */
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { buildRelease, pipelineCode, RELEASE_FIXED_FILES, RELEASE_PATH, verifyRelease, type ReleaseLevel } from '../src/data/pipeline/releaseManifest.ts';

const DIR = 'public/data';
const readText = (p: string): string | undefined => (existsSync(p) ? readFileSync(p, 'utf8') : undefined);

/** The snapshot set as it is on disk: the fixed files that exist plus every file in gamelogs/ (an unexpected one is reported by verifyRelease). */
async function collect(): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const p of RELEASE_FIXED_FILES) if (existsSync(`${DIR}/${p}`)) files[p] = await readFile(`${DIR}/${p}`, 'utf8');
  if (existsSync(`${DIR}/gamelogs`)) for (const f of await readdir(`${DIR}/gamelogs`)) if (f !== 'manifest.json') files[`gamelogs/${f}`] = await readFile(`${DIR}/gamelogs/${f}`, 'utf8');
  return files;
}
const fail = (lines: string[]): never => {
  for (const l of lines.slice(0, 20)) console.error(`  ${l}`);
  console.error(`::error title=Release manifest::${lines[0]?.slice(0, 250) ?? 'failed'}`);
  process.exit(1);
};

const mode = process.argv[2];
const files = await collect();
const code = pipelineCode(readText);
if (code.missing.length) fail([`pipeline code not found: ${code.missing.join(', ')}`]);

if (mode === 'build') {
  const sourceCommit = process.env.GITHUB_SHA ?? '';
  if (!/^[0-9a-f]{40}$/.test(sourceCommit)) fail(['GITHUB_SHA is not a commit']);
  const level = process.env.RECONCILE_LEVEL as ReleaseLevel;
  if (level !== 'ok' && level !== 'pending' && level !== 'escalate') fail([`RECONCILE_LEVEL is ${JSON.stringify(process.env.RECONCILE_LEVEL)}, not ok, pending or escalate`]);
  const release = buildRelease(files, { sourceCommit, level, code });
  const problems = verifyRelease(release, files);
  if (problems.length) fail(problems);
  await mkdir('data', { recursive: true });
  await writeFile(RELEASE_PATH, JSON.stringify(release, null, 1));
  console.log(`Release ${release.snapshotId}: ${Object.keys(release.files).length} files, ${release.counts.skaters} skaters, ${release.counts.goalies} goalies, ${release.counts.gameLogs} game logs; reconciliation ${level} (${release.reconcile.pending.length} declared); pipeline revision ${release.pipelineRevision.slice(0, 12)} over ${Object.keys(release.pipelineFiles).length} files; source ${sourceCommit.slice(0, 7)}`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Release manifest\n\nSnapshot \`${release.snapshotId}\`, ${Object.keys(release.files).length} files, reconciliation **${level}**, pipeline revision \`${release.pipelineRevision}\`\n`);
} else if (mode === 'verify') {
  const raw = readText(RELEASE_PATH);
  if (raw === undefined) fail([`${RELEASE_PATH} does not exist`]);
  let release: unknown;
  try {
    release = JSON.parse(raw!);
  } catch {
    fail([`${RELEASE_PATH} is not valid JSON`]);
  }
  const problems = verifyRelease(release, files);
  if ((release as { pipelineRevision?: string })?.pipelineRevision !== code.revision) problems.push(`pipeline revision: the release says ${String((release as { pipelineRevision?: string })?.pipelineRevision)}, the code in this checkout is ${code.revision}.`);
  if (problems.length) fail(problems);
  console.log(`OK: ${RELEASE_PATH} matches the ${Object.keys(files).length} snapshot files and this code (revision ${code.revision.slice(0, 12)})`);
} else {
  fail(['usage: snapshot-release.ts build | verify']);
}
