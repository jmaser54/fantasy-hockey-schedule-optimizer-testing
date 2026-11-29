// Direction A — "Broadcast": arena-night scoreboard. Navy header band, condensed sports type, big numerals,
// goal-light red + ice-blue accents, rows grouped by tier instead of divided by lines.
import { D, esc, firstName, lastName, SK, DAY, DNUM, DATE, TIERS, ICON, isLight, doc, mockTag } from './common.mjs';

const css = `
:root{--navy:#0a1a33;--navy2:#132d57;--ink:#0c1a2e;--mut:#5a6b84;--blue:#1568ff;--sky:#38b6ff;--red:#e8302b;--green:#0fa26a;--mine:#e4efff;--paper:#ffffff;--tint:#f1f6fd}
*{box-sizing:border-box}html,body{margin:0}
body{background:var(--paper);color:var(--ink);font:14px/1.4 'Inter V',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.cond{font-family:'Barlow Condensed','Inter V',sans-serif}
.mocktag{position:fixed;right:10px;bottom:10px;z-index:99;font:600 10px/1 'Inter V';letter-spacing:.04em;text-transform:uppercase;background:#ffffffd9;color:#5a6b84;border:1px solid #d9e2ef;border-radius:99px;padding:5px 9px}
.wrap{max-width:1200px;margin:0 auto;padding:0 20px}
/* header */
.hd{background:var(--navy);color:#fff;position:sticky;top:0;z-index:30}
.hd-in{max-width:1200px;margin:0 auto;padding:0 20px;display:flex;align-items:center;gap:28px;height:52px}
.brand{font:700 22px/1 'Barlow Condensed';letter-spacing:.04em;display:flex;align-items:center;gap:9px}
.brand b{color:var(--sky);font-weight:700}
.puck{width:20px;height:20px;border-radius:50%;background:radial-gradient(circle at 50% 50%,#fff 0 3px,transparent 4px),conic-gradient(var(--red) 0 25%,var(--sky) 0 50%,var(--red) 0 75%,var(--sky) 0);box-shadow:0 0 0 2px #ffffff22}
.areas{display:flex;gap:2px}
.areas a{font:600 15px/1 'Barlow Condensed';letter-spacing:.07em;text-transform:uppercase;color:#a9bbd8;padding:9px 14px;border-radius:6px;text-decoration:none}
.areas a.on{background:var(--blue);color:#fff}
.hd .tagline{margin-left:auto;font-size:12px;color:#8fa4c6}
.subs{max-width:1200px;margin:0 auto;padding:0 20px;display:flex;gap:4px;height:38px;align-items:stretch}
.subs a{display:flex;align-items:center;padding:0 14px;color:#a9bbd8;font:600 14px 'Inter V';text-decoration:none;border-bottom:3px solid transparent}
.subs a.on{color:#fff;border-bottom-color:var(--red)}
.stripe{height:4px;background:linear-gradient(90deg,var(--red) 0 33%,#fff 0 36%,var(--sky) 36% 100%)}
.badge-need{display:inline-grid;place-items:center;width:17px;height:17px;border-radius:50%;background:#f59e0b;color:#1a1200;font:800 11px/1 'Inter V';margin-left:6px}
/* hero */
.hero{background:var(--navy);color:#fff;background-image:linear-gradient(180deg,#0a1a33 0%,#0f2447 100%);position:relative;overflow:hidden}
.hero::before{content:"";position:absolute;right:-90px;top:-120px;width:420px;height:420px;border-radius:50%;border:2px solid #ffffff12;box-shadow:0 0 0 40px #ffffff05 inset}
.hero::after{content:"";position:absolute;left:0;right:0;top:0;bottom:0;background:linear-gradient(90deg,transparent 49.7%,#ffffff0a 49.7% 50.3%,transparent 50.3%);pointer-events:none}
.hero .wrap{position:relative;z-index:1;padding-top:14px;padding-bottom:18px}
.hero-top{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.pills{display:inline-flex;background:#ffffff14;border-radius:99px;padding:3px}
.pills span{padding:6px 16px;border-radius:99px;font:600 13px 'Inter V';color:#c4d3ea}
.pills span.on{background:#fff;color:var(--navy)}
.range{font:600 20px 'Barlow Condensed';letter-spacing:.05em;color:var(--sky)}
.hero-top .grow{flex:1}
.chip{display:inline-flex;align-items:center;gap:7px;border-radius:99px;padding:6px 14px;font:600 13px 'Inter V'}
.chip.ghost{background:#ffffff14;color:#dbe6f7}
.chip .dot{width:8px;height:8px;border-radius:50%;background:#34d399}
.board{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px}
.tile{background:#ffffff10;border-radius:10px;padding:10px 14px;display:flex;align-items:baseline;gap:10px}
.tile b{font:700 40px/1 'Barlow Condensed';letter-spacing:.01em}
.tile span{font:600 12px 'Inter V';letter-spacing:.06em;text-transform:uppercase;color:#9db2d4}
.tile.hot b{color:#4ade9c}
.nights{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:12px}
.night{background:#ffffff0d;border-radius:10px;padding:8px 10px 10px;position:relative}
.night .d{display:flex;justify-content:space-between;font:600 12px 'Inter V';letter-spacing:.05em;text-transform:uppercase;color:#9db2d4}
.night .n{font:700 38px/1 'Barlow Condensed';margin-top:2px}
.night .bar{height:5px;border-radius:3px;background:#ffffff1c;margin-top:6px;overflow:hidden}
.night .bar i{display:block;height:100%;background:var(--sky);border-radius:3px}
.night.light{background:#10b9811f;box-shadow:inset 0 0 0 1.5px #34d39966}
.night.light .n{color:#4ade9c}.night.light .bar i{background:#34d399}
.night .tag{font:700 9px 'Inter V';letter-spacing:.08em;color:#4ade9c}
.hero h2{margin:0}
/* list */
.listhead{display:flex;align-items:baseline;gap:14px;margin:22px 0 4px}
.listhead h2{font:700 26px 'Barlow Condensed';letter-spacing:.04em;text-transform:uppercase;margin:0}
.listhead p{margin:0;color:var(--mut);font-size:13px}
.tcols{columns:2;column-gap:32px}.tcols>*{break-inside:avoid}
.tier{display:flex;align-items:center;gap:10px;margin:14px 0 6px}
.tier b{font:700 22px 'Barlow Condensed';letter-spacing:.05em;background:var(--navy);color:#fff;padding:2px 12px 2px 10px;border-radius:4px;border-left:5px solid var(--red)}
.tier span em{font-style:normal}.tier b{white-space:nowrap}.tier span{color:var(--mut);font:600 12px 'Inter V';letter-spacing:.04em;text-transform:uppercase}
.trow{display:grid;grid-template-columns:52px 1fr auto 44px 46px;align-items:center;gap:10px;padding:5px 10px;border-radius:8px;min-height:36px}
.trow.mine{background:var(--mine)}
.trow:hover{background:var(--tint)}
.ab{font:700 19px 'Barlow Condensed';letter-spacing:.04em;color:var(--navy)}
.tn{color:var(--mut);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pips{display:inline-flex;gap:3px}
.pips i{width:13px;height:13px;border-radius:3px;background:#e6edf7}
.pips i.g{background:var(--navy2)}.pips i.l{background:var(--green)}
.lg{font:700 18px 'Barlow Condensed';text-align:right;color:var(--green)}
.lg.z{color:#a5b2c6}
.ys{justify-self:end;font:700 12px 'Inter V';color:#fff;background:var(--blue);border-radius:99px;min-width:24px;text-align:center;padding:2px 8px}
.colhead{display:grid;grid-template-columns:52px 1fr auto 44px 46px;gap:10px;padding:0 10px;font:600 11px 'Inter V';letter-spacing:.06em;text-transform:uppercase;color:var(--mut)}
.pipsh{display:inline-flex;gap:3px}.pipsh i{width:13px;font:700 9px 'Inter V';font-style:normal;text-align:center;color:var(--mut)}
.more{display:block;text-align:center;margin:18px auto 30px;font:600 14px 'Inter V';color:var(--blue)}
/* rankings */
.pg{padding-top:18px}
.titlerow{display:flex;align-items:flex-end;gap:16px;flex-wrap:wrap}
.titlerow h1{font:700 34px/1 'Barlow Condensed';letter-spacing:.04em;text-transform:uppercase;margin:0}
.titlerow p{margin:0 0 3px;color:var(--mut);font-size:13px}
.bench{margin-left:auto;display:flex;align-items:center;gap:10px}
.norm{font:600 13px 'Inter V';color:var(--mut)}.norm b{font:700 26px/1 'Barlow Condensed';color:var(--navy);margin-left:4px;letter-spacing:.02em}
.sel{display:inline-flex;align-items:center;gap:8px;border:1.5px solid #c7d4e8;border-radius:8px;padding:5px 10px;font:600 13px 'Inter V';background:#fff}
.sel small{color:var(--mut);font-weight:500}.sel svg{width:14px;height:14px;color:var(--mut)}
.tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0 12px;padding:8px;background:var(--tint);border-radius:12px}
.seg{display:inline-flex;gap:2px;background:#fff;border-radius:8px;padding:2px;box-shadow:0 0 0 1px #d4deed}
.seg span{padding:5px 12px;font:600 13px 'Inter V';color:var(--mut);border-radius:6px}
.seg span.on{background:var(--navy);color:#fff}
.mg{display:inline-flex;align-items:center;gap:6px;font:600 12px 'Inter V';color:var(--mut)}
.mg i{font-style:normal;border:1.5px solid #c7d4e8;background:#fff;border-radius:6px;padding:3px 10px;color:var(--ink);font-size:13px}
.tbl{overflow-x:auto;border-radius:12px;box-shadow:0 0 0 1px #dbe4f1,0 6px 20px #0a1a3314;background:#fff}
table{border-collapse:separate;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}
thead th{position:sticky;top:0;background:var(--navy);color:#fff;font:600 13px 'Barlow Condensed';letter-spacing:.08em;text-transform:uppercase;padding:9px 4px;text-align:right;white-space:nowrap}
thead th.g{border-top:3px solid var(--sky)}
thead th.s{border-top:3px solid var(--red)}
thead th.l{text-align:left;padding-left:12px}
thead th.sorted{background:var(--blue)}
td{padding:6px 4px;text-align:right;vertical-align:middle;white-space:nowrap}
td.sorted{background:#f0f6ff}tr.mine td.sorted{background:#d3e4ff}
tbody tr:nth-child(even) td{background-color:#fafcff}
tbody tr.mine td{background:var(--mine)}
tbody tr.mine td.pc{box-shadow:inset 4px 0 0 var(--blue)}
td.pc,th.pc{position:sticky;left:0;z-index:3;text-align:left;background:#fff}
thead th.pc{background:var(--navy);z-index:5}
tbody tr:nth-child(even) td.pc{background:#fafcff}tbody tr.mine td.pc{background:var(--mine)}
.pl{display:flex;align-items:center;gap:8px;padding-left:10px}
.rk{font:700 21px 'Barlow Condensed';width:24px;text-align:center;color:#8a9ab3}
.r123 .rk{color:var(--red)}
.nm{display:flex;flex-direction:column;line-height:1.1;min-width:0}
.nm i{font:normal 500 11px 'Inter V';color:var(--mut);white-space:nowrap}
.nm i em{font-style:normal;color:var(--blue);font-weight:700;margin-left:4px;letter-spacing:.02em}
.nm b{font:700 17px 'Barlow Condensed';letter-spacing:.02em;white-space:normal;line-height:1}
.v{font-weight:700;font-size:13px;line-height:1.15;display:block}
.a{font-size:10.5px;color:#7d8da6;line-height:1.1;display:block}
.dash{color:#c3cddb}
.pr{font:700 17px 'Barlow Condensed'}
.pos{color:var(--green)}.neg{color:var(--red)}
.foot{display:flex;justify-content:space-between;color:var(--mut);font-size:11px;padding:14px 0 70px}
/* mobile */
.bn{display:none}
.dsk-only{display:revert}
@media(max-width:720px){
 .dsk-only,.areas,.hd .tagline,.subs.d{display:none!important}
 .hd-in{height:46px;gap:10px;padding:0 14px}.brand{font-size:20px}
 .where{display:none}.hd-in .where{display:block;margin-left:auto;font:600 12px 'Inter V';color:#8fa4c6;letter-spacing:.06em;text-transform:uppercase}
 .subs{padding:0 8px;height:36px;overflow-x:auto}.subs a{padding:0 10px;font-size:13px;white-space:nowrap}
 .wrap{padding:0 12px}
 .hero .wrap{padding-top:10px;padding-bottom:12px}
 .range{font-size:18px}.hero-top .chip{display:none}.hero-top .grow{display:none}
 .pills span{padding:5px 13px}
 .board{grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}
 .tile{flex-direction:column;align-items:flex-start;gap:1px;padding:7px 9px}.tile b{font-size:28px}.tile span{font-size:9px;letter-spacing:.04em}
 .nights{gap:4px;margin-top:8px}.night{padding:5px 5px 6px;border-radius:7px}.night .d{font-size:9px;flex-direction:column}.night .n{font-size:26px}.night .tag{display:none}
 .tcols{columns:1}
 .trow,.colhead{grid-template-columns:40px 1fr auto 34px;gap:8px;padding:5px 6px}.trow .lg,.colhead .lgh{display:none}
 .trow .tn{font-size:12px}
 .listhead{margin-top:14px}.listhead h2{font-size:22px}.listhead p{display:none}
 .bn{display:grid;grid-template-columns:repeat(4,1fr);position:fixed;left:0;right:0;bottom:0;z-index:40;background:var(--navy);padding:6px 4px calc(6px + env(safe-area-inset-bottom));border-top:3px solid var(--red)}
 .bn a{display:flex;flex-direction:column;align-items:center;gap:2px;color:#8fa4c6;font:600 10.5px 'Inter V';letter-spacing:.03em;text-decoration:none;padding:3px 0;position:relative}
 .bn a svg{width:22px;height:22px}.bn a.on{color:#fff}.bn a.on svg{color:var(--sky)}
 .bn a .badge-need{position:absolute;top:-1px;right:24%;margin:0;width:14px;height:14px;font-size:9px}
 .pg{padding-top:10px}
 .titlerow h1{font-size:26px}.titlerow p{display:none}.bench{margin-left:0;width:100%;overflow-x:auto;padding-bottom:2px}
 .norm b{font-size:22px}.sel{white-space:nowrap}.bench>*{flex:none}
 .rk{width:19px;font-size:18px}.pl{padding-left:7px;gap:5px}.nm i{font-size:10px}.nm b{font-size:16px}
 .tools{margin:8px -12px 8px;border-radius:0;padding:6px 12px;overflow-x:auto;flex-wrap:nowrap;white-space:nowrap}
 .tools>*{flex:none}
 .tbl{margin:0 -12px;border-radius:0;box-shadow:none}
 td.pc,th.pc{box-shadow:6px 0 8px -6px #0a1a3326}
 .foot{padding-bottom:90px}
 .mocktag{bottom:78px;right:6px}
}
`;

