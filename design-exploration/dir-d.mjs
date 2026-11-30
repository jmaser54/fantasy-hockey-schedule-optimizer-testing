// Direction D — "Slate": the consolidated final direction. Sleek, understated sports analytics.
// Charcoal-navy chrome, white content, ONE accent (ice teal). Red/yellow stay reserved for opportunity indicators.
// Square-ish corners, hairlines only where they carry structure, Bricolage Grotesque for character + Geist for data.
import { D, esc, SK, DAY, DATE, ICON, isLight, doc } from './common.mjs';

const css = `
:root{--ink:#121826;--ink2:#1b2436;--mut:#586274;--soft:#6a7385;--line:#e6e8ed;--hair:#eff1f4;--well:#f3f4f7;--acc:#0a7f7c;--acc2:#35d6cc;--mine:#e4f2f1;--red:#be123c;--yel:#996e00;--yelbg:#fdf6d3;--need:#b45309}
*{box-sizing:border-box}html,body{margin:0}
body{background:#fff;color:var(--ink);font:14px/1.45 'Geist V',system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}
.disp{font-family:'Bricolage V','Geist V',sans-serif}
a{color:inherit;text-decoration:none}
.ill{display:inline-block;font:600 10.5px/1 'Geist V';letter-spacing:.08em;text-transform:uppercase;border:1px dashed #8a93a6;color:#4d5668;border-radius:3px;padding:3px 6px;background:#fff}
.ill.p{border-color:#b08400;color:#7a5b00;background:#fffbe9}
.ill.e{border-style:solid;border-color:#b9c9c8;color:#0a6764;background:#f3fbfa}
/* chrome */
.top{background:var(--ink);color:#fff;position:sticky;top:0;z-index:40}
.top-in{max-width:1200px;margin:0 auto;padding:0 24px;height:52px;display:flex;align-items:stretch;gap:34px}
.brand{display:flex;align-items:center;gap:10px;font:700 17px 'Bricolage V';letter-spacing:-.01em;white-space:nowrap}
.brand i{font-style:normal;font-weight:400;color:#b9c3d6}
.mark{width:18px;height:18px;background:var(--acc2);border-radius:10px 2px 2px 2px;flex:none}
.areas{display:flex;align-items:stretch;gap:2px}
.areas a{display:flex;align-items:center;gap:7px;padding:0 14px;color:#a7b1c5;font:500 14px 'Geist V';border-bottom:2px solid transparent;white-space:nowrap}
.areas a.on{color:#fff;border-bottom-color:var(--acc2)}
.top-r{margin-left:auto;display:flex;align-items:center;gap:12px;font-size:13px;color:#b9c3d6}
.btn{display:inline-flex;align-items:center;gap:7px;border-radius:4px;padding:7px 13px;font:600 13px 'Geist V';white-space:nowrap}
.btn.acc{background:var(--acc2);color:#04201e}
.btn.ghost{box-shadow:inset 0 0 0 1px #46526b;color:#dbe3f0}
.btn.line{box-shadow:inset 0 0 0 1px #c9cfda;color:var(--ink)}
.need{display:inline-grid;place-items:center;width:17px;height:17px;border-radius:50%;background:var(--need);color:#fff;font:800 11px/1 'Geist V';flex:none}
.strip{background:#fff;border-bottom:1px solid var(--line);position:sticky;top:52px;z-index:39}
.strip-in{max-width:1200px;margin:0 auto;padding:0 24px;height:44px;display:flex;align-items:stretch;gap:24px}
.subs{display:flex;align-items:stretch;gap:24px}
.subs a{display:flex;align-items:center;font:600 14px 'Geist V';color:var(--mut);border-bottom:2px solid transparent;white-space:nowrap}
.subs a.on{color:var(--ink);border-bottom-color:var(--acc)}
.period{margin-left:auto;display:flex;align-items:center;gap:14px}
.seg{display:inline-flex;border-radius:4px;box-shadow:inset 0 0 0 1px #ccd1db;overflow:hidden}
.seg span{padding:5px 12px;font:600 13px 'Geist V';color:var(--mut)}.seg span.on{background:var(--ink);color:#fff}
.range{font:500 13px 'Geist V';color:var(--mut);white-space:nowrap}
.pg{max-width:1200px;margin:0 auto;padding:22px 24px 70px}
/* section heads */
.sh{display:flex;align-items:baseline;gap:12px;margin:0 0 10px}
.sh h2{margin:0;font:700 19px 'Bricolage V';letter-spacing:-.01em}
.sh .meta{color:var(--soft);font-size:12.5px}.sh .sp{flex:1}
/* new-user intro */
.intro{display:flex;align-items:center;gap:24px;padding:4px 0 22px}
.intro h1{margin:0;font:700 30px/1.1 'Bricolage V';letter-spacing:-.02em;max-width:640px}
.intro p{margin:6px 0 0;color:var(--mut);font-size:15px}
.intro .acts{margin-left:auto;display:flex;align-items:center;gap:16px}
.intro .lnk{font:600 13.5px 'Geist V';color:var(--acc);display:flex;align-items:center;gap:7px}
/* nights */
.nights{display:grid;grid-template-columns:repeat(7,1fr);gap:10px;align-items:end;margin-bottom:6px}
.nt{display:flex;flex-direction:column;gap:4px}
.nt .n{font:700 22px/1 'Bricolage V'}.nt .d{font-size:12px;color:var(--mut);display:flex;gap:6px}
.nt .b{height:56px;display:flex;align-items:flex-end}.nt .b i{display:block;width:100%;background:#cdd2dc}
.nt.l .b i{background:var(--acc)}.nt.l .n{color:var(--acc)}
.leg{display:flex;gap:14px;font-size:12px;color:var(--mut);align-items:center}.leg i{display:inline-block;width:10px;height:10px;margin-right:6px;vertical-align:-1px}
/* team table */
.tt{width:100%;border-collapse:collapse}
.tt th{font:600 11px 'Geist V';letter-spacing:.07em;text-transform:uppercase;color:var(--soft);text-align:right;padding:9px 10px 8px;border-bottom:2px solid var(--ink);white-space:nowrap}
.tt th.l{text-align:left}.tt th.s{color:var(--ink)}
.tt td{padding:0 10px;height:34px;text-align:right}
.tt td.l{text-align:left}
.tt tbody tr:nth-child(even) td{background:#fafbfc}
.tt tr.mine td{background:var(--mine)}.tt tr.mine td:first-child{box-shadow:inset 3px 0 0 var(--acc)}
.tt .rk{color:var(--soft);width:34px}.tt .ab{font:700 14px 'Geist V';letter-spacing:.02em;margin-right:10px}.tt .tn{color:var(--mut)}
.tt .gm{font:700 15px 'Geist V'}.tt .z{color:#9aa2b1}
.pips{display:inline-flex;gap:3px;vertical-align:middle}.pips i{width:12px;height:12px;border-radius:2px;background:#e8ebf0}.pips i.g{background:#4a5468}.pips i.l{background:var(--acc)}
.you{display:inline-block;min-width:22px;text-align:center;font:700 12px 'Geist V';background:var(--acc);color:#fff;border-radius:3px;padding:1px 6px}
/* returning home */
.hero{display:grid;grid-template-columns:330px 1fr;gap:36px;align-items:end;padding:2px 0 22px;margin-bottom:6px}
.hero small{display:flex;align-items:center;gap:8px;font:600 12px 'Geist V';letter-spacing:.07em;text-transform:uppercase;color:var(--soft)}
.big{font:700 68px/1 'Bricolage V';letter-spacing:-.04em;margin-top:8px}.big span{font-size:30px;font-weight:500;color:var(--soft);letter-spacing:-.02em;margin:0 3px}
.hero p{margin:8px 0 0;color:var(--mut);font-size:14.5px}.hero p b{color:var(--ink)}
.week{display:grid;grid-template-columns:repeat(7,1fr);gap:0}
.wd{padding:8px 10px 10px;position:relative}
.wd .w{font-size:12px;color:var(--mut)}.wd .c{font:700 24px/1.1 'Bricolage V';margin:4px 0 6px}.wd .c em{font-style:normal;font-size:14px;font-weight:500;color:var(--soft)}
.wd .u{height:3px;background:var(--hair)}
.wd.r .c{color:var(--red)}.wd.r .u{background:var(--red)}
.wd.y .c{color:var(--yel)}.wd.y .u{background:#c99a12}
.wd.sel{background:var(--well)}
.cols{display:grid;grid-template-columns:1fr 360px;gap:44px;align-items:start}
.feed{display:grid;gap:0}
.it{display:grid;grid-template-columns:1fr auto;gap:4px 18px;padding:14px 0 14px 16px;position:relative}
.it::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:3px;background:var(--acc)}
.it.r::before{background:var(--red)}.it.y::before{background:#c99a12}
.it .k{font:600 11px 'Geist V';letter-spacing:.07em;text-transform:uppercase;color:var(--soft);display:flex;gap:8px;align-items:center}
.it h3{margin:3px 0 2px;font:700 16.5px/1.25 'Bricolage V';letter-spacing:-.005em;grid-column:1}
.it p{margin:0;color:var(--mut);font-size:13.5px;grid-column:1;max-width:560px}
.it .go{grid-column:2;grid-row:1/4;align-self:center;font:600 13px 'Geist V';color:var(--acc);white-space:nowrap}
.note{font-size:12.5px;color:var(--soft);margin:10px 0 0 16px;max-width:600px}
.yt{width:100%;border-collapse:collapse}
.yt td{padding:9px 0;vertical-align:top}
.yt tr+tr td{border-top:1px solid var(--hair)}
.yt .ab{font:700 14px 'Geist V';width:46px}.yt .g{font:700 14px 'Geist V';width:44px}.yt .pl{color:var(--mut);font-size:13px}
/* rankings / players */
.ctl{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:2px 0 6px}
.norm{font:500 14px 'Geist V';color:var(--mut)}.norm b{font:700 24px 'Bricolage V';color:var(--ink);margin-left:6px;letter-spacing:-.02em}
.sel{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 10px 0 12px;border-radius:4px;box-shadow:inset 0 0 0 1px #ccd1db;font:600 13px 'Geist V';background:#fff}
.sel small{color:var(--soft);font-weight:500}.sel svg{width:14px;height:14px;color:var(--soft)}
.ctl .sp{flex:1}
.tabs2{display:flex;gap:22px;border-bottom:1px solid var(--line);margin:8px 0 0}
.tabs2 a{padding:8px 0 9px;font:600 13.5px 'Geist V';color:var(--mut);border-bottom:2px solid transparent;margin-bottom:-1px}.tabs2 a.on{color:var(--ink);border-bottom-color:var(--acc)}
.tabs2 .sp{flex:1}.tabs2 .r{display:flex;gap:12px;align-items:center;padding-bottom:5px}
.seg.sm span{padding:4px 10px;font-size:12.5px}
.mgm{display:none!important}.mg{display:inline-flex;align-items:center;gap:7px;font:600 12px 'Geist V';color:var(--soft)}.mg i{font-style:normal;box-shadow:inset 0 0 0 1px #ccd1db;border-radius:4px;padding:4px 10px;color:var(--ink);font-size:13px;min-width:38px;text-align:center}
.cmp{display:flex;gap:10px;align-items:center;margin:10px 0 4px}
.search{flex:1;max-width:340px;height:34px;border-radius:4px;box-shadow:inset 0 0 0 1px #ccd1db;display:flex;align-items:center;padding:0 12px;color:var(--soft);font-size:13.5px}
.clr{height:34px;border-radius:4px;box-shadow:inset 0 0 0 1px #e3b3bf;color:var(--ink);padding:0 12px;display:flex;align-items:center;font:600 13px 'Geist V'}
.tw{overflow-x:auto;margin-top:4px}
.dt{border-collapse:separate;border-spacing:0;width:100%;min-width:1050px}
.dt th{font:600 10.5px 'Geist V';letter-spacing:.08em;text-transform:uppercase;color:var(--soft);text-align:right;padding:10px 6px 8px;border-bottom:2px solid var(--ink);white-space:nowrap;background:#fff}
.dt th.srt{color:var(--ink);box-shadow:inset 0 -3px 0 var(--acc)}
.dt th.pc{text-align:left;padding-left:8px;position:sticky;left:0;z-index:5;width:170px;max-width:170px}
.dt td{padding:5px 6px;text-align:right;white-space:nowrap;vertical-align:middle}
.dt tbody tr:nth-child(even) td{background:#fafbfc}
.dt td.srt{background:#f3f8f8!important}
.dt tr.mine td{background:var(--mine)!important}
.dt td.pc{position:sticky;left:0;z-index:2;text-align:left;background:#fff;padding:5px 6px 5px 8px}
.dt tbody tr:nth-child(even) td.pc{background:#fafbfc}
.dt tr.mine td.pc{box-shadow:inset 3px 0 0 var(--acc)}
.dt tr.sepr td{border-top:1px solid var(--hair)}
.pl{display:flex;gap:7px;align-items:flex-start;width:152px}
.rk{width:19px;text-align:right;font:600 12.5px 'Geist V';color:var(--soft);padding-top:1px;flex:none}
.nm{display:flex;flex-direction:column;line-height:1.2;white-space:normal;min-width:0}
.nm b{font:600 14px/1.2 'Geist V';letter-spacing:-.005em}.nm i{font:500 11.5px 'Geist V';font-style:normal;color:var(--soft);margin-top:1px}
.nm i u{text-decoration:none;color:var(--ink)}
.x{margin-left:6px;color:#8a93a6;font-weight:500}
.v{font-weight:600;font-size:13px;line-height:1.15;display:block}.a{font-size:11px;color:var(--soft);display:block;line-height:1.15}
.dash{color:#b7bdc9}
.pr{font:700 15px 'Bricolage V'}
.lhd th.gb{border-bottom:0}
.foot{display:flex;justify-content:space-between;color:var(--soft);font-size:12px;padding:16px 0 20px}
/* mobile */
.bn,.mtop,.mper{display:none}
@media(max-width:720px){
 .top-in{height:46px;padding:0 14px;gap:10px}.areas,.top-r .hid{display:none}.brand{font-size:16px}
 .strip{top:46px}.strip-in{padding:0 14px;height:40px;gap:14px;overflow-x:auto}.subs{gap:20px}.period{display:none}
 .mper{display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--line);position:static}.mper .seg span{padding:4px 11px;font-size:12.5px}.mper .range{margin-left:auto;font-size:12.5px}
 .pg{padding:14px 14px 90px}
 .intro{flex-direction:column;align-items:flex-start;gap:12px;padding:0 0 16px}.intro h1{font-size:24px}.intro p{font-size:14px}.intro .acts{margin:0;gap:14px}
 .nights{gap:5px}.nt .n{font-size:18px}.nt .d{font-size:10.5px;flex-direction:column}.nt .b{height:44px}
 .tt th{white-space:normal;line-height:1.2;vertical-align:bottom;font-size:10px;letter-spacing:.05em}.tt th,.tt td{padding-left:6px;padding-right:6px}
 .sh{flex-wrap:wrap;gap:4px 10px}.sh .meta,.sh .leg{display:none}.sh .ill{order:3;flex-basis:100%;width:max-content}.leg.m{display:flex!important;margin:-4px 0 8px;font-size:11.5px}.tt td{height:36px}.tt .tn,.tt .hm{display:none}.tt .rk{width:20px}
 .tt td.l{white-space:nowrap}
 .hero{grid-template-columns:1fr;gap:12px;padding-bottom:16px}.big{font-size:52px}.big span{font-size:24px}
 .week{margin:0 -4px}.wd{padding:6px 2px 8px;text-align:center}.wd .w{font-size:10.5px}.wd .c{font-size:15px;margin:3px 0 5px}.wd .c em{display:block;font-size:11px;margin-top:1px}
 .cols{grid-template-columns:1fr;gap:20px}
 .it{grid-template-columns:1fr;padding:12px 0 12px 14px}.it .go{grid-column:1;grid-row:auto;margin-top:4px}.it::before{top:12px;bottom:12px}
 .mgm{display:inline-flex!important;margin-left:auto}.ctl{gap:8px 10px}.ctl .hide-m{display:none}
 .norm b{font-size:21px}
 .cm{display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%}.cm .sel{height:44px;flex-direction:column;align-items:flex-start;justify-content:center;gap:0;position:relative;padding:0 28px 0 10px}.cm .sel small{font-size:10.5px;line-height:1.1}.cm .sel svg{position:absolute;right:8px;top:15px}
 .tabs2{gap:18px;overflow-x:auto;margin-top:6px;white-space:nowrap}.tabs2 .sp,.tabs2 .r{display:none}
 .m2{display:flex!important;gap:10px;align-items:center;margin:8px 0 6px;overflow-x:auto}.m2>*{flex:none}
 .cmp{flex-wrap:nowrap;margin:8px 0 2px}.search{max-width:none;min-width:0}
 .clr{flex:none;font-size:12px;padding:0 9px;line-height:1.15;text-align:center;height:34px}
 .dt{min-width:880px}.dt th.pc{width:auto;max-width:none}
 .pl{width:112px;gap:5px}.rk{width:16px;font-size:11.5px}.nm b{font-size:13px}
 .dt td.pc,.dt th.pc{box-shadow:5px 0 6px -5px #12182626;padding-left:6px}.dt tr.mine td.pc{box-shadow:inset 3px 0 0 var(--acc),5px 0 6px -5px #12182626}
 .dt td{padding:5px 4px}.dt th{padding:9px 4px 7px}
 .bn{display:grid;grid-template-columns:repeat(4,1fr);position:fixed;left:0;right:0;bottom:0;z-index:60;background:var(--ink);padding:0 0 env(safe-area-inset-bottom)}
 .bn a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;height:58px;color:#9eaac0;font:500 10.5px/1.1 'Geist V';text-align:center;position:relative;border-top:2px solid transparent}
 .bn a svg{width:20px;height:20px}.bn a.on{color:#fff;border-top-color:var(--acc2)}.bn a.on svg{color:var(--acc2)}
 .bn .need{position:absolute;top:5px;left:calc(50% + 6px);width:14px;height:14px;font-size:9.5px}
 .foot{padding-bottom:10px;flex-direction:column;gap:4px}
 .dskonly{display:none!important}
}
@media(max-width:380px){.m2{gap:6px!important}.seg.sm span{padding:4px 7px}.m2 .sel{padding:0 6px 0 8px;gap:4px}.m2 .sel svg{display:none}.cm{gap:6px}.strip-in{gap:16px}.subs{gap:16px}.mper .seg span{padding:4px 8px;font-size:12px}.mper .range{font-size:11.5px}.pg{padding-left:12px;padding-right:12px}.big{font-size:46px}.wd .c{font-size:14px}.pl{width:106px}.bn a{font-size:10px}}
`;

