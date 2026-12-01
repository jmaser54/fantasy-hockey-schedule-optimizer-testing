/**
 * Publish job (2026-12-01; .github/workflows/refresh-data.yml): checks the fetch job's artifact and the guards against the branch, and (verify) copies the
 * snapshot into public/data when everything holds. Exits 1 on an integrity problem (the run fails and nothing is published); otherwise prints and
 * outputs a verdict: proceed | superseded | already | stale. See src/data/pipeline/snapshotArtifact.ts for the rules.
 *
 *   node --experimental-strip-types --no-warnings scripts/snapshot-guards.ts verify  [--dir snapshot] [--main-ref HEAD] [--apply]
 *   node --experimental-strip-types --no-warnings scripts/snapshot-guards.ts recheck [--dir snapshot] [--main-ref origin/main]   (after a push race)
 *
 * Environment: SIMULATE=main_advanced | stale_artifact (dry runs only: forces that guard to fail), GITHUB_OUTPUT.
 */
import { execFileSync } from 'node:child_process';
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { guardVerdict, manifestProblems, PIPELINE_PATHS, SNAPSHOT_FILES } from '../src/data/pipeline/snapshotArtifact.ts';

const [cmd = 'verify', ...rest] = process.argv.slice(2);
const arg = (name: string, def: string) => (rest.includes(name) ? (rest[rest.indexOf(name) + 1] ?? def) : def);
const dir = arg('--dir', 'snapshot');
const mainRef = arg('--main-ref', 'HEAD');
const apply = rest.includes('--apply');
const git = (...a: string[]) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const out = async (k: string, v: string) => process.env.GITHUB_OUTPUT && (await appendFile(process.env.GITHUB_OUTPUT, `${k}=${v.replace(/\n/g, ' ')}\n`));

const manifest = JSON.parse(await readFile(`${dir}/manifest.json`, 'utf8'));
const files: Record<string, string> = {};
// Every file actually in the artifact (so an extra or missing one is an integrity problem), though only the named ones are ever copied.
for (const name of (await readdir(dir)).filter((n) => n !== 'manifest.json')) files[name] = await readFile(`${dir}/${name}`, 'utf8');
const stats = JSON.parse(files['skater-stats.json']!);

// Integrity: the artifact is exactly what the fetch job built, complete, recent, and its stats carry the manifest's snapshot id.
const problems = manifestProblems(manifest, files, { stats });
if (problems.length) {
  console.error(`The snapshot artifact failed its integrity check; nothing is published:\n${problems.join('\n')}`);
  process.exit(1);
}

// Guards against the branch as it is now (or, after a push race, as it is on origin).
let changed = git('diff', '--name-only', manifest.codeSha, mainRef, '--', ...PIPELINE_PATHS).split('\n').filter(Boolean);
let published: { snapshotId?: string; fetchedAt?: string } | undefined;
try {
  published = JSON.parse(git('show', `${mainRef}:public/data/skater-stats.json`));
} catch {
  published = undefined;
}
if (process.env.SIMULATE === 'main_advanced') changed = ['src/data/pipeline/simulated-change.ts'];
if (process.env.SIMULATE === 'stale_artifact') published = { snapshotId: 'simulated', fetchedAt: new Date(Date.now() + 86_400_000).toISOString() };
const result = guardVerdict({ manifestSnapshotId: manifest.snapshotId, artifactFetchedAt: stats.fetchedAt, published, changedPipelineFiles: changed });
console.log(`Guards (${cmd}): ${result.verdict} — ${result.reason}`);
await out('verdict', result.verdict);
await out('reason', result.reason);
await out('redispatch', String(result.redispatch));
await out('snapshot_id', manifest.snapshotId);

if (cmd === 'verify' && apply && result.verdict === 'proceed') {
  for (const name of SNAPSHOT_FILES) await writeFile(`public/data/${name}`, files[name]!);
  console.log(`Copied ${SNAPSHOT_FILES.join(', ')} into public/data`);
}
