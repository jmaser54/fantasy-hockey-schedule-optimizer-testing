// Direction B — "Game Program": warm cream paper, deep pine + brick + gold, a friendly serif for headlines.
// Insights-first home ("Your week"), soft cards, grouping by tint instead of lines, no-scroll player cards on phones.
import { D, esc, firstName, lastName, SK, DAY, DNUM, DATE, TIERS, ICON, isLight, doc, mockTag } from './common.mjs';

const css = `
:root{--cream:#f6efe0;--paper:#fffaf0;--ink:#22302a;--mut:#6b6a58;--pine:#1d4a37;--pine2:#2f6d52;--brick:#b5472d;--gold:#e2a62b;--sage:#e1ebd9;--butter:#fbebb8;--rose:#f6dcd1;--tan:#efe5cf}
*{box-sizing:border-box}html,body{margin:0}
body{background:var(--cream);color:var(--ink);font:14px/1.45 'DM Sans V',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.ser{font-family:'Fraunces V',Georgia,serif;font-optical-sizing:auto}
.wrap{max-width:1180px;margin:0 auto;padding:0 24px}
/* header: one row, areas left, tabs right */
.hd{position:sticky;top:0;z-index:30;background:var(--cream)}
.hd-in{max-width:1180px;margin:0 auto;padding:0 24px;height:60px;display:flex;align-items:center;gap:22px}
.brand{font:600 24px/1 'Fraunces V';color:var(--pine);letter-spacing:-.01em;display:flex;align-items:center;gap:8px}
.brand i{font-style:italic;font-weight:500;color:var(--brick)}
.brand .dotmark{width:22px;height:22px;border-radius:50%;background:var(--pine);box-shadow:inset 0 0 0 5px var(--cream),inset 0 0 0 7px var(--pine);flex:none}
.areas{display:flex;gap:4px;background:var(--tan);padding:4px;border-radius:99px}
.areas a{padding:7px 15px;border-radius:99px;font:600 14px 'DM Sans V';color:#58563f;text-decoration:none;white-space:nowrap}
.areas a.on{background:var(--pine);color:#fff7e6}
.tabs{margin-left:auto;display:flex;gap:18px}
.tabs a{font:600 14px 'DM Sans V';color:#6b6a58;padding:6px 0;border-bottom:2.5px solid transparent;text-decoration:none}
.tabs a.on{color:var(--pine);border-bottom-color:var(--brick)}
.need{display:inline-grid;place-items:center;width:17px;height:17px;border-radius:50%;background:var(--gold);color:#3a2800;font:800 11px/1 'DM Sans V';margin-left:6px}
/* page */
.ph{display:flex;align-items:flex-end;gap:14px;flex-wrap:wrap;margin:14px 0 14px}
.ph h1{font:600 38px/1 'Fraunces V';letter-spacing:-.02em;margin:0;color:var(--pine)}
.ph .rg{font:500 16px 'Fraunces V';font-style:italic;color:var(--brick);padding-bottom:4px}
.ph .sp{flex:1}
.pill3{display:inline-flex;background:var(--tan);border-radius:99px;padding:3px}
.pill3 span{padding:6px 15px;border-radius:99px;font:600 13px 'DM Sans V';color:#58563f}.pill3 span.on{background:var(--paper);color:var(--pine);box-shadow:0 1px 3px #3b2f1a24}
.card{background:var(--paper);border-radius:20px;box-shadow:0 1px 0 #fff inset,0 2px 8px #5b43161a}
.grid{display:grid;grid-template-columns:1fr 340px;gap:18px;align-items:start}
.hero{background:var(--pine);color:#fff7e6;border-radius:22px;padding:22px 26px;display:grid;grid-template-columns:1fr auto;gap:8px 28px;position:relative;overflow:hidden}
.hero::after{content:"";position:absolute;right:-70px;bottom:-110px;width:300px;height:300px;border-radius:50%;border:2px solid #ffffff1c;box-shadow:inset 0 0 0 26px #ffffff08}
.hero small{font:700 11px 'DM Sans V';letter-spacing:.12em;text-transform:uppercase;color:#bfd8c5}
.big{font:600 62px/1 'Fraunces V';letter-spacing:-.03em;margin-top:4px}.big span{font-size:30px;font-weight:400;color:#bfd8c5;margin:0 4px}
.hero p{margin:6px 0 0;color:#dbe9dd;font-size:15px}
.hero .meta{display:flex;gap:16px;margin-top:14px;font-size:13px;color:#cfe3d4}.hero .meta b{color:#fff7e6;font-weight:700}
.week{display:flex;gap:6px;align-self:end;position:relative;z-index:1}
.wd{width:52px;text-align:center}.wd .bar{height:70px;background:#ffffff18;border-radius:10px;position:relative;overflow:hidden}.wd .bar i{position:absolute;left:0;right:0;bottom:0;background:var(--gold);border-radius:10px}
.wd.lt .bar i{background:#9fd6a8}.wd span{display:block;font:600 11px 'DM Sans V';margin-top:5px;color:#cfe3d4}
.sec{display:flex;align-items:baseline;gap:10px;margin:22px 2px 10px}.sec h2{font:600 22px 'Fraunces V';margin:0;color:var(--pine);letter-spacing:-.01em}.sec span{color:var(--mut);font-size:13px}
.recs{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.rec{padding:16px 16px 14px;display:flex;flex-direction:column;gap:6px;border-radius:18px}
.rec .ic{width:34px;height:34px;border-radius:11px;display:grid;place-items:center}.rec .ic svg{width:19px;height:19px}
.rec.g .ic{background:var(--butter);color:#7a5600}.rec.b .ic{background:var(--rose);color:var(--brick)}.rec.s .ic{background:var(--sage);color:var(--pine)}
.rec h3{margin:4px 0 0;font:600 18px/1.2 'Fraunces V';letter-spacing:-.01em}
.rec p{margin:0;color:#4a4f45;font-size:13.5px}
.rec a{margin-top:auto;padding-top:6px;color:var(--brick);font:700 13px 'DM Sans V';display:flex;align-items:center;gap:5px}.rec a svg{width:14px;height:14px}
.tag{align-self:flex-start;font:700 10px 'DM Sans V';letter-spacing:.08em;text-transform:uppercase;color:#7a5600;background:var(--butter);border-radius:99px;padding:2px 8px}
.nights{padding:14px 16px 8px}
.nights h3{margin:0 0 8px;font:600 18px 'Fraunces V';color:var(--pine)}
.nrow{display:grid;grid-template-columns:96px 1fr 26px;gap:10px;align-items:center;padding:5px 0}
.nrow b{font:600 13px 'DM Sans V';white-space:nowrap}.nrow b em{font-style:normal;color:var(--mut);font-weight:500;margin-left:4px}
.nrow .tr{height:10px;border-radius:6px;background:var(--tan);overflow:hidden}.nrow .tr i{display:block;height:100%;border-radius:6px;background:var(--pine2)}
.nrow.lt .tr i{background:var(--gold)}
.nrow .c{font:700 15px 'DM Sans V';text-align:right}
.legend{font-size:12px;color:var(--mut);margin:4px 0 8px;display:flex;align-items:center;gap:6px}.legend i{width:10px;height:10px;border-radius:3px;background:var(--gold)}
.four{padding:14px 16px;margin-top:14px}.four h3{margin:0 0 8px;font:600 18px 'Fraunces V';color:var(--pine)}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips span{font:700 12.5px 'DM Sans V';border-radius:99px;padding:4px 10px;background:var(--tan);color:#4a4733}
.chips span.y{background:var(--pine);color:#fff7e6}
.tools{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:2px}
.tool{padding:14px 16px;border-radius:16px;display:flex;flex-direction:column;gap:3px;background:var(--tan);box-shadow:none}
.tool b{font:600 17px 'Fraunces V';color:var(--pine)}.tool span{font-size:12.5px;color:var(--mut)}
.foot{display:flex;justify-content:space-between;color:var(--mut);font-size:11.5px;padding:22px 0 40px}
/* rankings */
.ctl{padding:12px 14px;display:grid;gap:10px;background:var(--sage);box-shadow:none;border-radius:18px;margin-bottom:12px}
.ctl .r1{display:flex;align-items:center;gap:14px;flex-wrap:wrap}.ctl .r2{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.norm{font:600 13px 'DM Sans V';color:var(--mut)}.norm b{font:600 24px/1 'Fraunces V';color:var(--pine);margin-left:6px}
.sel{display:inline-flex;align-items:center;gap:8px;background:var(--paper);border-radius:12px;padding:6px 12px;font:600 13px 'DM Sans V';box-shadow:0 1px 2px #5b43161f}
.sel small{color:var(--mut);font-weight:500}.sel svg{width:14px;height:14px;color:var(--mut)}
.seg{display:inline-flex;gap:2px;background:#cfdcc6;border-radius:12px;padding:3px}
.seg span{padding:5px 13px;border-radius:9px;font:600 13px 'DM Sans V';color:#45604f}.seg span.on{background:var(--paper);color:var(--pine);box-shadow:0 1px 2px #5b43161f}
.mg{display:inline-flex;align-items:center;gap:6px;font:600 12px 'DM Sans V';color:var(--mut)}.mg i{font-style:normal;background:var(--paper);border-radius:9px;padding:4px 11px;color:var(--ink);font-size:13px}
.tw{overflow-x:auto;border-radius:20px;background:var(--paper);box-shadow:0 2px 8px #5b43161a;padding:6px 8px 10px}
table{border-collapse:separate;border-spacing:0 3px;width:100%;font-variant-numeric:tabular-nums}
th{font:700 11px 'DM Sans V';letter-spacing:.09em;text-transform:uppercase;color:var(--pine);text-align:right;padding:8px 4px 6px;white-space:nowrap}
tr.gh th{padding:4px 4px 0;text-align:center;font-size:10px;letter-spacing:.12em}
tr.gh th span{display:block;border-radius:8px;padding:3px 0;color:#fff7e6}
.G1{background:var(--pine2)}.G2{background:#a97c1f}.G3{background:var(--brick)}.G4{background:#4b6b8a}.G5{background:#6b6a58}
td{padding:5px 4px;text-align:right;white-space:nowrap;vertical-align:middle}
td:first-child{border-radius:14px 0 0 14px}td:last-child{border-radius:0 14px 14px 0}
tbody tr td{background:transparent}
tbody tr:nth-child(odd) td{background:#fbf3e1}
tbody tr.mine td{background:var(--sage)}
tbody tr td.t2{box-shadow:inset 0 0 0 99px #e2a62b0d}
td.pc,th.pc{position:sticky;left:0;z-index:2;text-align:left}
tbody tr:nth-child(odd) td.pc{background:#fbf3e1}tbody tr.mine td.pc{background:var(--sage)}tbody tr td.pc{background:var(--paper)}
th.pc{background:var(--paper);z-index:3}
.pl{display:flex;align-items:center;gap:9px;padding-left:8px;width:146px}
.rk{font:600 18px 'Fraunces V';width:24px;text-align:center;color:#a09273;flex:none}
.top .rk{color:var(--brick)}
.nm{display:flex;flex-direction:column;line-height:1.2;min-width:0;white-space:normal}
.nm b{font:700 14px/1.15 'DM Sans V'}.nm i{font:500 11.5px 'DM Sans V';font-style:normal;color:var(--mut);margin-top:1px}
.mine .nm b{color:var(--pine)}
.v{font-weight:700;font-size:13.5px;display:block;line-height:1.15}.a{font-size:10.5px;color:#9a9170;display:block;line-height:1.1}
.dash{color:#cdbf9f}.pos{color:#1f7a4d}.neg{color:var(--brick)}
.pr{font:600 17px 'Fraunces V'}
/* mobile cards */
.cards{display:none}
.mtop{display:none}
@media(max-width:720px){
 .wrap{padding:0 12px}
 .hd-in{height:52px;padding:0 14px;gap:10px}.brand{font-size:21px}
 .areas.d,.tabs.d{display:none}
 .menu{display:flex!important;margin-left:auto;align-items:center;gap:6px;background:var(--pine);color:#fff7e6;border-radius:99px;padding:7px 8px 7px 14px;font:600 13px 'DM Sans V'}.menu svg{width:16px;height:16px}
 .mtop{display:flex;gap:2px;overflow-x:auto;padding:0 12px 6px;position:sticky;top:52px;z-index:29;background:var(--cream)}
 .mtop a{white-space:nowrap;font:600 13.5px 'DM Sans V';padding:6px 13px;border-radius:99px;color:#58563f}.mtop a.on{background:var(--tan);color:var(--pine)}
 .ph{margin:4px 0 8px;gap:6px}.ph h1{font-size:28px}.ph .rg{font-size:13px;padding-bottom:2px}.ph .sp{display:none}.pgr .rg{display:none}
 .pill3{width:100%}.pill3 span{flex:1;text-align:center;padding:6px 4px}
 .grid{grid-template-columns:1fr;gap:12px}
 .hero{padding:16px 16px 14px;grid-template-columns:1fr;border-radius:20px}.big{font-size:48px}.big span{font-size:24px}.hero p{font-size:14px}
 .week{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:6px}.wd{width:auto}.wd .bar{height:46px}
 .recs{grid-template-columns:1fr;gap:8px}.rec{padding:11px 14px 10px;gap:3px}.rec .ic{display:none}.rec h3{font-size:16.5px;margin:2px 0 0}.rec p{font-size:13px}.rec a{padding-top:2px}
 .hero p{margin-top:4px}.hero .meta{margin-top:8px;gap:12px;font-size:12.5px}
 .sec{margin:16px 2px 8px}.sec span{display:none}
 .tools{grid-template-columns:1fr 1fr;gap:8px}
 .nights.d{display:none}
 .ctl{padding:10px;margin:0 -2px 8px;border-radius:16px}.ctl .r1,.ctl .r2{flex-wrap:nowrap;overflow-x:auto;gap:8px}.ctl .r1>*,.ctl .r2>*{flex:none}.norm b{font-size:21px}
 .tw{display:none}
 .cards{display:grid;gap:8px}
 .pc2{background:var(--paper);border-radius:16px;padding:8px 10px 6px;box-shadow:0 1px 4px #5b43161a}
 .pc2.mine{background:var(--sage);box-shadow:inset 4px 0 0 var(--pine2)}
 .ch{display:flex;align-items:center;gap:10px}
 .ch .rk{font:600 20px 'Fraunces V';width:26px;color:#a09273;text-align:center}.ch.top .rk{color:var(--brick)}
 .ch .nm b{font-size:15.5px}.ch .nm{flex:1}
 .ch .prb{text-align:right;line-height:1}.prb small{display:block;font:700 9px 'DM Sans V';letter-spacing:.1em;color:var(--mut);text-transform:uppercase}.prb b{font:600 20px 'Fraunces V';color:var(--pine)}.ch{gap:8px}
 .sg{display:grid;grid-template-columns:repeat(6,1fr);gap:4px 2px;margin-top:6px;padding-top:8px;border-top:0;background:linear-gradient(#0000,#0000)}
 .sc{text-align:center}.sc label{display:block;font:700 9px 'DM Sans V';letter-spacing:.08em;color:var(--pine2);text-transform:uppercase}
 .sc .v{font-size:13.5px}.sc.h .v{color:var(--pine)}
 .sgw{background:#fbf3e1;border-radius:10px;padding:4px 2px 5px;margin-top:6px}.mine .sgw{background:#ffffff80}
 .sgw .sg{margin-top:0}.sgw .sg+.sg{margin-top:4px}.sc .a{font-size:10px}
 .foot{padding-bottom:30px}
}
.menu{display:none}
`;

