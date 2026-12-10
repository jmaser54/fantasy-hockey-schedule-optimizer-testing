/// <reference types="vitest/config" />
import { copyFileSync, createReadStream, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fillSiteUrls, seoFiles } from './src/build/siteUrl.ts';
import { buildSeasonGamesFromDisk, seasonGamesExpected } from './src/build/seasonGames.ts';
import { SEASON_GAMES_PATH } from './src/build/seasonGamesFormat.ts';

/**
 * Screenshot import (Upload Image) runs Tesseract.js in the browser. Its worker, WASM core and English
 * model are served from this site under ocr/ (no CDN), copied from node_modules at build time and
 * served from there in dev. Only one core variant is downloaded, the one the browser supports.
 */
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};
const fromModules = (p: string) => resolve(import.meta.dirname, 'node_modules', p);

function ocrAssets(): Plugin {
  let outDir = 'dist';
  return {
    name: 'ocr-assets',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/ocr\/([^/?]+)/.exec(req.url ?? '');
        const src = m && OCR_FILES[m[1]!];
        if (!src) return next();
        res.setHeader('Content-Type', m[1]!.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        createReadStream(fromModules(src)).pipe(res);
      });
    },
    writeBundle() {
      mkdirSync(resolve(outDir, 'ocr'), { recursive: true });
      for (const [name, src] of Object.entries(OCR_FILES)) copyFileSync(fromModules(src), resolve(outDir, 'ocr', name));
    },
  };
}

/**
 * Absolute site URLs in index.html (2026-12-01): og:url, og:image and twitter:image, per site (see src/build/siteUrl.ts for the rules).
 */
const siteEnv = () => ({ SITE_URL: process.env.SITE_URL, GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY, BASE_PATH: process.env.BASE_PATH });

function siteUrls(): Plugin {
  return {
    name: 'site-urls',
    transformIndexHtml: (html) => fillSiteUrls(html, siteEnv()),
    // robots.txt and sitemap.xml: only for a production custom-domain build (SITE_URL set, not the Testing repository); see seoFiles.
    generateBundle() {
      const files = seoFiles(siteEnv());
      if (!files) return;
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: files.robots });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: files.sitemap });
    },
  };
}

/**
 * The combined current-season game file (2026-12-10; src/build/seasonGames.ts): derived at build time from the committed game logs after they are verified against
 * data/release.json, so the Stats Normalizer's Last X days / Custom range read one file instead of one per player. FAIL CLOSED: when the checkout has game logs and the file cannot be
 * derived and validated, the build fails (and so the deploy: the site already published stays as it is). In dev it is derived on request.
 */
function seasonGames(): Plugin {
  let root = process.cwd();
  return {
    name: 'season-games',
    configResolved(c) {
      root = c.root;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? '').split('?')[0]!.endsWith(`/${SEASON_GAMES_PATH}`)) return next();
        try {
          res.setHeader('Content-Type', 'application/json');
          res.end(buildSeasonGamesFromDisk(root).text);
        } catch (err) {
          res.statusCode = 500;
          res.end(String((err as Error).message));
        }
      });
    },
    generateBundle() {
      if (!seasonGamesExpected(root)) return;
      let built: ReturnType<typeof buildSeasonGamesFromDisk>;
      try {
        built = buildSeasonGamesFromDisk(root);
      } catch (err) {
        this.error(`The current-season game file could not be derived or validated, so the site is not built: ${(err as Error).message}`);
      }
      this.emitFile({ type: 'asset', fileName: SEASON_GAMES_PATH, source: built.text });
      console.log(`season-games: ${built.stats.players} players (${built.stats.skaters} skaters, ${built.stats.goalies} goalies), ${built.stats.rows} played games, ${built.stats.bytes} bytes, snapshot ${built.file.snapshotId}`);
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the app from /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH || '/',
  plugins: [react(), ocrAssets(), siteUrls(), seasonGames()],
  test: {
    globals: true,
    environment: 'node',
    exclude: ['**/node_modules/**', 'scripts/**'],
  },
});
