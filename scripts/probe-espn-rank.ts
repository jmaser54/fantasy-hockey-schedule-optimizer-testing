/**
 * POS RK research probe (investigation only; writes only data-raw/espn-rank-probe/): what ESPN's own API says about player ratings and positional rank.
 * Reads the public ESPN Fantasy API (the same host the refresh already uses), the kona_player_info view, and reports:
 *  - which URL variants answer and what the player entries carry (`ratings`, `positionalRanking`, `totalRanking`, `totalRating`, the period keys);
 *  - how positionalRanking relates to defaultPositionId and to eligible slots (is it a rank among players of the same default position?);
 *  - ties, the size of each ranked population, and whether ranks are contiguous;
 *  - a rough comparison with our own season Player Rater under the default categories (context only: ESPN's league defaults are not our categories).
 *
 *   node --experimental-strip-types --no-warnings scripts/probe-espn-rank.ts
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { PlayerRaterFile, PlayersFile } from '../src/data/format.ts';
import { rateLeague } from '../src/domain/playerRater.ts';
import { positionRanks, type RankInput } from '../src/domain/positionRank.ts';
import { DEFAULT_SCORING } from '../src/domain/scoring.ts';

const SEASON = 2027;
const RAW = 'data-raw/espn-rank-probe';
const out: string[] = [];
const log = (s = '') => { out.push(s); console.log(s); };
const FILTER = JSON.stringify({ players: { filterActive: { value: true }, limit: 2500, sortPercOwned: { sortPriority: 1, sortAsc: false } } });

async function get(url: string, filter = FILTER): Promise<{ status: number; body?: any; bytes: number }> {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer espn rank probe', 'x-fantasy-filter': filter } });
    const text = await res.text();
    let body: any;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body, bytes: text.length };
  } catch (e) { log(`  fetch error ${(e as Error).message}`); return { status: 0, bytes: 0 }; }
}

async function main() {
  await mkdir(RAW, { recursive: true });
  const base = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl';
  const stats = '["002027","102027","012027","022027","032027","042027"]';
  const filters: [string, string][] = [
    ['active', FILTER],
    ['topPeriods', JSON.stringify({ players: { filterActive: { value: true }, limit: 400, sortPercOwned: { sortPriority: 1, sortAsc: false }, filterStatsForTopScoringPeriodIds: { value: 5, additionalValue: JSON.parse(stats) } } })],
    ['ranks', JSON.stringify({ players: { filterActive: { value: true }, limit: 400, sortPercOwned: { sortPriority: 1, sortAsc: false }, filterRanksForScoringPeriodIds: { value: [0] }, filterRanksForRankTypes: { value: ['STANDARD'] }, filterStatsForTopScoringPeriodIds: { value: 5, additionalValue: JSON.parse(stats) } } })],
  ];
  const variants = [
    `${base}/seasons/${SEASON}/players?scoringPeriodId=0&view=kona_player_info`,
    `${base}/seasons/${SEASON}/segments/0/leaguedefaults/3?view=kona_player_info`,
  ];
  let entries: any[] | undefined;
  const hasKey = (o: any, re: RegExp): string[] => (o && typeof o === 'object' ? Object.keys(o).filter((k) => re.test(k)) : []);
  for (const u of variants) for (const [fname, f] of filters) {
    const r = await get(u, f);
    const list = Array.isArray(r.body) ? r.body : Array.isArray(r.body?.players) ? r.body.players : undefined;
    const e0 = list?.[0];
    const inner = e0?.player ?? e0;
    log(`GET ${u.replace(base, '')} [${fname}] → HTTP ${r.status}, ${r.bytes} bytes, ${list ? list.length + ' entries' : 'no player list'}; entry keys: ${e0 ? Object.keys(e0).join(',') : '-'}; player keys with rating/rank: ${[...hasKey(e0, /rat|rank/i), ...hasKey(inner, /rat|rank/i)].join(',') || 'none'}`);
    if (list && list.length > 100 && [...hasKey(e0, /^ratings$/), ...hasKey(inner, /^ratings$/)].length && !entries) { entries = list; log(`Using ${u.replace(base, '')} [${fname}]`); }
  }
  if (!entries) { log('No variant returned players with a ratings object; nothing more to report.'); await writeFile(`${RAW}/report.txt`, out.join('\n')); return; }
  const pl = (e: any) => e.player ?? e;
  const p0 = entries[0];
  log(`entry keys: ${Object.keys(p0).join(', ')}`);
    log(`player keys: ${Object.keys(pl(p0)).join(', ')}`);
  const rt = (e: any) => e.ratings ?? e.player?.ratings;
  const withRatings = entries.filter((e) => rt(e));
  log(`entries with a ratings object: ${withRatings.length} of ${entries.length}`);
  if (withRatings[0]) log(`ratings sample (${pl(withRatings[0]).fullName}): ${JSON.stringify(rt(withRatings[0]))}`);
  const keys = new Set<string>();
  for (const e of withRatings) for (const k of Object.keys(rt(e))) keys.add(k);
  log(`ratings period keys: ${[...keys].join(', ')}`);
  await writeFile(`${RAW}/sample.json`, JSON.stringify(entries.slice(0, 3), null, 1));
  const players = JSON.parse(await readFile('public/data/players.json', 'utf8')) as PlayersFile;
  const rater = JSON.parse(await readFile('public/data/player-rater.json', 'utf8')) as PlayerRaterFile;
  const byEspn = new Map(players.players.filter((p) => p.espnId !== undefined).map((p) => [p.espnId!, p]));

  for (const period of [...keys].sort()) {
    const rows = withRatings.map((e) => ({ id: pl(e).id as number, name: pl(e).fullName as string, def: pl(e).defaultPositionId as number, slots: pl(e).eligibleSlots as number[], r: rt(e)[period] })).filter((x) => x.r && typeof x.r.totalRating === 'number');
    log(`--- period ${period}: ${rows.length} players with totalRating`);
    const byDef = new Map<number, typeof rows>();
    for (const x of rows) (byDef.get(x.def) ?? byDef.set(x.def, []).get(x.def)!).push(x);
    for (const [def, list] of [...byDef].sort((a, b) => a[0] - b[0])) {
      const ranks = list.map((x) => x.r.positionalRanking).filter((v: unknown): v is number => typeof v === 'number');
      const uniq = new Set(ranks);
      const sorted = [...list].sort((a, b) => b.r.totalRating - a.r.totalRating);
      const consistent = sorted.every((x, i) => i === 0 || sorted[i - 1]!.r.totalRating === x.r.totalRating || sorted[i - 1]!.r.positionalRanking <= x.r.positionalRanking);
      const ties = new Set(list.map((x) => x.r.totalRating)).size !== list.length;
      log(`  defaultPositionId ${def}: ${list.length} players, positionalRanking ${Math.min(...ranks)}..${Math.max(...ranks)}, ${uniq.size} distinct values, ordered by totalRating: ${consistent}, equal ratings present: ${ties}; top 5: ${sorted.slice(0, 5).map((x) => `${x.name} ${x.r.totalRating.toFixed(2)} (pos ${x.r.positionalRanking}, total ${x.r.totalRanking})`).join('; ')}`);
    }
    const multi = rows.filter((x) => x.slots.filter((s) => s <= 6).length > 1);
    log(`  entries with several position slots (slots <= 6): ${multi.length}; examples: ${multi.slice(0, 4).map((x) => `${x.name} def ${x.def} slots ${x.slots.join('/')} pos ${x.r.positionalRanking}`).join('; ')}`);
    const totalRanks = rows.map((x) => x.r.totalRanking).filter((v: unknown): v is number => typeof v === 'number');
    log(`  totalRanking ${Math.min(...totalRanks)}..${Math.max(...totalRanks)}, ${new Set(totalRanks).size} distinct of ${totalRanks.length}`);
  }
  // Rough comparison with our season Player Rater under the default categories.
  const ours = rateLeague(rater, DEFAULT_SCORING);
  const pairs: [number, number, string][] = [];
  for (const e of withRatings) {
    const p = byEspn.get(pl(e).id);
    const v = p?.nhlId !== undefined ? ours.byId.get(`nhl-${p.nhlId}`)?.pr : undefined;
    const r = rt(e)['0']?.totalRating;
    if (typeof v === 'number' && typeof r === 'number') pairs.push([v, r, p!.name]);
  }
  const rank = (a: number[]) => { const idx = a.map((v, i) => [v, i] as const).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); idx.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rank(pairs.map((x) => x[0]));
  const rb = rank(pairs.map((x) => x[1]));
  const n = pairs.length;
  const d2 = ra.reduce((s, v, i) => s + (v - rb[i]) ** 2, 0);
  log(`our season PR (default categories) vs ESPN period-0 totalRating: ${n} players matched by ESPN id, Spearman ${(1 - (6 * d2) / (n * (n * n - 1))).toFixed(3)} (context only: ESPN's league-default categories are not ours)`);
  // Positional rank: ESPN's positionalRanking (season, by default position) against our POS RK at that position (eligibility-based population), default categories.
  const eligibility = new Map(players.players.filter((p) => p.nhlId !== undefined).map((p) => [p.nhlId!, p]));
  const inputs: RankInput[] = [...ours.byId].map(([key, v]) => { const el = eligibility.get(Number(key.slice(4))); return { id: key, kind: v.kind, positions: v.kind === 'goalie' ? ['G'] : (el?.positions ?? []), value: v.pr }; });
  const mine = positionRanks(inputs);
  const posOf: Record<number, 'C' | 'LW' | 'RW' | 'D' | 'G'> = { 1: 'C', 2: 'LW', 3: 'RW', 4: 'D', 5: 'G' };
  for (const [def, pos] of Object.entries(posOf)) {
    const rows: { name: string; espn: number; ours: number }[] = [];
    for (const e of withRatings) {
      if (pl(e).defaultPositionId !== Number(def)) continue;
      const er = rt(e)['0'];
      if (!er || !(er.positionalRanking > 0)) continue;
      const p = byEspn.get(pl(e).id);
      const r = p?.nhlId !== undefined ? mine.get(`nhl-${p.nhlId}`)?.all.find((x) => x.pos === pos) : undefined;
      if (r) rows.push({ name: pl(e).fullName, espn: er.positionalRanking, ours: r.rank });
    }
    const ra2 = rank(rows.map((x) => x.espn));
    const rb2 = rank(rows.map((x) => x.ours));
    const m = rows.length;
    const dd = ra2.reduce((acc, v, i) => acc + (v - rb2[i]) ** 2, 0);
    const topE = new Set(rows.filter((x) => x.espn <= 10).map((x) => x.name));
    const topO = new Set(rows.filter((x) => x.ours <= 10).map((x) => x.name));
    const overlap = [...topE].filter((x) => topO.has(x)).length;
    log(`POS RK vs ESPN positionalRanking, ${pos}: ${m} matched players, Spearman ${(1 - (6 * dd) / (m * (m * m - 1))).toFixed(3)}, top-10 overlap ${overlap}/10, median |rank difference| ${[...rows.map((x) => Math.abs(x.espn - x.ours))].sort((a, b) => a - b)[Math.floor(m / 2)]}; ESPN top 6 → ours: ${rows.sort((a, b) => a.espn - b.espn).slice(0, 6).map((x) => `${x.name} ${x.espn}→${x.ours}`).join('; ')}`);
  }
  await writeFile(`${RAW}/report.txt`, out.join('\n'));
}
main().catch((e) => { log(`PROBE FAILED: ${e.stack ?? e}`); process.exitCode = 1; });
