import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 180_000 });
import { buildRelease, RELEASE_FIXED_FILES, type Release } from './releaseManifest.ts';
import { ALLOWED_TARGETS, applyTransaction, assertAllowedTarget, currentIsStale, policyProblems, runCheckData, syncSnapshot, type FsOps, type SyncOptions } from './snapshotSync.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const work = mkdtempSync(join(tmpdir(), 'sync-test-'));
const SRC = join(work, 'source');
let release: Release;
let NOW: Date;
const realCheck = (stage: string) => runCheckData(ROOT, stage);
const noCheck = async () => [] as string[];

const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
/** Every file under dir (relative path → hash); a directory or symlink counts as an entry too, so any change anywhere is visible. */
function tree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { out.set(`${relative(dir, p)}/`, 'dir'); walk(p); }
      else if (e.isSymbolicLink()) out.set(relative(dir, p), 'symlink');
      else out.set(relative(dir, p), sha(p));
    }
  };
  walk(dir);
  return out;
}
const equal = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const changed = (a: Map<string, string>, b: Map<string, string>) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));

let n = 0;
/** A source checkout of the published snapshot, modified by `mutate`; a destination that is an older snapshot of Live-like content. */
function scenario(mutate: (src: string) => void = () => {}, destMutate: (dest: string) => void = () => {}) {
  const src = join(work, `src-${n}`);
  const dest = join(work, `dest-${n++}`);
  cpSync(SRC, src, { recursive: true });
  mutate(src);
  cpSync(join(ROOT, 'public/data'), join(dest, 'public/data'), { recursive: true });
  // The destination's previous snapshot: a few of its game logs are enough to prove they are replaced and the others untouched.
  const logs = readdirSync(join(dest, 'public/data/gamelogs')).filter((f) => /^\d+\.json$/.test(f));
  for (const f of logs.slice(25)) rmSync(join(dest, 'public/data/gamelogs', f));
  mkdirSync(join(dest, 'data/derived'), { recursive: true });
  writeFileSync(join(dest, 'index.html'), '<html><!-- live analytics tag G-LIVE --></html>');
  writeFileSync(join(dest, 'public/data/live-only-note.txt'), 'keep me');
  // The destination currently has an older snapshot.
  const sp = join(dest, 'public/data/skater-stats.json');
  const s = JSON.parse(readFileSync(sp, 'utf8'));
  s.snapshotId = '20261201T010101Z-00000000';
  s.fetchedAt = new Date(NOW.getTime() - 20 * 3_600_000).toISOString();
  writeFileSync(sp, JSON.stringify(s));
  destMutate(dest);
  return { src, dest, before: tree(dest) };
}
const policy = (o: Partial<SyncOptions['policy']> = {}): SyncOptions['policy'] => ({ season: release.season, approvedRevision: release.pipelineRevision, pinned: false, now: NOW, ...o });
const sync = (sc: { src: string; dest: string }, o: Partial<SyncOptions> & { policy?: SyncOptions['policy'] } = {}) => syncSnapshot({ sourceDir: sc.src, destDir: sc.dest, policy: policy(), validateStage: noCheck, ...o });
const readSrc = (src: string) => {
  const files: Record<string, string> = {};
  for (const p of RELEASE_FIXED_FILES) files[p] = readFileSync(join(src, 'public/data', p), 'utf8');
  for (const f of readdirSync(join(src, 'public/data/gamelogs'))) if (f !== 'manifest.json') files[`gamelogs/${f}`] = readFileSync(join(src, 'public/data/gamelogs', f), 'utf8');
  return files;
};
/** Rewrites the release so it describes the (modified) files: the failure under test is then not a hash mismatch. */
const rebuild = (src: string) => writeFileSync(join(src, 'data/release.json'), JSON.stringify(buildRelease(readSrc(src), { sourceCommit: release.sourceCommit, level: release.reconcile.level, code: { revision: release.pipelineRevision, files: release.pipelineFiles }, now: new Date(release.createdAt) }), null, 1));
const editRelease = (src: string, f: (r: Release) => void) => {
  const r = JSON.parse(readFileSync(join(src, 'data/release.json'), 'utf8')) as Release;
  f(r);
  writeFileSync(join(src, 'data/release.json'), JSON.stringify(r, null, 1));
};

