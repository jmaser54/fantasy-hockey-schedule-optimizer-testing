/**
 * Promotion drift check (2026-12-09). Compares the tracked files of a Testing checkout and a Live checkout and fails on any difference that is not an intentional, allowlisted one,
 * so an application file left out of a promotion (or edited on Live only) is caught instead of discovered in production. It is NOT meant to make the repositories identical:
 * Testing-only workflows, Live's analytics tag, Live's sync workflow and so on are listed below with the reason each is allowed.
 *
 *   node --experimental-strip-types --no-warnings scripts/check-promotion-drift.ts <path to the Live checkout> [<path to the Testing checkout, default: the current directory>]
 *
 * Read-only: it runs `git ls-files` and reads files; it changes nothing in either repository. Exit 0 = every difference is allowed; exit 1 = unexpected differences (listed).
 * Each rule allows exactly one KIND of difference ('live-only', 'testing-only' or 'differs'), so an allowlisted file that appears in the wrong place still fails. Files tracked in
 * both and identical never need a rule. Run it before a promotion (to see what is missing) and again after (it must be clean).
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export type DriftKind = 'live-only' | 'testing-only' | 'differs';
export interface Rule {
  /** An exact path, or a prefix ending in "/" (the whole directory). */
  path: string;
  kind: DriftKind;
  reason: string;
  /** 'differs' only: compare after removing the intentional difference, so any OTHER change in the file still fails. */
  normalize?: 'package-json-without-scripts' | 'index-html-without-analytics';
  /** 'differs' only: the SHA-256 of each side's approved content. The difference is allowed only while both files are exactly these versions, so any other change, on either side, still fails. */
  approved?: { testing: string; live: string };
}

const LIVE_GA_ID = 'G-NYB64MVCVE';

