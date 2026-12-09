import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fillSiteUrls, seoFiles, siteUrl } from './siteUrl.ts';

const TESTING = { GITHUB_REPOSITORY: 'jmaser54/fantasy-hockey-schedule-optimizer-testing', BASE_PATH: '/fantasy-hockey-schedule-optimizer-testing/' };
const LIVE = { GITHUB_REPOSITORY: 'jmaser54/fantasy-hockey-schedule-optimizer', BASE_PATH: '/fantasy-hockey-schedule-optimizer/' };

describe('siteUrl: each site gets its own address', () => {
  it('Testing uses the Testing address and the current Live site keeps the Live address', () => {
    expect(siteUrl(TESTING)).toBe('https://jmaser54.github.io/fantasy-hockey-schedule-optimizer-testing/');
    expect(siteUrl(LIVE)).toBe('https://jmaser54.github.io/fantasy-hockey-schedule-optimizer/'); // the address index.html used to hard-code
  });
  it('SITE_URL (the custom domain) wins over everything, with or without a trailing slash', () => {
    expect(siteUrl({ ...LIVE, SITE_URL: 'https://playoffplanner.com' })).toBe('https://playoffplanner.com/');
    expect(siteUrl({ ...TESTING, SITE_URL: 'https://playoffplanner.com/' })).toBe('https://playoffplanner.com/');
    expect(siteUrl({ SITE_URL: ' https://playoffplanner.com/app ' })).toBe('https://playoffplanner.com/app/');
  });
  it('an empty SITE_URL (an unset repository variable) falls back to the GitHub Pages address', () => {
    expect(siteUrl({ ...TESTING, SITE_URL: '' })).toBe('https://jmaser54.github.io/fantasy-hockey-schedule-optimizer-testing/');
  });
  it('a local build (no repository) is base-relative; a malformed SITE_URL fails the build', () => {
    expect(siteUrl({})).toBe('/');
    expect(siteUrl({ BASE_PATH: '/x' })).toBe('/x/');
    expect(() => siteUrl({ SITE_URL: 'playoffplanner.com' })).toThrow(/absolute/);
  });
});

describe('search-engine exclusion', () => {
  const html = readFileSync('index.html', 'utf8');
  it('the Testing build carries a noindex robots meta; Live, a custom-domain Live build and a local build carry none', () => {
    expect(fillSiteUrls(html, TESTING)).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(fillSiteUrls(html, LIVE)).not.toMatch(/robots/);
    expect(fillSiteUrls(html, { ...LIVE, SITE_URL: 'https://playoffplanner.com/' })).not.toMatch(/robots/);
    expect(fillSiteUrls(html, {})).not.toMatch(/robots/);
    expect(fillSiteUrls(html, TESTING)).not.toContain('__ROBOTS__');
  });
});

describe('index.html', () => {
  const html = readFileSync('index.html', 'utf8');
  const tag = (page: string, attr: 'property' | 'name', name: string) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(page)?.[1];

  it('og:url, og:image and twitter:image are filled per site; no placeholder is left', () => {
    for (const [env, url] of [[TESTING, 'https://jmaser54.github.io/fantasy-hockey-schedule-optimizer-testing/'], [LIVE, 'https://jmaser54.github.io/fantasy-hockey-schedule-optimizer/'], [{ SITE_URL: 'https://playoffplanner.com/' }, 'https://playoffplanner.com/']] as const) {
      const out = fillSiteUrls(html, env);
      expect(tag(out, 'property', 'og:url')).toBe(url);
      expect(tag(out, 'property', 'og:image')).toBe(`${url}og-image.png`);
      expect(tag(out, 'name', 'twitter:image')).toBe(`${url}og-image.png`);
      expect(out).not.toMatch(/__OG_/);
    }
  });
  it('only those tags (og:url, og:image, twitter:image and the canonical link) depend on the environment: descriptions, titles and the Twitter card are the same on every site', () => {
    const strip = (s: string) => s.replace(/\s*<meta name="robots"[^>]*>/, '').replace(/(og:url|og:image|twitter:image)" content="[^"]*"/g, '$1" content=""').replace(/(rel="canonical" href)="[^"]*"/, '$1=""');
    expect(strip(fillSiteUrls(html, TESTING))).toBe(strip(fillSiteUrls(html, LIVE)));
    expect(strip(fillSiteUrls(html, TESTING))).toBe(strip(fillSiteUrls(html, { SITE_URL: 'https://playoffplanner.com/' })));
    const out = fillSiteUrls(html, TESTING);
    expect(tag(out, 'name', 'description')).toBe('Fantasy hockey playoff schedule planner: find the NHL teams that give your lineup the most games, compare players with normalized stats and test trades.');
    expect(tag(out, 'property', 'og:description')).toBe(tag(out, 'name', 'description'));
    expect(out).toContain(`rel="canonical" href="${siteUrl(TESTING)}"`);
    expect(tag(out, 'name', 'twitter:card')).toBe('summary_large_image');
    expect(out).toContain('<title>Fantasy Hockey Playoff Planner – Schedule &amp; Lineup Tools</title>');
  });
});

const tag = (page: string, attr: 'property' | 'name', name: string) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(page)?.[1];

describe('robots.txt and sitemap.xml (production custom-domain build only)', () => {
  const PROD = { ...LIVE, SITE_URL: 'https://playoffplanner.com/' };
  it('are generated for the custom domain: everything allowed, the sitemap named by its absolute address, one URL listed', () => {
    const f = seoFiles(PROD)!;
    expect(f.robots).toBe('User-agent: *\nAllow: /\n\nSitemap: https://playoffplanner.com/sitemap.xml\n');
    expect(f.robots).not.toMatch(/Disallow/);
    expect(f.sitemap).toContain('<loc>https://playoffplanner.com/</loc>');
    expect(f.sitemap.match(/<loc>/g)).toHaveLength(1);
    expect(seoFiles({ SITE_URL: 'https://playoffplanner.com' })!.robots).toContain('Sitemap: https://playoffplanner.com/sitemap.xml'); // no trailing slash given
  });
  it('are not generated for Testing (even with SITE_URL set), the ordinary GitHub Pages builds or a local build', () => {
    expect(seoFiles(TESTING)).toBeNull();
    expect(seoFiles({ ...TESTING, SITE_URL: 'https://playoffplanner.com/' })).toBeNull();
    expect(seoFiles(LIVE)).toBeNull();
    expect(seoFiles({})).toBeNull();
    expect(seoFiles({ ...LIVE, SITE_URL: '  ' })).toBeNull(); // an empty repository variable
  });
  it('are not generated for a site that is not at a host root (crawlers read /robots.txt only there)', () => {
    expect(seoFiles({ SITE_URL: 'https://example.com/planner/' })).toBeNull();
  });
  it('the production page carries a canonical link and share tags for the custom domain and no robots meta; Testing keeps its noindex even with SITE_URL set', () => {
    const html = readFileSync('index.html', 'utf8');
    const out = fillSiteUrls(html, PROD);
    expect(out).toContain('<link rel="canonical" href="https://playoffplanner.com/" />');
    expect(tag(out, 'property', 'og:url')).toBe('https://playoffplanner.com/');
    expect(tag(out, 'property', 'og:image')).toBe('https://playoffplanner.com/og-image.png');
    expect(out).not.toMatch(/robots|noindex/);
    expect(fillSiteUrls(html, { ...TESTING, SITE_URL: 'https://playoffplanner.com/' })).toContain('noindex');
    expect(html).not.toMatch(/googletagmanager|gtag/); // Testing's page has no analytics tag; Live's copy adds its own
  });
});
