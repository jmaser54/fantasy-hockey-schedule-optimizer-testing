// Review page for the final direction: d.html (each screen at desktop, 390px and 360px).
import fs from 'fs';
const H = JSON.parse(fs.readFileSync(new URL('./heights-d.json', import.meta.url)));
const SCREENS = [['home-new', 'Home · new user', 'No roster, league settings incomplete. Same content as today’s Schedules page, with a single quiet prompt.'], ['home-returning', 'Home · returning user', 'Populated roster. Lineup fit, day indicators and a feed. Figures and the proposed item are illustrative.'], ['rankings', 'Player Rankings', 'Real stats, normalized to 29 GP. Your players shaded.'], ['players', 'My Players', 'Your skaters shaded; comparison players (✕) white.']];
const css = `*{box-sizing:border-box}body{margin:0;background:#eceef2;color:#121826;font:15px/1.5 system-ui,sans-serif}.w{max-width:1320px;margin:0 auto;padding:24px 20px 60px}h1{margin:0 0 4px;font-size:30px;letter-spacing:-.02em}h2{margin:40px 0 4px;font-size:20px}.lead{color:#586274;margin:0 0 10px;max-width:860px}
nav a{margin-right:16px;color:#0a6f6c;font-weight:600;text-decoration:none}.key{display:flex;gap:18px;flex-wrap:wrap;font-size:13px;color:#4d5668;margin:10px 0}.key b{border:1px dashed #8a93a6;border-radius:3px;padding:2px 6px;font-size:11px;letter-spacing:.06em}
.fr{position:relative;border-radius:8px;overflow:hidden;box-shadow:0 0 0 1px #0002,0 10px 30px #0001;background:#fff}.fr iframe{position:absolute;left:0;top:0;border:0;transform-origin:0 0}
.ph{display:flex;gap:28px;flex-wrap:wrap;margin-top:18px;align-items:flex-start}.pc{display:flex;flex-direction:column;gap:6px;align-items:center}.pc b{font-size:13px;color:#586274}
.dev{padding:10px;background:#111;border-radius:34px}.dev .fr{border-radius:24px;box-shadow:none}.dev iframe{border:0;display:block;background:#fff}
a.sel{display:inline-block;margin:4px 0 8px}`;
const frame = (src, w, h) => `<div class="fr" data-w="${w}" data-h="${h}"><iframe src="${src}" title="${src}"></iframe></div>`;
const phone = (src, w, h, label) => `<div class="pc"><div class="dev"><div class="fr" style="width:${w}px;height:${h}px"><iframe src="${src}" style="width:${w}px;height:${h}px" title="${label}"></iframe></div></div><b>${label}</b></div>`;
const body = `<div class="w"><h1>Direction D · Slate</h1><p class="lead">The consolidated final direction. Charcoal chrome, white content, one teal accent. Red and yellow are used only for the existing opportunity indicators. Mockups only; nothing here is wired to the app.</p>
<nav>${SCREENS.map(([k, t]) => `<a href="#${k}">${t}</a>`).join('')}<a href="index.html">Earlier directions A/B/C</a></nav>
<div class="key"><span><b>EXISTS TODAY</b> built from data the app already has</span><span><b>ILLUSTRATIVE</b> sample figures</span><span><b style="border-color:#b08400;color:#7a5b00">PROPOSED · NOT BUILT</b> does not exist yet</span></div>
${SCREENS.map(([k, t, d]) => `<h2 id="${k}">${t}</h2><p class="lead">${d}</p>${frame(`d-${k}.html`, 1280, H[k])}<div class="ph">${phone(`d-${k}.html`, 390, 844, '390 × 844')}${phone(`d-${k}.html`, 360, 780, '360 × 780')}</div>`).join('')}</div>
<script>function fit(){document.querySelectorAll('.fr[data-w]').forEach(f=>{const w=+f.dataset.w,h=+f.dataset.h,s=Math.min(1,f.parentElement.clientWidth/w);f.style.width=w*s+'px';f.style.height=h*s+'px';const i=f.firstElementChild;i.style.width=w+'px';i.style.height=h+'px';i.style.transform='scale('+s+')'})}addEventListener('resize',fit);addEventListener('load',fit);fit()</script>`;
fs.writeFileSync(new URL('./d.html', import.meta.url), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>D · Slate</title><style>${css}</style></head><body>${body}</body></html>`);
console.log('d.html built');