const AREAS = ['Games Optimizer', 'Player Normalizer', 'Insights', 'My Team'];
const BN = [['Games<br>Optimizer', 'cal', 'Games Optimizer'], ['Player<br>Normalizer', 'bars', 'Player Normalizer'], ['<br>Insights', 'spark', 'Insights'], ['<br>My Team', 'user', 'My Team']];

function chrome(area, sub, subs, { needs = false, period = false, roster = 0 } = {}) {
  const per = `<div class="seg"><span class="on">Next Week</span><span>Playoffs</span><span>Custom</span></div><span class="range">${D.range}</span>`;
  return `<header class="top"><div class="top-in"><div class="brand"><span class="mark"></span>Playoff <i>Planner</i></div>
 <nav class="areas">${AREAS.map((a) => `<a class="${a === area ? 'on' : ''}">${a}${a === 'My Team' && needs ? '<span class="need">!</span>' : ''}</a>`).join('')}</nav>
 <div class="top-r">${roster ? `<span class="hid">${roster} players on your roster</span>` : '<a class="btn ghost hid">+ Add your roster</a>'}</div></div></header>
<div class="strip"><div class="strip-in"><nav class="subs">${subs.map((s) => `<a class="${s === sub ? 'on' : ''}">${s}</a>`).join('')}</nav>${period ? `<div class="period">${per}</div>` : ''}</div></div>${period ? `<div class="mper">${per}</div>` : ''}`;
}
const bottom = (area, needs) => `<nav class="bn">${BN.map(([l, i, k]) => `<a class="${k === area ? 'on' : ''}">${ICON[i]}<span>${l}</span>${k === 'My Team' && needs ? '<span class="need">!</span>' : ''}</a>`).join('')}</nav>`;
const GAMES = ['Schedules', 'Grid', 'Lineup', 'Trade Lab'];