beforeAll(() => {
  mkdirSync(join(SRC, 'public'), { recursive: true });
  mkdirSync(join(SRC, 'data'), { recursive: true });
  cpSync(join(ROOT, 'data/release.json'), join(SRC, 'data/release.json'));
  mkdirSync(join(SRC, 'public/data'), { recursive: true });
  for (const p of RELEASE_FIXED_FILES.filter((f) => !f.startsWith('gamelogs/'))) cpSync(join(ROOT, 'public/data', p), join(SRC, 'public/data', p));
  cpSync(join(ROOT, 'public/data/gamelogs'), join(SRC, 'public/data/gamelogs'), { recursive: true });
  release = JSON.parse(readFileSync(join(SRC, 'data/release.json'), 'utf8')) as Release;
  NOW = new Date(Date.parse(release.fetchedAt) + 3_600_000);
});
afterAll(() => rmSync(work, { recursive: true, force: true }), 120_000);

describe('policyProblems: hard checks and the checks a pin skips', () => {
  const cur = (hoursBeforeFetch: number) => ({ snapshotId: 'x', fetchedAt: new Date(Date.parse(release.fetchedAt) - hoursBeforeFetch * 3_600_000).toISOString() });
  it('a fresh, newer, approved ok snapshot has no problems', () => {
    expect(policyProblems(release, cur(10), policy())).toEqual({ hard: [], soft: [] });
  });
  it('contract, season, level, approval and a future date are hard', () => {
    const p = (r: Partial<Release>, o: Partial<SyncOptions['policy']> = {}) => policyProblems({ ...release, ...r }, cur(10), policy(o)).hard.join(' | ');
    expect(p({ contract: 2 })).toContain('unsupported data contract 2');
    expect(p({ season: '20252026' })).toContain('season 20252026');
    expect(p({ reconcile: { ...release.reconcile, level: 'escalate' } })).toContain('only ok or pending');
    expect(p({ reconcile: { ...release.reconcile, level: 'pending' } })).toBe('');
    expect(p({}, { approvedRevision: undefined })).toContain('APPROVED_PIPELINE_REVISION is not set');
    expect(p({}, { approvedRevision: 'f'.repeat(64) })).toContain('not the approved one');
    expect(p({ fetchedAt: new Date(NOW.getTime() + 3_600_000).toISOString() })).toContain('dated in the future');
  });
  it('age over 36 hours and not newer than the current snapshot are soft: a pin skips them and nothing else', () => {
    const old = { ...release, fetchedAt: new Date(NOW.getTime() - 40 * 3_600_000).toISOString() };
    expect(policyProblems(old, undefined, policy()).soft.join()).toContain('40 hours old');
    expect(policyProblems(release, cur(-5), policy()).soft.join()).toContain('not newer');
    expect(policyProblems(release, { fetchedAt: release.fetchedAt }, policy()).soft.join()).toContain('not newer');
    expect(policyProblems(old, cur(-100), policy({ pinned: true }))).toEqual({ hard: [], soft: [] });
    const bad = { ...old, contract: 2, season: '20252026', reconcile: { ...release.reconcile, level: 'escalate' as const } };
    expect(policyProblems(bad, cur(-100), policy({ pinned: true, approvedRevision: 'f'.repeat(64) })).hard).toHaveLength(4);
  });
  it('the current snapshot is stale after 48 hours (or unknown)', () => {
    const at = (h: number) => ({ fetchedAt: new Date(NOW.getTime() - h * 3_600_000).toISOString() });
    expect(currentIsStale(at(47), NOW)).toBe(false);
    expect(currentIsStale(at(49), NOW)).toBe(true);
    expect(currentIsStale(undefined, NOW)).toBe(true);
  });
});

