# Playoff Planner: site-wide capitalization and UI copy inventory (read-only)

Date: 2026-12-22. Testing build at `2ff916eee` (data snapshot 20261221T081900Z-d57b913a). **Nothing in this document has been implemented.** It lists current wording and proposals for review. Not part of the website (`docs/` is never deployed). It supersedes nothing: `docs/COPY_AUDIT.md` and `docs/COPY_DECISIONS.md` record the earlier audit and decisions.

## How it was gathered, and its limits

- **Rendered pass (fixed text):** the production build was opened in Chromium at 1280px and 390px on every destination (Schedules, Grid, Lineup, My Players, Player Rankings, Matchup Planner, Trade Lab, My Team, Opponent Teams, League Settings, About), with every collapsed section opened (two passes). Headings, buttons, tabs, column headings, labels, options, placeholders, tooltips, ARIA labels and short visible text were collected. Per-player and per-team data (names, numbers, per-player tooltips, the 32 team names) were excluded.
- **Source pass (text that only shows on an action or state):** toasts, `confirm()` dialogs, errors, warnings, empty / loading states and domain message strings were read from `src/ui` and `src/domain`.
- **Not covered / could not inspect:** states the seeded browser session did not reach (for example every error and warning variant, import review screens, the Player Card in every state, Insights panels, mobile-only overlays that need a specific roster), and ESPN / NHL-fed text. The table classes below are computed by a rule (below), not by eye, so every flagged row needs a human glance; "OK" means only that the rule found nothing. Table cells for the Lineup grid were captured merged (a known crawler artifact) and are marked in the Lineup section.
- Counts: 355 distinct fixed strings after collapsing repeats (team codes, dates); 86 flagged by the rule.

## The agreed standard, and how the rule applied it

- Title Case for interface labels (navigation, headings, buttons, tabs, filter names, dropdown options, benchmark names, column headings, form labels); sentence case for explanatory paragraphs and prose.
- One confirmed exception: **Sort and Filter by** (`and` / `by` lowercase in that exact phrase).
- The rule flags a label when a word of four or more letters starts lowercase, and separately flags (class "Check: minor word") labels whose only lowercase words are short connectors (`on`, `to`, `per`, `for`, `or`, `of`...). It does not judge prose, tooltips or toasts.

## Questions for review (possible exceptions, not decided)

1. **Short connectors in labels.** The owner's own target "Average Time on Ice" keeps `on` lowercase, while "Sort and Filter by" is the only confirmed exception. Either (a) every connector is capitalized ("Average Time On Ice", "Games Per Night", "Move To IR") or (b) a general small-word rule is adopted (`a an and as at but by for in of on or per the to vs with` lowercase except first word), which is an exception you did not list. Proposed wording in the tables uses (b); nothing is applied. Affected today: Games per Night, Move to IR, Average Time on Ice (target), Per game / Per 60 benchmarks, "Show 50 more".
2. **Abbreviations and codes inside labels:** IR, GP, PPP, SHP, UTIL, "Per 60", "+/-", "Plus/minus", "Last X days". Proposed: abbreviations stay uppercase; "Per 60" and "Last X Days" capitalized.
3. **Parenthetical hints in labels:** "(fewer is better)", "(excluding IR)", "(extra)", "(PPG + SHG)", "(13 active · 9 bench)". Proposed: Title Case the label, keep the hint in sentence case; or move hints out as help text. Needs a ruling because "remove explanatory descriptions" in Stats Normalizer may be read to include hints.
4. **Screen-reader-only ARIA labels** ("Product area", "Stat group", "Slot name", "Round 1 start"): invisible, so lower priority; proposed to follow Title Case for consistency with the visible text they name. They are asserted by smoke tests and jsdom tests, so changing them touches many tests.
5. **Dynamic text.** Strings that embed a name or count ("Show EDM game dates", "Pin Adam Fox", "Your players on NYI", "{N} of {M} scheduled games fit your lineup") are sentences, not labels; proposed to stay sentence case.
6. **Toasts and dialogs** are sentences (sentence case, with a period or not inconsistently; see "Toasts, dialogs" below). Proposed: sentence case; punctuation to be decided separately.
7. **Option lists that are data:** NHL team names, "All Players" / team names in Player pool, saved scenario and opponent names are user or NHL data and are not restyled.

## Shared components and sources (a change here changes many pages)