const pips = (days) => `<span class="pips">${days.map((g, i) => `<i class="${g ? (isLight(D.perNight[i]) ? 'l' : 'g') : ''}"></i>`).join('')}</span>`;
const nightsHtml = () => { const max = Math.max(...D.perNight); return `<div class="nights">${D.perNight.map((n, i) => `<div class="nt ${isLight(n) ? 'l' : ''}"><div class="d"><span>${DAY[i]}</span><span>${DATE[i]}</span></div><div class="n">${n}</div><div class="b"><i style="height:${(n / max) * 100}%"></i></div></div>`).join('')}</div>`; };

function teamTable(withYours) {
  return `<table class="tt"><thead><tr><th class="l">#</th><th class="l">Team</th><th class="hm dskonly">Week</th><th class="s">Games ↓</th><th>Light-Night Games</th>${withYours ? '<th>Your Players</th>' : '<th>Your Players</th>'}</tr></thead><tbody>
${D.teams.map((t) => `<tr class="${withYours && t.yours ? 'mine' : ''}"><td class="l rk">${t.rank}</td><td class="l"><span class="ab">${t.abbr}</span><span class="tn">${esc(t.name)}</span></td><td class="dskonly">${pips(t.days)}</td><td class="gm">${t.games}</td><td class="${t.light ? '' : 'z'}">${t.light}</td><td>${withYours && t.yours ? `<span class="you">${t.yours}</span>` : '<span class="z">–</span>'}</td></tr>`).join('')}</tbody></table>`;
}