export const ALLOWLIST: Rule[] = [
  // ---- Live only (production)
  { path: '.github/workflows/sync-snapshot.yml', kind: 'live-only', reason: "Live's one data writer: consumes Testing's coordinated snapshot (SYNC_APPLY, APPROVED_PIPELINE_REVISION)" },
  { path: 'src/data/pipeline/liveSyncWorkflow.test.ts', kind: 'live-only', reason: "pins Live's sync workflow and its analytics tag" },
  // ---- Testing only (development, data production, research)
  { path: '.claude/', kind: 'testing-only', reason: 'specialist review agents and their Bash guard (Testing development only)' },
  { path: '.github/workflows/refresh-data.yml', kind: 'testing-only', reason: "Testing produces the data snapshots; Live only consumes them" },
  { path: '.github/workflows/notify-live.yml', kind: 'testing-only', reason: 'tells Live a new snapshot exists' },
  { path: '.github/workflows/freshness-monitor.yml', kind: 'testing-only', reason: 'data freshness monitoring' },
  { path: '.github/workflows/data-repo-check.yml', kind: 'testing-only', reason: 'Testing data repository check' },
  { path: '.github/workflows/probe-feed-lag.yml', kind: 'testing-only', reason: 'NHL feed research probe' },
  { path: '.github/workflows/diagnose-shots.yml', kind: 'testing-only', reason: 'diagnostic workflow' },
  { path: 'scripts/refresh-data.ts', kind: 'testing-only', reason: 'data refresh pipeline (Testing)' },
  { path: 'scripts/refresh-insights.ts', kind: 'testing-only', reason: 'insights inputs refresh (Testing)' },
  { path: 'scripts/check-freshness.ts', kind: 'testing-only', reason: 'freshness monitor script' },
  { path: 'scripts/notify-live.ts', kind: 'testing-only', reason: 'Testing-to-Live notification' },
  { path: 'scripts/probe-feed-lag.ts', kind: 'testing-only', reason: 'research probe' },
  { path: 'scripts/probe-goalie-games.mjs', kind: 'testing-only', reason: 'research probe' },
  { path: 'scripts/probe-espn-rank.ts', kind: 'testing-only', reason: 'research probe' },
  { path: 'scripts/diagnose-shots.mjs', kind: 'testing-only', reason: 'diagnostic script' },
  { path: 'src/probeFeedLag.test.ts', kind: 'testing-only', reason: 'tests the feed-lag probe' },
  { path: 'workers/', kind: 'testing-only', reason: 'the Cloudflare scheduler worker (Testing)' },
  { path: 'design-exploration/', kind: 'testing-only', reason: 'design exploration material' },
  { path: 'scripts/check-promotion-drift.ts', kind: 'testing-only', reason: 'this promotion check' },
  { path: 'src/build/promotionDrift.test.ts', kind: 'testing-only', reason: "tests this promotion check" },
  // ---- Same file, intentionally different
  { path: 'index.html', kind: 'differs', reason: `Live adds its Google Analytics tag (${LIVE_GA_ID}); everything else must match`, normalize: 'index-html-without-analytics' },
  { path: 'package.json', kind: 'differs', reason: "Testing has the data:refresh / data:insights scripts; dependencies and every other field must match", normalize: 'package-json-without-scripts' },
  { path: '.gitignore', kind: 'differs', reason: "Live ignores the sync workflow's scratch directories" },
  { path: '.github/workflows/probe-nhl-stats.yml', kind: 'differs', reason: 'Testing runs two extra research probes' },
  { path: 'CLAUDE.md', kind: 'differs', reason: 'the two repositories have different working instructions' },
  { path: 'README.md', kind: 'differs', reason: 'repository-specific text' },
  { path: 'IMPLEMENTATION.md', kind: 'differs', reason: 'historical document, repository-specific' },
  { path: 'docs/PROJECT_SOURCE_OF_TRUTH.md', kind: 'differs', reason: "Testing's source of truth runs ahead (documentation, not promoted file by file)" },
  { path: 'src/build/siteUrl.test.ts', kind: 'differs', reason: "Testing asserts no analytics tag; Live asserts its one tag" },
  { path: 'src/data/pipeline/releaseManifest.test.ts', kind: 'differs', reason: "Live skips the cases that need Testing's refresh-data.yml" },
  { path: 'src/data/pipeline/snapshotArtifact.test.ts', kind: 'differs', reason: "Live skips the case that needs Testing's refresh-data.yml" },
  { path: 'src/data/pipeline/freshnessRuns.test.ts', kind: 'differs', reason: "Live-specific variant (R34, owner-approved): Live skips the two cases that need Testing's refresh-data.yml and check-freshness.ts; allowed only as exactly these two approved versions",
    approved: { testing: 'd84a7f3a1d1b125cb256cf949dd739b322749e2ed5e9ab01c52e7aebc47defe2', live: '1e824b41ff2cf655f66baaaeb6bb45a5a03324785d67cdb74302df14b3b127b5' } },
  // ---- Data: produced on Testing, consumed by Live's sync, so Live may lag by a snapshot
  { path: 'public/data/', kind: 'differs', reason: "data snapshot files: Live receives them through its sync and may be one snapshot behind" },
  { path: 'public/data/', kind: 'testing-only', reason: 'files of a newer snapshot Live has not synced yet' },
  { path: 'public/data/', kind: 'live-only', reason: 'files a newer snapshot dropped, not yet synced to Live' },
  { path: 'data/', kind: 'differs', reason: "release manifest and derived inputs: Testing-produced, Live may lag" },
  { path: 'data/', kind: 'testing-only', reason: 'Testing-produced data not consumed by Live' },
  { path: 'data/', kind: 'live-only', reason: 'data of an older snapshot, replaced on the next sync' },
];

