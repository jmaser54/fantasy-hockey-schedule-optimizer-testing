/**
 * Read-only diagnostic (2026-12-04): for skaters whose season totals differ from the sum of their game logs, compare the NHL's own
 * sources game by game: Stats REST season aggregate, Stats REST per-game rows, api-web player game log and api-web boxscore.
 * Writes nothing to the repository or the site; prints to the job log and saves a JSON report as an artifact.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
const SEASON = process.env.SEASON ?? '20262027';
const FROM = process.env.FROM ?? '2026-11-20';
const PLAYERS = JSON.parse(process.env.PLAYERS ?? '[[8474568,"Luke Schenn"],[8475314,"Anders Lee"],[8476374,"Sean Kuraly"],[8476460,"Mark Scheifele"],[8477409,"Carter Verhaeghe"],[8477933,"Sam Reinhart"],[8477935,"Sam Bennett"],[8478440,"Dylan Strome"],[8478444,"Brock Boeser"],[8480355,"Mark Kastelic"],[8481043,"Cole Koepke"],[8483457,"Lane Hutson"],[8485366,"Matthew Schaefer"]]');
const STATS = 'https://api.nhle.com/stats/rest/en';
const WEB = 'https://api-web.nhle.com/v1';
const get = async (url) => {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer diagnostic' } });
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 429) return { error: 'HTTP ' + r.status };
    } catch (e) { if (i === 2) return { error: e.message }; }
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  return { error: 'failed' };
};
const rest = (report, id, game) => get(STATS + '/skater/' + report + '?' + new URLSearchParams({ isAggregate: 'false', isGame: String(game), start: '0', limit: '100', cayenneExp: 'gameTypeId=2 and seasonId=' + SEASON + ' and playerId=' + id + (game ? ' and gameDate>="' + FROM + '"' : '') }));
const out = { at: new Date().toISOString(), players: [] };
const boxes = new Map();
const box = async (gameId) => { if (!boxes.has(gameId)) boxes.set(gameId, await get(WEB + '/gamecenter/' + gameId + '/boxscore')); return boxes.get(gameId); };
for (const [id, name] of PLAYERS) {
  const [sumAgg, rtAgg, sumGame, rtGame, glog] = await Promise.all([rest('summary', id, false), rest('realtime', id, false), rest('summary', id, true), rest('realtime', id, true), get(WEB + '/player/' + id + '/game-log/' + SEASON + '/2')]);
  const agg = { shots: sumAgg.data?.[0]?.shots ?? null, blocks: rtAgg.data?.[0]?.blockedShots ?? null, gp: sumAgg.data?.[0]?.gamesPlayed ?? null };
  const rows = new Map();
  for (const r of sumGame.data ?? []) rows.set(r.gameId, { date: r.gameDate, restShots: r.shots });
  for (const r of rtGame.data ?? []) rows.set(r.gameId, { ...(rows.get(r.gameId) ?? { date: r.gameDate }), restBlocks: r.blockedShots });
  for (const g of glog.gameLog ?? []) if (g.gameDate >= FROM) rows.set(g.gameId, { ...(rows.get(g.gameId) ?? { date: g.gameDate }), webShots: g.shots });
  const games = [];
  for (const [gameId, v] of [...rows].sort((a, b) => a[1].date.localeCompare(b[1].date))) {
    const b = await box(gameId);
    const p = [...(b.playerByGameStats?.awayTeam?.forwards ?? []), ...(b.playerByGameStats?.awayTeam?.defense ?? []), ...(b.playerByGameStats?.homeTeam?.forwards ?? []), ...(b.playerByGameStats?.homeTeam?.defense ?? [])].find((x) => x.playerId === Number(id));
    games.push({ gameId, ...v, boxShots: p?.sog ?? null, boxBlocks: p?.blockedShots ?? null, boxError: b.error });
  }
  // The published game log (this checkout's public/data) against what the NHL reports now, game by game (log columns: date, team, #, opp, p/m/u, then g a ppp ppg shg shp sog hit blk ...).
  const pub = JSON.parse(await readFile('public/data/gamelogs/' + id + '.json', 'utf8')).games.filter((x) => x[4] === 'p');
  const stale = [];
  for (const g of games) {
    const row = pub.find((x) => x[0] === g.date);
    const nhlShots = g.boxShots ?? g.restShots, nhlBlocks = g.boxBlocks ?? g.restBlocks;
    if (!row) stale.push('  PUBLISHED LOG HAS NO ROW for ' + g.date + ' game ' + g.gameId);
    else if (row[11] !== nhlShots || row[13] !== nhlBlocks) stale.push('  STALE ' + g.date + ' game ' + g.gameId + ': published shots ' + row[11] + ' / blocks ' + row[13] + '  vs NHL now shots ' + nhlShots + ' / blocks ' + nhlBlocks);
  }
  const sumShots = games.reduce((a, g) => a + (g.restShots ?? 0), 0);
  const diff = games.filter((g) => new Set([g.restShots, g.webShots, g.boxShots].filter((x) => x !== undefined && x !== null)).size > 1 || new Set([g.restBlocks, g.boxBlocks].filter((x) => x !== undefined && x !== null)).size > 1);
  out.players.push({ id, name, season: agg, games, errors: [sumAgg.error, rtAgg.error, sumGame.error, rtGame.error, glog.error].filter(Boolean) });
  console.log('\n' + name + ' (' + id + ') season aggregate: shots ' + agg.shots + ', blocks ' + agg.blocks + ', GP ' + agg.gp + (diff.length ? '' : '  | all ' + games.length + ' games since ' + FROM + ' agree across sources'));
  for (const t of stale) console.log(t);
  for (const g of diff) console.log('  DIFF ' + g.date + ' game ' + g.gameId + ': stats-rest shots ' + g.restShots + ' | api-web game-log ' + g.webShots + ' | boxscore ' + g.boxShots + ' ;; blocks stats-rest ' + g.restBlocks + ' | boxscore ' + g.boxBlocks);
}
await mkdir('data-raw/diagnose-shots', { recursive: true });
await writeFile('data-raw/diagnose-shots/report.json', JSON.stringify(out, null, 1));