const areas = (active) => `<nav class="areas dsk-only">${['Games Optimizer', 'Player Normalizer', 'Insights'].map((a) => `<a class="${a === active ? 'on' : ''}">${a}</a>`).join('')}<a>My Team <span class="badge-need">!</span></a></nav>`;
const subs = (items, on) => `<nav class="subs">${items.map((s) => `<a class="${s === on ? 'on' : ''}">${s}</a>`).join('')}</nav>`;
const bottom = (on) => `<nav class="bn">${[['Games', 'cal', 'Games Optimizer'], ['Normalizer', 'bars', 'Player Normalizer'], ['Insights', 'spark', 'Insights'], ['My Team', 'user', 'My Team']].map(([l, i, k]) => `<a class="${k === on ? 'on' : ''}">${ICON[i]}${l}${l === 'My Team' ? '<span class="badge-need">!</span>' : ''}</a>`).join('')}</nav>`;
const header = (area, sub, subItems) => `<header class="hd"><div class="hd-in"><div class="brand"><span class="puck"></span>PLAYOFF <b>PLANNER</b></div>${areas(area)}<span class="where">${area === 'Games Optimizer' ? 'Games' : 'Normalizer'}</span><span class="tagline dsk-only">Plan your next week — and your playoff run.</span></div>${subs(subItems, sub)}<div class="stripe"></div></header>`;

