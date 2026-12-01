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

/** index.html with its placeholders filled in: __OG_URL__ (the site's address) and __OG_IMAGE_URL__ (its og-image.png). Nothing else is touched. */
export function fillSiteUrls(html: string, env: SiteEnv): string {
  const url = siteUrl(env);
  return html.replaceAll('__OG_URL__', url).replaceAll('__OG_IMAGE_URL__', `${url}og-image.png`);
}
