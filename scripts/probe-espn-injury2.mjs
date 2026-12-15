// TEMPORARY diagnostic (Testing only, deleted after one run): is there a LIGHTWEIGHT ESPN request that carries injury status? Read-only; prints sizes and counts to the log.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const BASE = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/2027/players?scoringPeriodId=0';
const mine = JSON.parse(readFileSync('public/data/players.json', 'utf8')).players.filter((p) => p.espnId).map((p) => p.espnId);
const entriesOf = (b) => (Array.isArray(b) ? b : Array.isArray(b?.players) ? b.players : []);
async function run(label, view, filter, extraHeaders = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}${view ? `&view=${view}` : ''}`, { headers: { accept: 'application/json', 'accept-encoding': 'gzip', 'user-agent': 'playoff-planner injury probe', 'x-fantasy-filter': filter, ...extraHeaders } });
    const text = await res.text();
    let body; try { body = JSON.parse(text); } catch { /* */ }
    const list = entriesOf(body);
    const inj = list.reduce((a, p) => { const k = p.injuryStatus ?? 'absent'; a[k] = (a[k] ?? 0) + 1; return a; }, {});
    const h = (n) => res.headers.get(n) ?? '-';
    console.log(`\n[${label}] HTTP ${res.status} ${Date.now() - t0}ms decoded ${(text.length / 1e6).toFixed(2)}MB gzipped~${(gzipSync(text).length / 1e6).toFixed(2)}MB content-length=${h('content-length')} encoding=${h('content-encoding')} etag=${h('etag')} cache-control=${h('cache-control')} last-modified=${h('last-modified')} entries=${list.length}`);
    console.log(`  injuryStatus: ${JSON.stringify(inj)}  keys: ${[...new Set(list.slice(0, 50).flatMap((p) => Object.keys(p)))].sort().join(' ')}`);
    if (list.length) {
      const sizes = {};
      for (const p of list.slice(0, 300)) for (const [k, v] of Object.entries(p)) sizes[k] = (sizes[k] ?? 0) + JSON.stringify(v).length;
      console.log(`  bytes per key over first ${Math.min(300, list.length)}: ${JSON.stringify(Object.fromEntries(Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 6)))}`);
    }
    return list;
  } catch (e) { console.log(`\n[${label}] error ${e.message}`); return []; }
}
const idsFilter = (ids) => JSON.stringify({ players: { filterIds: { value: ids } } });
console.log('directory players with an ESPN id:', mine.length);
const j = JSON.stringify;
const ids50 = mine.slice(0, 50);
await run('L kona unwrapped filterIds (50)', 'kona_player_info', j({ filterIds: { value: ids50 } }));
await run('M kona unwrapped filterIds (all ours)', 'kona_player_info', j({ filterIds: { value: mine } }));
await run('N kona unwrapped filterActive + limit 100', 'kona_player_info', j({ filterActive: { value: true }, limit: 100 }));
await run('O kona unwrapped filterIds(50) + stats for 1 period', 'kona_player_info', j({ filterIds: { value: ids50 }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [] } }));
await run('P kona unwrapped filterIds(50) + filterStatsForSplitTypeIds []', 'kona_player_info', j({ filterIds: { value: ids50 }, filterStatsForSplitTypeIds: { value: [] }, filterStatsForSeasonIds: { value: [] } }));
await run('Q kona_playercard unwrapped filterIds(50)', 'kona_playercard', j({ filterIds: { value: ids50 } }));
await run('R kona_playercard unwrapped filterIds(all ours)', 'kona_playercard', j({ filterIds: { value: mine } }));
await run('S players_wl unwrapped filterIds(50)', 'players_wl', j({ filterIds: { value: ids50 } }));
await run('T players_wl + kona_player_info unwrapped filterActive', 'players_wl&view=kona_player_info', j({ filterActive: { value: true } }));
await run('U kona unwrapped filterInjured', 'kona_player_info', j({ filterActive: { value: true }, filterInjured: { value: true } }));