describe('an accepted snapshot', () => {
  it('replaces exactly the snapshot set, with the destination\'s own check-data run on the staged copy first, and leaves everything else byte-for-byte alone', async () => {
    const sc = scenario();
    const r = await sync(sc, { validateStage: realCheck });
    expect(r.status, r.reasons.join(' | ')).toBe('accepted');
    const after = tree(sc.dest);
    const allowed = (p: string) => ALLOWED_TARGETS.some((t) => p === t || p === `${t}/` || p.startsWith(`${t}/`));
    expect(changed(sc.before, after).filter((p) => !allowed(p))).toEqual([]);
    for (const p of RELEASE_FIXED_FILES) expect(after.get(`public/data/${p}`), p).toBe(sha(join(SRC, 'public/data', p)));
    expect(after.get('data/release.json')).toBe(sha(join(SRC, 'data/release.json')));
    expect([...after.keys()].filter((k) => k.startsWith('public/data/gamelogs/') && k.endsWith('.json') && k !== 'public/data/gamelogs/manifest.json').length).toBe(release.counts.gameLogs);
    for (const keep of ['index.html', 'public/data/live-only-note.txt', 'public/data/skater-stats-20252026.json', 'public/data/skater-stats-20242025.json']) expect(after.get(keep), keep).toBe(sc.before.get(keep));
    expect([...after.keys()].filter((k) => k.startsWith('.snapshot'))).toEqual([]);
  });
  it('the same snapshot again is unchanged, and a dry run writes nothing', async () => {
    const sc = scenario(undefined, (d) => cpSync(join(SRC, 'data/release.json'), (mkdirSync(join(d, 'data'), { recursive: true }), join(d, 'data/release.json'))));
    const skater = JSON.parse(readFileSync(join(SRC, 'public/data/skater-stats.json'), 'utf8'));
    writeFileSync(join(sc.dest, 'public/data/skater-stats.json'), JSON.stringify({ snapshotId: skater.snapshotId, fetchedAt: skater.fetchedAt }));
    const before = tree(sc.dest);
    expect((await sync(sc)).status).toBe('unchanged');
    const dry = scenario();
    const r = await sync(dry, { dryRun: true });
    expect(r.status).toBe('dry-run');
    expect(equal(tree(dry.dest), dry.before)).toBe(true);
    expect(equal(tree(sc.dest), before)).toBe(true);
  });
});

describe('a rejected snapshot leaves the destination byte-for-byte unchanged', () => {
  const rejects = async (name: string, mutate: (src: string) => void, expectReason: RegExp, o: Partial<SyncOptions> = {}) => {
    const sc = scenario(mutate);
    const r = await sync(sc, o);
    expect(r.status, `${name}: ${r.reasons.join(' | ')}`).toBe('rejected');
    expect(r.reasons.join(' | '), name).toMatch(expectReason);
    expect(equal(tree(sc.dest), sc.before), `${name}: destination changed ${changed(sc.before, tree(sc.dest)).join(', ')}`).toBe(true);
  };
  it('missing, extra, truncated, altered and symlinked files; a missing or invalid release', async () => {
    await rejects('missing file', (s) => rmSync(join(s, 'public/data/goalie-stats.json')), /goalie-stats\.json is missing/);
    await rejects('missing game log', (s) => rmSync(join(s, 'public/data/gamelogs', readdirSync(join(s, 'public/data/gamelogs')).find((f) => /^\d+\.json$/.test(f))!)), /listed files are missing/);
    await rejects('extra game log', (s) => writeFileSync(join(s, 'public/data/gamelogs/99999999.json'), '{}'), /not in the release/);
    await rejects('altered ownership', (s) => writeFileSync(join(s, 'public/data/ownership.json'), `${readFileSync(join(s, 'public/data/ownership.json'), 'utf8')} `), /do not match their hash/);
    await rejects('release missing', (s) => rmSync(join(s, 'data/release.json')), /release\.json is missing/);
    await rejects('symlinked game log', (s) => { const f = join(s, 'public/data/gamelogs', readdirSync(join(s, 'public/data/gamelogs')).find((n) => /^\d+\.json$/.test(n))!); rmSync(f); symlinkSync(join(s, 'public/data/ownership.json'), f); }, /not a regular file/);
  });
  it('a game log or rater from another snapshot is refused even when the release hashes it (the ids are checked, not just the hashes)', async () => {
    const other = '20261201T010101Z-00000000';
    await rejects('log id', (s) => { const f = join(s, 'public/data/gamelogs', readdirSync(join(s, 'public/data/gamelogs')).find((n) => /^\d+\.json$/.test(n))!); writeFileSync(f, readFileSync(f, 'utf8').replace(release.snapshotId, other)); rebuild(s); }, /belong to another snapshot/);
    await rejects('rater id', (s) => { const f = join(s, 'public/data/player-rater.json'); writeFileSync(f, readFileSync(f, 'utf8').replace(release.snapshotId, other)); rebuild(s); }, /player-rater\.json carries snapshot/);
    await rejects('goalie fetch time', (s) => { const f = join(s, 'public/data/goalie-stats.json'); writeFileSync(f, readFileSync(f, 'utf8').replace(release.fetchedAt, '2026-01-01T00:00:00.000Z')); rebuild(s); }, /goalie-stats\.json was fetched/);
  });
  it('contract, season, approval, level, age and "not newer" are refused', async () => {
    await rejects('contract', (s) => editRelease(s, (r) => { r.contract = 2; }), /unsupported data contract/);
    await rejects('level escalate', (s) => editRelease(s, (r) => { r.reconcile.level = 'escalate'; }), /only ok or pending/);
    await rejects('unapproved revision', () => {}, /not the approved one/, { policy: policy({ approvedRevision: 'e'.repeat(64) }) });
  });
  it('not newer: a destination that already has a later snapshot is not replaced by an older one', async () => {
    const sc = scenario(undefined, (d) => { const f = join(d, 'public/data/skater-stats.json'); const j = JSON.parse(readFileSync(f, 'utf8')); j.fetchedAt = new Date(NOW.getTime() + 1000).toISOString(); writeFileSync(f, JSON.stringify(j)); });
    const r = await sync(sc);
    expect(r.status).toBe('rejected');
    expect(r.reasons.join()).toContain('not newer');
    expect(equal(tree(sc.dest), sc.before)).toBe(true);
  });
  it('the destination\'s own check-data refuses a snapshot whose release is internally consistent but whose data is not valid', async () => {
    const sc = scenario((s) => { writeFileSync(join(s, 'public/data/players.json'), JSON.stringify({ not: 'a directory' })); rebuild(s); });
    const r = await sync(sc, { validateStage: realCheck });
    expect(r.status).toBe('rejected');
    expect(r.reasons.join()).toContain('check-data failed on the staged snapshot');
    expect(equal(tree(sc.dest), sc.before)).toBe(true);
  });
  it('a failing validation of the staged snapshot rejects it and writes nothing', async () => {
    const sc = scenario();
    const r = await sync(sc, { validateStage: async () => ['custom validator says no'] });
    expect(r).toMatchObject({ status: 'rejected', reasons: ['custom validator says no'] });
    expect(equal(tree(sc.dest), sc.before)).toBe(true);
  });
});

