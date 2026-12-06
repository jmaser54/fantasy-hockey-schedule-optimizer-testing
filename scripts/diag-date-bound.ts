// TEMPORARY read-only diagnostic (throwaway branch). Composite bounds on the season-total endpoint.
const BASE = 'https://api.nhle.com/stats/rest/en';
async function page(path: string, isGame: boolean, cayenne: string, start: number) {
  const q = new URLSearchParams({ isAggregate: 'false', isGame: String(isGame), start: String(start), limit: '100', sort: JSON.stringify([{ property: 'playerId', direction: 'ASC' }]), cayenneExp: cayenne });
  const url = `${BASE}/${path}?${q}`;
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  const t = await r.text(); let b: any = null; try { b = JSON.parse(t); } catch { b = t.slice(0, 160); }
  return { status: r.status, body: b, urlLen: url.length };
}
async function all(path: string, cayenne: string) {
  const rows: any[] = []; let st = 0, len = 0, total: any = null;
  for (let p = 0; p < 60; p++) { const r = await page(path, false, cayenne, p * 100); st = r.status; len = r.urlLen; if (!r.body?.data) return { rows, st, len, total, err: JSON.stringify(r.body).slice(0, 160) }; total = r.body.total; rows.push(...r.body.data); if (r.body.data.length < 100 || rows.length >= total) break; }
  return { rows, st, len, total, err: '' };
}
const gp = (rows: any[]) => rows.reduce((s, r) => s + Number(r.gamesPlayed), 0);
async function main() {
  const base = 'gameTypeId=2 and seasonId<=20262027 and seasonId>=20262027';
  const U = await all('skater/summary', base);
  const through5 = await all('skater/summary', `${base} and gameDate<="2026-12-05 23:59:59"`);
  console.log(`unbounded ${U.rows.length} rows, sum GP ${gp(U.rows)}; through Dec 5 ${through5.rows.length}, sum GP ${gp(through5.rows)}`);
  // Dec 5 ids from per-game rows
  const g = await page('skater/summary', true, 'gameTypeId=2 and gameDate<="2026-12-05 23:59:59" and gameDate>="2026-12-05"', 0);
  const ids = [...new Set((g.body.data as any[]).map((r) => r.gameId))];
  console.log('Dec 5 gameIds from first page:', ids.join(','));
  const three = ids.slice(0, 3);
  const notIn = await all('skater/summary', `${base} and gameDate<="2026-12-05 23:59:59" and gameId not in (${three.join(',')})`);
  console.log(`through Dec 5 excluding ${three.length} games via "gameId not in": HTTP ${notIn.st} ${notIn.err} rows ${notIn.rows.length}, sum GP ${gp(notIn.rows)} (expected ${gp(through5.rows) - 36 * 0} minus the players of those games)`);
  const diffGp = gp(through5.rows) - gp(notIn.rows);
  console.log(`GP removed by excluding ${three.length} games: ${diffGp} (each game has ~36 skaters => ~${three.length * 36})`);
  const orExpr = await all('skater/summary', `${base} and (gameDate<"2026-12-05" or gameId in (${three.join(',')}))`);
  console.log(`(gameDate<"2026-12-05" or gameId in (${three.length} ids)): HTTP ${orExpr.st} ${orExpr.err} rows ${orExpr.rows.length}, sum GP ${gp(orExpr.rows)}; bounded<Dec5 GP = ${gp((await all('skater/summary', `${base} and gameDate<"2026-12-05"`)).rows)}`);
  // long id list
  const bigIds = Array.from({ length: 420 }, (_, i) => 2026020001 + i).join(',');
  const big = await all('skater/summary', `${base} and gameId in (${bigIds})`);
  console.log(`gameId in (420 ids): HTTP ${big.st} ${big.err} urlLen ${big.len} rows ${big.rows.length}, sum GP ${gp(big.rows)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
