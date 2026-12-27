/**
 * ESPN Player Rater parity probe (investigation only; writes only data-raw/espn-rank-probe/). Run by the "Probe NHL stats API" workflow, since the dev container can't reach ESPN.
 * For ESPN's public league-default views it prints the scoring categories ESPN rates with, and dumps each player's ESPN season stats, ratings and positions (gzip + base64 between
 * markers), so our Player Rater formula can be compared with ESPN's `totalRating` on ESPN's own inputs, for every player. No league, account or user data is read.
 * (Replaces the 2026-12-02 POS RK research probe; its findings are in docs/PROJECT_SOURCE_OF_TRUTH.md §M.)
 *
 *   node --experimental-strip-types --no-warnings scripts/probe-espn-rank.ts
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const SEASON = 2027;
const RAW = 'data-raw/espn-rank-probe';
const BASE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/${SEASON}/segments/0/leaguedefaults`;
const FILTER = JSON.stringify({ players: { filterActive: { value: true }, limit: 2500, sortPercOwned: { sortPriority: 1, sortAsc: false } } });

async function get(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer espn rank probe', 'x-fantasy-filter': FILTER } });
  console.log(`GET ${url.replace(BASE, '')} -> HTTP ${res.status}`);
  if (!res.ok) return undefined;
  return res.json();
}

async function main() {
  await mkdir(RAW, { recursive: true });
  const out: any = { fetchedAt: new Date().toISOString(), views: {} };
  for (const id of [1, 2, 3, 4, 5]) {
    const settings = (await get(`${BASE}/${id}?view=mSettings`))?.settings;
    if (!settings) continue;
    const scoring = settings.scoringSettings;
    console.log(`leaguedefaults/${id}: "${settings.name}" type ${scoring?.scoringType}; items ${JSON.stringify(scoring?.scoringItems?.map((i: any) => [i.statId, i.points, i.isReverseItem]))}; rosterSlots ${JSON.stringify(settings.rosterSettings?.lineupSlotCounts)}; size ${settings.size}`);
    out.views[id] = { scoring, size: settings.size, slots: settings.rosterSettings?.lineupSlotCounts };
  }
  for (const id of Object.keys(out.views)) {
    const body = await get(`${BASE}/${id}?view=kona_player_info`);
    const list: any[] = body?.players ?? [];
    if (!list.length) continue;
    const first = list[0];
    console.log(`view ${id}: ${list.length} players; rating object keys ${Object.keys(first.ratings?.['0'] ?? {}).join(',')}; stat entries ${JSON.stringify((first.player.stats ?? []).map((s: any) => [s.id, s.statSourceId, s.statSplitTypeId, Object.keys(s).join('/')]))}`);
    out.views[id].players = list.map((e) => {
      const p = e.player;
      // Season and the rolling splits of actual statistics (statSourceId 0).
      const stats: Record<string, Record<string, number>> = {};
      for (const s of p.stats ?? []) if (s.statSourceId === 0 && s.seasonId === SEASON) stats[s.id] = s.stats ?? {};
      return { id: p.id, n: p.fullName, d: p.defaultPositionId, s: p.eligibleSlots, r: e.ratings, st: stats };
    });
  }
  const json = JSON.stringify(out);
  await writeFile(`${RAW}/parity.json`, json);
  // Views that carry identical players and ratings are printed once.
  const seen = new Map<string, string>();
  const slim: any = { fetchedAt: out.fetchedAt, views: {} };
  for (const [id, v] of Object.entries<any>(out.views)) {
    const key = JSON.stringify(v.players?.map((p: any) => [p.id, p.r?.['0']?.totalRating]) ?? null);
    const same = seen.get(key);
    if (!same) seen.set(key, id);
    slim.views[id] = same ? { ...v, players: undefined, samePlayersAs: same } : v;
  }
  const b64 = gzipSync(JSON.stringify(slim), { level: 9 }).toString('base64');
  console.log(`===PARITY-BEGIN ${b64.length}===`);
  for (let i = 0; i < b64.length; i += 4000) console.log(`~${b64.slice(i, i + 4000)}`);
  console.log('===PARITY-END===');
}
main().catch((e) => { console.log(`PROBE FAILED: ${e.stack ?? e}`); process.exitCode = 1; });