describe('LIVE_DATA_PIN skips only the age and newer-than-current checks', () => {
  it('returns to an older, stale snapshot and says what it skipped', async () => {
    const sc = scenario(undefined, (d) => { const f = join(d, 'public/data/skater-stats.json'); const j = JSON.parse(readFileSync(f, 'utf8')); j.fetchedAt = new Date(NOW.getTime() + 5 * 3_600_000).toISOString(); writeFileSync(f, JSON.stringify(j)); });
    const r = await sync(sc, { policy: policy({ pinned: true, now: new Date(NOW.getTime() + 100 * 3_600_000) }) });
    expect(r.status, r.reasons.join()).toBe('accepted');
    expect(r.overridden.join()).toContain('LIVE_DATA_PIN');
    expect(tree(sc.dest).get('data/release.json')).toBe(sha(join(SRC, 'data/release.json')));
  });
  it('never bypasses integrity, compatibility, approval, reconciliation or the pair gate', async () => {
    const pinned = (o: Partial<SyncOptions['policy']> = {}) => policy({ pinned: true, now: new Date(NOW.getTime() + 100 * 3_600_000), ...o });
    const refuse = async (name: string, mutate: (s: string) => void, re: RegExp, p = pinned()) => {
      const sc = scenario(mutate);
      const r = await sync(sc, { policy: p });
      expect(r.status, `${name}: ${r.reasons.join()}`).toBe('rejected');
      expect(r.reasons.join(' | '), name).toMatch(re);
      expect(equal(tree(sc.dest), sc.before), name).toBe(true);
    };
    await refuse('missing file', (s) => rmSync(join(s, 'public/data/ownership.json')), /ownership\.json is missing/);
    await refuse('altered file', (s) => writeFileSync(join(s, 'public/data/schedule.json'), `${readFileSync(join(s, 'public/data/schedule.json'), 'utf8')} `), /do not match their hash/);
    await refuse('mismatched id', (s) => { const f = join(s, 'public/data/gamelogs', readdirSync(join(s, 'public/data/gamelogs')).find((n) => /^\d+\.json$/.test(n))!); writeFileSync(f, readFileSync(f, 'utf8').replace(release.snapshotId, '20261201T010101Z-00000000')); rebuild(s); }, /another snapshot/);
    await refuse('pair gate', (s) => { const f = join(s, 'public/data/player-rater.json'); const j = JSON.parse(readFileSync(f, 'utf8')); const k = Object.keys(j.skaters)[0]!; j.skaters[k].s[0] += 1; writeFileSync(f, JSON.stringify(j)); rebuild(s); }, /different season GP/);
    await refuse('contract', (s) => editRelease(s, (r) => { r.contract = 2; }), /unsupported data contract/);
    await refuse('revision', () => {}, /not the approved one/, pinned({ approvedRevision: 'e'.repeat(64) }));
  });
});