export function homeNew() {
  const body = `${chrome('Games Optimizer', 'Schedules', GAMES, { needs: true, period: true })}
<main class="pg">
 <section class="intro"><div><h1>Plan your next week — and your playoff run.</h1><p>Add your roster to see the best moves for your team.</p></div><div class="acts"><a class="btn acc" style="background:var(--acc);color:#fff">+ Add your roster</a><a class="lnk">League Settings <span class="need">!</span></a></div></section>
 <div class="sh"><h2>Games per Night</h2><span class="sp"></span><span class="leg"><span><i style="background:var(--acc)"></i>Light night: 8 or fewer games (4 in range)</span></span></div>
 <div class="leg m" style="display:none"><span><i style="background:var(--acc)"></i>Light night: 8 or fewer games (4 in range)</span></div>${nightsHtml()}
 <div class="sh" style="margin-top:26px"><h2>NHL Team Schedules</h2><span class="meta">Click a team to view game dates.</span></div>
 ${teamTable(false)}
 <div class="foot"><span>NHL data updated Nov 29</span><span>Contact · About</span></div>
</main>${bottom('Games Optimizer', true)}`;
  return doc('D · Home (new user)', css, body);
}

const WK = [[9, 9, ''], [14, 13, 'y'], [6, 6, ''], [16, 14, 'r'], [8, 8, ''], [19, 16, 'y'], [11, 8, '']];
export function homeReturning() {
  const teams = { NYR: [], NSH: [] }; for (const p of D.mine) (teams[p.team] ??= []).push(p.name.split(' ').slice(-1)[0]);
  const yt = D.teams.filter((t) => t.yours).sort((a, b) => b.games - a.games || b.light - a.light);
  const body = `${chrome('Games Optimizer', 'Lineup', GAMES, { period: true, roster: 18 })}
<main class="pg">
 <section class="hero"><div><small>Sample roster <span class="ill">Figures illustrative</span></small><div class="big disp">74<span>of</span>83</div><p><b>scheduled games fit your lineup.</b><br><span style="color:var(--soft)">Skaters 58/64 · Goalies 16/19</span></p></div>
  <div><div class="week">${WK.map(([s, l, c], i) => `<div class="wd ${c}"><div class="w">${DAY[i]} ${DATE[i].split(' ')[1]}</div><div class="c">${l}<em>/ ${s}</em></div><div class="u"></div></div>`).join('')}</div>
  <div class="leg" style="margin-top:10px"><span style="color:var(--red);font-weight:600">Red: an open spot, a benched player’s game fits</span><span style="color:var(--yel);font-weight:600">Yellow: games with no room</span></div></div></section>
 <div class="cols"><section><div class="sh"><h2>For your team</h2><span class="ill p">Illustrative · personalized feed is proposed</span></div>
  <div class="feed">
   <div class="it r"><div class="k">Open spot <span class="ill e">Exists today · Lineup</span></div><h3>Thursday has room for Matthew Tkachuk</h3><p>FLA plays Tue, Thu and Sat. His Thursday game fits at UTIL without benching anyone.</p><a class="go">Set Dec 3 lineup →</a></div>
   <div class="it"><div class="k">Schedule <span class="ill e">Exists today · Schedules</span></div><h3>Stützle and Saros play four times</h3><p>Ottawa and Nashville each play four games, two on light nights. Montréal (Larkin) does too.</p><a class="go">Team Schedules →</a></div>
   <div class="it"><div class="k">Pickup <span class="ill e">Exists today · General Insights</span></div><h3>Vincent Trocheck (UTA): power play up</h3><p>Power-play share up from 29% to 81% in 8 of his last 8 games. An estimate, not a promise.</p><a class="go">General Insights →</a></div>
   <div class="it"><div class="k">Pickup for your roster <span class="ill p">Proposed · not built</span></div><h3>Trocheck would fill your open UTIL on Thursday</h3><p>Combines the power-play signal with the open spot above. Insights doesn’t cross-reference your roster this way today.</p><a class="go">Preview in Trade Lab →</a></div>
  </div></section>
  <aside><div class="sh"><h2>Your teams</h2><span class="meta">next week</span></div>
   <table class="yt"><tbody>${yt.map((t) => `<tr><td class="ab">${t.abbr}</td><td class="g">${t.games}</td><td class="pl">${[...(teams[t.abbr] ?? []), ...(t.abbr === 'NYR' ? ['Shesterkin'] : t.abbr === 'NSH' ? ['Saros'] : [])].join(', ')}</td></tr>`).join('')}</tbody></table></aside></div>
 <div class="foot"><span>NHL data updated Nov 29</span><span>Contact · About</span></div>
</main>${bottom('Games Optimizer', false)}`;
  return doc('D · Home (returning user)', css, body);
}

