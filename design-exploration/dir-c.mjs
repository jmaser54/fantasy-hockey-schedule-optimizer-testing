// Direction C — "Pulse": bright, friendly, color-coded. Soft violet-white washes instead of gray, indigo + tangerine + mint,
// pill controls, team-color stripes and a heat-tinted stat table where color (not lines) guides the eye. Dashboard-hub home.
import { D, esc, firstName, lastName, SK, DAY, DATE, TIERS, ICON, isLight, doc, mockTag } from './common.mjs';

const TEAM = { ANA: '#f47a38', BOS: '#e8a400', BUF: '#2a5db0', CGY: '#d2001c', CAR: '#cc0000', CHI: '#cf0a2c', COL: '#8a2b4d', CBJ: '#1d3f7a', DAL: '#00875a', DET: '#ce1126', EDM: '#ff5a1f', FLA: '#c8102e', LAK: '#8a8d8f', MIN: '#1f6b4f', MTL: '#af1e2d', NSH: '#f2b200', NJD: '#ce1126', NYI: '#2a6ebb', NYR: '#1f55c7', OTT: '#c52032', PHI: '#f74902', PIT: '#e8b21a', SJS: '#0b8794', SEA: '#4b9bb3', STL: '#2a52b8', TBL: '#2a4a9c', TOR: '#2a4a9c', UTA: '#5aa7e0', VAN: '#17935b', VGK: '#b4975a', WSH: '#c8102e', WPG: '#27457a' };
const tc = (t) => TEAM[t] ?? '#6b7280';