const areaNames = ['Games Optimizer', 'Player Normalizer', 'Insights', 'My Team'];
const header = (area, subs, sub) => `<header class="hd"><div class="hd-in"><div class="brand"><span class="dotmark"></span>Playoff <i>Planner</i></div>
<nav class="areas d">${areaNames.map((a) => `<a class="${a === area ? 'on' : ''}">${a}${a === 'My Team' ? '<span class="need">!</span>' : ''}</a>`).join('')}</nav>
<nav class="tabs d">${subs.map((s) => `<a class="${s === sub ? 'on' : ''}">${s}</a>`).join('')}</nav>
<span class="menu">${area} ${ICON.chev}</span></div></header>
<nav class="mtop">${subs.map((s) => `<a class="${s === sub ? 'on' : ''}">${s}</a>`).join('')}</nav>`;

const dayFlag = (i) => isLight(D.perNight[i]);

export function home() {
  const max = Math.max(...D.perNight);
  const lineup = [0.86, 0.92, 0.7, 0.95, 0.8, 0.94, 0.88]; // illustrative fill for the sample roster
  const fours = D.teams.filter((t) => t.games === 4);
  const body = `${header('Games Optimizer', ['Schedules', 'Grid', 'Lineup', 'Trade Lab'], 'Lineup')}
<main class="wrap">
 <div class="ph"><h1>Your week</h1><span class="rg">${D.range}</span><span class="sp"></span><div class="pill3"><span class="on">Next Week</span><span>Playoffs</span><span>Custom</span></div></div>
 <div class="grid"><div>
  <section class="hero"><div><small>Games that fit your lineup</small><div class="big">74<span>of</span>83</div><p>scheduled games this week. You’re leaving <b>9</b> on the table.</p>
   <div class="meta"><span>Skaters <b>58/64</b></span><span>Goalies <b>16/19</b></span><span>3 open spots</span></div></div>
   <div class="week">${D.perNight.map((n, i) => `<div class="wd ${dayFlag(i) ? 'lt' : ''}"><div class="bar"><i style="height:${lineup[i] * 100}%"></i></div><span>${DAY[i]}</span></div>`).join('')}</div></section>
  <div class="sec"><h2>Worth a look this week</h2><span>Built from your roster and the schedule</span></div>
  <div class="recs">
   <article class="card rec b"><div class="ic">${ICON.bench}</div><span class="tag" style="background:var(--rose);color:var(--brick)">Open spot</span><h3>Thursday has room for Matthew Tkachuk</h3><p>FLA plays Tue, Thu and Sat. His Thursday game fits at UTIL without sitting anyone.</p><a>Set Dec 3 lineup ${ICON.arrow}</a></article>
   <article class="card rec s"><div class="ic">${ICON.cal}</div><span class="tag" style="background:var(--sage);color:var(--pine)">Schedule</span><h3>Stützle and Josi play four times</h3><p>Ottawa and Nashville each play four games, two on light nights. Montréal does too (Larkin).</p><a>See all 32 teams ${ICON.arrow}</a></article>
   <article class="card rec g"><div class="ic">${ICON.flame}</div><span class="tag">Pickup to watch</span><h3>Vincent Trocheck, UTA</h3><p>Power-play share up from 29% to 81% in 8 of his last 8 games. An estimate, not a promise.</p><a>Open Insights ${ICON.arrow}</a></article>
  </div>
  <div class="sec"><h2>Everything else</h2></div>
  <div class="tools"><a class="card tool"><b>Schedules</b><span>Which teams play most, and on light nights</span></a><a class="card tool"><b>Grid</b><span>Every team, every night</span></a><a class="card tool"><b>Lineup</b><span>Day by day, with your bench</span></a><a class="card tool"><b>Trade Lab</b><span>Test a drop or pickup first</span></a></div>
 </div>
 <aside><section class="card nights"><h3>Games each night</h3><div class="legend"><i></i>Light night: 8 or fewer</div>
  ${D.perNight.map((n, i) => `<div class="nrow ${dayFlag(i) ? 'lt' : ''}"><b>${DAY[i]}<em>${DATE[i]}</em></b><div class="tr"><i style="width:${(n / max) * 100}%"></i></div><span class="c">${n}</span></div>`).join('')}</section>
  <section class="card four"><h3>Teams playing four</h3><div class="chips">${fours.map((t) => `<span class="${t.yours ? 'y' : ''}">${t.abbr}${t.yours ? ' · ' + t.yours : ''}</span>`).join('')}</div><p style="margin:10px 0 0;font-size:12.5px;color:var(--mut)">Dark chips have your players.</p></section></aside></div>
 <div class="foot"><span>NHL data updated Nov 29</span><span>Contact · About</span></div>
</main>${mockTag}`;
  return doc('B · Home', css, body);
}

