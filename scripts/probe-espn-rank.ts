/**
 * ESPN timing probe (read-only; no league, account or user data). One reading of ESPN's public league-default view: response headers, league
 * status, season stats, per-game stats with their scoring period, and Player Rater ratings, dumped gzip + base64 between markers.
 * Findings: docs/PROJECT_SOURCE_OF_TRUTH.md §K.
 */
import { gzipSync } from 'node:zlib';
const ROOT = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/2027';
const BASE = `${ROOT}/segments/0/leaguedefaults/3`;
const FILTER = JSON.stringify({ players: { filterActive: { value: true }, limit: 2500, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
async function get(url: string, filter = false) {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer espn timing probe', ...(filter ? { 'x-fantasy-filter': FILTER } : {}) } });
  const h = Object.fromEntries([...res.headers].filter(([k]) => /date|modified|cache|age|etag|expires|x-fantasy/i.test(k)));
  console.log(`GET ${url.replace(ROOT, '')} -> ${res.status} at ${new Date().toISOString()} headers ${JSON.stringify(h)}`);
  return res.ok ? res.json() : undefined;
}
const season: any = await get(ROOT);
console.log('season keys', JSON.stringify(Object.fromEntries(Object.entries(season ?? {}).filter(([, v]) => typeof v !== 'object'))), 'currentScoringPeriod', JSON.stringify(season?.currentScoringPeriod));
const status: any = await get(`${BASE}?view=mStatus`);
console.log('status', JSON.stringify({ scoringPeriodId: status?.scoringPeriodId, status: status?.status }).slice(0, 1500));
const body: any = await get(`${BASE}?view=kona_player_info`, true);
const players = (body?.players ?? []).map((e: any) => ({
  id: e.player.id, n: e.player.fullName, d: e.player.defaultPositionId, r: e.ratings,
  s: e.player.stats?.find((s: any) => s.id === '002027')?.stats,
  g: (e.player.stats ?? []).filter((s: any) => s.statSourceId === 0 && s.statSplitTypeId === 5 && s.seasonId === 2027).map((s: any) => [s.scoringPeriodId, s.externalId, s.stats]).sort((a: any, b: any) => b[0] - a[0]).slice(0, 4),
}));
const b64 = gzipSync(JSON.stringify({ at: new Date().toISOString(), players }), { level: 9 }).toString('base64');
console.log(`===PARITY-BEGIN ${b64.length}===`);
for (let i = 0; i < b64.length; i += 4000) console.log(`~${b64.slice(i, i + 4000)}`);
console.log('===PARITY-END===');
