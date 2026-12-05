import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The hard gates, run for real on an isolated COPY of the committed data (2026-12-03): `check-data.ts` is the gate CI, the publish job and the deploy build run before
 * anything is committed or deployed, and `snapshot-manifest.ts` is the fetch job's last step before the artifact the publish job consumes. Each case corrupts the copy
 * (a missing, failed-looking, other-snapshot or disagreeing goalie / skater / historical file) and requires the gate to exit non-zero with the reason. Nothing is fetched,
 * published or written outside the temporary directory.
 */
const ROOT = resolve(import.meta.dirname, '../..');
const work = mkdtempSync(join(tmpdir(), 'gates-'));
const run = (script: string, env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(ROOT, 'scripts', script)], { cwd: work, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 90_000 });
const path = (f: string) => join(work, 'public/data', f);
const edit = (f: string, fn: (j: any) => void) => {
  const j = JSON.parse(readFileSync(path(f), 'utf8'));
  fn(j);
  writeFileSync(path(f), JSON.stringify(j));
};
const HISTORICAL = ['20252026', '20242025'];

beforeEach(() => {
  rmSync(join(work, 'public'), { recursive: true, force: true });
  rmSync(join(work, 'snapshot'), { recursive: true, force: true });
  cpSync(join(ROOT, 'public/data'), join(work, 'public/data'), { recursive: true });
  if (existsSync(join(ROOT, 'data/derived'))) cpSync(join(ROOT, 'data/derived'), join(work, 'data/derived'), { recursive: true });
  if (existsSync(join(ROOT, 'data/release.json'))) cpSync(join(ROOT, 'data/release.json'), join(work, 'data/release.json'));
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('check-data: the gate before commit, deploy and CI', () => {
  it('passes on the committed data (the control: every case below fails only because of what it changes)', () => {
    const r = run('check-data.ts');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/Player Rater season rows equal the skater and goalie stats files/);
  });
  it('a missing release manifest stops it, except in the publish job before the release is built', () => {
    rmSync(join(work, 'data/release.json'));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/data\/release\.json must exist/);
    expect(run('check-data.ts', { RELEASE_PENDING: '1' }).status).toBe(0);
  });
  it('a published file that is not the one the release describes stops it (here a game log)', () => {
    const f = join(work, 'public/data/gamelogs', readdirSync(join(work, 'public/data/gamelogs')).find((n) => /^\d+\.json$/.test(n))!);
    writeFileSync(f, `${readFileSync(f, 'utf8')} `);
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/does not match the published files[\s\S]*do not match their hash/);
  });
  it('a missing goalie-stats.json stops it', () => {
    rmSync(path('goalie-stats.json'));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/goalie-stats\.json must be present/);
  });
  it('a goalie file from another snapshot stops it, even if its numbers are right', () => {
    edit('goalie-stats.json', (g) => (g.snapshotId = '20261201T010101Z-00000000'));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/are not one snapshot/);
  });
  it('a goalie file that is internally invalid stops it (a failed fetch that wrote something)', () => {
    edit('goalie-stats.json', (g) => (g.goalies[0].saves = g.goalies[0].shotsAgainst + 1));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Goalie stats failed validation/);
  });
  it('a goalie total that differs from the Player Rater stops it (the once-a-day report lagging the snapshot)', () => {
    edit('goalie-stats.json', (g) => (g.goalies[0].gamesPlayed += 1));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/does not match the stats files[\s\S]*goalie/);
  });
  it('a goalie missing from the stats file, or an extra one, stops it', () => {
    edit('goalie-stats.json', (g) => g.goalies.pop());
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/goalies are in player-rater\.json but not goalie-stats\.json/);
  });
  it('a skater value other than GP that differs between the stats and the rater stops it (the GP-only pair check cannot see this)', () => {
    edit('skater-stats.json', (s) => (s.skaters[0].hits += 1));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/does not match the stats files[\s\S]*skater/);
  });
  it.each(HISTORICAL)('a completed season (%s) whose skater snapshot and rater disagree stops it', (season) => {
    edit(`skater-stats-${season}.json`, (s) => (s.skaters[0].blockedShots += 1));
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(new RegExp(`${season} Player Rater inputs failed validation`));
  });
  it('a completed season missing its skater snapshot, or a rater missing a skater, stops it', () => {
    rmSync(path('skater-stats-20252026.json'));
    expect(run('check-data.ts').status).toBe(1);
  });
  it('a completed season whose rater lost a skater stops it', () => {
    edit('player-rater-20242025.json', (r) => delete r.skaters[Object.keys(r.skaters)[0]!]);
    const r = run('check-data.ts');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/20242025 Player Rater inputs failed validation/);
  });
});

describe('snapshot-manifest: the fetch job builds no artifact from an inconsistent set', () => {
  const env = { GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1' };
  it('builds the artifact from the committed data (the control)', () => {
    const r = run('snapshot-manifest.ts', env);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(work, 'snapshot/goalie-stats.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(work, 'snapshot/manifest.json'), 'utf8')).files).toHaveProperty('goalie-stats.json');
  });
  it('refuses when the goalie file is missing (a failed goalie fetch)', () => {
    rmSync(path('goalie-stats.json'));
    const r = run('snapshot-manifest.ts', env);
    expect(r.status).not.toBe(0);
    expect(existsSync(join(work, 'snapshot'))).toBe(false);
  });
  it('refuses when the goalie file is not the skater stats\' snapshot or fetch time', () => {
    edit('goalie-stats.json', (g) => (g.snapshotId = '20261201T010101Z-00000000'));
    let r = run('snapshot-manifest.ts', env);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/is not the snapshot of skater-stats\.json/);
    expect(existsSync(join(work, 'snapshot'))).toBe(false);
    beforeEachRestore();
    edit('goalie-stats.json', (g) => (g.fetchedAt = '2026-01-01T00:00:00.000Z'));
    r = run('snapshot-manifest.ts', env);
    expect(r.status).not.toBe(0);
  });
  it('refuses an invalid goalie file', () => {
    edit('goalie-stats.json', (g) => (g.goalies[0].gamesStarted = 999));
    expect(run('snapshot-manifest.ts', env).status).not.toBe(0);
  });
});

function beforeEachRestore() {
  cpSync(join(ROOT, 'public/data/goalie-stats.json'), path('goalie-stats.json'));
}
