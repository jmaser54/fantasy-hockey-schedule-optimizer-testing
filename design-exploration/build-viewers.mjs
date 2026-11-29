// Review pages: index.html (overview) and a/b/c.html (one per direction: desktop + phone mockups side by side).
import fs from 'fs';
import { esc } from './common.mjs';
const H = JSON.parse(fs.readFileSync(new URL('./heights.json', import.meta.url)));
const DIRS = {
  a: { name: 'Broadcast', tag: 'Arena-night scoreboard', landing: 'Schedule-first: today’s Games Optimizer landing, rebuilt as a scoreboard',
    sw: ['#0a1a33', '#1568ff', '#38b6ff', '#e8302b', '#0fa26a', '#e4efff'], type: 'Barlow Condensed headlines and numerals · Inter body',
    bullets: ['Deep navy header and hero band with a red/ice goal-light stripe: strong contrast, no gray page.', 'Teams grouped under “4 GAMES / 3 GAMES / 2 GAMES” tier headers instead of 32 divided rows; each team shows its week as seven squares.', 'Rankings: rank, first name and a bold surname stack in a ~120px Player column; tinted sorted column; your players get a blue edge.', 'Phones: bottom tab bar replaces the two-row top header.'] },
  b: { name: 'Game Program', tag: 'Warm, editorial, human', landing: 'Insights-first: “Your week” leads with how many games fit and what to do about it',
    sw: ['#f6efe0', '#fffaf0', '#1d4a37', '#b5472d', '#e2a62b', '#e1ebd9'], type: 'Fraunces (soft serif) headlines · DM Sans body',
    bullets: ['Cream paper, deep pine green, brick and gold: color everywhere, no gray at all.', 'Home is a personal brief: hero number, three “worth a look” cards, a week bar. Existing tools sit below as “Everything else”.', 'Rankings: soft strips, column groups marked by colored bands and faint tints; rows have no divider lines.', 'Phones: no sideways scroll. Each player is a card showing every stat; the cost is fewer players per screen.'] },
  c: { name: 'Pulse', tag: 'Bright, friendly, color-coded', landing: 'Dashboard hub: lineup, light nights, open spots and the team×night grid on one screen',
    sw: ['#4a3cff', '#ff7a1a', '#0fbf98', '#ffc83d', '#141a3d', '#f2f0ff'], type: 'Plus Jakarta Sans throughout (700–800 for emphasis)',
    bullets: ['Violet-white washes and pill controls; each stat family has its own color (Scoring orange, Peripherals mint, Rates indigo).', 'Home is a hub: four tiles on top, then the week as a team×night heat grid beside a short “For your team” list.', 'Rankings: stat cells are tinted by size so leaders pop without gridlines; a team-color stripe replaces text/borders.', 'Phones: floating bottom nav; the table keeps the pinned Player column and scrolls sideways.'] },
};

const css = `
:root{--bg:#f7f5f1;--ink:#1d2330;--mut:#667085}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif}
.w{max-width:1320px;margin:0 auto;padding:24px 20px 60px}
.top{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:6px}.top a{color:#35507a;font-weight:600;text-decoration:none;font-size:14px}
h1{margin:6px 0 2px;font-size:30px;letter-spacing:-.02em}h2{margin:34px 0 8px;font-size:17px}h2 small{color:var(--mut);font-weight:500;margin-left:8px}
.lead{color:var(--mut);margin:0 0 12px;max-width:820px}
.sw{display:flex;gap:6px;margin:10px 0}.sw i{width:44px;height:28px;border-radius:7px;box-shadow:0 0 0 1px #0002 inset}
ul{margin:8px 0;padding-left:20px;max-width:900px}li{margin:4px 0}
.fr{position:relative;border-radius:12px;overflow:hidden;box-shadow:0 0 0 1px #0002,0 10px 30px #0001;background:#fff}
.fr iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0;background:#fff}
.phones{display:flex;gap:28px;flex-wrap:wrap;margin-top:10px}
.ph{width:414px;padding:12px;background:#111;border-radius:44px;box-shadow:0 14px 40px #0004}
.ph .fr{border-radius:32px;width:390px;height:844px;box-shadow:none}.ph iframe{width:390px;height:844px}
.ph + .cap{display:none}.pcol{display:flex;flex-direction:column;gap:8px;align-items:center}.pcol b{font-size:13px;color:var(--mut);font-weight:600}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.dc{background:#fff;border-radius:14px;padding:16px;box-shadow:0 1px 3px #0002;display:flex;flex-direction:column;gap:8px}.dc img{width:100%;border-radius:8px;box-shadow:0 0 0 1px #0002}
.dc h3{margin:0;font-size:20px}.dc p{margin:0;color:var(--mut);font-size:14px}.dc a{font-weight:700;color:#35507a}
table{border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px #0002;width:100%;font-size:14px}th,td{padding:9px 12px;text-align:left;vertical-align:top;border-bottom:1px solid #eee}th{background:#efece6}
@media(max-width:900px){.grid3{grid-template-columns:1fr}}
`;
const script = `<script>function fit(){document.querySelectorAll('.fr[data-w]').forEach(f=>{const w=+f.dataset.w,h=+f.dataset.h,s=Math.min(1,f.parentElement.clientWidth/w);f.style.width=(w*s)+'px';f.style.height=(h*s)+'px';f.firstElementChild.style.width=w+'px';f.firstElementChild.style.height=h+'px';f.firstElementChild.style.transform='scale('+s+')'})}addEventListener('resize',fit);addEventListener('load',fit);fit()</script>`;
const shell = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head><body><div class="w">${body}</div>${script}</body></html>`;
const frame = (src, w, h) => `<div class="fr" data-w="${w}" data-h="${h}"><iframe src="${src}" title="${src}"></iframe></div>`;

for (const [k, d] of Object.entries(DIRS)) {
  const body = `<div class="top"><a href="index.html">← All directions</a>${Object.keys(DIRS).filter((x) => x !== k).map((x) => `<a href="${x}.html">Direction ${x.toUpperCase()} · ${DIRS[x].name}</a>`).join('')}</div>