describe('the apply transaction', () => {
  const countingOps = (failAt: { call?: number; kind?: 'rename' | 'cp' | 'mkdir'; corruptAfterRename?: string } = {}) => {
    let calls = 0;
    const real: FsOps = { rename: (async (a: string, b: string) => { calls++; if (failAt.kind === 'rename' && calls === failAt.call) throw new Error('injected rename failure'); renameSync(a, b); if (failAt.corruptAfterRename && b.endsWith(failAt.corruptAfterRename) && !b.includes('.snapshot-backup')) writeFileSync(b, 'corrupted'); }) as never, rm: (async (...a: Parameters<typeof rmSync>) => rmSync(...a)) as never, cp: (async (a: string, b: string, o?: object) => { calls++; if (failAt.kind === 'cp' && calls === failAt.call) throw new Error('injected copy failure'); cpSync(a, b, o); }) as never, mkdir: (async (p: string, o?: object) => { calls++; if (failAt.kind === 'mkdir' && calls === failAt.call) throw new Error('injected mkdir failure'); mkdirSync(p, o); }) as never };
    return { ops: real, calls: () => calls };
  };
  it('any failure at any step of the transaction restores the destination exactly', async () => {
    const probe = scenario();
    const counter = countingOps();
    expect((await sync(probe, { ops: counter.ops })).status).toBe('accepted');
    const total = counter.calls();
    expect(total).toBeGreaterThan(20);
    const steps = [...new Set([3, total - 2])]; // the full sweep of every step is the local rehearsal's
    for (const kind of ['rename', 'cp', 'mkdir'] as const) {
      for (const call of kind === 'rename' ? steps : [steps[1]!]) {
        const sc = scenario();
        const r = await sync(sc, { ops: countingOps({ kind, call }).ops });
        if (r.status === 'accepted') continue; // that operation kind was not called that often
        expect(r.status, `${kind} #${call}`).toBe('rejected');
        expect(r.reasons.join(), `${kind} #${call}`).toContain('rolled back');
        expect(changed(sc.before, tree(sc.dest)), `${kind} #${call}`).toEqual([]);
      }
    }
  }, 240_000);
  it('a written file that fails verification rolls everything back', async () => {
    const sc = scenario();
    const r = await sync(sc, { ops: countingOps({ corruptAfterRename: 'public/data/ownership.json' }).ops });
    expect(r.status).toBe('rejected');
    expect(r.reasons.join()).toContain('failed verification');
    expect(changed(sc.before, tree(sc.dest))).toEqual([]);
  });
  it('an interrupted earlier sync is never overwritten', async () => {
    const sc = scenario(undefined, (d) => { mkdirSync(join(d, '.snapshot-backup'), { recursive: true }); writeFileSync(join(d, '.snapshot-backup/x'), 'precious'); });
    const r = await sync(sc);
    expect(r.status).toBe('rejected');
    expect(r.reasons.join()).toContain('interrupted earlier sync');
    expect(changed(sc.before, tree(sc.dest))).toEqual([]);
  });
  it('only the snapshot set can be written: any other path is refused before anything is touched', async () => {
    for (const bad of ['index.html', '../outside', 'public/data/skater-stats-20252026.json', 'public/data/gamelogs/1.json', '.github/workflows/x.yml', 'public/data/../../index.html', 'src/main.tsx', 'data/derived/insights-inputs.json']) expect(() => assertAllowedTarget(bad), bad).toThrow('not part of the snapshot set');
    for (const ok of ALLOWED_TARGETS) expect(() => assertAllowedTarget(ok)).not.toThrow();
    const sc = scenario();
    await expect(applyTransaction(sc.dest, join(work, 'nowhere'), ['public/data/ownership.json', 'index.html'], async () => [])).rejects.toThrow('not part of the snapshot set');
    expect(changed(sc.before, tree(sc.dest))).toEqual([]);
    expect(existsSync(join(sc.dest, '.snapshot-apply'))).toBe(false);
    expect(lstatSync(join(sc.dest, 'index.html')).isFile()).toBe(true);
  });
});