| Source | What it controls | Pages affected |
|---|---|---|
| `src/domain/evaluator.ts` (`STAT_DEFINITIONS` labels, e.g. "Time on ice per game", "Power-play points") | Stat names in column tooltips, filter conditions, chips | My Players, Player Rankings, Filters |
| `src/domain/statFilters.ts` (`TOI`, `GP`, goalie labels; `measureSentence`) | Condition names, the "Counting stats filter on…" sentence | Filters on both Stats Normalizer pages |
| `src/domain/scoring.ts` (category labels: "Average time on ice", "Faceoffs lost (fewer is better)", …) | Scoring Categories | League Settings, and wherever categories are listed (Trade Lab, Matchup Planner results, Evaluator chips) |
| `src/ui/FiltersPanel.tsx` | "Team / All teams", "Stat conditions", "+ Add condition", "Reset filters", chips | My Players, Player Rankings |
| `src/ui/Evaluator.tsx` (benchmark bar, Position, Stat group / Stat display, Compare, pinned list) | Benchmark options, descriptions, Position buttons | My Players, Player Rankings |
| `src/ui/App.tsx` (navigation, period bar, footer, About) | Area names, Schedules / Grid / Lineup tabs, This Week / Next Week / Playoffs / Custom | Every page |
| `src/ui/common.tsx` (`PlayerSearch`, `PosToggles`, `PosMenu`) | "No players match…", "is already on…", position tooltips | My Team, Opponent Teams, Matchup rosters and lineup search, Trade Lab, Settings eligibility |
| `src/ui/Roster.tsx` (one roster page, scoped by context) | Entry tabs, roster rows, import messages, over-limit warnings | My Team, Opponent Teams, Matchup Planner (both teams) |
| `src/ui/ActionConfirm.tsx`, `GuidedAdd.tsx`, `PlayerCard.tsx`, `src/domain/cardActions.ts` | Drop / Move to IR / Activate / Add wording | Player Card on every page that offers actions |
| `src/domain/rosterTransactions.ts` messages, `rosterResolve.ts` (`leaveText`) | Refusal messages shown as toasts / inline | My Team, Opponent Teams, Matchup Planner |
| `src/ui/MatchupScenarios.tsx`, `Matchup.tsx` | Saved scenarios and opponent choice copy | Matchup Planner |
| `scripts/smoke-test.mjs` and many `*.test.tsx` | Assert exact copy (Lineup heading, Roster tab, paste label, headings, ARIA labels) | Any copy change must update these |

## Stats Normalizer: the intended changes (to document, not implemented)

| # | Intended change | Where it lives today | Notes |
|---|---|---|---|
| S1 | Remove the separate **My Players** destination | `App.tsx` `EVALUATOR_TABS` (id `evaluator`), `Evaluator.tsx` (`page === 'roster'` branches, kept pinned-state and goalie code), `AREA_TABS`, hash `#evaluator`, smoke test and many tests | Player Rankings already has the Player pool filter. Old `#evaluator` links need a redirect decision. Removed-section regressions are listed in "Regression prevention". |
| S2 | "Player pool" → **Fantasy Team** | `Evaluator.tsx` ~523-524 (label text and `aria-label="Player pool"`) | Options "All Players", the saved team name, opponent names stay (data). Persisted pref key is `pool`; renaming the visible label does not need a storage change. |
| S3 | "Team" → **NHL Team** | `FiltersPanel.tsx` ~86 (visible label; the select already has `aria-label="NHL team"`) | |
| S4 | "All teams" → **All Teams** | `FiltersPanel.tsx` ~88 | |
| S5 | "Stat conditions" → **Stat Conditions** | `FiltersPanel.tsx` ~116 | |
| S6 | "+ Add condition" → **+ Add Condition** | `FiltersPanel.tsx` | |
| S7 | "Time on ice per game" → **Average Time on Ice**, only where the metric is average TOI per game | `statFilters.ts` `TOI.label`, `evaluator.ts` line 58, `scoring.ts` ("Average time on ice" → Title Case), column / tooltips derived from them | The underlying value is `toiPerGame` (seconds per game); no total-TOI label is shown anywhere in the UI, so no total needs to be left alone today. Keep the chip abbreviation "TOI". Matchup / Trade Lab `atoi` is the same average. |
| S8 | Remove explanatory descriptions for every benchmark / setting / mode, including the Regular / Normalized counting-stat explanation | See list below | Remove copy only; `measureSentence` is also used to build chips, so the sentence function must stay if other callers use it (check before deleting). |
| S9 | Position filter multi-select (for example LW + D, RW + G); **All** clears | `Evaluator.tsx` `PositionFilter` single value, `PositionField`, persisted position pref, G needs goalie rows | Today it is a single choice. Mixing skaters and G means one view with two tables (skater and goalie tables are separate components). Needs a design decision before coding. |

Descriptive copy found on Stats Normalizer (candidates for S8; exact current wording):

- "Counting stats filter on regular totals (Sort by: Regular)." / "Counting stats filter on actual totals." / "Counting stats filter on per-game values (Sort by: Normalized)." / "Counting stats filter on per-60-minute values (Sort by: Normalized)." / "Counting stats filter on values normalized to {N} GP (Sort by: Normalized)." followed by "Every condition must match." (`statFilters.ts` 98-104, `FiltersPanel.tsx` 154)
- Benchmark bar: "Stats **per game played**", "Stats **per 60 minutes**", "Normalized to **{N} GP**", "No benchmark", "Choose a benchmark to see normalized stats.", "Roster max: most GP on the roster ({name})", "Roster max unavailable, using league max" (`Evaluator.tsx` ~696-730)
- Column tooltips: "Goals — normalized, actual below. Click to sort.", "{Category} (goalies). Click to sort.", "Player Rater, last 7 days — normalized rating over the regular rating. Uses your League Settings categories. Click to sort.", "Position rank at each of the player's positions, by the season Player Rater; the normalized position rank beneath…", "Which values the stat cells show", "Which values the column headers sort by", "ESPN % rostered. Uses your League Settings categories. Click to sort."
- Empty / notice text to review rather than remove (they are states, not descriptions): "Add your roster to use Roster Max benchmark", "No players match these filters.", "Loading Player Rater…", "Player Rater data isn't available yet."

Behaviors to protect (existing, not rewritten): Regular mode filters counting stats on regular totals, Normalized mode on per-game (benchmark-scaled) values, every condition must match (AND). They are implemented in `statFilters.ts` (`scaled`, `measure`, `meetsCondition`; `matchesRowFilters` applies every condition with `every`, ~306) and covered by `src/ui/filtersPanel.test.tsx` and `src/domain/statFilters.test.ts`.