/* ---------- Rankings & My Players ---------- */
const cell = (c, cls = '') => (c ? `<td class="${cls}"><span class="v">${c.n}</span>${c.a != null && c.a !== c.n ? `<span class="a">${c.a}</span>` : ''}</td>` : `<td class="${cls}"><span class="dash">—</span></td>`);
const pm = (s) => (s === '—' ? '<span class="dash">—</span>' : `<span class="v">${s}</span>`);
const g = (v) => (v === '—' ? '<td><span class="dash">—</span></td>' : `<td><span class="v">${v}</span></td>`);
function head(goalies) {
  return `<thead><tr><th class="pc">Player</th><th>GP</th>${SK.map((k) => `<th class="${k === 'P' ? 'srt' : ''}">${k}${k === 'P' ? ' ↓' : ''}</th>`).join('')}<th>+/-</th><th>TOI</th>${goalies ? '<th>W</th><th>SV</th><th>GAA</th><th>SV%</th>' : ''}<th>PR</th></tr></thead>`;
}
function row(p, { rank, mine, cmp, goalies = true }) {
  return `<tr class="${mine ? 'mine' : ''}"><td class="pc"><div class="pl">${rank != null ? `<span class="rk">${rank}</span>` : ''}<span class="nm"><b>${esc(p.name)}</b><i>${p.pos} · ${p.team}${cmp ? '<span class="x">✕</span>' : ''}</i></span></div></td><td><span class="v">${p.gp}</span></td>${SK.map((k) => cell(p.s[k], k === 'P' ? 'srt' : '')).join('')}<td>${pm(p.pm)}</td><td>${pm(p.toi)}</td>${goalies ? g(p.w) + g(p.sv) + g(p.gaa) + g(p.svp) : ''}<td><span class="pr">${p.pr?.n ?? '—'}</span></td></tr>`;
}
const controls = (extra) => `<div class="ctl"><span class="norm">Normalized to<b>${D.gpBench} GP</b></span>${extra ? '' : '<span class="mg mgm">Min GP <i>10</i></span>'}<span class="sp"></span><div class="cm" style="display:flex;gap:10px"><span class="sel"><small>Benchmark</small>League max ${ICON.chev}</span><span class="sel"><small>Season</small>2026–27 ${ICON.chev}</span></div></div>
<div class="tabs2"><a>Scoring</a><a>Peripherals</a><a>Rates</a><a>Research</a><a class="on">All</a><span class="sp"></span><div class="r"><span class="sel" style="height:30px"><small>Sort</small>Normalized ${ICON.chev}</span>${extra ? '' : '<div class="seg sm"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></div><span class="mg">Min GP <i>10</i></span>'}${extra ? '<div class="seg sm"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></div>' : ''}</div></div>
<div class="m2" style="display:none"><span class="sel" style="height:32px"><small>Sort</small>Normalized ${ICON.chev}</span><div class="seg sm"><span class="on">All</span><span>C</span><span>LW</span><span>RW</span><span>D</span><span>G</span></div></div>`;

