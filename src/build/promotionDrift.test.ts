import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { compareTrees, guards, report, type Rule, type Tree } from '../../scripts/check-promotion-drift.ts';

const tree = (files: Record<string, string>): Tree => ({ files: new Set(Object.keys(files)), read: (p) => files[p]! });
const HTML = '<html><head><title>x</title>\n</head></html>';
const GA = '<!-- Google tag (gtag.js) -->\n<script async src="https://www.googletagmanager.com/gtag/js?id=G-NYB64MVCVE"></script>\n<script>\nwindow.dataLayer = [];\ngtag("config", "G-NYB64MVCVE");\n</script>\n';
const LIVE_HTML = `<html><head><title>x</title>\n${GA}</head></html>`;
const unexpected = (t: Record<string, string>, l: Record<string, string>) => compareTrees(tree(t), tree(l)).filter((f) => !f.rule).map((f) => `${f.kind} ${f.path}`);

describe('promotion drift check', () => {
  it('identical files are never reported, and the allowlisted differences are allowed', () => {
    const t = { 'src/a.ts': 'x', 'index.html': HTML, 'package.json': '{"scripts":{"a":"1","data:refresh":"2"},"dependencies":{"react":"1"}}', '.github/workflows/refresh-data.yml': 'y', 'public/data/players.json': '1' };
    const l = { 'src/a.ts': 'x', 'index.html': LIVE_HTML, 'package.json': '{"scripts":{"a":"1"},"dependencies":{"react":"1"}}', '.github/workflows/sync-snapshot.yml': 'z', 'public/data/players.json': '2' };
    expect(unexpected(t, l)).toEqual([]);
  });
  it('an application file that exists only in Testing (an omitted new file) is unexpected', () => {
    expect(unexpected({ 'src/new.ts': 'x' }, {})).toEqual(['testing-only src/new.ts']);
  });
  it('an application file that differs (an omitted edit) is unexpected, in either direction', () => {
    expect(unexpected({ 'src/ui/Trades.tsx': 'new' }, { 'src/ui/Trades.tsx': 'old' })).toEqual(['differs src/ui/Trades.tsx']);
    expect(unexpected({}, { 'src/live-only.ts': 'x' })).toEqual(['live-only src/live-only.ts']);
  });
  it('a rule allows only its own kind: a Testing-only workflow is fine, the same path differing is not an allowed difference of a different kind', () => {
    expect(unexpected({ '.github/workflows/sync-snapshot.yml': 'x' }, {})).toEqual(['testing-only .github/workflows/sync-snapshot.yml']); // that file is Live-only by design
    expect(unexpected({}, { '.github/workflows/refresh-data.yml': 'x' })).toEqual(['live-only .github/workflows/refresh-data.yml']);
  });
  it('package.json may differ in its scripts only: a changed dependency is unexpected', () => {
    const a = '{"scripts":{"x":"1"},"dependencies":{"react":"19"}}', b = '{"scripts":{"y":"2"},"dependencies":{"react":"18"}}';
    expect(unexpected({ 'package.json': a }, { 'package.json': b })).toEqual(['differs package.json']);
  });
  it('index.html may differ by the analytics tag only: any other change is unexpected', () => {
    expect(unexpected({ 'index.html': HTML }, { 'index.html': LIVE_HTML })).toEqual([]);
    expect(unexpected({ 'index.html': HTML.replace('<title>x', '<title>y') }, { 'index.html': LIVE_HTML })).toEqual(['differs index.html']);
  });
  it('an approved pair of versions is allowed, and any other change on either side is not', () => {
    const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
    const T = 'testing version\n', L = 'live version\n';
    const rule: Rule = { path: 'src/x.test.ts', kind: 'differs', reason: 'approved pair', approved: { testing: sha(T), live: sha(L) } };
    const unexpectedWith = (t: string, l: string) => compareTrees(tree({ 'src/x.test.ts': t }), tree({ 'src/x.test.ts': l }), [rule]).filter((f) => !f.rule).map((f) => `${f.kind} ${f.path}`);
    expect(unexpectedWith(T, L)).toEqual([]);
    expect(unexpectedWith(T, L + ' ')).toEqual(['differs src/x.test.ts']); // one character more on Live
    expect(unexpectedWith(T + ' ', L)).toEqual(['differs src/x.test.ts']); // one character more on Testing
    expect(unexpectedWith(T, 'another live version\n')).toEqual(['differs src/x.test.ts']);
  });
  it('guards: Live must keep its analytics tag and not be noindexed; Testing must not carry analytics', () => {
    expect(guards(tree({ 'index.html': HTML }), tree({ 'index.html': LIVE_HTML }))).toEqual([]);
    expect(guards(tree({ 'index.html': HTML }), tree({ 'index.html': HTML })).join()).toMatch(/lost its analytics tag/);
    expect(guards(tree({ 'index.html': HTML }), tree({ 'index.html': LIVE_HTML + '<meta name="robots" content="noindex">' })).join()).toMatch(/noindex/);
    expect(guards(tree({ 'index.html': LIVE_HTML }), tree({ 'index.html': LIVE_HTML })).join()).toMatch(/Testing's index.html contains an analytics tag/);
  });
  it('the report fails (and names the files) on unexpected differences, and passes when there are none', () => {
    const bad = report(compareTrees(tree({ 'src/new.ts': 'x' }), tree({})), []);
    expect(bad.ok).toBe(false);
    expect(bad.text).toContain('src/new.ts');
    expect(report(compareTrees(tree({ 'a': '1' }), tree({ 'a': '1' })), []).ok).toBe(true);
  });
});
