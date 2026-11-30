// Shared helpers for the three mockup directions. Mockup-only: nothing here is imported by the app.
import fs from 'fs';
export const D = JSON.parse(fs.readFileSync(new URL('./data.json', import.meta.url)));
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const firstName = (n) => n.split(' ')[0];
export const lastName = (n) => n.split(' ').slice(1).join(' ');
export const SK = ['G', 'A', 'P', 'PPP', 'SHP', 'SOG', 'HIT', 'BLK', 'PIM', 'FOW'];
export const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DATE = ['Nov 30', 'Dec 1', 'Dec 2', 'Dec 3', 'Dec 4', 'Dec 5', 'Dec 6'];
export const DNUM = ['30', '1', '2', '3', '4', '5', '6'];
export const LIGHT_MAX = 8; // "Light night: 8 or fewer games" (app rule)
export const isLight = (n) => n <= LIGHT_MAX;
export const TIERS = [4, 3, 2].map((g) => ({ g, teams: D.teams.filter((t) => t.games === g) }));
export const yoursTeams = D.teams.filter((t) => t.yours > 0);

const ic = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
export const ICON = {
  cal: ic('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  bars: ic('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
  spark: ic('<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>'),
  user: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>'),
  chev: ic('<path d="M6 9l6 6 6-6"/>'),
  arrow: ic('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  plus: ic('<path d="M12 5v14M5 12h14"/>'),
  swap: ic('<path d="M7 7h12l-3-3M17 17H5l3 3"/>'),
  bench: ic('<path d="M4 15h16M6 15v4M18 15v4M5 11h14"/>'),
  flame: ic('<path d="M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>'),
};

export const font = (rel = '') => `
@font-face{font-family:'Barlow Condensed';font-weight:500;src:url(${rel}fonts/barlow-condensed-latin-500-normal.woff2) format('woff2')}
@font-face{font-family:'Barlow Condensed';font-weight:600;src:url(${rel}fonts/barlow-condensed-latin-600-normal.woff2) format('woff2')}
@font-face{font-family:'Barlow Condensed';font-weight:700;src:url(${rel}fonts/barlow-condensed-latin-700-normal.woff2) format('woff2')}
@font-face{font-family:'Inter V';font-weight:100 900;src:url(${rel}fonts/inter-latin-wght-normal.woff2) format('woff2')}
@font-face{font-family:'Fraunces V';font-weight:100 900;src:url(${rel}fonts/fraunces-latin-opsz-normal.woff2) format('woff2')}
@font-face{font-family:'DM Sans V';font-weight:100 1000;src:url(${rel}fonts/dm-sans-latin-wght-normal.woff2) format('woff2')}
@font-face{font-family:'Bricolage V';font-weight:200 800;src:url(${rel}fonts/bricolage-grotesque-latin-wght-normal.woff2) format('woff2')}
@font-face{font-family:'Geist V';font-weight:100 900;src:url(${rel}fonts/geist-latin-wght-normal.woff2) format('woff2')}
@font-face{font-family:'Jakarta V';font-weight:200 800;src:url(${rel}fonts/plus-jakarta-sans-latin-wght-normal.woff2) format('woff2')}
`;

export const doc = (title, css, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${font()}${css}</style></head><body>${body}</body></html>`;

/** "Mockup" chip shown in a corner of every screen, so nobody mistakes these for the live app. */
export const mockTag = '';

/** Stat label helper: cell with normalized value on top and actual total beneath (app convention). */
export const cellVal = (c) => (c ? { n: c.n, a: c.a } : null);
