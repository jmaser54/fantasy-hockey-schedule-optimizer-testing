/**
 * The address of the site being built, for the tags in index.html that need an absolute URL (og:url, og:image, twitter:image). Used by the
 * `siteUrls` plugin in vite.config.ts (2026-12-01). Each build gets its own site's address, so Testing, the current Live site and a future custom domain
 * (https://playoffplanner.com/) are each correct without editing index.html:
 *  1. `SITE_URL`, when set (the deploy workflow passes the repository variable of that name): the site's full address, e.g. https://playoffplanner.com/.
 *  2. Otherwise the GitHub Pages address from the repository owner and `BASE_PATH`: https://<owner>.github.io/<repo>/ (what the deploy workflow builds for
 *     both Testing and Live).
 *  3. Otherwise (a local build) the base-relative path.
 * Always ends with a slash.
 */
export interface SiteEnv {
  SITE_URL?: string;
  GITHUB_REPOSITORY?: string;
  BASE_PATH?: string;
}

const withSlash = (u: string) => (u.endsWith('/') ? u : `${u}/`);

export function siteUrl(env: SiteEnv): string {
  const explicit = env.SITE_URL?.trim();
  if (explicit) {
    if (!/^https?:\/\/[^/\s]+/.test(explicit)) throw new Error(`SITE_URL must be an absolute http(s) URL, got "${explicit}"`);
    return withSlash(explicit);
  }
  const base = withSlash(env.BASE_PATH || '/');
  const owner = env.GITHUB_REPOSITORY?.split('/')[0];
  return owner ? `https://${owner}.github.io${base}` : base;
}

/**
 * The Testing (staging) site must not be indexed (2026-12-07). GitHub Pages cannot send an X-Robots-Tag header and a robots.txt Disallow would stop crawlers from
 * ever reading a noindex, so the exclusion is a robots meta tag in the page, added only when the repository is the "-testing" one. The current Live repository and
 * local builds (no repository) get nothing, so this carries to Live unchanged without hiding it.
 */
export const isStagingRepo = (env: SiteEnv): boolean => /-testing$/.test(env.GITHUB_REPOSITORY?.split('/')[1] ?? '');
const ROBOTS_TAG = '<meta name="robots" content="noindex, nofollow" />';

/** index.html with its placeholders filled in: __OG_URL__ (the site's address), __OG_IMAGE_URL__ (its og-image.png) and the robots tag (staging only). Nothing else is touched. */
export function fillSiteUrls(html: string, env: SiteEnv): string {
  const url = siteUrl(env);
  return html.replace(/( *)<!--__ROBOTS__-->\n/, (_m, indent: string) => (isStagingRepo(env) ? `${indent}${ROBOTS_TAG}\n` : '')).replaceAll('__OG_URL__', url).replaceAll('__OG_IMAGE_URL__', `${url}og-image.png`);
}