const css = `
:root{--ink:#141a3d;--mut:#667092;--ind:#4a3cff;--ind2:#7b6dff;--wash:#f2f0ff;--wash2:#eaf6ff;--tang:#ff7a1a;--mint:#0fbf98;--sun:#ffc83d;--pink:#ff5c8a;--card:#ffffff;--lav:#ebe8ff}
*{box-sizing:border-box}html,body{margin:0}
body{background:#fff;color:var(--ink);font:14px/1.45 'Jakarta V',system-ui,sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh;background-image:radial-gradient(900px 420px at 8% -5%,#e9e5ff 0,#ffffff00 70%),radial-gradient(700px 380px at 100% 0,#e0f3ff 0,#ffffff00 70%)}
.wrap{max-width:1200px;margin:0 auto;padding:0 24px}
.hd{position:sticky;top:0;z-index:30;background:#ffffffe6;backdrop-filter:blur(8px)}
.hd-in{max-width:1200px;margin:0 auto;padding:0 24px;height:58px;display:flex;align-items:center;gap:24px}
.brand{display:flex;align-items:center;gap:10px;font:800 19px/1 'Jakarta V';letter-spacing:-.02em}
.logo{width:32px;height:32px;border-radius:11px;background:linear-gradient(135deg,var(--ind),var(--pink) 70%,var(--tang));display:grid;place-items:center;position:relative}
.logo::after{content:"";width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 0 0 3px #ffffff55}
.areas{display:flex;gap:4px}
.areas a{padding:8px 15px;border-radius:99px;font:700 14px 'Jakarta V';color:var(--mut);text-decoration:none;white-space:nowrap;display:flex;align-items:center;gap:7px}
.areas a svg{width:17px;height:17px}
.areas a.on{background:var(--ink);color:#fff}
.me{margin-left:auto;display:flex;align-items:center;gap:8px;background:#e6faf4;color:#067a60;border-radius:99px;padding:6px 13px 6px 8px;font:700 12.5px 'Jakarta V'}
.me i{width:20px;height:20px;border-radius:50%;background:var(--mint);display:grid;place-items:center;color:#fff;font:800 11px/1 'Jakarta V';font-style:normal}
.need{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;background:var(--tang);color:#fff;font:800 10.5px/1 'Jakarta V'}
.bar{display:flex;align-items:center;gap:12px;padding:6px 0 14px;flex-wrap:wrap}
.pillgrp{display:inline-flex;gap:4px;flex-wrap:wrap}
.pillgrp span{padding:7px 15px;border-radius:99px;font:700 13px 'Jakarta V';color:var(--ind);background:var(--lav)}
.pillgrp span.on{background:var(--ind);color:#fff;box-shadow:0 4px 12px #4a3cff55}
.seg{display:inline-flex;background:#fff;border-radius:99px;padding:3px;box-shadow:0 0 0 1.5px #e0dcff}
.seg span{padding:6px 14px;border-radius:99px;font:700 13px 'Jakarta V';color:var(--mut)}.seg span.on{background:var(--ind);color:#fff}
.rangechip{font:700 14px 'Jakarta V';color:var(--ink)}.rangechip b{color:var(--ind)}
.grow{flex:1}
/* tiles */
.tiles{display:grid;grid-template-columns:1.25fr 1fr 1fr 1fr;gap:14px}
.t{border-radius:22px;padding:16px 18px;position:relative;overflow:hidden;min-height:132px;display:flex;flex-direction:column}
.t small{font:700 11.5px 'Jakarta V';letter-spacing:.07em;text-transform:uppercase;opacity:.85}
.t .n{font:800 42px/1 'Jakarta V';letter-spacing:-.04em;margin-top:6px}.t .n span{font-size:22px;font-weight:700;opacity:.7;letter-spacing:-.02em}
.t p{margin:auto 0 0;font-size:12.5px;font-weight:600;opacity:.92}
.t1{background:linear-gradient(135deg,#4a3cff,#7b5cff 60%,#a15cff);color:#fff;box-shadow:0 12px 26px #4a3cff44}
.t1::after{content:"";position:absolute;right:-40px;top:-40px;width:160px;height:160px;border-radius:50%;border:2px solid #ffffff30;box-shadow:inset 0 0 0 18px #ffffff10}
.meter{height:8px;background:#ffffff33;border-radius:9px;margin:10px 0 6px;overflow:hidden}.meter i{display:block;height:100%;width:89%;background:#fff;border-radius:9px}
.t2{background:#dcf8ef;color:#04503f}.t3{background:#ffe9d6;color:#8a3a00}.t4{background:#fff3c8;color:#6b4a00}
.dots{display:flex;gap:5px;margin-top:10px}.dots i{width:22px;height:22px;border-radius:7px;background:#ffffff99;display:grid;place-items:center;font:800 10px 'Jakarta V';font-style:normal;color:#04503f}.dots i.l{background:var(--mint);color:#fff}
.t .lnk{font:800 12.5px 'Jakarta V';display:flex;align-items:center;gap:5px;margin-top:auto}.t .lnk svg{width:14px;height:14px}
/* two columns */
.two{display:grid;grid-template-columns:1fr 360px;gap:16px;margin-top:16px;align-items:start}
.card{background:var(--card);border-radius:22px;box-shadow:0 8px 30px #4a3cff14,0 1px 3px #141a3d0d}
.ch{display:flex;align-items:center;gap:10px;padding:16px 18px 6px}.ch h2{margin:0;font:800 19px 'Jakarta V';letter-spacing:-.02em}.ch span{color:var(--mut);font-size:12.5px}.ch .grow{flex:1}
.ch a{color:var(--ind);font:800 13px 'Jakarta V'}
.gh{display:grid;grid-template-columns:190px repeat(7,1fr) 44px 40px;gap:4px;padding:8px 18px 4px;align-items:end;text-align:center;font:700 11px 'Jakarta V';color:var(--mut)}
.gh b{display:block;font:800 14px 'Jakarta V';color:var(--ink)}.gh .lt b{color:#0a8f70}.gh .gl{text-align:left}
.gr{display:grid;grid-template-columns:190px repeat(7,1fr) 44px 40px;gap:4px;align-items:center;padding:3px 18px}
.gr .tm{display:flex;align-items:center;gap:9px;min-width:0}
.gr .st{width:5px;height:30px;border-radius:4px;flex:none}
.gr .tm b{font:800 14px 'Jakarta V'}.gr .tm span{color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gc{height:26px;border-radius:8px;background:#f4f3fb}.gc.g{background:var(--ind2)}.gc.l{background:var(--mint)}
.gr .ng{font:800 17px 'Jakarta V';text-align:center}
.gr .ys{justify-self:center;min-width:24px;text-align:center;font:800 12px 'Jakarta V';background:var(--ind);color:#fff;border-radius:99px;padding:2px 8px}
.gr.mine{background:linear-gradient(90deg,#ebe8ff,#ebe8ff00 85%);border-radius:14px}
.legend{display:flex;gap:16px;padding:8px 18px 16px;font:600 12px 'Jakarta V';color:var(--mut)}.legend i{display:inline-block;width:11px;height:11px;border-radius:4px;margin-right:6px;vertical-align:-1px}
.ins{display:grid;gap:10px;padding:8px 14px 14px}
.in{display:grid;grid-template-columns:40px 1fr;gap:12px;padding:12px;border-radius:16px;background:var(--wash)}
.in .ic{width:40px;height:40px;border-radius:13px;display:grid;place-items:center;color:#fff}.in .ic svg{width:21px;height:21px}
.in h3{margin:0 0 2px;font:800 14.5px/1.25 'Jakarta V'}.in p{margin:0;font-size:12.5px;color:var(--mut);font-weight:500}
.in.o{background:#fff1e4}.in.m{background:#e4f8f1}.in.y{background:#fff6d6}
.cta{margin:2px 14px 16px;border-radius:16px;background:var(--ink);color:#fff;padding:14px 16px;display:flex;align-items:center;gap:12px}.cta b{font:800 14.5px 'Jakarta V'}.cta span{font-size:12px;opacity:.75;display:block;font-weight:500}.cta svg{width:22px;height:22px;margin-left:auto;color:var(--sun)}
.foot{display:flex;justify-content:space-between;color:var(--mut);font-size:11.5px;padding:22px 0 90px}
/* rankings */
.tt{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:2px 0 12px}
.tt h1{font:800 30px/1 'Jakarta V';letter-spacing:-.03em;margin:0}
.normchip{display:inline-flex;align-items:center;gap:8px;background:var(--ink);color:#fff;border-radius:99px;padding:6px 14px 6px 12px;font:700 12.5px 'Jakarta V'}.normchip b{font:800 17px 'Jakarta V';color:var(--sun)}
.sel{display:inline-flex;align-items:center;gap:8px;background:#fff;border-radius:99px;padding:7px 12px 7px 14px;font:700 13px 'Jakarta V';box-shadow:0 0 0 1.5px #e0dcff}.sel small{color:var(--mut);font-weight:600}.sel svg{width:14px;height:14px;color:var(--ind)}
.cat{display:inline-flex;gap:6px;flex-wrap:wrap}
.cat span{display:inline-flex;align-items:center;gap:7px;padding:7px 14px;border-radius:99px;font:700 13px 'Jakarta V';background:#fff;box-shadow:0 0 0 1.5px #e0dcff;color:var(--ink)}
.cat span i{width:9px;height:9px;border-radius:50%}
.cat span.on{background:var(--ink);color:#fff;box-shadow:none}
.mg{display:inline-flex;align-items:center;gap:6px;font:700 12px 'Jakarta V';color:var(--mut)}.mg i{font-style:normal;background:#fff;box-shadow:0 0 0 1.5px #e0dcff;border-radius:10px;padding:4px 11px;color:var(--ink);font-size:13px}
.tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.tw{overflow-x:auto;border-radius:22px;background:#fff;box-shadow:0 8px 30px #4a3cff14,0 1px 3px #141a3d0d;padding:8px 10px 12px}
table{border-collapse:separate;border-spacing:3px 3px;width:100%;font-variant-numeric:tabular-nums}
th{font:800 11.5px 'Jakarta V';letter-spacing:.04em;color:var(--mut);text-align:center;padding:8px 2px 4px;white-space:nowrap;border-top:4px solid transparent}
th.c1{border-top-color:var(--tang);color:#b4520a}th.c2{border-top-color:var(--mint);color:#06806a}th.c3{border-top-color:var(--ind);color:var(--ind)}th.c4{border-top-color:var(--pink);color:#c0295a}th.c5{border-top-color:var(--sun);color:#8a6200}
th.sorted{background:var(--ink);color:#fff;border-radius:10px 10px 0 0;border-top-color:var(--ink)}
td{padding:4px 2px;text-align:center;white-space:nowrap;border-radius:9px;vertical-align:middle;background:color-mix(in srgb,var(--ind) calc(var(--h,0)*100%),#fff)}
td.n0{background:transparent}
td.pc,th.pc{position:sticky;left:0;z-index:2;text-align:left;background:#fff;border-radius:12px 0 0 12px;padding:3px 6px}
th.pc{border-top-color:transparent}
tr.mine td.pc{background:#ebe8ff}
td.pc{box-shadow:none}
.pl{display:flex;align-items:center;gap:7px;width:150px}
.stripe{width:5px;align-self:stretch;min-height:32px;border-radius:4px;flex:none}
.rk{font:800 13px 'Jakarta V';color:var(--mut);width:20px;text-align:right;flex:none}
.nm{display:flex;flex-direction:column;line-height:1.2;min-width:0;white-space:normal}.nm b{font:800 13.5px/1.15 'Jakarta V';letter-spacing:-.01em}.nm i{font:600 11px 'Jakarta V';font-style:normal;color:var(--mut)}
tr.mine .nm b{color:var(--ind)}
.top .rk{color:var(--tang)}
.v{font-weight:800;font-size:13px;display:block;line-height:1.15}.a{font-size:10px;color:#6d7498;display:block;line-height:1.1;font-weight:600}
.dash{color:#c9c6e4}.pos{color:#0a8f70}.neg{color:#d03a5a}
.pr{font:800 15px 'Jakarta V';color:var(--ind)}
/* mobile */
.bn{display:none}.mbar{display:none}
@media(max-width:720px){
 .wrap{padding:0 12px}
 .hd-in{height:50px;padding:0 14px;gap:10px}.areas,.me{display:none}.brand{font-size:17px}.logo{width:28px;height:28px}
 .mbar{display:block;margin-left:auto;font:800 12px 'Jakarta V';color:var(--ind);background:var(--lav);border-radius:99px;padding:5px 11px}
 .bar{padding:0 0 10px;gap:8px}.pillgrp span{padding:6px 12px}.rangechip{display:none}.bar .grow{display:none}
 .seg{width:100%}.seg span{padding:5px 11px;flex:1;text-align:center}
 .tiles{grid-template-columns:1fr 1fr;gap:8px}.t{min-height:0;padding:12px 14px;border-radius:18px}.t1{grid-column:1/-1}.t .n{font-size:34px}.t1 .n{font-size:40px}.t p{margin-top:6px}
 .t4{display:none}.dots i{width:20px;height:20px}
 .two{grid-template-columns:1fr;gap:12px;margin-top:12px}
 .gh,.gr{grid-template-columns:96px repeat(7,1fr) 30px;gap:3px;padding-left:12px;padding-right:12px}.gh .ngh,.gr .ng{display:none}.gr .tm span{display:none}
 .gh{padding-top:4px}.gh b{font-size:12px}
 .gc{height:22px;border-radius:6px}
 .rm{display:none}
 .legend{padding:6px 14px 12px;flex-wrap:wrap;gap:8px 14px}
 .tt{margin:0 0 8px;gap:8px;flex-wrap:nowrap;overflow-x:auto}.tt>*{flex:none}.tt .grow{display:none}.tt h1{font-size:25px}
 .tools{flex-wrap:nowrap;overflow-x:auto;margin:0 -12px 10px;padding:0 12px}.tools>*{flex:none}
 .tw{margin:0 -12px;border-radius:0;box-shadow:none;padding:4px 0 10px}
 .pl{width:112px;gap:5px}.rk{width:17px;font-size:12px}.nm b{font-size:13px}
 td.pc,th.pc{box-shadow:6px 0 8px -6px #141a3d30}
 .bn{display:flex;position:fixed;left:14px;right:14px;bottom:12px;z-index:40;background:#fffffff2;backdrop-filter:blur(10px);border-radius:24px;padding:6px;box-shadow:0 10px 30px #141a3d33,0 0 0 1px #e7e4ff;justify-content:space-between}
 .bn a{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0 5px;border-radius:18px;font:700 10.5px 'Jakarta V';color:var(--mut);position:relative}
 .bn a svg{width:21px;height:21px}.bn a.on{background:var(--ink);color:#fff}
 .bn .need{position:absolute;top:2px;right:18%;width:14px;height:14px;font-size:9px}
 .foot{padding-bottom:100px}
}
`;

