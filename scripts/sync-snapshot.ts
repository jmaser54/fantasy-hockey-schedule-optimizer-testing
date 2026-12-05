/**
 * Snapshot sync CLI (2026-12-05; docs/PROJECT_SOURCE_OF_TRUTH.md §K "Release manifest and Live consumption"). Brings THIS checkout (the destination, Live once
 * the V1 promotion lands) to the snapshot in a checkout of Testing's data, or leaves it untouched and says why. Testing never runs it. No network access:
 * the workflow fetches the source (a sparse checkout of Testing at a commit) first.
 *
 *   node --experimental-strip-types --no-warnings scripts/sync-snapshot.ts
 *
 * Environment:
 *   SOURCE_DIR                 the checkout of Testing's data (default .snapshot-source): holds data/release.json and public/data
 *   DEST_DIR                   the destination checkout (default .)
 *   APPROVED_PIPELINE_REVISION the pipeline revision the owner approved (no value: nothing is accepted)
 *   LIVE_DATA_PIN              any non-empty value: the source is a pinned commit; skips ONLY the 36-hour limit and the newer-than-current check
 *   DRY_RUN=1                  validate and stage everything, write nothing
 *   SEASON                     the season served (default: the destination's schedule.json)
 *   NOW                        ISO time override (tests)
 * Writes only data/release.json and the snapshot set under public/data. Never commits. Exit code: 0 when the sync was accepted, unchanged, rejected or dry (a
 * rejection keeps the last known-good data and is reported as a warning), 1 when the destination's current snapshot is more than 48 hours old or on an error.
 */
import { appendFile, readFile } from 'node:fs/promises';
import { currentIsStale, currentSnapshot, STALE_AFTER_HOURS, syncSnapshot } from '../src/data/pipeline/snapshotSync.ts';

const env = (k: string) => (process.env[k] ?? '').trim();
const destDir = env('DEST_DIR') || '.';
const sourceDir = env('SOURCE_DIR') || '.snapshot-source';
const now = env('NOW') ? new Date(env('NOW')) : new Date();
const out = async (file: string | undefined, text: string) => {
  if (file) await appendFile(file, text);
};

async function main(): Promise<number> {
  let season = env('SEASON');
  if (!season) {
    try {
      season = (JSON.parse(await readFile(`${destDir}/public/data/schedule.json`, 'utf8')) as { season: string }).season;
    } catch {
      throw new Error('the destination has no public/data/schedule.json: its season is unknown');
    }
  }
  const result = await syncSnapshot({
    sourceDir,
    destDir,
    dryRun: env('DRY_RUN') === '1',
    policy: { season, approvedRevision: env('APPROVED_PIPELINE_REVISION') || undefined, pinned: env('LIVE_DATA_PIN') !== '', now },
  });
  const after = result.status === 'accepted' ? await currentSnapshot(destDir) : result.current;
  const stale = currentIsStale(after, now);
  console.log(`Snapshot sync: ${result.status}${result.snapshotId ? ` ${result.snapshotId}` : ''}; the destination's snapshot is ${after?.snapshotId ?? 'unknown'} (fetched ${after?.fetchedAt ?? '-'})`);
  for (const r of result.reasons) console.log(`  ${result.status === 'rejected' ? 'rejected: ' : ''}${r}`);
  for (const o of result.overridden) console.log(`  ${o}`);
  if (result.written.length) console.log(`  ${result.status === 'dry-run' ? 'would write' : 'wrote'}: ${result.written.join(', ')}`);
  if (result.status === 'rejected') console.log(`::warning title=Snapshot not accepted::${result.reasons[0]?.replace(/\s+/g, ' ').slice(0, 250)} The last known-good snapshot is kept.`);
  if (stale) console.log(`::error title=Snapshot stale::the current snapshot (${after?.fetchedAt ?? 'unknown'}) is more than ${STALE_AFTER_HOURS} hours old`);
  await out(process.env.GITHUB_OUTPUT, `result=${result.status}\nsnapshot_id=${result.snapshotId ?? ''}\n`);
  await out(process.env.GITHUB_STEP_SUMMARY, `### Snapshot sync: ${result.status}\n\nSnapshot \`${result.snapshotId ?? 'none'}\`; current \`${after?.snapshotId ?? 'unknown'}\`${stale ? ` (**older than ${STALE_AFTER_HOURS} hours**)` : ''}\n\n${result.reasons.map((r) => `- ${r}`).join('\n')}${result.overridden.map((o) => `\n- ${o}`).join('')}\n`);
  return stale ? 1 : 0;
}

main().then(
  (code) => { process.exitCode = code; },
  (err) => {
    console.log(`::error title=Snapshot sync failed::${(err as Error).message.replace(/\s+/g, ' ').slice(0, 250)}`);
    process.exitCode = 1;
  },
);