export interface Tree {
  files: ReadonlySet<string>;
  read: (path: string) => string;
}
export interface Finding {
  path: string;
  kind: DriftKind;
  /** The rule that allows it, or undefined: unexpected. */
  rule?: Rule;
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
/** True when both sides are exactly the rule's approved versions. */
const approvedPair = (rule: Rule, a: string, b: string) => rule.approved !== undefined && sha256(a) === rule.approved.testing && sha256(b) === rule.approved.live;

const matches = (rule: Rule, path: string) => (rule.path.endsWith('/') ? path.startsWith(rule.path) : path === rule.path);

/** The content with the intentional difference removed, so that only unintended edits remain visible. */
export function normalized(rule: Rule, text: string): string {
  if (rule.normalize === 'package-json-without-scripts') {
    const j = JSON.parse(text) as Record<string, unknown>;
    delete j.scripts;
    return JSON.stringify(j);
  }
  if (rule.normalize === 'index-html-without-analytics') {
    return text.replace(/<!-- Google tag \(gtag\.js\) -->\s*<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=[^"]+"><\/script>\s*<script>[\s\S]*?<\/script>/g, '').replace(/\s+/g, ' ').trim();
  }
  return text;
}

/** Every difference between the two trees, each with the rule that allows it (or none). Pure: takes the file lists and readers. */
export function compareTrees(testing: Tree, live: Tree, rules: readonly Rule[] = ALLOWLIST): Finding[] {
  const out: Finding[] = [];
  const all = [...new Set([...testing.files, ...live.files])].sort();
  for (const path of all) {
    const inT = testing.files.has(path), inL = live.files.has(path);
    const kind: DriftKind | undefined = inT && inL ? undefined : inT ? 'testing-only' : 'live-only';
    if (kind) {
      out.push({ path, kind, rule: rules.find((r) => r.kind === kind && matches(r, path)) });
      continue;
    }
    const a = testing.read(path), b = live.read(path);
    if (a === b) continue;
    // Check each candidate rule (a file can match a directory rule and a file rule): allowed when some rule's normalized forms agree (or the rule has no normalizer) and, for an approved pair, both sides are exactly the approved versions.
    const rule = rules.find((r) => r.kind === 'differs' && matches(r, path) && (!r.normalize || normalized(r, a) === normalized(r, b)) && (!r.approved || approvedPair(r, a, b)));
    out.push({ path, kind: 'differs', rule });
  }
  return out;
}

/** Facts that must hold in the allowed differences: Live keeps its analytics tag and is not noindexed; Testing has no analytics. */
export function guards(testing: Tree, live: Tree): string[] {
  const problems: string[] = [];
  const liveHtml = live.files.has('index.html') ? live.read('index.html') : '', testHtml = testing.files.has('index.html') ? testing.read('index.html') : '';
  if (!liveHtml.includes(LIVE_GA_ID)) problems.push(`Live's index.html lost its analytics tag ${LIVE_GA_ID}`);
  if (/noindex/i.test(liveHtml)) problems.push("Live's index.html contains noindex");
  if (/googletagmanager|gtag\(/.test(testHtml)) problems.push("Testing's index.html contains an analytics tag (analytics belongs to Live only)");
  return problems;
}

function gitTree(dir: string): Tree {
  const files = execFileSync('git', ['-C', dir, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  return { files: new Set(files), read: (p) => readFileSync(join(dir, p), 'utf8') };
}

export function report(findings: readonly Finding[], problems: readonly string[], rules: readonly Rule[] = ALLOWLIST): { text: string; ok: boolean } {
  const unexpected = findings.filter((f) => !f.rule);
  const allowed = findings.filter((f) => f.rule);
  const lines: string[] = [];
  const groups = new Map<string, { n: number; reason: string; sample: string[] }>();
  for (const f of allowed) {
    const key = `${f.kind} | ${f.rule!.path} | ${f.rule!.reason}`;
    const g = groups.get(key) ?? { n: 0, reason: f.rule!.reason, sample: [] };
    g.n++;
    if (g.sample.length < 1) g.sample.push(f.path);
    groups.set(key, g);
  }
  lines.push(`Allowed differences (${allowed.length} files, ${groups.size} rules):`);
  for (const [key, g] of groups) lines.push(`  ${key.split(' | ')[0]!.padEnd(12)} ${key.split(' | ')[1]}${g.n > 1 ? `  (${g.n} files)` : ''}  - ${g.reason}`);
  const used = new Set(allowed.map((f) => f.rule));
  const unused = rules.filter((r) => !used.has(r));
  if (unused.length) lines.push(`Rules that matched nothing this time (fine, listed so stale ones get noticed): ${unused.map((r) => `${r.kind}:${r.path}`).join(', ')}`);
  for (const p of problems) lines.push(`PROBLEM: ${p}`);
  if (unexpected.length) {
    lines.push('', `UNEXPECTED differences (${unexpected.length}) - an application file missing from, or changed only on, one side:`);
    for (const f of unexpected) lines.push(`  ${f.kind.padEnd(12)} ${f.path}`);
  }
  const ok = unexpected.length === 0 && problems.length === 0;
  lines.push('', ok ? 'OK: every difference between Testing and Live is allowlisted.' : 'FAIL: promote the files above (or, if the difference is intentional, add an allowlist rule with its reason).');
  return { text: lines.join('\n'), ok };
}

function main() {
  const [liveDir, testingDir = '.'] = process.argv.slice(2);
  if (!liveDir || !existsSync(join(liveDir, '.git'))) {
    console.error('usage: node --experimental-strip-types --no-warnings scripts/check-promotion-drift.ts <path to the Live checkout> [<path to the Testing checkout>]');
    process.exit(2);
  }
  const testing = gitTree(testingDir), live = gitTree(liveDir);
  const { text, ok } = report(compareTrees(testing, live), guards(testing, live));
  console.log(text);
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