const NAV = [['Games Optimizer', 'cal'], ['Player Normalizer', 'bars'], ['Insights', 'spark'], ['My Team', 'user']];
const header = (area) => `<header class="hd"><div class="hd-in"><div class="brand"><span class="logo"></span>Playoff Planner</div>
<nav class="areas">${NAV.map(([a, i]) => `<a class="${a === area ? 'on' : ''}">${ICON[i]}${a}${a === 'My Team' ? '<span class="need">!</span>' : ''}</a>`).join('')}</nav>
<span class="me"><i>✓</i>20 players</span><span class="mbar">${area}</span></div></header>`;
const bottom = (area) => `<nav class="bn">${[['Games', 'cal', 'Games Optimizer'], ['Normalizer', 'bars', 'Player Normalizer'], ['Insights', 'spark', 'Insights'], ['My Team', 'user', 'My Team']].map(([l, i, k]) => `<a class="${k === area ? 'on' : ''}">${ICON[i]}${l}${l === 'My Team' ? '<span class="need">!</span>' : ''}</a>`).join('')}</nav>`;

export function home() {
  const top = D.teams.filter((t) => t.games === 4).concat(D.teams.filter((t) => t.yours && t.games === 3).slice(0, 3));
  const row = (t) => `<div class="gr ${t.yours ? 'mine' : ''}"><div class="tm"><span class="st" style="background:${tc(t.abbr)}"></span><div style="min-width:0"><b>${t.abbr}</b> <span>${esc(t.name.split(' ').slice(-1)[0])}</span></div></div>${t.days.map((g, i) => `<div class="gc ${g ? (isLight(D.perNight[i]) ? 'l' : 'g') : ''}"></div>`).join('')}<div class="ng">${t.games}</div>${t.yours ? `<span class="ys">${t.yours}</span>` : '<span></span>'}</div>`;
  const body = `${header('Games Optimizer')}
<main class="wrap">
 <div class="bar"><div class="pillgrp"><span>Schedules</span><span>Grid</span><span class="on">Lineup</span><span>Trade Lab</span></div><div class="grow"></div><div class="seg"><span class="on">Next Week</span><span>Playoffs</span><span>Custom</span></div><span class="rangechip"><b>${D.range}</b></span></div>
 <section class="tiles">
  <div class="t t1"><small>Games in your lineup</small><div class="n">74<span> / 83</span></div><div class="meter"><i></i></div><p>Skaters 58/64 · Goalies 16/19</p></div>
  <div class="t t2"><small>Light nights</small><div class="n">4<span> of 7</span></div><div class="dots">${DAY.map((d, i) => `<i class="${isLight(D.perNight[i]) ? 'l' : ''}">${d[0]}</i>`).join('')}</div><p>Wed (3 games) is the lightest.</p></div>
  <div class="t t3"><small>Open spots</small><div class="n">3</div><p>Thu Dec 3 · Sat Dec 5</p><a class="lnk">Fill them ${ICON.arrow}</a></div>
  <div class="t t4"><small>Four-game teams</small><div class="n">${D.teams.filter((t) => t.games === 4).length}</div><p>MTL, NSH, OTT have your players.</p></div>
 </section>
 <div class="two">
  <section class="card"><div class="ch"><h2>Week at a glance</h2><span class="rm">Who plays, and when</span><span class="grow"></span><a>All 32 teams</a></div>
   <div class="gh"><span class="gl"></span>${DAY.map((d, i) => `<div class="${isLight(D.perNight[i]) ? 'lt' : ''}">${d}<b>${D.perNight[i]}</b></div>`).join('')}<span class="ngh">GP</span><span class="ngh">Yours</span></div>
   ${top.map(row).join('')}
   <div class="legend"><span><i style="background:var(--ind2)"></i>Game</span><span><i style="background:var(--mint)"></i>Game on a light night</span><span><i style="background:#f4f3fb;box-shadow:inset 0 0 0 1px #dedaf5"></i>No game</span></div></section>
  <aside class="card"><div class="ch"><h2>For your team</h2><span class="grow"></span><a>Insights</a></div>
   <div class="ins">
    <div class="in o"><div class="ic" style="background:var(--tang)">${ICON.bench}</div><div><h3>Thursday has room for M. Tkachuk</h3><p>His game fits at UTIL without benching anyone.</p></div></div>
    <div class="in m"><div class="ic" style="background:var(--mint)">${ICON.cal}</div><div><h3>Stützle and Josi play four times</h3><p>Two of each team’s games are on light nights.</p></div></div>
    <div class="in y"><div class="ic" style="background:#e8a500">${ICON.flame}</div><div><h3>Trocheck (UTA) is trending up</h3><p>Power-play share 29% → 81% over his last 8 games.</p></div></div>
   </div>
   <div class="cta"><div><b>Try a pickup in Trade Lab</b><span>See how it changes your games first</span></div>${ICON.swap}</div></aside>
 </div>
 <div class="foot"><span>NHL data updated Nov 29</span><span>Contact · About</span></div>
</main>${bottom('Games Optimizer')}`;
  return doc('C · Home', css, body);
}

