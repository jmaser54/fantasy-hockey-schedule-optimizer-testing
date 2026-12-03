/**
 * Fetch job, last step (2026-12-01; .github/workflows/refresh-data.yml): collects the refreshed public data into snapshot/ with a manifest
 * (snapshot id, the commit the fetch ran on, SHA-256 of every file) for the publish job. Reads only; never commits.
 *
 *   node --experimental-strip-types --no-warnings scripts/snapshot-manifest.ts
 *
 * Environment: GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT (set by Actions), GITHUB_OUTPUT.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildManifest, SNAPSHOT_FILES } from '../src/data/pipeline/snapshotArtifact.ts';
import { SNAPSHOT_ID_PATTERN } from '../src/data/snapshot.ts';
import { validateGoalieStats, validateSkaterStats } from '../src/data/validate.ts';

const DIR = 'snapshot';
const codeSha = process.env.GITHUB_SHA ?? '';
if (!/^[0-9a-f]{40}$/.test(codeSha)) throw new Error('GITHUB_SHA is not a commit');
const files: Record<string, string> = {};
for (const name of SNAPSHOT_FILES) files[name] = await readFile(`public/data/${name}`, 'utf8');
const stats = JSON.parse(files['skater-stats.json']!);
if (typeof stats.snapshotId !== 'string' || !SNAPSHOT_ID_PATTERN.test(stats.snapshotId)) throw new Error('skater-stats.json has no snapshotId: the refresh did not generate one');
const v = validateSkaterStats(stats, { season: stats.season });
if (v.errors.length) throw new Error(`skater-stats.json is not valid: ${v.errors[0]}`);
// The goalie season totals are part of the same snapshot: same id and fetch time, or the artifact is not built.
const goalies = JSON.parse(files['goalie-stats.json']!);
const gv = validateGoalieStats(goalies, { season: stats.season });
if (gv.errors.length) throw new Error(`goalie-stats.json is not valid: ${gv.errors[0]}`);
if (goalies.snapshotId !== stats.snapshotId || goalies.fetchedAt !== stats.fetchedAt) throw new Error(`goalie-stats.json (${String(goalies.snapshotId)}, ${String(goalies.fetchedAt)}) is not the snapshot of skater-stats.json (${stats.snapshotId}, ${stats.fetchedAt})`);

const manifest = buildManifest(files, { snapshotId: stats.snapshotId, codeSha, runId: process.env.GITHUB_RUN_ID ?? 'local', runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? '1' });
await mkdir(DIR, { recursive: true });
for (const [name, text] of Object.entries(files)) await writeFile(`${DIR}/${name}`, text);
await writeFile(`${DIR}/manifest.json`, JSON.stringify(manifest, null, 1));
console.log(`Snapshot ${manifest.snapshotId} (stats fetched ${stats.fetchedAt}) from ${codeSha.slice(0, 7)}: ${Object.entries(manifest.files).map(([n, f]) => `${n} ${f.bytes} bytes`).join(', ')}`);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `snapshot_id=${manifest.snapshotId}\n`);
