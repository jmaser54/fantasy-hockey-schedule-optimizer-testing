// Builds data.json from the app's own real data (schedule.json) and values scraped from the running app
// (scraped.json: Player Rankings / My Players rows, next-week Schedules table). Mockup-only helper.
import fs from 'fs';
const [,, scrapedPath, outPath] = process.argv;
const sc = JSON.parse(fs.readFileSync(scrapedPath));
const sched = JSON.parse(fs.readFileSync('public/data/schedule.json'));
const days = ['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06'];
const perTeam = {};
for (const g of sched.games) if (days.includes(g.date)) for (const t of [g.home, g.away]) (perTeam[t] ??= Array(7).fill(0))[days.indexOf(g.date)] = 1;
const perNight = days.map((d) => sched.games.filter((g) => g.date === d).length);
const teams = sc.sched.map((r) => {
  const [abbr, ...n] = r[1].split(' ');
  return { rank: +r[0], abbr, name: n.join(' '), games: +r[2], light: +r[3], yours: r[4] === '–' ? 0 : +r[4], days: perTeam[abbr] ?? Array(7).fill(0) };
});
const cell = (s) => { if (s === '—' || s == null) return null; const [n, a] = s.split('|'); return { n, a: a ?? null }; };
const mineNames = new Set(sc.mine.map((r) => r[0].split('|')[0]));
const mk = (r, o, isMine = false) => {
  const [name, pt] = r[o + 0].split('|'); const [pos, team] = pt.split(' · ');
  const c = r.slice(o + 1);
  return { name, pos, team, gp: +c[0], s: Object.fromEntries(['G','A','P','PPP','SHP','SOG','HIT','BLK','PIM','FOW'].map((k, i) => [k, cell(c[1 + i])])),
    pm: c[11], toi: c[12], ...(isMine ? { w: '—', sv: '—', gaa: '—', svp: '—', pr: cell(c[16]), rost: c[17] } : { w: c[13], sv: c[14], gaa: c[15], svp: c[16], pr: cell(c[20]), rost: c[21] }), mine: mineNames.has(name) };
};
const rank = sc.rank.filter((r) => r[1]?.includes('|')).map((r) => ({ rank: +r[0], ...mk(r, 1) }));
const mine = sc.mine.filter((r) => r[0]?.includes('|')).map((r) => mk(r, 0, true));
fs.writeFileSync(outPath, JSON.stringify({ range: 'Nov 30 – Dec 6, 2026', days, perNight, teams, rank, mine, asOf: '2026-11-29', gpBench: 29 }, null, 0));
console.log(teams.length, rank.length, mine.length, perNight, rank[1]);