const STAT_COL = {};
const catOf = { G: 1, A: 1, P: 1, PPP: 1, SHP: 1, SOG: 2, HIT: 2, BLK: 2, PIM: 2, FOW: 2 };
function heat(rows) {
  for (const k of SK) {
    const v = rows.map((p) => parseFloat(p.s[k]?.n)).filter((x) => !Number.isNaN(x));
    STAT_COL[k] = [Math.min(...v), Math.max(...v)];
  }
}
const cell = (p, k) => {
  const c = p.s[k]; if (!c) return '<td class="n0"><span class="dash">—</span></td>';
  const [lo, hi] = STAT_COL[k]; const t = hi > lo ? (parseFloat(c.n) - lo) / (hi - lo) : 0;
  return `<td style="--h:${(0.04 + 0.3 * t).toFixed(2)}"><span class="v">${c.n}</span>${c.a != null && c.a !== c.n ? `<span class="a">${c.a}</span>` : ''}</td>`;
};
const pmCls = (s) => (s.startsWith('+') ? 'pos' : s.startsWith('−') || s.startsWith('-') ? 'neg' : '');
const gcell = (v, w = 600) => (v === '—' ? '<td class="n0"><span class="dash">—</span></td>' : `<td style="--h:.06"><span class="v" style="font-weight:${w}">${v}</span></td>`);