const pips = (days) => `<span class="pips">${days.map((g, i) => `<i class="${g ? (isLight(D.perNight[i]) ? 'l' : 'g') : ''}" title="${DAY[i]}"></i>`).join('')}</span>`;

export function home() {
  const total = D.perNight.reduce((a, b) => a + b, 0), lightN = D.perNight.filter(isLight).length;
  const trow = (t) => `<div class="trow ${t.yours ? 'mine' : ''}"><span class="ab">${t.abbr}</span><span class="tn">${esc(t.name)}</span>${pips(t.days)}<span class="lg ${t.light ? '' : 'z'}">${t.light}</span>${t.yours ? `<span class="ys">${t.yours}</span>` : '<span></span>'}</div>`;
  const max = Math.max(...D.perNight);
  const body = `${header('Games Optimizer', 'Schedules', ['Schedules', 'Grid', 'Lineup', 'Trade Lab'])}
<section class="hero"><div class="wrap">
 <div class="hero-top"><div class="pills"><span class="on">Next Week</span><span>Playoffs</span><span>Custom</span></div><div class="range">${D.range}</div><div class="grow"></div><span class="chip ghost"><i class="dot"></i>20 players on your roster</span></div>
 <div class="board"><div class="tile"><b>${D.perNight.length}</b><span>Nights</span></div><div class="tile"><b>${total}</b><span>NHL games</span></div><div class="tile hot"><b>${lightN}</b><span>Light nights</span></div><div class="tile"><b>${D.teams.filter((t) => t.games === 4).length}</b><span>Teams play 4</span></div></div>
 <div class="nights">${D.perNight.map((n, i) => `<div class="night ${isLight(n) ? 'light' : ''}"><div class="d"><span>${DAY[i]}</span><span>${DATE[i]}</span></div><div class="n">${n}</div><div class="bar"><i style="width:${(n / max) * 100}%"></i></div></div>`).join('')}</div>
</div></section>
<main class="wrap">
 <div class="listhead"><h2>NHL Team Schedules</h2><p>Tap a team for its game dates. Green squares are light-night games (8 or fewer games league-wide).</p></div>
 <div class="colhead dsk-only" style="grid-template-columns:1fr;"><span style="display:grid;grid-template-columns:52px 1fr auto 44px 46px;gap:10px"><span>Team</span><span></span><span class="pipsh">${DAY.map((d) => `<i>${d[0]}</i>`).join('')}</span><span style="text-align:right">Light</span><span style="text-align:right">Yours</span></span></div>
 ${TIERS.map((t) => `<div class="tier"><b>${t.g} GAMES</b><span>${t.teams.length} teams${t.g === 4 ? '<em class="dsk-only"> · most chances to fill your lineup</em>' : ''}</span></div><div class="tcols">${t.teams.map(trow).join('')}</div>`).join('')}
 <div class="foot"><span>NHL data updated Nov 29</span><span>Contact · About</span></div>
</main>${bottom('Games Optimizer')}${mockTag}`;
  return doc('A · Home', css, body);
}