export function rankings(rows = 16) {
  const body = `${chrome('Player Normalizer', 'Player Rankings', ['My Players', 'Player Rankings'])}
<main class="pg">${controls(false)}
 <div class="tw"><table class="dt">${head(true)}<tbody>${D.rank.slice(0, rows).map((p) => row(p, { rank: p.rank, mine: p.mine })).join('')}</tbody></table></div>
 <div class="foot"><span>Showing 1–${rows} · Show 50 more</span><span>NHL data updated Nov 29</span></div>
</main>${bottom('Player Normalizer', false)}`;
  return doc('D · Player Rankings', css, body);
}

export function players() {
  const find = (n) => ({ ...D.rank.find((p) => p.name === n) });
  const list = D.mine.map((p) => ({ p, cmp: false }));
  const ins = (name, after) => { const i = list.findIndex((x) => x.p.name === after); list.splice(i + 1, 0, { p: find(name), cmp: true }); };
  ins('Cutter Gauthier', 'Kirill Kaprizov'); ins('Macklin Celebrini', 'Jack Eichel');
  const body = `${chrome('Player Normalizer', 'My Players', ['My Players', 'Player Rankings'])}
<main class="pg">${controls(true)}
 <div class="cmp"><span class="search">Compare a player…</span><span class="clr">Clear comparison players</span></div>
 <div class="tw"><table class="dt" style="min-width:0">${head(false)}<tbody>${list.map(({ p, cmp }) => row(p, { mine: !cmp, cmp, goalies: false })).join('')}</tbody></table></div>
 <div class="foot"><span>Your skaters (shaded) and comparison players (✕), sorted together</span><span>NHL data updated Nov 29</span></div>
</main>${bottom('Player Normalizer', false)}`;
  return doc('D · My Players', css, body);
}
