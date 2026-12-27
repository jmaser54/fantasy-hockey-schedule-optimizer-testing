/**
 * Player Cards data probe (investigation only; writes only data-raw/goalie-probe/): per-game goalie shutouts and short-handed fields.
 *
 * Checks, for every regular-season game night of the season so far (NHL Stats REST, isGame=true):
 *  - whether goalie/summary rows carry an official per-game `shutouts` field (and the other fields we use);
 *  - whether skater/summary rows carry `shGoals` and whether evGoals + ppGoals + shGoals = goals in every row (so SHG / SHA can be derived);
 *  - how shootouts show up: team goalsFor (includes the shootout-winning goal) against the sum of skater goals, and whether a goalie's goalsAgainst includes a shootout goal;
 *  - how the official shutouts compare with the proposed derivation (sole goalie of the team, 0 goals against, 0 skater goals by the opponent, 60+ minutes),
 *    separately for shootout games and for games with a relief goalie;
 *  - the sum of the official per-game shutouts per goalie against the season report's `shutouts`.
 *
 *   SEASON=20262027 FROM=2026-09-29 node scripts/probe-goalie-games.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises';

const SEASON = process.env.SEASON ?? '20262027';
const FROM = process.env.FROM ?? `${SEASON.slice(0, 4)}-09-01`;
const TO = process.env.TO ?? new Date().toISOString().slice(0, 10);
const BASE = 'https://api.nhle.com/stats/rest/en';
const RAW = 'data-raw/goalie-probe';
const PAGE = 100;
const out = [];
const log = (s = '') => { out.push(s); console.log(s); };

async function getJson(url) {
  let last;
  for (let i = 0; i < 4; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fantasy-playoff-optimizer goalie probe' } });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      const body = await res.json();
      await new Promise((r) => setTimeout(r, 250));
      return body;
    } catch (e) { last = e; }
  }
  throw last;
}

async function rangeRows(path, sort2, from, to) {
  const rows = [];
  let total;
  for (let page = 0; page < 90; page++) { // the API serves at most 10000 rows per query, so callers keep date ranges short
    const p = new URLSearchParams({
      isAggregate: 'false', isGame: 'true', start: String(page * PAGE), limit: String(PAGE),
      sort: JSON.stringify([{ property: 'gameId', direction: 'ASC' }, { property: sort2, direction: 'ASC' }]),
      cayenneExp: `gameTypeId=2 and gameDate<="${to} 23:59:59" and gameDate>="${from}"`,
    });
    const body = await getJson(`${BASE}/${path}?${p}`);
    total ??= body.total;
    rows.push(...body.data);
    if (body.data.length < PAGE || rows.length >= total) break;
  }
  if (rows.length !== total) throw new Error(`${path} ${from}..${to}: ${rows.length} rows for total ${total}`);
  if (total >= 9900) throw new Error(`${path} ${from}..${to}: ${total} rows is too close to the 10000-row limit`);
  return rows;
}
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
async function gameRows(path, sort2) {
  const rows = [];
  for (let from = FROM; from <= TO; from = addDays(from, 10)) rows.push(...(await rangeRows(path, sort2, from, addDays(from, 9) > TO ? TO : addDays(from, 9))));
  return rows;
}

const by = (list, f) => { const m = new Map(); for (const r of list) { const k = f(r); (m.get(k) ?? m.set(k, []).get(k)).push(r); } return m; };

async function main() {
  log(`Goalie / short-handed probe: ${SEASON}, ${FROM}..${TO}`);
  const goalies = await gameRows('goalie/summary', 'playerId');
  const skaters = await gameRows('skater/summary', 'playerId');
  const teams = await gameRows('team/summary', 'teamId');
  log(`rows: goalie ${goalies.length}, skater ${skaters.length}, team ${teams.length}`);
  await mkdir(RAW, { recursive: true });
  await writeFile(`${RAW}/samples.json`, JSON.stringify({ goalie: goalies.slice(0, 3), skater: skaters.slice(0, 2), team: teams.slice(0, 2) }, null, 1));
  log(`goalie row fields: ${Object.keys(goalies[0]).join(', ')}`);
  log(`skater row fields: ${Object.keys(skaters[0]).join(', ')}`);
  log(`team row fields: ${Object.keys(teams[0]).join(', ')}`);

  // --- Short-handed fields
  const hasSh = skaters.every((r) => typeof r.shGoals === 'number');
  const ident = skaters.filter((r) => hasSh && r.evGoals + r.ppGoals + r.shGoals !== r.goals).length;
  const shDerived = skaters.filter((r) => r.goals - r.evGoals - r.ppGoals !== r.shGoals).length;
  const shpIdent = skaters.filter((r) => typeof r.shAssists === 'number' && r.shAssists !== r.shPoints - r.shGoals).length;
  log(`SKATER: shGoals present in every row: ${hasSh}; rows where evGoals+ppGoals+shGoals != goals: ${ident}; rows where goals-evGoals-ppGoals != shGoals: ${shDerived}; shAssists field present: ${'shAssists' in skaters[0]}; rows where shAssists != shPoints-shGoals: ${shpIdent}`);
  log(`SKATER: total shGoals ${skaters.reduce((a, r) => a + (r.shGoals ?? 0), 0)}, total shPoints ${skaters.reduce((a, r) => a + (r.shPoints ?? 0), 0)}`);

  // --- Goalies
  const hasSo = goalies.every((r) => typeof r.shutouts === 'number');
  log(`GOALIE: shutouts present in every row: ${hasSo}; values: ${JSON.stringify([...new Set(goalies.map((r) => r.shutouts))])}; fields gamesStarted/saves/shotsAgainst/goalsAgainst/timeOnIce/wins/losses/otLosses present: ${['gamesStarted', 'saves', 'shotsAgainst', 'goalsAgainst', 'timeOnIce', 'wins', 'losses', 'otLosses'].every((k) => k in goalies[0])}`);
  const goalieByGame = by(goalies, (r) => `${r.gameId}|${r.teamAbbrev}`);
  const skatersByGame = by(skaters, (r) => `${r.gameId}|${r.teamAbbrev}`);
  const teamsByGame = by(teams, (r) => String(r.gameId));
  const gameIds = [...new Set(goalies.map((r) => String(r.gameId)))].sort();
  const stats = { games: 0, shootout: 0, soGoalieRows: 0, so_official_1: 0, so_official_1_derivedA: 0, A_not_official: 0, official_not_A: 0, B_not_official: 0, official_not_B: 0, relief_games: 0, relief_official_1: 0, shootoutShutoutDisagree: [] };
  const gaIncl = { equalsSkaterGoals: 0, equalsGoalsFor: 0, other: 0 };
  const cases = [];
  for (const g of gameIds) {
    const trows = teamsByGame.get(g) ?? [];
    if (trows.length !== 2) continue;
    const abbrevs = [...new Set(goalies.filter((r) => String(r.gameId) === g).map((r) => r.teamAbbrev))];
    if (abbrevs.length !== 2) continue;
    stats.games++;
    const side = Object.fromEntries(abbrevs.map((t) => {
      const sk = (skatersByGame.get(`${g}|${t}`) ?? []).reduce((a, r) => a + r.goals, 0);
      const gls = goalieByGame.get(`${g}|${t}`) ?? [];
      const hr = gls[0]?.homeRoad;
      const tr = trows.find((x) => x.homeRoad === hr);
      return [t, { sk, gls, gf: tr?.goalsFor }];
    }));
    const shootout = abbrevs.some((t) => side[t].gf !== undefined && side[t].gf - side[t].sk === 1);
    if (shootout) stats.shootout++;
    for (const t of abbrevs) {
      const o = side[abbrevs.find((x) => x !== t)];
      const mine = side[t];
      const sole = mine.gls.length === 1;
      if (!sole) stats.relief_games++;
      for (const r of mine.gls) {
        const long = r.timeOnIce >= 3600;
        const A = sole && r.goalsAgainst === 0 && long;
        const Bd = A && o.sk === 0;
        const official = r.shutouts === 1;
        if (shootout) { stats.soGoalieRows++; if (official || A) cases.push({ g, t, official: r.shutouts, ga: r.goalsAgainst, oppSkaterGoals: o.sk, oppGoalsFor: o.gf, mineGoalsFor: mine.gf, sole, toi: r.timeOnIce }); }
        if (official) stats.so_official_1++;
        if (!sole && official) stats.relief_official_1++;
        if (A && !official) stats.A_not_official++;
        if (official && !A) stats.official_not_A++;
        if (Bd && !official) stats.B_not_official++;
        if (official && !Bd) stats.official_not_B++;
      }
      // Does a goalie's goalsAgainst include a shootout goal? Only for the side whose opponent scored the shootout-winning goal (opponent goalsFor = skater goals + 1).
      if (o.gf !== undefined && o.gf - o.sk === 1) {
        const ga = mine.gls.reduce((a, r) => a + r.goalsAgainst, 0);
        if (ga === o.sk) gaIncl.equalsSkaterGoals++;
        else if (ga === o.gf) gaIncl.equalsGoalsFor++;
        else gaIncl.other++;
      }
    }
  }
  log(`GAMES compared: ${stats.games}; shootout games (a team's goalsFor = skater goals + 1): ${stats.shootout}; games with a relief goalie (team side): ${stats.relief_games}`);
  log(`SHUTOUTS: official rows = 1: ${stats.so_official_1}; official=1 on a relief side: ${stats.relief_official_1}`);
  log(`  derivation A (sole goalie, 0 GA, 60+ min): A but not official: ${stats.A_not_official}; official but not A: ${stats.official_not_A}`);
  log(`  derivation B (A and opponent skater goals = 0): B but not official: ${stats.B_not_official}; official but not B: ${stats.official_not_B}`);
  log(`SHOOTOUT goalsAgainst, team total (sides that lost the shootout) equals the opposing skaters' goals (shootout goal NOT counted): ${gaIncl.equalsSkaterGoals}; equals the opposing goalsFor (shootout goal counted): ${gaIncl.equalsGoalsFor}; other: ${gaIncl.other}`);
  log(`SHOOTOUT games where a goalie has an official shutout or derivation A (${cases.length}): ${JSON.stringify(cases.slice(0, 12))}`);
  // --- Season cross-check
  try {
    const p = new URLSearchParams({ isAggregate: 'false', isGame: 'false', start: '0', limit: '100', sort: JSON.stringify([{ property: 'playerId', direction: 'ASC' }]), cayenneExp: `gameTypeId=2 and seasonId<=${SEASON} and seasonId>=${SEASON}` });
    const rows = [];
    for (let s = 0; s < 1000; s += 100) { p.set('start', String(s)); const b = await getJson(`${BASE}/goalie/summary?${p}`); rows.push(...b.data); if (b.data.length < 100) break; }
    const sum = new Map();
    for (const r of goalies) sum.set(String(r.playerId), (sum.get(String(r.playerId)) ?? 0) + (r.shutouts ?? 0));
    const bad = rows.filter((r) => (sum.get(String(r.playerId)) ?? 0) !== r.shutouts);
    log(`SEASON: ${rows.length} goalies; per-game official shutouts summed equal the season report's shutouts for ${rows.length - bad.length}; differ for ${bad.length}: ${JSON.stringify(bad.slice(0, 5).map((r) => [r.playerId, r.goalieFullName, r.shutouts, sum.get(String(r.playerId))]))}`);
    log(`SEASON: goalieFullName and teamAbbrevs present: ${'goalieFullName' in rows[0]} ${'teamAbbrevs' in rows[0]}`);
  } catch (e) { log(`season cross-check failed: ${e.message}`); }
  await writeFile(`${RAW}/report.txt`, out.join('\n'));
}
main().catch((e) => { log(`PROBE FAILED: ${e.stack ?? e}`); process.exitCode = 1; });
