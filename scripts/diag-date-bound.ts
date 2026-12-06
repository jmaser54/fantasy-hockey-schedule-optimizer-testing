// TEMPORARY read-only diagnostic (throwaway branch diag/date-bound-test). Does the NHL season-total endpoint honor a gameDate bound?
const BASE = 'https://api.nhle.com/stats/rest/en';
const SEASON = '20262027';
type J = Record<string, unknown>;
async function get(url: string): Promise<{ status: number; body: any }> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'diag' }, signal: AbortSignal.timeout(30000) });
      const text = await r.text();
      let body: unknown = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
      return { status: r.status, body };
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 1500)); }
  }
  throw last;
}
async function all(path: string, isGame: boolean, cayenne: string, sort: string[]): Promise<{ rows: J[]; total: number | null; status: number }> {
  const rows: J[] = []; let total: number | null = null; let status = 0;
  for (let p = 0; p < 100; p++) {
    const q = new URLSearchParams({ isAggregate: 'false', isGame: String(isGame), start: String(p * 100), limit: '100', sort: JSON.stringify(sort.map((property) => ({ property, direction: 'ASC' }))), cayenneExp: cayenne });
    const { status: s, body } = await get(`${BASE}/${path}?${q}`); status = s;
    if (s !== 200 || !body || !Array.isArray(body.data)) return { rows, total, status: s };
    total = body.total; rows.push(...body.data);
    if (body.data.length < 100 || rows.length >= body.total) break;
  }
  return { rows, total, status };
}
const base = 'gameTypeId=2 and seasonId<=20262027 and seasonId>=20262027';
const D = process.argv[2] ?? '2026-12-05'; // the day to peel off
const prev = new Date(Date.parse(D + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
const REPORTS: [string, string[], string[]][] = [
  ['skater/summary', ['playerId'], ['goals', 'assists', 'points', 'shots', 'penaltyMinutes', 'plusMinus', 'ppPoints', 'gameWinningGoals', 'gamesPlayed']],
  ['skater/realtime', ['playerId'], ['hits', 'blockedShots', 'gamesPlayed']],
  ['skater/faceoffwins', ['playerId'], ['totalFaceoffWins', 'totalFaceoffLosses', 'gamesPlayed']],
  ['goalie/summary', ['playerId'], ['gamesPlayed', 'gamesStarted', 'wins', 'losses', 'saves', 'shotsAgainst', 'goalsAgainst', 'shutouts']],
];
const lines: string[] = [];
const say = (s: string) => { lines.push(s); console.log(s); };
async function main() {
  say(`Peeling off ${D}; bound = games through ${prev}`);
  for (const [path, sort, fields] of REPORTS) {
    const U = await all(path, false, base, sort);
    const Bq = await all(path, false, `${base} and gameDate<="${prev} 23:59:59"`, sort);
    const Bd = await all(path, false, `${base} and gameDate<"${D}"`, sort);
    const G = await all(path, true, `gameTypeId=2 and gameDate<="${D} 23:59:59" and gameDate>="${D}"`, ['gameId', 'playerId']);
    say(`\n## ${path}: unbounded ${U.rows.length}/${U.total} (HTTP ${U.status}); <= "${prev} 23:59:59" ${Bq.rows.length}/${Bq.total} (HTTP ${Bq.status}); < "${D}" ${Bd.rows.length}/${Bd.total} (HTTP ${Bd.status}); game rows of ${D} ${G.rows.length}/${G.total}`);
    if (!Bq.rows.length) { say('bounded query returned no rows: filter unsupported or rejected'); continue; }
    const m = (rows: J[]) => new Map(rows.map((r) => [String(r.playerId), r]));
    const u = m(U.rows), b = m(Bq.rows), bd = m(Bd.rows);
    const rowsBy = new Map<string, J[]>(); for (const r of G.rows) rowsBy.set(String(r.playerId), [...(rowsBy.get(String(r.playerId)) ?? []), r]);
    say(`bounded(date-only) equals bounded(timestamp): ${JSON.stringify([...bd.entries()].map(([k, v]) => [k, v.gamesPlayed])) === JSON.stringify([...b.entries()].map(([k, v]) => [k, v.gamesPlayed]))}`);
    let ok = 0, bad = 0; const badEx: string[] = []; let unaffectedChanged = 0, newPlayers = 0;
    const gameField: Record<string, string> = { totalFaceoffWins: 'faceoffWins', totalFaceoffLosses: 'faceoffLosses' };
    for (const [id, ur] of u) {
      const br = b.get(id); const gr = rowsBy.get(id) ?? [];
      if (!br) { if (gr.length === Number(ur.gamesPlayed)) newPlayers++; else { bad++; badEx.push(`${id} absent from bounded but u.gp=${String(ur.gamesPlayed)} rows=${gr.length}`); } continue; }
      let good = true;
      for (const f of fields) {
        const diff = Number(ur[f] ?? 0) - Number(br[f] ?? 0);
        const gf = f === 'gamesPlayed' ? null : f;
        const sum = f === 'gamesPlayed' ? gr.length : gr.reduce((s, r) => s + Number(r[gf!] ?? r[gameField[f] ?? f] ?? 0), 0);
        if (diff !== sum) { good = false; if (badEx.length < 12) badEx.push(`${id} ${String(ur.skaterFullName ?? ur.goalieFullName)} ${f}: unbounded-bounded=${diff} rows=${sum}`); }
      }
      if (!gr.length && JSON.stringify(ur) !== JSON.stringify(br)) unaffectedChanged++;
      if (good) ok++; else bad++;
    }
    say(`players with total change == ${D} rows on every field: ${ok}; first-game-ever players absent from bounded: ${newPlayers}; mismatches: ${bad}; players with no ${D} game whose bounded row differs from unbounded (any field): ${unaffectedChanged}`);
    for (const e of badEx.slice(0, 12)) say('  ' + e);
    const ex = [...u.keys()].find((id) => (rowsBy.get(id) ?? []).length && b.get(id));
    if (ex) { const ur = u.get(ex)!, br = b.get(ex)!; say(`sample ${ex}: unbounded gp ${String(ur.gamesPlayed)} pts ${String(ur.points)}; bounded gp ${String(br.gamesPlayed)} pts ${String(br.points)}; row sample gameDate=${String(rowsBy.get(ex)![0]!.gameDate)}`); }
  }
  // gameId filters on the aggregate endpoint
  for (const [label, expr] of [['gameId=2026020464', `${base} and gameId=2026020464`], ['gameId in (2026020464,2026020465)', `${base} and gameId in (2026020464,2026020465)`], ['gameId<=2026020464', `${base} and gameId<=2026020464`]] as const) {
    const r = await all('skater/summary', false, expr, ['playerId']);
    const gp = r.rows.map((x) => Number(x.gamesPlayed));
    say(`\n${label}: HTTP ${r.status}, ${r.rows.length} rows (total ${r.total}); gamesPlayed range ${gp.length ? Math.min(...gp) + '..' + Math.max(...gp) : '-'}`);
  }
  // game date representation
  const g = await all('skater/summary', true, `gameTypeId=2 and gameDate<="${D} 23:59:59" and gameDate>="${D}"`, ['gameId', 'playerId']);
  say(`\ngameDate strings in ${D} rows: ${[...new Set(g.rows.map((r) => String(r.gameDate)))].join(', ')}; gameIds: ${new Set(g.rows.map((r) => String(r.gameId))).size}`);
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync('diag-out', { recursive: true }); writeFileSync('diag-out/report.txt', lines.join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
