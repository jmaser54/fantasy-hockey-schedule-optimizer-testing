// TEMPORARY read-only diagnostic: club-schedule shape + bounded Insights season reports.
const BASE = 'https://api.nhle.com/stats/rest/en';
async function j(url: string) { const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json() as Promise<any>; }
async function all(path: string, isGame: boolean, cayenne: string, sort: string[]) {
  const rows: any[] = [];
  for (let p = 0; p < 60; p++) {
    const q = new URLSearchParams({ isAggregate: 'false', isGame: String(isGame), start: String(p * 100), limit: '100', sort: JSON.stringify(sort.map((property) => ({ property, direction: 'ASC' }))), cayenneExp: cayenne });
    const b = await j(`${BASE}/${path}?${q}`); rows.push(...b.data); await new Promise((r) => setTimeout(r, 400));
    if (b.data.length < 100 || rows.length >= b.total) break;
  }
  return rows;
}
async function main() {
  const cs = await j('https://api-web.nhle.com/v1/club-schedule-season/PIT/20262027');
  const states: Record<string, number> = {};
  for (const g of cs.games) { const k = `${g.gameType}|${g.gameState}|${g.gameScheduleState}`; states[k] = (states[k] ?? 0) + 1; }
  console.log('CLUB states', JSON.stringify(states));
  const g0 = cs.games[0]; console.log('CLUB keys', Object.keys(g0).join(','), 'sample', JSON.stringify({ id: g0.id, gameDate: g0.gameDate, gameState: g0.gameState, gameScheduleState: g0.gameScheduleState, startTimeUTC: g0.startTimeUTC }));
  const base = 'gameTypeId=2 and seasonId<=20262027 and seasonId>=20262027';
  const D = '2026-12-05', prev = '2026-12-04';
  for (const [path, key] of [['skater/scoringpergame', 'playerId'], ['skater/timeonice', 'playerId'], ['skater/powerplay', 'playerId'], ['team/summary', 'teamId'], ['team/powerplay', 'teamId']] as const) {
    const U = await all(path, false, base, [key]);
    const B = await all(path, false, `${base} and gameDate<="${prev} 23:59:59"`, [key]);
    const G = await all(path, true, `gameTypeId=2 and gameDate<="${D} 23:59:59" and gameDate>="${D}"`, ['gameId', key]);
    const gpBy = new Map<string, number>(); for (const r of G) gpBy.set(String(r[key]), (gpBy.get(String(r[key])) ?? 0) + 1);
    const bm = new Map(B.map((r) => [String(r[key]), r])); let ok = 0, bad = 0, same = 0, unaffectedChanged = 0;
    for (const r of U) { const id = String(r[key]); const b = bm.get(id); const n = gpBy.get(id) ?? 0; if (!b) { if (Number(r.gamesPlayed) === n) ok++; else bad++; continue; } if (Number(r.gamesPlayed) - Number(b.gamesPlayed) === n) ok++; else bad++; if (!n && JSON.stringify(r) !== JSON.stringify(b)) unaffectedChanged++; if (n && JSON.stringify(r) === JSON.stringify(b)) same++; }
    console.log(`INSIGHTS ${path}: unbounded ${U.length}, bounded ${B.length}, day rows ${G.length}; GP diff == day games for ${ok}, not for ${bad}; affected rows identical to unbounded ${same}; unaffected rows that changed ${unaffectedChanged}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
