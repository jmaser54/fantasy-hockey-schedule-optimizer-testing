# Playoff Planner design exploration (mockups only)

Static HTML mockups of three visual directions. Not part of the app or the deployed site; nothing here is imported by `src/` or served from `public/`.

- Open `design-exploration/index.html` (overview), then `a.html`, `b.html`, `c.html` for desktop + phone mockups.
- Screens are in `a-home.html`, `a-rankings.html`, etc. (responsive: resize to 390px for the phone version). Screenshots are in `shots/`.
- Data: real next-week schedule and Player Rankings values from the app (2026-11-29 snapshot, 29 GP benchmark). The roster-dependent numbers (lineup fit, open spots, recommendations other than the Trocheck insight) are illustrative.
- Regenerate: `node design-exploration/build.mjs && node design-exploration/build-viewers.mjs` (`data.json` is built by `prep-data.mjs` from values scraped from the running app).
