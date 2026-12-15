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
await run('A control players_wl', 'players_wl', JSON.stringify({ filterActive: { value: true } }));
await run('B kona unwrapped filterActive', 'kona_player_info', JSON.stringify({ filterActive: { value: true } }));
await run('C kona wrapped filterActive limit 2000', 'kona_player_info', JSON.stringify({ players: { filterActive: { value: true }, limit: 2000 } }));
await run('D kona filterIds (all our ESPN ids)', 'kona_player_info', idsFilter(mine));
await run('E kona filterIds (50 ids)', 'kona_player_info', idsFilter(mine.slice(0, 50)));
await run('F kona filterStatus ONTEAM+FREEAGENT+WAIVERS', 'kona_player_info', JSON.stringify({ players: { filterStatus: { value: ['FREEAGENT', 'WAIVERS', 'ONTEAM'] }, filterSlotIds: { value: [0, 1, 2, 3, 4, 5] }, limit: 2000 } }));
await run('G kona_playercard (50 ids)', 'kona_playercard', idsFilter(mine.slice(0, 50)));
await run('H players_wl + kona_player_info (50 ids)', 'players_wl&view=kona_player_info', idsFilter(mine.slice(0, 50)));
await run('I no view, 50 ids', '', idsFilter(mine.slice(0, 50)));
await run('J players_wl with filterIds (50)', 'players_wl', idsFilter(mine.slice(0, 50)));
await run('K kona filterInjured?', 'kona_player_info', JSON.stringify({ players: { filterInjured: { value: true }, limit: 500 } }));
