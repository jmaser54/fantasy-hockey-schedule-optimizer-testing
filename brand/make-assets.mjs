#!/usr/bin/env node
/**
 * Builds the raster brand assets from the canonical SVG (brand/calendarstick-v1.svg, written by brand/trace-reference.py) with Chromium via Playwright.
 * Run from the repository root:  node brand/make-assets.mjs   (needs the `playwright` package and an installed Chromium; the social image uses Inter, installed locally)
 *
 *   public/logo.svg, logo-512.png, logo-1024.png   the logo on a transparent background (the canonical composition: square, optically centered, 8% margin)
 *   public/favicon-16x16.png, -32x32, -48x48, favicon.ico   artwork at 94% of an opaque white square (tabs need the most ink at the smallest sizes)
 *   public/apple-touch-icon.png (180)   80% (iOS rounds the corners and needs an opaque square)
 *   public/icon-192.png, icon-512.png   84%
 *   public/icon-maskable-512.png   62%: every part of the artwork is inside the central 80% circle that Android's maskable icons keep
 *   public/og-image.png (1200x630)   the social-sharing image, from brand/og-image.html
 * No asset is ever stretched: each is the same artwork scaled uniformly and centered on the canonical canvas (which already holds the optical centering).
 */
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright')); }

const svg = readFileSync('brand/calendarstick-v1.svg', 'utf8');
const mark = readFileSync('src/assets/calendarstick-mark.svg', 'utf8');
const dataUri = (s) => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64');

const browser = await chromium.launch();
async function shot(html, w, h, out, transparent = false) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await page.setContent(html); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150);
  await page.screenshot({ path: out, omitBackground: transparent });
  await page.close();
}
/** The canonical artwork scaled so its ink is `frac` of the canvas side (the canonical file is 84%), centered on an opaque white or transparent square. */
const square = (n, frac, bg) => `<body style="margin:0;width:${n}px;height:${n}px;overflow:hidden;background:${bg};display:grid;place-items:center"><img src="${dataUri(svg)}" style="width:${(n * frac) / 0.84}px;height:${(n * frac) / 0.84}px;display:block"></body>`;

copyFileSync('brand/calendarstick-v1.svg', 'public/logo.svg');
await shot(square(512, 0.84, 'transparent'), 512, 512, 'public/logo-512.png', true);
await shot(square(1024, 0.84, 'transparent'), 1024, 1024, 'public/logo-1024.png', true);
for (const [name, n, f] of [['favicon-16x16', 16, 0.94], ['favicon-32x32', 32, 0.94], ['favicon-48x48', 48, 0.94], ['apple-touch-icon', 180, 0.8], ['icon-192', 192, 0.84], ['icon-512', 512, 0.84], ['icon-maskable-512', 512, 0.62]]) {
  await shot(square(n, f, '#fff'), n, n, `public/${name}.png`);
}
// favicon.ico: PNG frames at 16, 32 and 48
const frames = [16, 32, 48].map((n) => readFileSync(`public/favicon-${n}x${n}.png`));
const head = Buffer.alloc(6); head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
let offset = 6 + 16 * frames.length;
const dir = frames.map((f, i) => { const e = Buffer.alloc(16); const n = [16, 32, 48][i]; e[0] = n; e[1] = n; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(f.length, 8); e.writeUInt32LE(offset, 12); offset += f.length; return e; });
writeFileSync('public/favicon.ico', Buffer.concat([head, ...dir, ...frames]));
// social image
await shot(readFileSync('brand/og-image.html', 'utf8').replace('__MARK__', dataUri(mark)), 1200, 630, 'public/og-image.png');
await browser.close();
console.log('brand assets written');