<h1>Direction ${k.toUpperCase()} · ${d.name}</h1><p class="lead"><b>${d.tag}.</b> Landing concept: ${d.landing}.</p>
<div class="sw">${d.sw.map((c) => `<i style="background:${c}" title="${c}"></i>`).join('')}</div><p class="lead">${d.type}</p>
<ul>${d.bullets.map((b) => `<li>${b}</li>`).join('')}</ul>
<h2>Desktop · Home<small>${d.landing}</small></h2>${frame(`${k}-home.html`, 1280, H[`${k}-home`])}
<h2>Desktop · Player Rankings<small>real stats from the app, normalized to 29 GP, 20-player sample roster highlighted</small></h2>${frame(`${k}-rankings.html`, 1280, H[`${k}-rankings`])}
<h2>Phone · 390 × 844<small>both frames scroll; the bottom or top navigation is part of the mockup</small></h2>
<div class="phones"><div class="pcol"><div class="ph"><div class="fr"><iframe src="${k}-home.html" title="phone home"></iframe></div></div><b>Home</b></div><div class="pcol"><div class="ph"><div class="fr"><iframe src="${k}-rankings.html" title="phone rankings"></iframe></div></div><b>Player Rankings</b></div></div>`;
  fs.writeFileSync(new URL(`./${k}.html`, import.meta.url), shell(`${k.toUpperCase()} · ${d.name}`, body));
}

const idx = `<h1>Playoff Planner · design exploration</h1><p class="lead">Three visual directions, each shown as a homepage concept, a Player Rankings screen and a phone version. Mockups only: static HTML in <code>design-exploration/</code>, using real schedule and stats data from the app, not wired to it. Roster-dependent figures (lineup fit, open spots) are illustrative.</p>
<div class="grid3">${Object.entries(DIRS).map(([k, d]) => `<div class="dc"><img src="shots/${k}-home-d.png" alt=""><h3>${k.toUpperCase()} · ${d.name}</h3><p><b>${d.tag}.</b> ${d.landing}.</p><a href="${k}.html">Open desktop + phone mockups →</a></div>`).join('')}</div>
<h2>Which landing page?<small>the visual systems can host any of these</small></h2>
<table><tr><th>Landing</th><th>Shown in</th><th>Good for</th><th>Trade-off</th></tr>
<tr><td><b>Schedule-first</b> (today’s Schedules page)</td><td>A</td><td>Works with no roster and no settings; fast “who plays when” answer; nothing new to build.</td><td>Generic until you add a roster; says nothing about <i>your</i> team; doesn’t surface Insights.</td></tr>
<tr><td><b>Insights-first</b> “Your week”</td><td>B</td><td>Answers “what should I do?” immediately; makes personalized Insights the product’s front door; best retention story.</td><td>Needs roster + league settings to shine (needs a good first-run state); only as trustworthy as the recommendations; most new work.</td></tr>
<tr><td><b>Dashboard hub</b></td><td>C</td><td>One glance at lineup fit, schedule and recommendations; every card deep-links into an existing tool; degrades gracefully (tiles can be empty-state prompts).</td><td>More to scan; risks becoming a generic dashboard if tiles multiply; needs discipline about what earns a tile.</td></tr></table>`;
fs.writeFileSync(new URL('./index.html', import.meta.url), shell('Playoff Planner design exploration', idx));
console.log('viewers built');
