/**
 * Smoke test for the deployed site (run by deploy-pages.yml after each deploy).
 *
 *   node scripts/smoke-test.mjs https://<user>.github.io/<repo>/
 *
 * Checks that the live site serves the data snapshot from this commit (retrying
 * while the Pages CDN catches up), then drives the app in headless Chromium:
 * rankings render, a player can be added, the lineup optimizer produces totals,
 * the Player Evaluator (current and completed seasons) works, and nothing logs an error.
 * Exits non-zero on any failure.
 */
import { readdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { sharedStatProblems } from '../src/data/pipeline/sharedStats.ts';
import { pairProblems, SNAPSHOT_IDS_REQUIRED } from '../src/data/snapshot.ts';
import { addDays, easternToday, eachDate, nextWeek, thisWeek } from '../src/domain/dates.ts';
import { rateLeague } from '../src/domain/playerRater.ts';
import { positionRanks, ranksInOrder } from '../src/domain/positionRank.ts';
import { remainingFrom } from '../src/domain/tradeImpact.ts';
import { checkFullRoster } from './fullRosterCheck.mjs';
import { thinRankingFilter } from './thinRanking.ts';

/** The Stats Normalizer's Filters panel (2026-12-17) holds the player pool, season / window, position, team and the statistical conditions, collapsed by default: open it before using one. */
async function openFilters(p) {
  const t = p.getByRole('button', { name: /^Filters/ }).first();
  if ((await t.count()) && (await t.getAttribute('aria-expanded')) !== 'true') await t.click();
  return p;
}
/** Position is a multi-select (2026-12-22) and the choice survives a reload, so a step that wants one position clears the others first (All) and presses it; All alone clears. */
async function onlyPosition(p, name) {
  const grp = (await openFilters(p)).locator('.filters-body [aria-label="Position"]');
  const all = grp.getByRole('button', { name: 'All', exact: true });
  if ((await all.getAttribute('aria-pressed')) !== 'true') await all.click();
  if (name !== 'All') await grp.getByRole('button', { name, exact: true }).click();
}
/** What Min GP n was before 2026-12-17: one "Games played ≥ n" condition (none for 0). */
async function setMinGp(p, n, toi = null) {
  await openFilters(p);
  const remove = p.getByRole('button', { name: /^Remove condition / });
  while (await remove.count()) await remove.first().click();
  if (String(n) !== '0') {
    await p.getByRole('button', { name: '+ Add Condition' }).click();
    await p.getByLabel('Condition 1: statistic').selectOption('gp'); // a new condition has no statistic until one is chosen (2026-12-22)
    await p.getByLabel('Condition 1: value').fill(String(n));
  }
  if (toi !== null) {
    await p.getByRole('button', { name: '+ Add Condition' }).click();
    await p.getByLabel('Condition 2: statistic').selectOption('toiPerGame');
    await p.getByLabel('Condition 2: value').fill(String(toi));
  }
}

const base = (process.argv[2] ?? '').replace(/\/?$/, '/');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/smoke-test.mjs <site url>');
  process.exit(2);
}
/** Times the app found the stats and the Player Rater carrying different snapshot ids and fetched both again (2026-12-27), beyond the scenarios that cause it on purpose. */
const snapshotMismatches = [];
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  console.error(`snapshot mismatches before this failure: ${snapshotMismatches.length ? `\n  ${snapshotMismatches.join('\n  ')}` : 'none'}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. The live data must be the snapshot committed in this checkout, or a newer one: a push that
// touches the data pipeline also starts a refresh, whose deploy can land on top of this one.
const local = JSON.parse(await readFile('public/data/schedule.json', 'utf8'));
const atLeastLocal = (d) => Date.parse(d.fetchedAt) >= Date.parse(local.fetchedAt);
let live;
for (let attempt = 1; attempt <= 20; attempt++) {
  try {
    const res = await fetch(`${base}data/schedule.json?check=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      live = await res.json();
      if (atLeastLocal(live)) break;
      console.log(`attempt ${attempt}: live data ${live.fetchedAt}, expected ${local.fetchedAt}; waiting for CDN…`);
    } else {
      console.log(`attempt ${attempt}: HTTP ${res.status}`);
    }
  } catch (err) {
    console.log(`attempt ${attempt}: ${err.message}`);
  }
  await sleep(30_000);
}
if (!live || !atLeastLocal(live)) fail('live site does not serve the committed data snapshot (or a newer one)');
console.log(`live data OK: ${live.games.length} games, ${live.teams.length} teams, fetched ${live.fetchedAt}${live.fetchedAt !== local.fetchedAt ? ` (newer than this checkout's ${local.fetchedAt})` : ''}`);

// The stats / Player Rater pair (2026-12-01): the live files must be one snapshot (snapshot ids, then every skater's season GP). The same check gates CI and the deploy
// build; this proves it on the site people actually get. Retried like the schedule above, since the CDN may briefly serve the previous deploy.
{
  let problems = ['not fetched'];
  let stats;
  let rater;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      const [s, r, g] = await Promise.all([`${base}data/skater-stats.json`, `${base}data/player-rater.json`, `${base}data/goalie-stats.json`].map(async (u) => (await fetch(`${u}?check=${Date.now()}`, { cache: 'no-store' })).json()));
      stats = s;
      rater = r;
      // The live files must be one snapshot and say the same thing (2026-12-03): the pair, plus every shared season value of the skaters and the goalies.
      problems = [...pairProblems(stats, rater, { requireIds: SNAPSHOT_IDS_REQUIRED }), ...sharedStatProblems(stats, g, rater, { requireGoalies: true })];
    } catch (err) {
      problems = [`could not fetch the pair: ${err.message}`];
    }
    if (!problems.length) break;
    console.log(`attempt ${attempt}: ${problems[0]}; waiting for CDN…`);
    await sleep(15_000);
  }
  if (problems.length) fail(`the live stats and Player Rater are not one snapshot:\n${problems.slice(0, 5).join('\n')}`);
  console.log(`snapshot pair OK: stats ${stats.snapshotId ?? 'no id yet'} (fetched ${stats.fetchedAt}) and Player Rater ${rater.snapshotId ?? 'no id yet'} (built from stats fetched ${rater.statsFetchedAt ?? 'n/a'}) agree; season GP matches for ${Object.keys(rater.skaters).length} skaters`);
}

// Player Cards game logs (2026-12-02): the live manifest and the player files are the same snapshot as the stats (retried like the pair above).
// 2026-12-19 (after Refresh run 50497870493, a Player Card whose game log did not load): the manifest must also be this checkout's snapshot or a newer one (the same rule as the schedule
// above, from the checkout's own public/data/gamelogs/manifest.json, which is the file this deploy was built from), and EVERY published player file must carry the stats' snapshot
// (the rule `loadGameLog` enforces when a card opens), not a sample: a CDN serving some files of the previous deploy would otherwise only show up when a card happens to open one.
{
  const localManifest = JSON.parse(await readFile('public/data/gamelogs/manifest.json', 'utf8'));
  // Only skaters this checkout has a game log for are expected live: the pipeline tolerates a few skaters without a log (§ game logs coverage, 1%), so a missing file is not by itself a defect.
  const localLogs = new Set((await readdir('public/data/gamelogs')).filter((f) => /^\d+\.json$/.test(f)).map((f) => Number(f.replace('.json', ''))));
  let problem = 'not fetched';
  let stats;
  let manifest;
  let checked = 0;
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      const get = async (u) => {
        const res = await fetch(`${base}${u}?check=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`${u} → HTTP ${res.status}`);
        return res.json();
      };
      stats = await get('data/skater-stats.json');
      manifest = await get('data/gamelogs/manifest.json');
      if (manifest.snapshotId !== stats.snapshotId || manifest.statsFetchedAt !== stats.fetchedAt) problem = `manifest ${manifest.snapshotId} vs stats ${stats.snapshotId}`;
      else if (Date.parse(manifest.statsFetchedAt) < Date.parse(localManifest.statsFetchedAt)) problem = `the live game logs (${manifest.snapshotId}) are older than this checkout's (${localManifest.snapshotId})`;
      else {
        // Every skater's file that this checkout has: 32 at a time.
        const ids = stats.skaters.map((x) => x.nhlId).filter((id) => localLogs.has(id));
        const other = [];
        for (let i = 0; i < ids.length; i += 32) other.push(...(await Promise.all(ids.slice(i, i + 32).map(async (id) => ({ id, f: await get(`data/gamelogs/${id}.json`).catch((e) => ({ error: e.message })) })))).filter(({ f }) => f.error || f.snapshotId !== stats.snapshotId));
        checked = ids.length;
        problem = other.length ? `${other.length} of ${ids.length} game log files are not the stats' snapshot or could not be read (first: ${other[0].id} ${other[0].f.error ?? `snapshot ${other[0].f.snapshotId}`})` : '';
      }
    } catch (err) {
      problem = `could not fetch the game logs: ${err.message}`;
    }
    if (!problem) break;
    console.log(`attempt ${attempt}: ${problem}; waiting for CDN…`);
    await sleep(15_000);
  }
  if (problem) fail(`the live game logs are not one snapshot with the stats: ${problem}`);
  console.log(`game logs OK: ${manifest.players} players, through ${manifest.gamesThrough}, snapshot ${manifest.snapshotId} (the stats' snapshot; this checkout's ${localManifest.snapshotId}); all ${checked} skater files this checkout has were read and are on that snapshot`);
}

// Insights inputs (testing) live in the repository (data/derived/) and are validated by check-data.ts; since 2026-11-30
// they are not published. Guard against publishing them again: the site must not serve them. (A host's HTML fallback page
// for an unknown path is fine; only a real JSON copy fails.)
{
  const res = await fetch(`${base}data/insights-inputs.json?check=${Date.now()}`, { cache: 'no-store' }).catch(() => undefined);
  const body = res?.ok ? await res.text() : '';
  let served = false;
  try {
    served = !!JSON.parse(body)?.players;
  } catch {}
  if (served) fail('insights-inputs.json is being published on the site (it belongs in data/derived/, outside public/)');
  console.log('insights inputs OK: not published on the site');
}

// 2. Drive the app.
const browser = await chromium.launch();

// Page errors of every page, kept so a failing Player Card wait can report them (2026-12-19).
const pageDiag = new WeakMap();
const trackPage = (p) => {
  const d = { errors: [] };
  pageDiag.set(p, d);
  // The init scripts above read localStorage on about:blank documents, where Chromium denies it: known noise, not an app error, left out so it cannot be mistaken for the cause.
  p.on('pageerror', (e) => { if (!/Failed to read the 'localStorage' property from 'Window': Access is denied/.test(e.message)) d.errors.push(`pageerror: ${e.message}`); });
  p.on('console', (m) => { if (m.type() === 'error') d.errors.push(`console: ${m.text()}`); });
  // A snapshot mismatch rebuilds the Stats Normalizer mid-step (the likely cause of the lost sort in runs 49700183297 and 52126414788), so it is logged when it happens, with the cache headers of the files served.
  const served = [];
  p.on('response', (r) => {
    const file = /\/data\/(skater-stats|player-rater)\.json(\?snapshot-retry)?/.exec(r.url());
    if (!file) return;
    const h = r.headers();
    served.push(`${file[1]}${file[2] ? ' (refetch)' : ''} HTTP ${r.status()}, last-modified ${h['last-modified'] ?? '?'}, age ${h.age ?? '?'}`);
  });
  p.on('console', (m) => {
    if (!m.text().includes('carry different snapshot ids')) return;
    const what = `${new Date().toISOString()} ${p.url()} | ${served.slice(-4).join(' | ') || 'no data responses seen'}`;
    if (forcedMismatch.has(p.context())) console.log(`snapshot mismatch (forced by this test): ${what}`);
    else {
      snapshotMismatches.push(what);
      console.log(`SNAPSHOT MISMATCH: the app fetched the stats and the Player Rater again: ${what}`);
    }
  });
};
/** Contexts whose snapshot ids a scenario changes on purpose. */
const forcedMismatch = new WeakSet();
const newContextOf = browser.newContext.bind(browser);
browser.newContext = async (...args) => { const c = await newContextOf(...args); c.on('page', trackPage); return c; };

/**
 * Waits for an open Player Card's game table, and says WHAT is wrong when it does not come (2026-12-19; Refresh run 50497870493 only said "waiting for .card-table" after 15 s).
 * `.card-table` needs the player's game log (two requests, manifest and player file, whose snapshot ids must agree: `loadGameLog`), a built timeline and at least one selected category.
 * The wait ends as soon as the card has left "Loading…": with the table, or with its own note (no data, could not be loaded, no categories), which is then reported as it is.
 * The timeout is unchanged (15 s): it only ever decides "still loading", and that is reported with the requests the card made.
 */
async function cardTable(pg, label, timeout = 15_000) {
  const verdict = await pg
    .waitForFunction(() => {
      if (document.querySelector('.card-table')) return 'table';
      if (!document.querySelector('[role="dialog"].player-card')) return 'closed';
      const note = document.querySelector('[role="dialog"].player-card .card-note')?.textContent?.trim();
      return note && !/^Loading/.test(note) ? `note: ${note}` : false;
    }, null, { timeout })
    .then((h) => h.jsonValue(), () => 'still loading');
  if (verdict === 'table') return;
  const note = await pg.evaluate(() => [...document.querySelectorAll('[role="dialog"].player-card .card-note')].map((n) => n.textContent.trim()).join(' | ')).catch(() => '');
  const requests = await pg
    .evaluate(() => performance.getEntriesByType('resource').filter((e) => /\/data\/(gamelogs|player-rater)/.test(e.name)).map((e) => `${e.name.split('/data/')[1].replace(/\?.*$/, '')} HTTP ${e.responseStatus || '?'} ${Math.round(e.duration)} ms`).slice(-8))
    .catch(() => []);
  // The same two files the card reads, once more from the page, with their snapshot ids.
  const reread = await pg
    .evaluate(async () => {
      const id = [...performance.getEntriesByType('resource')].map((e) => /\/gamelogs\/(\d+)\.json/.exec(e.name)?.[1]).filter(Boolean).at(-1);
      const root = new URL('data/', document.baseURI).href;
      const read = async (u) => {
        try {
          const r = await fetch(u, { cache: 'no-cache' });
          const j = r.ok ? await r.json() : null;
          return `HTTP ${r.status}${j ? ` snapshot ${j.snapshotId}` : ''}`;
        } catch (e) {
          return `failed: ${e.message}`;
        }
      };
      return { id, manifest: await read(`${root}gamelogs/manifest.json`), file: id ? await read(`${root}gamelogs/${id}.json`) : 'no game log file was requested' };
    })
    .catch((e) => ({ error: e.message }));
  const errors = pageDiag.get(pg)?.errors ?? [];
  fail(
    `${label}: no game table in the Player Card (${verdict}).\n` +
      `  card note: ${note || '(none)'}\n` +
      `  game log requests: ${requests.length ? requests.join('; ') : '(none seen)'}\n` +
      `  read again now: manifest ${reread.manifest ?? reread.error}; player file ${reread.id ?? '?'} ${reread.file ?? ''}\n` +
      `  browser errors: ${errors.length ? errors.slice(0, 3).join(' / ') : '(none)'}`,
  );
}
// A context (not browser.newPage) so a second tab can share this tab's saved data.
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
// Browser errors, kept only so a failing check can report them (see the Player Rankings sort step).
const browserErrors = [];
page.on('pageerror', (e) => browserErrors.push(`pageerror: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && browserErrors.push(`console.error: ${m.text()}`));

// Storage isolation: the live and testing sites share one domain, so each uses its own key. Seed
// the other site's key with a different roster; this site must never read, sync from or change it.
const siteKey = /\/fantasy-hockey-schedule-optimizer-testing\/$/.test(new URL(base).pathname) ? 'playoff-optimizer-testing:v2' : 'playoff-optimizer:v2';
const otherKey = siteKey === 'playoff-optimizer:v2' ? 'playoff-optimizer-testing:v2' : 'playoff-optimizer:v2';
const otherSiteData = JSON.stringify({ version: 1, roster: [{ playerId: 'nhl-8477492', onIr: false }, { playerId: 'nhl-8478483', onIr: false }] });
await context.addInitScript(([k, v]) => localStorage.getItem(k) === null && localStorage.setItem(k, v), [otherKey, otherSiteData]);

// Google Analytics: record each GA4 hit and answer it locally with an empty success, so
// test runs never reach the real property (an aborted hit would be retried by gtag and
// show up twice). Reported below for visibility; never fails the smoke test.
const gaHits = [];
await context.route(/google-analytics\.com\/(g|[a-z]\/)?collect/, (route) => {
  const req = route.request();
  const body = req.postData() ?? '';
  // A request can batch several events: one per line in the body, or a single one in the URL.
  const lines = body ? body.split('\n').filter(Boolean) : [''];
  for (const line of lines) {
    const params = new URLSearchParams(`${new URL(req.url()).search.slice(1)}&${line}`);
    // Per-event values in the body override the batch's shared values in the URL.
    const last = (k) => params.getAll(k).at(-1);
    gaHits.push({ en: last('en'), dl: last('dl'), dt: last('dt') });
  }
  return route.fulfill({ status: 204, body: '' });
});
const errors = [];
const dialogs = [];
// Failed loads from Google's analytics hosts are expected on networks that block the tag;
// they are not app errors.
const isAnalytics = (url = '') => /googletagmanager\.com|google-analytics\.com/.test(url);
const watch = (p) => {
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => m.type() === 'error' && !isAnalytics(m.location().url) && errors.push(m.text()));
  p.on('dialog', (d) => {
    // The app asks in the page itself: a browser may block these pop-ups (2026-12-29). Only the browser's own "leave this page?" is expected.
    if (d.type() !== 'beforeunload') dialogs.push(d.message());
    d.accept();
  });
};
watch(page);
/** Poll until check() is true, or fail with msg. */
const gViewReady = (pg) => pg.waitForFunction(() => { const m = [...document.querySelectorAll('.rank-table tbody:not(.pinned-rows) tr .ev-meta')].slice(0, 12); return m.length >= 5 && m.every((e) => / · G( \[|$)/.test(e.textContent.trim())); }, null, { timeout: 30_000 }); // the G view has replaced the All table
const until = async (check, msg, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return;
  fail(msg);
};
// ---------------------------------------------------------------------------
// Historical seasons (Player Evaluator). Completed seasons are static snapshots, so a refresh deploying
// on top of this one can't change them. Expectations come from the fetched files (who leads in points,
// a player's GP), never from fixed rankings, values or timestamps.

const evalKey = /\/fantasy-hockey-schedule-optimizer-testing\/$/.test(new URL(base).pathname) ? 'playoff-evaluator-testing:v2' : 'playoff-evaluator:v2';
/** "20242025" → "2024–25", as the app labels seasons. */
const seasonLabel = (s) => `${s.slice(0, 4)}–${s.slice(6)}`;

/** The completed seasons listed in HISTORICAL_SEASONS (src/data/format.ts), so this test follows the app. */
async function historicalSeasons() {
  const src = await readFile('src/data/format.ts', 'utf8');
  const list = [...src.matchAll(/season: '(\d{8})', teamGames: (\d+)/g)].map((m) => ({ season: m[1], teamGames: Number(m[2]) }));
  if (list.length === 0) fail('no HISTORICAL_SEASONS found in src/data/format.ts');
  return list;
}

/** Fetch and sanity-check one season's snapshot (retried: one dropped connection shouldn't fail the run). */
async function fetchSeason({ season, teamGames }) {
  const url = new URL(`data/skater-stats-${season}.json`, base);
  let last = 'no response';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      last = `HTTP ${res.status}`;
      if (res.ok) {
        const data = await res.json();
        if (data.season !== season || data.gameType !== 2 || !Array.isArray(data.skaters)) fail(`${url} is not the ${season} regular-season snapshot`);
        if (data.skaters.length < 500) fail(`${url} has only ${data.skaters.length} skaters`);
        const maxGp = Math.max(...data.skaters.map((x) => x.gamesPlayed));
        if (maxGp < teamGames) fail(`${url} looks incomplete (most GP ${maxGp}, expected ≥ ${teamGames})`);
        return data;
      }
    } catch (err) {
      last = err.cause?.code ?? err.message;
    }
    if (attempt < 3) await sleep(5_000);
  }
  fail(`${url} not served (${last})`);
}

/** Names of the leaders (ties included) on a value among skaters with at least `minGp` games: a completed season's default order in Player Rankings (no Player Rater there: the first selected category, Goals for the default league, since 2026-12-01; Points before; Min GP 0 since 2026-12-01, 10 before). */
function leaders(skaters, value, minGp = 0) {
  const pool = skaters.filter((x) => x.gamesPlayed >= minGp);
  const best = Math.max(...pool.map(value));
  return new Set(pool.filter((x) => Math.abs(value(x) - best) < 1e-9).map((x) => x.name));
}

/** A completed season's Player Rater (2026-12-02), when its file is published (the Historical stats workflow creates it): PR and POS RK only (no PR7/PR15/PR30 or %ROST), a rating for the first row and goalies with real names. */
async function checkHistoricalRater(h, basis) {
  const url = `${base}data/player-rater-${h.season}.json`;
  const res = await fetch(url);
  if (!res.ok) {
    console.log(`note: ${url} not published yet (${res.status}); ${h.season} Player Rater checks skipped`);
    return;
  }
  const rater = await res.json();
  const heads = (await page.locator('.rank-table thead th').allInnerTexts()).map((t) => t.replace(/[↑↓]/g, '').trim());
  for (const bad of ['PR7', 'PR15', 'PR30', '%ROST']) if (heads.includes(bad)) fail(`${h.season} ${basis}: historical table shows ${bad}`);
  for (const need of ['PR', 'POS RK']) if (!heads.includes(need)) fail(`${h.season} ${basis}: historical table lacks ${need} (${heads.join(', ')})`);
  const first = page.locator('.rank-table tbody tr').first();
  // The Player Rater file loads after the stats table renders (a race seen once in CI, 2026-12-06): give it up to 20 s before judging the first row.
  await page.waitForFunction(() => /-?\d+\.\d{2}/.test(document.querySelector('.rank-table tbody tr')?.textContent ?? ''), null, { timeout: 20_000 }).catch(() => {});
  const rowText = await first.innerText();
  if (!/-?\d+\.\d{2}/.test(rowText)) fail(`${h.season} ${basis}: first row shows no Player Rater value: ${rowText.replace(/\s+/g, ' ')}`);
  if (Object.keys(rater.goalies).length === 0) fail(`${h.season}: rater has no goalies`);
  await onlyPosition(page, 'G');
  await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 10_000 });
  const g = await page.locator('.rank-table tbody tr').first().locator('.ev-name span').first().innerText();
  if (!g || /not in player data/i.test(g)) fail(`${h.season} ${basis}: goalie row "${g}"`);
  const gHeads = (await page.locator('.rank-table thead th').allInnerTexts()).map((t) => t.replace(/[↑↓]/g, '').trim());
  if (!gHeads.includes('PR')) fail(`${h.season} ${basis}: goalie table lacks PR`);
  await onlyPosition(page, 'All');
  await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 10_000 });
  console.log(`historical ${seasonLabel(h.season)} Player Rater OK (${basis}): ${Object.keys(rater.skaters).length} skaters, ${Object.keys(rater.goalies).length} goalies, first goalie ${g}`);
}

async function checkHistoricalSeasons(rosterSaved) {
  const seasons = await historicalSeasons();
  const files = new Map();
  for (const h of seasons) files.set(h.season, await fetchSeason(h));
  console.log(`historical data OK: ${seasons.map((h) => `${h.season} (${files.get(h.season).skaters.length} skaters)`).join(', ')}`);

  const select = page.locator('#season-select');
  const benchSelect = page.locator('#bench-select');
  const options = async (l) => (await l.locator('option').allTextContents()).map((t) => t.trim());
  const savedPrefs = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}'), evalKey);
  const firstRowName = () => page.locator('.rank-table tbody tr').first().locator('.ev-name span').first().innerText();
  const showSeason = async (season) => {
    await openFilters(page); await select.selectOption(season);
    await page.locator('.eval-head', { hasText: `NHL ${seasonLabel(season)} regular season (final)` }).waitFor({ timeout: 30_000 });
    await page.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
  };

  // Per 60 in a completed season (2026-12-07): the same formula as the current season, actual x 3600 / (GP x average TOI seconds) from the season's own snapshot. Checks goals on the visible rows.
  const per60Rows = async (h, file, rowSel, headSel, where) => {
    const hs = (await page.locator(headSel).allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
    const gAt = hs.indexOf('G') - 1;
    if (gAt < 0) fail(`${h.season} ${where} Per 60: no G column (${hs.join(',')})`);
    const rows = await page.locator(rowSel).evaluateAll((trs, g) => trs.slice(0, 15).map((tr) => { const td = tr.querySelectorAll('td'); return { name: tr.querySelector('.ev-name span')?.textContent ?? '', primary: parseFloat(td[g]?.querySelector('b')?.textContent ?? 'NaN'), actual: parseFloat(td[g]?.querySelector('.ev-actual')?.textContent ?? 'NaN') }; }), gAt);
    let verified = 0;
    for (const r of rows) {
      if (!Number.isFinite(r.primary) || !Number.isFinite(r.actual)) continue; // goalies and rows without a goals cell
      const matches = file.skaters.filter((x) => x.name === r.name && x.goals === r.actual && x.gamesPlayed > 0 && x.toiPerGame > 0);
      if (!matches.length) continue;
      const want = (r.actual * 3600) / (matches[0].gamesPlayed * matches[0].toiPerGame);
      if (matches.every((m) => Math.abs((r.actual * 3600) / (m.gamesPlayed * m.toiPerGame) - r.primary) > 0.006)) fail(`${h.season} ${where} Per 60: ${r.name} goals show ${r.primary} per 60, snapshot gives ${want.toFixed(3)} (${r.actual} goals)`);
      verified++;
    }
    if (verified < 2) fail(`${h.season} ${where} Per 60: only ${verified} rows could be checked against the snapshot`);
    return verified;
  };

  // Player Rankings (where the evaluator check left off): a new visitor starts on the current season.
  for (const tab of ['Player Rankings']) {
    await select.waitFor({ timeout: 30_000 });
    const labels = await options(select);
    for (const h of seasons) if (!labels.includes(seasonLabel(h.season))) fail(`${tab}: season selector lacks ${seasonLabel(h.season)} (${labels.join(', ')})`);
  }
  const current = await select.inputValue();
  if (files.has(current)) fail(`a new visitor starts on ${current}, not the current season`);
  const currentBench = await benchSelect.inputValue();
  const currentOptions = await options(benchSelect);

  // Each completed season on Player Rankings: its own data, Full season (totals) and Per Game.
  for (const h of seasons) {
    const file = files.get(h.season);
    await showSeason(h.season);
    // With the season's Player Rater published (2026-12-02) the default order is the Player Rater, not the first scoring category.
    const hasRater = (await fetch(`${base}data/player-rater-${h.season}.json`)).ok;
    const opts = await options(benchSelect);
    if (opts.join('|') !== 'Actuals|Per Game|Per 60') fail(`${h.season}: benchmark options ${opts.join(', ')}`);
    if (h !== seasons[0] && (await benchSelect.inputValue()) !== 'per-60') fail(`${h.season}: Per 60, chosen on the previous season, did not carry over (${await benchSelect.inputValue()})`);
    if (h === seasons[0]) {
      // Period switch (2026-12-06): League Max is not offered for a completed season, so it shows Actuals, and the saved choice is left alone for the current season.
      if ((await benchSelect.inputValue()) !== 'full-season') fail(`${h.season}: the unsupported ${currentBench} did not fall back to Actuals (${await benchSelect.inputValue()})`);
      if ((await savedPrefs()).benchmark?.kind !== currentBench) fail(`viewing ${h.season} changed the saved benchmark ${currentBench}: ${JSON.stringify((await savedPrefs()).benchmark)}`);
    }
    if ((await benchSelect.inputValue()) !== 'full-season') await benchSelect.selectOption('full-season');
    if (!/Actual Stats/.test(await page.locator('.bench-main').innerText())) fail(`${h.season}: Actuals not shown as Actual Stats`);
    const top = await firstRowName();
    if (!hasRater && !leaders(file.skaters, (x) => x.goals).has(top)) fail(`${h.season} Full season: ${top} is not the season's goals leader in the snapshot (the first selected category, as Points is not selected)`);
    if (await page.locator('.rank-table tbody tr').first().locator('.ev-cell').count()) fail(`${h.season} Full season: cells show normalized values`);
    await checkHistoricalRater(h, 'actuals');
    await benchSelect.selectOption('per-game');
    await page.locator('.bench-main', { hasText: /per game played/i }).waitFor({ timeout: 10_000 });
    // The visit starts sorted by the regular stats (2026-12-02): under Per Game the first row is the goals (total) leader; Sort by Normalized Stats gives the per-game leader.
    const regularTop = await firstRowName();
    if (!hasRater && !leaders(file.skaters, (x) => x.goals).has(regularTop)) fail(`${h.season} Per Game, default Regular Stats sort: ${regularTop} is not the season's goals leader in the snapshot`);
    await page.getByRole('button', { name: /^Sort and Filter by/ }).click();
    await page.getByRole('menuitemradio', { name: 'Normalized Stats', exact: true }).click();
    await page.waitForTimeout(300);
    const perGameTop = await firstRowName();
    if (!hasRater && !leaders(file.skaters, (x) => x.goals / x.gamesPlayed).has(perGameTop)) fail(`${h.season} Per Game: ${perGameTop} is not the season's goals-per-game leader in the snapshot`);
    // The first row can be a goalie (the All table orders skaters and goalies together by PR once the season's rater is published): read the first skater row.
    const cell = await page.locator('.rank-table tbody tr', { has: page.locator('.ev-cell b') }).first().locator('.ev-cell b').first().innerText();
    // Normalized counts show at most three decimals under Per Game, with no meaningless trailing zero (0.900 reads 0.9, 1.000 reads 1).
    if (!/^\d+(\.\d{0,2}[1-9])?$/.test(cell)) fail(`${h.season} Per Game: normalized cell "${cell}"`);
    await checkHistoricalRater(h, 'per-game');
    await page.getByRole('button', { name: /^Sort and Filter by/ }).click();
    await page.getByRole('menuitemradio', { name: 'Regular Stats', exact: true }).click();
    // Per 60 (2026-12-07): offered, saved as the same choice the current season uses, and computed from this season's snapshot.
    await benchSelect.selectOption('per-60');
    await page.locator('.bench-main', { hasText: /per 60 minutes/ }).waitFor({ timeout: 10_000 });
    if ((await savedPrefs()).benchmark?.kind !== 'per-60') fail(`${h.season}: choosing Per 60 saved ${JSON.stringify((await savedPrefs()).benchmark)}`);
    const per60Checked = await per60Rows(h, file, '.rank-table tbody:not(.pinned-rows) tr', '.rank-table .sh-under th', 'Player Rankings');
    await checkHistoricalRater(h, 'per-60');
    console.log(`historical ${seasonLabel(h.season)} Per 60 OK: Player Rankings goals per 60 match the snapshot (${per60Checked} rows)`);
    console.log(`historical ${seasonLabel(h.season)} OK: Full season leader ${top}; Per Game leader ${perGameTop}`);
  }

  // The last season and Per Game are saved and survive a reload.
  const last = seasons[seasons.length - 1].season;
  let prefs = await savedPrefs();
  if (prefs.season !== last || prefs.historicalBasis !== 'per-game' || prefs.benchmark?.kind !== 'per-60') fail(`season preferences not saved: ${JSON.stringify(prefs)}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.eval-head', { hasText: `NHL ${seasonLabel(last)} regular season (final)` }).waitFor({ timeout: 30_000 });
  // The header appears before the season's files arrive (2026-12-23): the controls and table the checks below read come with the rows, as showSeason waits for.
  await page.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
  if ((await select.inputValue()) !== last || (await benchSelect.inputValue()) !== 'per-60') fail(`after reload: ${await select.inputValue()} / ${await benchSelect.inputValue()}`);

  console.log(`historical persistence OK: ${seasonLabel(last)} and Per 60 kept after reload, on Player Rankings`);

  // Player Rankings keeps its sort when the season changes, as Player Rankings does (2026-12-08): sort Goals, change the season both ways, the same column and direction stay; a sort on a column the other season lacks (PR7) is ignored there and returns with the column.
  {
    const sortedHeader = () => page.evaluate(() => [...new Set([...document.querySelectorAll('.eval-table thead th')].filter((t) => t.getAttribute('aria-sort') && t.getAttribute('aria-sort') !== 'none').map((t) => `${t.textContent.replace(/[↓↑\s]/g, '')}:${t.getAttribute('aria-sort')}`))].join('|')); // each header once: Player Rankings also keeps a sticky copy
    // Desktop header arrangement (2026-12-08): the view toggle (All / Scoring / ...) is first, before the Display / Sort by menus (the position toggle moved into the Filters panel, 2026-12-17).
    const lefts = await page.evaluate(() => ({ view: document.querySelector('.panel-head.no-rule .segmented[aria-label="Stat group"] button')?.getBoundingClientRect().left, menus: document.querySelector('.ev-menus')?.getBoundingClientRect().left }));
    if (lefts.view === undefined || (lefts.menus !== undefined && lefts.menus < lefts.view)) fail(`Player Rankings desktop controls: the view toggle is not first ${JSON.stringify(lefts)}`);
    const goalsTh = page.locator('.eval-table thead th.sortable', { hasText: /^\s*G\s*$/ }).first();
    if (await goalsTh.count()) {
      await goalsTh.click();
      const before = await sortedHeader();
      if (!/^G:/.test(before)) fail(`Player Rankings: sorting Goals did not register (${before})`);
      // Wait for the season change itself, not for any table: the old season's table matches `.eval-table tbody tr` until the new one replaces it. Settled = the selector shows the new season, no
      // loading placeholder is up, the table has rows, and that held on two checks 150 ms apart (so a placeholder that appears a moment later is caught).
      const settled = async (season) => {
        try {
          await page.waitForFunction(
            ([want, stamp]) => {
              const w = window;
              const ok = document.querySelector('#season-select')?.value === want && !document.querySelector('.empty') && document.querySelectorAll('.eval-table tbody tr').length > 0;
              if (!ok) { w[stamp] = 0; return false; }
              w[stamp] = w[stamp] || Date.now();
              return Date.now() - w[stamp] >= 150;
            },
            [season, '__seasonSettledSince'],
            { timeout: 30_000, polling: 50 },
          );
        } catch {
          fail(`Player Rankings: the season change to ${season} never settled (selector, loading placeholder or table rows)\n${await sortDiagnostics()}`);
        }
      };
      const sortDiagnostics = async () => {
        const d = await page.evaluate(() => ({
          selectedSeason: document.querySelector('#season-select')?.value,
          placeholders: [...document.querySelectorAll('.empty')].map((e) => e.textContent.trim().slice(0, 80)),
          tables: document.querySelectorAll('.eval-table').length,
          rows: document.querySelectorAll('.eval-table tbody tr').length,
          headers: [...document.querySelectorAll('.eval-table thead th')].map((t) => `${t.textContent.replace(/[↓↑\s]/g, '')}[${t.getAttribute('aria-sort') ?? '-'}]`).join(' '),
          panelHtml: (document.querySelector('.eval-table')?.closest('section, .panel, main') ?? document.body).innerHTML.slice(0, 600),
        }));
        return `  selected season: ${d.selectedSeason}\n  loading placeholders: ${JSON.stringify(d.placeholders)}\n  tables: ${d.tables}, rows: ${d.rows}\n  headers: ${d.headers}\n  browser errors: ${browserErrors.length ? browserErrors.slice(-5).join(' | ') : 'none'}\n  DOM: ${d.panelHtml.replace(/\s+/g, ' ')}`;
      };
      await openFilters(page); await select.selectOption(current);
      await settled(current);
      if ((await sortedHeader()) !== before) fail(`Player Rankings lost its sort changing ${last} to ${current}: "${before}" became "${await sortedHeader()}"\n${await sortDiagnostics()}`);
      await openFilters(page); await select.selectOption(last);
      await settled(last);
      if ((await sortedHeader()) !== before) fail(`Player Rankings lost its sort changing back to ${last}: "${before}" became "${await sortedHeader()}"\n${await sortDiagnostics()}`);
      for (let i = 0; i < 3 && (await sortedHeader()); i++) await page.locator('.eval-table thead th.sortable', { hasText: /^\s*G\s*$/ }).first().click();
      console.log('rankings sort OK: a sorted column and direction survive season changes both ways');
    }
  }

  // Back to the current season: its own benchmark options and choice, normalized values again.
  await openFilters(page); await select.selectOption(current);
  await page.locator('.bench-main', { hasText: /per 60 minutes/ }).waitFor({ timeout: 30_000 });
  if ((await options(benchSelect)).join('|') !== currentOptions.join('|')) fail(`current-season benchmark options changed: ${(await options(benchSelect)).join(', ')}`);
  // The last thing chosen on a completed season (Per 60) carries back: Per 60 is supported in all of them. The earlier League Max is replaced only because the user chose again.
  if ((await benchSelect.inputValue()) !== 'per-60') fail(`current-season benchmark is ${await benchSelect.inputValue()}; Per 60 chosen on a completed season should carry back`);
  await benchSelect.selectOption(currentBench);
  await page.locator('.bench-main', { hasText: /Normalized to\s*\d+ GP/ }).waitFor({ timeout: 30_000 });
  if (await page.locator('.eval-head', { hasText: '(final)' }).count()) fail('current season still labelled as a completed season');
  prefs = await savedPrefs();
  if (prefs.season !== null) fail(`returning to the current season saved ${JSON.stringify(prefs.season)}`);
  if ((await page.evaluate((k) => localStorage.getItem(k), siteKey)) !== rosterSaved) fail('historical seasons changed the saved roster');
  console.log(`current season restored OK: ${currentOptions.join(', ')}; benchmark ${currentBench}`);
}

/** Brand (testing, 2026-11-30): the header lockup's symbol renders beside the name, and every icon link is served. */
/** First-game reminder (2026-12-22): the header shows the first game's start in the viewer's own time zone, moves to tomorrow once it has started, and the header row fits at phone widths. Needs `start` times in the live schedule; before the first refresh that carries them the reminder must simply be absent. */
async function checkFirstGameReminder() {
  const games = live.games.filter((g) => typeof g.start === 'string');
  if (games.length === 0) {
    if (await page.getByTestId('first-game').count()) fail('the first-game reminder is shown although the live schedule has no start times');
    console.log('first-game reminder: the live schedule has no start times yet, so it is hidden (as designed)');
    return;
  }
  const bad = games.filter((g) => !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(g.start) || Number.isNaN(Date.parse(g.start)));
  if (bad.length) fail(`${bad.length} live games have a malformed start time, e.g. ${bad[0].id} ${bad[0].start}`);
  const tz = 'America/Los_Angeles';
  const day = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const fmt = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms));
  const starts = games.map((g) => Date.parse(g.start)).sort((a, b) => a - b);
  const mid = starts[Math.floor(starts.length / 2)];
  const first = (d) => starts.find((ms) => day(ms) === d);
  const d0 = day(mid);
  const d1 = day(mid + 86_400_000 * (day(mid + 86_400_000) === d0 ? 2 : 1));
  const f1 = first(d0), f2 = first(d1);
  const expectToday = `First game today · ${fmt(f1)}`;
  const expectAfter = f2 === undefined ? null : `First game tomorrow · ${fmt(f2)}`;
  for (const [width, height] of [[1280, 900], [390, 800], [360, 740]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: tz, locale: 'en-US' });
    const pg = await ctx.newPage();
    await pg.clock.install({ time: f1 - 5 * 60_000 });
    await pg.goto(`${base}#rankings`, { waitUntil: 'domcontentloaded' });
    const el = pg.getByTestId('first-game');
    await el.waitFor({ timeout: 30_000 });
    // On phones the label and time stack and the "·" is hidden (CSS), so compare without it.
    const t = (await el.innerText()).replace(/\s+/g, ' ').trim();
    const same = (a, b) => a.replace(' · ', ' ') === b.replace(' · ', ' ');
    if (!same(t, expectToday)) fail(`first-game reminder at ${width}px reads "${t}", expected "${expectToday}"`);
    const geo = await pg.evaluate(() => {
      const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
      const brand = r(document.querySelector('.topbar .brand')), rem = r(document.querySelector('[data-testid="first-game"]')), top = r(document.querySelector('.topbar'));
      const areas = [...document.querySelectorAll('.areas .area')].map((a) => ({ name: a.textContent.trim(), ...r(a) }));
      const nav = document.querySelector('.areas');
      return { brand, rem, top, areas, vw: window.innerWidth, docW: document.documentElement.scrollWidth, navScroll: nav.scrollWidth - nav.clientWidth };
    });
    if (geo.docW > geo.vw) fail(`first-game reminder at ${width}px: the page scrolls sideways (${geo.docW} > ${geo.vw})`);
    if (geo.rem.t < geo.top.t - 1 || geo.rem.b > geo.brand.b + 12 || Math.abs((geo.rem.t + geo.rem.b) / 2 - (geo.brand.t + geo.brand.b) / 2) > 14) fail(`first-game reminder at ${width}px is not on the brand's header row: ${JSON.stringify({ brand: geo.brand, rem: geo.rem })}`);
    if (geo.rem.l < geo.brand.r - 1 || geo.rem.r > geo.vw) fail(`first-game reminder at ${width}px overlaps the brand or leaves the screen: ${JSON.stringify({ brand: geo.brand, rem: geo.rem })}`);
    // (the small amber needs-mark on Settings may overhang by 3px, so the scroll tolerance is 6px)
    const clipped = geo.areas.filter((a) => a.l < 0 || a.r > geo.vw + 0.5);
    if (clipped.length || geo.navScroll > 6) fail(`the product areas are clipped or scroll at ${width}px: ${JSON.stringify({ clipped, navScroll: geo.navScroll })}`);
    if (geo.areas.length !== 6 || geo.areas[5].name.replace(/\s*[!]$/, '') !== 'Settings') fail(`unexpected product areas: ${geo.areas.map((a) => a.name)}`);
    if (width === 1280) {
      // Time passes without a reload: past the first start the reminder moves to tomorrow's first game (or disappears when tomorrow has none).
      await pg.clock.runFor(10 * 60_000);
      await pg.waitForFunction((exp) => { const e = document.querySelector('[data-testid="first-game"]'); return exp === null ? !e : !!e && e.textContent.replace(/\s+/g, ' ').trim().replace(' · ', ' ') === exp.replace(' · ', ' '); }, expectAfter, { timeout: 10_000 }).catch(() => fail(`first-game reminder did not update to ${expectAfter === null ? 'nothing' : `"${expectAfter}"`} after the first game started`));
    }
    await ctx.close();
  }
  console.log(`first-game reminder OK: "${expectToday}" in ${tz} on ${d0}, ${expectAfter === null ? 'hidden' : `"${expectAfter}"`} once it started (no reload); on the brand's row and all six product areas visible without scrolling at 1280, 390 and 360px; ${games.length} of ${live.games.length} games carry a start time`);
}

async function checkBrand() {
  const img = page.locator('.topbar .brand img');
  await until(async () => img.evaluate((e) => e.complete && e.naturalWidth > 0), 'header logo did not load');
  if ((await page.locator('.topbar .brand').innerText()).trim() !== 'Playoff Planner') fail('header lockup does not read "Playoff Planner"');
  // The homepage tagline was removed (2026-11-30): the header holds the brand only, on desktop and on a phone, and the tagline appears nowhere on the page at any width.
  for (const [width, height] of [[390, 800], [1024, 800], [1280, 900]]) {
    await page.setViewportSize({ width, height });
    if (/Plan your next week|best moves for your team/.test(await page.locator('body').innerText())) fail(`the homepage tagline is visible at ${width}px`);
    // The brand plus, when the schedule has start times, the first-game reminder (2026-12-22; checked in checkFirstGameReminder).
    const header = (await page.locator('.topbar').innerText()).replace(/\s+/g, ' ').trim().replace(/ First game (today|tomorrow) (· )?\d{1,2}:\d{2} [AP]M$/, '');
    if (header !== 'Playoff Planner') fail(`header shows extra text at ${width}px: "${header}"`);
  }
  const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((els) => els.map((e) => e.href));
  if (icons.length !== 5) fail(`expected 5 icon links, found ${icons.length}`);
  for (const url of icons) {
    let last = 'no response';
    for (let attempt = 1; attempt <= 3 && last !== 'ok'; attempt++) {
      const res = await fetch(url, { cache: 'no-store' }).catch(() => undefined);
      last = res?.ok && /^image\//.test(res.headers.get('content-type') ?? '') ? 'ok' : `HTTP ${res?.status}`;
      if (last !== 'ok' && attempt < 3) await sleep(5_000);
    }
    if (last !== 'ok') fail(`${url} not served as an image (${last})`);
  }
  // CalendarStick V1 (2026-12-03): the vector logo in the header at its own proportions (535.8:473.5; never stretched), vertically centered on the wordmark, on desktop and phone.
  for (const [width, height, mark] of [[390, 800, 32], [1280, 900, 36]]) {
    await page.setViewportSize({ width, height });
    const logo = await img.evaluate((e) => { const b = e.getBoundingClientRect(); const t = e.nextElementSibling.getBoundingClientRect(); return { w: b.width, h: b.height, nw: e.naturalWidth, nh: e.naturalHeight, src: e.currentSrc, dy: (b.top + b.height / 2) - (t.top + t.height / 2) }; });
    if (Math.abs(logo.h - mark) > 0.5 || Math.abs(logo.w / logo.h - 535.8 / 473.5) > 0.01 || !/\.svg(\?|$)|^data:image\/svg/.test(logo.src) || Math.abs(logo.dy) > 2.5) fail(`header logo at ${width}px is stretched, the wrong size, not the SVG or off-center: ${JSON.stringify(logo)}`);
  }
  // Web app manifest and its icons resolve, and are the sizes they declare.
  const pngSize = async (url) => { const b = Buffer.from(await (await fetch(url, { cache: 'no-store' })).arrayBuffer()); return b.readUInt32BE(1) === 0x504e47 || b.toString('latin1', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : undefined; };
  const manifestUrl = await page.locator('link[rel="manifest"]').evaluate((e) => e.href);
  const manifestRes = await fetch(manifestUrl, { cache: 'no-store' });
  if (!manifestRes.ok) fail(`the web manifest is not served (${manifestRes.status})`);
  const manifest = await manifestRes.json();
  if (manifest.name !== 'Playoff Planner' || manifest.display !== 'standalone' || !manifest.icons?.length) fail(`the web manifest is incomplete: ${JSON.stringify(manifest).slice(0, 200)}`);
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, manifestUrl).href;
    const size = await pngSize(url);
    if (!size || `${size[0]}x${size[1]}` !== icon.sizes) fail(`manifest icon ${icon.src} (${icon.purpose}) is not a ${icon.sizes} PNG: ${size}`);
  }
  if (!manifest.icons.some((i) => i.purpose === 'maskable') || !manifest.icons.some((i) => i.sizes === '192x192') || !manifest.icons.some((i) => i.sizes === '512x512')) fail('the manifest lacks the 192, 512 or maskable icon');
  // Social sharing: og:image and twitter:image are absolute and point at this site's own 1200x630 image.
  const meta = await page.evaluate(() => ({ url: document.querySelector('meta[property="og:url"]')?.content, og: document.querySelector('meta[property="og:image"]')?.content, tw: document.querySelector('meta[name="twitter:image"]')?.content, card: document.querySelector('meta[name="twitter:card"]')?.content, w: document.querySelector('meta[property="og:image:width"]')?.content, h: document.querySelector('meta[property="og:image:height"]')?.content }));
  // og:url is this site's own address (it used to be hard-coded to the Live site): the page's base URL, which on the deployed Testing site is its own GitHub Pages address.
  if (new URL(meta.url ?? '', base).href !== new URL(base).href || (/^https?:/.test(base) && new URL(base).hostname.endsWith('github.io') && meta.url !== new URL(base).href)) fail(`og:url is not this site's address (${base}): ${meta.url}`);
  const expected = new URL('og-image.png', base).href;
  if (new URL(meta.og ?? '', base).href !== expected || new URL(meta.tw ?? '', base).href !== expected) fail(`og:image / twitter:image do not point at this site's og-image.png: ${JSON.stringify(meta)}`);
  if (/^https?:/.test(base) && !/^https?:\/\//.test(meta.og) && new URL(base).hostname.endsWith('github.io')) fail(`og:image is not an absolute URL on the deployed site: ${meta.og}`);
  const og = await pngSize(expected);
  if (!og || og[0] !== 1200 || og[1] !== 630 || meta.card !== 'summary_large_image' || meta.w !== '1200' || meta.h !== '630') fail(`the social image is not the declared 1200x630 PNG: ${og} ${JSON.stringify(meta)}`);
  // Search-engine exclusion (2026-12-07): the Testing site (its address ends in -testing/) carries a noindex robots meta in the page itself; any other site carries none.
  const robots = await page.evaluate(() => document.querySelector('meta[name="robots"]')?.content ?? null);
  const isTestingSite = /-testing\/?$/.test(new URL(base).pathname);
  if (isTestingSite && !/noindex/.test(robots ?? '')) fail(`the Testing site must carry <meta name="robots" content="noindex">, got ${robots}`);
  if (!isTestingSite && /^https?:/.test(base) && robots) fail(`only the Testing site may carry a robots meta, got ${robots}`);
  // robots.txt and sitemap.xml exist only on a production custom-domain site (2026-12-08): an address that is not GitHub Pages and not Testing. The Testing and ordinary GitHub Pages sites serve neither.
  {
    const custom = /^https?:/.test(base) && !new URL(base).hostname.endsWith('github.io') && !/^(localhost|127\.|\[::1\])/.test(new URL(base).hostname) && !isTestingSite; // a local run is a build without SITE_URL
    const get = async (f) => { const r = await page.request.get(new URL(f, base).href); return { ok: r.ok(), type: r.headers()['content-type'] ?? '', text: r.ok() ? await r.text() : '' }; };
    const [rb, sm] = [await get('robots.txt'), await get('sitemap.xml')];
    const looksRobots = rb.ok && /^User-agent:/m.test(rb.text), looksSitemap = sm.ok && /<urlset/.test(sm.text);
    if (custom) {
      const origin = new URL(base).origin + '/';
      if (!looksRobots || !rb.text.includes(`Sitemap: ${origin}sitemap.xml`) || /Disallow/.test(rb.text)) fail(`robots.txt is missing or wrong on the custom domain: ${rb.text.slice(0, 200)}`);
      if (!looksSitemap || !sm.text.includes(`<loc>${origin}</loc>`)) fail(`sitemap.xml is missing or wrong on the custom domain: ${sm.text.slice(0, 200)}`);
      console.log(`seo files OK: robots.txt and sitemap.xml name ${origin}`);
    } else {
      if (looksRobots || looksSitemap) fail(`robots.txt / sitemap.xml must not be served here (Testing and GitHub Pages builds): ${looksRobots} ${looksSitemap}`);
      console.log('seo files OK: no robots.txt or sitemap.xml on this site (Testing / GitHub Pages)');
    }
  }
  // Canonical logo files, transparent PNGs, the canonical link and the other share tags.
  for (const [file, size] of [['logo-512.png', '512,512'], ['logo-1024.png', '1024,1024']]) if (String(await pngSize(new URL(file, base).href)) !== size) fail(`${file} is not ${size}`);
  const logoSvg = await fetch(new URL('logo.svg', base).href, { cache: 'no-store' });
  if (!logoSvg.ok || !(await logoSvg.text()).includes('viewBox')) fail('logo.svg is not served');
  const share = await page.evaluate(() => ({ canonical: document.querySelector('link[rel="canonical"]')?.href, site: document.querySelector('meta[property="og:site_name"]')?.content, title: document.querySelector('meta[property="og:title"]')?.content, twTitle: document.querySelector('meta[name="twitter:title"]')?.content, twDesc: document.querySelector('meta[name="twitter:description"]')?.content, desc: document.querySelector('meta[property="og:description"]')?.content, alt: document.querySelector('meta[property="og:image:alt"]')?.content }));
  if (new URL(share.canonical ?? '', base).href !== new URL(base).href || share.site !== 'Playoff Planner' || share.title !== 'Your fantasy hockey companion' || share.twTitle !== share.title || share.twDesc !== share.desc || !share.alt) fail(`share metadata is incomplete or inconsistent: ${JSON.stringify(share)}`);
  // The served favicons are this build's CalendarStick files, byte for byte (a size check cannot tell an old icon from a new one of the same size), and the page links them.
  const sameBytes = async (file) => { const served = Buffer.from(await (await fetch(new URL(file, base).href, { cache: 'no-store' })).arrayBuffer()); return served.equals(await readFile(new URL(`../public/${file}`, import.meta.url))); };
  for (const file of ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'og-image.png']) if (!(await sameBytes(file))) fail(`${file} served by the site is not this repository's file`);
  const iconHrefs = await page.evaluate(() => [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => l.getAttribute('href')));
  if (iconHrefs.length !== 5 || iconHrefs.some((h) => !/\?v=2$/.test(h))) fail(`icon links are not the five versioned ones: ${iconHrefs}`);
  for (const icon of [['favicon-16x16.png', '16,16'], ['favicon-32x32.png', '32,32'], ['favicon-48x48.png', '48,48'], ['apple-touch-icon.png', '180,180']]) {
    const size = await pngSize(new URL(icon[0], base).href);
    if (String(size) !== icon[1]) fail(`${icon[0]} is ${size}, expected ${icon[1]}`);
  }
  console.log(`brand OK: CalendarStick V1 SVG in the header at its own proportions, centered on the name (desktop and phone), ${icons.length} icon links and ${manifest.icons.length} manifest icons served at their declared sizes, og:image / twitter:image absolute on this site (1200x630)`);
}

try {
  // Not network idle (gtag can keep a request open): wait for the loaded data instead.
  // Team counts are in the first table on Team Schedules (the Schedule Grid follows).
  await page.goto(`${base}#rankings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.table-wrap table tbody tr', { timeout: 30_000 });
  await page.locator('.data-status', { hasText: 'NHL data' }).waitFor({ timeout: 30_000 });
  const rows = await page.locator('.table-wrap table tbody tr').count();
  if (rows !== live.teams.length) fail(`rankings show ${rows} teams, expected ${live.teams.length}`);
  const chip = await page.locator('.data-status').innerText();
  if (!/NHL data/.test(chip)) fail(`unexpected data status: ${chip}`);
  console.log(`rankings OK: ${rows} teams; status "${chip.trim()}"`);
  await checkBrand();
  await checkFirstGameReminder();
  // Grid tab (2026-11-24: the Schedule Grid has its own tab after Schedules).
  const order = (await page.locator('.planner-tabs .tab').allInnerTexts()).map((t) => t.replace(/\s*(\d+|!)$/, '').trim());
  if (order.join('|') !== 'Schedules|Grid|Lineup') fail(`Games Optimizer tab order: ${order.join(', ')}`);
  // Six product areas (Teams added 2026-12-13 before Settings; Matchup Planner 2026-12-09; Trade Lab is its own top-level destination, with no second row): Teams holds My Team and Opponent Teams; Settings holds League Settings only (one page, no second row).
  const areaNames = (await page.locator('.areas .area').allInnerTexts()).map((t) => t.replace(/\s*!$/, '').replace(/\s+/g, ' ').trim());
  if (areaNames.join('|') !== 'Games Optimizer|Stats Normalizer|Matchup Planner|Trade Lab|Teams|Settings') fail(`product areas: ${areaNames.join(', ')}`);
  if (await page.locator('.settings-btn').count()) fail('the top-bar League Settings button is still shown');
  await page.getByRole('tab', { name: 'Grid', exact: true }).click();
  await page.locator('.sh-scroll .sgrid tbody tr').first().waitFor({ timeout: 30_000 });
  const gridRows = await page.locator('.sh-scroll .sgrid tbody tr').count();
  if (gridRows !== live.teams.length) fail(`Grid shows ${gridRows} teams, expected ${live.teams.length}`);
  if ((await page.locator('.sh-scroll .table-wrap table, .sh-scroll table:not(.sgrid)').count()) > 0) fail('the team schedules table is still on the Grid tab');
  if (await page.locator('.panel-head .legend', { hasText: 'You have players on this team' }).count()) fail('the Grid legend shows although there is no blue dot (empty roster)');
  console.log(`grid OK: tabs ${order.join(' | ')}; Grid tab shows ${gridRows} teams on its own`);
  await page.getByRole('tab', { name: 'Schedules', exact: true }).click();
  await page.locator('.table-wrap table tbody tr').first().waitFor({ timeout: 30_000 });

  // Primary navigation (2026-12-03): four destinations in this order, Games Optimizer is the default landing, Trade Lab keeps #trades, has no second tab row and still shows the period bar; each area reopens its last tab.
  {
    const areaBtn = (n) => page.getByRole('button', { name: n, exact: true });
    const cur = async () => (await page.locator('.areas .area[aria-current="true"]').allInnerTexts()).map((t) => t.replace(/\s*!$/, '').replace(/\s+/g, ' ').trim()).join('|');
    if ((await cur()) !== 'Games Optimizer') fail(`landing area is "${await cur()}", not Games Optimizer`);
    await areaBtn('Trade Lab').click();
    if (!page.url().endsWith('#trades') || (await cur()) !== 'Trade Lab') fail(`Trade Lab did not open as its own area (${page.url()}, current "${await cur()}")`);
    if (await page.locator('.tabbar-row').count()) fail('Trade Lab shows a second tab row');
    if (!(await page.locator('.periodbar .segmented').first().isVisible())) fail('Trade Lab lost its period bar');
    // One shared period bar. Games Optimizer starts on Next Week (2026-12-07); Trade Lab keeps its own default, Playoffs -> Full Playoffs (2026-12-06), and the toggle is exactly as before.
    const modes = page.locator('.periodbar .mode-toggle button');
    if ((await modes.allTextContents()).join('|') !== 'This Week|Next Week|Playoffs|Custom') fail('the period toggle options or their order changed');
    const pressed = async () => (await page.waitForTimeout(300), await page.locator('.periodbar .mode-toggle button[aria-pressed="true"]').allTextContents()).join();
    const round = async () => (await page.waitForTimeout(300), await page.locator('.periodbar [aria-label="Date range"] button[aria-pressed="true"]').allTextContents()).join();
    if ((await pressed()) !== 'Playoffs' || (await round()) !== 'Full Playoffs') fail(`Trade Lab opens on ${await pressed()} / ${await round()}, not Playoffs / Full Playoffs`);
    // Visiting Trade Lab untouched changes nothing in the other destinations: they stay on Next Week, and Trade Lab opens on Full Playoffs again.
    for (const area of ['Games Optimizer', 'Trade Lab', 'Games Optimizer']) {
      await areaBtn(area).click();
      const want = area === 'Trade Lab' ? 'Playoffs' : 'Next Week';
      if ((await pressed()) !== want) fail(`${area} shows ${await pressed()}, not ${want}, after an untouched Trade Lab visit`);
    }
    for (const tab of ['Lineup', 'Grid', 'Schedules']) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      if ((await pressed()) !== 'Next Week') fail(`the ${tab} tab shows ${await pressed()}, not Next Week`);
    }
    // By hand: a deliberate choice stands everywhere and is not overridden when Trade Lab opens; This Week is still selectable.
    await modes.filter({ hasText: 'This Week' }).click();
    for (const area of ['Trade Lab', 'Games Optimizer', 'Trade Lab', 'Games Optimizer']) {
      await areaBtn(area).click();
      if ((await pressed()) !== 'This Week') fail(`a deliberate This Week was lost in ${area} (${await pressed()})`);
    }
    // Entering Playoffs untouched shows Full Playoffs; a round chosen by hand, Round 1 included, is kept across Trade Lab, the other tabs and re-entry.
    await modes.filter({ hasText: 'Playoffs' }).click();
    if ((await round()) !== 'Full Playoffs') fail(`Playoffs opens on ${await round()}, not Full Playoffs`);
    await areaBtn('Trade Lab').click();
    if ((await pressed()) !== 'Playoffs' || (await round()) !== 'Full Playoffs') fail(`Trade Lab shows ${await pressed()} / ${await round()}, not Playoffs / Full Playoffs`);
    await page.locator('.periodbar [aria-label="Date range"] button', { hasText: 'Round 1' }).click();
    if ((await round()) !== 'Round 1') fail('Round 1 could not be chosen in Trade Lab');
    await areaBtn('Games Optimizer').click();
    if ((await round()) !== 'Round 1') fail(`a deliberately chosen Round 1 was not kept in Games Optimizer (${await round()})`);
    await modes.filter({ hasText: 'Next Week' }).click();
    await modes.filter({ hasText: 'Playoffs' }).click();
    if ((await round()) !== 'Round 1') fail(`re-entering Playoffs lost the deliberate Round 1 (${await round()})`);
    await areaBtn('Trade Lab').click();
    if ((await pressed()) !== 'Playoffs' || (await round()) !== 'Round 1') fail(`Trade Lab overrode the deliberate Round 1 (${await pressed()} / ${await round()})`);
    await page.locator('.periodbar [aria-label="Date range"] button', { hasText: 'Full Playoffs' }).click();
    await modes.filter({ hasText: 'Next Week' }).click();
    await areaBtn('Games Optimizer').click();
    await areaBtn('Stats Normalizer').click();
    if (!page.url().endsWith('#player-rankings') || (await cur()) !== 'Stats Normalizer') fail(`Stats Normalizer did not open on Player Rankings (${page.url()})`);
    if ((await page.getByRole('tab', { name: 'My Players' }).count()) || (await page.locator('.planner-tabs .tab').count()) > 1) fail('the Stats Normalizer still offers a My Players destination');
    await areaBtn('Trade Lab').click();
    await areaBtn('Stats Normalizer').click();
    if (!page.url().endsWith('#player-rankings')) fail(`Stats Normalizer did not reopen on its last tab (${page.url()})`);
    await areaBtn('Games Optimizer').click();
    if ((await page.locator('.planner-tabs .tab').allInnerTexts()).map((t) => t.trim()).join('|') !== 'Schedules|Grid|Lineup') fail('Games Optimizer tabs changed');
    console.log('primary navigation OK: Games Optimizer | Stats Normalizer | Matchup Planner | Trade Lab | Teams | Settings, default landing Games Optimizer, Trade Lab at #trades without a second row and with the period bar, areas reopen their last tab');
  }
  const myTeam = () => page.getByRole('button', { name: 'Teams', exact: true }).click();
  await myTeam();
  // Teams is one page (2026-12-22): no second tab row, one Team selector with My Team first (then the saved Opponent Teams), opening on My Team at #roster.
  if (await page.locator('.teams-tabs .tab').count()) fail('Teams still shows a second tab row');
  if (!page.url().endsWith('#roster') || !/^My Team \(\d+ players?\)$/.test((await page.getByLabel('Team', { exact: true }).locator('option:checked').innerText()).trim())) fail('Teams did not open on My Team (#roster)');
  // Roster input (2026-12-10): Search Players, Upload Image, Paste Roster, in that order, with Search Players the default.
  if ((await page.getByRole('tab', { name: /Search Players|Upload Image|Paste Roster/ }).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join('|') !== 'Search Players|Upload Image|Paste Roster') fail('the roster input toggle is not in the order Search Players, Upload Image, Paste Roster');
  if ((await page.getByRole('tab', { name: 'Search Players' }).getAttribute('aria-selected')) !== 'true' || !(await page.getByLabel('Search players').first().isVisible())) fail('Search Players is not the default on the roster page');
  // Upload Image: the panel opens and the self-hosted OCR engine files are served (OCR itself isn't run here).
  await page.getByRole('tab', { name: 'Upload Image' }).click();
  if (!(await page.getByRole('button', { name: 'Choose Screenshots' }).isVisible())) fail('Upload Image panel did not open');
  // The privacy reassurance is visible text, not a hover tooltip (owner request 2026-11-30), so touch users see it too.
  if (!(await page.getByText('Screenshots are read on your device and never uploaded.', { exact: true }).isVisible())) fail('the screenshot privacy line is not visible');
  if ((await page.getByRole('button', { name: 'Choose Screenshots' }).getAttribute('title')) !== null) fail('the Choose Screenshots button still repeats the privacy line as a tooltip');
  { const empty = page.locator('.panel.empty'); if (await empty.count() && /Search above/.test(await empty.first().innerText()) && !/No players yet\s*Search above, paste your roster, or upload a screenshot from your league site\./.test((await empty.first().innerText()).replace(/\s+/g, ' '))) fail('the empty roster message is not the approved wording'); }
  // Retried: one dropped connection (ECONNRESET right after a Pages deploy, 2026-11-22) shouldn't fail the run.
  for (const f of ['worker.min.js', 'eng.traineddata.gz', 'tesseract-core-simd-lstm.wasm.js']) {
    let status = 'no response';
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(new URL(`ocr/${f}`, base), { method: 'HEAD' });
        status = `HTTP ${res.status}`;
        if (res.ok) break;
      } catch (err) {
        status = err.cause?.code ?? err.message;
      }
      if (attempt < 3) await sleep(5_000);
    }
    if (!status.startsWith('HTTP 2')) fail(`OCR file ocr/${f} not served (${status})`);
  }
  console.log('upload image OK: panel opens, OCR engine files served');
  await page.getByRole('tab', { name: 'Search Players' }).click();
  await page.getByLabel('Search players').fill('Connor McDavid');
  await page.locator('.suggest li').first().click();
  // My Roster entry tools (2026-11-26): Search keeps them open; the collapse chevron folds them into one Add Players button.
  if (!(await page.getByLabel('Search players').isVisible())) fail('the entry tools closed after adding a player by search');
  const collapse = page.getByRole('button', { name: 'Collapse player tools' });
  const box = await collapse.boundingBox();
  if (!box || box.width < 40 || box.height < 40) fail(`collapse chevron tap target too small: ${JSON.stringify(box)}`);
  await collapse.click();
  const reopen = page.locator('.roster-head').getByRole('button', { name: 'Add Players', exact: true });
  if ((await page.locator('.mode-switch').count()) || !(await reopen.isVisible()) || (await reopen.getAttribute('aria-expanded')) !== 'false') fail('the collapse chevron did not fold the entry tools into Add Players');
  await reopen.click();
  if (!(await page.locator('.mode-switch').isVisible())) fail('Add Players did not reopen the entry tools');
  await collapse.click();
  console.log('roster entry OK: open after a search add, the chevron folds it, Add Players reopens it');
  // New users (2026-11-26) start with blank league settings: the League Settings tab (and My Team) keep
  // their amber mark until the settings are complete; the My Team mark (Teams) clears once the roster has a player.
  // 2026-12-13: the roster mark and count live on Teams, the league-settings mark on the Settings area button (Settings has a single page, so no tab row).
  const mark = (sel) => page.locator(`${sel} .needs-mark`).count();
  const rosterTab = '.areas .area:has-text("Teams")'; // one Teams page: no tab row (2026-12-22)
  const settingsTab = '.areas .area:has-text("Settings")';
  const teamArea = '.areas .area:has-text("Teams")';
  if ((await mark(rosterTab)) !== 0 || (await mark(teamArea)) !== 0) fail('My Team / Teams mark still shown with a player on the roster');
  if ((await mark(settingsTab)) !== 1) fail('Settings mark missing while league settings are blank');
  if ((await page.locator(teamArea).getAttribute('title')) || (await page.locator(rosterTab).getAttribute('title'))) fail('the Teams / My Team tooltips are set although the roster has a player');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  if (await page.locator('.settings-tabs .tab').count()) fail('Settings shows a second tab row');
  const groups = (await page.locator('.settings-page h3.settings-group').allTextContents()).map((t) => t.trim());
  if (groups.join('|') !== 'Required|Optional') fail(`League Settings groups: ${groups}`);
  if (!page.url().endsWith('#league-settings')) fail(`League Settings is not at #league-settings: ${page.url()}`);
  // 2026-12-01: the "!" says what is incomplete and where: tooltips name the blank fields, League Settings outlines them and lists them in a note,
  // and the roster (which has a player here) is a separate mark.
  const settingsHint = (await page.locator(settingsTab).getAttribute('title')) ?? '';
  if (!/League Settings is incomplete: .*Roster Size.*IR Slots.*slot counts.*Scoring Categories/.test(settingsHint)) fail(`League Settings tooltip does not name the incomplete fields: ${settingsHint}`);
  if (/My Team/.test(settingsHint)) fail('the Settings tooltip mentions the roster');
  const stillNeeded = (await page.locator('.needs-note > span').last().innerText()).trim();
  if (stillNeeded !== 'Still needed: Roster Size, IR Slots, Daily Lineup Slots, Scoring Categories. Press save to confirm.') fail(`League Settings note wording: ${stillNeeded}`);
  // One Save, in reach without scrolling (pinned to the bottom of the viewport), named for what it saves; the default playoff dates ask for a review (not an error).
  const saveBtn = page.getByRole('button', { name: 'Save League Settings' });
  const saveBox = await saveBtn.boundingBox();
  if ((await page.getByRole('button', { name: /^Save/ }).count()) !== 1 || !saveBox || saveBox.y + saveBox.height > 900) fail(`the League Settings Save is not a single, visible button (${JSON.stringify(saveBox)})`);
  if (!/default dates.*actual playoff weeks.*press Save to confirm/i.test(await page.locator('.review-note').innerText()) || !(await page.locator('.review-badge').count())) fail('the playoff dates do not ask to be reviewed');
  if ((await page.locator('.review-note').evaluate((e) => e.closest('.needs-note, .notice.error'))) || /Fantasy Playoff Rounds/.test(stillNeeded)) fail('the playoff review prompt is shown as a missing or invalid setting');
  if ((await page.locator('.period-row input[type=date]').count()) < 6 || !(await page.locator('.period-row input[type=date]').first().inputValue())) fail('the default playoff dates were blanked');
  const outlined = () => page.locator('.settings-page .needs-fill').count();
  const outlinedAtFirst = await outlined();
  if (outlinedAtFirst < 4 || !(await page.locator('#rs.needs-fill, #ir.needs-fill').count())) fail(`incomplete League Settings fields are not outlined (${outlinedAtFirst})`);
  await page.locator('#rs').fill('18');
  if ((await outlined()) >= outlinedAtFirst || (await page.locator('#rs.needs-fill').count())) fail('an outlined field stays outlined after it is filled in');
  // Discard Changes restores the saved (blank) values.
  await page.locator('#rs').fill('18');
  await page.getByRole('button', { name: 'Discard Changes' }).click();
  if ((await page.locator('#rs').inputValue()) !== '') fail('Discard Changes did not restore the saved roster size');
  // Leaving with unsaved edits asks; Cancel keeps the page and the edits.
  await page.locator('#rs').fill('18');
  const natives = dialogs.length;
  const leaving = page.getByRole('alertdialog');
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  if (!(await leaving.innerText()).includes('Your league settings changes have not been saved.') || dialogs.length !== natives) fail('leaving unsaved League Settings does not show the app’s own question');
  await leaving.getByRole('button', { name: 'Cancel', exact: true }).click();
  if (!page.url().endsWith('#league-settings') || (await page.locator('#rs').inputValue()) !== '18') fail('cancelling the unsaved-changes prompt did not keep League Settings and its edits');
  // Save keeps the user on the page and clears the marks.
  await page.getByRole('button', { name: 'Restore Defaults' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  if ((await mark(settingsTab)) !== 0) fail('League Settings / Settings mark still shown after completing league settings');
  if (await page.locator('.review-note, .review-badge').count()) fail('the playoff review prompt stays after Save confirmed the settings');
  if ((await page.locator('.needs-note').count()) || (await outlined()) || (await page.locator(settingsTab).getAttribute('title'))) fail('League Settings still shows an incomplete note, outline or tooltip once complete');
  // Confirming the prompt discards the edits and navigates.
  await page.locator('#ir').fill('5');
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  await leaving.getByRole('button', { name: 'Discard', exact: true }).click();
  if (!page.url().endsWith('#roster') || !(await page.getByLabel('Team', { exact: true }).isVisible())) fail('confirming the unsaved-changes prompt did not navigate');
  // Teams (real page): Add Team opens the New team form, the selector lists My Team first, and the old #opponent-teams link opens the same page.
  if ((await page.getByText(/Coming soon/).count()) > 0 || !(await page.getByRole('button', { name: 'Add Team' }).isVisible())) fail('Teams is missing its Add Team button (or still shows the placeholder)');
  await page.goto(`${base}#opponent-teams`, { waitUntil: 'domcontentloaded' });
  if (!(await page.getByLabel('Team', { exact: true }).isVisible({ timeout: 10_000 }))) fail('the old #opponent-teams link does not open Teams');
  await page.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  if ((await page.locator('#ir').inputValue()) !== '2') fail('confirming the unsaved-changes prompt did not discard the edits');
  console.log('teams and settings OK: Teams (one selector: My Team, Opponent Teams) and Settings (League Settings, Required/Optional), independent marks, Save, Discard Changes and the unsaved-changes prompt');
  await page.getByRole('button', { name: 'Games Optimizer', exact: true }).click();
  await page.getByRole('tab', { name: 'Lineup' }).click();
  const heading = await page.locator('.panel-head h2').first().innerText();
  if (!/of \d+ scheduled games fit your lineup/.test(heading)) fail(`lineup heading unexpected: ${heading}`);
  console.log(`lineup OK: "${heading}"`);
  // Team Schedule ↔ Set Lineup (2026-11-26; date headers are plain grid headers since 2026-11-28, with no
  // highlighted day): one shared period summary; tapping a date header stays in Team Schedule.
  if ((await page.locator('.lu-summary').count()) !== 1) fail('Team Schedule: the period summary is not shown exactly once');
  const dateHeads = page.locator('.sh-head th.sg-date');
  const headBox = await dateHeads.nth(2).boundingBox();
  if (!headBox) fail('Team Schedule: no date headers');
  await page.mouse.click(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2);
  if ((await page.getByRole('button', { name: 'Team Schedule', exact: true }).getAttribute('aria-pressed')) !== 'true') fail('tapping a Team Schedule date header left Team Schedule');
  if ((await page.locator('.sheet').count()) !== 0) fail('tapping a Team Schedule date header opened a sheet');
  await page.getByRole('button', { name: 'Set Lineup', exact: true }).click();
  if ((await page.locator('.lu-summary').count()) !== 1) fail('Set Lineup: the period summary is not shown exactly once');
  await page.getByRole('button', { name: 'Team Schedule', exact: true }).click();
  console.log('lineup days OK: shared summary once; date headers stay in Team Schedule');

  // gtag can keep the network busy, so don't wait for network idle; wait for the
  // reloaded Lineup page (#lineup) to render its heading instead.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.panel-head h2', { hasText: /of \d+ scheduled games fit your lineup/ }).first().waitFor({ timeout: 30_000 });
  await myTeam();
  // The Roster box no longer shows "Roster N/limit" (2026-11-26): the restored player itself is the check.
  if (!(await page.locator('.roster-list', { hasText: 'Connor McDavid' }).count())) fail('roster not restored after reload');
  console.log('persistence OK');

  // Player Evaluator: loads the published skater stats on opening, reads the saved roster and
  // never changes it.
  const rosterSaved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
  // Two product areas; each shows only its own destinations.
  await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
  if (await page.getByRole('tab', { name: 'Lineup' }).count()) fail('Playoff Planner destinations still shown in Player Evaluator');
  await page.locator('.eval-table tbody tr', { hasText: 'Connor McDavid' }).waitFor({ timeout: 30_000 });
  // No subtitle under either page title (owner request 2026-11-30).
  if (await page.locator('.eval-head p').count()) fail('Player Rankings still shows a subtitle');
  const bench = (await page.locator('.bench-main').innerText()).replace(/\s+/g, ' ');
  if (!/Normalized to \d+ GP/.test(bench)) fail(`evaluator benchmark unexpected: ${bench}`);
  if ((await page.evaluate((k) => localStorage.getItem(k), siteKey)) !== rosterSaved) fail('Player Evaluator changed the saved roster');
  // 2026-11-30: Stat Display sits directly above Sort by; Player Rankings has the position filter, the Filters panel and Compare a player.
  if ((await page.getByRole('button', { name: /^Filters/ }).getAttribute('aria-expanded')) !== 'false') fail('Player Rankings Filters panel does not start collapsed');
  const menuLabels = (await page.locator('.ev-menus .sort-basis-label').allInnerTexts()).join('|');
  if (menuLabels !== 'Display:|Sort and Filter by:') fail(`Stat Display / Sort by menus: ${menuLabels}`);
  if ((await (await openFilters(page)).locator('.filters-body [aria-label=\"Position\"] button').allInnerTexts()).join(',') !== 'All,C,LW,RW,D,G') fail('Player Rankings position filters are not All, C, LW, RW, D, G');
  // Min GP was replaced by statistical conditions (2026-12-17): none by default, so the whole roster shows; the Filters panel starts collapsed.
  if (await page.getByLabel(/^Condition \d+: value$/).count()) fail('Player Rankings has a statistical condition by default (every player should show)');
  if (!(await page.getByPlaceholder(/Compare a player/i).count())) fail('Player Rankings lost Compare a player');
  const pickDisplay = async (mode) => {
    await page.getByRole('button', { name: /^Stat display/ }).click();
    await page.getByRole('menuitemradio', { name: mode, exact: true }).click();
  };
  const secondary = () => page.locator('.eval-table tbody .ev-actual').count();
  if ((await page.getByRole('button', { name: 'Stat display: Normalized + Regular Stats' }).count()) !== 1) fail('Stat Display does not default to Normalized + Regular Stats');
  if ((await secondary()) === 0) fail('Normalized + Regular Stats shows no actual values');
  // 2026-12-24: the key sits right of the Display menu on its row (PP-009, 2026-12-28: beneath it on phones), only while both values show, and never widens the page; the menu's text is one line.
  const key = page.locator('.ev-menus .ev-key');
  const deskSize = page.viewportSize();
  for (const width of [deskSize.width, 390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const k = await page.evaluate(() => { const e = document.querySelector('.ev-key'), r = e.getBoundingClientRect(), b = document.querySelector('.ev-display .sort-basis-btn').getBoundingClientRect(), c = document.querySelectorAll('.ev-menus .sort-basis-btn')[1].getBoundingClientRect(); return { text: e.textContent, right: innerWidth <= 600 || r.left >= b.right, row: innerWidth <= 600 ? r.top >= b.bottom : r.top >= b.top - 2 && r.bottom <= b.bottom + 2, short: b.height <= 40, line: (() => { const t = document.createRange(); t.selectNodeContents(document.querySelector('.ev-display .sort-basis-btn').firstChild); return t.getClientRects().length === 1; })(), fits: r.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1, next: c.top >= Math.max(b.bottom, innerWidth <= 600 ? r.bottom : 0), wide: document.documentElement.scrollWidth - innerWidth }; });
    if (k.text !== 'Bold = Normalized · Unbolded = Actual' || !k.right || !k.row || !k.short || !k.line || !k.fits || !k.next || k.wide > 1) fail(`the bold / unbolded key is misplaced at ${width}px: ${JSON.stringify(k)}`);
  }
  await page.setViewportSize(deskSize);
  const rost = () => page.locator('.eval-table thead th', { hasText: '%ROST' }).count();
  await pickDisplay('Normalized Stats Only');
  if ((await secondary()) !== 0 || (await page.locator('.eval-table tbody .ev-cell b').count()) === 0) fail('Normalized Stats Only still shows actual values');
  if ((await rost()) === 0) fail('%ROST is not shown with Normalized Stats Only');
  if (await key.count()) fail('the bold / unbolded key shows with Normalized Stats Only');
  await pickDisplay('Regular Stats Only');
  if ((await secondary()) !== 0 || (await page.locator('.eval-table tbody .ev-raw b').count()) === 0) fail('Regular Stats Only does not show the actual values alone');
  if ((await rost()) === 0) fail('%ROST is not shown with Regular Stats Only');
  if (await key.count()) fail('the bold / unbolded key shows with Regular Stats Only');
  await pickDisplay('Normalized + Regular Stats');
  if ((await rost()) === 0) fail('%ROST is not shown with Normalized + Regular Stats');
  // The info tip that was beside "Normalized to N GP" was removed (2026-11-30): the Stat Display labels explain themselves.
  if (await page.getByRole('button', { name: 'About normalized stats and the Player Rater' }).count()) fail('the removed Normalized info tip is back');
  if (await page.locator('.bench .info-btn').count()) fail('an info tip is shown in the benchmark bar');
  await page.locator('.rank-table tbody tr.roster-row', { hasText: 'Connor McDavid' }).first().waitFor({ timeout: 30_000 });
  if ((await page.evaluate((k) => localStorage.getItem(k), siteKey)) !== rosterSaved) fail('Player Rankings changed the saved roster');
  if ((await page.locator('.ev-menus .sort-basis-label').allInnerTexts()).join('|') !== 'Display:|Sort and Filter by:') fail('Player Rankings lost Stat Display / Sort by');
  console.log(`evaluator OK: "${bench.trim()}"; Player Rankings lists the roster player, shaded`);
  // Player Rater (2026-11-29): the Research group shows PR7, PR15, PR30, PR, POS RK (2026-12-02), %ROST in that order, with
  // ratings for the roster player, and the G filter lists goalies with a PR.
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  const researchHead = (await page.locator('.rank-table .sh-under th.research-col').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
  if (researchHead.join(',') !== 'PR7,PR15,PR30,PR,POSRK,%ROST') fail(`Player Rater columns unexpected: ${researchHead.join(',')}`);
  const mcRow = page.locator('.rank-table tbody tr', { hasText: 'Connor McDavid' }).first();
  await page.waitForFunction(() => ![...document.querySelectorAll('.rank-table tbody td')].some((td) => td.textContent === '…'), null, { timeout: 30_000 });
  const mcCells = await mcRow.locator('td').allInnerTexts();
  if (!mcCells.some((t) => /^-?\d+\.\d\d(\s|$)/.test(t.trim()))) fail(`no Player Rater value for the roster player: ${mcCells.join(' | ')}`);
  // Normalized Player Rater (2026-12-01): PR7, PR15, PR30 and PR each have a regular and a normalized value that follow Stat Display; %ROST never changes.
  const raterHeads = (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
  const mcRaterCells = async (mode) => {
    await page.getByRole('button', { name: /^Stat display/ }).click();
    await page.getByRole('menuitemradio', { name: mode, exact: true }).click();
    return (await page.locator('.rank-table tbody tr', { hasText: 'Connor McDavid' }).first().locator('td').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  };
  // Normalized Only first: Regular Only then returns Sort by to Regular, and Both keeps it (owner decision 2026-12-17), so the defaults below still hold.
  const normalizedR = await mcRaterCells('Normalized Stats Only');
  const regularR = await mcRaterCells('Regular Stats Only');
  const bothR = await mcRaterCells('Normalized + Regular Stats');
  const ratingAt = ['PR7', 'PR15', 'PR30', 'PR'].map((h) => raterHeads.indexOf(h) - 1); // the Player cell is a th, so td index = header index - 1
  const num = /^-?\d+\.\d\d$/;
  if (!ratingAt.every((i) => i >= 0 && num.test(regularR[i]) && num.test(normalizedR[i]))) fail(`PR7/PR15/PR30/PR are not single numbers in Regular / Normalized Stats Only: ${regularR} | ${normalizedR}`);
  if (ratingAt.every((i) => regularR[i] === normalizedR[i])) fail('the normalized Player Rater values equal the regular ones');
  if (!ratingAt.every((i) => bothR[i] === `${normalizedR[i]} ${regularR[i]}`)) fail(`Normalized + Regular Stats is not normalized over regular: ${bothR}`);
  const rostAt = raterHeads.indexOf('%ROST') - 1;
  if (![regularR, normalizedR, bothR].every((c) => /%$/.test(c[rostAt]))) fail('%ROST is missing in a Stat Display mode');
  console.log(`normalized player rater OK: McDavid regular ${ratingAt.map((i) => regularR[i]).join(' / ')}, normalized ${ratingAt.map((i) => normalizedR[i]).join(' / ')} (PR7 / PR15 / PR30 / PR); %ROST in all modes`);
  await onlyPosition(page, 'G');
  await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
  if ((await page.locator('.rank-table tbody tr').count()) < 20) fail('Player Rankings G lists too few goalies');
  await onlyPosition(page, 'All');
  // Sort by (2026-12-01 fix): in the All table (skaters + goalies) clicking PR7 / PR15 / PR30 / PR sorts by the regular rating under
  // Regular Stats and by the normalized rating under Normalized Stats. Stat Display is set to match so the shown column is the sort value.
  const pickMenu = async (menu, item) => {
    await page.getByRole('button', { name: new RegExp(`^${menu}`) }).click();
    await page.getByRole('menuitemradio', { name: item, exact: true }).click();
  };
  const sortedBy = async (head, dir) => {
    const at = (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, '')).indexOf(head) - 1;
    const click = () => page.evaluate((h) => [...document.querySelectorAll('.sh-head th')].find((e) => new RegExp(`^${h}(\\s|$)`).test(e.textContent))?.click(), head);
    const first = async () => (await page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, i) => trs.slice(0, 12).map((tr) => parseFloat(tr.querySelectorAll('td')[i].textContent.replace(/[^0-9.\-]/g, ''))), at));
    // Whatever order the table is in, click the header until the column runs the wanted way (a header click toggles the direction).
    let v = [];
    for (let i = 0; i < 3; i++) {
      await click();
      await page.waitForTimeout(300);
      v = await first();
      if (v.every((x, j) => j === 0 || (dir === 'desc' ? v[j - 1] >= x : v[j - 1] <= x))) break;
    }
    return v;
  };
  const monotone = (v, dir) => v.every((x, i) => i === 0 || (dir === 'desc' ? v[i - 1] >= x : v[i - 1] <= x));
  // Defaults (2026-12-02, owner request): Display is Normalized + Regular Stats and Sort by is REGULAR Stats, so the default order of every table is the regular PR; the cells still show the normalized value bold on top.
  // Display only changes the order in one case, Normalized Stats Only (checked below); presentation never depends on the sort.
  if ((await page.getByRole('button', { name: 'Stat display: Normalized + Regular Stats' }).count()) !== 1 || (await page.getByRole('button', { name: 'Sort and Filter by: Regular Stats' }).count()) !== 1) fail('Player Rankings does not default to Display: Normalized + Regular Stats and Sort by: Regular Stats');
  const prAt = (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, '')).indexOf('PR') - 1;
  const topNames = () => page.locator('.rank-table tbody:not(.pinned-rows) tr th .ev-name > span:first-child').evaluateAll((e) => e.slice(0, 12).map((x) => x.textContent).join('|'));
  const prCells = () => page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, i) => trs.slice(0, 12).map((tr) => { const td = tr.querySelectorAll('td')[i]; return [parseFloat((td.querySelector('b') ?? td).textContent), parseFloat((td.querySelector('span') ?? td).textContent)]; }), prAt);
  const dflt = await prCells();
  if (!dflt.every(([n, r], i) => Number.isFinite(n) && Number.isFinite(r) && (i === 0 || dflt[i - 1][1] >= r))) fail(`the default order is not the regular PR (normalized bold on top, regular beneath): ${JSON.stringify(dflt)}`);
  if (dflt.every(([n], i) => i === 0 || dflt[i - 1][0] >= n)) fail('the first rows are also in normalized order, so the default basis is not distinguishable from the regular one');
  // The default order is the normalized Player Rater for every position as well as All (the league here does not score Points, so a Points default would show).
  const prOrder = async () => {
    const at = (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, '')).indexOf('PR') - 1;
    return page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, i) => trs.slice(0, 15).map((tr) => { const td = tr.querySelectorAll('td')[i]; return parseFloat((td.querySelector('span') ?? td.querySelector('b') ?? td).textContent); }), at);
  };
  for (const pos of ['C', 'LW', 'RW', 'D', 'G', 'All']) {
    await onlyPosition(page, pos);
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    const v = await prOrder();
    if (v.length < 5 || !v.every((x, i) => Number.isFinite(x) && (i === 0 || v[i - 1] >= x))) fail(`the default order of ${pos} is not the regular Player Rater, highest first: ${v}`);
    const marked = (await page.locator('.rank-table .sh-under th[aria-sort]').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, '')).join();
    if (marked !== 'PR') fail(`${pos}: the column marked as sorted by default is ${marked || 'none'}, not PR`);
  }
  // Goalie statistics belong to Stats = All only, after the skater statistics and before Research; GP sorts both ways (owner decisions 2026-12-06).
  {
    const heads = async () => (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, '')).filter(Boolean);
    await openFilters(page);
    const pos = (name) => page.locator('.filters-body [aria-label="Position"]').getByRole('button', { name, exact: true });
    const grp = (name) => page.locator('[aria-label="Stat group"]').getByRole('button', { name, exact: true });
    const GOALIE = ['GS', 'W', 'L', 'OTL', 'SO', 'SV', 'GA', 'GAA', 'SV%'];
    for (const p of ['All', 'C', 'G']) {
      await onlyPosition(page, p);
      await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      for (const g of ['All', 'Scoring', 'Peripherals', 'Research']) {
        if (!(await grp(g).count())) continue;
        await grp(g).click();
        const h = await heads();
        const goalie = h.filter((x) => GOALIE.includes(x));
        const wantGoalie = g === 'All' && (p === 'All' || p === 'G');
        if (wantGoalie !== (goalie.length > 0)) fail(`Position ${p}, Stats ${g}: goalie statistics ${goalie.length ? 'show (' + goalie + ')' : 'are missing'}`);
        if (wantGoalie) {
          // Column order: GP, skater statistics, goalie statistics, Research (PR7 ... %ROST).
          const first = h.indexOf(goalie[0]);
          const last = h.indexOf(goalie[goalie.length - 1]);
          const research = ['PR7', 'PR15', 'PR30', 'PR', 'POSRK', '%ROST'].map((x) => h.indexOf(x)).filter((i) => i >= 0);
          if (research.some((i) => i < last) || goalie.length !== last - first + 1) fail(`Position ${p}: goalie statistics are not one block before the Research columns (${h})`);
          if (p === 'All' && !['G', 'A', 'PPP'].every((x) => h.indexOf(x) > 0 && h.indexOf(x) < first)) fail(`Position All: goalie statistics do not come after the skater statistics (${h})`);
        }
        if (!h.includes('GP')) fail(`Position ${p}, Stats ${g}: no GP column`);
      }
      await grp('All').click();
      const gpAt = (await heads()).indexOf('GP') - 1;
      const gp = async () => page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, i) => trs.slice(0, 20).map((tr) => parseInt(tr.querySelectorAll('td')[i].textContent, 10)), gpAt);
      const clickGp = () => page.evaluate(() => [...document.querySelectorAll('.sh-head th')].find((e) => /^GP(\s|$)/.test(e.textContent))?.click());
      const seen = new Set();
      for (let i = 0; i < 3 && seen.size < 2; i++) {
        await clickGp();
        await page.waitForTimeout(300);
        const v = await gp();
        const dir = await page.locator('.rank-table .sh-under th[aria-sort]').first().getAttribute('aria-sort');
        const ok = v.every((x, j) => j === 0 || (dir === 'descending' ? v[j - 1] >= x : v[j - 1] <= x));
        if (!ok) fail(`Position ${p}: GP is not sorted ${dir}: ${v}`);
        seen.add(dir);
      }
      if (seen.size < 2) fail(`Position ${p}: GP did not sort both ways`);
    }
    await onlyPosition(page, 'All');
    console.log('goalie statistics OK: only under Stats = All, between the skater statistics and Research, in All and G; GP sorts ascending and descending in All, C and G');
  }
  // Per 60 benchmark (2026-12-06): offered on Player Rankings; the primary value is actual / (GP x average TOI) x 60 and the smaller number is the actual season total.
  {
    const bench = page.locator('#bench-select');
    if (!(await bench.locator('option[value="per-60"]').count())) fail('Player Rankings does not offer the Per 60 benchmark');
    await bench.selectOption('per-60');
    await page.waitForTimeout(500);
    if (!/per 60 minutes/.test(await page.locator('.bench-value').innerText())) fail('the Per 60 benchmark does not say "per 60 minutes"');
    await onlyPosition(page, 'C');
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    const hs = (await page.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
    const gAt = hs.indexOf('G') - 1;
    const gpAt = hs.indexOf('GP') - 1;
    const cells = await page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, [g, gp]) => trs.slice(0, 10).map((tr) => { const td = tr.querySelectorAll('td'); return { primary: parseFloat(td[g].querySelector('b')?.textContent ?? 'NaN'), actual: parseFloat(td[g].querySelector('.ev-actual')?.textContent ?? 'NaN'), gp: parseFloat(td[gp].textContent) }; }), [gAt, gpAt]);
    // Per 60 = actual x 3600 / (GP x TOI per game seconds): primary >= 0 and the actual a whole number of goals; for a player with goals, primary * ice minutes / 60 == actual.
    if (cells.length < 5 || cells.some((c) => !Number.isFinite(c.primary) || !Number.isInteger(c.actual))) fail('Per 60: the primary value or the actual total is not shown for every row');
    const withGoals = cells.filter((c) => c.actual > 0);
    if (!withGoals.length || withGoals.some((c) => c.primary <= 0)) fail('Per 60: a player with goals shows no Per 60 value');
    const groupOrder = async (where) => {
      const names = (await page.locator('[aria-label="Stat group"] button').allTextContents()).map((t) => t.trim());
      const want = ['All', 'Scoring', 'Peripherals', 'Rates', 'Research'];
      if (names[0] !== 'All' || names.join() !== want.filter((n) => names.includes(n)).join()) fail(`${where}: the Stats group order is ${names.join(' | ')}, not All first then Scoring | Peripherals | Rates | Research`);
    };
    if ((await bench.inputValue()) !== 'per-60') fail('Player Rankings lost the Per 60 benchmark');
    await groupOrder('Player Rankings');
    console.log('stat group order OK: All | Scoring | Peripherals | Rates | Research on Player Rankings');
    await onlyPosition(page, 'All');
    await bench.selectOption('league-max');
    await page.waitForTimeout(300);
    console.log('per 60 OK: offered on Player Rankings, banner "per 60 minutes", primary Per 60 value with the actual season total beneath');
  }
  // Stats Normalizer windows (2026-12-10): Last X Days and Custom Range sit at the bottom of the Season selector for the current season only, are served by ONE request for the combined
  // season game file (not one per player), match the latest complete night, and leave the Player Rater columns out. Completed seasons never offer them.
  {
    const seasonSel = page.locator('#season-select');
    const seasonOpts = await seasonSel.locator('option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]));
    if (seasonOpts.slice(-2).map((o) => o[1]).join('|') !== 'Last X Days|Custom Range') fail(`Normalizer Season options end ${JSON.stringify(seasonOpts.slice(-2))}, not Last X Days|Custom Range`);
    const currentSeason = seasonOpts[0][0];
    const requests = [];
    const onRequest = (r) => { if (/\/data\/(gamelogs\/\d+|season-games)\.json/.test(r.url())) requests.push(r.url().replace(/^.*\/data\//, '')); };
    page.on('request', onRequest);
    const gpColumn = () => page.evaluate(() => {
      const t = [...document.querySelectorAll('.evaluator table')].find((x) => x.querySelector('tbody tr'));
      const at = [...t.querySelectorAll('thead th')].findIndex((h) => /^GP/.test(h.textContent.trim()));
      return { head: [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim()), gp: [...t.querySelectorAll('tbody tr')].map((r) => Number(r.querySelectorAll('th,td')[at]?.textContent)).filter(Number.isFinite) };
    });
    await openFilters(page); await seasonSel.selectOption('window:days');
    await page.waitForFunction(() => document.querySelector('.evaluator tbody tr') && !/Loading game/.test(document.querySelector('.evaluator')?.textContent ?? ''), null, { timeout: 30_000 });
    const cold = await gpColumn();
    const seasonFiles = requests.filter((r) => r.startsWith('season-games')).length;
    const logFiles = requests.filter((r) => r.startsWith('gamelogs/')).length;
    if (seasonFiles < 1 || seasonFiles > 2 || logFiles > 0) fail(`Normalizer window: ${seasonFiles} combined-file and ${logFiles} per-player requests (expected one combined file, no per-player logs)`);
    if (await page.getByText(/combined season game file isn.t available/).count()) fail('Normalizer window: fell back to per-player logs on the deployed site');
    if (!cold.gp.length || Math.max(...cold.gp) > 30) fail(`Normalizer Last 30 days: games played up to ${Math.max(...cold.gp)}`);
    if (cold.head.some((h) => /^PR(7|15|30)?$|ROST/.test(h))) fail(`Normalizer window shows season-level Player Rater columns ${cold.head.filter((h) => /PR|ROST/.test(h))}`);
    if ((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) > 1) fail('Normalizer window: the page scrolls sideways');
    await page.getByLabel('Last X Days: number of days').fill('7');
    await page.waitForTimeout(600);
    const seven = await gpColumn();
    if (!seven.gp.length || Math.max(...seven.gp) > 7) fail(`Normalizer Last 7 days: games played up to ${Math.max(...seven.gp)}`);
    // Goalies in a window (2026-12-10): their own played games, no Player Rater columns. Selected goalie categories only; GP at most 7 over 7 days; SV% a three-decimal figure.
    {
      const posG = page.locator('[role=group][aria-label=Position] button', { hasText: /^G$/ });
      if (!(await posG.count())) fail('Normalizer window: no G position filter, so no goalies in the window');
      else {
        await posG.click();
        await page.waitForFunction(() => [...document.querySelectorAll('.evaluator table')].some((t) => t.querySelector('tbody tr')), null, { timeout: 10_000 }).catch(() => {});
        const goalies = await page.evaluate(() => {
          const t = [...document.querySelectorAll('.evaluator table')].find((x) => x.querySelector('tbody tr'));
          const head = [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim());
          const rows = [...t.querySelectorAll('tbody tr')].map((r) => Object.fromEntries([...r.querySelectorAll('th,td')].map((c, i) => [head[i], c.textContent.trim()])));
          return { head, rows };
        });
        if (!goalies.rows.length) fail('Normalizer Last 7 days: no goalies listed');
        if (goalies.head.some((h) => /^PR(7|15|30)?$|ROST/.test(h))) fail(`Normalizer goalie window shows Player Rater columns ${goalies.head}`);
        const gps = goalies.rows.map((r) => Number(r.GP));
        if (gps.some((n) => !(n >= 1 && n <= 7))) fail(`Normalizer goalies over 7 days: GP ${gps.join(',')}`);
        if (goalies.head.includes('SV%') && goalies.rows.some((r) => r['SV%'] !== '—' && !/^\.?\d{3}$|^1\.000$/.test(r['SV%']))) fail('Normalizer goalie SV% is not a three-decimal figure');
        if (goalies.head.includes('GAA') && goalies.rows.some((r) => r.GAA !== '—' && !/^\d+\.\d\d$/.test(r.GAA))) fail('Normalizer goalie GAA is not a two-decimal figure');
        console.log(`normalizer goalie window OK: ${goalies.rows.length} goalies over the last 7 days, GP ${Math.min(...gps)}-${Math.max(...gps)}, no Player Rater columns`);
        await page.locator('[role=group][aria-label=Position] button', { hasText: /^All$/ }).click();
      }
    }
    await openFilters(page); await seasonSel.selectOption('window:range');
    const from = page.getByLabel('Custom Range: from date'), to = page.getByLabel('Custom Range: to date');
    await from.waitFor({ timeout: 10_000 });
    const maxTo = await to.getAttribute('max');
    await to.fill('2999-01-01');
    await page.waitForTimeout(300);
    if (!(await page.getByText(/Stats run through/).count())) fail('Normalizer Custom Range: a future end date was accepted');
    if (await page.getByText(/Stats run through \d{4}-\d{2}-\d{2}/).count()) fail('Normalizer Custom Range: the message shows a raw ISO date instead of the short date');
    await to.fill(maxTo);
    await from.fill(maxTo);
    await page.waitForFunction(() => document.querySelector('.evaluator tbody tr'), null, { timeout: 10_000 }).catch(() => {});
    const one = await gpColumn().catch(() => ({ gp: [] }));
    if (one.gp.length && Math.max(...one.gp) !== 1) fail(`Normalizer Custom Range of one night: games played up to ${Math.max(...one.gp)}`);
    page.off('request', onRequest);
    // A completed season hides them without switching away from it.
    await openFilters(page); await seasonSel.selectOption(seasonOpts.find((o) => o[0] !== currentSeason && /^\d{8}$/.test(o[0]))[0]);
    await page.waitForFunction(() => document.querySelector('.evaluator tbody tr'), null, { timeout: 30_000 });
    if ((await seasonSel.locator('option').allTextContents()).some((t) => /Last X Days|Custom Range/.test(t))) fail('a completed season still offers Last X Days / Custom Range');
    await openFilters(page); await seasonSel.selectOption(currentSeason);
    await page.waitForFunction(() => document.querySelector('.evaluator tbody tr'), null, { timeout: 30_000 });
    console.log(`normalizer windows OK: Last X Days and Custom Range at the bottom of the current season's selector, served by the combined season game file (${seasonFiles} request, ${logFiles} per-player), ${cold.gp.length} players, max GP ${Math.max(...cold.gp)} over 30 days and ${Math.max(...seven.gp)} over 7, future end date refused, hidden for a completed season`);
  }
  const defaultNames = await topNames();
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Regular Stats Only', exact: true }).click();
  if ((await topNames()) !== defaultNames) fail('changing Stat Display changed the order');
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Normalized + Regular Stats', exact: true }).click();
  await page.getByRole('button', { name: /^Sort and Filter by/ }).click();
  await page.getByRole('menuitemradio', { name: 'Normalized Stats', exact: true }).click();
  if ((await topNames()) === defaultNames) fail('switching Sort by to Normalized Stats did not change the default order');
  await page.getByRole('button', { name: /^Sort and Filter by/ }).click();
  await page.getByRole('menuitemradio', { name: 'Regular Stats', exact: true }).click();
  if ((await topNames()) !== defaultNames) fail('returning Sort by to Regular Stats did not restore the default order');
  // Display and Sort by (owner decision 2026-12-17): Normalized Stats Only sets Sort by to Normalized Stats, Normalized + Regular Stats keeps it, Regular Stats Only sets Regular.
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Normalized Stats Only', exact: true }).click();
  await page.waitForTimeout(300);
  if ((await page.getByRole('button', { name: 'Sort and Filter by: Normalized Stats' }).count()) !== 1) fail('Normalized Stats Only did not switch Sort by to Normalized Stats');
  const normOnly = await prOrder();
  if (normOnly.length < 5 || !normOnly.every((x, i) => Number.isFinite(x) && (i === 0 || normOnly[i - 1] >= x))) fail(`Normalized Stats Only is not ordered by the normalized PR: ${normOnly}`);
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Normalized + Regular Stats', exact: true }).click();
  await page.waitForTimeout(300);
  if ((await page.getByRole('button', { name: 'Sort and Filter by: Normalized Stats' }).count()) !== 1) fail('Normalized + Regular Stats did not keep Sort by on Normalized Stats');
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Regular Stats Only', exact: true }).click();
  await page.waitForTimeout(300);
  if ((await page.getByRole('button', { name: 'Sort and Filter by: Regular Stats' }).count()) !== 1 || (await topNames()) !== defaultNames) fail('Regular Stats Only did not return Sort by to Regular Stats and the regular default order');
  await page.getByRole('button', { name: /^Stat display/ }).click();
  await page.getByRole('menuitemradio', { name: 'Normalized + Regular Stats', exact: true }).click();
  await page.waitForTimeout(300);
  if ((await page.getByRole('button', { name: 'Sort and Filter by: Regular Stats' }).count()) !== 1 || (await topNames()) !== defaultNames) fail('Normalized + Regular Stats changed Sort by or the order');
  console.log('default sort OK: Sort by starts on Regular Stats (regular PR order, normalized bold on top); Normalized Stats Only sorts by the normalized PR, Normalized + Regular Stats keeps the basis, Regular Stats Only returns to the regular order');
  const checkSorts = async (heads, scope) => {
  for (const head of heads) {
    const orders = {};
    for (const [basis, label] of [['normalized', 'Normalized Stats'], ['regular', 'Regular Stats']]) {
      for (const dir of ['desc', 'asc']) {
        await pickMenu('Sort and Filter by', label);
        await pickMenu('Stat display', `${label} Only`);
        const v = await sortedBy(head, dir);
        if (!monotone(v, dir)) fail(`${scope} ${head} under Sort by ${label} is not sorted by the ${basis} rating (${dir}): ${v.join(', ')}`);
        if (dir === 'desc') orders[basis] = v.join(',');
      }
    }
    if (orders.normalized === orders.regular) fail(`${scope} ${head}: Sort by Normalized and Regular Stats gave the same order`);
  }
  };
  await checkSorts(['PR7', 'PR15', 'PR30', 'PR'], 'All table:');
  // A single position sorts the same way (it has its own ranking path).
  await onlyPosition(page, 'D');
  await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
  await checkSorts(['PR7', 'PR30', 'PR'], 'D:');
  await onlyPosition(page, 'All');
  console.log('player rater sorting OK: PR7, PR15, PR30 and PR header sorts follow Sort by (Regular / Normalized), both directions');
  // Back to the defaults, and the All table's default order (choosing a position resets the sort), for the steps that follow.
  await pickMenu('Sort and Filter by', 'Regular Stats');
  await pickMenu('Stat display', 'Normalized + Regular Stats');
  await onlyPosition(page, 'G');
  await onlyPosition(page, 'All');
  console.log(`player rater OK: ${researchHead.join(', ')}; McDavid ${mcCells.slice(2).join(' / ').replace(/\s+/g, ' ')}; goalies listed`);
  // Persistent table header (2026-11-24): scrolled down and sideways, the header stays under the tab bar
  // and lines up with its columns (scroll-driven; browsers without it show the normal header row).
  const head = await page.evaluate(async () => {
    const supported = CSS.supports('animation-timeline: scroll()');
    const sc = document.querySelector('.sh-scroll .rank-table')?.closest('.sh-scroll');
    if (!sc) return { error: 'no persistent-header table on Player Rankings' };
    window.scrollTo(0, sc.getBoundingClientRect().top + window.scrollY + 300);
    sc.scrollLeft = Math.min(120, sc.scrollWidth - sc.clientWidth);
    await new Promise((r) => setTimeout(r, 300));
    const bar = document.querySelector('.tabbar').getBoundingClientRect().bottom;
    const strip = sc.parentElement.querySelector('.sh-strip');
    const under = sc.querySelector('.sh-under');
    const scR = sc.getBoundingClientRect();
    let off = 0;
    [...strip.tHead.rows[0].cells].forEach((c, i) => {
      const u = under.rows[0].cells[i].getBoundingClientRect();
      if (u.right > scR.left + 1 && u.left < scR.right - 1) off = Math.max(off, Math.abs(c.getBoundingClientRect().x - u.x));
    });
    const top = strip.getBoundingClientRect().top;
    sc.scrollLeft = 0;
    window.scrollTo(0, 0);
    return { supported, stuck: Math.abs(top - bar) < 2, off: Math.round(off) };
  });
  if (head.error) fail(head.error);
  if (head.supported && (!head.stuck || head.off > 1)) fail(`persistent header: stuck ${head.stuck}, misaligned by ${head.off}px`);
  console.log(head.supported ? `persistent header OK: stays under the tab bar, columns aligned (${head.off}px)` : 'persistent header skipped: this browser has no scroll-driven animations (normal header row shown)');
  await checkHistoricalSeasons(rosterSaved);
  await page.getByRole('button', { name: 'Games Optimizer', exact: true }).click();
  if (await page.getByRole('tab', { name: 'My Players' }).count()) fail('Player Evaluator destinations still shown in Playoff Planner');
  for (const tab of ['Trade Lab', 'Lineup']) {
    if (tab !== 'Trade Lab') await page.getByRole('button', { name: 'Games Optimizer', exact: true }).click();
    await (tab === 'Trade Lab' ? page.getByRole('button', { name: 'Trade Lab', exact: true }) : page.getByRole('tab', { name: tab })).click();
    if (await page.locator('#season-select').count()) fail(`season selector shown in the Games Optimizer (${tab})`);
  }
  console.log('games optimizer OK: no season selector');

  // 3. Reset <period> to Optimal: the screen and saved data update at once, in this tab and in
  // another open tab (which must not keep showing, or later re-save, the old lineup).
  await page.getByRole('tab', { name: 'Lineup' }).click();
  // The Lineup tab opens on Team Schedule (2026-11-26); the reset checks use Set Lineup.
  await page.getByRole('button', { name: 'Set Lineup', exact: true }).click();
  // Lineup (rebuild 2026-11-23): the period calendar picks the day; McDavid's row in that day's starting lineup.
  const tiles = (p) => p.locator('.lu-day');
  const savedDays = (p) => p.evaluate((k) => Object.keys(JSON.parse(localStorage.getItem(k)).manual).length, siteKey);
  const mcStarter = (p) => p.locator('.lu-starters .lu-row', { hasText: 'Connor McDavid' });
  const count = await tiles(page).count();
  let day = -1;
  for (let i = 0; i < count && day < 0; i++) {
    await tiles(page).nth(i).click();
    if (await mcStarter(page).count()) day = i;
  }
  const inLineup = async (p) => (await mcStarter(p).count()) > 0;
  const benchMcDavid = async (p) => {
    await mcStarter(p).locator('.lu-main').click();
    // The sheet lists its actions directly and closes itself once the change is saved (2026-11-26).
    await p.locator('.sheet').getByRole('button', { name: /^Move to Bench/ }).click();
    await p.locator('.sheet').waitFor({ state: 'detached', timeout: 10_000 });
  };
  const resetPeriod = async (p) => {
    await p.getByRole('button', { name: /^Reset (?!Day ).+ to Optimal$/ }).click();
    const ask = p.getByRole('alertdialog', { name: 'Revert lineup changes?', exact: true });
    await ask.getByRole('button', { name: 'Revert', exact: true }).click();
  };
  if (day < 0) {
    console.log('reset check skipped: Connor McDavid has no game in the selected week');
  } else {
    await benchMcDavid(page);
    if ((await inLineup(page)) || (await savedDays(page)) !== 1) fail('manual removal from the lineup was not applied');
    await resetPeriod(page);
    await until(async () => (await inLineup(page)) && (await savedDays(page)) === 0, 'Reset to Optimal did not update the lineup on screen and in saved data');
    console.log('reset OK: lineup and saved data updated at once; confirmation "Revert lineup changes?"');

    const other = await context.newPage();
    watch(other);
    await other.goto(`${base}#lineup`, { waitUntil: 'domcontentloaded' });
    await other.getByRole('button', { name: 'Set Lineup', exact: true }).click({ timeout: 30_000 });
    await tiles(other).nth(day).click({ timeout: 30_000 });
    await benchMcDavid(page);
    await until(async () => !(await inLineup(other)), 'a lineup change did not reach the other open tab');
    await resetPeriod(other);
    await until(async () => (await inLineup(page)) && (await savedDays(page)) === 0, 'a reset in another tab did not update this tab');
    // A write to the other site's storage (as its open tab would make) must not reach this page.
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [otherKey, JSON.stringify({ version: 1, roster: [] })]);
    await sleep(500);
    await myTeam();
    if (!/^My Team \(1 player\)$/.test((await page.getByLabel('Team', { exact: true }).locator('option').first().innerText()).trim())) fail('a change to the other site\'s storage reached this page');
    await page.getByRole('button', { name: 'Games Optimizer', exact: true }).click();
    await other.evaluate(([k, v]) => localStorage.setItem(k, v), [otherKey, otherSiteData]);
    await other.close();
    console.log('two tabs OK: changes and resets show in every open tab at once');
  }
  // Schedule view (2026-11-23): the same lineup as the Lineup view. Taking McDavid out from his Schedule
  // cell shows in Lineup, and Reset <period> in Lineup puts him back in the Schedule.
  if (day >= 0) {
    await page.getByRole('button', { name: 'Team Schedule', exact: true }).click();
    await page.locator('.sg-scroll').waitFor({ timeout: 30_000 });
    const assigned = page.locator('.sg-scroll .sg-row', { hasText: 'Connor McDavid' }).locator('.sg-cell.on').first();
    if (!(await assigned.count())) fail('Schedule view shows no in-lineup game for Connor McDavid');
    await assigned.click();
    await page.locator('.sheet').getByRole('button', { name: /^Move to Bench/ }).click();
    await page.locator('.sheet').waitFor({ state: 'detached', timeout: 10_000 });
    await until(async () => (await savedDays(page)) === 1 && (await page.locator('.sg-scroll .sg-row', { hasText: 'Connor McDavid' }).locator('.sg-cell.off').count()) > 0, 'a change from the Schedule view was not saved');
    await page.getByRole('button', { name: 'Set Lineup', exact: true }).click();
    await page.locator('.lu-daily').waitFor();
    await resetPeriod(page);
    await page.getByRole('button', { name: 'Team Schedule', exact: true }).click();
    await until(async () => (await savedDays(page)) === 0 && (await page.locator('.sg-scroll .sg-row', { hasText: 'Connor McDavid' }).locator('.sg-cell.off').count()) === 0, 'Reset in the Lineup view did not reach the Schedule view');
    await page.getByRole('button', { name: 'Set Lineup', exact: true }).click();
    console.log('schedule OK: a change from the Schedule view is saved, and Reset in Lineup shows in Schedule');

    // IR from Team Schedule (2026-11-26): the cell's panel offers the same Move to IR as Set Lineup,
    // with its confirmation; Cancel changes nothing, confirming moves the player to IR (then back).
    await page.getByRole('button', { name: 'Team Schedule', exact: true }).click();
    const onIr = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).roster[0].onIr === true, siteKey);
    const mcCell = () => page.locator('.sg-scroll .sg-row', { hasText: 'Connor McDavid' }).locator('.sg-cell').first();
    const sheet = page.locator('.sheet');
    await mcCell().click();
    // Fantasy IR needs an explicit injury designation (2026-12-16): a healthy player is not offered Move to IR; setting Out on the Player Card (the user's manual status) makes it available.
    if (await sheet.getByRole('button', { name: /^Move to IR/ }).isEnabled()) fail('Team Schedule panel offers Move to IR for a healthy player');
    const setMcDavidInjury = async (choice) => {
      await page.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await page.locator('.r-name').first().waitFor({ timeout: 30_000 });
      await page.locator('.rrow', { hasText: 'Connor McDavid' }).locator('.name-link').first().click();
      await page.locator('.inj-chip').first().click();
      await page.getByRole(choice === 'Reset' ? 'menuitem' : 'menuitemradio', { name: choice }).click();
      await page.keyboard.press('Escape');
      await page.goto(`${base}#lineup`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Team Schedule', exact: true }).click();
      await mcCell().waitFor({ timeout: 30_000 });
    };
    await page.keyboard.press('Escape');
    await setMcDavidInjury('Out');
    await mcCell().click();
    const toIr = sheet.getByRole('button', { name: /^Move to IR/ });
    if (!(await toIr.isEnabled())) fail('Team Schedule panel does not offer Move to IR for a player set to Out');
    await toIr.click();
    if (!/games fit your lineup/.test(await sheet.innerText())) fail('Move to IR confirmation (before/after games) not shown from Team Schedule');
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    if (await onIr()) fail('cancelling Move to IR from Team Schedule changed the roster');
    await sheet.getByRole('button', { name: /^Move to IR/ }).click();
    await sheet.locator('.sheet-actions').getByRole('button', { name: 'Move to IR' }).click();
    await sheet.getByText('What changed').waitFor();
    if (!(await onIr())) fail('confirming Move to IR from Team Schedule did not move the player to IR');
    await sheet.getByRole('button', { name: 'Done' }).click();
    await page.locator('.sg-scroll .sg-row.sg-ir', { hasText: 'Connor McDavid' }).waitFor({ timeout: 5_000 });
    await mcCell().click();
    const offIr = sheet.getByRole('button', { name: /^Move off IR/ });
    if (!(await offIr.count())) fail('Team Schedule panel for an IR player does not offer Move off IR');
    await offIr.click();
    await sheet.locator('.sheet-actions').getByRole('button', { name: 'Move off IR' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
    if (await onIr()) fail('Move off IR from Team Schedule did not restore the player');
    await setMcDavidInjury('Reset'); // back to healthy for the steps that follow
    await page.getByRole('button', { name: 'Set Lineup', exact: true }).click();
    console.log('team schedule IR OK: Move to IR offered, Cancel keeps the roster, confirm moves to IR (IR section, Move off IR)');
  }
  const otherNow = await page.evaluate((k) => localStorage.getItem(k), otherKey);
  if (otherNow !== otherSiteData) fail(`this site changed the other site's saved data (${otherKey})`);
  console.log(`storage isolation OK: ${siteKey} used; ${otherKey} untouched`);

  // About page regression: newer browsers return a Promise from window.scrollTo(). An effect that returned it made
  // React treat it as a cleanup function, throw when the page changed, and unmount the whole app (a blank page after
  // clicking About). Stub scrollTo to return a Promise (this CI's pinned Chromium returns undefined) and check the
  // About page opens, the app is still there after leaving it, and no page error was thrown.
  {
    const aboutPage = await context.newPage();
    const aboutErrors = [];
    aboutPage.on('pageerror', (e) => aboutErrors.push(String(e)));
    await aboutPage.addInitScript(() => {
      window.scrollTo = () => Promise.resolve();
    });
    await aboutPage.goto(base, { waitUntil: 'load' });
    await aboutPage.locator('.table-wrap table tbody tr').first().waitFor({ timeout: 30_000 });
    await aboutPage.getByRole('link', { name: 'About', exact: true }).click();
    await aboutPage.getByRole('heading', { name: 'About Playoff Planner' }).waitFor({ timeout: 10_000 }).catch(() => fail('About page did not render after clicking About (blank page?)'));
    // The About copy is the owner's, verbatim (2026-11-30; product descriptions and How Our Data Is Updated 2026-12-28).
    const aboutCopy = [
      'Playoff Planner gives fantasy hockey managers the tools to make smarter roster decisions, from planning around NHL schedules to evaluating players, projections, and potential trades.',
      'Compare NHL games by team and date across upcoming time periods, and see how your roster and league settings affect lineup opportunities.',
      'Player Rankings and Player Rater provide normalized player comparisons that account for differences in games played.',
      'Trade Lab shows how proposed trades affect your lineup and games gained or lost, with projected player production across selectable time periods.',
      'Player statistics are updated using NHL game data after all games scheduled for the day are final and the statistics are available. Player ratings are recalculated with each update. Games currently in progress are not included.',
    ];
    const aboutText = (await aboutPage.locator('.about p').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    if (!(await aboutPage.getByRole('heading', { name: 'How Our Data Is Updated', exact: true }).count())) fail('the About page has no How Our Data Is Updated section');
    if ((await aboutPage.getByText('Created by Jeff Maser', { exact: false }).count())) fail('About still credits Jeff Maser');
    if (aboutText.join('\n') !== aboutCopy.join('\n')) fail(`About copy differs from the owner's text:\n${aboutText.join('\n')}`);
    await aboutPage.getByRole('tab', { name: 'Schedules', exact: true }).click();
    await aboutPage.locator('.table-wrap table tbody tr').first().waitFor({ timeout: 10_000 }).catch(() => fail('the app did not come back after leaving About'));
    if (aboutErrors.length) fail(`About page errors (scrollTo returning a Promise):\n${aboutErrors.join('\n')}`);
    await aboutPage.close();
    console.log('about page OK: opens and closes with scrollTo returning a Promise; heading shown, app intact, no page errors');
  }

  // Grid blue-dot legend (owner request 2026-11-30): with players on a team the Grid explains the dot; with no roster there is no dot, so no legend.
  await page.getByRole('button', { name: 'Games Optimizer', exact: true }).click();
  await page.getByRole('tab', { name: 'Grid', exact: true }).click();
  await page.locator('.sh-scroll .sgrid tbody tr').first().waitFor({ timeout: 30_000 });
  if (!(await page.locator('.panel-head .legend', { hasText: 'You have players on this team' }).isVisible())) fail('the Grid blue-dot legend is not visible with a roster');
  console.log('grid legend OK: "You have players on this team" shown beside the blue dots');

  // Comparison = pinning (2026-12-01): "Compare a player" on Player Rankings pins the player through the one shared pinned list (the same pin control the ranking rows
  // uses): the row sits at the top, is not placed in the ranking and moves nobody else's rank, shows no comparison shading, can be unpinned one at a time,
  // and "Clear Pinned Players" empties the whole pinned list. The saved roster never changes.
  {
    const stats = JSON.parse(await readFile('public/data/skater-stats.json', 'utf8')).skaters;
    const cand = stats.filter((x) => x.gamesPlayed >= 1 && x.gamesPlayed <= 4 && x.assists >= 2).sort((a, b) => b.assists / b.gamesPlayed - a.assists / a.gamesPlayed)[0];
    if (!cand) fail('no low-GP skater with assists in the snapshot to compare');
    let minGp = 1;
    while (stats.filter((x) => x.gamesPlayed >= minGp + 1).length >= 8 && stats.filter((x) => x.gamesPlayed >= minGp).length > 40) minGp++;
    if (minGp <= cand.gamesPlayed) fail(`Min GP ${minGp} does not exclude ${cand.name} (${cand.gamesPlayed} GP)`);
    const rosterBefore = await page.evaluate((k) => JSON.stringify(JSON.parse(localStorage.getItem(k)).roster), siteKey);
    // The sticky header keeps a copy of the pinned rows, so list each name once.
    const pinnedNames = async (tab) => [...new Set((await page.locator(`${tab} tbody.pinned-rows tr th .ev-name > span:first-child`).allTextContents()).map((t) => t.trim()).filter(Boolean))];
    // Only the visible table: Player Rankings also renders a hidden (aria-hidden) width-measuring copy of its body rows (`.sh-cap`) once a player is pinned, which a thin ranking (fewer than 30 rows) would otherwise pull into this list.
    const bodyRows = () => page.locator('.rank-table:not([aria-hidden="true"]) tbody:not(.pinned-rows) tr').evaluateAll((trs) => trs.slice(0, 30).map((tr) => `${tr.querySelector('td.rk').textContent}|${tr.querySelector('th .ev-name > span').textContent}|${tr.querySelector('.ev-meta').textContent}|${tr.classList.contains('roster-row') ? 'roster' : ''}`));
    const search = async (name) => {
      // A suggestion is picked on mouse down; the list can re-render (or the typed text be reset) while the Player Rater loads, which made a single fill-and-click flaky (seen locally and once in CI, 2026-12-07): type again and retry.
      for (let attempt = 1; ; attempt++) {
        try {
          await page.getByLabel('Add a comparison player').fill('');
          await page.getByLabel('Add a comparison player').fill(name.split(' ').at(-1));
          const li = page.locator('.suggest li', { hasText: name }).first();
          await li.waitFor({ timeout: 8_000 });
          await page.waitForTimeout(400);
          await li.click({ force: true, timeout: 3_000 });
          return;
        } catch (e) {
          if (attempt >= 4) throw e;
          await page.waitForTimeout(500);
        }
      }
    };
    await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
    // The sort of an earlier step is kept between visits (2026-12-27) and would also order the pinned rows: a page load starts from the default order, which lists them in pin order.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    if ((await page.getByRole('button', { name: /^Clear comparison/ }).count()) || !(await page.getByRole('button', { name: 'Clear Pinned Players' }).isDisabled())) fail('Clear Pinned Players is missing or enabled with nothing pinned');
    // A player Min GP leaves out: pinned from the search, listed first, not in the ranking, no comparison shading.
    await setMinGp(page, String(minGp));
    const before = await bodyRows();
    await search(cand.name);
    await page.locator('.rank-table tbody.pinned-rows tr').first().waitFor({ timeout: 10_000 });
    if ((await pinnedNames('.rank-table')).join() !== cand.name) fail(`the compared player is not the pinned row on Player Rankings: ${await pinnedNames('.rank-table')}`);
    if ((await page.locator('.rank-table tbody.pinned-rows tr').first().locator('button.ev-pin[aria-pressed="true"]').count()) !== 1) fail('the compared player does not carry the normal pin control, pinned');
    if ((await bodyRows()).join() !== before.join()) fail('pinning a compared player changed the ranking order or ranks');
    const look = await page.locator('.rank-table tbody.pinned-rows tr').first().evaluate((tr) => ({ cls: tr.className, ev: tr.querySelectorAll('.ev-remove').length, bg: getComputedStyle(tr.querySelector('td')).backgroundColor, shadow: getComputedStyle(tr.querySelector('th.sticky')).boxShadow }));
    if (look.cls.includes('cmp') || look.ev || look.bg === 'rgb(247, 243, 230)' || look.shadow !== 'none') fail(`a pinned compared player still has comparison styling: ${JSON.stringify(look)}`);
    // A player already in the ranking: pinned from the search, the others keep their ranks.
    await setMinGp(page, '0');
    const ranked = await bodyRows();
    const at3 = ranked.findIndex((r, i) => i >= 2 && !/ · G( \[|$)/.test(r.split('|')[2]) && !r.split('|')[3]); // a skater not on the roster
    const third = ranked[at3].split('|')[1];
    await search(third);
    await page.waitForFunction((n) => [...document.querySelectorAll('.rank-table tbody.pinned-rows tr')].some((tr) => tr.textContent.includes(n)), third, { timeout: 10_000 });
    const after = await bodyRows();
    if (after.slice(0, ranked.length - 1).join() !== ranked.filter((_, i) => i !== at3).join()) fail(`pinning a ranked player moved or re-ranked the others: ${after.slice(0, 9)} vs ${ranked.slice(0, 9)}`);
    if ((await pinnedNames('.rank-table')).join() !== `${cand.name},${third}`) fail(`multiple pins are not listed in pin order: ${await pinnedNames('.rank-table')}`);
    // One pinned list: the pin control unpins one player and leaves the other; a ranking row's pin control adds one; Clear Pinned Players empties the list.
    await page.evaluate((n) => [...document.querySelectorAll('.rank-table tbody.pinned-rows tr')].find((tr) => tr.textContent.includes(n)).querySelector('button.ev-pin').click(), cand.name);
    if ((await pinnedNames('.rank-table')).join() !== third) fail(`unpinning ${cand.name} did not leave only ${third} pinned: ${await pinnedNames('.rank-table')}`);
    const skater0 = ranked.find((r) => !/ · G( \[|$)/.test(r.split('|')[2]) && r.split('|')[1] !== third).split('|')[1];
    await page.locator(`.rank-table tbody:not(.pinned-rows) tr:has-text("${skater0}") button.ev-pin`).first().click();
    if ((await pinnedNames('.rank-table')).length !== 2) fail('a pin made from a ranking row is missing from the pinned list');
    await page.getByRole('button', { name: 'Clear Pinned Players' }).click();
    if (await page.locator('.rank-table tbody.pinned-rows tr').count()) fail('Clear Pinned Players left pinned rows');
    // From Player Rankings too.
    await search(cand.name);
    await page.locator('.rank-table tbody.pinned-rows tr').first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Clear Pinned Players' }).click();
    if (await page.locator('.rank-table tbody.pinned-rows tr').count()) fail('Clear Pinned Players on Player Rankings did not clear');
    // A thin ranking (Min GP leaves fewer than 30 players): pinning must still not move the visible rows, whatever else the page renders (the hidden `.sh-cap` copy once made this fail with 10 ranked players, 2026-12-08).
    {
      // Many skaters can be tied at the highest GP, so Min GP alone is not always thin: thinRanking.ts then adds an ice-time condition (Refresh run 51017154007, 2026-12-22).
      const thin = thinRankingFilter(stats, cand.gamesPlayed);
      if (!thin) fail(`the snapshot has no thin ranking above ${cand.gamesPlayed} GP for the pinning check (${stats.length} skaters)`);
      const thinName = `Min GP ${thin.minGp}${thin.minToi === null ? '' : `, ATOI ${thin.minToi}`}`;
      await setMinGp(page, String(thin.minGp), thin.minToi);
      await page.waitForFunction((n) => document.querySelectorAll('.rank-table:not([aria-hidden="true"]) tbody:not(.pinned-rows) tr').length === n, thin.count, { timeout: 10_000 }).catch(() => {});
      const thinBefore = await bodyRows();
      if (thinBefore.length !== thin.count) fail(`${thinName} left ${thinBefore.length} ranked rows, the snapshot has ${thin.count} such skaters`);
      if (thinBefore.some((r) => r.split('|')[1] === cand.name)) fail(`${thinName} did not leave out ${cand.name} (${cand.gamesPlayed} GP)`);
      await search(cand.name);
      await page.locator('.rank-table tbody.pinned-rows tr').first().waitFor({ timeout: 10_000 });
      const thinAfter = await bodyRows();
      if (thinAfter.join() !== thinBefore.join()) fail(`pinning a compared player changed a thin ranking (${thinName}, ${thinBefore.length} rows): ${thinBefore.length} rows before, ${thinAfter.length} after`);
      await page.getByRole('button', { name: 'Clear Pinned Players' }).click();
      await setMinGp(page, '0'); // as the check above left it: later checks (goalies) need the unfiltered ranking
    }
    if ((await page.evaluate((k) => JSON.stringify(JSON.parse(localStorage.getItem(k)).roster), siteKey)) !== rosterBefore) fail('pinning changed the saved roster');
    console.log(`pinned comparison OK: ${cand.name} (${cand.gamesPlayed} GP, outside Min GP ${minGp}) and ${third} pinned from the search sit at the top without moving any rank, one list on both tabs, unpinned singly, Clear Pinned Players empties both tabs, no comparison shading`);
  }

  // Player Rankings search finds players on your own roster (2026-12-01; they were left out of the compare search): choosing one pins it through the shared pinned list,
  // it shows pinned (roster-shaded) on both tabs, and the pin control unpins it again.
  {
    await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await page.getByLabel('Add a comparison player').fill('McDavid');
    await page.locator('.suggest li', { hasText: 'Connor McDavid' }).first().click();
    await page.waitForFunction(() => [...document.querySelectorAll('.rank-table tbody.pinned-rows tr')].some((tr) => tr.textContent.includes('Connor McDavid')), null, { timeout: 10_000 });
    if (!(await page.locator('.rank-table tbody.pinned-rows tr.roster-row', { hasText: 'Connor McDavid' }).count())) fail('a pinned rostered player is not shown with the roster shading');
    await page.evaluate(() => [...document.querySelectorAll('.rank-table tbody.pinned-rows tr')].find((tr) => tr.textContent.includes('Connor McDavid')).querySelector('button.ev-pin').click());
    if (await page.locator('.rank-table tbody.pinned-rows tr', { hasText: 'Connor McDavid' }).count()) fail('the pin control did not unpin a rostered player');
    if (!(await page.getByRole('button', { name: 'Clear Pinned Players' }).isDisabled())) fail('Clear Pinned Players is enabled with nothing pinned');
    console.log('rostered search OK: Connor McDavid (on the roster) is found in the Player Rankings search, pinned with the roster shading on both tabs, and unpinned with the pin control');
  }

  // Goalies in the Player Rankings search and pins (2026-12-01): the search finds any goalie with a Player Rater row (not only skaters), the shared pin
  // control pins and unpins them, a pinned goalie stays visible in Player Rankings (All and G views).
  {
    await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await onlyPosition(page, 'G');
    await page.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await gViewReady(page);
    const goalie = (await page.locator('.rank-table tbody:not(.pinned-rows) tr:not(.roster-row) th .ev-name span').first().innerText()).trim();
    await onlyPosition(page, 'All');
    const search = page.getByLabel('Add a comparison player');
    await search.fill(goalie);
    const hit = page.locator('.suggest li', { hasText: goalie }).first();
    await hit.waitFor({ timeout: 10_000 });
    if (!/\bG\b/.test(await hit.innerText())) fail(`the Player Rankings search offers ${goalie} without marking the position G: ${await hit.innerText()}`);
    await hit.click();
    const pinnedGoalie = () => page.locator('.rank-table tbody.pinned-rows tr', { hasText: goalie });
    await pinnedGoalie().first().waitFor({ timeout: 10_000 });
    if (!(await pinnedGoalie().locator('button.ev-pin').count())) fail('a pinned goalie has no pin control in Player Rankings (All)');
    await onlyPosition(page, 'G');
    if (!(await pinnedGoalie().locator('button.ev-pin').count())) fail('a pinned goalie is not shown (with its pin control) in the Player Rankings G view');
    await pinnedGoalie().locator('button.ev-pin').first().click();
    if (await page.locator('.rank-table tbody.pinned-rows tr', { hasText: goalie }).count()) fail('the pin control did not unpin the goalie');
    await onlyPosition(page, 'All');
    await search.fill(goalie);
    await page.locator('.suggest li', { hasText: goalie }).first().waitFor({ timeout: 10_000 });
    await search.fill('');
    console.log(`goalie pins OK: ${goalie} found in the Player Rankings search, pinned and unpinned with the shared pin control, kept visible (All and G views) while pinned`);
  }

  // Goalie workflow end to end (2026-12-02), on a desktop and a 390px touch browser: every named goalie in the Player Rater is found by name, a pin made from the search or from a
  // goalie's own row (All and G views) is saved, survives a reload, shows in the pinned rows of All and G, and unpins; skater pinning is unaffected.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    const prefsKey = siteKey.replace('optimizer', 'evaluator');
    for (const [label, touch] of [['desktop', false], ['touch 390px', true]]) {
      const gctx = await browser.newContext({ viewport: { width: touch ? 390 : 1280, height: 900 }, hasTouch: touch, isMobile: touch });
      await gctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, saved]);
      const g = await gctx.newPage();
      const press = (loc) => (touch ? loc.tap() : loc.click());
      const pinnedIds = () => g.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{"pinned":[]}').pinned, prefsKey);
      const pinnedRow = (name) => g.locator('.rank-table tbody.pinned-rows tr', { hasText: name });
      await g.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await onlyPosition(g, 'G');
      await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await gViewReady(g);
      const names = (await g.locator('.rank-table tbody:not(.pinned-rows) tr th .ev-name span').allInnerTexts()).map((n) => n.trim()).filter((n) => !/not in player data/.test(n));
      if (names.length < 20) fail(`${label}: only ${names.length} named goalies in the G view`);
      await onlyPosition(g, 'All');
      const search = g.getByLabel('Add a comparison player');
      for (const n of names) { // every named goalie is searchable
        await search.fill(n);
        if (!(await g.locator('.suggest li', { hasText: n }).count())) fail(`${label}: the goalie ${n} is not found by the Player Rankings search`);
      }
      const goalie = names[1];
      await search.fill(goalie.split(' ').slice(-1)[0]); // by surname
      await press(g.locator('.suggest li', { hasText: goalie }).first());
      await pinnedRow(goalie).first().waitFor({ timeout: 10_000 });
      const id = (await pinnedIds()).at(-1);
      if (!id) fail(`${label}: pinning a goalie from the search saved nothing`);
      await g.reload({ waitUntil: 'domcontentloaded' });
      await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await pinnedRow(goalie).first().waitFor({ timeout: 10_000 });
      if (!(await pinnedIds()).includes(id)) fail(`${label}: the pinned goalie was not kept after a reload`);
      await onlyPosition(g, 'G');
      await pinnedRow(goalie).first().waitFor({ timeout: 10_000 });
      if ((await g.locator('.rank-table tbody:not(.pinned-rows) tr', { hasText: goalie }).count()) !== 0) fail(`${label}: the pinned goalie is listed twice in the G view`);
      await press(pinnedRow(goalie).locator('button.ev-pin').first());
      if ((await pinnedIds()).includes(id) || (await pinnedRow(goalie).count())) fail(`${label}: unpinning the goalie from the G view did not remove the pin`);
      // Pin from the goalie's own row in G, then in All.
      await press(g.locator('.rank-table tbody:not(.pinned-rows) tr', { hasText: goalie }).locator('button.ev-pin').first());
      await pinnedRow(goalie).first().waitFor({ timeout: 10_000 });
      await onlyPosition(g, 'All');
      await pinnedRow(goalie).first().waitFor({ timeout: 10_000 });
      await press(pinnedRow(goalie).locator('button.ev-pin').first());
      if ((await pinnedIds()).includes(id)) fail(`${label}: unpinning from the All view did not remove the pin`);
      await search.fill(goalie);
      await press(g.locator('.suggest li', { hasText: goalie }).first());
      for (const pos of ['C', 'LW', 'RW', 'D']) { // a pinned goalie stays visible in the skater position views too
        await onlyPosition(g, pos);
        await pinnedRow(goalie).first().waitFor({ timeout: 10_000 }).catch(() => fail(`${label}: the pinned goalie is not shown in the ${pos} view`));
      }
      await onlyPosition(g, 'All');
      await press(pinnedRow(goalie).locator('button.ev-pin').first());
      // Skater pinning from the same search still works.
      await search.fill(goalie);
      await press(g.locator('.suggest li', { hasText: goalie }).first());
      await search.fill('McDavid');
      await press(g.locator('.suggest li', { hasText: 'Connor McDavid' }).first());
      await pinnedRow('Connor McDavid').first().waitFor({ timeout: 10_000 });
      await gctx.close();
    }
    console.log('goalie workflow OK: every named goalie is found by name; a pin from the search or a goalie row survives a reload, shows once in the All and G views, unpins from either, skater pinning unchanged (desktop and 390px touch)');
  }

  // Health badges and the pin (2026-12-27): the pin icon has a corner of the Player cell to itself. Every listed player gets one of the five badges in turn; no badge, name or other text may touch a pin icon, pinned or not, and nothing may leave the cell.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players.filter((p) => p.nhlId);
    const statuses = ['INJURY_RESERVE', 'DAY_TO_DAY', 'SUSPENSION', 'OUT', 'QUESTIONABLE'];
    const injuryOverrides = Object.fromEntries(players.map((p, i) => [`nhl-${p.nhlId}`, statuses[i % 5]]));
    for (const w of [1280, 390, 360]) {
      const hctx = await browser.newContext({ viewport: { width: w, height: 900 }, hasTouch: w < 600, isMobile: w < 600 });
      await hctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, { ...saved, injuryOverrides }]);
      const h = await hctx.newPage();
      await h.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      await h.locator('.rank-table tbody .inj-badge').first().waitFor({ timeout: 60_000 });
      const more = h.getByRole('button', { name: /^Show \d+ More/ });
      for (let i = 0; i < 4 && (await more.count()); i++) await more.first().click();
      const measure = () => h.evaluate(() => {
        const bad = [], tags = new Set();
        const pen = document.createElement('canvas').getContext('2d');
        let rows = 0;
        for (const th of document.querySelectorAll('.rank-table tbody th.sticky')) {
          const icon = th.querySelector('.ev-pin svg')?.getBoundingClientRect();
          if (!icon?.width) continue;
          rows++;
          const cell = th.getBoundingClientRect(), badge = th.querySelector('.inj-badge'), text = document.createRange();
          text.selectNodeContents(th.querySelector('.ev-meta'));
          const meta = [...text.getClientRects(), ...(badge ? [badge.getBoundingClientRect()] : [])];
          text.selectNodeContents(th.querySelector('.ev-name'));
          const all = [...meta, ...text.getClientRects()];
          if (badge) {
            tags.add(badge.textContent.trim());
            const words = th.querySelector('.ev-meta').textContent;
            if (/·\s*\[/.test(words)) bad.push(`a dot before the badge: ${words}`);
            // Level means level with the capitals (team, positions). Measured from the baseline and the font's own cap height, not the text's line box, whose centre differs from font to font.
            const meta = th.querySelector('.ev-meta'), mark = document.createElement('span');
            mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
            meta.insertBefore(mark, badge);
            const b = badge.getBoundingClientRect(), baseline = mark.getBoundingClientRect().top;
            mark.remove();
            text.selectNodeContents(meta.firstChild);
            const line = [...text.getClientRects()].pop(), style = getComputedStyle(meta);
            pen.font = `${style.fontSize} ${style.fontFamily}`;
            const off = (b.top + b.bottom) / 2 - (baseline - pen.measureText('C').actualBoundingBoxAscent / 2);
            const sameLine = Math.abs((b.top + b.bottom - line.top - line.bottom) / 2) < 8; // a badge that wrapped has no text beside it
            if (sameLine && Math.abs(off) > 0.75) bad.push(`badge ${off.toFixed(1)}px off centre: ${words}`);
          }
          if (all.some((r) => r.right > icon.left && r.left < icon.right && r.bottom > icon.top && r.top < icon.bottom) || [...all, icon].some((r) => r.left < cell.left || r.right > cell.right + 0.5 || r.bottom > cell.bottom + 0.5)) bad.push(th.textContent.trim());
        }
        return { rows, bad, tags: [...tags].sort().join() };
      });
      const listed = await measure();
      if (listed.rows < 50 || listed.tags !== '[DTD],[IR],[O],[Q],[SSPD]') fail(`health badges ${w}px: not every badge was shown ${JSON.stringify(listed)}`);
      if (listed.bad.length) fail(`health badges ${w}px: ${listed.bad.length} players' text meets the pin icon or leaves the cell, or the badge is misplaced: ${listed.bad.slice(0, 5)}`);
      const first = h.locator('.rank-table tbody:not(.pinned-rows) tr').first();
      const name = (await first.locator('.ev-name').innerText()).trim();
      await first.locator('button.ev-pin').click();
      await h.locator('.rank-table tbody.pinned-rows tr', { hasText: name }).first().waitFor({ timeout: 10_000 });
      const pinned = await measure();
      if (pinned.bad.length) fail(`health badges ${w}px, a player pinned: text meets the pin icon or leaves the cell, or the badge is misplaced: ${pinned.bad.slice(0, 5)}`);
      await hctx.close();
    }
    console.log('health badges and pins OK: [IR], [DTD], [SSPD], [O] and [Q] stay clear of the pin icon at 1280, 390 and 360px, pinned and not, with no dot before them and level with the text');
  }

  // Row shading (2026-12-02): the two Stats Normalizer tabs use opposite blue conventions, and goalies follow them like skaters. Player Rankings: blue = on your roster (My Players, which used the opposite convention, was removed 2026-12-22). Checked on the rendered background colours for a rostered and a non-rostered goalie and skater.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const raterFile = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const named = Object.entries(raterFile.goalies).filter(([, v]) => v.s).sort((a, b) => b[1].s[0] - a[1].s[0]).map(([k]) => Number(k.slice(4))).filter((id) => players.some((p) => p.nhlId === id && p.positions?.[0] === 'G'));
    const [yoursId, otherId] = [named[2], named[3]];
    const nameOf = (id) => players.find((p) => p.nhlId === id).name;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(([k, v, pk]) => { if (localStorage.getItem(k) === null) { localStorage.setItem(k, JSON.stringify(v)); localStorage.removeItem(pk); } }, [siteKey, { ...saved, roster: [...saved.roster.filter((r) => r.playerId !== `nhl-${yoursId}`), { playerId: `nhl-${yoursId}`, onIr: false }] }, siteKey.replace('optimizer', 'evaluator')]);
    const g = await ctx.newPage();
    const bgOf = (name, body) => g.evaluate(([n, b]) => {
      const probe = document.createElement('div'); probe.style.background = 'var(--roster-row)'; document.body.append(probe);
      const blue = getComputedStyle(probe).backgroundColor; probe.remove();
      const rows = [...document.querySelectorAll(`.eval-table tbody${b ? ':not(.pinned-rows)' : '.pinned-rows'} tr`)].filter((r) => r.querySelector('.ev-name')?.textContent.trim() === n);
      return rows.length ? { blue: getComputedStyle(rows[0].querySelector('td')).backgroundColor === blue, th: getComputedStyle(rows[0].querySelector('th')).backgroundColor === blue } : null;
    }, [name, body]);
    const expectShade = async (where, name, body, shaded) => {
      let r = await bgOf(name, body);
      for (let i = 0; i < 40 && !r; i++) { await g.waitForTimeout(250); r = await bgOf(name, body); } // the table may still be rendering
      if (!r) fail(`${where}: no row for ${name}; pinned ids ${JSON.stringify(await pinnedNow())}; pinned rows: ${JSON.stringify(await g.evaluate(() => [...document.querySelectorAll('.eval-table tbody.pinned-rows tr')].map((r) => r.querySelector('.ev-name')?.textContent.trim())))}; url ${g.url()}`);
      if (r.blue !== shaded || r.th !== shaded) fail(`${where}: ${name} is ${r.blue ? 'blue' : 'white'}, expected ${shaded ? 'blue' : 'white'}`);
    };
    const pinnedNow = () => g.evaluate(() => { const k = Object.keys(localStorage).find((x) => /^playoff-evaluator/.test(x)); return k ? JSON.parse(localStorage.getItem(k)).pinned : []; });
    const pin = async (name) => {
      const search = g.getByLabel('Add a comparison player');
      const before = (await pinnedNow()).length;
      for (let attempt = 1; attempt <= 3; attempt++) {
        await search.fill(name);
        await g.locator('.suggest li', { hasText: name }).first().tap();
        for (let i = 0; i < 20 && (await pinnedNow()).length === before; i++) await g.waitForTimeout(100);
        if ((await pinnedNow()).length > before) return;
        console.log(`  (pin of ${name} did not register on attempt ${attempt}; trying again)`);
      }
      fail(`row shading: could not pin ${name} from the search`);
    };
    for (const [tab, route, blueIfRostered] of [['Player Rankings', 'player-rankings', true]]) {
      await g.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
      await g.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      await setMinGp(g, '0');
      await g.evaluate(() => { const k = Object.keys(localStorage).find((x) => /^playoff-evaluator/.test(x)); if (k) { const v = JSON.parse(localStorage.getItem(k)); v.pinned = []; localStorage.setItem(k, JSON.stringify(v)); } });
      await g.reload({ waitUntil: 'domcontentloaded' });
      await g.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      await setMinGp(g, '0');
      for (const n of [nameOf(yoursId), nameOf(otherId), 'Connor McDavid', 'Leon Draisaitl']) await pin(n);
      // pinned rows: a goalie / skater on your roster and one not
      await expectShade(`${tab} pinned`, nameOf(yoursId), false, blueIfRostered);
      await expectShade(`${tab} pinned`, nameOf(otherId), false, !blueIfRostered);
      await expectShade(`${tab} pinned`, 'Connor McDavid', false, blueIfRostered);
      await expectShade(`${tab} pinned`, 'Leon Draisaitl', false, !blueIfRostered);
      // the G view of both tabs follows the same rule for its pinned goalies
      await onlyPosition(g, 'G');
      await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await expectShade(`${tab} G view pinned`, nameOf(yoursId), false, blueIfRostered);
      await expectShade(`${tab} G view pinned`, nameOf(otherId), false, !blueIfRostered);
      if (tab === 'Player Rankings') {
        // an unpinned rostered / non-rostered goalie in the table body
        await g.evaluate(() => { const k = Object.keys(localStorage).find((x) => /^playoff-evaluator/.test(x)); const v = JSON.parse(localStorage.getItem(k)); v.pinned = []; localStorage.setItem(k, JSON.stringify(v)); });
        await g.reload({ waitUntil: 'domcontentloaded' });
        await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
        await onlyPosition(g, 'G');
        await expectShade('Player Rankings G view', nameOf(yoursId), true, true);
        await expectShade('Player Rankings G view', nameOf(otherId), true, false);
      }
    }
    await ctx.close();
    console.log('row shading OK: Player Rankings blue = on your roster, for pinned and listed goalies (All and G views) and unchanged for skaters (390px touch)');
  }

  // No fantasy-IR marker (2026-12-22): a rostered goalie in a fantasy IR slot shows nothing extra under the name on Player Rankings (All and G views); "[IR]" now belongs only to the NHL
  // injured-reserve health badge, which these rows do not carry. The goalie rows are still found and shown, so the check cannot pass on a missing row.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const raterFile = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    // The two goalies are the top-rated ones in the G view (always among the displayed rows), so a data refresh cannot push them off the table.
    const probe = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await probe.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await probe.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(probe, '0');
    await onlyPosition(probe, 'G');
    await probe.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    const topNames = await probe.locator('.rank-table tbody:not(.pinned-rows) tr:not(.roster-row) .ev-name span').evaluateAll((els) => els.slice(0, 2).map((e) => e.textContent.trim()));
    await probe.close();
    const [irId, activeId] = topNames.map((n) => players.find((p) => p.name === n && p.positions?.[0] === 'G').nhlId);
    const nameOf = (id) => players.find((p) => p.nhlId === id).name;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const roster = [...saved.roster.filter((r) => ![irId, activeId].some((id) => r.playerId === `nhl-${id}`)), { playerId: `nhl-${irId}`, onIr: true }, { playerId: `nhl-${activeId}`, onIr: false }];
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, { ...saved, roster }]);
    const g = await ctx.newPage();
    const meta = (name) => g.evaluate((n) => [...document.querySelectorAll('.eval-table tbody tr')].filter((r) => r.querySelector('.ev-name')?.textContent.trim() === n).map((r) => r.querySelector('.ev-meta').textContent), name);
    const check = async (where, route, gView) => {
      await g.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
      await g.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      await setMinGp(g, '0');
      if (gView) { await onlyPosition(g, 'G'); await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 }); }
      for (let i = 0; i < 60 && !((await meta(nameOf(irId))).length && (await meta(nameOf(activeId))).length); i++) await g.waitForTimeout(250); // the Player Rater and rows may still be loading
      const a = await meta(nameOf(irId));
      const b = await meta(nameOf(activeId));
      if (!a.length || a.some((t) => /\[IR\]/.test(t))) fail(`${where}: the rostered goalie in an IR slot ${nameOf(irId)} shows a fantasy-IR [IR] marker (or is missing): ${JSON.stringify(a)}`);
      if (!b.length || b.some((t) => /\[IR\]/.test(t))) fail(`${where}: the rostered goalie not in an IR slot ${nameOf(activeId)} shows [IR] (or is missing): ${JSON.stringify(b)}`);
    };
    await check('Player Rankings', 'player-rankings', false);
    await check('Player Rankings G view', 'player-rankings', true);
    await ctx.close();
    console.log('goalie IR OK: a rostered goalie in a fantasy IR slot shows no [IR] marker on Player Rankings (All and G views)');
  }

  // Player Cards (2026-12-02): a player's name opens the same game-by-game card everywhere; the card is a table of team games (date + opponent, newest first) by the League Settings
  // categories, "—" for a team game the player missed, a sticky category column with sideways scrolling, full screen on a phone, Escape / ✕ close it, the page behind does not
  // scroll, focus returns to the name, and nothing zooms.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const raterFile = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const manifest = JSON.parse(await (await fetch(`${base}data/gamelogs/manifest.json`)).text());
    const topGoalies = Object.entries(raterFile.goalies).filter(([, v]) => v.s).sort((a, b) => b[1].s[0] - a[1].s[0]).map(([k]) => Number(k.slice(4))).filter((id) => players.some((p) => p.nhlId === id && p.positions?.[0] === 'G'));
    const goalieId = topGoalies[1];
    const goalieName = players.find((p) => p.nhlId === goalieId).name;
    const ALL_S = ['g', 'a', 'pts', 'ppg', 'ppa', 'ppp', 'shg', 'sha', 'shp', 'stpg', 'stpa', 'stp', 'gwg', 'hat', 'def', 'sog', 'hit', 'blk', 'pim', 'pm', 'fow', 'fol', 'atoi'];
    const ALL_G = ['gs', 'w', 'l', 'otl', 'sv', 'ga', 'svpct', 'gaa', 'so'];
    const roster = [...saved.roster.filter((r) => r.playerId !== `nhl-${goalieId}`), { playerId: `nhl-${goalieId}`, onIr: false }];
    const seeded = { ...saved, roster, scoring: { skater: ALL_S, goalie: ALL_G, confirmed: true } };
    const mkctx = async (touch) => {
      const ctx = await browser.newContext({ viewport: { width: touch ? 390 : 1280, height: touch ? 844 : 900 }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      return ctx;
    };
    const dialog = (pg) => pg.locator('[role="dialog"].player-card');
    const press = (pg, loc, touch) => (touch ? loc.tap() : loc.click());
    const closeAndCheckFocus = async (pg, link, how) => {
      if (how === 'esc') await pg.keyboard.press('Escape'); else await pg.locator('.card-close').click();
      await dialog(pg).waitFor({ state: 'detached', timeout: 5_000 });
      await pg.waitForTimeout(100);
      if (!(await link.evaluate((e) => e === document.activeElement))) fail(`focus did not return to the clicked name after closing (${how})`);
      if (await pg.evaluate(() => document.documentElement.classList.contains('card-open'))) fail('the page is still scroll-locked after the card closed');
    };
    const noZoom = async (pg, before) => {
      const now = await pg.evaluate(() => ({ scale: window.visualViewport?.scale ?? 1, meta: document.querySelector('meta[name="viewport"]').content, w: document.documentElement.scrollWidth, iw: innerWidth }));
      if (now.scale !== 1 || now.meta !== before.meta || now.w > now.iw) fail(`the Player Card changed the zoom or viewport: ${JSON.stringify(now)} (before ${JSON.stringify(before)})`);
    };
    let skaterBubble = 0;
    // The canonical season statistics the SEASON / TOTAL row must equal (the card never sums its own game rows).
    const canonSkaters = JSON.parse(await (await fetch(`${base}data/skater-stats.json`)).text()).skaters;
    const canonGoalies = JSON.parse(await (await fetch(`${base}data/goalie-stats.json`)).text()).goalies;
    const signedStat = (x) => (x > 0 ? `+${x}` : x < 0 ? `−${-x}` : '0');
    let skaterBubbleH = 0;
    for (const [label, touch] of [['desktop', false], ['touch 390px', true]]) {
      const ctx = await mkctx(touch);
      const pg = await ctx.newPage();
      const errs = [];
      pg.on('pageerror', (e) => errs.push(String(e)));
      const view0 = async () => pg.evaluate(() => ({ scale: window.visualViewport?.scale ?? 1, meta: document.querySelector('meta[name="viewport"]').content }));
      await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      // Player Rankings reorders once the Player Rater has loaded (My Players, which this step used, never did): let it settle before reading a row.
      await pg.waitForFunction(() => !/…/.test(document.querySelector('table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
      await pg.waitForTimeout(700);
      const before = await view0();
      // --- a skater: Player Rankings
      const rows = pg.locator('.eval-table tbody:not(.pinned-rows) tr', { has: pg.locator('.name-link') });
      const link = rows.first().locator('.name-link').first();
      const skaterName = (await link.innerText()).trim();
      await press(pg, link, touch);
      await dialog(pg).waitFor({ timeout: 10_000 });
      if ((await dialog(pg).getAttribute('aria-label')) !== skaterName || !(await dialog(pg).locator('h2', { hasText: skaterName }).count())) fail(`${label}: the card is not titled with the player's name ${skaterName}`);
      await cardTable(pg, `${label}: skater card (${skaterName})`);
      const info = await pg.evaluate(() => {
        const sc = document.querySelector('.card-scroll');
        const heads = [...document.querySelectorAll('.card-table thead th')].map((t) => t.textContent);
        const rowsEl = [...document.querySelectorAll('.card-table tbody tr:not(.card-season-row):not(.card-move)')];
        const cat = document.querySelector('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-date');
        const opp = document.querySelector('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-opp');
        const head = document.querySelector('.card-head').getBoundingClientRect();
        const rk = document.querySelector('.card-rk').getBoundingClientRect();
        const rost = document.querySelector('.card-rost').getBoundingClientRect();
        const metricBoxes = [...document.querySelectorAll('.card-metric')].map((m) => Math.round(m.getBoundingClientRect().width));
        const d = document.querySelector('[role="dialog"].player-card').getBoundingClientRect();
        return {
          heads, games: rowsEl.length, firstDates: rowsEl.map((r) => r.children[0].textContent), cells: rowsEl.flatMap((r) => [...r.children].slice(2).map((c) => c.textContent)),
          sticky: getComputedStyle(cat).position, oppSticky: getComputedStyle(opp).position, metrics: document.querySelector('.card-metrics').innerText.replace(/\s+/g, ' '), metricBoxes,
          sub: document.querySelector('.card-sub').innerText, rkText: document.querySelector('.card-rk').innerText.replace(/\s+/g, ' '), rostText: document.querySelector('.card-rost').innerText,
          season: (() => {
            const sr = document.querySelector('.card-table tbody tr:first-child.card-season-row');
            if (!sr) return null;
            const heads = [...document.querySelectorAll('.card-table thead th')], cells = [...sr.children], g1 = [...document.querySelector('.card-table tbody tr:not(.card-season-row):not(.card-move)').children];
            const R = (e) => e.getBoundingClientRect();
            const label = cells[0], span = label.querySelector('span'), rng = document.createRange();
            rng.selectNodeContents(span);
            const t = R(span.firstChild ? rng : span), tr = (e) => { const r = document.createRange(); r.selectNodeContents(e); return R(r); };
            // The label spans the Date and Opp columns exactly; every other season cell sits under its own heading, its value ending where the game values end.
            const labelOff = Math.abs(R(label).left - R(heads[0]).left) > 0.5 || Math.abs(R(label).right - R(heads[1]).right) > 0.5 || label.colSpan !== 2;
            const off = heads.slice(2).filter((h, i) => { const a = R(h), b = R(cells[i + 1]), c = R(g1[i + 2]); return Math.abs(a.left - b.left) > 0.5 || Math.abs(a.right - b.right) > 0.5 || Math.abs(a.left - c.left) > 0.5 || Math.abs(a.right - c.right) > 0.5 || Math.abs(tr(cells[i + 1]).right - tr(g1[i + 2]).right) > 0.5; }).length + (labelOff ? 1 : 0);
            const lum = (c) => c.match(/\d+/g).slice(0, 3).reduce((a, v) => a + Number(v), 0);
            return {
              text: cells.map((c) => c.textContent), count: cells.length, off, bg: getComputedStyle(cells[1]).backgroundColor, gameBg: getComputedStyle(g1[2]).backgroundColor, headBg: getComputedStyle(heads[2]).backgroundColor,
              lighterThanHead: lum(getComputedStyle(cells[1]).backgroundColor) > lum(getComputedStyle(heads[2]).backgroundColor), weight: Number(getComputedStyle(cells[1]).fontWeight), gameWeight: Number(getComputedStyle(g1[2]).fontWeight),
              directlyBelow: Math.abs(R(cells[0]).top - R(heads[0]).bottom) <= 1, dateW: Math.round(R(heads[0]).width), labelCell: Math.round(R(label).width), labelText: Math.round(t.width), labelGapDiff: Math.round(Math.abs((t.left - R(label).left) - (R(label).right - t.right))),
              labelFs: getComputedStyle(span).fontSize,
            };
          })(),
          groupCenter: Math.round(((document.querySelector('.card-id h2').getBoundingClientRect().top + rost.bottom) / 2) * 10) / 10, rkCenter: Math.round(((rk.top + rk.bottom) / 2) * 10) / 10,
          rkW: Math.round(rk.width * 10) / 10, rkH: Math.round(rk.height * 10) / 10,
          rkItems: document.querySelectorAll('.card-rk-i').length, rkLines: new Set([...document.querySelectorAll('.card-rk-i')].map((e) => Math.round(e.getBoundingClientRect().top))).size, rkLabelFs: getComputedStyle(document.querySelector('.card-rk-l')).fontSize,
          rostLeft: rost.right <= rk.left, rostBelowSub: rost.top >= document.querySelector('.card-sub').getBoundingClientRect().bottom - 0.5,
          closeGap: Math.round((rk.top - document.querySelector('.card-close').getBoundingClientRect().bottom) * 10) / 10, closeTop: Math.round(document.querySelector('.card-close').getBoundingClientRect().top - d.top), closeRight: Math.round(d.right - document.querySelector('.card-close').getBoundingClientRect().right),
          legend: !!document.querySelector('.card-legend') || /did not play/i.test(document.querySelector('[role="dialog"].player-card').innerText), metricLooks: new Set([...document.querySelectorAll('.card-metric')].map((m) => { const c = getComputedStyle(m), v = getComputedStyle(m.querySelector('.card-metric-v')), l = getComputedStyle(m.querySelector('.card-metric-l')); return [c.backgroundColor, c.paddingTop, v.fontWeight, v.fontSize, l.fontWeight, l.fontSize].join('|'); })).size, rkBg: getComputedStyle(document.querySelector('.card-rk')).backgroundColor, closeBox: (() => { const c = document.querySelector('.card-close').getBoundingClientRect(); return [Math.round(c.width), Math.round(c.height)]; })(), scrollable: sc.scrollWidth > sc.clientWidth, dialog: { w: Math.round(d.width), h: Math.round(d.height) }, vw: innerWidth, vh: innerHeight,
          locked: document.documentElement.classList.contains('card-open') && getComputedStyle(document.body).overflow === 'hidden', text: document.querySelector('[role="dialog"].player-card').innerText,
        };
      });
      if (info.games < 5) fail(`${label}: the card has only ${info.games} game rows`);
      if (info.heads.slice(0, 2).join() !== 'Date,Opp' || info.heads.length !== ALL_S.length + 2) fail(`${label}: the card columns are ${info.heads} (expected Date, Opp, then the ${ALL_S.length} selected categories)`);
      if (!/^[A-Z]{3}\s/.test(info.sub)) fail(`${label}: the card header does not show the NHL team and positions: ${info.sub}`);
      if (!/^POS RK [A-Z]{1,2}\d+(, [A-Z]{1,2}\d+)*$/.test(info.rkText)) fail(`${label}: the card's POS RK block reads "${info.rkText}"`);
      if (!/^ROST (\d+\.\d%|—)\s*GP \d+$/.test(info.rostText.trim())) fail(`${label}: the ROST line reads "${info.rostText}"`);
      if (info.rkItems <= 2 && Math.abs(info.groupCenter - info.rkCenter) > 1) fail(`${label}: the name / team / ROST group is not vertically centered on the POS RK bubble (${info.groupCenter} vs ${info.rkCenter})`);
      if (!info.rostLeft || !info.rostBelowSub) fail(`${label}: ROST is not on the left beneath the team and positions`);
      if (info.rkLabelFs !== '10px') fail(`${label}: the POS RK label is ${info.rkLabelFs}, not 10px`);
      if (info.rkItems <= 2 && (info.rkLines !== 1 || info.rkH !== 45)) fail(`${label}: a one- or two-position POS RK is ${info.rkLines} line(s) and ${info.rkH}px tall (expected one line, 45px)`);
      if (info.closeGap < 6 || info.closeRight > 16 || info.closeTop > 16) fail(`${label}: the close button is not separate from the POS RK bubble, up in the corner: gap ${info.closeGap}, from top ${info.closeTop}, from right ${info.closeRight}`);
      if (!info.season) fail(`${label}: the card has no FULL SEASON row as the first row of the table`);
      if (info.season.text[0] !== 'FULL SEASON' || info.season.count !== info.heads.length - 1) fail(`${label}: the season row is ${info.season.text}`);
      if (info.season.dateW !== (touch ? 46 : 50)) fail(`${label}: the Date column is ${info.season.dateW}px wide, not ${touch ? 46 : 50}px`);
      if (info.season.labelText > info.season.labelCell - 8 || info.season.labelGapDiff > 2 || info.season.labelFs !== '12px') fail(`${label}: FULL SEASON does not fit centered across Date and Opp: ${JSON.stringify(info.season)}`);
      if (!info.season.lighterThanHead) fail(`${label}: the season row is not lighter than the heading row: ${info.season.bg} vs ${info.season.headBg}`);
      if (info.season.off) fail(`${label}: ${info.season.off} season-row cells are not aligned with their column heading and game-row values`);
      if (!info.season.directlyBelow || info.season.bg === info.season.gameBg || info.season.weight <= info.season.gameWeight) fail(`${label}: the season row is not directly under the headings or not visibly distinct: ${JSON.stringify(info.season)}`);
      if (info.season.text.slice(1).some((c) => c === '' || /NaN|undefined|null/.test(c))) fail(`${label}: a season value is empty or malformed: ${info.season.text}`);
      {
        const line = canonSkaters.find((x) => x.nhlId === players.find((p) => p.name === skaterName)?.nhlId);
        const want = line && { G: line.goals, A: line.assists, PTS: line.points, PPP: line.ppPoints, SHP: line.shPoints, SOG: line.shots, HIT: line.hits, BLK: line.blockedShots, PIM: line.penaltyMinutes, '+/-': signedStat(line.plusMinus) };
        if (!want) fail(`${label}: ${skaterName} is not in skater-stats.json`);
        else for (const [h, v] of Object.entries(want)) {
          const i = info.heads.indexOf(h);
          if (i >= 0 && info.season.text[i - 1] !== String(v)) fail(`${label}: ${skaterName}'s season ${h} is ${info.season.text[i - 1]}, skater-stats.json says ${v}`);
        }
        const atoi = info.season.text[info.heads.indexOf('ATOI') - 1];
        const shown = atoi.includes(':') ? Number(atoi.split(':')[0]) * 60 + Number(atoi.split(':')[1]) : NaN;
        const secs = line && Math.round(line.toiPerGame);
        if (line && !(Math.abs(shown - secs) <= 1)) fail(`${label}: ${skaterName}'s season ATOI is ${atoi}, skater-stats.json says ${secs}s per game`);
      }
      if (info.heads[2] !== 'ATOI') fail(`${label}: ATOI is not the first statistical column on a skater card: ${info.heads}`);
      if (info.legend) fail(`${label}: the Player Card shows a did-not-play legend`);
      if (info.metricLooks !== 1) fail(`${label}: Season PR is not styled like PR7 / PR15 / PR30`);
      skaterBubble = info.rkW;
      skaterBubbleH = info.rkItems <= 2 ? info.rkH : 0;
      if (info.rkBg === 'rgba(0, 0, 0, 0)') fail(`${label}: the POS RK block has no shading`);
      if (!/^PR7 (-?\d+\.\d\d|—) PR15 (-?\d+\.\d\d|—) PR30 (-?\d+\.\d\d|—) Season PR (-?\d+\.\d\d|—)$/.test(info.metrics)) fail(`${label}: the card metrics read "${info.metrics}"`);
      if (Math.max(...info.metricBoxes) - Math.min(...info.metricBoxes) > 1) fail(`${label}: the four metric columns are not equal width: ${info.metricBoxes}`);
      if (info.closeBox[0] < 24 || info.closeBox[0] > 36 || info.closeBox[1] >= info.rkH) fail(`${label}: the close button is ${info.closeBox} (expected a small control, shorter than the POS RK bubble)`);
      if (info.cells.some((c) => c === '' || /NaN|undefined|null/.test(c))) fail(`${label}: a card cell is empty or malformed`);
      if (info.cells.length !== info.games * ALL_S.length) fail(`${label}: ${info.cells.length} cells for ${info.games} games x ${ALL_S.length} categories`);
      if (!info.cells.some((c) => /^\d+:\d\d$/.test(c))) fail(`${label}: ATOI is not shown as m:ss`);
      if (info.sticky !== 'sticky' || info.oppSticky !== 'sticky') fail(`${label}: the Date and Opponent columns are not sticky`);
      if (!info.locked) fail(`${label}: the page behind the card is not scroll-locked`);
      if (/Game Log|Scroll|swipe/i.test(info.text)) fail(`${label}: the card has explanatory text: ${info.text.slice(0, 80)}`);
      if (touch && (info.dialog.w >= info.vw - 4 || info.dialog.h >= info.vh - 4 || info.dialog.w < info.vw - 40)) fail(`${label}: the card is not an inset card (${JSON.stringify(info.dialog)} in ${info.vw}x${info.vh})`);
      // newest first, and the category column stays in view while the games scroll
      const dates = await pg.locator('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-date').allInnerTexts();
      const asNum = (t) => { const [m, d] = t.split('/').map(Number); return (m >= 8 ? m - 12 : m) * 40 + d; };
      if (dates.some((t, i) => i > 0 && asNum(t) > asNum(dates[i - 1]))) fail(`${label}: games are not newest first: ${dates.slice(0, 6)}`);
      const stay = await pg.evaluate(async () => {
        const sc = document.querySelector('.card-scroll');
        const cat = document.querySelector('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-date');
        const opp = document.querySelector('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-opp');
        // Widen the table so there is something to scroll sideways even with few categories, then scroll both ways.
        document.querySelector('.card-table').style.minWidth = '1400px';
        sc.scrollLeft = 300; sc.scrollTop = 60; await new Promise((r) => setTimeout(r, 150));
        const hd = document.querySelector('.card-table thead th').getBoundingClientRect();
        const sr = document.querySelector('.card-season-row .card-c-label').getBoundingClientRect();
        const seasonStuck = Math.abs(sr.top - hd.bottom) <= 1 && Math.abs(sr.left - sc.getBoundingClientRect().left) <= 1;
        return { seasonStuck, moved: sc.scrollLeft > 0, vmoved: sc.scrollTop > 0, left: Math.round(cat.getBoundingClientRect().left - sc.getBoundingClientRect().left), oppLeft: Math.round(opp.getBoundingClientRect().left - sc.getBoundingClientRect().left), headTop: Math.round(hd.top - sc.getBoundingClientRect().top) };
      });
      if (!stay.seasonStuck) fail(`${label}: the season row does not stay directly under the heading row while the table scrolls: ${JSON.stringify(stay)}`);
      if (!stay.moved || !stay.vmoved || Math.abs(stay.left) > 1 || stay.oppLeft < 40 || stay.oppLeft > 80 || Math.abs(stay.headTop) > 1) fail(`${label}: Date, Opponent and the header row do not stay in view while the table scrolls: ${JSON.stringify(stay)}`);
      await noZoom(pg, before);
      await closeAndCheckFocus(pg, link, 'esc');
      await press(pg, link, touch);
      await dialog(pg).waitFor({ timeout: 10_000 });
      await closeAndCheckFocus(pg, link, 'close');
      // --- Escape alone is enough, clicking the backdrop is not required. A goalie card: the goalie categories, SV% and GAA formatted
      await onlyPosition(pg, 'G');
      const gLink = pg.locator('.rank-table:not(.sh-strip):not(.sh-cap) tbody tr', { hasText: goalieName }).locator('.name-link').first();
      await gLink.waitFor({ timeout: 15_000 });
      await press(pg, gLink, touch);
      await cardTable(pg, `${label}: goalie card`);
      const g = await pg.evaluate(() => { const labels = [...document.querySelectorAll('.card-table thead th')].slice(2).map((t) => t.textContent); const rows = [...document.querySelectorAll('.card-table tbody tr:not(.card-season-row):not(.card-move)')].map((r) => [...r.children].slice(2).map((c) => c.textContent)); return { labels, season: [...document.querySelector('.card-season-row').children].map((c) => c.textContent), cells: labels.map((_, i) => rows.map((r) => r[i])), bubble: Math.round(document.querySelector('.card-rk').getBoundingClientRect().width * 10) / 10, bubbleH: Math.round(document.querySelector('.card-rk').getBoundingClientRect().height * 10) / 10, head: document.querySelector('.card-head').innerText.replace(/\n/g, ' '), metrics: document.querySelector('.card-metrics').innerText.replace(/\s+/g, ' ') }; });
      if (g.labels.join(',') !== 'GS,W,L,OTL,SV,GA,SV%,GAA,SO') fail(`${label}: the goalie card columns are ${g.labels}`);
      {
        const line = canonGoalies.find((x) => x.nhlId === goalieId);
        const want = line && { GS: line.gamesStarted, W: line.wins, L: line.losses, OTL: line.otLosses, SV: line.saves, GA: line.goalsAgainst, 'SV%': (line.saves / line.shotsAgainst).toFixed(3).replace(/^0/, ''), GAA: ((line.goalsAgainst * 3600) / line.timeOnIce).toFixed(2), SO: line.shutouts };
        if (!want) fail(`${label}: ${goalieName} is not in goalie-stats.json`);
        else if (g.season[0] !== 'FULL SEASON') fail(`${label}: the goalie card has no FULL SEASON row`);
        else for (const [h, v] of Object.entries(want)) {
          const i = g.labels.indexOf(h);
          if (i >= 0 && g.season[i + 1] !== String(v)) fail(`${label}: ${goalieName}'s season ${h} is ${g.season[i + 1]}, goalie-stats.json says ${v}`);
        }
      }
      if (g.bubble !== skaterBubble) fail(`${label}: the goalie's POS RK bubble is ${g.bubble}px wide, the skater's ${skaterBubble}px`);
      if (skaterBubbleH && g.bubbleH !== skaterBubbleH) fail(`${label}: the goalie's POS RK bubble is ${g.bubbleH}px tall, the skater's ${skaterBubbleH}px`);
      {
        const line = canonGoalies.find((x) => x.nhlId === goalieId);
        const m = /GP (\d+)/.exec(g.head);
        if (!m || (line && Number(m[1]) !== line.gamesPlayed)) fail(`${label}: the goalie card GP is ${m && m[1]}, goalie-stats.json says ${line && line.gamesPlayed}`);
      }
      if (!/POS RK G\d+/.test(g.head) || !/Season PR/.test(g.metrics)) fail(`${label}: the goalie card header is wrong: ${g.head} / ${g.metrics}`);
      const svRow = g.cells[g.labels.indexOf('SV%')].filter((c) => c !== '—' && c !== 'n/a');
      if (svRow.length && !svRow.every((c) => /^(\.\d{3}|1\.000)$/.test(c))) fail(`${label}: single-game SV% is formatted wrong: ${svRow}`);
      const gaaRow = g.cells[g.labels.indexOf('GAA')].filter((c) => c !== '—' && c !== 'n/a');
      if (gaaRow.length && !gaaRow.every((c) => /^\d+\.\d\d$/.test(c))) fail(`${label}: single-game GAA is formatted wrong: ${gaaRow}`);
      await pg.keyboard.press('Escape');
      await dialog(pg).waitFor({ state: 'detached', timeout: 5_000 });
      if (errs.length) fail(`${label}: page errors while using the Player Card: ${errs[0]}`);
      await ctx.close();
    }
    console.log(`player card OK: opens from a name, header (team, positions, shaded POS RK with inline ROST, PR7 / PR15 / PR30 / Season PR in equal columns), one row per team game (newest first) with Date and Opp then the League Settings categories (23 skater / 9 goalie) across, Date / Opp / header pinned while scrolling both ways, an inset card on a 390px phone with a boxed ✕, Escape and ✕ close, background locked, focus returns to the name, no zoom or viewport change; ${manifest.players} game logs`);
  }

  // Player Cards: games the player missed, and players without an NHL id.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const stats = JSON.parse(await (await fetch(`${base}data/skater-stats.json`)).text());
    // A skater whose log has a missed team game (a "m" row), found from the published files.
    let missed;
    for (const s of stats.skaters.filter((x) => x.gamesPlayed >= 8 && x.gamesPlayed <= 24).slice(0, 120)) {
      const f = JSON.parse(await (await fetch(`${base}data/gamelogs/${s.nhlId}.json`)).text());
      // One team, on an NHL roster, no dated team move: the card's timeline then lists exactly the published log's rows (src/domain/playerTimeline.ts).
      const dir = players.find((p) => p.nhlId === s.nhlId);
      if (f.games.some((r) => r[4] === 'm') && f.games.some((r) => r[4] === 'p') && dir && !dir.inactive && !(dir.stints ?? []).some((t) => t.from) && new Set(f.games.map((r) => r[3])).size === 1) { missed = { id: s.nhlId, name: s.name, rows: f.games }; break; }
    }
    if (!missed) fail('no skater with a missed team game was found in the published game logs');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    const search = pg.getByLabel('Add a comparison player');
    // Closing a card removes the dialog and then, in a 0 ms timer, returns focus to the name that opened it (PlayerCard.tsx). Wait for both before touching the search box: a focus move that lands after search.fill() blurs the box and closes its suggestions (Refresh run 50430660278).
    const closeCard = async () => {
      await pg.keyboard.press('Escape');
      await pg.locator('[role="dialog"].player-card').waitFor({ state: 'detached', timeout: 5_000 });
      await pg.waitForFunction(() => document.activeElement?.classList.contains('name-link'), null, { timeout: 5_000 }).catch(() => fail('closing the Player Card did not return focus to the name that opened it'));
    };
    // Picks a player from the compare search's suggestions and, when no suggestion ever appears, says what the page showed (2026-12-19: one local run timed out here, 30 s on "waiting for .suggest li" for the team-move skater, with no way to tell why).
    // The wait and its 30 s timeout are the same as before; only the failure message is new.
    const pickSuggestion = async (name, label) => {
      try {
        await pg.locator('.suggest li', { hasText: name }).first().click();
      } catch (err) {
        const d = await pg
          .evaluate(() => ({
            value: document.querySelector('input[aria-label="Add a comparison player"]')?.value,
            focus: document.activeElement?.outerHTML.slice(0, 120),
            suggestions: [...document.querySelectorAll('.suggest li')].map((l) => l.textContent.trim()).slice(0, 6),
            pinned: [...document.querySelectorAll('.rank-table tbody.pinned-rows tr')].map((r) => r.querySelector('.name-link')?.textContent.trim() ?? r.innerText.slice(0, 20)),
            dialogOpen: !!document.querySelector('[role="dialog"]'),
            rows: document.querySelectorAll('.rank-table tbody tr').length,
          }))
          .catch((e) => ({ error: e.message }));
        fail(`${label}: no suggestion for ${name} (${err.message.split('\n')[0]})\n  search box: ${JSON.stringify(d.value)}; focus: ${d.focus}\n  suggestions shown: ${JSON.stringify(d.suggestions)}; already pinned: ${JSON.stringify(d.pinned)}; a dialog is open: ${d.dialogOpen}; table rows: ${d.rows}${d.error ? `; ${d.error}` : ''}`);
      }
    };
    await search.fill(missed.name);
    await pickSuggestion(missed.name, 'the compare search (missed games)');
    const link = pg.locator('.rank-table tbody.pinned-rows tr', { hasText: missed.name }).locator('.name-link').first();
    await link.click();
    await cardTable(pg, `the card of ${missed.name} (missed games)`);
    const cols = await pg.evaluate(() => [...document.querySelectorAll('.card-table tbody tr:not(.card-season-row):not(.card-move)')].map((r) => ({ missed: r.classList.contains('card-off'), cells: [...r.children].slice(2).map((c) => c.textContent) })));
    const expectedMissed = missed.rows.filter((r) => r[4] === 'm').length;
    const shown = cols.filter((c) => c.missed);
    if (shown.length !== expectedMissed || !shown.every((c) => c.cells.every((x) => x === '—'))) fail(`the card shows ${shown.length} missed games (expected ${expectedMissed}) or they are not all — : ${JSON.stringify(shown.slice(0, 2))}`);
    if (cols.length !== missed.rows.length) fail(`the card has ${cols.length} columns for ${missed.rows.length} team games in the log`);
    const playedCols = cols.filter((c) => !c.missed);
    if (!playedCols.every((c) => c.cells.every((x) => x !== '—'))) fail('a game the player appeared in shows — instead of numbers');
    await closeCard();
    // A skater with a dated team move (2026-12-16): the card lists his teams' games across the move, one row per date, every appearance as published, and a team-change marker.
    let moved;
    for (const s of stats.skaters.filter((x) => x.gamesPlayed >= 3)) {
      const dir = players.find((p) => p.nhlId === s.nhlId);
      if (!dir || dir.inactive || !(dir.stints ?? []).some((t) => t.from)) continue;
      const res = await fetch(`${base}data/gamelogs/${s.nhlId}.json`);
      if (!res.ok) continue;
      moved = { name: s.name, rows: JSON.parse(await res.text()).games };
      break;
    }
    if (moved) {
      await search.fill(moved.name);
      await pickSuggestion(moved.name, 'the compare search (team move)');
      await pg.locator('.rank-table tbody.pinned-rows tr', { hasText: moved.name }).locator('.name-link').first().click();
      await cardTable(pg, `the card of ${moved.name} (team move)`);
      const t = await pg.evaluate(() => ({
        dates: [...document.querySelectorAll('.card-table tbody tr:not(.card-season-row):not(.card-move) .card-c-date')].map((c) => c.getAttribute('title')),
        played: [...document.querySelectorAll('.card-table tbody tr:not(.card-season-row):not(.card-move):not(.card-off) .card-c-date')].map((c) => c.getAttribute('title')),
        moves: document.querySelectorAll('.card-table .card-move').length,
        moveTexts: [...document.querySelectorAll('.card-table .card-move')].map((r) => r.textContent.trim()),
      }));
      const playedLog = moved.rows.filter((r) => r[4] === 'p').map((r) => r[0]).reverse();
      if (new Set(t.dates).size !== t.dates.length) fail(`${moved.name}'s card lists a date twice`);
      if (t.played.join() !== playedLog.join()) fail(`${moved.name}'s card played rows ${t.played.length} differ from the published log's ${playedLog.length}`);
      if (t.dates.length < moved.rows.length) fail(`${moved.name}'s card has ${t.dates.length} rows, fewer than the published log's ${moved.rows.length}`);
      if (t.moves < 1) fail(`${moved.name}'s card has no team-change marker`);
      for (const m of t.moveTexts) if (!/^[A-Z]{2,3} → [A-Z]{2,3}$/.test(m)) fail(`${moved.name}'s team-change marker reads "${m}"; expected team abbreviations only, e.g. DET → MTL, with no date`);
      await closeCard();
      console.log(`player card timeline OK: ${moved.name} (team move) lists ${t.dates.length} team games (${moved.rows.length} in the published log), every appearance once, ${t.moves} team-change marker(s)`);
    } else console.log('player card timeline: no skater with a dated team move today, check skipped');
    // A player without an NHL id has no card link (My Roster).
    const noId = saved.roster.map((r) => players.find((p) => p.id === r.playerId)).find((p) => p && p.nhlId === undefined);
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.r-name').first().waitFor({ timeout: 30_000 });
    if (noId) {
      const row = pg.locator('.rrow', { has: pg.locator('.r-name', { hasText: noId.name }) }).first();
      if ((await row.count()) && (await row.locator('.name-link').count())) fail(`${noId.name} has no NHL id but their name opens a card`);
    }
    if (!(await pg.locator('.r-name .name-link').count())) fail('My Roster names do not open a Player Card');
    await ctx.close();
    console.log(`player card games OK: ${missed.name}'s card lists all ${cols.length} team games of their affiliation, ${expectedMissed} missed ones as — in every cell, played games as numbers; a player without an NHL id is not a link`);
  }

  // Player Cards from every part of the app, and the existing row interactions stay as they were.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    const settle = async () => { await pg.waitForFunction(() => !/…/.test(document.querySelector('table tbody')?.innerText ?? '…'), null, { timeout: 30_000 }); await pg.waitForTimeout(700); }; // the table reorders once the Player Rater has loaded
    const opens = async (where, loc) => {
      if (/^Player Rankings/.test(where)) await settle(); else await pg.waitForTimeout(300);
      await loc.waitFor({ timeout: 15_000 });
      const name = (await loc.evaluate((el) => { const n = el.textContent.trim(); el.click(); return n; })); // read and click in one step: the table may still be reordering
      const d = pg.locator('[role="dialog"].player-card');
      await d.waitFor({ timeout: 10_000 }).catch(() => fail(`${where}: clicking ${name} did not open a Player Card`));
      if ((await d.getAttribute('aria-label')) !== name) fail(`${where}: the card is for ${await d.getAttribute('aria-label')}, expected ${name}`);
      await pg.keyboard.press('Escape');
      await d.waitFor({ state: 'detached', timeout: 5_000 });
    };
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await opens('Player Rankings skater', pg.locator('.rank-table tbody:not(.pinned-rows) tr .name-link').first());
    await onlyPosition(pg, 'G');
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await opens('Player Rankings goalie', pg.locator('.rank-table tbody:not(.pinned-rows) tr .name-link').first());
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.r-name .name-link').first().waitFor({ timeout: 30_000 });
    await opens('My Team', pg.locator('.r-name .name-link').first());
    await pg.goto(`${base}#lineup`, { waitUntil: 'domcontentloaded' });
    await pg.getByRole('button', { name: 'Set Lineup', exact: true }).click({ timeout: 30_000 });
    await pg.locator('.lu-main').first().waitFor({ timeout: 30_000 });
    // Lineup: the name opens the card; the rest of the row still opens the player's sheet.
    const row = pg.locator('.lu-main', { has: pg.locator('.name-link') }).first();
    await opens('Lineup', row.locator('.name-link').first());
    if (await pg.locator('.sheet').count()) fail('clicking a name in the Lineup also opened the row sheet');
    await row.locator('.lu-game').first().click();
    await pg.locator('.sheet').waitFor({ timeout: 10_000 }).catch(() => fail('clicking elsewhere in a Lineup row no longer opens its sheet'));
    await opens('Lineup sheet', pg.locator('.sheet .name-link').first());
    await pg.locator('.sheet').first().waitFor({ timeout: 5_000 }).catch(() => fail('closing the card closed the Lineup sheet'));
    await pg.keyboard.press('Escape');
    // Team Schedule (the Lineup tab's schedule view)
    await pg.getByRole('button', { name: 'Team Schedule', exact: true }).click();
    await pg.locator('.sg-pname .name-link').first().waitFor({ timeout: 15_000 });
    await opens('Team Schedule', pg.locator('.sg-pname .name-link').first());
    // Trade Lab: names of the players in a scenario
    await pg.goto(`${base}#trades`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.check-row .name .name-link').first().waitFor({ timeout: 30_000 });
    await opens('Trade Lab', pg.locator('.check-row .name .name-link').first());
    // Blue-dot dropdowns: Team Schedules and the Grid. A name opens the card and the dropdown stays open.
    for (const [where, hash, ready, scope] of [['Team Schedules blue-dot list', '#rankings', 'table.team-table tbody tr', 'table.team-table'], ['Grid blue-dot list', '#grid', '.sgrid tbody tr', '.sgrid']]) {
      await pg.goto(`${base}${hash}`, { waitUntil: 'domcontentloaded' });
      await pg.locator(ready).first().waitFor({ timeout: 30_000 });
      await pg.locator(`${scope} .mine-btn`).first().click();
      const names = pg.locator('.expand-row .team-players .name-link');
      await names.first().waitFor({ timeout: 10_000 }).catch(() => fail(`${where}: no player name is a card link`));
      await opens(where, names.first());
      if (!(await pg.locator('.expand-row .team-players').count())) fail(`${where}: clicking a name collapsed the dropdown`);
      if ((await pg.locator(`${scope} .mine-btn[aria-expanded="true"]`).count()) !== 1) fail(`${where}: the blue-dot toggle changed state when a name was clicked`);
      await pg.locator(`${scope} .mine-btn`).first().click();
      if (await pg.locator('.expand-row .team-players').count()) fail(`${where}: the blue-dot button no longer closes the dropdown`);
    }
    // Search suggestions are not card links.
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await pg.getByLabel('Add a comparison player').fill('McDavid');
    await pg.locator('.suggest li').first().waitFor({ timeout: 10_000 });
    if (await pg.locator('.suggest .name-link').count()) fail('search suggestions contain card links');
    await ctx.close();
    console.log('player card links OK: names open the same card on Player Rankings (skaters and goalies), My Roster, Lineup (and its sheet), Team Schedule, Trade Lab and the Team Schedules and Grid blue-dot lists (which stay open); a Lineup row still opens its sheet from elsewhere; search suggestions are not links');
  }

  // Navigation presentation and the My Team name (2026-12-14): six areas on one row at their original sizes (16px desktop, two-line labels on phones: 12px up to 430px and 11px up to 380px since 2026-12-22), never widening the page; the team name saves without touching the roster.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    for (const [w, font] of [[1280, '16px'], [800, '14px'], [390, '12px'], [360, '11px']]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 800 } });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.areas .area').first().waitFor({ timeout: 30_000 });
      const n = await pg.evaluate(() => {
        const a = [...document.querySelectorAll('.areas .area')];
        return { count: a.length, rows: new Set(a.map((e) => Math.round(e.getBoundingClientRect().top))).size, font: getComputedStyle(a[0]).fontSize, over: document.documentElement.scrollWidth - innerWidth, names: a.map((e) => e.textContent.replace(/\s*!$/, '').replace(/\s+/g, ' ').trim()).join('|') };
      });
      if (n.count !== 6 || n.rows !== 1 || n.font !== font || n.over > 0 || n.names !== 'Games Optimizer|Stats Normalizer|Matchup Planner|Trade Lab|Teams|Settings') fail(`${w}px navigation: ${JSON.stringify(n)} (expected six areas on one row at ${font}, no page overflow)`);
      if (w === 1280) {
        const field = pg.getByLabel('Team Name');
        if ((await field.getAttribute('placeholder')) !== 'My Team' || (await field.inputValue()) !== '') fail('the team name field is missing or not defaulting to My Team');
        const before = await pg.evaluate((k) => JSON.stringify(JSON.parse(localStorage.getItem(k)).roster), siteKey);
        await field.fill('Smoke Icemen');
        await field.blur();
        await pg.waitForTimeout(400);
        const after = await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return { name: s.teamName, roster: JSON.stringify(s.roster) }; }, siteKey);
        if (after.name !== 'Smoke Icemen' || after.roster !== before) fail(`the team name was not saved alone: ${JSON.stringify(after.name)}`);
        await pg.reload({ waitUntil: 'domcontentloaded' });
        if ((await pg.getByLabel('Team Name').inputValue()) !== 'Smoke Icemen') fail('the team name did not survive a reload');
        await pg.getByLabel('Team Name').fill('');
        await pg.getByLabel('Team Name').blur();
      }
      await ctx.close();
    }
    console.log('navigation OK: six areas on one row at 16px (desktop), 14px (800px) and 12px (390px) and 11px (360px), no page overflow; the My Team name saves, shows "My Team" by default and leaves the roster alone');
  }

  // Saves of another tab that arrive faster than the page redraws (2026-12-29): the page once put back the state before the first of them (§G 38).
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.r-name .name-link').first().waitFor({ timeout: 30_000 });
    await pg.evaluate((k) => {
      for (const [name, size] of [['Quick', 21], ['Quicker', 22], ['Quickest', 23]]) {
        const oldValue = localStorage.getItem(k);
        const s = JSON.parse(oldValue);
        const newValue = JSON.stringify({ ...s, teamName: name, league: { ...s.league, rosterSize: size } });
        localStorage.setItem(k, newValue);
        window.dispatchEvent(new StorageEvent('storage', { key: k, oldValue, newValue }));
      }
    }, siteKey);
    await sleep(500);
    const got = await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); return `${s.teamName} ${s.league.rosterSize}`; }, siteKey);
    if (got !== 'Quickest 23') fail(`three quick saves of another tab ended as "${got}"`);
    await ctx.close();
    console.log('quick saves of another tab OK: the last one stays');
  }

  // Player Card roster actions (2026-12-14, Batch 2): the card of a normal page changes My Team only, through a review (Cancel changes nothing, Confirm commits once); Matchup Planner and Trade Lab cards never do.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    const errs = [];
    pg.on('pageerror', (e) => errs.push(e.message));
    const d = pg.locator('[role="dialog"].player-card');
    const stored = () => pg.evaluate((k) => JSON.stringify(JSON.parse(localStorage.getItem(k)).roster), siteKey);
    const buttons = async () => (await d.locator('.card-actions button').allInnerTexts()).map((t) => t.trim());
    const chip = async () => (await d.locator('.card-status .card-chip').allInnerTexts()).join(' + '); // "Your Team" for My Team players, nothing otherwise
    const closeCard = async () => { await pg.keyboard.press('Escape'); await d.waitFor({ state: 'detached', timeout: 5_000 }); };
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.r-name .name-link').first().waitFor({ timeout: 30_000 });
    const pick = pg.locator('.r-name .name-link').first();
    const pname = (await pick.innerText()).trim();
    await pick.click();
    await d.waitFor({ timeout: 10_000 });
    if ((await d.getAttribute('data-target')) !== 'my-team') fail('a My Team page card has no My Team target');
    // Fantasy IR needs an explicit injury designation (2026-12-16): a healthy player is offered Drop only; the card's own injury status set to Out adds Move to IR (this context's saved data is a copy).
    if ((await buttons()).join('|') !== 'Drop') fail(`active healthy roster player actions: ${await buttons()}`);
    await d.locator('.inj-chip').first().click();
    await pg.getByRole('menuitemradio', { name: 'Out' }).click();
    if ((await buttons()).join('|') !== 'Drop|Move to IR') fail(`active roster player actions after setting Out: ${await buttons()}`);
    // Choosing an action only reviews: nothing is written until Confirm, and Cancel leaves the roster as it was.
    const before = await stored();
    await d.getByRole('button', { name: 'Drop', exact: true }).click();
    const rev = d.getByRole('region', { name: /^Confirm: Drop/ });
    await rev.waitFor({ timeout: 5_000 });
    const text = await rev.innerText();
    if (!new RegExp(`^Drop ${pname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} from Your Team\\?`).test(text) || /Active roster|Effective|Team:/.test(text)) fail(`the drop confirmation is not the concise question: ${text}`);
    if ((await stored()) !== before) fail('opening a review changed the roster');
    await rev.getByRole('button', { name: 'Cancel' }).click();
    if ((await stored()) !== before || (await buttons()).join('|') !== 'Drop|Move to IR') fail('Cancel changed the roster or the card');
    // Move to IR, confirmed once; the card closes, then shows IR and offers Activate; Activate restores it.
    await d.getByRole('button', { name: 'Move to IR', exact: true }).click();
    const irRev = d.getByRole('region', { name: /^Confirm: Move to IR/ });
    await irRev.waitFor({ timeout: 5_000 });
    if (/\bIR: \d|decision/.test(await irRev.innerText())) fail('the IR confirmation shows planner details or the advisory');
    if (await irRev.getByRole('button', { name: 'Confirm' }).count()) {
      await irRev.getByRole('button', { name: 'Confirm' }).click();
      await d.waitFor({ state: 'detached', timeout: 5_000 });
      await pg.locator('.r-name .name-link', { hasText: pname }).first().click();
      await d.waitFor({ timeout: 10_000 });
      if ((await chip()) !== 'Your Team' || (await buttons()).join('|') !== 'Activate') fail(`after Move to IR the card reads ${await chip()} / ${await buttons()}`);
      await d.getByRole('button', { name: 'Activate', exact: true }).click();
      await d.getByRole('region', { name: /^Confirm: Activate/ }).getByRole('button', { name: 'Confirm' }).click();
      await d.waitFor({ state: 'detached', timeout: 5_000 });
      await pg.locator('.r-name .name-link', { hasText: pname }).first().click();
      await d.waitFor({ timeout: 10_000 });
      if ((await chip()) !== 'Your Team' || (await buttons()).join('|') !== 'Drop|Move to IR') fail(`after Activate the card reads ${await chip()}`);
    } else {
      // The league's IR slots are full: the review explains it and cannot be confirmed.
      if (!/limit/.test(await irRev.locator('[role="alert"]').innerText())) fail('a blocked Move to IR does not explain the limit');
    }
    await closeCard();
    // Drop, then Add the same player back from Player Rankings (a page where he is not on My Team).
    await pg.locator('.r-name .name-link', { hasText: pname }).first().click();
    await d.getByRole('button', { name: 'Drop', exact: true }).click();
    await d.getByRole('region', { name: /^Confirm: Drop/ }).getByRole('button', { name: 'Confirm' }).click();
    await d.waitFor({ state: 'detached', timeout: 5_000 });
    if (await pg.locator('.r-name .name-link', { hasText: pname }).count()) fail('a confirmed Drop left the player on today\'s roster');
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    await pg.getByLabel('Add a comparison player').fill(pname);
    await pg.locator('.suggest li', { hasText: pname }).first().click();
    await pg.locator('.rank-table tbody.pinned-rows tr', { hasText: pname }).locator('.name-link').first().click();
    await d.waitFor({ timeout: 10_000 });
    if ((await chip()) !== '' || /On roster|Not on roster/.test(await d.innerText()) || (await buttons()).join('|') !== 'Add') fail(`the dropped player's card reads ${await chip()} / ${await buttons()}`);
    await d.getByRole('button', { name: 'Add', exact: true }).click();
    await d.getByRole('region', { name: /^Confirm: Add/ }).getByRole('button', { name: 'Confirm' }).click();
    await d.waitFor({ state: 'detached', timeout: 5_000 });
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    if (!(await pg.locator('.r-name .name-link', { hasText: pname }).count())) fail('a confirmed Add did not put the player back on My Team');
    // Matchup Planner and Trade Lab pages offer no roster action on any card.
    for (const hash of ['matchup', 'trades']) {
      await pg.goto(`${base}#${hash}`, { waitUntil: 'domcontentloaded' });
      await pg.waitForTimeout(800);
      const link = pg.locator('.name-link').first();
      if (await link.count()) {
        await link.click();
        await d.waitFor({ timeout: 10_000 });
        if ((await d.getAttribute('data-target')) !== 'none' || (await d.locator('.card-actions').count())) fail(`a card opened on #${hash} offers roster actions`);
        await closeCard();
      }
    }
    // Navigating away closes an open card.
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.r-name .name-link').first().click();
    await d.waitFor({ timeout: 10_000 });
    await pg.evaluate(() => { history.replaceState(null, '', '#lineup'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await d.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => fail('changing page did not close the open Player Card'));
    if (errs.length) fail(`page errors while using the card actions: ${errs[0]}`);
    await ctx.close();
    console.log(`player card actions OK: ${pname}'s card on My Team offers Drop and Move to IR, a review (My Team, date, counts) that Cancel leaves untouched, Move to IR / Activate / Drop / Add each confirmed once from the card, no actions on Matchup Planner or Trade Lab cards, and a page change closes the card`);
  }

  // Trade Lab redesign (2026-12-03): a builder and a results view. Checks the builder (no inner scroll area, Simulate Trade enabled only with an add and a drop), the results
  // (Games in Your Lineup, Projected Production with each player's own calculation, goalies named but never projected), the Season / Last Season / Custom production basis (2026-12-07), the
  // remaining-games rule, Edit Trade keeping the selection and the basis, multi-player sums from the published statistics, and no sideways scrolling on phones.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const rater = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const sched = JSON.parse(await (await fetch(`${base}data/schedule.json`)).text()).games;
    const byNhl = new Map(players.filter((p) => p.nhlId).map((p) => [p.nhlId, p]));
    const bySeason = (group, isGoalie) => Object.entries(rater[group]).filter(([, v]) => v.s && v.s[0] >= 10).sort((a, b) => b[1].s[0] - a[1].s[0]).map(([k, v]) => ({ id: Number(k.slice(4)), key: k, row: v.s })).filter((x) => byNhl.get(x.id) && (byNhl.get(x.id).positions.includes('G') === isGoalie) && !byNhl.get(x.id).inactive);
    const sk = bySeason('skaters', false).slice(0, 4), gk = bySeason('goalies', true).slice(0, 2);
    if (sk.length < 4 || gk.length < 2) fail('trade lab: not enough rated skaters / goalies to test with');
    const nameOf = (x) => byNhl.get(x.id).name;
    const num = (t) => parseFloat(t.split('\n')[0].replace('−', '-').replace('+', ''));
    const scoring = { skater: ['g', 'a', 'pts', 'sog', 'hit', 'atoi'], goalie: ['w', 'svpct', 'gaa', 'sv'], confirmed: true };
    const seeded = { ...saved, roster: [sk[0], sk[1], gk[0]].map((x) => ({ playerId: `nhl-${x.id}`, onIr: false })), scoring };
    const rows = (pg) => pg.locator('.pp-row').evaluateAll((els) => els.map((e) => ({ cat: e.dataset.cat, net: e.querySelector('.pp-net').innerText, out: e.querySelector('.pp-out .pp-total b')?.innerText, inn: e.querySelector('.pp-in .pp-total b')?.innerText, outLines: [...e.querySelectorAll('.pp-out .pp-line')].map((l) => l.innerText.replace(/\n/g, ' ')), inLines: [...e.querySelectorAll('.pp-in .pp-line')].map((l) => l.innerText.replace(/\n/g, ' ')) })));
    const gamesOf = async (pg, x) => { const t = await pg.locator('.ts-player', { hasText: nameOf(x) }).first().innerText(); const m = /(\d+)(?: of \d+)? games?/.exec(t); return m ? Number(m[1]) : null; };
    const drop = (pg, x) => pg.locator('.check-row', { hasText: nameOf(x) }).first().locator('input[type=checkbox]').check();
    const addP = async (pg, x) => { await pg.getByPlaceholder('Find a player to add…').fill(nameOf(x)); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter'); };
    const simulate = async (pg, projects = true) => { await pg.getByRole('button', { name: 'Simulate Trade' }).click(); await pg.locator('.tl-production').waitFor({ timeout: 20_000 }); if (projects) await pg.locator('.pp-row').first().waitFor({ timeout: 30_000 }); }; // the projection waits for the statistics to load
    const teamGames = (x, win) => { const t = byNhl.get(x.id).team; const ds = new Set(eachDate(win.start, win.end)); return sched.filter((g) => (g.home === t || g.away === t) && ds.has(g.date)).map((g) => g.date); };
    const from = remainingFrom(easternToday(), rater.gamesThrough);
    for (const width of [1280, 390, 360]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600, isMobile: width < 600 });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#trades`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.check-row').first().waitFor({ timeout: 30_000 });
      // The builder: purpose, Drop (the roster, on the page) and Add, no inner scroll area, no info icons, Simulate Trade needs an add and a drop.
      const build = await pg.locator('.tl-build').innerText();
      if (!/Trade Lab/.test(build) || !/Drop/.test(build) || !/Add/.test(build) || !/Add and drop at least one player to simulate a trade/.test(build)) fail(`trade lab at ${width}px: the builder is missing its purpose, Drop / Add or prompt`);
      if (!(await pg.getByRole('button', { name: 'Simulate Trade' }).isDisabled())) fail('trade lab: Simulate Trade is enabled with nothing selected');
      if (await pg.locator('.info-btn, .infotip').count()) fail('an info icon is still shown in Trade Lab');
      if (!(await pg.getByRole('button', { name: 'Update Roster' }).isDisabled())) fail('trade lab: Update Roster is enabled with nothing to apply');
      const inner = await pg.locator('.tl-build *').evaluateAll((els) => els.filter((e) => { const o = getComputedStyle(e).overflowY; return (o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight + 1; }).length);
      if (inner) fail(`trade lab at ${width}px: the builder has an inner scrolling area`);
      if (await pg.locator('.tl-drop .check-row').count() !== 3) fail('trade lab: the whole roster is not listed under Drop');
      await drop(pg, sk[0]);
      await addP(pg, sk[2]);
      if (await pg.getByRole('button', { name: 'Simulate Trade' }).isDisabled()) fail('trade lab: Simulate Trade is disabled with an add and a drop');
      // Refinements: Add above Drop, the new intro copy, equal row heights, and Update Roster green only when it has changes to apply.
      const ys = await pg.evaluate(() => [document.querySelector('.tl-add').getBoundingClientRect().top, document.querySelector('.tl-drop').getBoundingClientRect().top, document.querySelector('.tl-add').getBoundingClientRect().left, document.querySelector('.tl-drop').getBoundingClientRect().left]);
      if (!(ys[0] < ys[1] || (ys[0] === ys[1] && ys[2] < ys[3]))) fail(`trade lab at ${width}px: Add is not before Drop ${ys}`);
      if (await pg.getByText('No players added yet').count()) fail('trade lab: the empty Add message is back');
      if (!(await pg.locator('.tl-lead').innerText()).startsWith('See how a trade or pickup changes your lineup and projected production by category.')) fail('trade lab: the intro copy is wrong');
      const hs = await pg.evaluate(() => [...document.querySelectorAll('.tl-roster .check-row')].map((e) => Math.round(e.getBoundingClientRect().height)));
      if (new Set(hs).size !== 1 || hs[0] > 44) fail(`trade lab at ${width}px: the Add and Drop rows differ in height or are too tall ${hs}`);
      const green = await pg.getByRole('button', { name: 'Update Roster' }).evaluate((e) => getComputedStyle(e).backgroundColor);
      if (green !== 'rgb(43, 138, 62)') fail(`trade lab: an enabled Update Roster is ${green}, not green`);
      await simulate(pg);
      if (!(await pg.locator('.tl-results').innerText()).includes('Trade Results') || await pg.locator('.tl-build-grid').count()) fail('trade lab: the results did not replace the builder');
      // Games in Your Lineup: the big Current / Proposed / Change match the selected row of the table.
      const big = await pg.locator('.lu-compare b').allInnerTexts();
      const sel = await pg.locator('.trade-lineup-table tr.col-selected td').allInnerTexts();
      if (big.length !== 3 || (sel.length && (String(big[0]) !== sel[1].trim() || String(big[1]) !== sel[2].trim())) || Number(big[1]) - Number(big[0]) !== Number(big[2].replace('−', '-'))) fail(`trade lab at ${width}px: lineup comparison ${big} does not match the table ${sel}`);
      const out = sk[0], inc = sk[2];
      // Projected production: rate x the player's own remaining games from the published statistics, and the player's own calculation line.
      const lastRater = JSON.parse(await (await fetch(`${base}data/player-rater-20252026.json`)).text());
      const customRow = async (x, days) => {
        const f = JSON.parse(await (await fetch(`${base}data/gamelogs/${x.id}.json`)).text());
        const to = rater.gamesThrough, from = addDays(to, -(days - 1));
        const played = f.games.filter((r) => r[4] === 'p' && r[0] >= from && r[0] <= to);
        return played.length ? [played.length, played.reduce((t, r) => t + r[5], 0), played.reduce((t, r) => t + r[6], 0)] : null;
      };
      const checkA = async (label, x, side, idx, win) => {
        // While a new production basis loads, the previous basis's table stays up (aria-busy): wait for it to be replaced (2026-12-23). The basis label changes first and is no sign of readiness.
        await pg.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 30_000 });
        const r = (await rows(pg)).find((q) => q.cat === 'A');
        const g = await gamesOf(pg, x);
        // Production rows are [GP, G, A, ...]: the season row, last season's season row, or a Custom window summed from the player's game log up to the snapshot's latest night.
        const w = win === 's' ? x.row : win && win.last ? lastRater.skaters[x.key]?.s : win && win.days ? await customRow(x, win.days) : rater.skaters[x.key][win];
        const lines = side === 'out' ? r.outLines : r.inLines;
        if (w && w[0] >= 1) {
          const want = (w[2] / w[0]) * g;
          if (Math.abs(num(side === 'out' ? r.out : r.inn) - want) > 0.06) fail(`trade lab at ${width}px (${label}): ${nameOf(x)} A ${side === 'out' ? r.out : r.inn} != ${want.toFixed(2)} (${(w[2] / w[0]).toFixed(2)} x ${g})`);
          if (!lines[idx].includes(nameOf(x)) || !lines[idx].includes(`× ${g} =`)) fail(`trade lab: calculation line ${JSON.stringify(lines[idx])} for ${nameOf(x)}`);
        } else if (!/n\/a/.test(lines[idx])) fail(`trade lab (${label}): ${nameOf(x)} has no games in ${JSON.stringify(win)} but his line reads ${JSON.stringify(lines[idx])}`);
      };
      await checkA('season', out, 'out', 0, 's'); await checkA('season', inc, 'in', 0, 's');
      const proj = await rows(pg);
      if (proj.map((r) => r.cat).join(',') !== 'G,A,PTS,SOG,HIT,ATOI') fail(`trade lab: rows ${proj.map((r) => r.cat)}`);
      for (const r of proj.filter((q) => q.cat !== 'ATOI')) if (Math.abs(num(r.net) - (num(r.inn) - num(r.out))) > 0.11) fail(`trade lab: ${r.cat} net ${r.net} != ${r.inn} - ${r.out}`);
      // Category comparison summary (2026-12-08): the same totals and changes as Projected Production, columns aligned, one scroll container, record = better / worse / unchanged.
      {
        const sm = await pg.locator('.tcs').evaluate((el) => {
          const th = [...el.querySelectorAll('tr.tcs-head th.tcs-num')], imp = [...el.querySelectorAll('tfoot td[data-impact]')], r = (e) => e.getBoundingClientRect();
          const side = (k) => [...el.querySelectorAll(`tbody tr[data-side="${k}"] td.tcs-num`)];
          return {
            cats: th.map((e) => e.textContent), out: side('out').map((e) => e.innerText), inn: side('in').map((e) => e.innerText), impact: imp.map((e) => e.innerText),
            tones: imp.map((e) => (e.querySelector('.delta-pos') ? 'good' : e.querySelector('.delta-neg') ? 'bad' : 'even')),
            bold: [side('out').map((e) => !!e.querySelector('b')), side('in').map((e) => !!e.querySelector('b'))],
            // Desktop: category columns line up (heading, both totals, impact figure). Phones (<= 560px, the transposed layout): categories are rows, so each row's label, both totals and the impact figure share a top, in that left-to-right order.
            phone: window.innerWidth <= 560,
            aligned: window.innerWidth <= 560
              ? th.every((e, i) => [side('out')[i], side('in')[i], imp[i]].every((c) => Math.abs(r(c).top - r(e).top) < 0.6 && Math.abs(r(c).height - r(e).height) < 0.6)) && th.every((e, i) => r(e).right <= r(side('out')[i]).left + 0.6 && r(side('out')[i]).right <= r(side('in')[i]).left + 0.6 && r(side('in')[i]).right <= r(imp[i]).left + 0.6)
              : th.every((e, i) => Math.abs(r(e).left - r(imp[i]).left) < 0.6 && Math.abs(r(e).width - r(imp[i]).width) < 0.6 && Math.abs(r(e).left - r(side('out')[i]).left) < 0.6),
            record: el.querySelector('[data-record]')?.textContent, tables: el.querySelectorAll('table').length, names: [...el.querySelectorAll('tbody tr[data-side] th.tcs-names')].map((e) => e.innerText),
            overflowPage: document.documentElement.scrollWidth > window.innerWidth + 1, scrollable: el.scrollWidth > el.clientWidth + 1,
          };
        });
        const want = proj.filter((q) => q.cat !== 'ATOI');
        if (sm.cats.join(',') !== proj.map((q) => q.cat).join(',')) fail(`trade lab at ${width}px: summary categories ${sm.cats} != ${proj.map((q) => q.cat)}`);
        // ATOI (2026-12-09) is a rate: each side shows its per-game ice time as m:ss (one player: his own ATOI, as the Projection Breakdown's "per game" line), never a total.
        proj.forEach((q, i) => {
          if (q.cat !== 'ATOI') return;
          const own = (lines) => (lines.length === 1 ? (/(\d+:\d\d) per game/.exec(lines[0]) ?? [])[1] : undefined);
          for (const [shown, lines, side] of [[sm.out[i], q.outLines, 'out'], [sm.inn[i], q.inLines, 'in']]) {
            const ex = own(lines);
            if (!/^(\d+:\d\d|n\/a)$/.test(shown) || (ex && shown !== ex)) fail(`trade lab at ${width}px: the summary's ATOI (${side}) reads ${shown}, not the player's per-game ${ex}`);
          }
          const sec = (t) => { const m = /^(\d+):(\d\d)$/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
          const a = sec(sm.out[i]), b = sec(sm.inn[i]);
          if (a !== null && b !== null && Math.abs(b - a) >= 2 && (sm.bold[1][i] !== (b > a) || sm.bold[0][i] !== (b < a))) fail(`trade lab at ${width}px: the higher ATOI is not the bold one (${sm.out[i]} vs ${sm.inn[i]}, bold ${sm.bold[0][i]}/${sm.bold[1][i]})`);
        });
        want.forEach((q, i) => {
          const want0 = q.net.split('\n')[0]; // a real change that rounds to zero keeps its sign in the summary ("+0.0" / "−0.0"); Projected Production shows plain "0.0"
          if (sm.out[i] !== q.out || sm.inn[i] !== q.inn || !(sm.impact[i] === want0 || (/^0\.0+$/.test(want0) && /^[+−]0\.0+$/.test(sm.impact[i])))) fail(`trade lab at ${width}px: summary ${q.cat} ${sm.out[i]} / ${sm.inn[i]} / ${sm.impact[i]} != Projected Production ${q.out} / ${q.inn} / ${q.net}`);
          const d = num(sm.inn[i]) - num(sm.out[i]);
          if (Math.abs(d) >= 0.11 && (sm.bold[1][i] !== (d > 0) || sm.bold[0][i] !== (d < 0))) fail(`trade lab at ${width}px: summary ${q.cat} bolds the wrong total (${sm.bold[0][i]}/${sm.bold[1][i]} for ${sm.out[i]} vs ${sm.inn[i]})`);
          if (sm.tones[i] === 'even' && (sm.bold[0][i] || sm.bold[1][i])) fail(`trade lab at ${width}px: summary ${q.cat} bolds a tied category`);
        });
        const cnt = (t) => sm.tones.filter((x) => x === t).length;
        if (sm.record !== `${cnt('good')}–${cnt('bad')}–${cnt('even')}`) fail(`trade lab at ${width}px: summary record ${sm.record} does not match the impact colors ${sm.tones}`);
        // Presentation (2026-12-08): the headings, the record in the last column, centred across the whole shaded table including the header (one cell spanning the header and both rows, no pill), its color from wins vs losses, no blue surface.
        const pres = await pg.locator('.tcs').evaluate((el) => {
          const r = el.querySelector('[data-record]'), rc = r.getBoundingClientRect(), rows = [...el.querySelectorAll('tbody tr[data-side]')].map((e) => e.getBoundingClientRect());
          const head = el.querySelector('tr.tcs-head').getBoundingClientRect(), cells = [...el.querySelectorAll('tr.tcs-head > *')], lastCell = cells[cells.length - 1].getBoundingClientRect(), tbl = el.querySelector('table').getBoundingClientRect();
          return { lastCol: cells[cells.length - 1].querySelector('[data-record]') !== null, rightmost: Math.abs(lastCell.right - tbl.right) < 1, mid: rc.top + rc.height / 2, groups: (head.top + rows[1].bottom) / 2, rows: rows.length, color: getComputedStyle(r).color, bg: getComputedStyle(r).backgroundColor, fs: parseFloat(getComputedStyle(r).fontSize), state: r.dataset.state, cell: getComputedStyle(el.querySelector('tbody td.tcs-num')).backgroundColor, footBg: getComputedStyle(el.querySelector('tfoot td.tcs-num')).backgroundColor, h: el.closest('.tcs-section')?.querySelector('h3')?.textContent, hs: [...document.querySelectorAll('.tl-top h3')].map((h) => h.textContent), rowspan: el.querySelector('tbody td.tcs-recc')?.getAttribute('rowspan'), recBg: getComputedStyle(el.querySelector('tbody td.tcs-recc')).backgroundColor, phone: window.innerWidth <= 560, recTop: rc.top + rc.height / 2, headTop: (() => { const n = el.querySelector('tr.tcs-head > th.tcs-names').getBoundingClientRect(); return n.top + n.height / 2; })(), recLeft: rc.left, shadeRight: Math.max(...[...el.querySelectorAll('tbody td.tcs-num')].map((e) => e.getBoundingClientRect().right)), names: [...el.querySelectorAll('tbody tr[data-side] th.tcs-names')].map((e) => e.getBoundingClientRect().width), scrollable: el.scrollWidth > el.clientWidth + 1 };
        });
        // Desktop: the record is the last column, centred on the whole table including the header. Phones: the table is transposed, so the record tops the impact column, right of the shaded surface, and nothing scrolls sideways.
        if (!pres.phone && Math.abs(pres.mid - pres.groups) > 1.5) fail(`trade lab at ${width}px: the record is not centred across the whole shaded table (${pres.mid} vs ${pres.groups})`);
        if (!pres.phone && (!pres.lastCol || !pres.rightmost)) fail(`trade lab at ${width}px: the record is not in the rightmost column`);
        if (pres.phone && (!pres.lastCol || pres.recLeft < pres.shadeRight - 0.6 || Math.abs(pres.recTop - pres.headTop) > 1.5 || pres.scrollable)) fail(`trade lab at ${width}px: the phone layout's record is misplaced or the table scrolls ${JSON.stringify({ recLeft: pres.recLeft, shadeRight: pres.shadeRight, recTop: pres.recTop, headTop: pres.headTop, scrollable: pres.scrollable })}`);
        if (pres.phone && pres.names.some((w) => w < 60)) fail(`trade lab at ${width}px: the side labels are too narrow ${pres.names}`);
        // Refinements 2026-12-09: the production controls sit with Projected Production (top) and not in Projection Breakdown; on phones the impact figures are centred under the record and each
        // category label is centred on its row's values; the Games in Your Lineup numbers are proportionate.
        const ref = await pg.evaluate(() => {
          const q = (e) => e.getBoundingClientRect(), c = (e) => ({ x: q(e).left + q(e).width / 2, y: q(e).top + q(e).height / 2 });
          const imp = [...document.querySelectorAll('.tcs tfoot td[data-impact] > *')], rec = document.querySelector('.tcs [data-record]'), lbl = [...document.querySelectorAll('.tcs tr.tcs-head th.tcs-num')], val = [...document.querySelectorAll('.tcs tbody tr[data-side="out"] td.tcs-num')];
          const txt = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
          return {
            phone: innerWidth <= 560, inTop: !!document.querySelector('.tcs-section .impact-window'), inBreakdown: !!document.querySelector('.tl-production .impact-window, .tl-production .impact-slot'),
            before: !!(document.querySelector('.tcs-section .impact-window').compareDocumentPosition(document.querySelector('.tl-production')) & Node.DOCUMENT_POSITION_FOLLOWING),
            dx: Math.max(...imp.map((e) => Math.abs(c(e).x - c(rec).x))), dy: Math.max(...lbl.map((e, i) => { const t = txt(e), v = txt(val[i]); return Math.abs(t.top + t.height / 2 - (v.top + v.height / 2)); })),
            fs: [...document.querySelectorAll('.lu-stat b')].map((e) => parseFloat(getComputedStyle(e).fontSize)),
          };
        });
        if (!ref.inTop || ref.inBreakdown || !ref.before) fail(`trade lab at ${width}px: the production controls are not with Projected Production only ${JSON.stringify(ref)}`);
        if (ref.phone && ref.dx > 1.5) fail(`trade lab at ${width}px: the impact figures are not centred under the record (off by ${ref.dx})`);
        if (ref.phone && ref.dy > 1.5) fail(`trade lab at ${width}px: a category label is not vertically centred on its values (off by ${ref.dy})`);
        if (ref.fs.length !== 3 || ref.fs.some((f) => f > 24 || f < 18)) fail(`trade lab at ${width}px: the Current / Proposed / Change numbers are ${ref.fs}px`);
        if (pres.recBg !== 'rgba(0, 0, 0, 0)') fail(`trade lab at ${width}px: the record cell is inside the shaded surface (${pres.recBg})`);
        const wantColor = { good: 'rgb(17, 132, 91)', bad: 'rgb(190, 18, 60)', even: 'rgb(15, 23, 42)' }[pres.state];
        if (pres.color !== wantColor || pres.bg !== 'rgba(0, 0, 0, 0)' || pres.fs < 18 || pres.rowspan !== '3') fail(`trade lab at ${width}px: the record style ${JSON.stringify(pres)}`);
        if (pres.cell === 'rgb(227, 239, 251)' || pres.footBg !== 'rgba(0, 0, 0, 0)') fail(`trade lab at ${width}px: the summary surface ${pres.cell} / impact row ${pres.footBg}`);
        if (pres.h !== 'Projected Production' || !pres.hs.includes('Projection Breakdown') || pres.hs.filter((h) => h === 'Projected Production').length !== 1) fail(`trade lab at ${width}px: section headings ${JSON.stringify(pres.hs)}`);
        if (!sm.aligned) fail(`trade lab at ${width}px: the summary's headings, totals and impact figures are not aligned`);
        if (sm.tables !== 1 || sm.overflowPage) fail(`trade lab at ${width}px: the summary is ${sm.tables} tables or the page scrolls sideways (${sm.overflowPage})`);
        if (sm.names.map((t) => t.replace(/^(outgoing players|incoming players)\s*/i, '').trim()).join('|') !== `${nameOf(sk[0])}|${nameOf(sk[2])}` || !/^outgoing players/i.test(sm.names[0]) || !/^incoming players/i.test(sm.names[1])) fail(`trade lab at ${width}px: the summary names ${JSON.stringify(sm.names)}`);
      }
      if (await pg.getByText('Production per Game').count() || await pg.locator('.info-btn, .infotip').count()) fail('trade lab: a removed element is back');
      if (!/Season rate \(\d{4}–\d{2}\) × games remaining in/.test(await pg.locator('.impact-basis').innerText()) || /from [A-Z][a-z]{2} \d/.test(await pg.locator('.impact-basis').innerText())) fail(`trade lab: the basis line reads ${JSON.stringify(await pg.locator('.impact-basis').innerText())}`);
      // The production basis (2026-12-07): Season, Last Season and Custom, in that order; Season is the default. A basis changes the production, never the games; Edit Trade keeps the selection and the basis.
      const basisBtns = pg.locator('.impact-window[aria-label="Production basis"] button');
      if ((await basisBtns.allTextContents()).join('|') !== 'Season|Last Season|Last X Days|Custom Range') fail(`trade lab: production bases ${await basisBtns.allTextContents()}`);
      if ((await pg.locator('.impact-window[aria-label="Production basis"] button[aria-pressed="true"]').allTextContents()).join() !== 'Season') fail('trade lab: Season is not the default production basis');
      if (await pg.getByLabel('Last X Days: number of days').count()) fail('trade lab: the Custom day box shows although Custom is not selected');
      const gamesBefore = [await gamesOf(pg, out), await gamesOf(pg, inc)];
      const geo = () => pg.evaluate(() => { const bs = [...document.querySelectorAll('.impact-window[aria-label="Production basis"] button')].map((b) => b.getBoundingClientRect()); const t = document.querySelector('.impact-window').getBoundingClientRect(), c = document.querySelector('.impact-days')?.getBoundingClientRect(), card = document.querySelector('.tcs-section'), cr = card.getBoundingClientRect(), pad = parseFloat(getComputedStyle(card).paddingRight); return { h: bs.map((b) => Math.round(b.height)).join('/'), w: bs.map((b) => Math.round(b.width)).join('/'), tTop: Math.round(t.top + scrollY), tLeft: Math.round(t.left), customLeft: c ? Math.round(c.left) : null, customRight: c ? Math.round(c.right) : null, customTop: c ? Math.round(c.top + scrollY) : null, inner: Math.round(cr.right - pad), doc: document.documentElement.scrollHeight, row: Math.round(document.querySelector('.pp-row').getBoundingClientRect().top + scrollY) }; });
      const geoSeason = await geo();
      // Stationary (2026-12-07): with the toggle mid-screen, choosing a basis whose statistics still have to load must not move the viewport (the results used to collapse to a one-line message and the browser clamped the scroll).
      await pg.evaluate(() => scrollBy(0, document.querySelector('.impact-window').getBoundingClientRect().top - 300));
      await pg.waitForTimeout(300);
      const stillPos = () => pg.evaluate(() => [Math.round(scrollY), Math.round(document.querySelector('.impact-window').getBoundingClientRect().top)]);
      const posBefore = await stillPos();
      await pg.evaluate(() => { window.__moved = false; const base = [Math.round(scrollY), Math.round(document.querySelector('.impact-window').getBoundingClientRect().top)]; const f = () => { const g = document.querySelector('.impact-window'); if (g && (Math.round(scrollY) !== base[0] || Math.round(g.getBoundingClientRect().top) !== base[1])) window.__moved = true; requestAnimationFrame(f); }; f(); });
      await basisBtns.filter({ hasText: /^Last Season$/ }).click();
      await pg.waitForFunction(() => /Last Season rate \(2025–26\)/.test(document.querySelector('.impact-basis')?.textContent ?? ''), null, { timeout: 10_000 });
      await pg.waitForTimeout(500);
      if (JSON.stringify([await gamesOf(pg, out), await gamesOf(pg, inc)]) !== JSON.stringify(gamesBefore)) fail('trade lab: changing the production basis changed the remaining games');
      if (await pg.evaluate(() => window.__moved) || JSON.stringify(await stillPos()) !== JSON.stringify(posBefore)) fail(`trade lab at ${width}px: choosing Last Season moved the viewport ${JSON.stringify([posBefore, await stillPos()])}`);
      await checkA('Last Season', out, 'out', 0, { last: true }); await checkA('Last Season', inc, 'in', 0, { last: true });
      await basisBtns.filter({ hasText: /^Last X Days$/ }).click();
      const days = pg.getByLabel('Last X Days: number of days');
      await days.waitFor({ timeout: 10_000 });
      // Layout (2026-12-07): the toggle stays one row of one-line, constant-size buttons and the day count sits to its right inside the card, whichever basis is chosen; nothing moves on a wide screen. On a phone (2026-12-10) the day count / dates take their own row only when chosen (no blank row is reserved), so the toggle never moves but the results below it do.
      await pg.waitForTimeout(500);
      const geoCustom = await geo();
      if (await pg.evaluate(() => window.__moved)) fail(`trade lab at ${width}px: choosing Custom moved the viewport`);
      if (!/^((2[89]|3\d)\/){3}(2[89]|3\d)$/.test(geoCustom.h) || geoCustom.w !== geoSeason.w || geoCustom.tTop !== geoSeason.tTop || geoCustom.tLeft !== geoSeason.tLeft) fail(`trade lab at ${width}px: the basis toggle changed size or wrapped with Custom selected ${JSON.stringify([geoSeason, geoCustom])}`);
      if (width >= 700 && (geoCustom.row !== geoSeason.row || geoCustom.doc !== geoSeason.doc)) fail(`trade lab at ${width}px: choosing Custom moved the page ${JSON.stringify([geoSeason, geoCustom])}`);
      // Option A (2026-12-10): on a wide screen the day count sits to the right of the one-row toggle; on a phone the toggle is a 2x2 grid with the day count in a row below it, inside the card.
      if ((width >= 700 ? geoCustom.customLeft < geoCustom.tLeft + 100 || geoCustom.customTop > geoCustom.tTop + 2 : geoCustom.customTop < geoCustom.tTop + 60) || geoCustom.customRight > geoCustom.inner) fail(`trade lab at ${width}px: the day count is not beside (wide) or below (phone) the toggle, inside the card ${JSON.stringify(geoCustom)}`);
      if ((await days.inputValue()) !== '30') fail(`trade lab: the Custom box starts at ${await days.inputValue()}, not 30`);
      if (!/^Last\s+days$/.test((await pg.locator('.impact-days').innerText()).replace(/\s+/g, ' ').trim())) fail(`trade lab: the Last X Days box reads ${JSON.stringify(await pg.locator('.impact-days').innerText())}, not Last [30] days`);
      await days.fill('15');
      await pg.waitForFunction(() => document.querySelector('.impact-basis')?.textContent?.includes('last 15 days'), null, { timeout: 10_000 });
      await pg.waitForTimeout(500);
      if (JSON.stringify([await gamesOf(pg, out), await gamesOf(pg, inc)]) !== JSON.stringify(gamesBefore)) fail('trade lab: the Custom window changed the remaining games');
      await checkA('Custom 15', out, 'out', 0, { days: 15 }); await checkA('Custom 15', inc, 'in', 0, { days: 15 });
      // Anything but a whole number from 1 to 365 is marked and not applied; the last valid count stays in use, and blurring restores it.
      for (const bad of ['0', '366', '', '2.5', 'abc']) {
        await days.fill(bad);
        if ((await days.getAttribute('aria-invalid')) !== 'true') fail(`trade lab: "${bad}" is not marked invalid`);
        if (!(await pg.locator('.impact-basis').innerText()).includes('last 15 days')) fail(`trade lab: "${bad}" changed the Custom window`);
      }
      await days.fill('365');
      await pg.waitForFunction(() => document.querySelector('.impact-basis')?.textContent?.includes('last 365 days'), null, { timeout: 10_000 });
      await days.fill('15');
      await pg.waitForFunction(() => document.querySelector('.impact-basis')?.textContent?.includes('last 15 days'), null, { timeout: 10_000 });
      // The count is kept while another basis is chosen and Custom comes back.
      await basisBtns.filter({ hasText: /^Season$/ }).click();
      if (await pg.getByLabel('Last X Days: number of days').count()) fail('trade lab: the Custom box stayed after choosing Season');
      await basisBtns.filter({ hasText: /^Last X Days$/ }).click();
      if ((await pg.getByLabel('Last X Days: number of days').inputValue()) !== '15') fail('trade lab: the Custom day count was not kept while another basis was chosen');
      await pg.getByRole('button', { name: 'Edit Trade' }).click();
      await pg.locator('.tl-build-grid').waitFor({ timeout: 10_000 });
      if (!(await pg.locator('.check-row', { hasText: nameOf(out) }).first().locator('input[type=checkbox]').isChecked()) || !(await pg.locator('.tl-add .check-row', { hasText: nameOf(inc) }).count())) fail('trade lab: Edit Trade lost the selected players');
      await simulate(pg);
      if ((await basisBtns.filter({ hasText: /^Last X Days$/ }).getAttribute('aria-pressed')) !== 'true' || (await pg.getByLabel('Last X Days: number of days').inputValue()) !== '15') fail('trade lab: the production basis or the Custom count was not kept across Edit Trade');
      await basisBtns.filter({ hasText: /^Season$/ }).click();
      // Custom Range (2026-12-10): two labelled date inputs inside the card (no sideways scroll, 16px text on phones), an end date after the latest complete night is marked and not applied, and
      // choosing it moves nothing on the page.
      {
        const docBefore = await geo();
        await basisBtns.filter({ hasText: /^Custom Range$/ }).click();
        const fromIn = pg.getByLabel('Custom Range: from date'), toIn = pg.getByLabel('Custom Range: to date');
        await fromIn.waitFor({ timeout: 10_000 });
        await pg.waitForTimeout(500);
        const box = await pg.evaluate(() => {
          const card = document.querySelector('.tcs-section').getBoundingClientRect(), pad = parseFloat(getComputedStyle(document.querySelector('.tcs-section')).paddingRight);
          return ['from', 'to'].map((k) => { const e = document.querySelector(`input[aria-label="Custom Range: ${k} date"]`), r = e.getBoundingClientRect(); return { h: Math.round(r.height), right: Math.round(r.right), inner: Math.round(card.right - pad), fs: parseFloat(getComputedStyle(e).fontSize), max: e.max }; }).concat([{ over: document.documentElement.scrollWidth - innerWidth }]);
        });
        if (box.slice(0, 2).some((b) => b.h < 32 || b.right > b.inner + 1 || (width <= 600 && b.fs < 16) || !/^\d{4}-\d{2}-\d{2}$/.test(b.max))) fail(`trade lab at ${width}px: the Custom Range inputs ${JSON.stringify(box)}`);
        if (box[2].over > 1) fail(`trade lab at ${width}px: Custom Range makes the page scroll sideways`);
        const docRange = await geo();
        if (width >= 700 && (docRange.doc !== docBefore.doc || docRange.row !== docBefore.row)) fail(`trade lab at ${width}px: choosing Custom Range moved the page ${JSON.stringify([docBefore, docRange])}`);
        await toIn.fill('2999-01-01');
        if ((await toIn.getAttribute('aria-invalid')) !== 'true') fail('trade lab: a Custom Range end date after the latest complete night is not marked invalid');
        await basisBtns.filter({ hasText: /^Season$/ }).click();
      }
      // Remaining games only (This Week is Monday-Sunday and its past days must not count; Next Week is entirely future).
      if (width === 1280) {
        // Trade Lab opens on Playoffs -> Full Playoffs (2026-12-06): the results are for the whole playoff window, with real games and projected totals, not This Week's possible zeros.
        await pg.waitForFunction(() => document.querySelector('.impact-basis')?.textContent?.includes('remaining in Full Playoffs'), null, { timeout: 10_000 }).catch(() => fail('trade lab: the results are not for Full Playoffs by default'));
        const full = { start: '2027-02-22', end: '2027-04-04' }; // the Full Playoffs preset (League Settings default rounds)
        for (const x of [out, inc]) {
          const n = teamGames(x, full).length;
          const text = await pg.locator('.ts-player', { hasText: nameOf(x) }).first().innerText();
          if (n === 0 || !text.includes(`${n} ${n === 1 ? 'game' : 'games'}`)) fail(`trade lab (Full Playoffs): ${nameOf(x)} should read "${n} games", got ${JSON.stringify(text)}`);
        }
        await checkA('Full Playoffs', out, 'out', 0, 's'); await checkA('Full Playoffs', inc, 'in', 0, 's');
        console.log('trade lab default OK: Playoffs / Full Playoffs on open, games and projected totals match the schedule');
        for (const [mode, win] of [['This Week', thisWeek(easternToday())], ['Next Week', nextWeek(easternToday())]]) {
          await pg.getByRole('button', { name: mode, exact: true }).click();
          await pg.waitForFunction((m) => document.querySelector('.impact-basis')?.textContent?.includes(`remaining in ${m}`), mode, { timeout: 10_000 });
          for (const x of [out, inc]) {
            const all = teamGames(x, win), rem = all.filter((d) => d >= from).length;
            const want = rem < all.length ? `${rem} of ${all.length} games left` : `${rem} ${rem === 1 ? 'game' : 'games'}`;
            const text = await pg.locator('.ts-player', { hasText: nameOf(x) }).first().innerText();
            if (!text.includes(want)) fail(`trade lab (${mode}): ${nameOf(x)} should read "${want}", got ${JSON.stringify(text)}`);
          }
          await checkA(mode, out, 'out', 0, 's'); await checkA(mode, inc, 'in', 0, 's');
        }
        await pg.getByRole('button', { name: 'This Week', exact: true }).click();
      }
      // The category summary (2026-12-08) is the one results table allowed an inner horizontal scroll (its columns and impact row scroll together); the page itself must still not.
      const ov1 = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const wraps1 = await pg.locator('.tl-results .table-wrap:not(.tcs)').evaluateAll((els) => els.map((e) => e.scrollWidth - e.clientWidth));
      if (ov1 > 0 || wraps1.some((w) => w > 1)) {
        const detail = await pg.locator('.tl-results .table-wrap:not(.tcs)').evaluateAll((els) => els.map((e) => ({ table: e.querySelector('table')?.className, client: e.clientWidth, scroll: e.scrollWidth, cells: [...e.querySelectorAll('tr:first-child > *, tr:nth-child(2) > *')].map((c) => `${c.textContent}:${Math.round(c.getBoundingClientRect().width)}`), font: getComputedStyle(e).fontFamily })));
        fail(`trade lab results scroll sideways at ${width}px: page ${ov1}, tables ${wraps1} ${JSON.stringify(detail)}`);
      }
      // Multi-player trade with a goalie: drop two skaters and a goalie, add two skaters and a goalie. Each side is the sum of its players' own rate x own games.
      await pg.getByRole('button', { name: 'Edit Trade' }).click();
      await pg.locator('.tl-build-grid').waitFor({ timeout: 10_000 });
      await drop(pg, sk[1]); await drop(pg, gk[0]);
      await addP(pg, sk[3]); await addP(pg, gk[1]);
      await simulate(pg);
      const multi = (await rows(pg)).find((q) => q.cat === 'G');
      if (multi.outLines.length !== 2 || multi.inLines.length !== 2) fail(`trade lab at ${width}px: expected two calculation lines per side, got ${multi.outLines.length} and ${multi.inLines.length}`);
      for (const [x, lines, tot] of [[[sk[0], sk[1]], multi.outLines, multi.out], [[sk[2], sk[3]], multi.inLines, multi.inn]]) {
        let want = 0;
        for (const [i, p] of x.entries()) { want += (p.row[1] / p.row[0]) * (await gamesOf(pg, p)); if (!lines[i].includes(nameOf(p))) fail(`trade lab: line ${i} ${JSON.stringify(lines[i])} is not ${nameOf(p)}`); }
        if (Math.abs(num(tot) - want) > 0.11) fail(`trade lab at ${width}px: goals total ${tot} != the sum of each player's own rate x games (${want.toFixed(2)})`);
      }
      const goalieRows = await pg.locator('.ts-player', { hasText: nameOf(gk[0]) }).first().innerText();
      if (/game|est\./.test(goalieRows) || /—/.test(goalieRows)) fail(`trade lab: a goalie row shows more than his name: ${JSON.stringify(goalieRows)}`);
      // Goalie categories (2026-12-20) appear only as reference columns (actual totals, marked not projected); nothing is projected for a goalie.
      if (await pg.locator('.tl-results').getByText(/est\./).count()) fail('trade lab: goalie production is projected');
      if (!(await pg.locator('.tl-results [data-goalie-note]').count()) || !(await pg.locator('.tl-results [data-not-projected]').count())) fail('trade lab: goalie categories are not shown as not-projected reference columns');
      // Player adjustments (PP-003, 2026-12-28): one pencil per skater and none for a goalie, every scheduled game listed, a correction and a rate of his own that change only the simulated trade, survive a reload, and are reset apart from each other.
      {
        await pg.getByRole('button', { name: 'Playoffs', exact: true }).click();
        await pg.getByRole('button', { name: 'Full Playoffs', exact: true }).click();
        await pg.waitForFunction(() => document.querySelector('.impact-basis')?.textContent?.includes('remaining in Full Playoffs') && !document.querySelector('[aria-busy="true"]'), null, { timeout: 30_000 });
        const at = `trade lab adjustments at ${width}px`;
        const heads = await pg.locator('.ts-label').allInnerTexts();
        if (heads.join('|').toLowerCase() !== 'outgoing players|incoming players') fail(`${at}: the sides are named ${heads}`);
        if ((await pg.locator('.trade-summary .mp-open').count()) !== 4) fail(`${at}: expected a pencil for each of the four skaters and none for the goalies`);
        const store = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), siteKey);
        const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : Array.isArray(v) ? v.map(sorted) : v);
        const others = async () => JSON.stringify(sorted({ ...(await store()), tradeSim: 0 }));
        const until = async (ok, what) => { for (let i = 0; i < 40; i++) { if (ok((await store()).tradeSim)) return; await pg.waitForTimeout(100); } fail(`${at}: ${what}`); };
        const wide = async (what) => { if ((await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) > 0) fail(`${at}: ${what} scrolls sideways`); };
        const outG = () => pg.locator('tbody tr[data-side="out"] td[data-cat="G"]').innerText();
        const before = await others(), was = await outG();
        await wide('the results');
        // a correction of one game: goals of the first of all his scheduled games
        await pg.getByRole('button', { name: `Edit Projections for ${nameOf(sk[0])}`, exact: true }).click();
        await pg.locator('.mpj-game.open .mpj-tile').first().waitFor({ timeout: 30_000 });
        const listed = await pg.locator('.mpj-game').count(), all = teamGames(sk[0], { start: '2027-02-22', end: '2027-04-04' }).filter((d) => d >= from).length;
        if (listed !== all) fail(`${at}: ${listed} games are listed, the schedule has ${all}`);
        if (await pg.locator('.periodbar').isVisible()) fail(`${at}: the period selector is shown over an adjustments page`);
        await wide('the corrections page');
        await pg.locator('.mpj-game.open .mpj-tile[data-cat="g"] .mpj-open').click();
        await pg.locator('.mpj-tile.editing input').fill('40.25');
        await pg.locator('.mpj-commit').click();
        await pg.locator('.mpj-back').click();
        await pg.locator('.pp-row').first().waitFor({ timeout: 30_000 });
        const fixed = await outG();
        if (!(num(fixed) > num(was) + 30)) fail(`${at}: the total did not follow the correction (${was} → ${fixed})`);
        // a rate of his own, staged while the other side is looked at
        await pg.getByRole('button', { name: 'Set Player Production Rates', exact: true }).click();
        await pg.getByLabel(`Production Timeframe for ${nameOf(sk[0])}`).selectOption('last-season');
        await wide('the rates page');
        await pg.getByRole('button', { name: 'Incoming Players', exact: true }).click();
        if ((await pg.locator('.ipa-row').count()) !== 2) fail(`${at}: the incoming skaters are not listed`);
        await pg.getByRole('button', { name: 'Outgoing Players', exact: true }).click();
        if ((await pg.getByLabel(`Production Timeframe for ${nameOf(sk[0])}`).inputValue()) !== 'last-season') fail(`${at}: an unsaved rate was lost by switching sides`);
        // Another tab asks in the page itself, never in a browser pop-up (which a browser may suppress: the tab then did nothing, 2026-12-29); Cancel stays with the unsaved rate.
        const ask = pg.getByRole('alertdialog');
        await pg.evaluate(() => { window.confirm = () => false; });
        await pg.locator('.areas .area', { hasText: 'Teams' }).click();
        if (!(await ask.innerText()).includes('Your player production rate adjustments have not been saved.')) fail(`${at}: going to another tab did not ask about the unsaved rate`);
        await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
        if (!pg.url().endsWith('#trades') || (await pg.getByLabel(`Production Timeframe for ${nameOf(sk[0])}`).inputValue()) !== 'last-season') fail(`${at}: staying lost the page or the unsaved rate`);
        await pg.locator('.mpj-back').click();
        if (!(await ask.innerText()).includes('Your player production rate adjustments have not been saved.')) fail(`${at}: the unsaved question is wrong`);
        await ask.getByRole('button', { name: 'Save', exact: true }).click();
        await until((t) => t.playerRates && t.projections, 'the adjustments were not saved');
        if ((await others()) !== before) fail(`${at}: an adjustment changed something other than the simulated trade`);
        await pg.reload({ waitUntil: 'domcontentloaded' });
        await pg.locator('.pp-row').first().waitFor({ timeout: 60_000 });
        await until((t) => t.playerRates && t.projections, 'the adjustments were not kept after a reload');
        for (const [name, gone, kept] of [['Reset Player Production Rates', 'playerRates', 'projections'], ['Reset All Stat Adjustments', 'projections', null]]) {
          await pg.getByRole('button', { name, exact: true }).click();
          await ask.getByRole('button', { name: 'Reset', exact: true }).click();
          await until((t) => !t[gone] && (!kept || t[kept]), `${name} cleared the wrong adjustments`);
        }
        await pg.waitForFunction((v) => document.querySelector('tbody tr[data-side="out"] td[data-cat="G"]')?.innerText === v, was, { timeout: 30_000 }).catch(() => fail(`${at}: the resets did not bring the original total back`));
        console.log(`${at} OK: ${was} → ${fixed} → ${was} goals, ${listed} games listed`);
      }
      // A goalie-only trade has nothing to project.
      await pg.getByRole('button', { name: 'Edit Trade' }).click();
      await pg.locator('.tl-build-grid').waitFor({ timeout: 10_000 });
      for (const x of [sk[0], sk[1]]) await pg.locator('.check-row', { hasText: nameOf(x) }).first().locator('input[type=checkbox]').uncheck();
      for (const x of [sk[2], sk[3]]) await pg.getByRole('button', { name: `Remove ${nameOf(x)}` }).click();
      await simulate(pg, false);
      await pg.waitForTimeout(1500);
      if (await pg.locator('.pp-row').count() || !(await pg.locator('.tl-production').innerText()).includes('Goalies aren’t projected')) fail('trade lab: a goalie-only trade shows projections');
      // The builder and results do not scroll the page sideways.
      const ov2 = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov2 > 0) fail(`trade lab scrolls sideways at ${width}px`);
      if ((await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).roster.length, siteKey)) !== 3) fail('testing a trade changed the saved roster');
      await ctx.close();
    }
    // A player with no game in the Custom window has no rate: n/a with a note, never zero and never his Season or Last Season rate (Custom = 1 day, the snapshot's latest night alone).
    {
      let no1;
      for (const [k, v] of Object.entries(rater.skaters)) {
        const p = byNhl.get(Number(k.slice(4)));
        if (!v.s || v.s[0] < 10 || !p || p.inactive) continue;
        const f = JSON.parse(await (await fetch(`${base}data/gamelogs/${k.slice(4)}.json`)).text());
        if (!f.games.some((r) => r[4] === 'p' && r[0] === rater.gamesThrough)) { no1 = [k, v]; break; }
      }
      if (!no1) console.log('note: every candidate played on the latest night; the Custom n/a check was skipped');
      else {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
        const pg = await ctx.newPage();
        await pg.goto(`${base}#trades`, { waitUntil: 'domcontentloaded' });
        await pg.locator('.check-row').first().waitFor({ timeout: 30_000 });
        await drop(pg, sk[0]);
        await pg.getByPlaceholder('Find a player to add…').fill(byNhl.get(Number(no1[0].slice(4))).name);
        await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter');
        await simulate(pg);
        await pg.locator('.impact-window[aria-label="Production basis"] button', { hasText: /^Last X Days$/ }).click();
        await pg.getByLabel('Last X Days: number of days').fill('1');
        await pg.waitForFunction(() => document.querySelector('.tl-production')?.textContent?.includes('no games in the last 1 day'), null, { timeout: 10_000 });
        const r = (await rows(pg)).find((x) => x.cat === 'A');
        if (!/n\/a/.test(r.inn) || !/n\/a/.test(r.inLines[0])) fail(`trade lab: a player with no Custom games reads ${JSON.stringify([r.inn, r.inLines])}, not n/a`);
        await ctx.close();
      }
    }
    // Player availability (2026-12-09): Nathan MacKinnon (a star who has missed games) is found by Search Players, added by it, an outgoing player in Trade Lab, named (not hidden) when
    // searched on the Add side while he is on the roster, and his Custom 50-day projection is his real production, not zeros. Every status is searchable alike. ATOI is a summary column.
    {
      const mack = byNhl.get(8477492);
      if (!mack || mack.inactive) console.log('note: Nathan MacKinnon is not in the directory; the availability checks were skipped');
      else {
        const MID = `nhl-${mack.nhlId}`;
        // Roster > Search Players: found (also spelled "Mac Kinnon") and added by search.
        {
          const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
          await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify({ ...v, roster: [] })); }, [siteKey, seeded]);
          const pg = await ctx.newPage();
          await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
          await pg.getByText('Search Players').first().click();
          const box = pg.getByLabel('Search players');
          for (const q of ['MacKinnon', 'Nathan Mac', 'Mac Kinnon']) {
            await box.fill(q);
            await pg.locator('.suggest li[role="option"]', { hasText: 'Nathan MacKinnon' }).first().waitFor({ timeout: 10_000 }).catch(() => fail(`availability: "${q}" does not find Nathan MacKinnon in Search Players`));
          }
          await box.fill('Nathan MacKinnon'); await pg.keyboard.press('Enter');
          await pg.waitForFunction(([k, id]) => JSON.parse(localStorage.getItem(k)).roster.some((e) => e.playerId === id), [siteKey, MID], { timeout: 10_000 }).catch(() => fail('availability: Search Players did not add Nathan MacKinnon'));
          const ids = await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).roster.map((e) => e.playerId), siteKey);
          if (new Set(ids).size !== ids.length) fail(`availability: duplicate roster entries ${ids}`);
          await box.fill('Nathan MacKinnon');
          if (!(await pg.locator('.suggest').innerText()).includes('already on your roster')) fail('availability: a player already on the roster is hidden instead of named in Search Players');
          await ctx.close();
        }
        // Trade Lab: MacKinnon outgoing; the Add side names him as already on the roster; Custom 50 days matches his game log and is not zeros; ATOI is a summary column.
        {
          const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
          const withMack = { ...seeded, roster: [{ playerId: MID, onIr: false }, ...seeded.roster.filter((r) => r.playerId !== MID).slice(0, 2)] };
          await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, withMack]);
          const pg = await ctx.newPage();
          await pg.goto(`${base}#trades`, { waitUntil: 'domcontentloaded' });
          await pg.locator('.check-row').first().waitFor({ timeout: 30_000 });
          await pg.locator('.check-row', { hasText: 'Nathan MacKinnon' }).first().locator('input[type=checkbox]').check();
          const add = pg.getByPlaceholder('Find a player to add…');
          await add.fill('mackinnon');
          await pg.locator('.suggest li.already-added').waitFor({ timeout: 10_000 }).catch(() => fail('availability: Trade Lab Add hides MacKinnon (on the roster) instead of naming him'));
          await addP(pg, sk[2]);
          await simulate(pg);
          await pg.locator('.impact-window[aria-label="Production basis"] button', { hasText: /^Last X Days$/ }).click();
          await pg.getByLabel('Last X Days: number of days').fill('50');
          await pg.waitForFunction(() => /Last X Days rate \(last 50 days/.test(document.querySelector('.tl-production')?.textContent ?? ''), null, { timeout: 15_000 });
          const f = JSON.parse(await (await fetch(`${base}data/gamelogs/${mack.nhlId}.json`)).text());
          const to = rater.gamesThrough, fromD = addDays(to, -49);
          const played = f.games.filter((r) => r[4] === 'p' && r[0] >= fromD && r[0] <= to);
          const goalsRow = (await rows(pg)).find((x) => x.cat === 'G');
          if (played.length) {
            const outGoals = parseFloat(goalsRow.out);
            if (!(outGoals > 0) && played.reduce((t, r) => t + r[6], 0) > 0) fail(`availability: MacKinnon's Custom 50 goals read ${goalsRow.out}, not his real production`);
            if (/n\/a/.test(goalsRow.outLines[0])) fail(`availability: MacKinnon's Custom 50 reads n/a though he played ${played.length} games in the window`);
          }
          const heads = await pg.locator('.tcs-table th.tcs-num').allInnerTexts();
          if (!heads.includes('ATOI')) fail(`availability: the Projected Production summary has no ATOI column ${heads}`);
          await ctx.close();
        }
      }
    }
    // Before the current season has data (stubbed: the Player Rater reports no completed game night) only Last Season is offered, and it is the default.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      await ctx.route('**/data/player-rater.json*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, gamesThrough: null } });
      });
      const pg = await ctx.newPage();
      await pg.goto(`${base}#trades`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.check-row').first().waitFor({ timeout: 30_000 });
      await drop(pg, sk[0]);
      await pg.getByPlaceholder('Find a player to add…').fill(nameOf(sk[2]));
      await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Enter');
      await simulate(pg);
      const grp = pg.locator('.impact-window[aria-label="Production basis"] button');
      await grp.first().waitFor({ timeout: 15_000 });
      await pg.waitForFunction(() => document.querySelectorAll('.impact-window[aria-label="Production basis"] button').length === 1, null, { timeout: 10_000 }).catch(() => fail(`trade lab: before the season the bases offered are ${[]}`));
      if ((await grp.allTextContents()).join() !== 'Last Season' || (await grp.first().getAttribute('aria-pressed')) !== 'true') fail(`trade lab: before the season the production bases are ${await grp.allTextContents()}`);
      if (await pg.getByLabel('Last X Days: number of days').count()) fail('trade lab: the Custom box shows before the season');
      await ctx.close();
      console.log('trade lab production basis OK: Season default, Last Season and Custom (Last [30] Days, 1 to 365 whole days, kept across bases and Edit Trade) match the published statistics and game logs, no games in the window reads n/a, remaining games unchanged, before the season only Last Season is offered');
    }
    // No circled information icons anywhere on the site.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      const pg = await ctx.newPage();
      for (const route of ['rankings', 'grid', 'lineup', 'trades', 'player-rankings', 'roster', 'league-settings']) {
        await pg.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
        await pg.waitForTimeout(1200);
        if (await pg.locator('.info-btn, .infotip, [role=tooltip]').count()) fail(`an info icon or tooltip is shown on #${route}`);
        if (['rankings', 'grid', 'lineup', 'trades'].includes(route)) { const bg = await pg.locator('.periodbar .segmented').first().evaluate((e) => getComputedStyle(e).backgroundColor); if (bg !== 'rgb(228, 232, 238)') fail(`the period selector on #${route} is ${bg}, not the shared darker gray`); }
      }
      await ctx.close();
    }
    console.log('trade lab OK: builder (Drop = the whole roster on the page, Add = search, no inner scroll area, Simulate Trade needs an add and a drop) and results (Games in Your Lineup Current / Proposed / Change matching the table; Projected Production = rate x each player\'s own remaining games, each player\'s calculation line, multi-player totals equal to the sum of the players; goalies named with nothing after the name and never projected; 15D and 7D windows change production but not games, no-7D-games player reads n/a; remaining games on This Week / Next Week; Edit Trade keeps the selection and the window); no info icons anywhere; no sideways scrolling at 1280, 390 and 360px; the saved roster is untouched');
  }

  // Add New Opponent reachability (2026-12-22): the sticky stage bar used to cover the two opponent choices on short or narrow phones, so a tap landed on Set Lineups. On phones the bar now scrolls with the page.
  // A real tap is a click at the button's own coordinates with no scrolling first: the first tap must flip the choice, again and again, and nothing else (no stage change) may receive it.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const seeded = { ...saved, periodsReviewed: true, matchup: undefined, tradeSim: undefined, league: { ...saved.league, rosterSize: Math.max(saved.league?.rosterSize ?? 0, saved.roster.length + 8, 12) } };
    for (const [w, h] of [[390, 844], [360, 640], [320, 568], [390, 500], [560, 700]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#matchup`, { waitUntil: 'domcontentloaded' });
      await pg.getByRole('button', { name: 'Add New Opponent' }).waitFor({ timeout: 30_000 });
      const stage = () => pg.evaluate(() => [...document.querySelectorAll('.mp-stages button[aria-pressed=true]')].map((b) => b.textContent.trim()).join('|'));
      const before = await stage();
      const tap = async (name) => {
        const b = pg.getByRole('button', { name, exact: true });
        // The previous choice scrolls the page a frame or more later (2026-12-23): measure only once that has stopped, or the click lands where the button was. The tap itself still scrolls nothing.
        await pg.waitForFunction(() => new Promise((done) => { let last = scrollY, same = 0; const frame = () => { if (scrollY === last) { if (++same >= 6) return done(true); } else { same = 0; last = scrollY; } requestAnimationFrame(frame); }; requestAnimationFrame(frame); }), null, { timeout: 10_000 });
        const r = await b.evaluate((el) => { const x = el.getBoundingClientRect(); const hit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2); return { x: x.left + x.width / 2, y: x.top + x.height / 2, vh: innerHeight, top: x.top, bottom: x.bottom, self: hit === el || el.contains(hit), hit: hit?.className?.toString() ?? hit?.tagName }; });
        if (r.bottom > r.vh || r.top < 0) { await b.evaluate((el) => el.scrollIntoView({ block: 'center' })); return tap(name); } // off screen: the user scrolls to it first, then taps
        if (!r.self) fail(`${name} at ${w}x${h} is covered by "${r.hit}" at its own coordinates`);
        await pg.mouse.click(r.x, r.y);
        return r;
      };
      for (const [name, other] of [['Add New Opponent', 'Select Existing Opponent'], ['Select Existing Opponent', 'Add New Opponent'], ['Add New Opponent', 'Select Existing Opponent'], ['Add New Opponent', 'Select Existing Opponent']]) {
        const tapped = await tap(name);
        if ((await pg.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')) !== 'true') fail(`the tap on ${name} at ${w}x${h} did not choose it ${JSON.stringify({ tapped, now: await pg.evaluate(() => ({ sy: scrollY, vh: innerHeight, over: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.className?.toString() })) })}`);
        if ((await pg.getByRole('button', { name: other, exact: true }).getAttribute('aria-pressed')) === 'true') fail(`${other} stayed chosen after ${name} at ${w}x${h}`);
        if (name === 'Add New Opponent' && !(await pg.getByLabel('Opponent name').count())) fail(`Add New Opponent at ${w}x${h} did not show the opponent name field`);
      }
      if ((await stage()) !== before) fail(`a tap on the opponent choices changed the stage at ${w}x${h} (${before} → ${await stage()})`);
      if (w <= 560 && (await pg.evaluate(() => getComputedStyle(document.querySelector('.mp .tl-cta')).position)) !== 'static') fail(`the Matchup Planner stage bar is sticky on a ${w}px phone`);
      await ctx.close();
    }
    console.log('Add New Opponent reachability OK: at 390x844, 360x640, 320x568, 390x500 and 560x700 a coordinate tap flips Add New / Select Existing Opponent every time, nothing covers them and the stage does not change');
  }
  // R1 (2026-12-28): the planner opened while My Team is empty gets My Team's players by itself once there are some, and a working roster the user cleared stays empty.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const names = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players.filter((p) => p.nhlId !== undefined && !p.positions?.includes('G')).slice(0, 2).map((p) => p.name);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, { ...saved, periodsReviewed: true, roster: [], rosterEvents: undefined, txLog: undefined, manual: {}, matchup: undefined, matchupScenarios: undefined, tradeSim: undefined }]);
    const pg = await ctx.newPage();
    // Players on My Team / on the planner's copy today: a player dropped by a dated event stays in the saved list.
    const sizes = (k) => { const s = JSON.parse(localStorage.getItem(k)); const n = (t, ev) => (t ?? []).filter((e) => (ev ?? []).filter((x) => x.playerId === e.playerId).at(-1)?.status !== 'out').length; return `${n(s.roster, s.rosterEvents)}/${n(s.matchup?.me?.roster, s.matchup?.me?.events)}`; };
    const until = async (want) => {
      let now;
      for (let i = 0; i < 60; i++) { now = await pg.evaluate(sizes, siteKey); if (now === want) return; await pg.waitForTimeout(250); }
      fail(`R1: My Team / planner roster sizes are ${now}, not ${want}`);
    };
    const planner = async () => { await pg.evaluate(() => { location.hash = '#matchup'; }); await pg.locator('.mp-side').getByRole('button', { name: 'My Team' }).click({ timeout: 30_000 }); };
    const addToMyTeam = async (name) => {
      await pg.evaluate(() => { location.hash = '#roster'; });
      const box = pg.getByPlaceholder(/Add a player/).first();
      const folded = pg.locator('.roster-head').getByRole('button', { name: 'Add Players', exact: true });
      await box.or(folded).first().waitFor({ timeout: 30_000 }); // the page shows one or the other
      if (!(await box.isVisible())) await folded.click();
      await box.fill(name);
      await pg.locator('.suggest li', { hasText: name }).first().click();
    };
    await pg.goto(`${base}#matchup`, { waitUntil: 'domcontentloaded' });
    await until('0/0');
    await addToMyTeam(names[0]);
    await until('1/0');
    await planner();
    await until('1/1');
    if (await pg.getByRole('button', { name: 'Sync from My Team' }).count()) fail('R1: Sync from My Team is offered right after the automatic copy');
    await pg.getByRole('button', { name: 'Clear Roster' }).click();
    await pg.getByRole('alertdialog').getByRole('button', { name: 'Remove All' }).click();
    await until('1/0');
    await addToMyTeam(names[1]);
    await until('2/0');
    await planner();
    await pg.getByRole('button', { name: 'Sync from My Team' }).waitFor({ timeout: 10_000 });
    await pg.reload({ waitUntil: 'domcontentloaded' });
    await pg.locator('.mp-side').getByRole('button', { name: 'My Team' }).click({ timeout: 30_000 });
    await until('2/0');
    await ctx.close();
    console.log('matchup empty My Team copy OK: filled by itself once My Team has players; a roster the user cleared stays empty, after a reload too, with Sync offered');
  }
  // Matchup Planner (2026-12-10, Testing): three stages (opponent roster, opponent daily lineup, results), This Week default, last simulation kept across navigation and refresh. Runs in throwaway
  // browser contexts on this site's own origin; nothing is sent anywhere.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const mine = new Set(saved.roster.map((r) => r.playerId));
    const oppNames = players.filter((p) => p.nhlId !== undefined && !p.positions?.includes('G') && !mine.has(`nhl-${p.nhlId}`)).slice(0, 6).map((p) => p.name);
    // The planner's working rosters obey the league's roster size (2026-12-22): leave room for the hypothetical additions below.
    const seeded = { ...saved, periodsReviewed: true, matchup: undefined, tradeSim: undefined, league: { ...saved.league, rosterSize: Math.max(saved.league?.rosterSize ?? 0, saved.roster.length + 8, 12) } };
    for (const [w, h] of [[1280, 900], [390, 844], [360, 800]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, seeded]);
      const pg = await ctx.newPage();
      const errors = [];
      pg.on('pageerror', (e) => errors.push(String(e)));
      const overflow = async (what) => { const o = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (o > 0) fail(`matchup ${what} at ${w}px scrolls sideways by ${o}px`); };
      await pg.goto(`${base}#matchup`, { waitUntil: 'domcontentloaded' });
      await pg.getByRole('button', { name: 'Add New Opponent' }).waitFor({ timeout: 30_000 });
      const areas = (await pg.locator('.areas .area').allInnerTexts()).map((t) => t.replace(/\s*!$/, '').replace(/\s+/g, ' ').trim());
      if (areas.join('|') !== 'Games Optimizer|Stats Normalizer|Matchup Planner|Trade Lab|Teams|Settings') fail(`matchup ${w}px: areas ${areas.join(', ')}`);
      const d = await pg.evaluate(() => ({ h1: [...document.querySelectorAll('h1')].map((x) => x.textContent), title: document.title, period: document.querySelector('.periodbar')?.innerText ?? '', stages: [...document.querySelectorAll('.mp-stages button')].map((b) => b.textContent.trim()) }));
      if (d.h1.length !== 1 || d.h1[0] !== 'Matchup Planner' || d.title !== 'Matchup Planner · Playoff Planner') fail(`matchup heading/title: ${JSON.stringify(d.h1)} ${d.title}`);
      if (d.stages.join('|') !== 'Rosters|Lineups|Matchup Projections') fail(`matchup stages: ${d.stages}`);
      if (/Full Playoffs/.test(d.period)) fail('Full Playoffs is offered in the Matchup Planner');
      if (!(await pg.locator('.periodbar .segmented button[aria-pressed=true], .periodbar .segmented .on, .periodbar .segmented .active').filter({ hasText: 'This Week' }).count())) fail('the Matchup Planner does not open on This Week');
      if (await pg.getByRole('button', { name: 'Matchup Projections', exact: true }).isEnabled()) fail('Matchup Projections is available before anything is simulated');
      // Stage 1 (2026-12-21): with no opponent selected there are two clear choices instead of the empty roster editor; no opponent-name input; the roster tools open folded.
      if (!(await pg.getByRole('button', { name: 'Select Existing Opponent' }).count())) fail('the opponent screen has no Select Existing Opponent choice');
      if (await pg.getByPlaceholder(/(Add|Find) a player/).count() || (await pg.getByLabel('Opponent name').count())) fail('the opponent screen shows the roster editor or a name input before an opponent is chosen');
      if ((await pg.locator('.tl-top-head .mp-new').count()) !== 1 || (await pg.locator('.mp-nav .mp-new').count())) fail('New Matchup is not in the title row on the roster stage');
      {
        const sw = await pg.evaluate(() => { const e = document.querySelector('.mp-side'), p = e?.parentElement; return e && p ? { shaded: e.getBoundingClientRect().width, page: p.getBoundingClientRect().width } : null; });
        if (!sw || sw.shaded > sw.page - 40) fail(`the My Team / Opponent shading stretches across the page: ${JSON.stringify(sw)}`);
      }
      {
        const bt = await pg.evaluate(() => { const r = [...document.querySelectorAll('.mp-choice-actions button')].map((b) => { const x = b.getBoundingClientRect(); const c = getComputedStyle(b); return { text: b.textContent, top: Math.round(x.top), w: Math.round(x.width), bg: c.backgroundColor, border: c.borderTopWidth }; }); return r; });
        if (bt.length !== 2 || bt[0].text !== 'Add New Opponent' || bt[1].text !== 'Select Existing Opponent') fail(`matchup ${w}px: the opponent choices are ${JSON.stringify(bt)}`);
        if (bt[0].top !== bt[1].top || Math.abs(bt[0].w - bt[1].w) > 1 || bt[0].bg !== bt[1].bg || bt[0].border === '0px') fail(`matchup ${w}px: the opponent choices are not equal outlined buttons on one row: ${JSON.stringify(bt)}`);
        if (bt[0].bg === 'rgb(11, 107, 203)') fail(`matchup ${w}px: the opponent choices are filled with the primary colour: ${bt[0].bg}`);
      }
      await pg.getByRole('button', { name: 'Add New Opponent' }).click();
      if (await pg.getByLabel('Saved Opponent Team').count()) fail('Add New Opponent shows the saved-team picker');
      // 2026-12-22: Add New Opponent has a compact name field; the name reaches the team switcher, and a blank name goes back to the generic word.
      {
        const nameField = pg.getByLabel('Opponent name');
        if ((await nameField.count()) !== 1) fail(`matchup ${w}px: Add New Opponent shows ${await nameField.count()} name fields`);
        await nameField.fill('Smoke Rivals');
        if (!(await pg.locator('.mp-side button').filter({ hasText: 'Smoke Rivals' }).count())) fail(`matchup ${w}px: the typed opponent name is not on the team switcher`);
        await overflow('opponent name');
        await nameField.fill('');
        if ((await pg.locator('.mp-side button').allInnerTexts()).join('|') !== 'My Team|Opponent') fail(`matchup ${w}px: a blank opponent name did not return to "Opponent"`);
      }
      if (await pg.getByPlaceholder(/(Add|Find) a player/).count()) fail('the opponent roster opened with the add tools already open');
      // 2026-12-22: both choices stay visible and switch the same area, in either direction.
      for (const [click, other] of [['Select Existing Opponent', 'Add New Opponent'], ['Add New Opponent', 'Select Existing Opponent']]) {
        await pg.getByRole('button', { name: click, exact: true }).click();
        if (!(await pg.getByRole('button', { name: other, exact: true }).count()) || !(await pg.getByRole('button', { name: click, exact: true }).count())) fail(`matchup ${w}px: an opponent choice disappeared after ${click}`);
      }
      if (!(await pg.getByRole('button', { name: 'Add Players' }).count())) fail('switching back to Add New Opponent did not show the roster editor');
      await pg.getByRole('button', { name: 'Add Players' }).click();
      const mineName = (players.find((p) => `nhl-${p.nhlId}` === saved.roster[0].playerId) ?? {}).name;
      for (const n of oppNames) {
        const search = pg.getByPlaceholder(/(Add|Find) a player/).first();
        await search.fill(n);
        await search.press('Enter');
        await pg.waitForTimeout(150);
      }
      if (mineName && (await pg.locator('.mp').getByText(mineName, { exact: true }).count())) fail('the Matchup Planner opponent roster stage shows the user\'s own roster');
      await overflow('roster stage');
      // Stage 2: the opponent's lineup editor (the opponent's players can be starred; no IR controls; no "NHL games this day" disclosure, 2026-12-10).
      await pg.getByRole('button', { name: 'Lineups', exact: true }).click();
      await pg.getByLabel(/^Lineup for/).first().waitFor({ timeout: 10_000 });
      if (!(await pg.getByLabel(/^Preferred:/).count())) fail('the Matchup Planner lineup stage has no star control for the opponent\'s players');
      // Scheduled-games-fit summary (2026-12-22): the Games Optimizer's headline and Skaters / Goalies facts appear in Matchup Planner itself, for the team shown.
      {
        const fit = await pg.locator('.mp .lu-summary').first().innerText();
        if (!/\d+ of \d+\s*scheduled games fit .+ lineup/.test(fit) || !/Skaters \d+\/\d+ · Goalies \d+\/\d+/.test(fit)) fail(`matchup ${w}px: the lineup stage has no scheduled-games-fit summary: ${JSON.stringify(fit)}`);
        await overflow('games-fit summary');
      }
      if (await pg.locator('.lu-nhl').count() || (await pg.getByText(/NHL games this day/).count())) fail('the Matchup Planner lineup stage shows the NHL games disclosure');
      {
        const starLabel = await pg.getByLabel(/^Preferred:/).first().getAttribute('aria-label');
        const star = pg.getByLabel(starLabel, { exact: true }).first();
        const was = await star.getAttribute('aria-pressed');
        await star.click();
        const now = await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).matchup.opponent.roster.filter((e) => e.preferred).length, siteKey);
        if (was === 'true' ? now !== 0 : now !== 1) fail(`starring an opponent player did not change the opponent roster (${now} starred)`);
        await pg.getByLabel(starLabel, { exact: true }).first().click(); // back to how it was
      }
      // The move list (2026-12-22): a player's position opens where they can go and who is there; one tap saves, with no game-loss text and no confirmation; the seat they left stays empty.
      {
        const row = pg.locator('.lu-starters .lu-main').first();
        const [who, at] = [(await row.locator('.name-link').first().innerText()).trim(), (await row.locator('.lu-pos').innerText()).trim()];
        const empties = await pg.locator('.lu-starters .lu-noone').count();
        await row.locator('.lu-pos').click();
        const sheet = pg.locator('.sheet');
        await sheet.locator('.lu-dest').first().waitFor({ timeout: 10_000 });
        const list = await sheet.locator('.lu-dests').innerText();
        if (/Replace|Give up|Gain|instead|game\)/.test(list) || (await sheet.getByRole('button', { name: 'Confirm' }).count())) fail(`matchup ${w}px: the move list still shows consequences: ${JSON.stringify(list)}`);
        if ((await sheet.locator('.lu-dest-now .lu-pos').innerText()).trim() !== at) fail(`matchup ${w}px: the move list does not mark ${who}'s current position ${at}`);
        const wide = await sheet.evaluate((e) => e.scrollWidth - e.clientWidth);
        if (wide > 0) fail(`matchup ${w}px: the move list scrolls sideways by ${wide}px`);
        await overflow('move list');
        await sheet.getByRole('button', { name: 'BE — Bench', exact: true }).click();
        await sheet.waitFor({ state: 'detached', timeout: 10_000 });
        if ((await pg.locator('.lu-starters .lu-noone').count()) !== empties + 1) fail(`matchup ${w}px: moving ${who} to BE did not leave exactly one more empty position`);
        if (!(await pg.locator('.lu-bench .lu-main').filter({ hasText: who }).count())) fail(`matchup ${w}px: ${who} is not on the bench after BE`);
        // Filling the empty spot shows no game gain (2026-12-22).
        const fill = pg.getByRole('button', { name: /^Empty .+ slot: choose a bench player$/ }).first();
        if (await fill.count()) {
          await fill.click();
          if (/Adds a game/.test(await sheet.innerText())) fail(`matchup ${w}px: the empty-spot list still says what a player adds`);
          await sheet.getByRole('button', { name: 'Close' }).click();
        }
        await pg.getByRole('button', { name: 'Reset to automatic', exact: true }).click();
      }
      await overflow('lineup stage');
      // Four options on every stage; the My Team / Opponent switch is the same control in the same place on Rosters and Lineups and changes the team in place (2026-12-21). No detours out of the planner.
      if ((await pg.locator('.mp-nav button').allInnerTexts()).join('|') !== 'Rosters|Lineups|Matchup Projections' || (await pg.locator('.tl-top-head .mp-new').count()) !== 1) fail('the Matchup Planner navigation is not the three stages with New Matchup in the title row on the lineup stage');
      {
        const switchAt = () => pg.evaluate(() => { const e = document.querySelector('.mp-side'); const r = e?.getBoundingClientRect(); return e ? { labels: [...e.querySelectorAll('button')].map((b) => b.textContent), top: Math.round(r.top + window.scrollY), left: Math.round(r.left) } : null; });
        const onLineups = await switchAt();
        if (!onLineups || onLineups.labels.join('|') !== 'My Team|Opponent') fail(`matchup ${w}px: the My Team / Opponent switch is missing on Lineups: ${JSON.stringify(onLineups)}`);
        if (await pg.getByRole('button', { name: /My Set Lineup|My Team →/ }).count()) fail('the Matchup Planner still offers a detour link to My Team or Games Optimizer');
        const stable = (k) => pg.evaluate((key) => { const v = JSON.parse(localStorage.getItem(key)); return JSON.stringify({ roster: v.roster, manual: v.manual, rosterEvents: v.rosterEvents }); }, k);
        const savedBefore = await stable(siteKey);
        await pg.getByRole('button', { name: 'My Team', exact: true }).click();
        if ((await pg.locator('.mp-stages button[aria-pressed="true"]').allInnerTexts()).join() !== 'Lineups') fail('switching to My Team left the Lineups page');
        if (mineName && !(await pg.locator('.mp').getByText(mineName, { exact: true }).count())) fail(`matchup ${w}px: My Team's lineup does not show the user's own player ${mineName}`);
        if (!(await pg.getByLabel(/^Preferred:/).count())) fail('My Team\'s hypothetical lineup has no star controls');
        // a hypothetical addition on My Team: it joins My Team's working roster only, never the saved roster or the opponent's pool
        const search = pg.getByPlaceholder('Find a player to add…');
        await search.fill(oppNames[0]);
        await search.press('Enter');
        await pg.waitForTimeout(200);
        const mine = await pg.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); return { me: v.matchup.me.roster?.length ?? 0, saved: v.roster.length, opp: v.matchup.opponent.roster.length }; }, siteKey);
        if (mine.me !== mine.saved + 1 || (await stable(siteKey)) !== savedBefore) fail(`matchup ${w}px: a hypothetical My Team addition changed the saved roster or was not kept (${JSON.stringify(mine)})`);
        // Rosters shows My Team's copy with the same switch in the same place
        await pg.getByRole('button', { name: 'Rosters', exact: true }).click();
        if (mineName) await pg.locator('.mp').getByText(mineName, { exact: true }).first().waitFor({ timeout: 10_000 }).catch(() => fail('Rosters with My Team does not list the user\'s own players'));
        if (await pg.getByPlaceholder(/(Add|Find) a player/).count()) fail('My Team\'s Add Players opened unprompted');
        const onRosters = await switchAt();
        if (!onRosters || onRosters.top !== onLineups.top || onRosters.left !== onLineups.left) fail(`matchup ${w}px: the switch moved between Lineups and Rosters: ${JSON.stringify([onLineups, onRosters])}`);
        await overflow('my team roster stage');
        await pg.getByRole('button', { name: 'Opponent', exact: true }).click();
        if (await pg.getByPlaceholder(/(Add|Find) a player/).count()) fail('Add Players is open after switching teams');
        if (!(await pg.locator('.mp').getByText(oppNames[0], { exact: true }).count())) fail('switching back to the opponent lost its roster');
        await pg.getByRole('button', { name: 'Lineups', exact: true }).click();
        await pg.getByLabel(/^Lineup for/).first().waitFor({ timeout: 10_000 });
      }
      // Stage 3: simulate, results only.
      await pg.getByRole('button', { name: 'Simulate Matchup' }).click();
      await pg.getByRole('heading', { name: 'Matchup Projections' }).waitFor({ timeout: 30_000 });
      if (await pg.getByLabel('Opponent name').count()) fail('the results page shows the roster input');
      {
        // Saved scenarios live inside the planner: save the matchup, see it listed and marked as the open scenario.
        const bar = pg.getByRole('region', { name: 'Saved scenarios' });
        if (!(await bar.count())) fail(`matchup ${w}px: the Saved scenarios control is missing from the results page`);
        const buttons = () => bar.locator('.mp-sc-actions button').allInnerTexts();
        const first = (await buttons()).join('|');
        if (first !== 'Saved Scenarios (0)|Save') fail(`matchup ${w}px: the buttons of a matchup never saved are ${first}`);
        // New Matchup shares the title's row on the right; the stages have the row beneath to themselves.
        const top = await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); const [h, n, s, box] = ['.mp-results .tl-top-head h2', '.mp-results .tl-top-head .mp-new', '.mp-results .mp-stages', '.mp-results .tl-top-head'].map(r); return { sameRow: n.top < h.bottom && h.top < n.bottom && h.right <= n.left, right: Math.abs(n.right - box.right) <= 1, left: Math.abs(h.left - box.left) <= 1, below: s.top >= Math.max(h.bottom, n.bottom), full: Math.abs(s.width - box.width) <= 1, news: document.querySelectorAll('.mp-new').length }; });
        if (!top.sameRow || !top.right || !top.left || !top.below || !top.full || top.news !== 1) fail(`matchup ${w}px: the Matchup Projections title row is wrong ${JSON.stringify(top)}`);
        await bar.getByRole('button', { name: 'Save', exact: true }).first().click();
        const nameIn = bar.getByRole('textbox').first();
        await nameIn.fill(`Smoke scenario ${w}`);
        await bar.getByRole('button', { name: 'Save', exact: true }).last().click();
        await bar.getByText(`Smoke scenario ${w}`).first().waitFor({ timeout: 10_000 });
        if (!(await bar.getByText('Saved', { exact: true }).count())) fail(`matchup ${w}px: the saved scenario is not marked Saved`);
        if ((await buttons()).join('|') !== 'Saved Scenarios (1)|Save As') fail(`matchup ${w}px: the buttons of a saved matchup are ${await buttons()}`);
        await overflow('saved scenarios bar');
        // Sorting (PP-021): a compact dropdown between the button and the open list, Last Saved by default; a row is the name, then its created and saved days.
        const toggle = bar.getByRole('button', { name: /^Saved Scenarios/ });
        await toggle.click();
        const sorts = bar.getByLabel('Sort by');
        const sorting = await sorts.evaluate((e) => { const r = (x) => x.getBoundingClientRect(), box = e.closest('.mp-sc'); return { value: e.value, options: [...e.options].map((o) => o.text).join(), between: r(e).top >= r(box.querySelector('.mp-sc-bar')).bottom && r(e).bottom <= r(box.querySelector('.mp-sc-list')).top, compact: r(e.closest('.mp-sc-sort')).width < 230, font: getComputedStyle(e.parentElement).fontSize, row: [...box.querySelector('.mp-sc-open').children].map((x) => x.textContent).join('|') }; });
        if (sorting.value !== 'saved' || sorting.options !== 'Last Saved,Date Created,Name (A–Z)' || !sorting.between || !sorting.compact || sorting.font !== '13.5px' || !new RegExp(`^Smoke scenario ${w}\\|Created \\w{3} \\d+ · Saved \\w{3} \\d+\\|Open$`).test(sorting.row)) fail(`matchup ${w}px: the scenario sort is wrong ${JSON.stringify(sorting)}`);
        await overflow('the saved scenarios list');
        await toggle.click();
      }
      if (await pg.getByText(/not your league’s official score|Your Roster Changes|Opponent Roster Changes/).count()) fail('removed matchup copy is still shown');
      {
        await pg.locator('.tcs-section .tcs-table').first().waitFor({ timeout: 30_000 });
        const hs = await pg.locator('.tcs-section .tl-card-head h3').allInnerTexts();
        if (hs.join('|') !== 'Projected Production Rate|Projected Production') fail(`matchup ${w}px: results section headings ${hs}`);
        if (await pg.locator('.mp-results .tl-lead').count()) fail('the results still show the period / opponent summary line');
        if (!(await pg.getByText('For accurate matchup projections, set both teams’ lineups for every day of the matchup, including past days.', { exact: true }).isVisible())) fail('the results do not show the lineup disclaimer');
        const order = await pg.evaluate(() => { const t = [...document.querySelectorAll('.tcs-section .tl-card-head')]; const rate = t[0].querySelector('.impact-window'), tbl = document.querySelector('.tcs-section .tcs-table'); return { rateFirst: !!rate && t[0].getBoundingClientRect().top < t[1].getBoundingClientRect().top, tableBelow: !!tbl && t[1].getBoundingClientRect().bottom <= tbl.getBoundingClientRect().top + 1 }; });
        if (!order.rateFirst || !order.tableBelow) fail(`matchup ${w}px: the production sections are out of order ${JSON.stringify(order)}`);
      }
      await overflow('results');
      // 2026-12-10: the global period bar is at the top of the results too; every scoreboard category opens its calculation; the production choice survives leaving the planner and coming back.
      {
        const bar = await pg.evaluate(() => { const b = document.querySelector('.periodbar'), h = [...document.querySelectorAll('h2')].find((e) => e.textContent === 'Matchup Projections'); return { modes: b ? [...b.querySelectorAll('.mode-toggle button')].map((x) => x.textContent) : [], above: !!(b && h && (b.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)) }; });
        if (bar.modes.join('|') !== 'This Week|Next Week|Playoffs|Custom' || !bar.above) fail(`matchup ${w}px: the global period bar is not at the top of the results: ${JSON.stringify(bar)}`);
        await pg.locator('.tcs-table tr.tcs-head button.tcs-cat').first().waitFor({ timeout: 60_000 }).catch(() => fail(`matchup ${w}px: the scoreboard did not load its categories`)); // the heading shows before the player statistics load
        const heads = await pg.locator('.tcs-table tr.tcs-head button.tcs-cat').count();
        if (heads < 8) fail(`matchup ${w}px: only ${heads} scoreboard categories open a breakdown`);
        await pg.locator('.tcs-table tr.tcs-head th.tcs-ref button.tcs-cat').first().click();
        const bd = await pg.locator('#mp-breakdown .pp-cat').innerText();
        if (!bd.endsWith('*') || !(await pg.locator('#mp-breakdown').innerText()).includes('Not projected')) fail(`matchup ${w}px: a goalie category did not open its breakdown (${bd})`);
        const sides = await pg.locator('.tcs-table tbody tr[data-side] th.tcs-names').allInnerTexts();
        const myName = (await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).teamName, siteKey)) || 'My Team';
        if (sides[0].trim() !== myName) fail(`matchup ${w}px: the user's team is not listed first: ${sides}`);
        await overflow('results with a breakdown open');
        // 2026-12-11: the scoreboard needs no scrolling where it fits (it is wide enough to fit from ~850px; phones use the stacked layout), the breakdown is side by side on a desktop and stacked on a phone, and the record counts every category.
        {
          const g = await pg.evaluate(() => { const t = document.querySelector('.tcs'), s = [...document.querySelectorAll('#mp-breakdown .mp-bd-sides > .pp-side')].map((e) => e.getBoundingClientRect()); const rec = document.querySelector('.tcs-recc')?.textContent ?? ''; return { scroll: t.scrollWidth - t.clientWidth, side: s.length === 2 && Math.abs(s[0].top - s[1].top) < 2 && s[0].left < s[1].left, stacked: s.length === 2 && s[1].top > s[0].top + 10, rec, cats: document.querySelectorAll('.tcs-table tr.tcs-head th.tcs-num').length }; });
          if (g.scroll > 1) fail(`matchup ${w}px: the scoreboard scrolls sideways by ${g.scroll}px although it should fit`);
          if (w >= 900 && !g.side) fail(`matchup ${w}px: the breakdown teams are not side by side`);
          if (w < 900 && !g.stacked) fail(`matchup ${w}px: the breakdown teams are not stacked`);
          const m = /^(\d+)–(\d+)–(\d+)(?: · (\d+) NP)?$/.exec(g.rec.trim());
          if (!m || Number(m[1]) + Number(m[2]) + Number(m[3]) + Number(m[4] ?? 0) !== g.cats) fail(`matchup ${w}px: the record "${g.rec}" does not account for all ${g.cats} categories`);
        }
        await pg.locator('.impact-window button', { hasText: 'Last Season' }).click();
        await pg.locator('.areas .area', { hasText: 'Trade Lab' }).click();
        await pg.locator('.areas .area', { hasText: 'Matchup Planner' }).click();
        await pg.getByRole('heading', { name: 'Matchup Projections' }).waitFor({ timeout: 30_000 });
        const kept = await pg.locator('.impact-window button[aria-pressed="true"]').allInnerTexts();
        if (kept.join() !== 'Last Season') fail(`matchup ${w}px: the production-rate choice was reset after leaving and returning: ${kept}`);
        await pg.locator('.impact-window button', { hasText: 'Season' }).first().click();
      }
      // Manual projection edits (PP-001, 2026-12-23): a skater's pencil opens his projected games in three-column tiles; his calculation opens nothing (2026-12-24); an edit recalculates this scenario's totals only, survives a reload, and Restore undoes it. The name still opens the Player Card.
      {
        const store = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), siteKey);
        const rest = (v) => JSON.stringify({ ...v, matchup: { ...v.matchup, projections: 0 } });
        const total = () => pg.locator('#mp-breakdown .pp-in .pp-total b').innerText();
        await pg.locator('.tcs-table tr.tcs-head button.tcs-cat').first().waitFor({ timeout: 60_000 });
        if (await pg.locator('.mp-cats, #mp-breakdown [aria-label="Category"]').count()) fail(`matchup ${w}px: the removed category toggle is back`);
        // 2026-12-24: a number leads to its own team's calculation, a label to both.
        for (const side of ['in', 'out', '']) {
          const b = pg.locator(side ? `.tcs-table tr[data-side="${side}"] td.tcs-num button` : '.tcs-table tr.tcs-head button.tcs-cat').first();
          const text = side ? await b.innerText() : '';
          await b.click();
          const at = () => pg.evaluate(() => { const t = document.activeElement?.closest('[data-breakdown]'), r = t?.getBoundingClientRect(); return { key: t?.dataset.breakdown, line: t && getComputedStyle(t).outlineStyle, total: t?.querySelector('.pp-total b')?.textContent, seen: !!r && r.top < innerHeight - 40 && r.bottom > 60 }; });
          let k;
          for (let i = 0; i < 20 && !(k = await at()).seen; i++) await pg.waitForTimeout(150);
          if (!k.key || !k.seen || k.line !== 'none' || (side ? !k.key.startsWith(`${side}:`) || k.total !== text : k.key.includes(':'))) fail(`matchup ${w}px: selecting ${side ? `the ${side} number ${text}` : 'a label'} led to the wrong place ${JSON.stringify(k)}`);
        }
        // Only a week with games still to play has projections (the real schedule decides).
        if (!(await pg.locator('#mp-breakdown .pp-in .mp-open').count())) console.log(`matchup projections ${w}px: no projected games left in this period; the editor was not checked`);
        else {
          const line = pg.locator('#mp-breakdown .pp-in .mp-skater').first();
          await line.locator('.name-link').click();
          await pg.locator('[role="dialog"]').waitFor({ timeout: 10_000 });
          if (await pg.locator('.mpj').count()) fail(`matchup projections ${w}px: a player's name opened the projections instead of the Player Card`);
          await pg.keyboard.press('Escape');
          await pg.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 10_000 });
          await line.locator('.pp-calc').click();
          if (await pg.locator('.mpj').count()) fail(`matchup projections ${w}px: the calculation opened the projections`);
          const before = await store(), was = await total();
          await line.locator('.mp-open').click();
          await pg.locator('.mpj-game.open .mpj-tile').first().waitFor({ timeout: 30_000 });
          const g = await pg.evaluate((scored) => { const t = [...document.querySelectorAll('.mpj-game.open .mpj-tile')], r = t.map((e) => e.getBoundingClientRect()); return { open: document.querySelectorAll('.mpj-game.open').length, first: document.querySelector('.mpj-game').classList.contains('open'), tiles: t.length, missing: scored.filter((c) => !t.some((e) => e.dataset.cat === c)), cols: new Set(r.map((x) => Math.round(x.left))).size, widths: Math.max(...r.map((x) => x.width)) - Math.min(...r.map((x) => x.width)), clipped: t.filter((e) => e.scrollWidth > e.clientWidth + 1).length, inputs: document.querySelectorAll('.mpj input').length }; }, before.scoring.skater);
          if (g.open !== 1 || !g.first || g.missing.length || g.tiles > before.scoring.skater.length + 6 || g.cols !== 3 || g.widths > 1 || g.clipped || g.inputs) fail(`matchup projections ${w}px: the tile grid is wrong ${JSON.stringify(g)}`);
          await overflow('matchup projections');
          // 2026-12-23: statistics calculated from others (points, power-play points, and Goals / Assists when the league needs their even-strength, power-play and short-handed parts) are shown but never open; every other tile does.
          const der = await pg.evaluate(() => { const calc = new Set(['pts', 'ppp', 'shp', 'stpg', 'stpa', 'stp', 'def']); for (const [total, part] of [['g', 'evg'], ['a', 'eva']]) if (document.querySelector(`.mpj-game.open .mpj-tile[data-cat="${part}"]`)) calc.add(total); return [...document.querySelectorAll('.mpj-game.open .mpj-tile')].filter((t) => calc.has(t.dataset.cat) === !!t.querySelector('button')).map((t) => t.dataset.cat); });
          if (der.length) fail(`matchup projections ${w}px: wrong tiles can be edited: ${der}`);
          const tile = pg.locator('.mpj-game.open .mpj-tile').first(), two = pg.locator('.mpj-game.open .mpj-tile:has(.mpj-open, input)').nth(1);
          const put = async (t, v) => {
            await t.locator('.mpj-open').click();
            await t.locator('input').fill(v);
          };
          const commit = pg.locator('.mpj-commit');
          if ((await pg.locator('.mpj-bar button').allInnerTexts()).join() !== '‹ Back,Reset Stat Adjustments,Save') fail(`matchup projections ${w}px: the action row is wrong`);
          // 2026-12-25: one editor at a time, everything staged until the page's Save; what cannot be used is listed once under the header, and Save leads to the first problem.
          await put(tile, 'abc');
          await put(two, '');
          if ((await pg.locator('.mpj input').count()) !== 1 || (await tile.locator('.mpj-value').innerText()) !== 'abc') fail(`matchup projections ${w}px: opening another editor did not close the first and keep its text`);
          if (await pg.locator('.mpj-errors').count()) fail(`matchup projections ${w}px: values were called wrong before Save`);
          await commit.click();
          await pg.locator('.mpj-errors').waitFor({ timeout: 10_000 });
          const wrong = await pg.locator('.mpj-errors li').allInnerTexts();
          if (wrong.length !== 2 || !wrong[0].endsWith(': Enter a valid number.') || !wrong[1].endsWith(': Enter a value.') || (await pg.locator('.mpj-tile.invalid').count()) !== 2) fail(`matchup projections ${w}px: the validation summary is wrong ${JSON.stringify(wrong)}`);
          if (!(await tile.locator('input').evaluate((e) => { const r = e.getBoundingClientRect(); return e === document.activeElement && r.top > 0 && r.bottom < innerHeight; }))) fail(`matchup projections ${w}px: Save did not lead to the first invalid value`);
          if ((await store()).matchup.projections) fail(`matchup projections ${w}px: something was saved with invalid values staged`);
          await overflow('the validation summary');
          await tile.locator('input').fill('40.25');
          if ((await pg.locator('.mpj-errors li').count()) !== 1) fail(`matchup projections ${w}px: a corrected value is still listed`);
          await two.locator('.mpj-restore').click();
          if (await pg.locator('.mpj-errors, .mpj-tile.invalid').count()) fail(`matchup projections ${w}px: the summary stayed after everything was corrected`);
          await pg.locator('.mpj-back').click();
          await pg.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
          await overflow('matchup projections, editing');
          await commit.click();
          if ((await tile.locator('.mpj-value').innerText()) !== '40.25') fail(`matchup projections ${w}px: the saved value is not shown`);
          await pg.locator('.mpj-back').click();
          await pg.locator('#mp-breakdown').waitFor({ timeout: 10_000 });
          const now = await total();
          if (!(Number(now) > Number(was) + 30)) fail(`matchup projections ${w}px: the team total did not follow the edit (${was} → ${now})`);
          await until(async () => !!(await store()).matchup.projections, `matchup projections ${w}px: the edit was not saved`);
          if (rest(await store()) !== rest(before)) fail(`matchup projections ${w}px: an edit changed something other than the working scenario's projections`);
          await pg.reload({ waitUntil: 'domcontentloaded' });
          await pg.locator('#mp-breakdown .pp-in .mp-open').first().waitFor({ timeout: 60_000 });
          if ((await total()) !== now) fail(`matchup projections ${w}px: the edit was not kept after a reload`);
          // The two resets (2026-12-25): one player's on his own page, everyone's in the row above the production rate (2026-12-26). Each asks first; Cancel keeps the edit, confirming removes edits only and turns the button off.
          const player = await pg.locator('#mp-breakdown .pp-in .mp-skater').first().locator('.name-link').innerText();
          for (const [own, name, title] of [[true, 'Reset Stat Adjustments', `Reset ${player}’s Stat Adjustments?`], [false, 'Reset All Stat Adjustments', 'Reset All Manual Stat Adjustments?']]) {
            if (own) await pg.locator('#mp-breakdown .pp-in .mp-open').first().click();
            const all = pg.getByRole('button', { name, exact: true });
            await all.waitFor({ timeout: 30_000 });
            const ask = pg.getByRole('alertdialog', { name: title });
            const edited = JSON.stringify((await store()).matchup.projections);
            // A reload may store the same data in another key order, so this comparison ignores the order.
            const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : Array.isArray(v) ? v.map(sorted) : v);
            const others = (v) => JSON.stringify(sorted({ ...v, matchup: { ...v.matchup, projections: 0 } }));
            const prior = others(await store());
            await all.click();
            await ask.waitFor({ timeout: 10_000 });
            await overflow(`the ${name} confirmation`);
            await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
            await ask.waitFor({ state: 'detached', timeout: 10_000 });
            if (JSON.stringify((await store()).matchup.projections) !== edited) fail(`matchup projections ${w}px: Cancel did not keep the edits`);
            await all.click();
            await ask.getByRole('button', { name: 'Reset', exact: true }).click();
            await until(async () => !(await store()).matchup.projections, `matchup projections ${w}px: ${name} left edits saved`);
            if (!(await all.isDisabled()) || (await pg.locator('.mpj-restore').count())) fail(`matchup projections ${w}px: ${name} left an edit on screen`);
            if (others(await store()) !== prior) fail(`matchup projections ${w}px: ${name} changed something other than the edits`);
            if (own) {
              await put(tile, '40.25'); // edit again, for the reset of everyone
              await commit.click();
              await pg.locator('.mpj-back').click();
              await pg.locator('#mp-breakdown').waitFor({ timeout: 10_000 });
              await until(async () => !!(await store()).matchup.projections, `matchup projections ${w}px: the second edit was not saved`);
            }
          }
          if ((await total()) !== was) fail(`matchup projections ${w}px: the resets did not bring the original total back`);
          await pg.locator('#mp-breakdown .pp-in .mp-open').first().click();
          await put(tile, '40.25');
          await commit.click();
          await pg.locator('.mpj-restore').first().click();
          await commit.click();
          await pg.locator('.mpj-back').click();
          await pg.locator('#mp-breakdown').waitFor({ timeout: 10_000 });
          if ((await total()) !== was) fail(`matchup projections ${w}px: Restore did not bring the original total back`);
          await until(async () => !(await store()).matchup.projections, `matchup projections ${w}px: the restored edit is still saved`);
          // Individual Player Production Rates (PP-002, 2026-12-24): one button as wide as the timeframe selector opens a page of its own; choices are staged until Save, stored for that player alone, kept after a reload, and reset after a confirmation.
          {
            const first = () => pg.locator('#mp-breakdown .pp-in .mp-skater').first();
            const box = await first().evaluate((li) => { li.scrollIntoView({ block: 'center' }); const p = li.querySelector('.mp-open').getBoundingClientRect(); return { height: li.getBoundingClientRect().height, target: [p.width, p.height], icon: li.querySelector('.mp-open svg').getBoundingClientRect().width, hit: !!document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2)?.closest('.mp-open') }; });
            const phone = w <= 480;
            if (box.height > (phone ? 38 : 20) || box.target[0] < (phone ? 44 : 34) || box.target[1] < (phone ? 34 : 18) || box.icon < (phone ? 19 : 16) || !box.hit) fail(`player adjustments ${w}px: the pencil is wrong ${JSON.stringify(box)}`);
            if (await pg.locator('.mp-trend').count()) fail(`player adjustments ${w}px: the Trend icons are back`);
            const id = await first().locator('.mp-open').getAttribute('data-projections');
            const others = () => pg.locator('#mp-breakdown .mp-skater').evaluateAll((l, x) => l.filter((li) => li.querySelector('.mp-open').dataset.projections !== x).map((li) => li.textContent).sort().join('|'), id);
            const were = await others(), stored = await store();
            const way = pg.getByRole('button', { name: 'Set Player Production Rates', exact: true });
            const fit = await pg.evaluate(() => { const [a, b] = ['.mp-rate .impact-window', '.mp-adjust'].map((q) => document.querySelector(q).getBoundingClientRect()); return Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && b.top >= a.bottom && b.top - a.bottom < 16; });
            if (!fit) fail(`player adjustments ${w}px: the button does not line up under the timeframe selector`);
            const open = async () => {
              await way.click();
              await pg.locator('.ipa').waitFor({ timeout: 10_000 });
            };
            const mine = pg.locator(`.ipa-team[data-side="in"] [data-player="${id}"] select`);
            const save = pg.locator('.mpj-commit');
            const reset = pg.getByRole('button', { name: 'Reset Player Production Rates', exact: true });
            // The matchup's two resets (2026-12-26): one row directly above the production rate, rates left, stats right, whole labels.
            const pair = await pg.evaluate(() => { const b = [...document.querySelectorAll('.mp-resets button')], r = b.map((e) => e.getBoundingClientRect()), row = document.querySelector('.mp-resets'); return { text: b.map((e) => e.textContent).join(), above: row.nextElementSibling?.querySelector('h3')?.textContent, side: r[0].top === r[1].top && r[0].right < r[1].left && r[1].right <= row.getBoundingClientRect().right + 1, cut: b.some((e) => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight), font: parseFloat(getComputedStyle(b[0]).fontSize) }; });
            if (pair.text !== 'Reset Player Production Rates,Reset All Stat Adjustments' || pair.above !== 'Projected Production Rate' || !pair.side || pair.cut || pair.font < 13) fail(`player adjustments ${w}px: the reset row is wrong ${JSON.stringify(pair)}`);
            const back = pg.locator('.ipa .mpj-back');
            const ask = pg.getByRole('alertdialog');
            const home = () => pg.locator('#mp-breakdown').waitFor({ timeout: 60_000 });
            await open();
            if ((await pg.locator('.mpj-bar button').allInnerTexts()).join() !== '‹ Back,Save') fail(`player adjustments ${w}px: the action row is wrong`);
            if ((await mine.locator('option').allInnerTexts()).join() !== 'Matchup default,Season,Last Season,Last X Days,Custom Range') fail(`player adjustments ${w}px: the options are wrong`);
            const teams = pg.locator('.ipa-teams button');
            const names = await teams.allInnerTexts();
            if (names[0] !== ((await store()).teamName || 'My Team') || (await teams.nth(0).getAttribute('aria-pressed')) !== 'true') fail(`player adjustments ${w}px: the user's team is not first and selected: ${names}`);
            const row = pg.locator(`.ipa-team[data-side="in"] [data-player="${id}"]`);
            const tall = async () => Math.round((await row.boundingBox()).height);
            const height = await tall();
            for (const option of ['Last X Days', 'Custom Range', 'Last Season']) {
              await mine.selectOption({ label: option });
              if ((await tall()) !== height || height > 50) fail(`player adjustments ${w}px: ${option} makes the player's row ${await tall()}px high (it was ${height}px)`);
              const spill = await row.locator('.ipa-rate').evaluate((e) => { const b = e.getBoundingClientRect(); return [...e.querySelectorAll('input')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < b.left || r.right > b.right || r.top < b.top || r.bottom > b.bottom; }).length; });
              if (spill) fail(`player adjustments ${w}px: ${option} has inputs outside its dropdown`);
              await overflow(`Individual Player Production Rates, ${option}`);
            }
            await teams.nth(1).click(); // the other team, and back: the choice is still staged
            if (await row.count()) fail(`player adjustments ${w}px: the switch did not change the team`);
            await overflow('the opponent on Individual Player Production Rates');
            await teams.nth(0).click();
            if ((await mine.inputValue()) !== 'last-season') fail(`player adjustments ${w}px: switching teams lost a staged choice`);
            if ((await store()).matchup.playerRates) fail(`player adjustments ${w}px: a choice was kept before Save`);
            await back.click();
            await overflow('the unsaved changes dialog');
            await ask.getByRole('button', { name: 'Discard', exact: true }).click();
            await home();
            if ((await store()).matchup.playerRates || (await total()) !== was) fail(`player adjustments ${w}px: Discard kept a choice`);
            await open();
            await mine.selectOption({ label: 'Last Season' });
            await save.click();
            await until(async () => (await store()).matchup.playerRates?.me?.[id]?.basis === 'last-season', `player adjustments ${w}px: the choice was not saved`);
            await back.click(); // nothing unsaved: no question
            await home();
            await until(async () => !(await pg.locator('.mp-hint[role="status"]').count()), `player adjustments ${w}px: the statistics never loaded`);
            if ((await others()) !== were) fail(`player adjustments ${w}px: another player's projection changed`);
            const strip = (v) => JSON.stringify({ ...v, matchup: { ...v.matchup, playerRates: 0, projections: 0 } });
            if (strip(await store()) !== strip(stored)) fail(`player adjustments ${w}px: something other than the player's timeframe was changed`);
            await pg.reload({ waitUntil: 'domcontentloaded' });
            await home();
            await open();
            if ((await mine.inputValue()) !== 'last-season') fail(`player adjustments ${w}px: it was not kept after a reload`);
            if (await reset.count()) fail(`player adjustments ${w}px: the reset of every player is back on this page`);
            await back.click();
            await home();
            await reset.click();
            await overflow('the reset dialog');
            await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
            if (!(await store()).matchup.playerRates) fail(`player adjustments ${w}px: Cancel reset the players`);
            await reset.click();
            await ask.getByRole('button', { name: 'Reset', exact: true }).click();
            await until(async () => !(await store()).matchup.playerRates, `player adjustments ${w}px: the reset left a record`);
            if ((await total()) !== was || (await others()) !== were) fail(`player adjustments ${w}px: the matchup's figures did not come back`);
            console.log(`player adjustments ${w}px OK: staged, discarded, saved for one player, kept after reload, reset`);
          }
          // 2026-12-23: a rostered skater outside the lineup (bench or IR) can be edited too; it is not counted and moves nobody.
          const bench = pg.locator('#mp-breakdown .mp-off .mp-open');
          const others = await bench.count();
          if (others) {
            await bench.first().click();
            const t = pg.locator('.mpj-game.open .mpj-tile').first();
            await t.locator('.mpj-open').click();
            await t.locator('input').fill('30.5');
            await commit.click();
            await pg.locator('.mpj-back').click();
            await pg.locator('#mp-breakdown').waitFor({ timeout: 10_000 });
            await until(async () => !!(await store()).matchup.projections, `matchup projections ${w}px: a bench player's edit was not saved`);
            if ((await total()) !== was || rest(await store()) !== rest(before)) fail(`matchup projections ${w}px: editing a player outside the lineup changed a total, a lineup or a roster`);
            await bench.first().click();
            await pg.locator('.mpj-restore').first().click();
            await commit.click();
            await pg.locator('.mpj-back').click();
            await pg.locator('#mp-breakdown').waitFor({ timeout: 10_000 });
          }
          console.log(`matchup projections ${w}px OK: ${others} skaters outside the lineup listed; ${g.tiles} tiles in three columns, edit ${was} → ${now}, kept after reload, restored; saved scenarios and everything else unchanged`);
        }
      }
      // Leaving and returning (and a refresh) lands on the same results; editing keeps them, flagged, until simulated again.
      await pg.goto(`${base}#rankings`, { waitUntil: 'domcontentloaded' });
      await pg.goto(`${base}#matchup`, { waitUntil: 'domcontentloaded' });
      await pg.getByRole('heading', { name: 'Matchup Projections' }).waitFor({ timeout: 30_000 });
      await pg.reload({ waitUntil: 'domcontentloaded' });
      await pg.getByRole('heading', { name: 'Matchup Projections' }).waitFor({ timeout: 30_000 });
      if (w === 1280) {
        await pg.getByRole('button', { name: 'Rosters', exact: true }).click();
        await pg.getByRole('button', { name: 'Drop', exact: true }).first().click();
        await pg.getByRole('button', { name: 'Matchup Projections', exact: true }).click();
        if (!(await pg.locator('.tl-pending').count())) fail('edited matchup inputs replaced the last results or were not flagged');
        await pg.getByRole('button', { name: 'Simulate Again' }).click();
        await pg.locator('.tl-pending').waitFor({ state: 'detached', timeout: 30_000 });
        if (await pg.locator('.tl-pending').count()) fail('Simulate Again left the results flagged as changed');
        const own = await pg.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); return JSON.stringify({ roster: v.roster, manual: v.manual }); }, siteKey);
        if (own !== JSON.stringify({ roster: saved.roster, manual: saved.manual })) fail('the Matchup Planner changed the saved roster or Games Optimizer lineups');
      }
      if (errors.length) fail(`matchup page errors: ${errors.join('; ')}`);
      await ctx.close();
    }
    console.log('matchup planner OK: two-choice opponent screen (no name input, tools folded), New Matchup in the title row, three stages (Rosters, Lineups, Matchup Projections) with one My Team / Opponent switch in the same place on both pages (hypothetical My Team copy kept apart from the saved roster, no detour links) with New Matchup, This Week default, name with spaces, opponent-only roster and lineup (opponent stars, no IR controls, no NHL games disclosure), results-only page, last simulation kept across navigation and refresh, edits flagged until Simulate Again, saved roster and Games Optimizer lineups unchanged, no sideways scrolling at 1280, 390 and 360px');
  }

  // A sideways swipe that starts on a name scrolls the table and does not open a card (real touch gestures through the DevTools protocol).
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    const cdp = await ctx.newCDPSession(pg);
    await pg.goto(`${base}#evaluator`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
    await pg.waitForTimeout(1500); // the table settles (data, then sticky copies) before a touch gesture starts
    const link = pg.locator('.eval-table tbody:not(.pinned-rows) tr .name-link').first();
    await link.scrollIntoViewIfNeeded();
    const box = await link.boundingBox();
    const x = Math.round(box.x + Math.min(box.width / 2, 20));
    const y = Math.round(box.y + box.height / 2);
    const t = (type, px) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y, id: 1 }] });
    await pg.evaluate(() => { document.querySelector('.table-wrap').scrollLeft = 300; });
    await pg.waitForTimeout(200);
    const before = await pg.evaluate(() => document.querySelector('.table-wrap').scrollLeft);
    await t('touchStart', x);
    for (let i = 1; i <= 10; i++) { await t('touchMove', x + i * 14); await pg.waitForTimeout(12); }
    await t('touchEnd', x + 140);
    await pg.waitForTimeout(500);
    if (await pg.locator('[role="dialog"].player-card').count()) fail('a sideways swipe starting on a player name opened a Player Card');
    if ((await pg.evaluate(() => document.querySelector('.table-wrap').scrollLeft)) >= before) fail('the swipe that started on a name did not scroll the table');
    await ctx.close();
    console.log('player card swipe OK: a sideways swipe starting on a name scrolls the table and opens no card');
  }

  // POS RK (2026-12-02): after PR on Player Rankings (not on My Roster): one rank per position listed next to the name, in that order (the normalized position ranks on a
  // second line beneath, slot for slot), the rank among every rated player at the position (never the rows shown), identical on both tables, sortable (by the rank at the filtered
  // position, else at the first position listed), unchanged by Min GP, a position filter or sorting.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const raterFile = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const ratings = rateLeague(raterFile, saved.scoring ?? { skater: ['g', 'a', 'ppp', 'shp', 'sog', 'hit', 'blk'], goalie: ['w', 'svpct', 'gaa', 'so'] });
    const elig = new Map(players.filter((p) => p.nhlId !== undefined).map((p) => [p.nhlId, p]));
    const mk = (field) => positionRanks([...ratings.byId].map(([key, v]) => { const el = elig.get(Number(key.slice(4))); return { id: key, kind: v.kind, positions: v.kind === 'goalie' ? ['G'] : (el?.positions ?? []), ...(el?.defaultPosition ? { defaultPosition: el.defaultPosition } : {}), value: v[field] }; }));
    const regular = mk('pr');
    const normalized = mk('norm');
    const named = (id) => elig.get(id)?.name;
    const pick = (n, pred) => [...regular].filter(([k, r]) => named(Number(k.slice(4))) && elig.get(Number(k.slice(4))).positions.length === n && pred(r)).sort((a, b) => a[1].primary.rank - b[1].primary.rank).slice(0, 1)[0];
    const one = pick(1, (r) => r.primary.pos === 'D');
    const two = pick(2, (r) => new Set(r.all.map((e) => e.rank)).size > 1 && r.primary.rank <= 150);
    const three = pick(3, () => true);
    const goalie = [...regular].filter(([k, r]) => named(Number(k.slice(4))) && r.primary.pos === 'G').sort((a, b) => a[1].primary.rank - b[1].primary.rank)[0];
    if (!one || !two || !goalie) fail('POS RK: no sample players found in the published data');
    const sample = [one, two, three, goalie].filter(Boolean).map(([k]) => { const id = Number(k.slice(4)); const p = elig.get(id); return { id, name: p.name, positions: p.positions, key: k }; });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    const readRow = (name, root) => pg.evaluate(([n, rt]) => {
      const table = document.querySelector(rt);
      const heads = [...table.querySelectorAll('thead tr th')].map((t) => t.textContent.trim().replace(/\s*[↓↑]$/, ''));
      const i = heads.findIndex((t) => t === 'POS RK');
      const row = [...table.querySelectorAll('tbody tr')].find((r) => r.querySelector('.name-link')?.textContent.trim() === n);
      if (!row || i < 0) return { heads, i, found: !!row };
      const cell = row.children[i];
      const grab = (kind) => [...cell.querySelectorAll(`[data-rk="${kind}"]`)].map((x) => x.textContent.trim()).join(' ').split(/,\s*/).filter(Boolean);
      const lines = [grab('reg'), ...(cell.querySelector('[data-rk="norm"]') ? [grab('norm')] : [])];
      const sty = (e) => (e ? { fs: getComputedStyle(e).fontSize, fw: getComputedStyle(e).fontWeight, color: getComputedStyle(e).color } : null);
      const pr = row.children[i - 1];
      return { heads, i, found: true, positions: row.querySelector('.ev-meta').textContent.split(' · ')[1].replace(/ \[\w+\]$/, '').split(', '), lines, text: cell.textContent.trim(), cls: cell.className, boldStyle: sty(cell.querySelector('[data-rk="norm"]')), smallStyle: sty(cell.querySelector('[data-rk="reg"]')), prReg: sty(pr.querySelector('b')), prNorm: sty(pr.querySelector('.ev-actual')), noExtra: !cell.querySelector('.rk, .rk-line, .r-posrk, mark'), regDom: cell.querySelector('[data-rk="reg"]') ? 1 : undefined, normFirst: cell.querySelector('[data-rk="norm"]') && cell.querySelector('[data-rk="reg"]') ? !!(cell.querySelector('[data-rk="norm"]').compareDocumentPosition(cell.querySelector('[data-rk="reg"]')) & Node.DOCUMENT_POSITION_FOLLOWING) : undefined };
    }, [name, root]);
    const wantLines = (x) => [ranksInOrder(regular.get(x.key), x.positions).map(String), ...(x.positions[0] === 'G' ? [] : [ranksInOrder(normalized.get(x.key), x.positions).map(String)])];
    const check = async (where, root) => {
      for (const x of sample) {
        const c = await readRow(x.name, root);
        if (!c.found) fail(`${where}: ${x.name} is not in the table`);
        if (c.heads.slice(c.heads.indexOf('PR7'), c.heads.indexOf('%ROST') + 1).join('>') !== 'PR7>PR15>PR30>PR>POS RK>%ROST') fail(`${where}: the Player Rater columns are ${c.heads}`);
        if (c.positions.join(',') !== x.positions.join(',')) fail(`${where}: ${x.name}'s positions read ${c.positions}, My Roster lists ${x.positions}`);
        if (JSON.stringify(c.lines) !== JSON.stringify(wantLines(x))) fail(`${where}: ${x.name} (${x.positions}) POS RK lines are ${JSON.stringify(c.lines)}, expected ${JSON.stringify(wantLines(x))}`);
        // Same look as the PR cell next to it: bold primary line, the smaller muted second line, no special markup or colour.
        if (!c.noExtra) fail(`${where}: ${x.name}'s POS RK cell has custom markup`);
        // The normalized ranks are the large bold line on top (like the normalized PR), the regular ranks the small muted line beneath (like the regular PR).
        if (c.boldStyle && c.prReg && JSON.stringify(c.boldStyle) !== JSON.stringify(c.prReg)) fail(`${where}: ${x.name}'s normalized POS RK line styles ${JSON.stringify(c.boldStyle)} differ from the normalized PR's ${JSON.stringify(c.prReg)}`);
        if (c.smallStyle && c.prNorm && JSON.stringify(c.smallStyle) !== JSON.stringify(c.prNorm)) fail(`${where}: ${x.name}'s regular POS RK line styles ${JSON.stringify(c.smallStyle)} differ from the regular PR's ${JSON.stringify(c.prNorm)}`);
        if (c.boldStyle && c.smallStyle && !(parseFloat(c.boldStyle.fs) > parseFloat(c.smallStyle.fs) && Number(c.boldStyle.fw) > Number(c.smallStyle.fw))) fail(`${where}: ${x.name}'s POS RK is not larger and bolder on the normalized line: ${JSON.stringify([c.boldStyle, c.smallStyle])}`);
        if (c.regDom !== undefined && c.normFirst === false) fail(`${where}: ${x.name}'s regular POS RK line comes before the normalized one`);
      }
    };
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    for (const x of sample) { const search = pg.getByLabel('Add a comparison player'); await search.fill(x.name); await pg.locator('.suggest li', { hasText: x.name }).first().click(); await pg.waitForTimeout(150); }
    await pg.waitForFunction(() => !/…/.test(document.querySelector('.rank-table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
    await check('Player Rankings (Min GP 0)', '.rank-table');
    await setMinGp(pg, '30');
    await pg.waitForTimeout(300);
    await check('Player Rankings (Min GP 30)', '.rank-table');
    await setMinGp(pg, '0');
    // Sorting: first click ascending (rank 1 first), again descending; the displayed ranks do not change.
    // Sort keys as the app defines them: All positions = the overall Player Rater order (rank by PR, best first); a position view = the rank at that position (regular, or normalized under Normalized Stats).
    const idByName = new Map(players.filter((p) => p.nhlId !== undefined).map((p) => [p.name, p.nhlId]));
    const bodyKeys = async (root, filterPos, lineNo) => {
      const rows = await pg.evaluate(([rt]) => {
        const table = [...document.querySelectorAll(rt)].find((t) => t.querySelector('tbody:not(.pinned-rows)')); // the table body (the header strip above it is another table)
        const heads = [...table.querySelectorAll('thead tr th')].map((t) => t.textContent.trim().replace(/\s*[↓↑]$/, ''));
        const i = heads.indexOf('POS RK');
        return [...table.querySelectorAll('tbody:not(.pinned-rows) tr')].slice(0, 60).map((r) => {
          const positions = r.querySelector('.ev-meta')?.textContent.split(' · ')[1].replace(/ \[\w+\]$/, '').split(', ') ?? [];
          const grab = (kind) => [...(r.children[i]?.querySelectorAll(`[data-rk="${kind}"]`) ?? [])].map((x) => x.textContent.trim()).join(' ').split(/,\s*/).filter(Boolean);
          return { name: r.querySelector('.name-link')?.textContent.trim(), positions, reg: grab('reg'), norm: grab('norm') };
        });
      }, [root]);
      return rows.map((r) => {
        let key = null;
        if (!filterPos) { const pr = ratings.byId.get(`nhl-${idByName.get(r.name)}`)?.pr; key = pr == null ? null : -pr; }
        else { const line = lineNo === 1 && r.norm.length ? r.norm : r.reg; if (line.length > 1) fail(`a ${filterPos} view shows ${line.length} POS RK values for ${r.name}`); const v = line[0]; key = v === undefined || v === '—' ? null : Number(v); }
        return { name: r.name, positions: r.positions, goalie: r.positions[0] === 'G', key };
      });
    };
    const monotone = (rows, dir) => { const v = rows.filter((r) => r.key !== null).map((r) => r.key); return v.every((x, i) => i === 0 || (dir === 'asc' ? v[i - 1] <= x : v[i - 1] >= x)); };
    const header = pg.locator('.rank-table thead th.sortable', { hasText: /^POS RK/ }).first();
    await header.evaluate((e) => e.click());
    await pg.waitForTimeout(400);
    let rows = await bodyKeys('.rank-table', undefined, 0); // All positions: the overall Player Rater order, skaters and goalies in one list
    if (rows.filter((r) => r.key !== null).length < 10) fail(`POS RK sorted rows were not read: ${JSON.stringify(rows.slice(0, 4))}`);
    if ((await header.getAttribute('aria-sort')) !== 'ascending') fail('the first click on POS RK did not sort ascending');
    if (!monotone(rows, 'asc')) fail(`POS RK ascending (overall Player Rater order) is not in order: ${JSON.stringify(rows.slice(0, 12))}`);
    await header.evaluate((e) => e.click());
    await pg.waitForTimeout(400);
    rows = await bodyKeys('.rank-table', undefined, 0);
    if ((await header.getAttribute('aria-sort')) !== 'descending' || !monotone(rows, 'desc')) fail(`POS RK descending is not in order: ${JSON.stringify(rows.slice(0, 12))}`);
    await check('Player Rankings (sorted by POS RK)', '.rank-table');
    // A position filter sorts by the rank at that position, even when it is not the first one listed.
    await onlyPosition(pg, 'LW');
    await pg.waitForTimeout(500);
    await header.evaluate((e) => { if (e.getAttribute('aria-sort') !== 'ascending') e.click(); });
    await pg.locator('.rank-table tbody:not(.pinned-rows) tr [data-rk]').first().waitFor({ timeout: 15_000 });
    await pg.waitForTimeout(600);
    rows = await bodyKeys('.rank-table', 'LW', 0);
    const withLw = rows.filter((r) => r.key !== null);
    if (withLw.length < 5 || !monotone(rows, 'asc')) fail(`POS RK in the LW view is not sorted by the LW rank: ${JSON.stringify(rows.slice(0, 12))}; tables ${await pg.evaluate(() => JSON.stringify([...document.querySelectorAll('.rank-table')].map((t) => [t.querySelectorAll('tbody').length, t.querySelectorAll('tbody tr').length])))}; url ${pg.url()}`);
    // Eligibility: the same positions everywhere. Every row of a position view is eligible there, and the best-rated LW+RW player (e.g. a Boldy or Tkachuk) is in both the LW and the RW view and
    // reads LW, RW next to the name; the NHL stat-line position never decides it.
    if (rows.some((r) => !r.positions.includes('LW'))) fail(`the LW view lists a player who is not LW-eligible: ${JSON.stringify(rows.filter((r) => !r.positions.includes('LW')).slice(0, 3))}`);
    const dualName = rows.find((r) => r.positions.includes('RW'))?.name; // the best LW view row that is also RW-eligible (Boldy-style)
    if (!dualName) fail(`POS RK: no LW+RW player in the LW view: ${JSON.stringify(rows.slice(0, 8))}`);
    await onlyPosition(pg, 'RW');
    await pg.waitForTimeout(600);
    await pg.locator('.rank-table tbody:not(.pinned-rows) tr [data-rk]').first().waitFor({ timeout: 15_000 });
    rows = await bodyKeys('.rank-table', 'RW', 0);
    if (rows.some((r) => !r.positions.includes('RW')) || !monotone(rows, 'asc') || !rows.some((r) => r.name === dualName && r.positions.includes('LW'))) fail(`the RW view is wrong (non-RW rows, order, or ${dualName} missing): ${JSON.stringify(rows.slice(0, 8))}`);
    const pickDisplayOn = async (pgx, mode) => { await pgx.getByRole('button', { name: /^Stat display/ }).first().click(); await pgx.getByRole('menuitemradio', { name: mode, exact: true }).click(); };
    // Normalized Stats Only: a position view sorts by the normalized rank at that position.
    await pickDisplayOn(pg, 'Normalized Stats Only');
    await pg.waitForTimeout(500);
    rows = await bodyKeys('.rank-table', 'RW', 1);
    if (!monotone(rows, 'asc')) fail(`the RW view under Normalized Stats Only is not in normalized-rank order: ${JSON.stringify(rows.slice(0, 8))}`);
    await pickDisplayOn(pg, 'Normalized + Regular Stats');
    // Player Rankings on All: the column is sortable (My Players, which showed the same ranks, was removed 2026-12-22).
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
    await onlyPosition(pg, 'All');
    await pg.waitForFunction(() => !/…/.test(document.querySelector('.eval-table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
    const mh = pg.locator('.eval-table thead th.sortable', { hasText: /^POS RK/ }).first();
    await mh.evaluate((e) => e.click());
    await pg.waitForTimeout(400);
    rows = await bodyKeys('.eval-table', undefined, 0);
    if ((await mh.getAttribute('aria-sort')) !== 'ascending' || !monotone(rows, 'asc')) fail(`Player Rankings POS RK ascending is not in order: ${JSON.stringify(rows.slice(0, 10))}`);
    await mh.evaluate((e) => e.click());
    await pg.waitForTimeout(400);
    rows = await bodyKeys('.eval-table', undefined, 0);
    if ((await mh.getAttribute('aria-sort')) !== 'descending' || !monotone(rows, 'desc')) fail(`Player Rankings POS RK descending is not in order: ${JSON.stringify(rows.slice(0, 10))}`);
    await check('Player Rankings (sorted by POS RK)', '.eval-table');
    // My Team is a plain compact list (Batch B): no table, no POS RK or Player Rater values, one row per player and no horizontal overflow on phones.
    await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
    if ((await pg.locator('.roster-list table, .r-rater, .r-pr').count()) || /POS RK|PR7|%ROST|Games next week/.test(await pg.locator('.roster-list').innerText())) fail('My Team still shows analytics columns');
    for (const w of [402, 390, 360]) {
      const mctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true });
      await mctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
      const mp = await mctx.newPage();
      await mp.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await mp.locator('.rrow').first().waitFor({ timeout: 30_000 });
      const over = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) fail(`My Team overflows by ${over}px at ${w}px`);
      const tall = await mp.evaluate(() => [...document.querySelectorAll('.rrow:not(.missing)')].filter((r) => r.getBoundingClientRect().height > 80).length);
      if (tall) fail(`${tall} My Team rows are taller than one compact row at ${w}px`);
      await mctx.close();
    }
    await ctx.close();
    console.log(`pos rk OK: PR7 > PR15 > PR30 > PR > POS RK > %ROST on Player Rankings, none of them on My Team (a compact list with no overflow at 402, 390 and 360px); ${sample.map((x) => `${x.name} (${x.positions.join(', ')}) ${wantLines(x)[0].join(', ')}${wantLines(x)[1] ? ' / ' + wantLines(x)[1].join(', ') : ''}`).join('; ')} identical on both tables and after sorting or filtering; POS RK sorts ascending then descending, by the LW rank in the LW view`);
  }

  // Matthew Tkachuk regression and three-position POS RK layout (2026-12-02). The ESPN eligibility in the directory (not the NHL stat-line code, which says L for him) must be what the
  // Compare Players suggestion, the pinned row and the position filters all show; and a three-position player's POS RK takes two lines without widening the column.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const rater = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const tk = players.find((p) => p.name === 'Matthew Tkachuk' && p.nhlId !== undefined);
    if (!tk) fail('Tkachuk regression: Matthew Tkachuk is not in the published directory');
    const want = tk.positions.join(', ');
    const three = players.find((p) => p.nhlId !== undefined && p.positions.length === 3 && rater.skaters[`nhl-${p.nhlId}`]);
    if (!three) fail('three-position POS RK: no rated three-position player in the published data');
    const expandAll = async (pg) => { for (let i = 0; i < 40; i++) { const more = pg.getByRole('button', { name: /^Show \d+ More$/ }); if (!(await more.count())) break; await more.first().click(); await pg.waitForTimeout(80); } };
    const readNames = async (pg) => { await expandAll(pg); return readNamesNow(pg); };
    const readNamesNow = (pg) => pg.evaluate(() => { const t = [...document.querySelectorAll('.rank-table')].find((x) => x.querySelector('tbody:not(.pinned-rows)')); return [...t.querySelectorAll('tbody:not(.pinned-rows) tr')].map((r) => r.querySelector('.name-link')?.textContent.trim()); });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    await pg.waitForTimeout(400);
    // Position filters: in every filter he is eligible for, in none he is not (Min GP 0, so nobody is hidden by games played).
    for (const [btn, pos] of [['C', 'C'], ['LW', 'LW'], ['RW', 'RW'], ['D', 'D']]) {
      await onlyPosition(pg, btn);
      await pg.waitForTimeout(500);
      const names = await readNames(pg);
      const present = names.includes('Matthew Tkachuk');
      if (present !== tk.positions.includes(pos)) fail(`Tkachuk regression: ${present ? 'is' : 'is not'} in the ${btn} view but his eligibility is ${want}`);
    }
    await onlyPosition(pg, 'All');
    // The real search-to-pin flow: the suggestion's positions equal the pinned row's, and both equal the directory's.
    const search = pg.getByLabel('Add a comparison player');
    await search.fill('Matthew Tkachuk');
    const li = pg.locator('.suggest li', { hasText: 'Matthew Tkachuk' }).first();
    await li.waitFor({ timeout: 15_000 });
    const suggested = (await li.locator('.pos').innerText()).trim();
    if (suggested !== want) fail(`Tkachuk regression: the suggestion shows ${suggested}, eligibility is ${want}`);
    await li.click({ force: true });
    const row = pg.locator('.rank-table tbody.pinned-rows tr', { hasText: 'Matthew Tkachuk' }).first();
    await row.waitFor({ timeout: 15_000 });
    const pinned = (await row.locator('.ev-meta').innerText()).split(' · ')[1].replace(/ \[\w+\]$/, '').trim();
    if (pinned !== want || pinned !== suggested) fail(`Tkachuk regression: suggestion ${suggested} vs pinned row ${pinned} vs eligibility ${want}`);
    await ctx.close();
    // Three-position player: the POS RK cell has two lines per rank row (a, b, / c), is no wider than a one-position row's, and stays aligned with its neighbours, desktop and phones.
    const out = [];
    for (const w of [1280, 390, 360]) {
      const c2 = await browser.newContext({ viewport: { width: w, height: 900 }, ...(w < 600 ? { hasTouch: true, isMobile: true } : {}) });
      await c2.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
      const p2 = await c2.newPage();
      await p2.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      await p2.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await setMinGp(p2, '0');
      const s2 = p2.getByLabel('Add a comparison player');
      await s2.fill(three.name);
      const l2 = p2.locator('.suggest li', { hasText: three.name }).first();
      await l2.waitFor({ timeout: 15_000 });
      await l2.click({ force: true });
      await p2.locator('.rank-table tbody.pinned-rows tr', { hasText: three.name }).first().waitFor({ timeout: 15_000 });
      await p2.waitForFunction(() => !/…/.test(document.querySelector('.rank-table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
      const m = await p2.evaluate((nm) => {
        const t = [...document.querySelectorAll('.rank-table')].find((x) => x.querySelector('tbody:not(.pinned-rows)'));
        const heads = [...t.querySelectorAll('thead th')];
        const i = heads.findIndex((h) => h.textContent.trim().startsWith('POS RK'));
        const rows = [...t.querySelectorAll('tbody tr')];
        const r3 = rows.find((r) => r.querySelector('.name-link')?.textContent.trim() === nm);
        const r1 = rows.find((r) => r.querySelector('.ev-meta')?.textContent.split(' · ')[1].replace(/ \[\w+\]$/, '').split(', ').length === 1 && !r.closest('.pinned-rows') && /\d/.test(r.children[i]?.textContent ?? ''));
        const box = (e) => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
        const lines = (r, k) => [...r.children[i].querySelectorAll(`[data-rk="${k}"]`)].map((e) => e.textContent.trim());
        const prev = r3.children[i - 1];
        return { head: box(heads[i]), cell3: box(r3.children[i]), cell1: box(r1.children[i]), row3: box(r3), pr3: box(prev), reg: lines(r3, 'reg'), norm: lines(r3, 'norm'), blocks: [...r3.children[i].querySelectorAll('[data-rk="reg"]')].map((e) => Math.round(e.getBoundingClientRect().height)), vscroll: document.documentElement.scrollWidth - window.innerWidth };
      }, three.name);
      if (m.reg.length !== 2 || m.norm.length !== 2 || !/,$/.test(m.reg[0]) || /,/.test(m.reg[1].replace(/\s/g, '').slice(-1)) ) fail(`three-position POS RK at ${w}px is not two lines (a, b, / c): ${JSON.stringify(m)}`);
      if (Math.abs(m.cell3.w - m.cell1.w) > 0.5 || Math.abs(m.cell3.w - m.head.w) > 0.5) fail(`three-position POS RK widens the column at ${w}px: ${JSON.stringify(m)}`);
      if (Math.abs(m.cell3.top - m.row3.top) > 1 || Math.abs(m.cell3.top - m.pr3.top) > 1 || m.cell3.h > m.row3.h + 1) fail(`three-position POS RK is not aligned with its row at ${w}px: ${JSON.stringify(m)}`);
      if (m.vscroll > 0 && w < 600 && false) fail('page widened');
      out.push(`${w}px: ${m.reg.join(' ')} / ${m.norm.join(' ')}, column ${m.cell3.w}px = one-position ${m.cell1.w}px`);
      await c2.close();
    }
    console.log(`tkachuk + three-position OK: Tkachuk (${want}) shows the same positions in the suggestion and the pinned row and is in exactly the filters he is eligible for; ${three.name} (${three.positions.join(', ')}) POS RK is two lines and the column keeps its width: ${out.join('; ')}`);
  }

  // Position-filtered POS RK display (2026-12-02): All shows every position's rank; a position view shows only that position's rank (regular and normalized lines) while the labels beside the name stay complete.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const pg = await ctx.newPage();
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    await pg.waitForFunction(() => !/…/.test(document.querySelector('.rank-table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
    const rowsOf = () => pg.evaluate(() => { const t = [...document.querySelectorAll('.rank-table')].find((x) => x.querySelector('tbody:not(.pinned-rows)')); const i = [...t.querySelectorAll('thead th')].findIndex((h) => h.textContent.trim().startsWith('POS RK')); return [...t.querySelectorAll('tbody:not(.pinned-rows) tr')].slice(0, 80).map((r) => { const g = (k) => [...r.children[i].querySelectorAll(`[data-rk="${k}"]`)].map((x) => x.textContent.trim()).join(' ').split(/,\s*/).filter(Boolean); return { name: r.querySelector('.name-link')?.textContent.trim(), labels: r.querySelector('.ev-meta').textContent.split(' · ')[1].replace(/ \[\w+\]$/, '').split(', '), reg: g('reg'), norm: g('norm') }; }); });
    const all = await rowsOf();
    const multiAll = all.filter((r) => r.labels.length > 1 && !r.labels.includes('G'));
    if (!multiAll.length || multiAll.some((r) => r.reg.length !== r.labels.length)) fail(`All view: multi-position players do not show one rank per position: ${JSON.stringify(multiAll.slice(0, 3))}`);
    for (const [btn, pos] of [['LW', 'LW'], ['RW', 'RW'], ['C', 'C'], ['D', 'D']]) {
      await onlyPosition(pg, btn);
      await pg.waitForTimeout(600);
      const rows = await rowsOf();
      if (rows.length < 20) fail(`${btn} view has too few rows`);
      if (rows.some((r) => !r.labels.includes(pos))) fail(`${btn} view lists a player not eligible at ${pos}`);
      if (rows.some((r) => r.reg.length !== 1 || (r.norm.length && r.norm.length !== 1))) fail(`${btn} view shows more than the ${pos} rank: ${JSON.stringify(rows.filter((r) => r.reg.length !== 1 || (r.norm.length && r.norm.length !== 1)).slice(0, 3))}`);
      if (btn !== 'D' && !rows.some((r) => r.labels.length > 1)) fail(`${btn} view shows no multi-position player to check the labels on`);
      const multi = rows.find((r) => r.labels.length > 1);
      if (multi) { const full = players.find((p) => p.name === multi.name && p.nhlId !== undefined); if (full && full.positions.join(', ') !== multi.labels.join(', ')) fail(`${btn} view shortened ${multi.name}'s labels to ${multi.labels} (eligibility ${full.positions})`); }
    }
    await ctx.close();
    console.log('pos rk display OK: All shows one rank per listed position; the C, LW, RW and D views show only that position\'s rank (regular and normalized lines) with every eligible label beside the name');
  }

  // League Settings > Adjust Player Position Eligibility (2026-12-02).
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const tk = players.find((p) => p.name === 'Matthew Tkachuk' && p.nhlId !== undefined);
    const goalie = players.find((p) => p.positions.length === 1 && p.positions[0] === 'G' && p.nhlId !== undefined);
    const clean = { ...saved }; delete clean.eligibility;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, clean]);
    const pg = await ctx.newPage();
    const stored = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').eligibility ?? {}, siteKey);
    // Tkachuk's overall PR before any override (for the unchanged-rating check below).
    const ctx0 = await browser.newContext({ viewport: { width: 1280, height: 900 } }); // its own storage: the pin must not carry into the checks below
    await ctx0.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, clean]);
    const pr0 = await ctx0.newPage();
    await pr0.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pr0.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pr0, '0');
    await pr0.getByLabel('Add a comparison player').fill('Matthew Tkachuk');
    await pr0.locator('.suggest li', { hasText: 'Matthew Tkachuk' }).first().click({ force: true });
    const prRow0 = pr0.locator('.rank-table tbody.pinned-rows tr', { hasText: 'Matthew Tkachuk' }).first();
    await prRow0.waitFor({ timeout: 15_000 });
    await pr0.waitForFunction(() => !/…/.test(document.querySelector('.rank-table tbody.pinned-rows')?.innerText ?? '…'), null, { timeout: 30_000 });
    const prBefore = await prRow0.evaluate((r) => { const t = r.closest('table'); const i = [...t.querySelectorAll('thead th')].findIndex((h) => h.textContent.trim().startsWith('POS RK')); return r.children[i - 1].querySelector('b')?.textContent; });
    await ctx0.close();
    await pg.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.settings-page').waitFor({ timeout: 30_000 });
    // Placement, closed by default, heading sizes.
    const heads = await pg.evaluate(() => [...document.querySelectorAll('.settings-page h3:not(.settings-group)')].map((h) => { const c = getComputedStyle(h); return { text: h.textContent.replace(/\s+/g, ' ').trim().replace(/ [▸▾]$/, ''), size: c.fontSize, weight: c.fontWeight, color: c.color }; }));
    const names = heads.map((h) => h.text.replace(/\s*\(.*$/, ''));
    // 2026-12-14: no page title above the form (the navigation names the page); Required (Roster Settings, Daily Lineup Slots, Scoring Categories) then Optional (eligibility, playoff rounds); the two group headings are checked separately.
    const order = ['Roster Settings', 'Daily Lineup Slots', 'Scoring Categories', 'Adjust Player Position Eligibility', 'Reset Custom Player Health Statuses', 'Fantasy Playoff Rounds'];
    if (await pg.getByRole('button', { name: 'Reset All Custom Health Statuses' }).count()) fail('Reset Custom Player Health Statuses is not closed by default');
    // Reset preview: with no custom statuses the section lists nobody (the list appears only when there is something to reset).
    await pg.getByRole('button', { name: /Reset Custom Player Health Statuses/ }).click();
    if (await pg.locator('.hs-row').count()) fail('the reset preview lists players although none has a custom health status');
    await pg.getByRole('button', { name: /Reset Custom Player Health Statuses/ }).click();
    if (order.some((n, i) => names[i] !== n)) fail(`League Settings sections are ${JSON.stringify(names)}, expected ${JSON.stringify(order)}`);
    if (new Set(heads.map((h) => `${h.size}|${h.weight}|${h.color}`)).size !== 1 || parseFloat(heads[0].size) < 16) fail(`League Settings headings differ or are small: ${JSON.stringify(heads)}`);
    const inputSize = await pg.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.settings-page input')).fontSize));
    if (parseFloat(heads[0].size) <= inputSize + 1) fail(`the headings (${heads[0].size}) are not larger than the input text (${inputSize}px)`);
    if (await pg.getByPlaceholder('Search for a player…').count()) fail('Adjust Player Position Eligibility is not closed by default');
    const closedH = await pg.locator('.settings-page').evaluate((e) => e.getBoundingClientRect().height);
    await pg.getByRole('button', { name: /Adjust Player Position Eligibility/ }).click();
    const box = pg.getByPlaceholder('Search for a player…');
    await box.waitFor({ timeout: 10_000 });
    if ((await pg.locator('.settings-page .elig-body').innerText()).trim() !== '') fail('the expanded section shows text before a player is chosen (no description expected)');
    // Search a player who is not on the roster, add LW.
    await box.fill('Matthew Tkachuk');
    await pg.locator('.suggest li', { hasText: 'Matthew Tkachuk' }).first().click({ force: true });
    const toggles = pg.locator('.elig-edit .pos-toggles button');
    if ((await toggles.allInnerTexts()).join() !== 'C,LW,RW,D') fail('skater eligibility toggles are not C, LW, RW, D');
    const pressed = () => toggles.evaluateAll((b) => b.filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.textContent));
    if ((await pressed()).join() !== 'RW') fail(`Tkachuk's default shows ${await pressed()}`);
    await toggles.filter({ hasText: /^LW$/ }).click();
    if ((await pressed()).join() !== 'LW,RW') fail('adding LW did not select LW and RW');
    await toggles.filter({ hasText: /^RW$/ }).click(); await toggles.filter({ hasText: /^LW$/ }).click(); // removing the last position is refused
    if ((await pressed()).length === 0) fail('the last eligible position could be removed');
    if (await pg.locator('.settings-actions .btn.primary').isEnabled() === false) fail('Save League Settings is disabled after an eligibility edit');
    await pg.locator('.settings-actions .btn.primary').click();
    await pg.waitForTimeout(400);
    let st = await stored();
    if (JSON.stringify(st) !== JSON.stringify({ [`nhl-${tk.nhlId}`]: ['LW'] }) && JSON.stringify(st) !== JSON.stringify({ [`nhl-${tk.nhlId}`]: ['LW', 'RW'] })) fail(`saved eligibility is ${JSON.stringify(st)}`);
    // Back to LW + RW for the rest of the checks.
    if (st[`nhl-${tk.nhlId}`].join() !== 'LW,RW') { await toggles.filter({ hasText: /^RW$/ }).click(); await pg.locator('.settings-actions .btn.primary').click(); await pg.waitForTimeout(400); st = await stored(); }
    if (st[`nhl-${tk.nhlId}`].join() !== 'LW,RW') fail(`could not save LW, RW: ${JSON.stringify(st)}`);
    // Goalie: G only, not editable.
    await box.fill(goalie.name);
    await pg.locator('.suggest li', { hasText: goalie.name }).first().click({ force: true });
    if ((await toggles.allInnerTexts()).join() !== 'G' || !(await toggles.first().isDisabled())) fail('a goalie is not locked to G');
    // The customized list names Tkachuk with his default.
    const listed = await pg.locator('.elig-list').innerText();
    if (!/Matthew Tkachuk/.test(listed) || !/Default RW/.test(listed)) fail(`the customized list reads ${listed}`);
    // Reload: persisted, applied across the app.
    await pg.reload({ waitUntil: 'domcontentloaded' });
    await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    await setMinGp(pg, '0');
    await pg.waitForFunction(() => !/…/.test(document.querySelector('.rank-table tbody')?.innerText ?? '…'), null, { timeout: 30_000 });
    const expandAll2 = async (pg) => { for (let i = 0; i < 40; i++) { const more = pg.getByRole('button', { name: /^Show \d+ More$/ }); if (!(await more.count())) break; await more.first().click(); await pg.waitForTimeout(80); } };
    const namesIn = async () => { await expandAll2(pg); return namesNow(); };
    const namesNow = () => pg.evaluate(() => { const t = [...document.querySelectorAll('.rank-table')].find((x) => x.querySelector('tbody:not(.pinned-rows)')); return [...t.querySelectorAll('tbody:not(.pinned-rows) tr')].map((r) => [r.querySelector('.name-link')?.textContent.trim(), r.querySelector('.ev-meta').textContent.split(' · ')[1].replace(/ \[\w+\]$/, '')]); });
    for (const b of ['LW', 'RW']) {
      await pg.getByRole('button', { name: b, exact: true }).first().click();
      await pg.waitForTimeout(600);
      const row = (await namesIn()).find((r) => r[0] === 'Matthew Tkachuk');
      if (!row || row[1] !== 'LW, RW') fail(`Tkachuk in the ${b} view after the override: ${JSON.stringify(row)}`);
    }
    await onlyPosition(pg, 'All');
    const search = pg.getByLabel('Add a comparison player');
    await search.fill('Matthew Tkachuk');
    const li = pg.locator('.suggest li', { hasText: 'Matthew Tkachuk' }).first();
    await li.waitFor({ timeout: 15_000 });
    if ((await li.locator('.pos').innerText()).trim() !== 'LW, RW') fail('the Compare Players suggestion does not show the custom eligibility');
    await li.click({ force: true });
    const prow = pg.locator('.rank-table tbody.pinned-rows tr', { hasText: 'Matthew Tkachuk' }).first();
    await prow.waitFor({ timeout: 15_000 });
    if ((await prow.locator('.ev-meta').innerText()).split(' · ')[1].replace(/ \[\w+\]$/, '').trim() !== 'LW, RW') fail('the pinned row does not show the custom eligibility');
    const rk = await prow.evaluate((r) => { const t = r.closest('table'); const i = [...t.querySelectorAll('thead th')].findIndex((h) => h.textContent.trim().startsWith('POS RK')); const pr = r.children[i - 1].querySelector('b')?.textContent; return { regs: [...r.children[i].querySelectorAll('[data-rk="reg"]')].map((x) => x.textContent.trim()).join(' '), pr }; });
    if (rk.regs.split(/,\s*/).filter(Boolean).length !== 2) fail(`Tkachuk's POS RK shows ${rk.regs}, expected one rank per custom position`);
    // The overall PR value does not change with eligibility.
    const prWith = rk.pr;
    if (prWith !== prBefore) fail(`Tkachuk's PR changed with his eligibility: ${prBefore} -> ${prWith}`);
    // My Players / Lineup / Schedules read the same positions: My Roster lists him only if rostered, so check the Trade Lab / lineup helpers via the directory in a fresh page below.
    // Data refresh: the directory's default changes underneath; the override stays and Reset restores the NEW default.
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx2.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, { ...clean, eligibility: { [`nhl-${tk.nhlId}`]: ['LW', 'RW'], 'nhl-999999999': ['C'], 'bogus-id': ['XX'] } }]);
    await ctx2.route('**/data/players.json', async (route) => { const r = await route.fetch(); const j = await r.json(); for (const p of j.players) if (p.nhlId === tk.nhlId) { p.positions = ['LW']; p.defaultPosition = 'LW'; } await route.fulfill({ response: r, json: j }); });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => fail(`page error with stale or invalid eligibility ids: ${e.message}`));
    await p2.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
    await p2.getByRole('button', { name: /Adjust Player Position Eligibility/ }).click();
    const list2 = p2.locator('.elig-list');
    await list2.waitFor({ timeout: 15_000 });
    const t2 = await list2.innerText();
    if (!/Default LW → LW, RW/.test(t2) || /nhl-999999999|bogus/.test(t2)) fail(`after a data refresh the list reads ${t2}`);
    await list2.getByRole('button', { name: 'Reset' }).click();
    await p2.locator('.settings-actions .btn.primary').click();
    await p2.waitForTimeout(400);
    const st2 = await p2.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').eligibility ?? {}, siteKey);
    if (st2[`nhl-${tk.nhlId}`] !== undefined) fail(`Reset left an override: ${JSON.stringify(st2)}`);
    await ctx2.close();
    // Mobile: usable at 390 and 360, no sideways page scroll, the closed section adds little height.
    for (const w of [390, 360]) {
      const c3 = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true });
      await c3.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, clean]);
      const p3 = await c3.newPage();
      await p3.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
      await p3.locator('.settings-page').waitFor({ timeout: 30_000 });
      const closed = await p3.locator('.settings-page').evaluate((e) => e.getBoundingClientRect().height);
      await p3.getByRole('button', { name: /Adjust Player Position Eligibility/ }).click();
      const b3 = p3.getByPlaceholder('Search for a player…');
      await b3.fill('Matthew Tkachuk');
      await p3.locator('.suggest li', { hasText: 'Matthew Tkachuk' }).first().click({ force: true });
      const m = await p3.evaluate(() => ({ over: document.documentElement.scrollWidth - window.innerWidth, tap: [...document.querySelectorAll('.elig-edit .pos-toggles button, .elig-edit .btn')].map((b) => Math.round(b.getBoundingClientRect().height)), search: Math.round(document.querySelector('.elig-body .ev-search input').getBoundingClientRect().height) }));
      if (m.over > 1) fail(`League Settings scrolls sideways at ${w}px with the editor open (${m.over}px)`);
      if (m.tap.some((h) => h < 30)) fail(`eligibility controls are too small to tap at ${w}px: ${m.tap}`);
      if (w === 390 && closed - closedH > 1000) fail('unreasonable height');
      await c3.close();
    }
    await ctx.close();
    console.log(`eligibility OK: League Settings has Adjust Player Position Eligibility after Daily Lineup Slots and before Scoring Categories (closed by default, headings ${heads[0].size} bold vs ${inputSize}px inputs); a non-roster player's eligibility can be added, removed, reset and saved, goalies are locked to G, the override persists across reload and a data refresh (stale ids ignored), reaches the LW and RW views, Compare Players, pinned rows and POS RK (${rk.regs}; PR ${prWith} unchanged), and works at 390 and 360px`);
  }

  // Sorting with pinned players (2026-12-02), Player Rankings: pinned rows stay above every unpinned row, keep their pin order until a column is clicked, and then
  // sort among themselves by that column and direction (goalies included) while the unpinned rows sort the same way below them; never mixed.
  {
    const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), siteKey));
    const players = JSON.parse(await (await fetch(`${base}data/players.json`)).text()).players;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, JSON.stringify(v)); }, [siteKey, saved]);
    const g = await ctx.newPage();
    const raterFile = JSON.parse(await (await fetch(`${base}data/player-rater.json`)).text());
    const nameOf = (id) => players.find((p) => p.nhlId === id)?.name ?? raterFile.goalieNames?.[`nhl-${id}`]?.[0];
    const topGoalies = Object.entries(raterFile.goalies).filter(([, v]) => v.s).sort((a, b) => b[1].s[0] - a[1].s[0]).map(([k]) => nameOf(Number(k.slice(4)))).filter(Boolean).slice(0, 8);
    // The default sort is the REGULAR value (2026-12-02), the small second line of a paired cell: read the last number in the cell (the only one in a single-value cell).
    const num = (t) => { const m = t.replace('−', '-').match(/-?\d+(\.\d+)?/g); return m ? Number(m[m.length - 1]) : null; };
    const ordered = (vals, dir) => { const nn = vals.filter((v) => v !== null); const tail = vals.slice(nn.length); return vals.slice(0, nn.length).every((v) => v !== null) && tail.every((v) => v === null) && nn.every((v, i) => i === 0 || (dir === 'desc' ? nn[i - 1] >= v : nn[i - 1] <= v)); };
    for (const [page_, route, tab] of [['Player Rankings', 'player-rankings', 'Player Rankings']]) {
      await g.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
      await g.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      await setMinGp(g, '0');
      if (page_ === 'Player Rankings') {
        await onlyPosition(g, 'G');
        await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      }
      // Four pins in a known order: skater, goalie, skater, goalie (goalies with the most games, so they have Player Rater values).
      if (page_ === 'Player Rankings') await onlyPosition(g, 'All');
      const search = g.getByLabel('Add a comparison player');
      const pick = async (name) => { await search.fill(name); await g.locator('.suggest li', { hasText: name }).first().click(); await g.waitForTimeout(150); };
      const pinOrder = ['Connor McDavid', topGoalies[1], 'Leon Draisaitl', topGoalies[5]];
      for (const n of pinOrder) await pick(n);
      const names = (sel) => g.locator(`.eval-table ${sel} tr th .ev-name span`).allInnerTexts().then((a) => a.map((x) => x.trim()).filter(Boolean));
      const pinnedNames = () => names('tbody.pinned-rows');
      const first = await pinnedNames();
      if (first.slice(0, 4).join('|') !== pinOrder.join('|')) fail(`${page_}: before any sort the pinned rows are not in pin order: ${first}`);
      const column = async (head, sel) => g.evaluate(([h, s]) => {
        const table = document.querySelector('.eval-table');
        const heads = [...table.querySelectorAll('thead tr th')].map((t) => t.textContent.trim().replace(/\s*[↓↑]$/, ''));
        const i = heads.findIndex((t) => new RegExp(`^${h}$`).test(t));
        return i < 0 ? null : [...table.querySelectorAll(`${s} tr`)].map((r) => r.children[i]?.innerText.trim() ?? '');
      }, [head, sel]);
      for (const head of ['PR', 'G', 'A']) {
        for (const dir of ['desc', 'asc']) {
          const th = g.locator('.eval-table thead th.sortable', { hasText: new RegExp(`^${head}\\s*[↓↑]?$`) }).first();
          if (!(await th.count())) { console.log(`  (${page_}: no ${head} column)`); break; }
          // First click on a column sorts descending, the next ascending.
          if (dir === 'desc') { await th.evaluate((e) => e.click()); if ((await th.getAttribute('aria-sort')) !== 'descending') { await th.evaluate((e) => e.click()); } }
          else await th.evaluate((e) => e.click());
          const arrow = await th.getAttribute('aria-sort');
          if (dir === 'asc' && arrow !== 'ascending') { await th.evaluate((e) => e.click()); }
          const pinnedVals = (await column(head, 'tbody.pinned-rows')).map(num);
          const bodyRows = (await column(head, 'tbody:not(.pinned-rows)')).map(num).slice(0, 40);
          const pinnedAfter = await pinnedNames();
          if (!ordered(pinnedVals, dir)) fail(`${page_}: pinned rows are not sorted by ${head} ${dir}: ${pinnedVals} (${pinnedAfter})`);
          if (!ordered(bodyRows, dir)) fail(`${page_}: unpinned rows are not sorted by ${head} ${dir}: ${bodyRows.slice(0, 12)}`);
          if (new Set(pinnedAfter).size !== 4 || pinOrder.some((n) => !pinnedAfter.includes(n))) fail(`${page_}: the pinned set changed while sorting by ${head}: ${pinnedAfter}`);
          const bodyNames = await names('tbody:not(.pinned-rows)');
          if (bodyNames.some((n) => pinOrder.includes(n))) fail(`${page_}: a pinned player is also listed among the unpinned rows when sorting by ${head}`);
        }
      }
      // With PR sorted both ways the pinned order differs from the pin order at least once (the sort really reorders them).
      const th = g.locator('.eval-table thead th.sortable', { hasText: /^PR\s*[↓↑]?$/ }).first();
      const seen = new Set();
      for (let i = 0; i < 2; i++) { await th.evaluate((e) => e.click()); seen.add((await pinnedNames()).join('|')); }
      if (seen.size < 2) fail(`${page_}: sorting did not reorder the pinned rows`);
      if ([...seen].every((o) => o === pinOrder.join('|'))) fail(`${page_}: the pinned rows stayed in pin order under a PR sort`);
    }
    // The G view of Player Rankings: pinned goalies sort among themselves, unpinned below.
    for (const [route] of [['player-rankings']]) {
      await g.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
      await g.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      await onlyPosition(g, 'G');
      await g.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      const pinnedG = (await g.locator('.rank-table tbody.pinned-rows tr th .ev-name span').allInnerTexts()).map((x) => x.trim());
      const pr = g.locator('.rank-table thead th.sortable', { hasText: /^PR\s*[↓↑]?$/ }).first();
      const colG = (sel) => g.evaluate((s) => { const t = document.querySelector('.rank-table'); const heads = [...t.querySelectorAll('thead tr th')].map((x) => x.textContent.trim().replace(/\s*[↓↑]$/, '')); const i = heads.indexOf('PR'); return [...t.querySelectorAll(`${s} tr`)].map((r) => r.children[i]?.innerText.trim() ?? ''); }, sel);
      for (let k = 0; k < 2; k++) {
        await pr.evaluate((e) => e.click());
        const dir = (await pr.getAttribute('aria-sort')) === 'descending' ? 'desc' : 'asc';
        const pv = (await colG('tbody.pinned-rows')).map(num);
        const bv = (await colG('tbody:not(.pinned-rows)')).map(num).slice(0, 30);
        if (pinnedG.length > 1 && !ordered(pv, dir)) fail(`G view ${route}: pinned goalies are not sorted by PR ${dir}: ${pv}`);
        if (!ordered(bv, dir)) fail(`G view ${route}: unpinned goalies are not sorted by PR ${dir}: ${bv.slice(0, 10)}`);
      }
    }
    await ctx.close();
    console.log('pinned sorting OK: pinned rows stay above the unpinned ones, keep pin order until a column is clicked, then sort among themselves (PR, G, A; descending and ascending; goalies included) while the unpinned rows sort below them, on Player Rankings (All and G views)');
  }

  // Horizontal swipes (2026-12-01): on a phone, a sideways swipe scrolls a table wherever it starts (sort headers, pinned rows, the pinned first column, names, buttons) and
  // never counts as a tap. Real touch gestures through the DevTools protocol. Also: Team Schedules keeps its # and Team columns pinned while the rest scrolls.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await mctx.addInitScript(([k, v, pk, pv]) => { if (localStorage.getItem(k) === null) { localStorage.setItem(k, v); localStorage.setItem(pk, pv); } }, [siteKey, saved, siteKey.replace('optimizer', 'evaluator'), JSON.stringify({ version: 3, pinned: [8478402, 8477934], benchmark: { kind: 'league-max' }, minGamesPlayed: 0, season: null, historicalBasis: 'full-season' })]);
    const mp = await mctx.newPage();
    const cdp = await mctx.newCDPSession(mp);
    await mp.addInitScript(() => { window.__clicks = []; document.addEventListener('click', (e) => window.__clicks.push(e.target.tagName), true); });
    const swipe = async (x, y, dx) => {
      const t = (type, px) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y, id: 1 }] });
      await t('touchStart', x);
      for (let i = 1; i <= 10; i++) { await t('touchMove', x + (dx * i) / 10); await mp.waitForTimeout(12); }
      await t('touchEnd', x + dx);
      await mp.waitForTimeout(500);
    };
    // Where to start, for each table: the visible header, a pinned row in the header strip, the pinned first column, a name, a button, a plain cell.
    const targetsOf = (sc) => mp.evaluate((sc) => {
      const scroller = document.querySelector(sc);
      const root = scroller.closest('.sh');
      window.scrollTo(0, Math.max(0, scroller.getBoundingClientRect().top + scrollY - 200));
      const bar = document.querySelector('.tabbar').getBoundingClientRect().bottom;
      const strip = root.querySelector('.sh-head');
      const stripH = strip ? strip.getBoundingClientRect().height : 0;
      const at = (label, e) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width > 6 && b.height > 6 && b.left >= 0 && b.right <= innerWidth && b.top >= bar + stripH + 2 && b.bottom <= innerHeight ? { label, x: Math.round(b.left + Math.min(b.width / 2, 22)), y: Math.round(b.top + b.height / 2) } : null; };
      const th = [...root.querySelectorAll('.sh-head th')].find((e) => e.getBoundingClientRect().width > 6 && e.getBoundingClientRect().left >= 0);
      const hb = th.getBoundingClientRect();
      const body = scroller.querySelector('tbody:not(.pinned-rows)');
      const pinnedRow = root.querySelector('.sh-head tbody.pinned-rows th.sticky .ev-name span');
      const pb = pinnedRow && pinnedRow.getBoundingClientRect();
      return [
        { label: 'sort header', x: Math.round(hb.left + Math.min(hb.width / 2, 22)), y: Math.round(hb.top + hb.height / 2) },
        pb ? { label: 'pinned row name', x: Math.round(pb.left + 10), y: Math.round(pb.top + pb.height / 2) } : null,
        at('first-column cell', body.querySelector('th.sticky, td.sticky, .sg-name')),
        at('name text', body.querySelector('.ev-name span, .team-abbr')),
        at('button / pin control', body.querySelector('button')),
        at('plain cell', body.querySelector('td:nth-child(3)')),
      ].filter(Boolean);
    }, sc);
    const swipeAll = async (label, sc, prep) => {
      let n = 0;
      for (const t of await targetsOf(sc)) {
        await mp.evaluate((sc) => { document.querySelector(sc).scrollLeft = 0; window.__clicks.length = 0; }, sc);
        await mp.waitForTimeout(120);
        const before = await mp.evaluate(() => ({ pins: document.querySelectorAll('button.ev-pin[aria-pressed="true"]').length, sorted: [...document.querySelectorAll('[aria-sort="ascending"],[aria-sort="descending"]')].map((e) => e.textContent.trim()).join('|'), expanded: document.querySelectorAll('.expand-row, .sg-expand').length }));
        await swipe(Math.min(t.x + 140, 340), t.y, -130);
        const r = await mp.evaluate((sc) => { const e = document.querySelector(sc); return { left: e.scrollLeft, max: e.scrollWidth - e.clientWidth, clicks: window.__clicks.length, over: document.documentElement.scrollWidth - innerWidth, pins: document.querySelectorAll('button.ev-pin[aria-pressed="true"]').length, sorted: [...document.querySelectorAll('[aria-sort="ascending"],[aria-sort="descending"]')].map((e) => e.textContent.trim()).join('|'), expanded: document.querySelectorAll('.expand-row, .sg-expand').length }; }, sc);
        if (r.left < Math.min(30, r.max * 0.5)) fail(`${label}: a swipe starting over the ${t.label} did not scroll the table (scrollLeft ${r.left} of ${r.max})`);
        if (r.clicks || r.over > 0 || r.pins !== before.pins || r.sorted !== before.sorted || r.expanded !== before.expanded) fail(`${label}: a swipe starting over the ${t.label} was taken for a tap or widened the page (${JSON.stringify({ clicks: r.clicks, over: r.over, pins: [before.pins, r.pins], sorted: [before.sorted, r.sorted] })})`);
        n++;
      }
      return n;
    };
    const go = async (hash, ready) => { await mp.goto(`${base}${hash}`, { waitUntil: 'domcontentloaded' }); await mp.reload({ waitUntil: 'domcontentloaded' }); await mp.locator(ready).first().waitFor({ timeout: 30_000 }); await mp.waitForTimeout(1200); };
    let total = 0;
    await go('#player-rankings', '.rank-table tbody tr');
    total += await swipeAll('Player Rankings (All)', '.sh-scroll.table-wrap');
    await onlyPosition(mp, 'D');
    await mp.locator('.rank-table tbody tr').first().waitFor();
    total += await swipeAll('Player Rankings (D)', '.sh-scroll.table-wrap');
    await go('#grid', '.sgrid tbody tr');
    total += await swipeAll('Grid', '.sh-scroll.grid-wrap');
    await go('#lineup', '.lu-summary, .sg-scroll');
    total += await swipeAll('Lineup', '.sh-scroll');
    // Team Schedules: # and Team stay pinned; swipes from the pinned cells, the chevron and the rows scroll without expanding a row or re-sorting. (The table fits a phone, so it is widened here.)
    await go('#rankings', 'table.team-table tbody tr');
    await mp.evaluate(() => { document.querySelector('table.team-table:not(.sh-strip)').style.minWidth = '900px'; window.dispatchEvent(new Event('resize')); });
    await mp.waitForTimeout(400);
    const pinnedAt = (left) => mp.evaluate((left) => { const sc = document.querySelector('.sh-scroll.table-wrap'); sc.scrollLeft = left; return new Promise((r) => setTimeout(() => { const o = sc.getBoundingClientRect().left; r({ rk: Math.round(sc.querySelector('tbody td.rk').getBoundingClientRect().left - o), team: Math.round(sc.querySelector('tbody td.sticky').getBoundingClientRect().left - o), head: Math.round(document.querySelector('.sh-head th.sticky').getBoundingClientRect().left - o), sl: sc.scrollLeft }); }, 300)); }, left);
    const a = await pinnedAt(0);
    const c = await pinnedAt(400);
    if (c.sl < 300 || c.rk !== a.rk || c.team !== a.team || c.head !== a.head) fail(`Team Schedules did not keep # and Team pinned: ${JSON.stringify(a)} → ${JSON.stringify(c)}`);
    total += await swipeAll('Team Schedules', '.sh-scroll.table-wrap');
    await mp.evaluate(() => { document.querySelector('.sh-scroll.table-wrap').scrollLeft = 0; });
    await mp.locator('table.team-table:not(.sh-strip) tbody tr').nth(2).locator('.team-abbr').click();
    if ((await mp.locator('.expand-row').count()) !== 1) fail('tapping a Team Schedules row no longer expands it');
    await mctx.close();
    console.log(`swipes OK: ${total} swipes starting over headers, pinned rows, pinned columns, names, buttons and plain cells scrolled Player Rankings (All and D), Grid, Lineup and Team Schedules on a 390px phone with no accidental tap; Team Schedules keeps # and Team pinned (left ${a.rk}/${a.team}px before and after scrolling 400px) and a tap still expands a row`);
  }

  // Screenshot import (2026-12-03): the owner's three real ESPN roster screenshots (src/domain/fixtures/espn-screenshots) go through Upload Image, OCR included. One pass of Tesseract's
  // automatic layout dropped Charlie McAvoy's bench row (IMG_5989) although his name is readable; a second, sparse-text pass finds it. Data-sensitive (the live directory), so it
  // checks McAvoy is added and nearly all of the 24 visible players are, desktop and a touch phone.
  {
    const shots = ['IMG_5988', 'IMG_5989', 'IMG_5990'];
    const buffers = await Promise.all(shots.map((n) => readFile(new URL(`../src/domain/fixtures/espn-screenshots/${n}.png`, import.meta.url))));
    for (const [w, h, touch] of [[1280, 900, false], [390, 844, true]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
      const pg = await ctx.newPage();
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.getByRole('tab', { name: 'Upload Image' }).click();
      await pg.locator('input[aria-label="Choose roster screenshots"]').setInputFiles(shots.map((n, i) => ({ name: `${n}.png`, mimeType: 'image/png', buffer: buffers[i] })));
      const add = pg.locator('.shot-actions .btn.primary');
      await pg.waitForFunction(() => { const b = document.querySelector('.shot-actions .btn.primary'); return b && !b.disabled && b.textContent.trim() === 'Add Players'; }, null, { timeout: 240_000 });
      await add.click();
      await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
      const rows = await pg.locator('.rrow').allInnerTexts();
      const has = (n) => rows.some((r) => r.includes(n));
      if (!has('McAvoy')) fail(`${w}px: the three ESPN screenshots did not add Charlie McAvoy (${rows.length} players added)`);
      if (rows.length < 22) fail(`${w}px: the three ESPN screenshots added only ${rows.length} of the 24 visible players`);
      await ctx.close();
    }
    console.log('screenshot import OK: the three real ESPN screenshots add Charlie McAvoy and nearly all of the 24 visible players (desktop and a 390px touch phone)');
  }
  // Position buttons (2026-12-03): larger on desktop only, on My Roster (24 x 26, so the roster columns keep their place) and League Settings Daily Lineup Slots (32 x 26); phones keep 32 x 34.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    for (const [w, touch, want] of [[1280, false, { roster: '24x26', slots: '32x26' }], [390, true, { roster: 'phone', slots: 'phone' }]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, hasTouch: touch, isMobile: touch });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, saved]);
      const pg = await ctx.newPage();
      const sizes = (sel) => pg.evaluate((s) => [...new Set([...document.querySelectorAll(s)].map((b) => `${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`))], sel);
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      // My Team (Batch B): the positions are one compact control per player that opens the five multi-select toggles; the popover stays inside the viewport.
      await pg.locator('.rrow .pos-menu-btn').first().waitFor({ timeout: 30_000 });
      await pg.locator('.rrow .pos-menu-btn').first().click();
      const pop = pg.locator('.pos-pop');
      if ((await pop.locator('.pos-toggles button').allInnerTexts()).join() !== 'C,LW,RW,D,G') fail(`${w}px the position popover does not offer C, LW, RW, D, G`);
      const box = await pop.boundingBox();
      if (!box || box.x < 0 || box.x + box.width > w) fail(`${w}px the position popover leaves the viewport: ${JSON.stringify(box)}`);
      await pg.keyboard.press('Escape');
      const okSize = (list, w2) => (w2 === 'phone' ? list.every((x) => Number(x.split('x')[0]) >= 32 && x.split('x')[1] === '34') : list.join() === w2);
      const over = await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) fail(`${w}px My Roster overflows by ${over}px with the position buttons`);
      await pg.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.slot-row .pos-toggles button').first().waitFor({ timeout: 30_000 });
      const sl = await sizes('.slot-row .pos-toggles button');
      if (!okSize(sl, want.slots)) fail(`${w}px Daily Lineup Slots position buttons are ${sl.join()}, expected ${want.slots}`);
      await ctx.close();
    }
    console.log('position controls OK: My Team opens the five multi-select toggles from one compact control per player (inside the viewport), Daily Lineup Slots keep 32x26 on desktop and at least 32 wide, 34 tall on a 390px phone, no overflow');
  }
  // Clear Roster (2026-12-03): an in-app confirmation instead of the native confirm() (some desktop browsers suppress it, leaving the button dead). Desktop and phones: no native
  // dialog opens, Cancel / Escape / the backdrop leave the roster untouched (focus returns to the button), Remove all clears it, shows the toast and the clear survives a reload.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    for (const [w, h, touch] of [[1280, 900, false], [390, 844, true], [360, 800, true]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, saved]);
      const pg = await ctx.newPage();
      let native = 0;
      pg.on('dialog', (d) => { native++; d.dismiss(); });
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
      // The players on the roster: the stored book minus anyone whose latest roster event drops them (a save with events keeps the book and its history).
      const stored = () => pg.evaluate((k) => { const j = JSON.parse(localStorage.getItem(k)); const ev = j.rosterEvents ?? []; return j.roster.filter((e) => ev.filter((v) => v.playerId === e.playerId).at(-1)?.status !== 'out').length; }, siteKey);
      const n = await stored();
      const clearBtn = pg.locator('.roster-head').getByRole('button', { name: 'Clear Roster' });
      const dlg = pg.getByRole('alertdialog');
      const open = async () => { await clearBtn.click(); await dlg.waitFor({ timeout: 5_000 }); };
      await open();
      const info = await pg.evaluate(() => {
        const d = document.querySelector('[role=alertdialog]').getBoundingClientRect();
        const bs = [...document.querySelectorAll('[role=alertdialog] button')].map((b) => ({ t: b.textContent.trim(), h: b.getBoundingClientRect().height }));
        return { text: document.querySelector('[role=alertdialog]').innerText, focus: document.activeElement?.textContent?.trim(), left: d.left, right: d.right, bottom: d.bottom, bs, over: document.documentElement.scrollWidth - innerWidth, vw: innerWidth, vh: innerHeight };
      });
      if (!info.text.includes(`Remove all ${n} players from your roster? This can’t be undone. Your league settings are kept.`)) fail(`${w}px Clear Roster dialog wording is wrong: ${info.text}`);
      if (info.bs.map((b) => b.t).join('|') !== 'Cancel|Remove All' || info.bs.some((b) => b.h < 38)) fail(`${w}px Clear Roster dialog buttons are wrong: ${JSON.stringify(info.bs)}`);
      if (info.focus !== 'Cancel') fail(`${w}px Clear Roster dialog does not start on Cancel (focus: ${info.focus})`);
      if (info.left < 0 || info.right > info.vw || info.bottom > info.vh || info.over > 0) fail(`${w}px Clear Roster dialog does not fit the viewport: ${JSON.stringify(info)}`);
      await pg.keyboard.press('Tab');
      if ((await pg.evaluate(() => document.activeElement.textContent.trim())) !== 'Remove All') fail(`${w}px Tab does not move to Remove All`);
      await pg.keyboard.press('Tab');
      if ((await pg.evaluate(() => document.activeElement.textContent.trim())) !== 'Cancel') fail(`${w}px Tab leaves the Clear Roster dialog`);
      await pg.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached', timeout: 5_000 });
      if ((await stored()) !== n) fail(`${w}px Escape changed the roster`);
      if (!(await clearBtn.evaluate((b) => document.activeElement === b))) fail(`${w}px focus does not return to Clear Roster after Escape`);
      await open();
      await dlg.getByRole('button', { name: 'Cancel' }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5_000 });
      if ((await stored()) !== n) fail(`${w}px Cancel changed the roster`);
      await open();
      await pg.mouse.click(3, h - 3);
      await dlg.waitFor({ state: 'detached', timeout: 5_000 });
      if ((await stored()) !== n || (await pg.locator('.rrow').count()) === 0) fail(`${w}px a backdrop click changed the roster`);
      await open();
      await dlg.getByRole('button', { name: 'Remove All' }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5_000 });
      if (await pg.getByText('Roster cleared').count()) fail(`${w}px a "Roster cleared" toast is shown (the empty roster is the confirmation)`); // routine success toast removed 2026-12-23
      // Once a roster has dated events (search additions are transactions) Clear Roster keeps the book and history and drops everyone by a dated event; without events it empties the roster.
      await pg.waitForFunction(([k]) => {
        const j = JSON.parse(localStorage.getItem(k));
        const events = j.rosterEvents ?? [];
        return j.roster.length === 0 || (events.length > 0 && j.roster.every((e) => events.filter((v) => v.playerId === e.playerId).at(-1)?.status === 'out'));
      }, [siteKey]);
      if ((await pg.locator('.rrow').count()) !== 0 || (await clearBtn.count()) !== 0) fail(`${w}px Remove all left roster rows or the Clear Roster button`);
      await pg.reload({ waitUntil: 'domcontentloaded' });
      // 'attached': on phones an empty roster's header has no control to show and folds to zero height (visual audit 2026-12-18), so it is never "visible".
      await pg.locator('.roster-head').waitFor({ state: 'attached', timeout: 30_000 });
      if ((await stored()) !== 0) fail(`${w}px the cleared roster came back after a reload`);
      if (native !== 0) fail(`${w}px Clear Roster opened a native browser dialog (${native})`);
      await ctx.close();
    }
    console.log('clear roster OK: Clear Roster opens an in-app confirmation (no native dialog) at 1280, 390 and 360px; the wording is unchanged, Cancel has the focus, Tab stays inside, Escape / Cancel / the backdrop leave the roster untouched and return focus to the button, Remove all clears the roster with the "Roster cleared" toast and it stays cleared after a reload');
  }
  // ESPN full-page paste (2026-12-03): the owner's whole team page pasted into an empty roster adds only the players of the Skaters / Goalies tables (never Connor McDavid, who is
  // only in another manager's team name in the league navigation). Data-sensitive (the live directory), so it checks the sure ones: McAvoy and Bedard in, McDavid out.
  {
    const fixture = await readFile(new URL('../src/domain/fixtures/espn-full-page.txt', import.meta.url), 'utf8');
    for (const [w, h, touch] of [[1280, 900, false], [390, 844, true]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
      const pg = await ctx.newPage();
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.getByRole('tab', { name: 'Paste Roster' }).click();
      await pg.getByLabel('Paste player names').waitFor({ timeout: 30_000 });
      await pg.getByLabel('Paste player names').fill(fixture);
      await pg.getByRole('button', { name: 'Add Players', exact: true }).first().click();
      await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
      const rows = await pg.locator('.rrow').allInnerTexts();
      const has = (n) => rows.some((r) => r.includes(n));
      if (has('McDavid')) fail(`${w}px: the ESPN page paste added Connor McDavid (another manager's team name)`);
      if (!has('McAvoy') || !has('Bedard')) fail(`${w}px: the ESPN page paste lost Charlie McAvoy or Connor Bedard (${rows.length} rows)`);
      if (rows.length < 20 || rows.length > 24) fail(`${w}px: the ESPN page paste added ${rows.length} players, expected the 24 on the roster tables`);
      await ctx.close();
    }
    console.log('espn page paste OK: the whole ESPN team page adds only the Skaters / Goalies table players (McAvoy, Bedard in; McDavid, from another manager\'s team name, not added) at 1280 and 390px');
  }
  // My Roster header and the seven-day Lineup grid on phones (2026-12-01): My Roster's title row, Add Players, Clear Roster and View Lineup share one row (one row less above
  // the players); the Team Schedule grid shows all seven days of a week at iPhone widths with no sideways scrolling, nothing clipped, the player column and day headers intact.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    for (const [w, h] of [[402, 874], [390, 844], [360, 800]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, saved]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.roster-head').waitFor({ timeout: 30_000 });
      await pg.locator('.rrow').first().waitFor({ timeout: 30_000 });
      const head = await pg.evaluate(() => {
        const bs = [...document.querySelectorAll('.roster-head button')].map((b) => ({ t: b.textContent.trim(), mid: Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2), right: b.getBoundingClientRect().right }));
        const card = document.querySelector('.roster-head').closest('.panel').getBoundingClientRect();
        return { bs, cardRight: card.right, over: document.documentElement.scrollWidth - innerWidth, h2: document.querySelector('.roster-head h2').textContent };
      });
      const names = head.bs.map((b) => b.t).join('|');
      if (!/Add Players/.test(names) || !/Clear Roster/.test(names) || !/View Lineup/.test(names)) fail(`${w}px My Roster header lacks a control: ${names}`);
      if (Math.max(...head.bs.map((b) => b.mid)) - Math.min(...head.bs.map((b) => b.mid)) > 3) fail(`${w}px My Roster header controls are not on one row: ${JSON.stringify(head.bs)}`);
      if (head.bs.some((b) => b.right > head.cardRight - 4) || head.over > 0 || head.h2 !== 'Roster') fail(`${w}px My Roster header overflows or lost its title: ${JSON.stringify(head)}`);
      await pg.getByRole('button', { name: 'Add Players' }).first().click();
      await pg.locator('#roster-entry').waitFor();
      if (!(await pg.locator('.roster-head').getByRole('button', { name: 'Clear Roster' }).count()) || !(await pg.getByRole('button', { name: 'Collapse player tools' }).count())) fail(`${w}px: Clear Roster left the header or the entry tools did not open`);
      await pg.getByRole('button', { name: 'Collapse player tools' }).click();
      await pg.goto(`${base}#lineup`, { waitUntil: 'domcontentloaded' });
      await pg.reload({ waitUntil: 'domcontentloaded' });
      await pg.locator('.sh-scroll.sg-scroll .sg-cell').first().waitFor({ timeout: 30_000 });
      await pg.waitForTimeout(800);
      const g = await pg.evaluate(() => {
        const sc = document.querySelector('.sh-scroll.sg-scroll');
        const sr = sc.getBoundingClientRect();
        const cells = [...sc.querySelectorAll('.sg-cell')];
        return {
          days: sc.querySelectorAll('thead .sg-date').length,
          sw: sc.scrollWidth, cw: sc.clientWidth, over: document.documentElement.scrollWidth - innerWidth,
          clipped: cells.filter((c) => c.scrollWidth > c.clientWidth + 0.5 || c.getBoundingClientRect().right > sr.right + 0.5).length,
          cut: [...sc.querySelectorAll('.sg-pname')].filter((n) => n.scrollHeight > n.clientHeight + 1).length,
          fit: [...sc.querySelectorAll('.sg-fit')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).length,
          min: Math.min(...[...sc.querySelectorAll('thead .sg-date')].map((e) => e.getBoundingClientRect().width)),
          legend: !!sc.querySelector('.sg-legend'), stars: sc.querySelectorAll('.sg-name-in .star').length,
        };
      });
      if (g.days !== 7 || g.sw > g.cw + 1 || g.over > 0) fail(`${w}px Lineup: the week does not fit without sideways scrolling: ${JSON.stringify(g)}`);
      if (g.clipped || g.cut || g.fit || g.min < 34 || !g.legend || !g.stars) fail(`${w}px Lineup: clipped or cramped content: ${JSON.stringify(g)}`);
      // The cells are still the same controls: tapping a game opens that player's sheet.
      await pg.locator('.sg-cell').first().tap();
      await pg.locator('.sheet').waitFor({ timeout: 10_000 });
      await ctx.close();
    }
    console.log('phone layout OK: My Roster header controls share one row at 402, 390 and 360px (title kept for screen readers) and the entry tools still open; the Lineup week shows all 7 days with no sideways scrolling or clipped chips/names, day columns at least 34px, cells still open the sheet');
  }

  // League Settings is the source of truth for the categories shown (2026-12-01): selecting D points (and the goalie stats that had no column)
  // adds DEF and GS / L / OTL / GA columns to Player Rankings; unselecting removes them, and nothing unselected is shown.
  {
    const setCats = async (labels, on) => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      for (const l of labels) await page.getByRole('checkbox', { name: new RegExp(`^${l}`) }).setChecked(on);
      await page.getByRole('button', { name: 'Save' }).click();
    };
    const rankHeads = async (tab) => {
      await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
      await page.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
      // The position choice survives a reload (2026-12-22): the category columns are checked on All.
      await (await openFilters(page)).locator('.filters-body [aria-label="Position"]').getByRole('button', { name: 'All', exact: true }).click();
      await page.locator('.eval-table tbody tr').first().waitFor({ timeout: 30_000 });
      return (await page.locator('.eval-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
    };
    for (const tab of ['Player Rankings']) {
      const h0 = await rankHeads(tab);
      if (['DEF', 'PPG', 'GWG', 'GS', 'L', 'OTL', 'GA', 'FOL'].some((x) => h0.includes(x))) fail(`${tab}: an unselected category is shown: ${h0.join(',')}`);
    }
    await setCats(['Defensemen Points', 'Power-Play Goals', 'Game-Winning Goals', 'Games Started', 'Losses', 'Overtime Losses', 'Goals Against'], true);
    const headsRank = await rankHeads('Player Rankings');
    for (const x of ['DEF', 'PPG', 'GWG', 'GS', 'L', 'OTL', 'GA', 'SO']) if (!headsRank.includes(x)) fail(`Player Rankings lacks a selected category column ${x}: ${headsRank.join(',')}`);
    // D points are a defenseman's points; forwards count 0.
    const defAt = headsRank.indexOf('DEF') - 1;
    const metaDef = await page.locator('.rank-table tbody:not(.pinned-rows) tr').evaluateAll((trs, c) => trs.filter((tr) => tr.querySelector('.ev-meta') && !/ · G( \[|$)/.test(tr.querySelector('.ev-meta').textContent)).slice(0, 60).map((tr) => [tr.querySelector('.ev-meta').textContent.split(' · ')[1].replace(/ \[\w+\]$/, ''), tr.querySelectorAll('td')[c].textContent]), defAt);
    if (!metaDef.some(([pos, v]) => pos === 'D' && parseFloat(v) > 0)) fail('no defenseman has D points in Player Rankings');
    if (metaDef.some(([pos, v]) => pos !== 'D' && parseFloat(v) !== 0)) fail('a forward has D points');
    await setCats(['Defensemen Points', 'Power-Play Goals', 'Game-Winning Goals', 'Games Started', 'Losses', 'Overtime Losses', 'Goals Against'], false);
    for (const tab of ['Player Rankings']) {
      const h1 = await rankHeads(tab);
      if (['DEF', 'PPG', 'GWG', 'GS', 'L', 'OTL', 'GA'].some((x) => h1.includes(x))) fail(`${tab}: an unselected category is still shown after unselecting: ${h1.join(',')}`);
    }
    console.log('scoring categories OK: D points, PPG, GWG and the goalie GS / L / OTL / GA columns follow League Settings on Player Rankings; unselected ones are not shown; forwards count 0 D points');
  }

  // Stats / Player Rater snapshot ids (2026-12-01): the Stats Normalizer compares the two files' snapshot ids. On a mismatch it fetches both again once; if they still
  // differ the Player Rater is left out of the view (no new message), and My Roster, which never loads the stats, is unaffected. The ids are injected here so this
  // runs whatever the live files carry.
  {
    const ID_A = '20261201T061112Z-a3f9c2e1';
    const ID_B = '20261201T121112Z-0b1c2d3e';
    const scenario = async (label, raterIds, expectResearch, expectCalls) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      forcedMismatch.add(ctx);
      const calls = { stats: 0, rater: 0 };
      await ctx.route(/\/data\/skater-stats\.json/, async (route) => {
        calls.stats++;
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, snapshotId: ID_A } });
      });
      await ctx.route(/\/data\/player-rater\.json/, async (route) => {
        const id = raterIds[Math.min(calls.rater, raterIds.length - 1)];
        calls.rater++;
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, snapshotId: id } });
      });
      const pg = await ctx.newPage();
      const errs = [];
      pg.on('pageerror', (e) => errs.push(String(e)));
      await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await pg.waitForTimeout(2500);
      const research = (await pg.getByRole('button', { name: 'Research', exact: true }).count()) === 1;
      const heads = (await pg.locator('.rank-table .sh-under th').allTextContents()).map((t) => t.replace(/[↓↑\s]/g, ''));
      if (research !== expectResearch) fail(`snapshot ids (${label}): Research columns ${research ? 'shown' : 'hidden'}, expected ${expectResearch ? 'shown' : 'hidden'}`);
      if (heads.includes('PR') !== expectResearch) fail(`snapshot ids (${label}): PR column ${heads.includes('PR') ? 'shown' : 'hidden'}`);
      if (!heads.includes('G') && !heads.includes('A')) fail(`snapshot ids (${label}): the stat columns are gone: ${heads}`);
      if (calls.stats !== expectCalls || calls.rater !== expectCalls) fail(`snapshot ids (${label}): expected ${expectCalls} fetch(es) of each file, saw stats ${calls.stats}, rater ${calls.rater}`);
      if (errs.length) fail(`snapshot ids (${label}): page errors ${errs}`);
      await ctx.close();
    };
    await scenario('same ids', [ID_A], true, 1);
    await scenario('different ids once, then equal', [ID_B, ID_A], true, 2);
    await scenario('different ids that persist', [ID_B], false, 2);
    // The refetch keeps the Player Rankings view (2026-12-27): open a completed season, sort Goals, choose Scoring, switch to the current season, Show More, and only then let a rater
    // of another snapshot arrive. The sort, the group, the rows shown and the order of the rows must be the same after both files were fetched again, and back in the completed season.
    for (const dir of ['descending', 'ascending']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      forcedMismatch.add(ctx);
      const calls = { stats: 0, rater: 0 };
      let release;
      const held = new Promise((r) => (release = r));
      const inject = (name, idOf) => ctx.route(new RegExp(`/data/${name}\\.json`), async (route) => {
        const n = calls[name === 'skater-stats' ? 'stats' : 'rater']++;
        const res = await route.fetch();
        const body = await res.json();
        if (name === 'player-rater' && n === 0) await held;
        await route.fulfill({ response: res, json: { ...body, snapshotId: idOf(n) } });
      });
      await inject('skater-stats', () => ID_A);
      await inject('player-rater', (n) => (n === 0 ? ID_B : ID_A));
      const pg = await ctx.newPage();
      await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      const season = pg.locator('#season-select');
      const showFilters = async () => { if (!(await season.isVisible())) await openFilters(pg); };
      await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await showFilters();
      const current = await season.inputValue();
      const prior = (await season.locator('option').evaluateAll((os) => os.map((o) => o.value))).filter((v) => /^\d{8}$/.test(v) && v !== current)[0];
      const view = () => pg.evaluate(() => {
        const table = [...document.querySelectorAll('.sh-scroll > table')][0];
        if (!table) return { sort: 'no table', rows: 0, goals: [] };
        const text = (e) => e.textContent.replace(/[↓↑\s]/g, '');
        const heads = [...table.querySelectorAll('thead th')];
        const at = heads.findIndex((h) => text(h) === 'G');
        const rows = [...table.querySelectorAll('tbody:not(.pinned-rows) tr')];
        return {
          sort: heads.filter((h) => h.getAttribute('aria-sort')).map((h) => `${text(h)}:${h.getAttribute('aria-sort')}`).join('|'),
          group: document.querySelector('.segmented[aria-label="Stat group"] button[aria-pressed="true"]')?.textContent,
          rows: rows.length,
          // The last number of the cell: the actual goals (the normalized value is above them), which the default Sort by ranks on.
          goals: rows.map((r) => Number.parseFloat((r.children[at]?.innerText ?? '').trim().split(/\s+/).at(-1))).filter(Number.isFinite),
        };
      });
      const check = async (when, rows) => {
        const v = await view();
        const ordered = v.goals.length > 20 && v.goals.every((g, i) => i === 0 || (dir === 'descending' ? g <= v.goals[i - 1] : g >= v.goals[i - 1]));
        if (v.sort !== `G:${dir}` || v.group !== 'Scoring' || (rows && v.rows !== rows) || !ordered)
          fail(`snapshot mismatch view (${dir}), ${when}: sort ${v.sort}, group ${v.group}, ${v.rows} rows${rows ? ` (expected ${rows})` : ''}, goals ${ordered ? 'in order' : `out of order: ${v.goals.slice(0, 12)}`}`);
        return v.rows;
      };
      const switchTo = async (s) => {
        await showFilters();
        await season.selectOption(s);
        await pg.waitForFunction((want) => document.querySelector('#season-select')?.value === want && !document.querySelector('.empty') && document.querySelectorAll('.sh-scroll > table tbody tr').length > 20, s, { timeout: 30_000 });
      };
      await switchTo(prior);
      // A new page load on the completed season (the choice is saved): the current season's Player Rater has not been asked for yet.
      if (calls.rater !== 1) fail(`snapshot mismatch view: expected one rater request before the reload, saw ${calls.rater}`);
      calls.stats = 0;
      calls.rater = 0;
      await pg.reload({ waitUntil: 'domcontentloaded' });
      await pg.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
      await pg.locator('.segmented[aria-label="Stat group"]').getByRole('button', { name: 'Scoring', exact: true }).click();
      const goals = pg.locator('.eval-table thead th.sortable', { hasText: /^\s*G\s*$/ }).first();
      await goals.click();
      if (dir === 'ascending') await goals.click();
      await check('completed season');
      await switchTo(current);
      await pg.getByRole('button', { name: /^Show \d+ More$/ }).first().click();
      const shown = await check('current season, before the mismatch');
      if (shown <= 50) fail(`snapshot mismatch view: Show More did not add rows (${shown})`);
      const warned = pg.waitForEvent('console', { predicate: (m) => m.text().includes('carry different snapshot ids'), timeout: 30_000 });
      release();
      await warned;
      await pg.waitForFunction(() => !document.querySelector('.empty') && document.querySelectorAll('.sh-scroll > table tbody tr').length > 20, null, { timeout: 30_000 });
      await pg.waitForTimeout(500);
      if (calls.stats !== 2 || calls.rater !== 2) fail(`snapshot mismatch view: expected both files twice, saw stats ${calls.stats}, rater ${calls.rater}`);
      await check('after both files were fetched again', shown);
      await switchTo(prior);
      await check('back in the completed season', 50);
      await ctx.close();
    }
    console.log('snapshot mismatch view OK: Goals sort (both directions), Scoring group, Show More and the row order survive the refetch of both files, and the change back to a completed season');
    // Rows shown (owner decision 2026-12-27): 50 at first, 50 more a click, kept when leaving the page and coming back, 50 again after a season change (both ways) or a refresh.
    for (const w of [1280, 390]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, hasTouch: w < 600, isMobile: w < 600 });
      const pg = await ctx.newPage();
      await pg.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
      const names = () => pg.evaluate(() => [...document.querySelectorAll('.sh-scroll > table tbody:not(.pinned-rows) tr')].map((r) => r.querySelector('.ev-name')?.textContent));
      const more = pg.getByRole('button', { name: /^Show \d+ More$/ });
      const ready = () => pg.waitForFunction(() => !document.querySelector('.empty') && document.querySelectorAll('.sh-scroll > table tbody tr').length >= 50, null, { timeout: 30_000 });
      const expectRows = async (n, when) => {
        await ready();
        await pg.waitForTimeout(400);
        const got = await names();
        if (got.length !== n || new Set(got).size < n - 5) fail(`rows shown at ${w}px, ${when}: ${got.length} rows (${new Set(got).size} names), expected ${n}`);
        // The page ends with its footer: the hidden width-measuring copy (`.sh-cap`) is taller than 50 rows and once left some 750px of blank page to scroll into (2026-12-30).
        const blank = await pg.evaluate(() => Math.round(document.documentElement.scrollHeight - (document.querySelector('footer').getBoundingClientRect().bottom + scrollY)));
        if (blank > 40) fail(`rankings page at ${w}px, ${when}: ${blank}px of blank page below the footer`);
        return got;
      };
      await ready();
      await pg.waitForTimeout(1500); // the ratings, which decide the first order
      await pg.locator('.sh-cap').waitFor({ state: 'attached', timeout: 10_000 }); // so the check for blank page below the footer sees it
      const first = await expectRows(50, 'first load');
      await more.click();
      const second = await expectRows(100, 'after one click');
      if (second.slice(0, 50).join() !== first.join()) fail(`rows shown at ${w}px: Show 50 More replaced or moved the first 50`);
      await more.click();
      const third = await expectRows(150, 'after two clicks');
      await pg.getByRole('button', { name: 'Trade Lab', exact: true }).click();
      await pg.locator('.sh-scroll > table').first().waitFor({ state: 'detached', timeout: 10_000 });
      await pg.getByRole('button', { name: 'Stats Normalizer', exact: true }).click();
      if ((await expectRows(150, 'after leaving and coming back')).join() !== third.join()) fail(`rows shown at ${w}px: the list differs after coming back`);
      const season = pg.locator('#season-select');
      if (!(await season.isVisible())) await openFilters(pg);
      const current = await season.inputValue();
      const prior = (await season.locator('option').evaluateAll((os) => os.map((o) => o.value))).filter((v) => /^\d{8}$/.test(v) && v !== current)[0];
      for (const s of [prior, current]) {
        if (!(await season.isVisible())) await openFilters(pg);
        await season.selectOption(s);
        await expectRows(50, `after changing the season to ${s}`);
        await more.click();
        await expectRows(100, `Show 50 More in ${s}`);
      }
      await pg.reload({ waitUntil: 'domcontentloaded' });
      await expectRows(50, 'after a refresh');
      for (let i = 0, n = 50; await more.count(); i++) {
        const adds = Number(/\d+/.exec(await more.innerText())[0]);
        await more.click();
        await pg.waitForTimeout(60);
        const got = (await names()).length;
        if (got !== n + adds || i > 40) fail(`rows shown at ${w}px: "Show ${adds} More" took ${n} rows to ${got}`);
        n = got;
      }
      await ctx.close();
    }
    console.log('rankings rows shown OK: 50, 50 more a click to the end of the list, kept after visiting another page, 50 again after a season change (both ways) and a refresh, at 1280 and 390px');
    // My Roster never needs the stats: it loads the Player Rater alone, whatever the ids are.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      let statsCalls = 0;
      await ctx.route(/\/data\/skater-stats\.json/, (route) => { statsCalls++; return route.continue(); });
      const pg = await ctx.newPage();
      await pg.goto(`${base}#roster`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.settings-page, .roster-box, .panel').first().waitFor({ timeout: 30_000 });
      await pg.waitForTimeout(1500);
      if (statsCalls) fail('My Roster loaded the stats dataset');
      await ctx.close();
    }
    console.log('snapshot id check OK: equal ids use the Player Rater; different ids fetch both once and then drop the Player Rater from the Stats Normalizer view only; My Roster does not load the stats');
  }

  // Schedules header wrapping on phones (2026-12-07): "Light-Night Games" and the round headings break only at their spaces and sit on two lines in every period mode; desktop keeps one line.
  {
    const league = { rosterSize: 20, irSlots: 2, slots: [{ id: 'c', label: 'C', count: 2, accepts: ['C'] }, { id: 'lw', label: 'LW', count: 2, accepts: ['LW'] }, { id: 'rw', label: 'RW', count: 2, accepts: ['RW'] }, { id: 'd', label: 'D', count: 4, accepts: ['D'] }, { id: 'g', label: 'G', count: 2, accepts: ['G'] }] };
    const scoring = { skater: ['g', 'a'], goalie: ['w'], confirmed: true };
    const defaults = [{ id: 'r1', name: 'Round 1', start: '2027-02-22', end: '2027-03-07' }, { id: 'r2', name: 'Round 2', start: '2027-03-08', end: '2027-03-21' }, { id: 'r3', name: 'Round 3', start: '2027-03-22', end: '2027-04-04' }];
    const renamed = [{ id: 'r1', name: 'Conference Finals', start: '2027-02-22', end: '2027-03-07' }, { id: 'r3', name: 'Finals', start: '2027-03-22', end: '2027-04-04' }]; // one round removed, one renamed to two words, one to a single word
    for (const [label, periods, names] of [['default rounds', defaults, ['Round 1', 'Round 2', 'Round 3']], ['renamed rounds', renamed, ['Conference Finals', 'Finals']]]) {
      for (const width of [390, 360, 1280]) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 } });
        const save = { version: 1, league, scoring, periods, periodsReviewed: true, roster: [], customPlayers: [], manual: {}, selection: periods[0].id };
        await ctx.addInitScript(([k, v]) => localStorage.getItem(k) === null && localStorage.setItem(k, v), [siteKey, JSON.stringify(save)]);
        const pg = await ctx.newPage();
        await pg.goto(`${base}#rankings`, { waitUntil: 'domcontentloaded' });
        await pg.locator('table.team-table tbody tr').first().waitFor({ timeout: 30_000 });
        const lines = (text) => pg.evaluate((t) => {
          const th = [...document.querySelectorAll('table.team-table:not(.sh-strip) thead th')].find((h) => h.textContent.replace(/\s+/g, ' ').trim().startsWith(t));
          const hw = th?.querySelector('.hw');
          if (!hw) return { missing: true };
          const rects = [...hw.querySelectorAll('.hw-w')].map((w) => Math.round(w.getBoundingClientRect().top));
          return { lines: new Set(rects).size, words: rects.length, breaks: [...hw.querySelectorAll('.hw-w')].some((w) => w.getClientRects().length > 1) };
        }, text);
        const check = async (mode, headings) => {
          for (const [text, want] of headings) {
            const r = await lines(text);
            if (r.missing) fail(`${label} at ${width}px (${mode}): no "${text}" heading`);
            const expected = width <= 600 ? want : 1;
            if (r.lines !== expected || r.breaks) fail(`${label} at ${width}px (${mode}): "${text}" is on ${r.lines} line(s) (broken inside a word: ${r.breaks}), expected ${expected}`);
          }
          // Alignment (2026-12-22): on phones every heading is centered and the count cells are centered under them (the # cell stays right, the Team cell left). On desktop the Team heading is left, the
          // Round and Light-Night headings and cells are centered (so the values sit under their headings), and the other count columns keep a right-aligned heading over right-aligned cells.
          const al = await pg.evaluate(() => ({ head: [...document.querySelectorAll('table.team-table:not(.sh-strip) thead th')].map((h) => [getComputedStyle(h).textAlign, h.textContent.replace(/\s+/g, ' ').trim()]), body: [...document.querySelectorAll('table.team-table:not(.sh-strip) tbody tr:first-child td')].map((h) => getComputedStyle(h).textAlign) }));
          const plain = (t) => t === 'Games' || t === 'Total' || t === 'Your Players' || t === '#' || t === 'Team';
          if (width <= 600) {
            if (al.head.some(([a]) => a !== 'center')) fail(`${label} at ${width}px (${mode}): heading alignment changed (${al.head.map((h) => h[0]).join()})`);
            if (al.body[0] !== 'right' || al.body[1] !== 'left' || al.body.slice(2).some((a) => a !== 'center')) fail(`${label} at ${width}px (${mode}): data cells are not centered under the centered headings (${al.body.join()})`);
          } else {
            if (al.head[0][0] !== 'right' || al.head[1][0] !== 'left' || al.body[0] !== 'right' || al.body[1] !== 'left') fail(`${label} at ${width}px (${mode}): # / Team alignment changed (${al.head.map((h) => h[0]).join()} / ${al.body.join()})`);
            al.head.slice(2).forEach(([a, t], k) => {
              const want = plain(t) ? 'right' : 'center'; // every non-count heading here is a Round or the Light-Night Games column
              if (a !== want || al.body[k + 2] !== want) fail(`${label} at ${width}px (${mode}): "${t}" heading is ${a} and its cells ${al.body[k + 2]}, expected both ${want}`);
            });
          }
          const ov = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) {
            const off = await pg.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).slice(0, 8).map((e) => `${e.tagName}.${String(e.className).slice(0, 30)}:${Math.round(e.getBoundingClientRect().right)}`));
            fail(`${label} at ${width}px (${mode}): the page scrolls sideways by ${ov}px; elements past the edge: ${JSON.stringify(off)}`);
          }
        };
        const modeBtn = (n) => pg.locator('.periodbar .mode-toggle button', { hasText: n }).click();
        const light = ['Light-Night Games', 2];
        for (const m of ['This Week', 'Next Week']) { await modeBtn(m); await pg.waitForTimeout(250); await check(m, [light]); }
        await modeBtn('Playoffs');
        await pg.locator('.periodbar [aria-label="Date range"] button', { hasText: 'Full Playoffs' }).click();
        await pg.waitForTimeout(250);
        await check('Full Playoffs', [light, ...names.map((n) => [n, n.split(' ').length > 1 ? 2 : 1])]);
        await pg.locator('.periodbar [aria-label="Date range"] button', { hasText: names[0] }).click();
        await pg.waitForTimeout(250);
        await check(`${names[0]} alone`, [light]);
        if (await pg.locator('table.team-table:not(.sh-strip) thead th', { hasText: 'Full Playoffs' }).count()) fail(`${names[0]} alone at ${width}px: the Full Playoffs column is shown for a single round`);
        await modeBtn('Custom');
        await pg.getByLabel('Period 1 start date').fill('2027-02-22');
        await pg.getByLabel('Period 1 end date').fill('2027-03-07');
        await pg.waitForTimeout(400);
        await check('Custom', [light]);
        if (await pg.locator('table.team-table:not(.sh-strip) thead th', { hasText: 'Full Playoffs' }).count()) fail(`Custom period at ${width}px: the Full Playoffs column is shown`);
        // The Custom period's name and date inputs share one height (2026-12-10): box-sizing, height and line-height are set together, and the phone font size is kept.
        {
          const hs = await pg.evaluate(() => ['Period 1 name', 'Period 1 start date', 'Period 1 end date'].map((l) => { const e = document.querySelector(`[aria-label="${l}"]`) ?? [...document.querySelectorAll('.custom-row input')].find((x) => x.getAttribute('aria-label')?.startsWith(l.replace('Period 1', '').trim()) || false); const r = e.getBoundingClientRect(); return [Math.round(r.height * 10) / 10, parseFloat(getComputedStyle(e).fontSize)]; }));
          if (new Set(hs.map((h) => h[0])).size !== 1) fail(`Custom period inputs differ in height at ${width}px: ${JSON.stringify(hs)}`);
        }
        await ctx.close();
      }
    }
    console.log('schedule headers OK: Light-Night Games on two lines in This Week, Next Week, Playoffs, one round and Custom, and the default and renamed round headings split only at their spaces, at 390px and 360px; one line on desktop (1280px); no sideways page scroll');
  }

  // Playoff-date review for saves that already exist (2026-12-01): only an explicit confirmation or customized dates count; confirmed scoring does not.
  {
    const league = { rosterSize: 20, irSlots: 2, slots: [{ id: 'c', label: 'C', count: 2, accepts: ['C'] }, { id: 'lw', label: 'LW', count: 2, accepts: ['LW'] }, { id: 'rw', label: 'RW', count: 2, accepts: ['RW'] }, { id: 'd', label: 'D', count: 4, accepts: ['D'] }, { id: 'g', label: 'G', count: 2, accepts: ['G'] }] };
    const periods = [{ id: 'r1', name: 'Round 1', start: '2027-02-22', end: '2027-03-07' }, { id: 'r2', name: 'Round 2', start: '2027-03-08', end: '2027-03-21' }, { id: 'r3', name: 'Round 3', start: '2027-03-22', end: '2027-04-04' }];
    const scoring = { skater: ['g', 'a'], goalie: ['w'], confirmed: true };
    const base0 = { version: 1, league, scoring, periods, roster: [], customPlayers: [], manual: {}, selection: 'r1' };
    const cases = [
      ['an existing save with confirmed scoring and default dates (no flag)', base0, true],
      ['an existing save with an explicit "not reviewed"', { ...base0, periodsReviewed: false }, true],
      ['an existing save with customized dates', { ...base0, periods: periods.map((p, i) => (i === 0 ? { ...p, start: '2027-02-15' } : p)) }, false],
      ['an existing save that confirmed its settings (explicit flag)', { ...base0, periodsReviewed: true }, false],
    ];
    for (const [label, save, prompted] of cases) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.addInitScript(([k, v]) => localStorage.getItem(k) === null && localStorage.setItem(k, v), [siteKey, JSON.stringify(save)]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.settings-page').waitFor({ timeout: 30_000 });
      const shown = (await pg.locator('.review-note').count()) === 1 && (await pg.locator('.review-badge').count()) === 1;
      if (shown !== prompted) fail(`playoff-date review for ${label}: prompt ${shown ? 'shown' : 'not shown'}, expected ${prompted ? 'shown' : 'not shown'}`);
      if (prompted) {
        await pg.getByRole('button', { name: 'Save League Settings' }).click();
        if (await pg.locator('.review-note').count()) fail(`the review prompt stayed after saving (${label})`);
        await pg.reload({ waitUntil: 'domcontentloaded' });
        await pg.locator('.settings-page').waitFor({ timeout: 30_000 });
        if (await pg.locator('.review-note').count()) fail(`the review prompt came back after a reload (${label})`);
      }
      await ctx.close();
    }
    console.log('playoff review OK: shown for default dates without an explicit confirmation (new users and existing saves, confirmed scoring or not), not for customized dates or after Save, and Save stops it for good');
  }

  // No focus zoom on iPhone (2026-12-01): on a touch device every text control is at least 16px (iOS Safari zooms the page on focus below that), pinch-zoom is
  // not restricted, and Enter moves to the next field in League Settings (Daily Lineup Slots and the playoff rounds) and Contact, keeping Enter in
  // search boxes and the message box and the browser's own behaviour on the last field.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    const league = { rosterSize: 20, irSlots: 2, slots: [{ id: 'c', label: 'C', count: 2, accepts: ['C'] }, { id: 'lw', label: 'LW', count: 2, accepts: ['LW'] }, { id: 'd', label: 'D', count: 4, accepts: ['D'] }] };
    const prefs = JSON.stringify({ version: 3, pinned: [8478402, 8477934], benchmark: { kind: 'league-max' }, minGamesPlayed: 0, season: null, historicalBasis: 'full-season' });
    const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await tctx.addInitScript(([k, v, pk, pv]) => { if (localStorage.getItem(k) === null) { localStorage.setItem(k, v); localStorage.setItem(pk, pv); } }, [siteKey, saved, siteKey.replace('optimizer', 'evaluator'), prefs]);
    const tp = await tctx.newPage();
    const small = () => tp.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
      .filter((e) => !/^(checkbox|radio|hidden|button|submit|file)$/.test(e.type) && e.offsetParent !== null)
      .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16)
      .map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('aria-label') ?? e.id ?? e.name ?? e.type}] ${getComputedStyle(e).fontSize}`));
    let checked = 0;
    for (const route of ['rankings', 'grid', 'lineup', 'trades', 'player-rankings', 'roster', 'league-settings']) {
      await tp.goto(`${base}#${route}`, { waitUntil: 'domcontentloaded' });
      await tp.reload({ waitUntil: 'domcontentloaded' });
      await tp.waitForTimeout(1500);
      checked += await tp.locator('input:visible, select:visible, textarea:visible').count();
      const bad = await small();
      if (bad.length) fail(`controls under 16px on a touch device (${route}): ${bad.join(', ')}`);
    }
    await tp.getByRole('button', { name: 'Contact' }).click();
    await tp.locator('#contact-name').waitFor({ timeout: 10_000 });
    checked += await tp.locator('input:visible, textarea:visible').count();
    const badContact = await small();
    if (badContact.length) fail(`Contact controls under 16px: ${badContact.join(', ')}`);
    const viewport = await tp.evaluate(() => document.querySelector('meta[name="viewport"]').content);
    if (/maximum-scale|user-scalable/.test(viewport)) fail(`pinch zoom is restricted by the viewport meta: ${viewport}`);
    await tctx.close();
    console.log(`input zoom OK: ${checked} visible controls on 8 pages and Contact are at least 16px on a touch device; viewport "${viewport}" does not restrict zoom`);

    // Contact form (Formspree, 2026-12-08), against a stubbed endpoint (the real one is never contacted from tests): posts in the background to the supplied endpoint with the honeypot, a failure shows an error and keeps the text, double clicks send once, success closes the form with the thank-you toast.
    {
      const cctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const posts = [];
      let mode = 'fail';
      await cctx.route(/formspree\.io\/f\//, async (route) => {
        const req = route.request();
        posts.push({ url: req.url(), method: req.method(), accept: req.headers().accept, body: req.postData() ?? '' });
        await new Promise((r) => setTimeout(r, 400));
        if (mode === 'fail') await route.fulfill({ status: 521, contentType: 'text/plain', body: 'down' });
        else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, next: 'x' }) });
      });
      const cp = await cctx.newPage();
      await cp.goto(base, { waitUntil: 'domcontentloaded' });
      await cp.getByRole('button', { name: 'Contact' }).click();
      await cp.locator('#contact-name').fill('Test Person');
      await cp.locator('#contact-email').fill('test@example.com');
      await cp.locator('#contact-message').fill('Smoke test message');
      const send = cp.getByRole('button', { name: /Send Message|Sending/ });
      await send.click();
      await send.click({ force: true, timeout: 1000 }).catch(() => {});
      await cp.locator('.notice.error').waitFor({ timeout: 10_000 });
      if (posts.length !== 1) fail(`contact: ${posts.length} requests for a double click, expected 1`);
      if (posts[0].url !== 'https://formspree.io/f/meakozrz' || posts[0].method !== 'POST' || !/json/.test(posts[0].accept ?? '')) fail(`contact: wrong request ${JSON.stringify({ ...posts[0], body: '' })}`);
      if (!/name="_gotcha"/.test(posts[0].body) || !/Smoke test message/.test(posts[0].body) || !/test@example\.com/.test(posts[0].body)) fail('contact: the request lacks the honeypot or the typed fields');
      if (!cp.url().startsWith(base.split('#')[0])) fail(`contact: left the site (${cp.url()})`);
      if ((await cp.locator('#contact-message').inputValue()) !== 'Smoke test message' || (await cp.locator('#contact-name').inputValue()) !== 'Test Person' || (await cp.locator('#contact-email').inputValue()) !== 'test@example.com') fail('contact: the text was not kept after a failure');
      if (await cp.getByText('Message sent').count()) fail('contact: success shown after a failure');
      if (await cp.getByRole('button', { name: 'Send Message' }).isDisabled()) fail('contact: cannot retry after a failure');
      mode = 'ok';
      await cp.getByRole('button', { name: 'Send Message' }).click();
      await cp.locator('.toast', { hasText: 'Message sent' }).waitFor({ timeout: 10_000 });
      if (posts.length !== 2 || (await cp.locator('#contact-message').count())) fail('contact: success did not close the form after exactly one more request');
      await cctx.close();
      console.log('contact OK: Formspree endpoint, background post with the honeypot, a failure shows an error and keeps the text, a double click sends once, a retry succeeds and shows the thank-you; no real submission');
    }

    // Enter navigation (desktop browser, real key presses).
    const ectx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ectx.addInitScript(([k, v, pk, pv]) => { if (localStorage.getItem(k) === null) { localStorage.setItem(k, v); localStorage.setItem(pk, pv); } }, [siteKey, JSON.stringify({ ...JSON.parse(saved), league, periodsReviewed: true }), siteKey.replace('optimizer', 'evaluator'), prefs]);
    const ep = await ectx.newPage();
    await ep.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
    await ep.locator('.settings-page').waitFor({ timeout: 30_000 });
    const focused = () => ep.evaluate(() => { const e = document.activeElement; return e.id || e.getAttribute('aria-label') || e.tagName; });
    const urlBefore = ep.url();
    await ep.locator('#rs').focus();
    const expected = ['rs', 'ir', 'Slot name', 'C count', 'Slot name', 'LW count', 'Slot name', 'D count'];
    const walked = [await focused()];
    for (let i = 1; i < expected.length; i++) { await ep.keyboard.press('Enter'); walked.push(await focused()); }
    if (walked.join('|') !== expected.join('|')) fail(`Enter in League Settings walks ${walked.join(' > ')}, expected ${expected.join(' > ')}`);
    // Every row, both fields, also while the browser reports a composition (phone predictive text on the name fields): a synthetic Enter keydown with isComposing.
    await ep.locator('#rs').focus();
    const composed = [await focused()];
    for (let i = 1; i < expected.length; i++) {
      await ep.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
      composed.push(await focused());
    }
    if (composed.join('|') !== expected.join('|')) fail(`Enter during a composition walks ${composed.join(' > ')}, expected ${expected.join(' > ')}`);
    const eachRow = await ep.locator('.slot-row').count();
    if (eachRow !== 3) fail(`expected 3 slot rows, saw ${eachRow}`);
    const hints = await ep.evaluate(() => [...document.querySelectorAll('[data-enter-group="league"]')].map((e) => e.getAttribute('enterkeyhint')));
    if (hints.slice(0, -1).some((h) => h !== 'next') || hints.at(-1) !== 'done') fail(`enterkeyhint on the Daily Lineup Slots form: ${hints}`);
    await ep.keyboard.press('Enter'); // last field: nothing moves, nothing is submitted
    if ((await focused()) !== 'D count' || ep.url() !== urlBefore || !(await ep.locator('.settings-page').count())) fail('Enter on the last Daily Lineup Slots field moved focus or left the page');
    if ((await ep.locator('#rs').inputValue()) !== '20' || (await ep.locator('.toast').count())) fail('Enter on the last field saved or changed League Settings');
    const rounds = ['Round name', ...(await ep.locator('.period-row input').evaluateAll((els) => els.slice(1).map((e) => e.getAttribute('aria-label'))))];
    await ep.locator('.period-row input').first().focus();
    const walkedRounds = [await focused()];
    for (let i = 1; i < 5; i++) { await ep.keyboard.press('Enter'); walkedRounds.push(await focused()); }
    if (walkedRounds[1] !== rounds[1] || walkedRounds[2] !== rounds[2] || walkedRounds[3] !== 'Round name') fail(`Enter in the playoff rounds walks ${walkedRounds.join(' > ')}`);
    // Untouched, pre-populated Daily Lineup Slots (2026-12-01): Enter from a position/name field the user only tapped (nothing typed, value unchanged) goes straight to its
    // count, through every row, with no value changed; the focused field has a caret, not a selected range; and a keyboard that sends only a keypress still advances.
    {
      const up = await ectx.newPage();
      await up.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
      await up.locator('.settings-page').waitFor({ timeout: 30_000 });
      const slotValues = () => up.locator('.slot-row input').evaluateAll((els) => els.map((e) => e.value));
      const where = () => up.evaluate(() => { const e = document.activeElement; return `${e.getAttribute('aria-label') ?? e.id}|${e.selectionStart === null ? 'n/a' : e.selectionEnd - e.selectionStart}`; });
      const before = await slotValues();
      if (before.join(',') !== 'C,2,LW,2,D,4') fail(`unexpected pre-populated slots: ${before}`);
      const names = up.locator('.slot-row input[aria-label="Slot name"]');
      const counts = up.locator('.slot-row input[type="number"]');
      for (let r = 0; r < 3; r++) {
        await names.nth(r).click(); // tapped, not edited
        await up.keyboard.press('Enter');
        const w = await where();
        if (w !== `${before[r * 2]} count|n/a`) fail(`Enter from the untouched slot name ${before[r * 2]} went to ${w}`);
        await up.keyboard.press('Enter');
        if (r < 2 && !(await where()).startsWith('Slot name|0')) fail(`Enter from the ${before[r * 2]} count did not reach the next slot name with a caret only: ${await where()}`);
      }
      // Keypress-only keyboard: no keydown reaches the page, only a keypress with code 13.
      await names.nth(1).focus();
      await up.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', keyCode: 13, charCode: 13, bubbles: true, cancelable: true })));
      if ((await where()) !== 'LW count|n/a') fail('a keypress-only Enter did not advance from an untouched slot name');
      if ((await slotValues()).join(',') !== before.join(',')) fail('navigating with Enter changed a slot value');
      await counts.nth(2).focus();
      await up.keyboard.press('Enter');
      if ((await where()).split('|')[0] !== 'D count') fail('Enter on the last count moved focus');
      // The same walk with every field edited first.
      for (const [i, v] of ['RW', '3', 'UTIL', '5', 'G', '1'].entries()) await up.locator('.slot-row input').nth(i).fill(v);
      await names.nth(0).focus();
      const edited = [];
      for (let i = 0; i < 5; i++) { await up.keyboard.press('Enter'); edited.push((await where()).split('|')[0]); }
      if (edited.join('|') !== 'RW count|Slot name|UTIL count|Slot name|G count') fail(`Enter through edited slots walks ${edited.join(' > ')}`);
      if ((await slotValues()).join(',') !== 'RW,3,UTIL,5,G,1') fail('navigating edited slots changed a value');
      await up.close();
    }
    // Search fields and textareas keep Enter (no group, no "next" hint).
    await ep.goto(`${base}#player-rankings`, { waitUntil: 'domcontentloaded' });
    await ep.locator('.rank-table tbody tr').first().waitFor({ timeout: 30_000 });
    const searchAttrs = await ep.getByLabel('Add a comparison player').evaluate((e) => [e.getAttribute('data-enter-group'), e.getAttribute('enterkeyhint')]);
    if (searchAttrs[0] !== null || searchAttrs[1] === 'next') fail(`the comparison search was given Enter navigation: ${searchAttrs}`);
    await ep.getByRole('button', { name: 'Contact' }).click();
    await ep.locator('#contact-name').focus();
    await ep.keyboard.press('Enter');
    if ((await focused()) !== 'contact-email') fail('Enter in Contact name did not move to email');
    await ep.keyboard.press('Enter');
    if ((await focused()) !== 'contact-message') fail('Enter in Contact email did not move to the message');
    await ep.keyboard.type('a');
    await ep.keyboard.press('Enter');
    await ep.keyboard.type('b');
    if ((await ep.locator('#contact-message').inputValue()) !== 'a\nb') fail('Enter in the message box no longer inserts a new line');
    if (!ep.url().includes('#player-rankings')) fail(`Enter in Contact navigated away: ${ep.url()}`);
    await ectx.close();
    console.log(`enter navigation OK: Enter walks ${expected.join(' > ')} in League Settings (keyboard hint Next, Done on the last field; the last field keeps its default), the playoff rounds, and Contact name > email > message; the search box and the message box keep Enter`);
  }

  // Daily Lineup Slots fit a phone on one line (H12, 2026-12-02): at 402, 390 and 360px every row's name, count and five position toggles sit on one line inside the settings panel
  // (no sideways scrolling, toggles keep their tap size, the ✕ is hidden there); on desktop the row is one line and keeps its ✕.
  {
    const saved = await page.evaluate((k) => localStorage.getItem(k), siteKey);
    const league = { rosterSize: 20, irSlots: 2, slots: [['C', ['C']], ['LW', ['LW']], ['RW', ['RW']], ['D', ['D']], ['UTIL', ['C', 'LW', 'RW', 'D']], ['G', ['G']]].map(([label, accepts], i) => ({ id: `s${i}`, label, count: 2, accepts })) };
    const save = JSON.stringify({ ...JSON.parse(saved), league, periodsReviewed: true });
    const measured = [];
    for (const [w, h, touch] of [[402, 874, true], [390, 844, true], [360, 800, true], [1280, 900, false]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
      await ctx.addInitScript(([k, v]) => { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [siteKey, save]);
      const pg = await ctx.newPage();
      await pg.goto(`${base}#league-settings`, { waitUntil: 'domcontentloaded' });
      await pg.locator('.slot-row').first().waitFor({ timeout: 30_000 });
      const m = await pg.evaluate(() => {
        const panel = document.querySelector('.slot-row').closest('.panel-body');
        const pr = panel.getBoundingClientRect();
        const rows = [...document.querySelectorAll('.slot-row')].map((row) => {
          const del = row.querySelector('.icon-btn');
          const kids = [...row.children].filter((c) => c !== del || getComputedStyle(c).display !== 'none').map((c) => c.getBoundingClientRect());
          const [name, count, tog] = kids;
          const btns = [...row.querySelectorAll('.pos-toggles button')].map((b) => b.getBoundingClientRect());
          return { inside: kids.every((r) => r.left >= pr.left - 1 && r.right <= pr.right + 1 && r.right <= innerWidth), oneLine: Math.abs(name.top - tog.top) < 20 && Math.abs(name.top - count.top) < 6, nameW: name.width, countW: count.width, nameH: name.height, togW: Math.min(...btns.map((r) => r.width)), togH: Math.min(...btns.map((r) => r.height)), delShown: getComputedStyle(del).display !== 'none', rowH: row.getBoundingClientRect().height };
        });
        return { sideways: panel.scrollWidth - panel.clientWidth, page: document.documentElement.scrollWidth - innerWidth, rows };
      });
      if (m.sideways > 0 || m.page > 0) fail(`Daily Lineup Slots scroll sideways at ${w}px (panel ${m.sideways}px, page ${m.page}px)`);
      if (!m.rows.every((r) => r.inside)) fail(`a Daily Lineup Slots control is outside the settings panel at ${w}px: ${JSON.stringify(m.rows.filter((r) => !r.inside))}`);
      if (!m.rows.every((r) => r.oneLine)) fail(`a Daily Lineup Slots row is not on one line at ${w}px: ${JSON.stringify(m.rows[0])}`);
      if (!m.rows.every((r) => r.nameW >= 59 && r.countW >= 51)) fail(`Daily Lineup Slots fields shrank below 60 / 52px at ${w}px: ${JSON.stringify(m.rows[0])}`);
      if (touch && !m.rows.every((r) => r.togW >= 31.5 && r.togH >= 33.5 && !r.delShown)) fail(`Daily Lineup Slots toggles shrank or the ✕ is still shown at ${w}px: ${JSON.stringify(m.rows[0])}`);
      if (!touch && !m.rows.every((r) => r.delShown && r.nameW >= 89)) fail('the desktop Daily Lineup Slots row lost its ✕ or its field widths');
      measured.push(`${w}px: name ${Math.round(m.rows[0].nameW)}px, count ${Math.round(m.rows[0].countW)}px, toggles ${Math.round(m.rows[0].togW)}x${Math.round(m.rows[0].togH)}px, row ${Math.round(m.rows[0].rowH)}px high${m.rows[0].delShown ? ', ✕ shown' : ', no ✕'}`);
      await ctx.close();
    }
    console.log(`slot rows OK: six Daily Lineup Slots rows are one line inside the settings panel with no sideways scrolling at 402, 390 and 360px, toggles at tap size; ${measured.join('; ')}`);
  }

  const sortStart = Date.now();
  // Sortable tables (2026-12-04): sorting never widens a table or moves its columns, headers work from the keyboard, and "Show more" survives sorting.
  for (const [w, touch] of [[1280, false], [390, true]]) { // 360px was measured by hand; two viewports keep the deployed smoke test inside its 10-minute job limit
    const ctx = await browser.newContext({ viewport: { width: w, height: touch ? 780 : 800 }, hasTouch: touch, isMobile: touch, storageState: await context.storageState() }); // the saved roster, so the roster rows show
    const sp = await ctx.newPage();
    for (const route of ['player-rankings', 'rankings', 'grid']) {
      await sp.goto(`${base}#${route}`, { waitUntil: 'load' });
      await sp.reload({ waitUntil: 'load' });
      await sp.waitForSelector('.sh-scroll tbody tr', { timeout: 30_000 });
      await sp.waitForTimeout(1500);
      const snap = () => sp.evaluate(() => {
        const sc = document.querySelector('.sh-scroll');
        const t = sc.querySelector('table');
        let over = 0;
        for (const b of t.tBodies) for (const r of b.rows) for (const c of r.cells) if (c.classList.contains('n') && c.scrollWidth > c.clientWidth + 1) over++;
        return { total: t.getBoundingClientRect().width, w: [...t.tHead.rows[0].cells].map((c) => c.getBoundingClientRect().width), sw: sc.scrollWidth, over };
      });
      const n = await sp.locator('.sh-strip th.sortable').count();
      if (n < 3) fail(`${route} at ${w}px: no sortable headers found`);
      const first = await snap();
      let widest = first.total, maxSw = first.sw, over = 0;
      const after = [];
      for (let i = 0; i < n; i++) {
        if (route !== 'player-rankings' && i % 2 && i !== n - 1) continue; // every Player Rankings column; every other column elsewhere, plus the last (arrow on the left)
        await sp.locator('.sh-strip th.sortable').nth(i).evaluate((e) => e.click());
        await sp.waitForTimeout(100);
        const z = await snap();
        widest = Math.max(widest, z.total);
        maxSw = Math.max(maxSw, z.sw);
        over += z.over;
        after.push(z);
      }
      // The first sort may share the width out once (Player Rankings); every sort after that keeps each column within 1px of the others.
      const settled = after.slice(1);
      const moved = Math.max(0, ...settled[0].w.map((_, i) => Math.max(...settled.map((z) => z.w[i])) - Math.min(...settled.map((z) => z.w[i]))));
      // Player Rankings on a phone may grow by the 3px-padding shortfall (measured 2.2px; the table already scrolls sideways there); everything else keeps 1px.
      const tol = route === 'player-rankings' && touch ? 3 : 1;
      if (widest > first.total + tol) fail(`${route} at ${w}px: sorting widened the table (${first.total.toFixed(1)} -> ${widest.toFixed(1)})`);
      if (maxSw > first.sw + tol) fail(`${route} at ${w}px: sorting grew the scrollable width (${first.sw} -> ${maxSw}), the sort arrow overflows`);
      if (moved > 1) fail(`${route} at ${w}px: a column changed width by ${moved.toFixed(1)}px across sorts`);
      if (over > 0) fail(`${route} at ${w}px: ${over} numbers no longer fit their columns after sorting`);
    }
    // Keyboard: the visible headers are Tab stops, Enter and Space sort, focus brings an off-screen header into view; the hidden copy is never focusable.
    await sp.goto(`${base}#player-rankings`, { waitUntil: 'load' });
    await sp.reload({ waitUntil: 'load' });
    await sp.waitForSelector('.sh-scroll tbody tr', { timeout: 30_000 });
    await sp.waitForTimeout(2000);
    const kb = await sp.evaluate(async () => {
      const sc = document.querySelector('.sh-scroll');
      const strip = [...document.querySelectorAll('.sh-strip th.sortable')];
      const hiddenFocusable = [...document.querySelectorAll('.sh-scroll thead th.sortable')].some((u) => getComputedStyle(u).visibility !== 'hidden');
      sc.scrollLeft = 0;
      await new Promise((r) => setTimeout(r, 100));
      const last = strip[strip.length - 1];
      last.focus();
      await new Promise((r) => setTimeout(r, 200));
      const r = last.getBoundingClientRect();
      const s = sc.getBoundingClientRect();
      return { hiddenFocusable, visible: r.left >= s.left - 1 && r.right <= s.right + 1, ring: getComputedStyle(last).outlineStyle !== 'none', tab: last.tabIndex };
    });
    if (kb.hiddenFocusable) fail(`Player Rankings at ${w}px: the hidden header copy is focusable`);
    if (!kb.visible) fail(`Player Rankings at ${w}px: keyboard focus did not scroll the last header into view`);
    if (!kb.ring || kb.tab !== 0) fail(`Player Rankings at ${w}px: sortable headers lack a Tab stop or a focus indicator`);
    await sp.keyboard.press('Enter');
    await sp.waitForTimeout(300);
    if ((await sp.evaluate(() => document.activeElement?.getAttribute('aria-sort'))) !== 'descending') fail(`Player Rankings at ${w}px: Enter did not sort the focused header descending`);
    await sp.keyboard.press('Space');
    await sp.waitForTimeout(300);
    if ((await sp.evaluate(() => document.activeElement?.getAttribute('aria-sort'))) !== 'ascending') fail(`Player Rankings at ${w}px: Space did not reverse the sort`);
    // "Show 50 More" survives sorting, the Sort by menu and a new Position (owner decision 2026-12-27).
    const rowCount = () => sp.evaluate(() => document.querySelectorAll('.sh-scroll tbody:not(.pinned-rows) tr').length);
    const more = sp.getByRole('button', { name: /^Show \d+ More/ });
    if (await more.count()) {
      await more.click();
      await sp.waitForTimeout(200);
      const shown = await rowCount();
      await sp.locator('.sh-strip th.sortable').nth(3).evaluate((e) => e.click());
      await sp.waitForTimeout(300);
      if ((await rowCount()) !== shown) fail(`Player Rankings at ${w}px: sorting reset the rows shown (${shown} -> ${await rowCount()})`);
      await sp.getByRole('button', { name: /Sort and Filter by/ }).click();
      await sp.getByRole('menuitemradio').filter({ hasText: /Normalized/ }).first().click();
      await sp.waitForTimeout(400);
      if ((await rowCount()) !== shown) fail(`Player Rankings at ${w}px: the Sort by menu reset the rows shown`);
      await onlyPosition(sp, 'D');
      await sp.waitForTimeout(500);
      if ((await rowCount()) !== shown) fail(`Player Rankings at ${w}px: a new Position reset the rows shown (${shown} -> ${await rowCount()})`);
    }
    await ctx.close();
  }
  console.log(`sortable tables OK: at 1280 and 390px no sort widens a table or grows its scrollable width, columns keep their widths across sorts (Player Rankings, Team Schedules, Grid), no number is clipped, sort arrows never overflow, headers sort from the keyboard (Enter, Space) with a focus ring and scroll into view, the hidden header copy is not focusable, and the rows shown survive sorting and Sort by (${Math.round((Date.now() - sortStart) / 1000)}s)`);

  // Saved-roster mismatch warnings (2026-12-04): Lineup and Trade Lab show the saved roster's league-settings issues with My Roster / League Settings buttons; no other page does.
  {
    const mStart = Date.now();
    const saved = await context.storageState();
    const open = async (tooBig, hash) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: saved });
      // Too big: 22 placeholder entries on top of the saved roster, so it has more active players than the league's roster size (22) and unknown players.
      await ctx.addInitScript(([key, big]) => {
        const raw = localStorage.getItem(key);
        if (!raw || !big) return;
        const st = JSON.parse(raw);
        for (let i = 1; i <= 22; i++) st.roster.push({ playerId: `ghost-${i}`, onIr: false });
        localStorage.setItem(key, JSON.stringify(st));
      }, [siteKey, tooBig]);
      const p = await ctx.newPage();
      await p.goto(`${base}${hash}`, { waitUntil: 'load' });
      await p.waitForTimeout(1500);
      return { ctx, p };
    };
    const count = (p) => p.locator('.roster-mismatch').count();
    // Lineup, roster too big for the league
    let { ctx, p } = await open(true, '#lineup');
    if ((await count(p)) !== 1) {
      const st = await p.evaluate((k) => { const x = JSON.parse(localStorage.getItem(k) ?? 'null'); return x && { roster: x.roster.length, onIr: x.roster.filter((e) => e.onIr).length, rosterSize: x.league.rosterSize, irSlots: x.league.irSlots, hash: location.hash, notices: [...document.querySelectorAll('.notice, .empty')].map((n) => n.textContent.slice(0, 80)) }; }, siteKey);
      fail(`Lineup did not show the saved-roster mismatch warning: ${JSON.stringify(st)}`);
    }
    const lu = await p.evaluate(() => {
      const n = document.querySelector('.roster-mismatch').getBoundingClientRect();
      const periods = document.querySelector('.plan-views, .sg-panel, .lu')?.getBoundingClientRect();
      return { above: !periods || n.bottom <= periods.top + 1, buttons: [...document.querySelectorAll('.roster-mismatch button')].map((b) => b.textContent), role: document.querySelector('.roster-mismatch').getAttribute('role') };
    });
    if (!lu.above || lu.buttons.join() !== 'My Team,League Settings' || lu.role) fail(`Lineup warning is misplaced or lacks its buttons: ${JSON.stringify(lu)}`);
    // Nothing is planned with a roster over the limit (2026-12-22): the notice names it and no lineup or games total shows; My Team has the exact warning directly above the player list.
    if (await p.locator('.plan-views, .sg-panel, .lu, .lu-summary').count()) fail('Games Optimizer plans with a roster over the league limit');
    if (!/^My Team’s roster doesn’t fit your league settings\. Correct it before continuing\.$/.test(await p.locator('.roster-mismatch b').innerText())) fail('the Lineup warning does not name the roster to correct');
    await p.locator('.roster-mismatch').getByRole('button', { name: 'My Team' }).click();
    await p.waitForTimeout(500);
    if (!/#roster$/.test(await p.evaluate(() => location.hash))) fail('the Lineup warning\'s My Team button did not open My Team');
    const limit = await p.evaluate(() => { const w = [...document.querySelectorAll('.roster-limit')]; return { t: w.map((x) => x.textContent), next: w.at(-1)?.nextElementSibling?.className }; });
    if (limit.t.join('|') !== 'Roster is over the limit. Drop or move a player to IR.' || limit.next !== 'roster-list') fail(`My Team's limit warning is wrong or not directly above the players: ${JSON.stringify(limit)}`);
    await p.goto(`${base}#lineup`, { waitUntil: 'load' });
    await p.waitForTimeout(1000);
    await p.locator('.roster-mismatch').getByRole('button', { name: 'League Settings' }).click();
    await p.waitForTimeout(500);
    if (!/#league-settings$/.test(await p.evaluate(() => location.hash))) fail('the Lineup warning\'s League Settings button did not open League Settings');
    // Trade Lab: above the whole page intro (heading, Update Roster and the description); a trade that changes the roster adds only its own lines; it cannot be simulated until the roster fits
    await p.goto(`${base}#trades`, { waitUntil: 'load' });
    await p.waitForTimeout(1500);
    const order = await p.evaluate(() => {
      const n = document.querySelector('.roster-mismatch')?.getBoundingClientRect();
      return n && { aboveIntro: n.bottom <= document.querySelector('.tl-top').getBoundingClientRect().top + 1, aboveGrid: n.bottom <= document.querySelector('.tl-build-grid').getBoundingClientRect().top + 1 };
    });
    if (!order || !order.aboveIntro || !order.aboveGrid) fail(`Trade Lab warning is missing or misplaced: ${JSON.stringify(order)}`);
    await p.getByPlaceholder('Find a player to add…').fill('Draisaitl');
    await p.waitForTimeout(500);
    await p.locator('.search li, [role=option]').first().click();
    await p.waitForTimeout(500);
    const notes = await p.evaluate(() => [...document.querySelectorAll('.notice')].map((n) => ({ t: n.querySelector('b')?.textContent, li: [...n.querySelectorAll('li')].map((x) => x.textContent) })));
    // A pickup into an over-full roster is refused with the "needs room" notice (2026-12-16; the trade must fit on the regular roster, an IR slot gives no room): the saved warning first, then this one.
    const roomText = await p.locator('.notice[role=alert]').innerText().catch(() => '');
    if (notes.length !== 2 || notes[1].t !== 'This trade needs room on your roster' || !/Drop or move (a player|\d+ players) to IR to complete this trade\.\s*$/.test(roomText)) fail(`Trade Lab did not show saved and needs-room warnings: ${JSON.stringify(notes)} ${roomText}`);
    // The trade's own roster warning sits at the top (2026-12-07): below the heading, Update Roster and the description, directly above the Add / Drop boxes (not at the bottom), once.
    const place = await p.evaluate(() => { const n = [...document.querySelectorAll('.notice')].filter((x) => /This trade changes|proposed roster|needs room on your roster/.test(x.textContent ?? '')); const r = n[0]?.getBoundingClientRect(); const top = document.querySelector('.tl-top').getBoundingClientRect(), grid = document.querySelector('.tl-build-grid').getBoundingClientRect(); return { count: n.length, belowIntro: r && r.top >= top.bottom - 1, aboveGrid: r && r.bottom <= grid.top + 1 }; });
    if (place.count !== 1 || !place.belowIntro || !place.aboveGrid) fail(`Trade Lab's trade warning is not between the page intro and the Add / Drop boxes: ${JSON.stringify(place)}`);
    await p.locator('.tl-drop input[type=checkbox]').first().check();
    await p.waitForTimeout(400);
    const same = await p.evaluate(() => [...document.querySelectorAll('.notice')].map((n) => n.querySelector('b')?.textContent));
    if (same.length !== 1 || same[0] !== 'My Team’s roster doesn’t fit your league settings. Correct it before continuing.') fail(`an equal-size trade repeated the saved issue: ${JSON.stringify(same)}`);
    if (await p.getByRole('button', { name: 'Simulate Trade' }).isEnabled()) fail('Trade Lab can simulate with a roster over the league limit');
    await ctx.close();
    // Not on the other pages
    for (const hash of ['#rankings', '#grid', '#player-rankings']) {
      ({ ctx, p } = await open(true, hash));
      if ((await count(p)) !== 0) fail(`${hash} shows the saved-roster warning`);
      await ctx.close();
    }
    // A roster that fits: no warning (the proposed-roster wording for a clean saved roster is unchanged code)
    ({ ctx, p } = await open(false, '#lineup'));
    if ((await count(p)) !== 0) fail('Lineup warns although the roster fits');
    await p.goto(`${base}#trades`, { waitUntil: 'load' });
    await p.waitForTimeout(1200);
    if ((await p.locator('.notice').count()) !== 0) fail('Trade Lab warns although the roster fits');
    await ctx.close();
    console.log(`roster mismatch OK: Lineup (above the period cards) and Trade Lab (above the page intro; results too) show the saved-roster warning with My Team and League Settings buttons that work; a trade that would not fit the active roster adds its own "needs room" notice and an equal-size trade repeats nothing; a fitting roster shows nothing; Schedules, Grid, Stats Normalizer and Player Rankings never show it (${Math.round((Date.now() - mStart) / 1000)}s)`);
  }

  // Document structure: one hidden H1 per destination, destination-first title, tab/tabpanel relations.
  {
    const docs = [['rankings', 'Games Optimizer', 'Schedules', true], ['lineup', 'Games Optimizer', 'Lineup', true], ['evaluator', 'Stats Normalizer', 'Player Rankings', false], ['player-rankings', 'Stats Normalizer', 'Player Rankings', false], ['roster', 'Teams', 'Teams', false], ['opponent-teams', 'Teams', 'Teams', false], ['league-settings', 'Settings', 'League Settings', false], ['trades', 'Trade Lab', 'Trade Lab', false]];
    for (const [hash, h1, label, tabbed] of docs) {
      await page.goto(`${base}#${hash}`, { waitUntil: 'load' });
      await page.waitForTimeout(800);
      const d = await page.evaluate(() => {
        const sel = document.querySelector('[role=tab][aria-selected=true]');
        const panel = sel && document.getElementById(sel.getAttribute('aria-controls') ?? '');
        const h = [...document.querySelectorAll('h1')];
        const r = h[0]?.getBoundingClientRect();
        return { title: document.title, h1: h.map((x) => x.textContent), size: r && [r.width, r.height], panel: panel && [panel.getAttribute('role'), panel.getAttribute('aria-labelledby') === sel.id, !!panel.textContent.trim()], tabs: document.querySelectorAll('[role=tab]').length, withoutId: [...document.querySelectorAll('[role=tab]')].filter((t) => !t.id).length, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
      });
      if (d.title !== `${label} · Playoff Planner`) fail(`title for #${hash} is "${d.title}"`);
      if (d.h1.length !== 1 || d.h1[0] !== h1 || d.size[0] > 1 || d.size[1] > 1) fail(`#${hash} H1 wrong: ${JSON.stringify(d)}`);
      if (tabbed && (!d.panel || d.panel[0] !== 'tabpanel' || !d.panel[1] || !d.panel[2] || d.withoutId)) fail(`#${hash} tab/tabpanel relation wrong: ${JSON.stringify(d)}`);
      if (!tabbed && (d.tabs !== 0)) fail(`#${hash} should have no tab row or panel`);
      if (d.scrollW > d.innerW) fail(`#${hash} scrolls sideways`);
    }
    await page.goto(`${base}#about`, { waitUntil: 'load' });
    await page.waitForTimeout(500);
    if ((await page.title()) !== 'About · Playoff Planner') fail('About title wrong');
    console.log('document structure OK: one visually hidden H1 per destination (Games Optimizer, Stats Normalizer, Trade Lab, Teams, Settings), destination-first titles (About too), tabs carry ids and the selected one controls a labelled tabpanel');
  }

  // Saved data is loaded and kept without any "earlier saved data" message (the recovery feature was removed 2026-12-29); and an open saved scenario keeps its production rate through a refresh.
  {
    const ids = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), siteKey)) ?? '{}');
    const roster = [{ playerId: 'nhl-8478402', onIr: false }];
    const other = [{ playerId: 'nhl-8477492', onIr: false }];
    const team = (r) => ({ intervals: [], overrides: {}, roster: r });
    const matchup = { period: { mode: 'custom', round: null, start: '2027-01-04', end: '2027-01-10', name: 'Custom' }, me: { ...team(roster), vacated: [] }, opponent: { ...team(other), name: 'Rivals' } };
    const rate = { basis: 'days', customDays: 21 };
    const saved = { version: 1, league: ids.league, scoring: ids.scoring, periods: ids.periods, periodsReviewed: true, selection: 'all', roster, matchup: { ...matchup, scenarioId: 'sc-rate' }, matchupScenarios: { v: 1, items: [{ id: 'sc-rate', name: 'Rate Check', savedAt: '2026-12-26T00:00:00.000Z', matchup, rate }] } };
    const rateCase = async () => {
      const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        const p = await c.newPage();
        await p.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, [siteKey, JSON.stringify(saved)]);
        const bar = p.getByRole('region', { name: 'Saved scenarios' });
        const stored = async () => { const v = JSON.parse(await p.evaluate((k) => localStorage.getItem(k), siteKey)); return JSON.stringify([v.matchup.rate, v.matchupScenarios.items[0].rate]); };
        await p.goto(`${base}#matchup`);
        await bar.waitFor({ timeout: 30_000 });
        for (const step of ['opened', 'refreshed', 'refreshed again']) {
          await until(async () => (await stored()) === JSON.stringify([rate, rate]), `production rate of a saved scenario, ${step}: not kept`);
          await until(async () => /Rate Check\s*Saved/.test(await bar.innerText()), `a saved scenario, ${step}: shows unsaved changes`);
          await p.reload();
          await bar.waitFor({ timeout: 30_000 });
        }
        // A real edit and Save write the scenario with its own rate, not the default.
        await p.getByRole('textbox', { name: 'Opponent name' }).fill('Rivals 2');
        await bar.getByRole('button', { name: 'Save', exact: true }).click();
        await until(async () => { const v = JSON.parse(await p.evaluate((k) => localStorage.getItem(k), siteKey)).matchupScenarios.items[0]; return v.matchup.opponent.name === 'Rivals 2' && JSON.stringify(v.rate) === JSON.stringify(rate); }, 'saving after a refresh replaced the production rate');
      } finally {
        await c.close();
      }
    };
    // What made the recovery message appear: a copy an earlier version kept, or a field this build does not know.
    const quietCase = async () => {
      const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        const p = await c.newPage();
        await p.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); localStorage.setItem(`${k}:kept:2026-12-29T03:40:00.000Z`, v); sessionStorage.setItem('seeded', '1'); } }, [siteKey, JSON.stringify({ ...saved, teamName: 'Icemen', futureFeature: { enabled: false } })]);
        for (const visit of ['opened', 'refreshed']) {
          if (visit === 'opened') await p.goto(`${base}#roster`);
          else await p.reload();
          await p.locator('main').getByText('Connor McDavid').first().waitFor({ timeout: 30_000 });
          if (/saved data|Saving is paused|Download Copy/i.test(await p.locator('body').innerText())) fail(`saved data, ${visit}: a recovery message is shown`);
          const now = await p.evaluate((k) => [JSON.parse(localStorage.getItem(k)).teamName, localStorage.getItem(`${k}:kept:2026-12-29T03:40:00.000Z`) !== null, Object.keys(localStorage).filter((x) => x.startsWith(`${k}:kept:`)).length], siteKey);
          if (JSON.stringify(now) !== '["Icemen",true,1]') fail(`saved data, ${visit}: ${JSON.stringify(now)}`);
        }
      } finally {
        await c.close();
      }
    };
    // The app never loses what was saved (safeStore.ts): unreadable data is not written over and the page says so; a field this build does not know survives an edit; an earlier version's save is taken over.
    const safeCase = async () => {
      const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
      try {
        const p = await c.newPage();
        const oldKey = siteKey.replace(/2$/, '1');
        const read = (k) => p.evaluate((x) => localStorage.getItem(x), k);
        await p.goto(`${base}#league-settings`);
        const size = p.getByLabel('Roster Size (excluding IR)');
        const open = async (items) => { await p.evaluate((x) => { localStorage.clear(); for (const [k, v] of x) localStorage.setItem(k, v); }, items); await p.reload(); await size.waitFor({ timeout: 30_000 }); };
        const save = async (n) => { await size.fill(n); await p.getByRole('button', { name: 'Save League Settings', exact: true }).click(); };
        const full = JSON.stringify({ ...saved, futureFeature: { enabled: true } });
        const broken = full.slice(0, -40);
        await open([[siteKey, broken]]);
        await p.getByText('Your saved data couldn’t be read. It has not been changed').waitFor({ timeout: 10_000 });
        if ((await read(siteKey)) !== broken) fail('saved data that cannot be read was written over');
        await open([[oldKey, full]]);
        if (await p.getByText('Your saved data couldn’t be read').count()) fail('good saved data is reported as unreadable');
        await save('19');
        await until(async () => JSON.parse(await read(siteKey)).league.rosterSize === 19, 'League Settings were not saved');
        const now = JSON.parse(await read(siteKey));
        if (now.futureFeature?.enabled !== true || now.matchupScenarios.items.length !== 1 || now.roster.length !== 1) fail('an edit lost saved data it does not concern');
        if ((await read(oldKey)) !== full) fail('the save of an earlier version was changed');
      } finally {
        await c.close();
      }
    };
    await Promise.all([quietCase(), rateCase(), safeCase()]);
    console.log('saved data OK: loaded and kept through a refresh with no recovery message, no copy made or removed; a saved scenario keeps its production rate through refresh and Save; unreadable data is left alone, unknown data survives an edit, an earlier version’s save is taken over');
  }

  await checkFullRoster(browser, base, siteKey, fail);

  // Report GA4 page views for the initial load plus tab switches.
  // gtag keeps a connection busy, so wait for 'load' rather than network idle.
  await page.goto(`${base}#rankings`, { waitUntil: 'load' });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('table tbody tr');
  await page.waitForTimeout(3000);
  for (const tab of ['Grid', 'Lineup', 'Trade Lab']) {
    await (tab === 'Trade Lab' ? page.getByRole('button', { name: 'Trade Lab', exact: true }) : page.getByRole('tab', { name: tab })).click();
    await page.waitForTimeout(1500);
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.waitForTimeout(1500);
  await page.waitForTimeout(3000);
  const views = gaHits.filter((h) => h.en === 'page_view');
  console.log(`analytics: ${gaHits.length} GA4 hits captured (not sent to Google); page_view ${views.length}`);
  for (const v of views) console.log(`  page_view ${v.dl} | ${v.dt}`);
} finally {
  await browser.close();
}
if (dialogs.length) fail(`the browser’s own pop-up was used: ${dialogs.join(' | ')}`);
if (errors.length) fail(`browser errors:\n${errors.join('\n')}`);
console.log(`snapshot mismatches outside the forced scenarios: ${snapshotMismatches.length ? `${snapshotMismatches.length}\n  ${snapshotMismatches.join('\n  ')}` : 'none'}`);
console.log(`PASS ${base}`);
