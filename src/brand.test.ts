import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Brand assets (CalendarStick V1, 2026-12-03): the reference is kept untouched, the SVGs are the logo's own shape, and every generated asset exists at the size it claims. */
const png = (path: string): [number, number] => {
  const b = readFileSync(path);
  expect(b.toString('latin1', 1, 4), path).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const viewBox = (path: string) => /viewBox="([\d. -]+)"/.exec(readFileSync(path, 'utf8'))![1]!.split(' ').map(Number) as [number, number, number, number];
const pathOf = (path: string) => /<path [^>]*d="([^"]+)"/.exec(readFileSync(path, 'utf8'))![1]!;

describe('brand assets', () => {
  it('the supplied CalendarStick V1 reference is kept byte-for-byte (614x705 JPEG)', () => {
    const b = readFileSync('brand/calendarstick-v1-reference.jpg');
    expect(createHash('sha256').update(b).digest('hex')).toBe('e2053b50f62e6cd2d17c791e106c45d5369beb3cc8d63a11769e092c49ab32a7');
    expect(b.readUInt16BE(0)).toBe(0xffd8);
  });
  it('the canonical SVG is square, transparent (no background shape) and the header mark and public copy are the same shape', () => {
    const [, , w, h] = viewBox('brand/calendarstick-v1.svg');
    expect(w).toBeCloseTo(h, 1);
    expect(readFileSync('brand/calendarstick-v1.svg', 'utf8')).not.toMatch(/<rect|<circle|background/);
    expect(pathOf('src/assets/calendarstick-mark.svg')).toBe(pathOf('brand/calendarstick-v1.svg'));
    expect(readFileSync('public/logo.svg', 'utf8')).toBe(readFileSync('brand/calendarstick-v1.svg', 'utf8'));
  });
  it('the canonical canvas leaves even whitespace: the ink box (the mark\'s box less its 1 unit) is 84% of the canvas side and no margin is under 6%', () => {
    const [mx, my, mw, mh] = viewBox('src/assets/calendarstick-mark.svg');
    const [cx, cy, side] = viewBox('brand/calendarstick-v1.svg');
    const ink = { x0: mx + 1, y0: my + 1, x1: mx + mw - 1, y1: my + mh - 1 };
    expect((ink.x1 - ink.x0) / side).toBeCloseTo(0.84, 2);
    for (const m of [ink.x0 - cx, cx + side - ink.x1, ink.y0 - cy, cy + side - ink.y1]) expect(m / side).toBeGreaterThan(0.06);
    // optically centered: the box sits within 2% of the canvas of its mathematical center
    expect(Math.abs((ink.x0 + ink.x1) / 2 - (cx + side / 2)) / side).toBeLessThan(0.02);
    expect(Math.abs((ink.y0 + ink.y1) / 2 - (cy + side / 2)) / side).toBeLessThan(0.02);
  });
  it('favicons, touch icon, app icons, logo PNGs and the social image are the sizes they claim', () => {
    for (const [file, size] of [['favicon-16x16.png', 16], ['favicon-32x32.png', 32], ['favicon-48x48.png', 48], ['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512], ['logo-512.png', 512], ['logo-1024.png', 1024]] as const) {
      expect(png(`public/${file}`), file).toEqual([size, size]);
    }
    expect(png('public/og-image.png')).toEqual([1200, 630]);
  });
  it('the logo PNGs are transparent RGBA and the icons and social image are opaque RGB', () => {
    const colorType = (f: string) => readFileSync(`public/${f}`)[25];
    for (const f of ['logo-512.png', 'logo-1024.png']) expect(colorType(f), f).toBe(6);
    for (const f of ['favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'og-image.png']) expect(colorType(f), f).toBe(2);
  });
  it('favicon.ico holds 16, 32 and 48 pixel frames', () => {
    const b = readFileSync('public/favicon.ico');
    expect([b.readUInt16LE(0), b.readUInt16LE(2), b.readUInt16LE(4)]).toEqual([0, 1, 3]);
    expect([0, 1, 2].map((i) => b[6 + i * 16])).toEqual([16, 32, 48]);
  });
  it('the header mark keeps the artwork\'s proportions (535.8:473.5) as the image tag and the stylesheet declare them', () => {
    const [, , w, h] = viewBox('src/assets/calendarstick-mark.svg');
    expect(w / h).toBeCloseTo(535.8 / 473.5, 3);
    expect(readFileSync('src/styles.css', 'utf8')).toContain('calc(var(--mark) * 535.8 / 473.5)');
    expect(existsSync('src/assets/playoff-planner-logo.png')).toBe(false); // the previous logo is gone
  });
  it('the web manifest points at icons that exist, and index.html links it, the icons, the canonical URL and the social image with Twitter/X tags', () => {
    const m = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as { name: string; icons: { src: string; sizes: string; purpose: string }[] };
    expect(m.name).toBe('Playoff Planner');
    for (const i of m.icons) expect(png(`public/${i.src}`).join('x'), i.src).toBe(i.sizes);
    expect(m.icons.map((i) => i.purpose)).toContain('maskable');
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('og:title" content="Your fantasy hockey companion"');
    expect(html).toContain('twitter:title" content="Your fantasy hockey companion"');
    expect(html.match(/rel="(?:icon|apple-touch-icon)"[^>]*href="\/[^"]+\?v=2"/g)).toHaveLength(5);
    for (const needle of ['rel="manifest"', 'rel="apple-touch-icon"', 'rel="canonical"', 'og:image"', 'og:image:width" content="1200"', 'og:image:height" content="630"', 'og:image:type" content="image/png"', 'og:site_name', 'twitter:image"', 'twitter:title', 'twitter:description', 'summary_large_image']) expect(html).toContain(needle);
  });
});