export function rankings(rows = 14) {
  const R = D.rank.slice(0, rows);
  heat(D.rank.filter((p) => p.pos !== 'G'));
  const body = `${header('Player Normalizer')}
<main class="wrap">
 <div class="bar"><div class="pillgrp"><span>My Players</span><span class="on">Player Rankings</span></div></div>
 <div class="tt"><h1>Player Rankings</h1><span class="normchip">Normalized to <b>${D.gpBench} GP</b></span><span class="grow"></span><span class="sel"><small>Benchmark</small>League max ${ICON.chev}</span><span class="sel"><small>Season</small>2026–27 ${ICON.chev}</span></div>
 <div class="tools"><span class="cat"><span><i style="background:var(--tang)"></i>Scoring</span><span><i style="background:var(--mint)"></i>Peripherals</span><span><i style="background:var(--ind)"></i>Rates</span><span><i style="background:var(--pink)"></i>Research</span><span class="on">All</span></span><span class="seg"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></span><span class="mg">Min GP <i>10</i></span><span class="sel"><small>Sort</small>Normalized ${ICON.chev}</span></div>
 <div class="tw"><table><thead><tr><th class="pc" style="padding-left:12px">PLAYER</th><th>GP</th>${SK.map((k) => `<th class="c${catOf[k]} ${k === 'P' ? 'sorted' : ''}">${k}</th>`).join('')}<th class="c3">+/-</th><th class="c3">TOI</th><th class="c4">W</th><th class="c4">SV</th><th class="c4">GAA</th><th class="c4">SV%</th><th class="c5">PR</th></tr></thead><tbody>
 ${R.map((p) => `<tr class="${p.mine ? 'mine' : ''} ${p.rank <= 3 ? 'top' : ''}"><td class="pc"><div class="pl"><span class="stripe" style="background:${tc(p.team)}"></span><span class="rk">${p.rank}</span><span class="nm"><b>${esc(p.name)}</b><i>${p.pos} · ${p.team}</i></span></div></td><td class="n0"><span class="v" style="font-weight:700">${p.gp}</span></td>${SK.map((k) => cell(p, k)).join('')}<td class="n0"><span class="v ${pmCls(p.pm)}">${p.pm}</span></td><td class="n0"><span class="v" style="font-weight:600">${p.toi}</span></td>${gcell(p.w)}${gcell(p.sv)}${gcell(p.gaa)}${gcell(p.svp)}<td class="n0"><span class="pr">${p.pr?.n ?? '—'}</span></td></tr>`).join('')}
 </tbody></table></div>
 <div class="foot"><span>Showing 1–${rows} · Show 50 more</span><span>NHL data updated Nov 29</span></div>
</main>${bottom('Player Normalizer')}`;
  return doc('C · Player Rankings', css, body);
}