const GROUPS = [['G', 'A', 'P', 'PPP', 'SHP'], ['SOG', 'HIT', 'BLK', 'PIM', 'FOW']];
const cellHtml = (c, cls = '') => (c ? `<td class="${cls}"><span class="v">${c.n}</span>${c.a != null && c.a !== c.n ? `<span class="a">${c.a}</span>` : ''}</td>` : `<td class="${cls}"><span class="dash">—</span></td>`);

export function rankings(rows = 16) {
  const R = D.rank.slice(0, rows);
  const body = `${header('Player Normalizer', 'Player Rankings', ['My Players', 'Player Rankings'])}
<main class="wrap pg">
 <div class="titlerow"><h1>Player Rankings</h1><p>NHL skater stats, normalized to your benchmark.</p>
  <div class="bench"><span class="norm">Normalized to<b>${D.gpBench} GP</b></span><span class="sel"><small>Benchmark</small>League max ${ICON.chev}</span><span class="sel"><small>Season</small>2026–27 ${ICON.chev}</span></div></div>
 <div class="tools"><span class="sel"><small>Sort</small>Normalized ${ICON.chev}</span><span class="seg"><span>Scoring</span><span>Peripherals</span><span>Rates</span><span>Research</span><span class="on">All</span></span><span class="seg"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></span><span class="mg">Min GP <i>10</i></span></div>
 <div class="tbl"><table><thead><tr><th class="pc l">Player</th><th>GP</th>${SK.map((k) => `<th class="s ${k === 'P' ? 'sorted' : ''}">${k}</th>`).join('')}<th class="s">+/-</th><th class="s">TOI</th><th class="g">W</th><th class="g">SV</th><th class="g">GAA</th><th class="g">SV%</th><th class="s">PR</th></tr></thead><tbody>
 ${R.map((p) => `<tr class="${p.mine ? 'mine' : ''} ${p.rank <= 3 ? 'r123' : ''}"><td class="pc"><div class="pl"><span class="rk">${p.rank}</span><span class="nm"><i>${esc(firstName(p.name))}<em>${p.pos}·${p.team}</em></i><b>${esc(lastName(p.name))}</b></span></div></td><td><span class="v" style="font-weight:600">${p.gp}</td>${SK.map((k) => cellHtml(p.s[k], k === 'P' ? 'sorted' : '')).join('')}<td class="${p.pm.startsWith('+') ? 'pos' : p.pm.startsWith('−') || p.pm.startsWith('-') ? 'neg' : ''}"><span class="v">${p.pm}</span></td><td><span class="v" style="font-weight:500">${p.toi}</span></td>${['w', 'sv', 'gaa', 'svp'].map((k) => `<td>${p[k] === '—' ? '<span class="dash">—</span>' : `<span class="v" style="font-weight:600">${p[k]}</span>`}</td>`).join('')}<td><span class="pr">${p.pr?.n ?? '—'}</span></td></tr>`).join('')}
 </tbody></table></div>
 <div class="foot"><span>Showing 1–${rows} · Show 50 more</span><span>NHL data updated Nov 29</span></div>
</main>${bottom('Player Normalizer')}${mockTag}`;
  return doc('A · Player Rankings', css, body);
}
