// TEMPORARY read-only diagnostic: ET start times of upcoming games.
const et = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
async function main() {
  for (const d of ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']) {
    const r = await fetch(`https://api-web.nhle.com/v1/schedule/${d}`, { headers: { accept: 'application/json' } });
    const b: any = await r.json();
    const day = (b.gameWeek ?? []).find((x: any) => x.date === d);
    const games = (day?.games ?? []).filter((g: any) => g.gameType === 2).map((g: any) => `${g.awayTeam.abbrev}@${g.homeTeam.abbrev} ${et(g.startTimeUTC).slice(11)} ET [${g.startTimeUTC.slice(11, 16)}Z] ${g.gameState}`).sort();
    console.log(`DAY ${d}: ${games.length} games\n  ` + games.join('\n  '));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
