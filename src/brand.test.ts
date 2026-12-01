import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Brand assets (2026-12-01): the approved logo is kept untouched, and every generated asset exists at the size it claims. */
const png = (path: string): [number, number] => {
  const b = readFileSync(path);
  expect(b.toString('latin1', 1, 4), path).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

describe('brand assets', () => {
  it('the supplied logo is kept byte-for-byte (1206x1198 JPEG)', () => {
    const b = readFileSync('brand/playoff-planner-logo-original.jpeg');
    expect(createHash('sha256').update(b).digest('hex')).toBe('64f31900708bf4cca768d0cee47abbdb718c018aafcdd4ff89d74777c200870d');
    expect(b.readUInt16BE(0)).toBe(0xffd8);
  });
  it('favicons, touch icon, app icons and the social image are the sizes they claim', () => {
    for (const [file, size] of [['favicon-16x16.png', 16], ['favicon-32x32.png', 32], ['favicon-48x48.png', 48], ['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512]] as const) {
      expect(png(`public/${file}`), file).toEqual([size, size]);
    }
    expect(png('public/og-image.png')).toEqual([1200, 630]);
  });
  it('favicon.ico holds 16, 32 and 48 pixel frames', () => {
    const b = readFileSync('public/favicon.ico');
    expect([b.readUInt16LE(0), b.readUInt16LE(2), b.readUInt16LE(4)]).toEqual([0, 1, 3]);
    expect([0, 1, 2].map((i) => b[6 + i * 16])).toEqual([16, 32, 48]);
  });
  it('the header logo keeps the artwork\'s proportions (1096x990 ink box) and is at least 3x its largest displayed height (36px)', () => {
    const [w, h] = png('src/assets/playoff-planner-logo.png');
    expect(w / h).toBeCloseTo(1096 / 990, 2);
    expect(h).toBeGreaterThanOrEqual(108);
    expect(existsSync('src/assets/playoff-planner-logo.webp')).toBe(true);
  });
  it('the web manifest points at icons that exist, and index.html links it, the icons and the social image', () => {
    const m = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as { name: string; icons: { src: string; sizes: string; purpose: string }[] };
    expect(m.name).toBe('Playoff Planner');
    for (const i of m.icons) expect(png(`public/${i.src}`).join('x'), i.src).toBe(i.sizes);
    expect(m.icons.map((i) => i.purpose)).toContain('maskable');
    const html = readFileSync('index.html', 'utf8');
    for (const needle of ['rel="manifest"', 'rel="apple-touch-icon"', 'og:image"', 'twitter:image"', 'summary_large_image']) expect(html).toContain(needle);
  });
});