**Existing benchmark-change / filter-cleared toast (documented only, unchanged):** `Evaluator.tsx` ~363-384. When a main-page setting changes what a counting-stat condition measures (benchmark, Sort by, the benchmark's GP) or a League Settings category is turned off, the affected condition is removed and a toast says, for example: "Filter removed: {condition text}. {Category} is no longer enabled in League Settings." and/or "Filter removed: {condition text}. The table now measures stats differently." A second toast, `Evaluator.tsx` ~426: "Pinned players cleared. Benchmark reset to League max." Both are retained deliberately (they explain non-visible changes). A better alternative is to be agreed before Live.

## Toasts, dialogs, errors, empty and loading states (source pass)

| Type | Current wording | Location | Style / note |
|---|---|---|---|
| Toast | Pinned players cleared. Benchmark reset to League max. | Evaluator.tsx ~426 | Sentence; "League max" label casing follows the benchmark option (proposed "League Max") |
| Toast | Filter removed: {text}. {Category} is no longer enabled in League Settings. / …The table now measures stats differently. | Evaluator.tsx ~383 | Sentence |
| Toast | That change couldn’t be saved. | Lineup.tsx 343 | Sentence |
| Toast | {name} is already on {your} roster / is already on {other} | Roster.tsx 108, 112 | No period (inline search line now ends with a period: inconsistent) |
| Toast | {name} could not be added / That change is not allowed / {plan error message} | Roster.tsx 118, 423, 582, 600; Matchup.tsx 336 | Sentence |
| Toast | Added {name} | Matchup.tsx 338 (Lineups-stage search add) | Retained deliberately; the only remaining routine success toast |
| Toast | Finish your roster before leaving. {resolve text} | rosterResolve.ts `leaveText` | Sentence |
| Toast | Message sent. Thanks for getting in touch! | App.tsx 351 (Contact) | Sentence |
| Confirm (in-app) | Revert lineup changes? (buttons Cancel / Revert) | Lineup.tsx | |
| Confirm (in-app; buttons Cancel / Confirm) | Drop player? Drop {player} for {incoming}? · Move player to IR? Move {player} to IR and add (activate) {incoming}? · Activate player? Activate {player} and move {other} to IR? The roster will still be full, so {incoming} is not added yet. · Add player? Add {incoming}? | guidedAdd.ts `guidedQuestion` | Drop: exact owner wording 2026-12-30; the others follow it and are not yet reviewed |
| Message (in-app; button Close) | Roster not changed. {player} is on IR, so dropping this player would not open a roster spot for {incoming}. / {plan error message} | GuidedAdd.tsx | New 2026-12-30; not yet reviewed by the owner |
| Confirm (in-app) | Start a new matchup? This resets the current matchup’s team edits and lineups. Your saved teams and scenarios stay intact. (buttons Cancel / New Matchup) | Matchup.tsx | |
| Confirm (in-app) | Start from {team}? This replaces the opponent’s players and lineups in this matchup. {team} itself is not changed. (buttons Cancel / Start) | Matchup.tsx | |
| Confirm (in-app) | Sync from My Team? This replaces this matchup’s roster, edits and lineups with your current saved My Team. Your saved My Team is not changed. (buttons Cancel / Sync) | matchupScope.ts, Roster.tsx | |
| Confirm (in-app; buttons Cancel / Open, Reopen or Delete) | Open / Reopen “{name}”? {losing text} · Delete the saved scenario “{name}”? This cannot be undone. | MatchupScenarios.tsx 85, 94 | |
| Confirm (in-app) | Save Changes? Your league settings changes have not been saved. (buttons Cancel / Discard / Save). With an error on the page: Discard Changes? … They can’t be saved until the errors on this page are fixed. (Cancel / Discard) | Settings.tsx | New 2026-12-29; not yet reviewed by the owner |
| Confirm (in-app) | Reset 1 custom status? / Reset all {N} custom statuses? / Clear the saved custom statuses? Players return to their NHL/ESPN-reported status. Rosters, IR assignments, lineups, and league settings stay unchanged. (buttons Cancel / Reset or Clear) | Settings.tsx `resetStatusesConfirm` | |
| Confirm (in-app) | Update your saved roster? Add: {names} Drop: {names} (buttons Cancel / Update Roster) | Trades.tsx | |
| Confirm (in-app) | Remove all {n} players from your roster? This can’t be undone. Your league settings are kept. (buttons Cancel / Remove All) | Roster.tsx ~712 | |
| Inline error | Enter a scenario name. / A scenario named “x” already exists. / maximum 20 scenarios | MatchupScenarios.tsx | |
| Inline error / warning | Roster is full. Drop or move a player to IR. / Roster is full. Drop or move {N} players to IR. | rosterResolve.ts `resolveText` | |
| Message | Nothing to change. · The date is not valid. · That player is not in the player data. · A player can have only one operation in a transaction. · That player is not on the roster on that date. · That transaction no longer exists. · That change has no stored event and cannot be edited. · The active roster would have {n} players on {date}; the limit is {n}. · IR would have {n} players on {date}; the limit is {n}. | rosterTransactions.ts 223-368 | Sentences; shown through toasts |
| Notice | Your browser’s storage is blocked or full, so changes won’t be saved. | App.tsx, MatchupScenarios.tsx, Evaluator.tsx (`SAVE_PROBLEM_NOTICE`) | |
| Notice | Your saved data couldn’t be read. It has not been changed, and changes made here won’t be saved. Reload the page to try again. | the same | Only while saving is paused |
| Notice | Playoff Planner has been updated. Reload this page to keep working. Changes made here won’t be saved until you do. | the same | Only when a newer version saved the data |
| Loading | Loading NHL schedule… · Loading NHL player stats… · Loading Player Rater… · Loading game data… · Loading game logs… {n} of {m} | App.tsx, Evaluator.tsx | |
| Error | Schedule data couldn’t be loaded. Check your connection and reload the page. · Player stats couldn’t be loaded. The rest of Playoff Planner still works. Check your connection and try again. | App.tsx, Evaluator.tsx | |
| Empty state | No roster yet · No players match these filters. · No goalies match these filters. · Add your roster to use Roster Max benchmark · Add the opponent’s players to continue. · Add your players first | Evaluator.tsx, Matchup.tsx | Sentences; "Add your roster to use Roster Max benchmark" mixes a heading-like phrase and "Roster Max" casing |

Mobile-only text: none found that differs from desktop (the crawl at 390px and 1280px produced the same fixed strings; the phone-only differences are layout, for example two-line round rows in League Settings).

## Observed inconsistencies (summary)

1. **Same concept, different case.** Benchmark options are sentence case ("League max", "Roster max", "Per game", "Per 60", "Last X days", "Custom range", "All teams") while the benchmark label and nearby controls are Title Case ("Benchmark", "Regular Stats"). League Settings categories are sentence case ("Power-play goals", "Faceoffs lost (fewer is better)", "Average time on ice") but its section headings are Title Case.
2. **Buttons.** Title Case: "Add Players", "Add New Opponent", "Save League Settings", "Reset All Custom Health Statuses". Sentence case: "Reset filters", "Clear pinned players", "+ Add condition", "Save scenario", "Discard changes", "Collapse player tools", "Show 50 more". "Move to IR" has a connector.
3. **Plural / casing of the same noun:** "Roster max" vs "Roster Max benchmark"; "League max" vs "League Max" (toast); "Games Optimizer › Lineup" heading "Lineup".
4. **Placeholders** are sentence case with an ellipsis ("Compare a player…", "Find a player to add…", "Add a player by name…", "Search for a player…"); proposed to stay as prompts (they are instructions, not labels), pending your ruling.
5. **Terminal punctuation** differs across messages and toasts (some end with a period, some do not).

## Fixed UI strings by page (rendered pass)

Columns: Type = element kind; Also on = other pages carrying the same string; Style = rule result; Recommended = proposed Title Case wording using the small-word proposal above (blank when OK). Per-player data excluded.

### Shared across four or more pages (header, navigation, footer, shared components)

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| button | Games Optimizer | · | OK |  |
| button | Stats Normalizer | · | OK |  |
| button | Matchup Planner | · | OK |  |
| button | Trade Lab | · | OK |  |
| button | Teams | · | OK |  |
| button | Settings! | · | OK |  |
| tooltip | League Settings is incomplete: Scoring Categories (review them and press Save to confirm). | · | OK |  |
| button | This Week | · | OK |  |
| button | Next Week | · | OK |  |
| button | Playoffs | · | OK |  |
| button | Custom | · | OK |  |
| button | Contact | · | OK |  |
| button | About | · | OK |  |
| aria-label | Product area | · | Not Title Case (screen-reader label) | Product Area |
| aria-label | Period | · | OK |  |
| tooltip | Left wing | · | OK |  |
| tooltip | Right wing | · | OK |  |
| tooltip | Defense | · | OK |  |
| tooltip | Center | · | OK |  |
| button | C | · | OK |  |
| button | LW | · | OK |  |
| button | RW | · | OK |  |
| button | D | · | OK |  |
| button | G | · | OK |  |

### Games Optimizer › Schedules

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Games Optimizer | grid,lineup | OK |  |
| heading | Games per Night | · | Check: minor word | Games per Night |
| heading | NHL Team Schedules | · | OK |  |
| tab | Schedules | grid,lineup | OK |  |
| tab | Grid | grid,lineup | OK |  |
| tab | Lineup | grid,lineup | OK |  |
| button | Show {TEAM} game dates | · | Not Title Case | Show {TEAM} Game Dates |
| column | Team | grid | OK |  |
| tooltip | Click to sort. | · | OK |  |
| column | Games | grid | OK |  |
| tooltip | Games in Next Week (Dec 28 – Jan 3). Click to sort; click again to reverse. | · | OK |  |
| column | Light-Night Games | · | OK |  |
| tooltip | Games on nights with 8 or fewer NHL games, in Next Week. Those games compete with fewer of your other players for lineup spots. Click to sort. | · | OK |  |
| column | Your Players | grid | OK |  |
| tooltip | Players on your roster from this team. Click a count to see them. Click to sort. | · | OK |  |
| aria-label | Games Optimizer | grid,lineup | OK |  |
| aria-label | NHL games per date | · | Not Title Case (screen-reader label) | NHL Games per Date |
| text | Dec 28, 2026 – Jan 3, 2027 | grid,lineup | OK |  |
| aria-label | Your players on {TEAM} | grid | Not Title Case (screen-reader label) | Your Players on {TEAM} |

### Games Optimizer › Grid

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Schedule Grid | · | OK |  |
| column | NHL Games | · | OK |  |
| tooltip | NHL games scheduled league-wide on each date | · | OK |  |
| column | MonDec 28 | · | OK |  |
| tooltip | {Day Date}, N of M games fit | · | OK |  |
| column | TueDec 29 | · | OK |  |
| column | WedDec 30 | · | OK |  |
| column | ThuDec 31 | · | OK |  |
| column | FriJan 1 | · | OK |  |
| column | SatJan 2 | · | OK |  |
| column | SunJan 3 | · | OK |  |
| column | {TEAM} | · | OK |  |
| tooltip | Dec 28: vs {TEAM} | · | OK |  |
| tooltip | Dec 29: at {TEAM} | · | OK |  |
| tooltip | Dec 30: no game | · | OK |  |
| tooltip | Dec 31: at {TEAM} | · | OK |  |
| tooltip | Jan 1: no game | · | OK |  |
| tooltip | Jan 2: vs {TEAM} | · | OK |  |
| tooltip | Jan 3: no game | · | OK |  |
| tooltip | You have players on this team | · | OK |  |
| tooltip | Dec 28: no game | · | OK |  |
| tooltip | Dec 31: vs {TEAM} | · | OK |  |
| tooltip | Jan 3: at {TEAM} | · | OK |  |
| tooltip | Dec 29: vs {TEAM} | · | OK |  |
| tooltip | Jan 2: at {TEAM} | · | OK |  |
| tooltip | Dec 28: at {TEAM} | · | OK |  |
| tooltip | Dec 29: no game | · | OK |  |
| tooltip | Dec 30: at {TEAM} | · | OK |  |
| tooltip | Dec 31: no game | · | OK |  |
| tooltip | Dec 30: vs {TEAM} | · | OK |  |
| tooltip | Jan 1: at {TEAM} | · | OK |  |
| tooltip | Jan 1: vs {TEAM} | · | OK |  |
| tooltip | Jan 2: no game | · | OK |  |
| tooltip | Jan 3: vs {TEAM} | · | OK |  |
| text | Next Week , Dec 28 – Jan 3 | · | OK |  |

### Games Optimizer › Lineup

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | N of M scheduled games fit your lineup | · | Not Title Case | N of M Scheduled Games Fit Your Lineup |
| button | Team Schedule | · | OK |  |
| button | Set Lineup | · | OK |  |
| tooltip | Mark as preferred so they get lineup spots first | roster | OK |  |
| button | {TEAM} | · | OK |  |
| button | @{TEAM} | · | OK |  |
| column | Player In lineup Not in lineup@ away game | · | Not Title Case | Player in Lineup Not in Lineup@ Away Game |
| column | {Day Date}, N of M games fit | · | Not Title Case | {Day Date}, N of M Games Fit |
| column | Skaters 22 | · | OK |  |
| aria-label | Next Week overview | · | Not Title Case (screen-reader label) | Next Week Overview |
| aria-label | View: Team Schedule or Set Lineup | · | Check: minor word (screen-reader label) | View: Team Schedule or Set Lineup |
| aria-label | Schedule for Next Week | · | Check: minor word (screen-reader label) | Schedule for Next Week |
| tooltip | Out | roster | OK |  |
| text | Skaters 60 / 70 · Goalies 0 / 0 | · | OK |  |

### Stats Normalizer › My Players

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Stats Normalizer | player-rankings | OK |  |
| heading | My Players | · | OK |  |
| tab | My Players | player-rankings | OK |  |
| tab | Player Rankings | player-rankings | OK |  |
| button | Filters | player-rankings | OK |  |
| button | Normalized + Regular Stats | player-rankings | OK |  |
| tooltip | Which values the stat cells show | player-rankings | OK |  |
| button | Regular Stats | player-rankings | OK |  |
| tooltip | Which values the column headers sort by | player-rankings | OK |  |
| button | All | player-rankings | OK |  |
| button | Scoring | player-rankings | OK |  |
| button | Peripherals | player-rankings | OK |  |
| button | Research | player-rankings | OK |  |
| button | Clear pinned players | player-rankings | Not Title Case | Clear Pinned Players |
| tooltip | Pin to the top | player-rankings | OK |  |
| column | Player | player-rankings | OK |  |
| column | GP | player-rankings | OK |  |
| tooltip | Games played (actual). Click to sort. | player-rankings | OK |  |
| column | G | player-rankings | OK |  |
| tooltip | Goals — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | A | player-rankings | OK |  |
| tooltip | Assists — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | PPP | player-rankings | OK |  |
| tooltip | Power-play points — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | SHP | player-rankings | OK |  |
| tooltip | Short-handed points — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | SOG | player-rankings | OK |  |
| tooltip | Shots on goal — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | HIT | player-rankings | OK |  |
| tooltip | Hits — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | BLK | player-rankings | OK |  |
| tooltip | Blocked shots — normalized, actual below. Click to sort. | player-rankings | OK |  |
| column | W | player-rankings | OK |  |
| tooltip | Wins (goalies). Click to sort. | player-rankings | OK |  |
| column | SO | player-rankings | OK |  |
| tooltip | Shutouts (goalies). Click to sort. | player-rankings | OK |  |
| column | GAA | player-rankings | OK |  |
| tooltip | Goals-against average (goalies). Click to sort. | player-rankings | OK |  |
| column | SV% | player-rankings | OK |  |
| tooltip | Save percentage (goalies). Click to sort. | player-rankings | OK |  |
| column | PR7 | player-rankings | OK |  |
| tooltip | Player Rater, last 7 days — normalized rating over the regular rating. Uses your League Settings categories. Click to sort. | player-rankings | OK |  |
| column | PR15 | player-rankings | OK |  |
| tooltip | Player Rater, last 15 days — normalized rating over the regular rating. Uses your League Settings categories. Click to sort. | player-rankings | OK |  |
| column | PR30 | player-rankings | OK |  |
| tooltip | Player Rater, last 30 days — normalized rating over the regular rating. Uses your League Settings categories. Click to sort. | player-rankings | OK |  |
| column | PR | player-rankings | OK |  |
| tooltip | Player Rater, season — normalized rating over the regular rating. Uses your League Settings categories. Click to sort. | player-rankings | OK |  |
| column | POS RK | player-rankings | OK |  |
| tooltip | Position rank at each of the player's positions, by the season Player Rater; the normalized position rank beneath. Sorts by the rank at the filtered position, else at the first position listed (1 is best). Click to sort. | player-rankings | OK |  |
| column | %ROST | player-rankings | OK |  |
| tooltip | ESPN % rostered. Uses your League Settings categories. Click to sort. | player-rankings | OK |  |
| label | Benchmark | player-rankings | OK |  |
| label | Season | player-rankings | OK |  |
| option | League max | player-rankings | Not Title Case | League Max |
| option | Roster max | player-rankings | Not Title Case | Roster Max |
| option | Per game | player-rankings | Not Title Case | Per Game |
| option | Per 60 | player-rankings | OK |  |
| option | Actuals | player-rankings | OK |  |
| option | Custom… | player-rankings | OK |  |
| option | Last X days | player-rankings | Not Title Case | Last X Days |
| option | Custom range | player-rankings | Not Title Case | Custom Range |
| option | All teams | player-rankings | Not Title Case | All Teams |
| placeholder | Compare a player… | player-rankings | Not Title Case | Compare a Player… |
| aria-label | Stats Normalizer | player-rankings | OK |  |
| aria-label | Filters | player-rankings | OK |  |
| aria-label | Stat group | player-rankings | Not Title Case (screen-reader label) | Stat Group |
| aria-label | Add a comparison player | player-rankings | Not Title Case (screen-reader label) | Add a Comparison Player |
| text | Benchmark | player-rankings | OK |  |
| text | Season | player-rankings | OK |  |
| text | Clear pinned players | player-rankings | OK |  |
| button | + Add condition | player-rankings | Not Title Case | + Add Condition |
| button | Reset filters | player-rankings | Not Title Case | Reset Filters |
| button | Normalized Stats | player-rankings | OK |  |
| button | ✓Regular Stats | player-rankings | OK |  |
| aria-label | Position | player-rankings | OK |  |
| aria-label | NHL team | player-rankings | Not Title Case (screen-reader label) | NHL Team |
| aria-label | Statistical conditions | player-rankings | Not Title Case (screen-reader label) | Statistical Conditions |
| aria-label | Sort columns by | player-rankings | Not Title Case (screen-reader label) | Sort Columns by |
| text | Position | player-rankings | OK |  |
| text | Team | player-rankings | OK |  |
| text | Stat conditions | player-rankings | OK |  |
| text | + Add condition | player-rankings | OK |  |
| text | Counting stats filter on regular totals (Sort by: Regular). Every condition must match. | player-rankings | OK |  |
| text | Reset filters | player-rankings | OK |  |
| button | Regular Stats Only | player-rankings | OK |  |
| button | Normalized Stats Only | player-rankings | OK |  |
| button | ✓Normalized + Regular Stats | player-rankings | OK |  |
| aria-label | Stat display | player-rankings | Not Title Case (screen-reader label) | Stat Display |

### Stats Normalizer › Player Rankings

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Player Rankings | · | OK |  |
| button | Show 50 more | · | Not Title Case | Show 50 More |
| option | All Players | · | OK |  |
| option | My Team | · | OK |  |
| option | Alpha | · | OK |  |
| option | Beta | · | OK |  |
| text | Show 50 more | · | OK |  |
| label | Player poolAll PlayersMy TeamAlphaBeta | · | Not Title Case | Player PoolAll PlayersMy TeamAlphaBeta |
| aria-label | Player pool | · | Not Title Case (screen-reader label) | Player Pool |
| text | Player pool | · | OK |  |

### Matchup Planner

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Matchup Planner | · | OK |  |
| button | New Matchup | · | OK |  |
| button | Rosters | · | OK |  |
| button | Lineups | · | OK |  |
| button | Matchup Projections | · | OK |  |
| button | Save (a saved scenario: Save As) | · | OK |  |
| button | Saved Scenarios (0) | · | OK |  |
| button | My Team | · | OK |  |
| button | Opponent | · | OK |  |
| tooltip | Opponent | · | OK |  |
| button | Add New Opponent | · | OK |  |
| button | Select Existing Opponent | · | OK |  |
| button | Set Lineups | · | OK |  |
| aria-label | Matchup stage | · | Not Title Case (screen-reader label) | Matchup Stage |
| aria-label | Saved scenarios | · | Not Title Case (screen-reader label) | Saved Scenarios |
| aria-label | Team | · | OK |  |
| aria-label | Choose an opponent | · | Not Title Case (screen-reader label) | Choose an Opponent |
| text | Dec 21 – Dec 27, 2026 | · | OK |  |
| text | New Matchup | · | OK |  |
| text | Save | · | OK |  |
| text | Saved Scenarios ( 0 ) | · | OK |  |
| text | Add the opponent’s players to continue. | · | OK |  |
| button | Save | · | OK |  |
| button | Cancel | · | OK |  |
| aria-label | Scenario name | · | Not Title Case (screen-reader label) | Scenario Name |

### Trade Lab

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Trade Lab | · | OK |  |
| heading | Add | · | OK |  |
| heading | Drop | · | OK |  |
| button | Round 1 | · | OK |  |
| button | Round 2 | · | OK |  |
| button | Round 3 | · | OK |  |
| button | Full Playoffs | · | OK |  |
| button | Update Roster | · | OK |  |
| tooltip | Apply the tested adds and drops to your saved roster | · | OK |  |
| button | Simulate Trade | · | OK |  |
| placeholder | Find a player to add… | · | Not Title Case | Find a Player to Add… |
| aria-label | Date range | · | Not Title Case (screen-reader label) | Date Range |
| aria-label | Search players | roster | Not Title Case (screen-reader label) | Search Players |
| text | · 42 days | · | OK |  |
| text | Update Roster | · | OK |  |
| text | See how a trade or pickup changes your lineup and projected production by category. | · | OK |  |
| text | Search for players | · | OK |  |
| text | Tap players on your roster | · | OK |  |
| text | Add and drop at least one player to simulate a trade. | · | OK |  |
| heading | Outgoing Players / Incoming Players | Results: summary, tables, player pages | OK (owner, exact, 2026-12-28) |  |
| button | Set Player Production Rates | matchup | OK |  |
| button | Reset Player Production Rates | matchup | OK |  |
| button | Reset All Stat Adjustments | matchup | OK |  |
| heading | Trade Projections | · | OK (Matchup Projections on matchup) |  |
| option | Trade Default | · | As approved (Matchup default on matchup) |  |

### Teams › My Team

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Teams | opponent-teams | OK |  |
| heading | Roster | · | OK |  |
| tab | My Team22 | opponent-teams | OK |  |
| tab | Opponent Teams | opponent-teams | OK |  |
| button | Add Players | · | OK |  |
| button | Clear Roster | · | OK |  |
| button | View Lineup → | · | OK |  |
| button | LW/RW▾ | · | OK |  |
| tooltip | ESPN eligibility | · | OK |  |
| button | Drop | · | OK |  |
| tooltip | Drop | · | OK |  |
| button | D▾ | · | OK |  |
| button | C▾ | · | OK |  |
| button | Move to IR | · | Check: minor word | Move to IR |
| tooltip | Move to IR | · | OK |  |
| button | LW▾ | · | OK |  |
| button | C/RW▾ | · | OK |  |
| button | RW▾ | · | OK |  |
| label | Team name | · | Not Title Case | Team Name |
| placeholder | My Team | · | OK |  |
| aria-label | Teams | opponent-teams | OK |  |
| text | ★ Starred players get priority in automatically optimized lineups. Manual lineup changes take precedence. IR players don’t count toward the roster limit. | · | OK |  |
| tab | Search Players | · | OK |  |
| tab | Upload Image | · | OK |  |
| tab | Paste Roster | · | OK |  |
| button | Collapse player tools | · | Not Title Case | Collapse Player Tools |
| tooltip | Goalie | league-settings | OK |  |
| placeholder | Add a player by name… | · | Not Title Case | Add a Player by Name… |
| aria-label | Add players | · | Not Title Case (screen-reader label) | Add Players |

### Teams › Opponent Teams

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Opponent Teams | · | OK |  |
| button | + Add Team | · | OK |  |
| button | Alpha20 | · | OK |  |
| button | Beta20 | · | OK |  |
| aria-label | Opponent Teams | · | OK |  |
| aria-label | All Opponent Teams | · | OK |  |
| text | Add Team | · | OK |  |

### Settings › League Settings

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | Settings | · | OK |  |
| heading | Required | · | OK |  |
| heading | Roster Settings | · | OK |  |
| heading | Daily Lineup Slots (13 active · 9 bench) | · | Not Title Case | Daily Lineup Slots (13 Active · 9 Bench) |
| heading | Scoring Categories ! Review your categories, then press Save to confirm them. | · | OK |  |
| heading | Optional | · | OK |  |
| heading | Adjust Player Position Eligibility | · | OK |  |
| heading | Reset Custom Player Health Statuses | · | OK |  |
| heading | Fantasy Playoff Rounds Review dates | · | Not Title Case | Fantasy Playoff Rounds Review Dates |
| button | Add Slot | · | OK |  |
| button | Restore Defaults | · | OK |  |
| button | Adjust Player Position Eligibility | · | OK |  |
| button | Reset Custom Player Health Statuses | · | OK |  |
| button | Add Round | · | OK |  |
| button | Restore 2027 Defaults | · | OK |  |
| button | Discard changes | · | Not Title Case | Discard Changes |
| button | Save League Settings | · | OK |  |
| label | Roster Size (excluding IR) | · | Not Title Case | Roster Size (Excluding IR) |
| label | IR Slots (extra) | · | Not Title Case | IR Slots (Extra) |
| label | Skaters | · | OK |  |
| label | Goals | · | OK |  |
| label | Assists | · | OK |  |
| label | Points | · | OK |  |
| label | Power-play goals | · | Not Title Case | Power-play Goals |
| label | Power-play assists | · | Not Title Case | Power-play Assists |
| label | Power-play points | · | Not Title Case | Power-play Points |
| label | Short-handed goals | · | Not Title Case | Short-handed Goals |
| label | Short-handed assists | · | Not Title Case | Short-handed Assists |
| label | Short-handed points | · | Not Title Case | Short-handed Points |
| label | Special teams goals (PPG + SHG) | · | Not Title Case | Special Teams Goals (PPG + SHG) |
| label | Special teams assists (PPA + SHA) | · | Not Title Case | Special Teams Assists (PPA + SHA) |
| label | Special teams points (PPP + SHP) | · | Not Title Case | Special Teams Points (PPP + SHP) |
| label | Game-winning goals | · | Not Title Case | Game-winning Goals |
| label | Hat tricks | · | Not Title Case | Hat Tricks |
| label | Defensemen points | · | Not Title Case | Defensemen Points |
| label | Shots on goal | · | Not Title Case | Shots on Goal |
| label | Hits | · | OK |  |
| label | Blocked shots | · | Not Title Case | Blocked Shots |
| label | Penalty minutes | · | Not Title Case | Penalty Minutes |
| label | Plus/minus | · | Not Title Case | Plus/minus |
| label | Faceoffs won | · | Not Title Case | Faceoffs Won |
| label | Faceoffs lost (fewer is better) | · | Not Title Case | Faceoffs Lost (Fewer Is Better) |
| label | Average time on ice | · | Not Title Case | Average Time on Ice |
| label | Goalies | · | OK |  |
| label | Games started | · | Not Title Case | Games Started |
| label | Wins | · | OK |  |
| label | Losses (fewer is better) | · | Not Title Case | Losses (Fewer Is Better) |
| label | Overtime losses (fewer is better) | · | Not Title Case | Overtime Losses (Fewer Is Better) |
| label | Saves | · | OK |  |
| label | Goals against (fewer is better) | · | Not Title Case | Goals Against (Fewer Is Better) |
| label | Save percentage | · | Not Title Case | Save Percentage |
| label | Goals-against average | · | Not Title Case | Goals-against Average |
| label | Shutouts | · | OK |  |
| aria-label | League Settings | · | OK |  |
| aria-label | Slot name | · | Not Title Case (screen-reader label) | Slot Name |
| aria-label | C count | · | Not Title Case (screen-reader label) | C Count |
| aria-label | LW count | · | Not Title Case (screen-reader label) | LW Count |
| aria-label | RW count | · | Not Title Case (screen-reader label) | RW Count |
| aria-label | D count | · | Not Title Case (screen-reader label) | D Count |
| aria-label | UTIL count | · | Not Title Case (screen-reader label) | UTIL Count |
| aria-label | G count | · | Not Title Case (screen-reader label) | G Count |
| aria-label | Round name | · | Not Title Case (screen-reader label) | Round Name |
| aria-label | Round N start | · | Not Title Case (screen-reader label) | Round N Start |
| aria-label | Round N end | · | Not Title Case (screen-reader label) | Round N End |
| text | ( 13 active · 9 bench) | · | OK |  |
| text | Add Slot | · | OK |  |
| text | Restore Defaults | · | OK |  |
| text | (fewer is better) | · | OK |  |
| text | These are default dates. Change them to match your league’s actual playoff weeks, then press Save to confirm. | · | OK |  |
| text | Add Round | · | OK |  |
| text | Restore 2027 Defaults | · | OK |  |
| text | Save to confirm your League Settings | · | OK |  |
| placeholder | Search for a player… | · | Not Title Case | Search for a Player… |
| aria-label | Search for a player | · | Not Title Case (screen-reader label) | Search for a Player |
| button | Reset All Custom Health Statuses | · | OK |  |
| aria-label | Players whose custom health status will be reset | · | Not Title Case (screen-reader label) | Players Whose Custom Health Status Will Be Reset |
| text | 9 players have a custom health status. Resetting restores the statuses reported by NHL / ESPN data. It does not change rosters, IR assignments, lineups or league settings. | · | OK |  |
| text | Reset All Custom Health Statuses | · | OK |  |

### About / header / footer

| Type | Current wording | Also on | Style | Recommended |
|---|---|---|---|---|
| heading | About Playoff Planner | · | OK |  |
| text | Playoff Planner gives fantasy hockey managers the tools to make smarter roster decisions, from planning around NHL schedules to evaluating players, projections, and potential trades. | · | OK (2026-12-28) |  |
| text | Compare NHL games by team and date across upcoming time periods, and see how your roster and league settings affect lineup opportunities. | · | OK (2026-12-28) |  |
| text | Player Rankings and Player Rater provide normalized player comparisons that account for differences in games played. | · | OK (2026-12-28) |  |
| text | Trade Lab shows how proposed trades affect your lineup and games gained or lost, with projected player production across selectable time periods. | · | OK (2026-12-28) |  |
| heading | How Our Data Is Updated | · | OK (2026-12-28) |  |
| text | Player statistics are updated using NHL game data after all games scheduled for the day are final and the statistics are available. Player ratings are recalculated with each update. Games currently in progress are not included. | · | OK (2026-12-28) |  |

## Copy review gaps (2026-12-22)

Reviewed in a browser or by test: navigation, Teams, Stats Normalizer, Matchup Planner, Trade Lab, confirm dialogs (Clear Roster button is now `Remove All`). **Not reviewed** because they need specific data or states: roster import review screens, rare error/warning toasts, extra Player Card states. Review these next.