const GR = [['Scoring', 'G1', ['G', 'A', 'P', 'PPP', 'SHP']], ['Peripherals', 'G2', ['SOG', 'HIT', 'BLK', 'PIM', 'FOW']]];
const cell = (c, cls = '') => (c ? `<td class="${cls}"><span class="v">${c.n}</span>${c.a != null && c.a !== c.n ? `<span class="a">${c.a}</span>` : ''}</td>` : `<td class="${cls}"><span class="dash">—</span></td>`);
const pmCls = (s) => (s.startsWith('+') ? 'pos' : s.startsWith('−') || s.startsWith('-') ? 'neg' : '');

export function rankings(rows = 14) {
  const R = D.rank.slice(0, rows);
  const cardStats = (p) => {
    const g = (k) => `<div class="sc ${k === 'P' ? 'h' : ''}"><label>${k}</label>${p.s[k] ? `<span class="v">${p.s[k].n}</span>${p.s[k].a != null && p.s[k].a !== p.s[k].n ? `<span class="a">${p.s[k].a}</span>` : ''}` : '<span class="dash">—</span>'}</div>`;
    if (p.pos === 'G') return `<div class="sgw"><div class="sg" style="grid-template-columns:repeat(4,1fr)">${[['W', p.w], ['SV', p.sv], ['GAA', p.gaa], ['SV%', p.svp]].map(([l, v]) => `<div class="sc"><label>${l}</label><span class="v">${v}</span></div>`).join('')}</div></div>`;
    return `<div class="sgw"><div class="sg">${['G', 'A', 'P', 'PPP', 'SHP', 'SOG'].map(g).join('')}</div><div class="sg">${['HIT', 'BLK', 'PIM', 'FOW'].map(g).join('')}<div class="sc"><label>+/-</label><span class="v ${pmCls(p.pm)}">${p.pm}</span></div><div class="sc"><label>TOI</label><span class="v" style="font-weight:600">${p.toi}</span></div></div></div>`;
  };
  const body = `${header('Player Normalizer', ['My Players', 'Player Rankings'], 'Player Rankings')}
<main class="wrap">
 <div class="ph pgr"><h1>Player Rankings</h1><span class="rg">NHL stats, normalized to your benchmark</span></div>
 <section class="card ctl"><div class="r1"><span class="norm">Normalized to<b>${D.gpBench} GP</b></span><span class="sel"><small>Benchmark</small>League max ${ICON.chev}</span><span class="sel"><small>Season</small>2026–27 ${ICON.chev}</span><span class="sel"><small>Sort</small>Normalized ${ICON.chev}</span></div>
  <div class="r2"><span class="seg"><span>Scoring</span><span>Peripherals</span><span>Rates</span><span>Research</span><span class="on">All</span></span><span class="seg"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></span><span class="mg">Min GP <i>10</i></span></div></section>
 <div class="tw"><table><thead><tr class="gh"><th class="pc"></th><th></th><th colspan="5"><span class="G1">Scoring</span></th><th colspan="5"><span class="G2">Peripherals</span></th><th colspan="2"><span class="G3">Rates</span></th><th colspan="4"><span class="G4">Goalies</span></th><th><span class="G5">Rating</span></th></tr>
 <tr><th class="pc" style="text-align:left;padding-left:12px">Player</th><th>GP</th>${SK.map((k) => `<th>${k}</th>`).join('')}<th>+/-</th><th>TOI</th><th>W</th><th>SV</th><th>GAA</th><th>SV%</th><th>PR</th></tr></thead><tbody>
 ${R.map((p) => `<tr class="${p.mine ? 'mine' : ''} ${p.rank <= 3 ? 'top' : ''}"><td class="pc"><div class="pl"><span class="rk">${p.rank}</span><span class="nm"><b>${esc(p.name)}</b><i>${p.pos} · ${p.team}</i></span></div></td><td><span class="v" style="font-weight:600">${p.gp}</span></td>${SK.map((k) => cell(p.s[k])).join('')}<td><span class="v ${pmCls(p.pm)}">${p.pm}</span></td><td><span class="v" style="font-weight:500">${p.toi}</span></td>${['w', 'sv', 'gaa', 'svp'].map((k) => `<td>${p[k] === '—' ? '<span class="dash">—</span>' : `<span class="v" style="font-weight:600">${p[k]}</span>`}</td>`).join('')}<td><span class="pr">${p.pr?.n ?? '—'}</span></td></tr>`).join('')}
 </tbody></table></div>
 <div class="cards">${R.slice(0, 10).map((p) => `<article class="pc2 ${p.mine ? 'mine' : ''}"><div class="ch ${p.rank <= 3 ? 'top' : ''}"><span class="rk">${p.rank}</span><span class="nm"><b>${esc(p.name)}</b><i>${p.pos} · ${p.team} · ${p.gp} GP</i></span><span class="prb"><small>PR</small><b>${p.pr?.n ?? '—'}</b></span></div>${cardStats(p)}</article>`).join('')}</div>
 <div class="foot"><span>Showing 1–${rows} · Show 50 more</span><span>NHL data updated Nov 29</span></div>
</main>${mockTag}`;
  return doc('B · Player Rankings', css, body);
}
