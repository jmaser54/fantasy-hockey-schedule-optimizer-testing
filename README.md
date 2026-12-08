# Playoff Planner

**Production app (V1, launched 2026-12-08):** https://playoffplanner.com/

This repository is the **testing** copy: changes are built and verified here first, then promoted to the production repository (`jmaser54/fantasy-hockey-schedule-optimizer`) only on the owner's approval. Product requirements, architecture, workflows and open items are in [docs/PROJECT_SOURCE_OF_TRUTH.md](docs/PROJECT_SOURCE_OF_TRUTH.md).

A fantasy hockey tool that finds the lineups that maximize **usable player-games** across your league's fantasy playoff rounds. It uses real NHL schedules, your league's daily lineup slots, and position eligibility.

- **Team schedules:** NHL team games per round and across the full playoffs.
- **Roster:** paste or search your roster, with ambiguous names resolved by you, never guessed.
- **Lineup:** the optimal daily lineup per date (via bipartite matching), what each player actually contributes, and why a game doesn't fit. Star players as Preferred so they get contested spots first, start or sit anyone on a given day (the rest refills automatically), and reset any day to optimal.
- **Trade lab:** test drops and adds against your current roster, with a before/after comparison.

## Develop

```bash
npm install
npm run dev        # app at http://localhost:5173
npm test           # unit tests
npm run typecheck
npm run build
```

## Data

`public/data/*` are snapshots built by `npm run data:refresh` (NHL web API, plus ESPN fantasy eligibility). In this testing repository the GitHub Actions workflow `refresh-data.yml` runs the refresh on a schedule, validates it, and commits it, together with a release manifest (`data/release.json`). The production repository does not fetch data itself: its `sync-snapshot.yml` applies the approved snapshot published here. See [docs/PROJECT_SOURCE_OF_TRUTH.md](docs/PROJECT_SOURCE_OF_TRUTH.md) (§K) for the details; [IMPLEMENTATION.md](IMPLEMENTATION.md) is the historical build log.

## Deploy

`.github/workflows/deploy-pages.yml` builds the app and publishes it to GitHub Pages, then smoke-tests the deployed site in headless Chromium. The base path comes from the repository's `SITE_URL` variable (production: `https://playoffplanner.com/`; this testing repository: its `github.io` project address).
It runs on every push to the default branch, on demand (Actions → Deploy to GitHub Pages → Run workflow),
and automatically after the daily data refresh commits a new snapshot.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions.**
(GitHub Pages for a private repository requires a paid GitHub plan; on GitHub Free the repository must be public.
The deployed site itself is public either way. It contains only the app and public NHL data; rosters stay in each visitor's browser.)
Until Pages is enabled, the workflow builds and validates the app but skips deployment with a warning.
