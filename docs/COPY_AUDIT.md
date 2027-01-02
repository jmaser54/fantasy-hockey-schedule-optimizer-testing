# Playoff Planner: site-wide copy audit

Date: 2026-12-22

> **Superseded in part (2026-12-22):** the routine success toasts audited below (`Dropped`, `Moved to IR:`, `Activated`, `Added` on roster actions, `Lineup saved.`, `Settings saved`, `Roster cleared`, `Roster updated.`, `New matchup started.`, Opponent Team added / deleted) were removed by owner request; the rows below describe the copy as audited, not the current app. See `PROJECT_SOURCE_OF_TRUTH.md` §P.

Status: recommendations only. Nothing in the app has been changed. Every "Rewrite" and "Remove" below is a proposal for the owner to accept or reject, and none of it removes functionality.

## Method

This audit is based on **source-code review, not a rendered-device review**. I read the UI source files in full (`App.tsx`, `About.tsx`, `Contact.tsx`, `common.tsx`, `Lineup.tsx`, `Schedule.tsx`, `Rankings.tsx`, `Roster.tsx`, `GuidedAdd.tsx`, `PendingAdds.tsx`, `ActionConfirm.tsx`, `CardActions.tsx`, `InjuryEditor.tsx`, `PlayerCard.tsx`, `Teams.tsx`, `Settings.tsx`, `Matchup.tsx`, `matchupScope.ts`, `MatchupResults.tsx`, `TradeImpact.tsx`, `Trades.tsx`, `FiltersPanel.tsx`, `Evaluator.tsx`) and the string-bearing helpers in `src/domain`, `src/state` and `src/data/load.ts` (`rosterTransactions`, `cardActions`, `guidedAdd`, `irSwap`, `pendingAdds`, `roster`, `setupGaps`, `league`, `statWindow`, `statFilters`, `injury`, `appState`, `contact`, `goalieReference`, `cardOwnership`, `evaluatorFormat`, `usePlayerRater`). I then grepped for `toast(`, `confirm(`, `alert(`, `notice`, `empty`, `role="status"`, `role="alert"`, `placeholder=`, `title=` and `aria-label=` to catch anything the reading missed. I also checked `scripts/smoke-test.mjs` and a handful of unit tests for the strings they assert (Appendix A).

I did not read `docs/PROJECT_SOURCE_OF_TRUTH.md`; where the code and a documented decision could disagree, the code is quoted as it is.

**Wording is quoted exactly as it appears in the source.** `{braces}` mark dynamic values; `[brackets]` mark an element that is a button or link; `·` and `—` are literal. Curly apostrophes (’) are the house style; straight ones are flagged where found.

**Not covered, or covered only in part** (see also Appendix B):

- Visual issues (truncation, wrapping at 360 px, contrast) are not assessed. Tooltips (`title=`) are inventoried, but whether they are reachable on touch devices is inferred from the code, not tested.
- `aria-label` text is inventoried only where it carries wording a sighted user also sees or where it is asserted by a test. Purely structural labels are not listed one by one.
- Stat-column abbreviations (`PPG`, `SHA` …) are grouped into one row; the full names live in tooltips and Filters menus.
- The Insights rules module (`src/domain/insights*.ts`) is not rendered anywhere in the UI, so it is out of scope (DS-08).
- Build-time and CI messages (`data/validate.ts`, `data/pipeline`) are never shown in the app and are listed once (DS-07) only so a punctuation sweep does not touch them.
- The two Matchup Planner Lineups descriptions that were removed earlier are not listed. The current Sync wording is `Roster is already synced with My Team` (no-op) and `Synced from My Team` (real sync), listed as MP-27 and MP-28.

## How to read the tables

Each row has an **ID**, the **current wording**, **where** it appears (file:line, with the UI location), a **class**, a **recommendation** and a short **reason** (with proposed wording for rewrites).

| Class | Meaning |
|---|---|
| **E** | Essential feedback: the user needs it to know what happened, what is wrong or what to do next (errors, confirmations, empty states, results). |
| **U** | Useful instruction: orients or explains a control and is worth keeping when it is brief. |
| **R** | Redundant explanation: says again what the surrounding UI or another note already says. |
| **C** | Unnecessary clutter: adds nothing the user can act on (or is developer-facing text). |

| Recommendation | Meaning |
|---|---|
| **Keep** | Leave as is (minor notes may still be given). |
| **Rewrite** | Keep the message, change the wording; a proposal is in the last column. `(low)` means optional polish. |
| **Remove** | Delete the text; the function is unaffected. |

Rows with two classes (for example `E / R`) are counted under the first, except RO-11 (counted R / Remove, because the recommendation is to remove the tooltip) and AB-06 (a missing item, counted U / Rewrite). "Where" line numbers are from the working tree on the audit date and will drift.

---

# Inventory

## 1. App shell, navigation, period bar, footer, About, Contact

Files: `src/ui/App.tsx`, `About.tsx`, `Contact.tsx`, `common.tsx`, `src/contact.ts`, `src/ui/periodModes.ts`, `src/domain/setupGaps.ts`.

### 1.1 Header, navigation, banners (App.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SH-01 | `Playoff Planner` (brand lockup) | Header, App.tsx:227 | E | Keep | Asserted by smoke-test (`header lockup does not read "Playoff Planner"`, line 543). |
| SH-02 | Area buttons: `Games Optimizer`, `Stats Normalizer`, `Matchup Planner`, `Trade Lab`, `Teams`, `Settings` | Primary nav, App.tsx:79-84 | E | Keep | Smoke-test asserts area names (line 645) and clicks `Teams`/`Settings` by name. "Stats Normalizer" is not repeated in About (see AB-03). |
| SH-03 | Tab labels: `Schedules`, `Grid`, `Lineup` · `My Players`, `Player Rankings` · `My Team`, `Opponent Teams` · `League Settings` · `Trade Lab` · `Matchup Planner` | Second row, App.tsx:43-65 | E | Keep | Smoke-test asserts order `Schedules\|Grid\|Lineup`, `My Players`, `Player Rankings`, `My Team`. Note the tab "Schedules" vs the Lineup view switcher "Team Schedule" (LN-03) vs the Teams area "Team Schedules" (docs/comments) — see cross-site patterns. |
| SH-04 | `League Settings is incomplete: ${describeGaps(...)}.` (tooltip / aria-description only) e.g. `Roster Size, IR Slots, lineup slot counts (C, LW), Scoring Categories (review them and press Save to confirm)` | Hover title on the Settings area button and League Settings tab, App.tsx:213, 239, 266 | E | Keep | Smoke-test regex asserts `League Settings is incomplete: .*Roster Size.*IR Slots.*slot counts.*Scoring Categories` (line 778). Tooltip-only: not visible on touch devices (the visible equivalent is the "Still needed" note on the Settings page, ST-01). |
| SH-05 | `My Team is empty: add at least one player.` (tooltip only) | Hover title on Teams area / My Team tab, App.tsx:214 | E | Keep | Tooltip-only, hidden on phones; the My Team page itself has an empty state. Acceptable, mention only. |
| SH-06 | `{Area label}` as visually hidden `<h1>` | App.tsx:280 | E | Keep | Screen-reader only. |
| SH-07 | `Changes can’t be saved in this browser (storage is blocked or full).` | Red/amber notice above page, App.tsx:281 | E | Keep | Only shown on failure; actionable enough. |
| SH-08 | `Loading NHL schedule…` | Page body while data loads, App.tsx:288 | E | Keep | Accurate (only the schedule is awaited). |
| SH-09 | `**Schedule data couldn’t be loaded.** {raw error message}` | Error notice, App.tsx:291 | E | Rewrite | The raw `err.message` can be technical (e.g. "HTTP 404"). Proposal: `Schedule data couldn’t be loaded. Check your connection and reload the page.` and keep the raw message only as a small muted detail. |
| SH-10 | `Message sent. Thanks for getting in touch!` (toast) | After Contact send, App.tsx:324 | E | Keep | Confirms delivery only after Formspree success. |
| SH-11 | `NHL data updated ${date}` / `NHL data from ${date}, may be outdated` | Footer, App.tsx:372 | E | Keep | Smoke-test waits for `.data-status` containing `NHL data` (line 634). |
| SH-12 | Footer tooltip: `NHL 2026–27 regular season: {n} games, {n} teams.` / `Schedule and rosters from the NHL, updated YYYY-MM-DD HH:MM UTC.` / `Eligibility: {detail}.` / up to 3 data warnings | Hover title on the footer date, App.tsx:364-369 | U | Keep | Tooltip-only provenance detail; harmless. Raw `warnings` strings are unreviewed data text (check `data/` pipeline wording if they ever surface). |
| SH-13 | `Contact`, `About` | Footer links, App.tsx:354-358 | E | Keep | |
| SH-14 | `This Week`, `Next Week`, `Playoffs`, `Custom` | Period mode toggle (periodModes.ts:10-13) | E | Keep | Smoke-test relies on `Playoffs`/`Round 1`/`Full Playoffs`. |
| SH-15 | `{Mon d – Mon d}` + ` · {n} days` or ` · {n} days in rounds` | Range label, App.tsx:626 | E | Rewrite (low) | "days in rounds" is unclear. Proposal: `{n} days (gaps between rounds not counted)` — or simply `{n} days`. |
| SH-16 | `Partly outside the NHL regular season` | Warning badge, App.tsx:657 | E | Keep | |
| SH-17 | `End is before start` | Badge in Custom editor, App.tsx:681 | E | Keep | |
| SH-18 | Placeholder / default name `Period {n}`; total period named `Total` | Custom editor, App.tsx:477, 480, 675 | E | Keep | |
| SH-19 | `Add period` · `Remove Total` · `Add Total` (title `A Total period spanning all your periods`) | Custom editor buttons, App.tsx:690-698 | U | Keep | Disabled `Add Total` gives no reason (needs one complete period). Optional title when disabled: `Complete at least one period first`. |
| SH-20 | `Enter a start and end date for your period above.` | Empty state when Custom has no complete period, App.tsx:608 | E | Keep | |
| SH-21 | Names `Full Playoffs`, `Next Week`, `This Week`, round names from settings | Window names, App.tsx:460, 467, 472 | E | Keep | |

### 1.2 About page (About.tsx)

All paragraphs were supplied by the owner (2026-11-30; Trade Lab paragraph 2026-12-08), so these are recommendations for the owner, not defects.

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| AB-01 | `About Playoff Planner` | Heading, About.tsx:6 | E | Keep | |
| AB-02 | `Playoff Planner enables fantasy hockey managers to make informed roster decisions, improve their teams, and increase their chances of winning it all.` | About.tsx:9 | R | Keep | Marketing summary; owner copy. |
| AB-03 | `Managers can explore how their rosters align with upcoming NHL schedules across multiple time horizons, compare games by team and date, identify lineup opportunities, and evaluate how their custom roster and league settings shape their options.` | About.tsx:10-13 | R | Rewrite (owner decision) | Does not name any tool. Suggest naming `Games Optimizer`. Long, abstract sentence. |
| AB-04 | `The normalized Player Rankings and Player Rater enable apples-to-apples player comparisons, even when there are significant differences in games played. This gives managers another perspective when evaluating potential trade targets, identifying emerging players, and recognizing production that might otherwise go overlooked.` | About.tsx:14-17 | R | Rewrite (owner decision) | Terminology mismatch: the nav calls this area `Stats Normalizer` with tabs `My Players` / `Player Rankings`; "Player Rater" is not a visible tab name (check Evaluator for use). Use the nav names. |
| AB-05 | `Trade Lab helps managers evaluate potential trades by showing how proposed moves affect their lineup and games gained or lost. It also projects player production across selectable time periods using each player’s production rate and scheduled games.` | About.tsx:18-20 | R | Keep | Matches the nav name. |
| AB-06 | (missing) | About.tsx | — | Rewrite (owner decision) | **Matchup Planner and Teams / Opponent Teams are not mentioned at all** on the About page. Add one sentence for the Matchup Planner. |
| AB-07 | `Created by Jeff Maser.` | About.tsx | E | Removed (owner request 2026-12-28) | |

### 1.3 Contact form (Contact.tsx, contact.ts)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| CT-01 | `Contact` (heading) | Modal head, Contact.tsx:29 | E | Keep | |
| CT-02 | `Back` button | Modal head, Contact.tsx:30-32 | E | Rewrite | The control closes a modal dialog (Esc and backdrop also close); `Close` is the accurate verb. |
| CT-03 | `Have feedback? Send us a message.` | Contact.tsx:37 | R | Keep | One short line; fine. Consider `Questions or feedback? Send a message.` — "us" is a one-person product. Low priority. |
| CT-04 | `Name (optional)` · `Email (optional, for a reply)` · `Message` | Labels, Contact.tsx:41, 45, 50 | E | Keep | |
| CT-05 | `Send Message` / `Sending…` | Submit, Contact.tsx:60 | E | Keep | |
| CT-06 | `Your message could not be sent. Please try again in a moment.` (+ ` ({provider detail})`) | role="alert", contact.ts:25, 48 | E | Keep | Appending the raw Formspree `detail` in parentheses can surface technical text; acceptable. Tests: contact.test.ts. |

### 1.4 Shared components (common.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| CM-01 | Position menu source text: `Set by you` / `NHL listed position (no ESPN eligibility found)` / `Entered by you` / `ESPN eligibility`; fallback label `Pos` | Title + footer of the position popover, common.tsx:58-59 | U | Keep | Explains where eligibility came from. |
| CM-02 | `reset` (lowercase, title `Data: C/W`) | Popover button, common.tsx:73 | E | Rewrite | Sentence-case like every other button: `Reset`. Title `Data: C/W` is cryptic → `Reset to {C/W} (from data)`. |
| CM-03 | `Add a player…` (default placeholder) · aria-label `Search players` | PlayerSearch input, common.tsx:114-115 | E | Keep | Smoke-test uses `getByLabel('Search players')` (lines 723, 746) — do not change the aria-label. |
| CM-04 | `No players match “{q}”` | Suggest list, common.tsx:135 | E | Keep | Curly quotes (matches the rest of the app). |
| CM-05 | `{name} is already on your roster or in this trade` (since 2026-12-22 only in Trade Lab; My Team says `… is already on your roster.`) | Suggest list, common.tsx:146 | E | Keep | The text is used on pages that are not trades (My Team, Evaluator); on those pages "or in this trade" is irrelevant. Consider passing a context-specific suffix. |
| CM-06 | Preferred star tooltip: `Preferred: gets lineup spots first. Click to remove.` / `Mark as preferred so they get lineup spots first` | ★ toggle, common.tsx:168 | U | Rewrite | "Click" excludes touch; other tooltips use "tap". Proposal: `Preferred: gets lineup spots first. Tap to remove.` / `Mark as preferred: gets lineup spots first`. Terminology: UI says "Preferred" and "starring"/"stars" (LN-15) — pick one. |
| CM-07 | `Roster doesn’t fit your league settings` (bold) + one bullet per issue + buttons `My Team`, `League Settings` | `RosterMismatchNotice` on Lineup and Trade Lab, common.tsx:194-206 | E | Keep | Issue text: see CM-09..CM-13 (roster.ts). Updated 2026-12-22: over a limit the bold line is `My Team’s roster doesn’t fit your league settings. Correct it before continuing.`; bullets only for per-player data issues. |
| CM-08 | Delta formatting: `+n` / `−n` (U+2212 minus) | `Delta`, common.tsx:156 | E | Keep | Typographic minus is used in some places and ASCII `-` in others — see cross-site patterns. |
| CM-09 | `Your roster has {n} players, but your current limit is {m}. If your roster is correct, update your league settings. Otherwise, drop players or move eligible players to IR.` | roster.ts:45 (`describeIssue`) | U | Keep | Actionable; three sentences but each does work. "league settings" lower-case vs `League Settings` button. |
| CM-10 | `{n} players on IR; the league allows {m}.` | roster.ts:47 | E | Keep | Compare with trade version CM-13. |
| CM-11 | `A rostered player ({playerId}) is missing from the current player data.` | roster.ts:49 | E | Rewrite | Shows a raw internal id (e.g. `espn-123`). Proposal: `A player on your roster couldn’t be found in the current player data.` (name when known). |
| CM-12 | `{name} has no eligible positions.` | roster.ts:51 | E | Keep | |
| CM-13 | `With this trade your roster would have {n} players (limit {m}).` / `With this trade {n} players would be on IR (limit {m}).` | roster.ts:74-77 (`describeTradeIssue`, Trade Lab) | E | Keep | |
| CM-14 | `Only a player with an Out, NHL injured reserve or Suspended designation can move to IR.` (`IR_INELIGIBLE_HINT`) | Disabled-button tooltip in Lineup, Roster, Player Card; injury.ts:88 | U | Keep | Reused consistently; tooltip-only so invisible on touch where the button is just disabled. |

## 2. Games Optimizer: Lineup (Lineup.tsx)

File: `src/ui/Lineup.tsx`. Smoke-test blast radius: the headline regex `of \d+ scheduled games fit your lineup` (smoke-test.mjs:824, 843), the buttons `Team Schedule`, `Set Lineup`, `Move to IR`/`Move off IR`, the sheet text `games fit your lineup` (1325) and `What changed` (1330).

### 2.1 Empty states and period summary

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| LN-01 | `Add your roster to see how many games fit your lineup` + button `Add Players` | Empty state (no roster), Lineup.tsx:100-102 | E | Keep | Clear next step. |
| LN-02 | `Complete your league settings to see how many games fit your lineup` + button `League Settings` | Empty state (incomplete league), Lineup.tsx:111-113 | E | Rewrite | "league settings" lower-case while the button and tab say `League Settings`. Proposal: `Complete League Settings to see how many games fit your lineup`. |
| LN-03 | `Team Schedule` / `Set Lineup` (group aria-label `View: Team Schedule or Set Lineup`) | View switcher, Lineup.tsx:120-125 | E | Keep | Asserted by smoke-test. Terminology: the sibling tab is `Schedules`, the other area `Teams`; see cross-site patterns. |
| LN-04 | `{n} of {m}` + ` scheduled games fit your lineup` | Page heading (h2), Lineup.tsx:268-271 | E | Keep | **Asserted by smoke-test (lines 824, 843)**; also `aria-label` text on tiles. Slightly redundant "scheduled" but protected. |
| LN-05 | `Skaters {a}/{b} · Goalies {c}/{d}` | Under heading, Lineup.tsx:275 | E | Keep | |
| LN-06 | `Part of your saved lineup can’t be used on {n} day(s): {dates}` | Warning badge/button, Lineup.tsx:283 | E | Keep | Clickable; takes the user to the first affected day (not stated). |
| LN-07 | `Reset {period name} to Optimal` | Button in your-changes bar, Lineup.tsx:292 | U | Keep | |
| LN-08 | `confirm('Revert lineup changes?')` | Browser confirm after LN-07, Lineup.tsx:289 | E | Rewrite | Says "Revert" while the button says "Reset … to Optimal", and does not say how many days. Proposal: `Reset {n} changed day(s) in {period} to the optimal lineup? Your saved changes for those days will be lost.` |
| LN-09 | `{Mon} {Mon d}: {n} of {m} games fit your lineup` / `no games` + `, {n} open spot(s)` / `, no room for {n} game(s)` + `, your changes` | Calendar tile aria-label AND native title, Lineup.tsx:302-304 | U | Keep | `title` duplicates the aria-label (a hover tooltip repeating the day-tile digits). |
| LN-10 | Summary-card label: `{period}: {n} of {m} games fit your lineup` | Aria-label on period summary cards, Lineup.tsx:202 | E | Keep | |

### 2.2 Daily lineup (Set Lineup view)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| LN-11 | `Lineup for {Mon} {Mon d}` + ` · {n} of {m} games fit` | Daily panel heading, Lineup.tsx:409-412 | E | Keep | Same fact as the period headline but per day; fine. |
| LN-12 | Badge `Your Changes` / `Optimized` | Daily head, Lineup.tsx:415 | E | Keep | Matchup Planner overrides via `team.labels`. |
| LN-13 | `Some of your saved choices for this day can’t be used: {issues} The app is ignoring them and has not deleted your saved lineup. To clear this message, choose {reset}.` | Notice, Lineup.tsx:418 | E | Keep | |
| LN-14 | `This day keeps your saved lineup; starring or unstarring players won’t change it. Choose Reset Day to Optimal to follow current stars.` | Under the badge when the day is manual, Lineup.tsx:421 | U | Rewrite | Long; and "starring/stars" vs the tooltip word "Preferred" (CM-06). Proposal: `This day keeps your saved lineup, so starring players won’t change it. Reset Day to Optimal to follow your stars again.` |
| LN-15 | `Reset Day to Optimal` | Button, Lineup.tsx:423 | E | Keep | |
| LN-16 | `Open spots` (h3) · `{name} {matchup}` · ` · fits at {seat}` · button `Add` (aria `Add {name} at {seat}`) | Open spots list, Lineup.tsx:429-441 | E | Keep | |
| LN-17 | `Empty · tap to fill` (aria `Empty {seat} slot: choose a bench player`) | Empty starter slot with candidates, Lineup.tsx:453-456 | E | Keep | "tap" used here; `Click` in CM-06 — be consistent. |
| LN-18 | `Empty · no eligible player on your roster` | Empty slot, no candidates, Lineup.tsx:463 | E | Keep | Matchup Planner swaps `your` for the team label. |
| LN-19 | `Bench` (h3) · `Everyone is in the lineup.` | Bench list, Lineup.tsx:470-472 | E | Keep | |
| LN-20 | `IR` (h3) | Lineup.tsx:476 | E | Keep | |
| LN-21 | `No room · ` (prefix) | Benched game that does not fit, Lineup.tsx:396 | E | Keep | |
| LN-22 | `No game` / `vs {TEAM}` / `@ {TEAM}` | Row game text, Lineup.tsx:329-331 | E | Keep | |
| LN-23 | `NHL games this day ({n})` (disclosure) · `No NHL games.` · tooltip `{Away team} at {Home team}` | Games Optimizer only, Lineup.tsx:485-492 | U | Rewrite (low) | `NHL games on this day ({n})`. |
| LN-24 | Row aria-label: `{name}, {seat}, {matchup}, fits your lineup / , no room: details and replacements` | Lineup.tsx:387 | U | Keep | aria-only. |

### 2.3 Player sheet (replacement / IR / fill)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| LN-25 | Toasts `Lineup saved.` and `That change couldn’t be saved.` | After any lineup change, Lineup.tsx:343, 346 | E | Keep | The sheet closes on success, so the toast is the only confirmation. |
| LN-26 | `Start {in} at {seat} instead of {out} on {date}?` · `Gain: {name} {matchup}` / `{name} has no game` · `Give up: {name} {matchup}` / `{name} has no game` · `Only this day changes.` · `Confirm` · `Cancel` | Replacement confirmation, Lineup.tsx:599-620 | E | Keep | `Only this day changes.` is a useful instruction, not clutter. |
| LN-27 | `{name} will leave your lineup on every day and use an IR slot. Days you haven’t changed are re-optimized; on days you changed, only {name}’s spot is refilled.` | Move-to-IR confirm, Lineup.tsx:630 | U | Keep | Dense but it explains a non-obvious side effect. Could drop "and use an IR slot". |
| LN-28 | `{name} returns to your active roster. Days you haven’t changed are re-optimized to include them where they fit; days you changed keep your lineup.` + ` Your active roster will have {n} players; your limit is {m}.` | Move-off-IR confirm, Lineup.tsx:634-635 | U | Keep | Overflow sentence is essential feedback. |
| LN-29 | `{period}: {before} → {after} games fit your lineup.` | Confirm step, Lineup.tsx:639 | E | Keep | Smoke-test asserts `games fit your lineup` (1325). |
| LN-30 | `No lineup changes in {period}.` | ChangeList empty, Lineup.tsx:641, 667 | E | Keep | |
| LN-31 | Toast `{name} moved to IR.` / `{name} moved off IR.` | After confirming IR change, Lineup.tsx:648 | R | Remove | Duplicates the in-sheet "done" sentence shown at the same moment (LN-32). Keep one; the sheet is the better one. |
| LN-32 | `{name} moved to IR. {period}: {a} → {b} games fit your lineup.` · `What changed` · `Done` | Done step, Lineup.tsx:664-670 | E | Keep | Smoke-test waits for `What changed` (1330). Sentence repeats the confirm-step numbers (LN-29) but is the result confirmation. |
| LN-33 | `Move to {seat}` + ` · swap with {name}` | Option button, Lineup.tsx:693-694 | E | Keep | |
| LN-34 | `Replace with {name}` / `Gain {matchup} · Give up {matchup}` / `no game given up` / `(+1 game)` `(−1 game)` | Option button, Lineup.tsx:705-715 | E | Keep | |
| LN-35 | `Move to Bench` / `Give up {matchup} (−1 game)` / `no game given up` | Lineup.tsx:722-729 | E | Keep | |
| LN-36 | `Add at {seat}` + ` · {name} (no game) goes to the bench` | Lineup.tsx:738-739 | E | Keep | |
| LN-37 | `Start instead of {name} at {seat}` + `Gain … · Give up …` | Lineup.tsx:749-752 | E | Keep | Verb variety: Start / Add / Put in / Move to / Replace — see patterns. |
| LN-38 | `Put in at {seat} instead of {name}` / `Put in at {seat}` + ` · {name} (no game) goes to the bench` / ` · empty slot, adds no game` | Lineup.tsx:765-775 | E | Rewrite (low) | `Put in` is the only phrasing of this verb; use `Start at {seat}` like LN-37 for consistency. |
| LN-39 | `Move off IR` · `Move to IR` + ` · your IR slots are full ({n} of {m})` | IR actions, Lineup.tsx:784, 794-795 | E | Keep | Asserted by smoke-test (`/^Move to IR/`). |
| LN-40 | `{name} is out of the default lineup because of an injury status (change it on the Player Card). You can still choose a spot above.` | Lineup.tsx:801 | U | Keep | |
| LN-41 | `No lineup slot in your league accepts {C/W}.` | Lineup.tsx:803 | E | Keep | |
| LN-42 | `Open {Mon d} in Set Lineup` | Schedule-view sheet button, Lineup.tsx:806 | U | Keep | |
| LN-43 | Fill sheet: `Fill the {seat} slot · {date}` · `This slot is now filled by {name}.` · `No bench player on your roster can play {seat}.` · `Adds a game (+1)` · `No game: fills the slot only` | FillSheet, Lineup.tsx:832-855 | E | Keep | |
| LN-44 | `Close` (aria) · sheet labels `{name}: details and replacements`, `Fill the {seat} slot` | Lineup.tsx:520, 813, 832 | E | Keep | aria only. |

## 3. Games Optimizer: Schedules (team schedules), Grid, Team Schedule grid

Files: `src/ui/Rankings.tsx` (Schedules and Grid tabs; despite the name it is not Player Rankings), `src/ui/Schedule.tsx` (the roster × date grid inside Lineup > Team Schedule), `src/ui/StickyHead.tsx` (no user-visible text). Smoke-test blast radius: `Light-Night Games` header (smoke-test.mjs:3884), the Grid legend `You have players on this team` (653), `.data-status`, tab names.

### 3.1 Schedules tab (Rankings.tsx: `TeamRankings`, `GamesPerNight`)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SC-01 | `Games per Night` (h2) | Rankings.tsx:264 | E | Keep | |
| SC-02 | Legend `Light night: 8 or fewer games ({n} in range)` | Rankings.tsx:268 | U | Keep | Defines "light night"; the "8" is hard-coded text while `isLightNight` depends on team count — keep in sync. |
| SC-03 | Tooltip `{Weekday} {Mon d} · {n} game(s)` | Bar hover, Rankings.tsx:280 | E | Keep | |
| SC-04 | Bar aria-label `{Weekday} {Mon d}: {n} games. Show matchups.` | Rankings.tsx:289 | E | Keep | `games` not singularised here (tooltip does) — "1 games". Minor; aria only. |
| SC-05 | Night detail: `{Weekday} {Mon d} · {n} game(s)` + chips `{AWAY} @ {HOME}` · `No NHL games.` | Under chart, Rankings.tsx:307-315 | E | Keep | |
| SC-06 | `NHL Team Schedules` (h2) | Rankings.tsx:142 | E | Keep | Page is the `Schedules` tab; the tab names do not match the headings (`Schedules` / `NHL Team Schedules` / `Schedule Grid` for Grid tab / `Team Schedule` for Lineup view). Unify. |
| SC-07 | Column heads: `#`, `Team`, `Games` (or round names + `Total`), `Light-Night Games`, `Full Playoffs`, `Your Players` | Table head, Rankings.tsx:149-156 | E | Keep | `Light-Night Games` asserted by smoke-test. |
| SC-08 | Header tooltip: `{title}. Click to sort; click again to reverse.` (title examples below) | Every sortable `<th>`, Rankings.tsx:119 | U | Rewrite | Repeated on 6+ headers; "Click" on a touch UI; tooltip-only. Proposal: `Sort by {label}` (the `aria-sort` already carries direction). |
| SC-09 | Column title `Team name` | Rankings.tsx:150 | C | Remove | States the obvious. |
| SC-10 | Column title `{d} – {d}` for round columns; `All games in {period}` for `Total`; `Games in {period} ({range})` for `Games` | Rankings.tsx:82-85 | U | Keep | |
| SC-11 | `All rounds combined, for context. Not limited to the selected range.` | Full Playoffs column title, Rankings.tsx:88 | U | Keep | Explains why a column ignores the selected range. |
| SC-12 | `Games on nights with 8 or fewer NHL games, in {period}. Those games compete with fewer of your other players for lineup spots` | Light-Night Games tooltip, Rankings.tsx:154 | U | Rewrite | Missing final period (the sort sentence is appended with ". Click"); "compete with fewer of your other players" is hard to parse. Proposal: `Games on nights with 8 or fewer NHL games in {period}. On those nights fewer of your other players are playing, so a game is more likely to fit your lineup.` |
| SC-13 | `Players on your roster from this team. Click a count to see them` | Your Players tooltip, Rankings.tsx:156 | U | Keep | Missing final period. |
| SC-14 | `Show {TEAM} game dates` / `Hide {TEAM} game dates` | Chevron aria-label, Rankings.tsx:179 | E | Keep | |
| SC-15 | `+ Add your roster` | Roster pill, Rankings.tsx:226 | U | Keep | Shown while the roster is empty; the Lineup empty state says `Add Players` / `Add your roster …` — wording differs (`Add your roster`, `Add Players`). |
| SC-16 | `None of your players` (tooltip on `–`) | MinePill, Rankings.tsx:349 | C | Remove | A dash cell with a hover tooltip; row context already says it. |
| SC-17 | `{n} of your players on {TEAM}` (aria) | Rankings.tsx:357 | E | Keep | |
| SC-18 | Expanded row: `No games in {period}.` · chips `{Weekday} {Mon d} · vs/@ {TEAM}` (title `Light night`) | TeamGames, Rankings.tsx:329-337 | E | Keep | |
| SC-19 | Your-players line `{Name} ({C, LW}[ [IR]])` · aria `Your players on {TEAM}` | TeamPlayers, Rankings.tsx:371-377 | E | Keep | `[IR]` in brackets vs the `IR` badge elsewhere. |

### 3.2 Grid tab (Rankings.tsx: `ScheduleGrid`)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| GR-01 | `Schedule Grid` (h2) + `{period}, {Mon d} – {Mon d}` | Rankings.tsx:416-419 | E | Keep | Range repeats the period bar directly above (the period bar already shows the range). |
| GR-02 | Legend `You have players on this team` (blue dot) | Rankings.tsx:425 | E | Keep | Smoke-test asserts it is absent with an empty roster (653). |
| GR-03 | `NHL Games` (row head, title `NHL games scheduled league-wide on each date`) | Rankings.tsx:437 | U | Keep | |
| GR-04 | Date-header tooltips `{Weekday} {Mon d} · {n} NHL games` (twice: count row and date row) | Rankings.tsx:440, 453 | C | Remove (one of the two) | Same tooltip on adjacent header cells; also not singularised (`1 NHL games`). |
| GR-05 | `Team`, `Your Players`, `Games` | Column heads, Rankings.tsx:448, 460-461 | E | Keep | Grid sort heads have no tooltip (unlike SC-08) — consistent either way. |
| GR-06 | Team cell tooltip `{Team name}`; dot tooltip `You have players on this team` | Rankings.tsx:470-471 | U | Keep | |
| GR-07 | Cell tooltips `{Mon d}: vs/at {TEAM}` / `{Mon d}: no game` | Rankings.tsx:479 | U | Keep | |

### 3.3 Team Schedule grid in Lineup (Schedule.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| TS-01 | Legend `In lineup` · `Not in lineup` · `@ away game` | Corner cell, Schedule.tsx:75-80 | U | Keep | |
| TS-02 | Group labels `Skaters`, `Goalies`, `IR` + count | Schedule.tsx:42-44 | E | Keep | |
| TS-03 | Date header tooltip `{Weekday} {Mon d}: {n} of {m} games fit your lineup` | Schedule.tsx:89 | U | Keep | |
| TS-04 | Cell aria `{name}, {date}, vs/at {TEAM}: in your lineup / not in your lineup` | Schedule.tsx:141 | E | Keep | |
| TS-05 | `Player` (sr-only) | Schedule.tsx:72 | E | Keep | |

## 4. Teams › My Team: roster entry, import, IR and guided Add

Files: `src/ui/Roster.tsx` (also used by Matchup Planner working rosters and Opponent Teams, with `team.labels.owner` replacing `your`), `GuidedAdd.tsx`, `PendingAdds.tsx`, `ActionConfirm.tsx`, `CardActions.tsx`, `InjuryEditor.tsx`, and message strings in `src/domain/{cardActions,guidedAdd,irSwap,pendingAdds,rosterTransactions}.ts`.

Smoke-test blast radius (smoke-test.mjs): tabs `Search Players|Upload Image|Paste Roster` (722), `Choose Screenshots` (726), exact line `Screenshots are read on your device and never uploaded.` (728), aria-labels `Search players` (723), `Paste player names` (1687), `Collapse player tools` (750), buttons `Add Players`, `Clear Roster`, `View Lineup`, heading `Roster` (3719), Clear Roster dialog text `Remove all {n} players from your roster? This can’t be undone. Your league settings are kept.` + buttons `Cancel|Remove all` + toast `Roster cleared` (3638-3676), `Update Roster` (2388), `already on your roster` (2710).

### 4.1 Roster page (Roster.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| RO-01 | `Roster` (h2) | Roster panel head, Roster.tsx:162 | E | Keep | Asserted (3719). The tab is `My Team`, so the page reads `My Team` tab → `Roster` panel (under a team-name header, see TM-01). |
| RO-02 | `Add Players` (button that reopens the entry tools) | Roster.tsx:168 | E | Keep | Asserted. Note the same label `Add Players` is the submit on Paste (RO-07) and Upload Image (RO-10) and the Lineup empty-state button (LN-01): four different meanings. |
| RO-03 | `Sync from My Team` | Matchup Planner working rosters only, Roster.tsx:171 | U | Keep | Out of Games Optimizer; see MP section for the toasts. |
| RO-04 | `Clear Roster` | Roster.tsx:704 | E | Keep | Asserted. |
| RO-05 | `View Lineup →` | Roster.tsx:177 | E | Keep | Asserted (`/View Lineup/`). |
| RO-06 | Entry tabs `Search Players` · `Upload Image` · `Paste Roster` (group aria-label `Add players`) · aria-label `Collapse player tools` | Roster.tsx:44-46, 187, 201 | E | Keep | All asserted. |
| RO-07 | Search placeholder `Add a player by name…` | Roster.tsx:210 | U | Keep | |
| RO-08 | `Paste {your} roster page - player names detected automatically` | Paste hint, Roster.tsx:278 | U | Rewrite | A spaced hyphen as a dash; reads awkwardly. Proposal: `Paste {your} roster page. Player names are detected automatically.` (not asserted: only the aria-label `Paste player names` is). |
| RO-09 | Textarea placeholder `Connor McDavid / Quinn Hughes, VAN / Igor Shesterkin / …` (three lines) | Roster.tsx:283 | U | Keep | Shows the accepted formats. |
| RO-10 | `Add Players` (Paste submit) and `Reading {n} screenshot(s)…` / `Add Players` (Upload submit) | Roster.tsx:295, 381 | E | Keep | |
| RO-11 | `Choose Screenshots` / `Add More Screenshots` · tooltip `Screenshots are read on your device and never uploaded` | Roster.tsx:370-371 | E / R | Keep button; Remove tooltip | The tooltip duplicates the visible line directly below (RO-12) — added 2026-11-30 so touch users could see it; the tooltip is now redundant. |
| RO-12 | `Screenshots are read on your device and never uploaded.` | Roster.tsx:386 | E | Keep | Asserted exactly (728). Privacy statement. |
| RO-13 | Per-image status `Reading…` / `Couldn’t read this image` / `Ready` · remove button title `Remove` (aria `Remove {file}`) | Roster.tsx:360-362 | E | Keep | |
| RO-14 | Import summary heading, joined with ` · `: `{n} added` · `{n} already on {your} roster` · `{n} waiting for roster room` · `{n} need(s) a look` · fallback `No players found` | `ImportReview` h2, Roster.tsx:413-418, 446 | E | Rewrite (low) | `need a look` is informal and unspecific: `{n} to review`. `No players found` followed by a `Done` button is fine. |
| RO-15 | Buttons `Skip` · `Add {n} Player(s)` · `Done` | Roster.tsx:449-458 | E | Keep | `Add 0 Players` is disabled; fine. |
| RO-16 | `Which one?` / `Did you mean` / ` (on roster)` / `Add as New Player…` | Review rows, Roster.tsx:474-485 | E | Rewrite (low) | `Did you mean` has no question mark while `Which one?` does: `Did you mean?`. |
| RO-17 | `{n} name(s) not recognized · {n} line(s) of other text ignored` (disclosure) | Roster.tsx:499-500 | U | Rewrite | When all unrecognized but 0 ignored it prints `0 lines of other text ignored`. Hide the clause when it is 0. |
| RO-18 | Custom player form: `Name`, `NHL Team`, `Choose…`, `Eligible Positions`, `Create` | Roster.tsx:532-556 | E | Keep | |
| RO-19 | `Roster doesn’t fit your league settings` + issue list (role="alert") | Roster.tsx:248 | E | Keep | Same notice as `RosterMismatchNotice` (CM-07); duplicated markup, identical wording. Updated 2026-12-22: per-player data issues only; limits use RO-19a. |
| RO-19a | `Roster is over the limit. Drop or move a player to IR.` · `Too many players are on IR. Activate a player from IR.` (role="alert") | Roster.tsx `RosterTable` | E | Keep | Owner wording 2026-12-22, asserted. |
| RO-20 | `No Players Yet` + `Search above, or paste {your} whole roster from {your league site / the league site}.` | Empty roster, Roster.tsx:262-263 | U | Rewrite | Mentions only search and paste; the page also offers Upload Image. Proposal: `Search above, paste your roster, or upload a screenshot from your league site.` ("whole" and the title-cased `No Players Yet` also unnecessary: `No players yet`.) |
| RO-21 | `Missing from Player Data` badge + the raw id (e.g. `espn-12345`) + aria `Remove` | Roster row for an unknown player, Roster.tsx:632-633 | E | Rewrite | Raw internal id is not meaningful to users. Proposal: `Player not found in current data` and drop the raw id from view (keep as tooltip). |
| RO-22 | `IR is full. Select a player to activate from IR.` + `Cancel` | IR swap banner (role="status"), irSwap.ts:11, Roster.tsx:645-646 | E | Keep | |
| RO-23 | Row action buttons `Drop`, `Move to IR` (phones show `IR`; full name stays in the aria-label/title), `Activate` | Roster.tsx:603-608 | E | Keep | |
| RO-24 | `★ Starred players get priority in automatically optimized lineups. Manual lineup changes take precedence. IR players don’t count toward the roster limit.` | Footer of the roster list, Roster.tsx:684 | U | Rewrite | Terminology: "Starred … priority" vs `Preferred … lineup spots first` (CM-06) and "stars" (LN-14). Proposal: `★ Preferred players get lineup spots first. Manual lineup changes take precedence. IR players don’t count toward the roster limit.` |
| RO-25 | Toast `Added {n} player(s)` / `Added {name}` | Roster.tsx:103, 120, 434 | E | Keep | |
| RO-26 | Toast `Roster is full. {n} player(s) not added yet: free roster spots to add this player/them.` | Roster.tsx:104 | E | Rewrite | `free roster spots` is clipped phrasing: `Roster is full. {n} player(s) not added yet. Free up spots to add them.` |
| RO-27 | Toasts `{name} is already on {your} roster` · `{name} is already on {other team name}` · `{name} could not be added` · the planner's first error · `That change is not allowed` | Roster.tsx:108, 112, 118, 436, 595, 614 | E | Keep | Passive `could not` vs contractions elsewhere (`couldn’t`): see patterns. `That change is not allowed` is a generic fallback that gives no reason. |
| RO-28 | Toast `Activated {a}. {b} moved to IR.` (IR swap) | Roster.tsx:597 | E | Keep | |
| RO-29 | Toast `Roster cleared` | Roster.tsx:718 | E | Keep | Asserted. |
| RO-30 | Clear Roster dialog: title `Clear Roster` · `Remove all {n} players from {your} roster? This can’t be undone. Your league settings are kept.` · `Cancel` · `Remove all` | Roster.tsx:728, 767-777 | E | Keep | **Asserted verbatim** (smoke-test 3638-3639) and `clearRosterDialog.test.tsx`. Minor: `Remove all 1 players` (no singular); changing it means editing the smoke test. |

### 4.2 Pending adds (roster upload that does not fit) — PendingAdds.tsx, pendingAdds.ts

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| PA-01 | `Your upload has {n} player(s) more than fit` | Panel heading, PendingAdds.tsx:79 | E | Rewrite | Clumsy. Proposal: `{n} player(s) from your upload didn’t fit`. |
| PA-02 | `Confirm Roster` / `Cancel` | PendingAdds.tsx:82-86 | E | Rewrite (low) | The same step is `Update Roster` → `Confirm` in GuidedAdd (GA-01). Pick one name for "commit these roster changes". |
| PA-03 | `Don’t add the {n player(s)} that didn’t fit? Players already added stay on the roster.` + `Don’t Add` / `Keep` | Cancel confirmation (role="alertdialog"), PendingAdds.tsx:91-94 | E | Rewrite (low) | `Keep` is ambiguous (keep what?). Proposal: `Don’t Add` / `Go Back`. |
| PA-04 | Status line: `There is room for this player/these players now.` · `Ready: {n roster spot(s)} will be freed.` · `Roster is full. Move {n player(s)} to IR to fit your upload.` | role="status", PendingAdds.tsx:70-74 | E | Keep | |
| PA-05 | `Move to IR` (group title) + `IR has no limit` / `IR: {a} of {b} used, {c} open` / `, full` · row ` · {injury status}` · button `Move to IR` (aria `Move to IR {name}`) · title `No IR slot left` | PendingAdds.tsx:67, 103-128 | U | Keep | aria order `Move to IR {name}` reads oddly; prefer `Move {name} to IR` (matches ActionConfirm). |
| PA-06 | Toast `Import complete: added {A and B}. Moved {X} to IR. Dropped {Y}.` | pendingAdds.ts:106 | E | Keep | |
| PA-07 | Region labels `Make room for your roster upload`, `Cancel the roster upload` | aria | E | Keep | |

### 4.3 Guided Add (GuidedAdd.tsx, guidedAdd.ts, irSwap.ts)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| GA-01 | Title `Adding {name}` / `Activating {name}` · buttons `Update Roster`, `Cancel` | GuidedAdd.tsx:74-77 | E | Keep | `Update Roster` asserted in smoke-test 2388. |
| GA-02 | `Roster is full. Drop or move a player to IR.` | role="status", irSwap.ts:12, GuidedAdd.tsx:80 | E | Keep | |
| GA-03 | Row buttons `Drop`, `Move to IR` (disabled tooltip: IR_INELIGIBLE_HINT) | GuidedAdd.tsx:105 | E | Keep | |
| GA-04 | Confirm screen: `Make these changes to {team}?` + lines `Add {name}` / `Activate {name}` / `Drop {name}` / `Move {name} to IR` · `Confirm` · `Back` · `Cancel` | guidedAdd.ts:47-50, GuidedAdd.tsx:54-64 | E | Keep | |
| GA-05 | `This combination is no longer allowed. Go back and choose again.` | role="alert", GuidedAdd.tsx:58 | E | Keep | |
| GA-06 | `Your roster changed. Please confirm again.` | role="status", GuidedAdd.tsx:60 and ActionConfirm.tsx:36 | E | Keep | Same wording in both, good. |
| GA-07 | Toast `Added {name}` / `Activated {name}` | GuidedAdd.tsx:42 | E | Keep | |

### 4.4 Roster actions: confirmation and planner messages (ActionConfirm.tsx, CardActions.tsx, cardActions.ts, rosterTransactions.ts)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| AC-01 | `Add {name} to {team}?` · `Drop {name} from {team}?` · `Move {name} to IR on {team}?` · `Activate {name} on {team}?` + `Confirm` / `Cancel` | cardActions.ts:46-51; ActionConfirm.tsx:33-53 | E | Keep | `{team}` is the saved team name, else `Your Team`. |
| AC-02 | Toasts `Added {name}` · `Dropped {name}` · `Moved to IR: {name}` · `Activated {name}` | `DONE_VERB`, cardActions.ts:57 | E | Rewrite (low) | `Moved to IR: {name}` has a different grammar from the other three and from the Lineup toast `{name} moved to IR.` (LN-31). Proposal: `{name} moved to IR`. |
| AC-03 | `This change is not allowed.` (fallback when the planner gave no message) | cardActions.ts:68 | E | Keep | |
| AC-04 | Planner messages shown in role="alert": `Nothing to change.` · `The date is not valid.` · `That player is not in the player data.` · `A player can have only one operation in a transaction.` · `That player is already on the roster on that date.` · `Only an active player can move to IR.` · `Only a player on IR can be activated.` · `That player is not on the roster on that date.` · `That transaction no longer exists.` · `That operation no longer exists.` · `That change has no stored event and cannot be edited.` | rosterTransactions.ts:223-291 | E | Rewrite (low) | Most are developer-facing and rarely reachable from the UI; `transaction`, `operation`, `stored event` are internal terms. `on that date` appears on a page with no date picker. Keep functional behaviour, simplify wording if any are reachable. |
| AC-05 | `The active roster would have {n} players on {YYYY-MM-DD}; the limit is {m}.` and `IR would have {n} players on {YYYY-MM-DD}; the limit is {m}.` | rosterTransactions.ts:367-368 | E | Rewrite | Prints a raw ISO date (every other surface uses `Mon d`). Proposal: `Your active roster would have {n} players on {Mon d}; the limit is {m}.` |
| AC-06 | `{name} can't move to IR: only a player with an Out, NHL injured reserve or Suspended designation can.` | rosterTransactions.ts:523 | E | Rewrite | Straight apostrophe (`can't`) while the app uses `’`; duplicates the tooltip `IR_INELIGIBLE_HINT` (CM-14) with different wording. Use one string. |
| AC-07 | Group aria `Change My Team`; regions `Confirm: {action} {name}`, `Confirm roster changes`, `Make room on {your} roster` | CardActions.tsx:42; ActionConfirm.tsx:32; GuidedAdd.tsx:50, 72 | E | Keep | aria only. |

### 4.5 Injury editor (InjuryEditor.tsx, injury.ts)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| IE-01 | Chip `Healthy` / injury badge · title `Injury status` · aria `Injury status: {label}` | InjuryEditor.tsx:48-52 | E | Keep | |
| IE-02 | Menu: `Healthy`, `Day-to-day`, `Out`, `NHL injured reserve`, `Suspended`, `Reset` (shown only while a manual status is set) | InjuryEditor.tsx:59-64; injury.ts:20-25 | E | Keep | `Reset` does not say it returns to the ESPN status; the source comment says "No text says where a status came from" (owner decision 2026-12-16), so this is deliberate. |

## 5. Player Card (PlayerCard.tsx, playerCard.ts, cardOwnership.ts, positionRank.ts)

The Player Card is opened from player names on most pages; its copy is shared everywhere.

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| PC-01 | `{player name}` (h2), team, positions, `[IR]` | PlayerCard.tsx:236-241 | E | Keep | |
| PC-02 | `ROST {n.n}%` (title `Percent of ESPN leagues that roster this player`) · `GP {n}` (title `Games played this season`) | PlayerCard.tsx:244-248 | U | Keep | Abbreviations explained only by tooltip (invisible on touch). `ROST` could be `Rostered`. |
| PC-03 | `POS RK` (title: `Position rank by the season Player Rater (your League Settings categories): C 12 of 90 · …` or `No position rank yet`) | PlayerCard.tsx:258-259; positionRank.ts:104 | U | Keep | Tooltip-only definition. |
| PC-04 | Metric tiles `PR7`, `PR15`, `PR30`, `Season PR` (titles `Player Rater, last 7 days (your League Settings categories)` …) | PlayerCard.tsx:226-229 | U | Keep | Titles are tooltip-only: "PR" is never expanded visibly on touch devices. Consider showing `Player Rater` once as a section label. |
| PC-05 | `…` (placeholder while the rater loads) · `—` (no value) · `n/a` (not available) · `Did not play` tooltip · `Not available` tooltip | PlayerCard.tsx:224, 248, 334, 352; playerCard.ts:15-16 | E | Keep | Three empty-value symbols in one card (`—`, `n/a`, `…`) with different meanings; the meanings are tooltip-only. |
| PC-06 | Chips: `Opponent’s team` (title `This card is for the opponent’s team in the Matchup Planner`) · `{Team name}` / `On roster` / `IR` / `Not on roster` · `{Opponent Team name}` (title `One of your Opponent Teams`) · `Add scheduled {Mon d}` / `Drop scheduled …` / `IR scheduled …` / `Activation scheduled …` | PlayerCard.tsx:274-277; cardOwnership.ts:73-78 | E | Keep | |
| PC-07 | Action buttons `Add`, `Drop`, `Move to IR`, `Activate`, `Trade` (group aria `Change My Team`, `{team} player`) | CardActions.tsx; PlayerCard.tsx:282-287 | E | Keep | |
| PC-08 | `Loading…` · `No game data for this player yet.` · `Game data couldn’t be loaded.` + `Try again` · `No categories are selected in League Settings.` | PlayerCard.tsx:301-311 | E | Keep | |
| PC-09 | Table: `Date`, `Opp`, category labels (tooltips = category names), `FULL SEASON`, team-change rows `OLD → NEW` (title `OLD to NEW`), `Game by game statistics` (aria) | PlayerCard.tsx:314-359 | E | Keep | `FULL SEASON` is upper-case; the other row/column heads are Title Case. Tooltips `Did not play` / `Not available` explain the dashes (tooltip-only). |

## 6. Teams: My Team header and Opponent Teams (Teams.tsx)

Smoke-test blast radius: heading `Opponent Teams`, button `Add Team`, absence of `Coming soon` (smoke-test.mjs:816); tabs `My Team` / `Opponent Teams`; `.teams-tabs`.

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| TM-01 | Label `Team name`, placeholder `My Team` | My Team header field, Teams.tsx:32, 58 | E | Rewrite | The placeholder is `My Team` but every place that uses the unset name falls back to `Your Team` (Player Card chip, `Add X to Your Team?`, guided-add title). Make them one default. |
| TM-02 | `Enter a team name.` · `A team named “{name}” already exists.` | Team-name validation (role="alert" on Add; toast on Rename), Teams.tsx:62 | E | Keep | |
| TM-03 | `Opponent Teams` (h2 / aria) · button `Add Team` (twice: list header and form submit) · placeholder `Team name` · aria `New team` · `Cancel` (title+aria) | Teams.tsx:185-225 | E | Keep | Asserted. |
| TM-04 | `Add the other teams in your league to keep their rosters here and research them in the Stats Normalizer.` | Empty state, Teams.tsx:246 | U | Keep | Good: says why the page exists. (Does not mention Trade Lab / Matchup Planner uses.) |
| TM-05 | `You can keep up to {n} Opponent Teams.` | When at the limit, Teams.tsx:245 | E | Keep | |
| TM-06 | List row aria `{name}, {n} player(s)`; count badge | Teams.tsx:234 | E | Keep | |
| TM-07 | `All Teams` (back) · aria `Rename Team` / `Delete Team` with titles `Rename {name}` / `Delete {name}` | Open-team header, Teams.tsx:153, 161, 164 | E | Keep | Mixed names: the list page is `Opponent Teams`, the back button says `All Teams`. Consider `← Opponent Teams`. |
| TM-08 | `Delete {name} and its {n players}? This can’t be undone.` + `Delete` / `Cancel` (role="alertdialog") | Teams.tsx:134-143 | E | Keep | |
| TM-09 | Toasts `Added {name}` · `Deleted {name}` | Teams.tsx:108, 124 | E | Keep | |
| TM-10 | Rename form: aria `Team name`, `Save`, `Cancel` | Teams.tsx:274-292 | E | Keep | |

## 7. Settings › League Settings (Settings.tsx, setupGaps.ts, league.ts, scoring.ts, eligibility.ts)

Smoke-test blast radius (smoke-test.mjs:770-815): group headings `Required` / `Optional`; exact note `Still needed: Roster Size, IR Slots, Daily Lineup Slots, Scoring Categories. Press save to confirm.`; review-note regex `default dates.*actual playoff weeks.*press Save to confirm`; buttons `Save League Settings`, `Discard changes`, `Restore Defaults`, `Save`; exact `Discard your unsaved league settings changes?`; tooltip regex `League Settings is incomplete: .*Roster Size.*IR Slots.*slot counts.*Scoring Categories`; element ids `#rs`, `#ir`.

### 7.1 Banner, Required group

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| ST-01 | `Still needed: {sections}. Press save to confirm.` (with `!` mark) | Top note (role="status"), Settings.tsx:118; setupGaps.ts:68 | E | Keep | **Asserted exactly.** Note the lower-case `save` here vs the button `Save League Settings` and `Press Save` elsewhere (ST-02, ST-24). Fix only together with the smoke-test line 781. |
| ST-02 | `Every field is filled in. Press Save to finish.` | Top note when nothing is missing but unsaved, Settings.tsx:125 | E | Keep | Capital `Save` here vs lower-case in ST-01. |
| ST-03 | `Required` / `Optional` (group h3) | Settings.tsx:128, 216 | E | Keep | Asserted. |
| ST-04 | `Roster Settings` (h3) · `Roster Size (excluding IR)` · `IR Slots (extra)` | Settings.tsx:129-137 | E | Keep | Field names are quoted by the tooltip/note (`Roster Size`, `IR Slots`). Validator wording `Roster size must be at least 1.` is sentence case (ST-07). |
| ST-05 | `Daily Lineup Slots` + `({n} active · {m} bench)` | Settings.tsx:141-143 | E | Keep | |
| ST-06 | Slot row: aria `Slot name`, `{label} count`, `Remove {label}`; buttons `Add Slot`, `Restore Defaults` | Settings.tsx:146-164 | E | Keep | The inputs have no visible labels (only aria); first-time users see a bare number box. Consider a one-line column hint (`Name · Count · Positions`). |
| ST-07 | Validation notice (joined with spaces): `Roster size must be at least 1.` `IR slots cannot be negative.` `Every lineup slot needs a name.` `Duplicate slot id {id}.` `{label}: count must be 0 or more.` `{label}: accepts no positions.` `{label}: unknown position.` `Active lineup slots exceed roster size.` `Add at least one active lineup slot.` | role-less `.notice.error`, Settings.tsx:169; league.ts:56-71 | E | Rewrite | Capitalisation differs from the labels the user sees (`Roster Size`, `IR Slots`). `Duplicate slot id {id}` shows an internal id (not reachable from the UI; keep as is). `accepts no positions` → `{label}: choose at least one position` (matches the gap text in setupGaps.ts, which already says that). |
| ST-08 | `Scoring Categories` + (when needed) `Review your categories, then press Save to confirm them.` / `Choose at least one skater category.` | Settings.tsx:174-181 | E | Keep | |
| ST-09 | Fieldsets `Skaters`, `Goalies`; labels from scoring.ts (e.g. `Power-play points`, `Special teams goals (PPG + SHG)`, `Faceoffs lost`) + ` (fewer is better)` | Settings.tsx:186-205; scoring.ts | E | Keep | |
| ST-10 | `Choose at least one skater category.` (error block) | Settings.tsx:58, 212 | R | Remove (one) | Duplicates the inline hint in ST-08 whenever the section is incomplete: the same sentence appears twice (heading hint and red notice). |

### 7.2 Optional group

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| ST-11 | `Adjust Player Position Eligibility` (collapsible; closed by default) | Settings.tsx:318 | E | Keep | No explanation of what it does before opening; heading is the whole description. Optionally add a one-line hint inside once open: `Change a player’s eligible positions to match your league’s rules.` |
| ST-12 | `Search for a player…` (aria `Search for a player`) · `No players match “{q}”` | Settings.tsx:331-339 | E | Keep | Same empty text as CM-04. |
| ST-13 | `{name}` + `{TEAM} · Default {C, LW}` · buttons `Reset` · list `Default {C, LW} → {C}` · aria `Players with customized eligibility` | Settings.tsx:298, 308, 356-359 | E | Keep | |
| ST-14 | `Reset Custom Player Health Statuses` (collapsible; closed by default) | New section heading, Settings.tsx:390 | E | Keep | Sentence form of the same action appears as the button (ST-17) and the toast (ST-19): three phrasings of one thing. |
| ST-15 | `No players have a custom health status, so there is nothing to reset.` / `{n} player has / players have a custom health status.` | Section body, first sentence, Settings.tsx:401 | E | Keep | Live count is useful. |
| ST-16 | `Resetting restores the statuses reported by NHL / ESPN data. It does not change rosters, IR assignments, lineups or league settings.` | Section body, second sentence, Settings.tsx:402 | U | Keep | Repeats the second half of the confirm text (ST-18). Keep here (it is the page-level explanation) and shorten the confirm. |
| ST-17 | Button `Reset All Custom Health Statuses` | Settings.tsx:406 | E | Rewrite | Third variation of the label: heading `Custom Player Health Statuses`, button `Custom Health Statuses` (no `Player`), toast `Custom health statuses` (sentence case). Proposal: button `Reset Custom Health Statuses`. |
| ST-18 | `confirm("Reset {n} custom health status(es)? Each player returns to the status reported by NHL / ESPN data. Rosters, IR assignments, lineups and league settings are not changed.")` | Native browser confirm, Settings.tsx:382 | R | Rewrite | Repeats ST-16 almost verbatim. Proposal: `Reset {n} custom health status(es) to the NHL / ESPN status?` The mechanism is a native `confirm()` — the app replaced the native dialog for Clear Roster because some desktop browsers suppress it (copy-only audit: noted for the owner, no recommendation to change function). |
| ST-19 | Toast `Custom health statuses reset` | Settings.tsx:384 | E | Keep | |
| ST-20 | `Fantasy Playoff Rounds` + badge `Review dates` | Settings.tsx:222-224 | E | Keep | |
| ST-21 | `These are default dates. Change them to match your league’s actual playoff weeks, then press Save to confirm.` | Review note (role="status"), Settings.tsx:228 | E | Keep | Asserted by regex. "Save" capitalised here; ST-01 is lower-case. |
| ST-22 | Period rows: aria `Round name`, `{name} start`, `{name} end`, `Remove {name}`; errors `Enter valid dates.` / `End date is before start date.` | Settings.tsx:233-239; league.ts:81-82 | E | Keep | |
| ST-23 | Buttons `Add Round` · `Restore 2027 Defaults` | Settings.tsx:250-253 | E | Rewrite (low) | The year is hard-coded in the label and in the default dates; the label becomes stale next season. `Restore Default Dates`. |

### 7.3 Save bar and dialogs

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| ST-24 | `Unsaved changes` / `Save to confirm your League Settings` (role="status") | Settings.tsx:260 | E | Keep | |
| ST-25 | `Discard changes` · `Save League Settings` | Settings.tsx:263-266 | E | Keep | Asserted. `Discard changes` is sentence case; neighbouring buttons are Title Case (`Restore Defaults`). |
| ST-26 | Toast `Settings saved` | Settings.tsx:88 | E | Keep | |
| ST-27 | `confirm("Discard your unsaved league settings changes?")` | Native confirm when leaving the page, Settings.tsx:40 | E | Keep | **Asserted exactly** (smoke-test 799). |
| ST-28 | Dialog title `No position slots entered` · message `No position-specific lineup slots have been entered. If your league uses only flex slots, you can continue. Otherwise, go back and enter the number of slots your league allows for each position.` · `Go back` / `Continue anyway` | `FlexOnlyDialog`, Settings.tsx:419-461 | E | Keep | Owner copy 2026-12-10. |

## 8. Matchup Planner

Files: `src/ui/Matchup.tsx` (stages, opponent choice, saved-team picker, availability, per-team lineup), `MatchupResults.tsx` (Matchup Projections), `matchupScope.ts` (team labels, Sync from My Team), `TradeImpact.tsx` + `goalieReference.tsx` (shared category table and notes; see also section 9). The Rosters stage reuses `Roster.tsx` (section 4) with `your` / `the opponent’s` as owner, and the Lineups stage reuses `Lineup.tsx` (section 2).

Smoke-test blast radius (smoke-test.mjs:2790-2955): buttons `Add New Opponent`, `Select Existing Opponent`, `Simulate Matchup`, `Matchup Projections`, stage list `Rosters|Lineups|Matchup Projections`, `New Matchup` in `.tl-top-head`, `Saved Opponent Team` label, heading `Matchup Projections`, text `Not projected` inside `#mp-breakdown` (2914), `Add Players`. Unit tests: `matchupBreakdown.test.tsx` asserts the NP sentence; `matchupResultsUx.test.tsx`, `matchupWorkingTeams.test.tsx`, `matchupNav.test.tsx` assert most labels below. The two removed Lineups descriptions (`Your lineup for each date in this matchup…`, `<Opponent>’s lineup for each date.`) are no longer in the source and are intentionally not listed.

### 8.1 Planner shell, Rosters, Lineups (Matchup.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| MP-01 | `League Settings is incomplete, so there are no lineup slots to plan with.` + button `Open League Settings` | Incomplete-league notice, Matchup.tsx:69-70 | E | Rewrite | Third wording of the same condition (Lineup: `Complete your league settings to see…`; Trade Lab: `Complete your league settings first`). Unify, e.g. `Complete League Settings to plan a matchup.` + `League Settings`. |
| MP-02 | Stage switch `Rosters` · `Lineups` · `Matchup Projections` (aria `Matchup stage`) | Matchup.tsx:30-34 | E | Keep | Asserted. |
| MP-03 | `Matchup Planner` (h2 on Rosters and Lineups) | Title row, Matchup.tsx:137 | R | Keep | Repeats the area button and the hidden `h1`, but the row hosts `New Matchup`, and smoke-test asserts the title-row layout (2859). |
| MP-04 | `New Matchup` | Button, Matchup.tsx:113 | E | Keep | Asserted. |
| MP-05 | `confirm("Start a new matchup? This clears both teams’ hypothetical changes and lineups and the saved results. My Team and your saved teams are not changed.")` | Native confirm, Matchup.tsx:93 | E | Rewrite (low) | "hypothetical changes" is jargon; proposal: `Start a new matchup? This clears both teams’ edits and lineups and the saved results. My Team and your saved teams are not changed.` |
| MP-06 | Toast `New matchup started.` | Matchup.tsx:100 | E | Keep | Toast punctuation differs: some end with a period (`Lineup saved.`, `Roster updated.`) and some do not (`Added …`, `Roster cleared`, `Synced from My Team`). |
| MP-07 | Switch `My Team` / `Opponent` (aria `Team`) | Matchup.tsx:130-131 | E | Keep | The same team is called `My Team` (switch), `Your team` (CTA line, empty state, Injured Players list), `You` (results row), `your` (roster owner). |
| MP-08 | Hint: `Add the opponent’s players to continue.` / `Your team {n} · {Opponent} {m} player(s)` / `Add your players on Rosters to simulate.` / `Set the lineups, then simulate.` ; pending: `Changes since the last simulation.` | CTA bar, Matchup.tsx:148, 181, 203 | U | Rewrite | `Your team 12 · Opponent 14 players` has a unit only on the second count. Proposal: `Your team: 12 players · {Opponent}: 14 players`. `Changes since the last simulation.` is shown on both stages and says nothing about what to do; the Results page says `Your inputs have changed since this simulation…` (MR-02): align wording. |
| MP-09 | Buttons `Set Lineups` · `Simulate Matchup` | CTA, Matchup.tsx:181, 154 | E | Keep | `Simulate Matchup` asserted. |
| MP-10 | `Enter a start and end date for your period above.` | Empty Custom period, Matchup.tsx:191 | E | Keep | Same text as SH-20. |
| MP-11 | `Add your players first` / `Add the opponent’s players first` + button `Rosters` | Lineups stage with an empty pool, Matchup.tsx:194-196 | E | Keep | |
| MP-12 | Opponent choice: `Add New Opponent` / `Select Existing Opponent` (aria `Choose an opponent`) | Matchup.tsx:213-214 | E | Keep | Asserted. |

### 8.2 Saved-team picker, availability, per-team lineup

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| MP-13 | `Save your league’s teams in Teams › Opponent Teams to start from one here.` | Matchup.tsx:231 | U | Keep | Uses `›` as a path separator, the only place in the UI. |
| MP-14 | Select aria `Saved Opponent Team` · placeholder `Start from a saved team…` · options `{name} (no players)` / `{name} ({n} player(s))` | Matchup.tsx:243-247 | E | Keep | `Saved Opponent Team` asserted (aria). |
| MP-15 | `confirm("Start from {team}? This replaces the opponent’s players and lineups in this matchup. {team} itself is not changed.")` | Native confirm, Matchup.tsx:237 | E | Keep | |
| MP-16 | `{team} has changed on Opponent Teams since it was loaded.` + button `Reload saved roster` · `Started from {name}, which is no longer a saved team. Its players stay in this matchup.` | Status line (role="status"), Matchup.tsx:256-265 | E | Keep | |
| MP-17 | `Injured Players` (h3) + `Out of the default lineup · this matchup only` · per row `{label} · treat as available` (aria `Injured players in this matchup`) | Scenario availability, Matchup.tsx:287-297 | U | Keep | The subtitle and the row label together explain the checkbox. The label `Your team` appears for the user's side. |
| MP-18 | `Add Player` (h3) + `To your roster` / `To {Opponent}’s roster` · placeholder `Find a player to add…` | TeamLineup, Matchup.tsx:322-327 | E | Keep | `Add Player` here, `Add Players` on Rosters, `Add` in Trade Lab (section 9): see patterns. |
| MP-19 | Toast `Added {name}` / planner error / `{name} could not be added` | Matchup.tsx:332-334 | E | Keep | |
| MP-20 | `Reset all lineups in this period` | Matchup.tsx:346 | E | Keep | Compare `Reset Day to Optimal` / `Reset {period} to Optimal` in Games Optimizer. |

### 8.3 Team labels (matchupScope.ts) — overrides for the Lineup editor

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| MP-21 | Badge for a hand-edited day: `Custom lineup` (My Team) / `Edited` (opponent); Games Optimizer says `Your Changes`. Badge for an untouched day: `Automatic` (Matchup) vs `Optimized` (Games Optimizer) | matchupScope.ts:181-182 vs Lineup.tsx:415 | E | Rewrite | Three words for one state. Align (`Your Changes` / `Optimized` everywhere, or `Custom lineup` / `Automatic` everywhere). |
| MP-22 | Note for My Team: `This day uses a saved lineup: yours from Games Optimizer, or one set here for this matchup. Changes made here apply to this matchup only, and starring players won’t change it.` | matchupScope.ts:181 | U | Rewrite | Long (two ideas). Proposal: `This day uses a saved lineup (from Games Optimizer or set here). Changes apply to this matchup only; starring players won’t change it.` |
| MP-23 | Note for the opponent: `This day uses a lineup you set for the opponent. It applies to this matchup only, and starring players won’t change it.` | matchupScope.ts:182 | U | Keep | |
| MP-24 | Reset button: `Reset to Games Optimizer` (My Team) / `Reset to automatic` (opponent) | matchupScope.ts:181-182 | E | Keep | `Reset … to Optimal` in Games Optimizer; `Reset to automatic` here (see MP-21). |

### 8.4 Sync from My Team (matchupScope.ts, Roster.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| MP-25 | Button `Sync from My Team` | Roster header on the Rosters stage, only when saved My Team differs from the copy, Roster.tsx:171 | E | Keep | |
| MP-26 | `confirm("Sync from My Team? This replaces this matchup’s working roster and the hypothetical changes you made here (roster edits and lineups) with your current saved My Team. Your saved My Team is not changed.")` | Native confirm, matchupScope.ts:49 | E | Rewrite (low) | "working roster" / "hypothetical changes" are internal terms; and the sentence names `My Team` three times. Proposal: `Sync from My Team? This replaces this matchup’s roster edits and lineups with your saved My Team. Your saved My Team is not changed.` |
| MP-27 | Toast `Roster is already synced with My Team` (no-op) | matchupScope.ts:45 | E | Keep | Current wording as confirmed by the owner. No trailing period. |
| MP-28 | Toast `Synced from My Team` (real sync) | matchupScope.ts:51 | E | Keep | Current wording as confirmed by the owner. |

### 8.5 Matchup Projections (MatchupResults.tsx, TradeImpact.tsx, goalieReference.tsx)

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| MR-01 | `Matchup Projections` (h2) | MatchupResults.tsx:90 | E | Keep | Asserted. |
| MR-01a | `For accurate matchup projections, set both teams’ lineups for every day of the matchup, including past days.` | MatchupResults.tsx | E | Keep | Owner wording 2026-12-22, asserted. |
| MR-02 | `Your inputs have changed since this simulation. These are the previous results.` + `Simulate Again` | role="status", MatchupResults.tsx:95-96 | E | Keep | Trade Lab says `The trade has changed since this simulation. These are the previous results.` (TL-15) — parallel, good. |
| MR-03 | `Projected Production Rate` (h3, holds the Season / Last season / Last X days / Custom range controls) followed immediately by `Projected Production` (h3) | MatchupResults.tsx:101, 105 | C | Rewrite | Two stacked headings, the first over the controls only. Merge or rename the first: `Production basis`. The same pair exists in Trade Lab (the controls sit in the `Projected Production` head). |
| MR-04 | `Loading player statistics…` | role="status", MatchupResults.tsx:108; TradeImpact.tsx:284 | E | Keep | |
| MR-05 | `No skater scoring categories apply.` | MatchupResults.tsx:110; TradeImpact.tsx:291 | E | Rewrite (low) | Jargon: `Your League Settings have no skater categories selected.` |
| MR-06 | Row headers `You` and `{Opponent}` (`Opponent` default) | Category table, MatchupResults.tsx:113 | E | Keep | Trade Lab uses `Giving up` / `Receiving`. |
| MR-07 | `Select a category to see how it is calculated.` + ` Non projected categories are marked as NP.` | Hint under the table, MatchupResults.tsx:114 | U | Rewrite | `Non projected` should be `Non-projected` / `Categories that aren’t projected are marked NP.` Terminology: the table says `NP` (+ title `{n} categories are not projected`), the breakdown says `Not projected`, the goalie cells `n/a`, the footer cells `—`. Pick one visible term and spell `NP` out once. **`matchupBreakdown.test.tsx` asserts this sentence.** |
| MR-08 | Record cell `{w}–{l}–{t}` + `{n} NP` (title `{n} category is / categories are not projected`; aria `Projected category record: {w} better, {l} worse, {t} unchanged[, {n} not projected]`) | TradeImpact.tsx:389-390 | U | Keep | `NP` is explained only by the hint (MR-07) and a tooltip. |
| MR-09 | Missing note (italic): `Players without games during the selected historical production-rate period ({names}) are excluded from projections, not counted as zero.` | MatchupResults.tsx:163 | U | Rewrite | Long, with "historical production-rate period". Proposal: `{names} had no games in the selected production period, so they are left out of the projections (not counted as zero).` |
| MR-10 | `{names}: some statistics are unavailable, so those figures are left out, not counted as zero.` | MatchupResults.tsx:164 | U | Keep | Same "left out, not counted as zero" idea as MR-09 and the goalie notes (MR-12..MR-14): repeated 4 times in different words. |
| MR-11 | `n/a: no {labels} statistics are available for the selected production-rate period.` | MatchupResults.tsx:166 | U | Keep | |
| MR-12 | `**` note: `Projection is incomplete because one or more rostered players have no statistics for the selected production-rate period. Available player statistics are included; missing statistics are not counted as zero.` (`INCOMPLETE_NOTE`) | MatchupResults.tsx:140 | U | Rewrite | Longest note on the page and overlaps MR-09 and MR-10. Proposal: `** Some players have no statistics for the selected production period. Their numbers are left out, not counted as zero.` |
| MR-13 | `* Goalie statistics are actual stats shown for reference and are not projected; they are not included in the matchup record.` (`GOALIE_NOTE_REFERENCE`) / `* Goalie statistics are actual accumulated matchup statistics, not projections, and are excluded from the matchup record.` (`GOALIE_NOTE_MATCHUP`) | MatchupResults.tsx:118; goalieReference.tsx:9-10 | U | Rewrite | Two near-identical sentences with different structure. Proposal: `* Goalie figures are actual statistics (not projected) and are not part of the category record.` |
| MR-14 | `* Goalie statistics are actual stats under the selected production-rate period, shown for reference. Goalies are not projected and are not included in the category record.` (`GOALIE_NOTE_TRADE`) · `** A goalie with no games in the selected production-rate period is left out of that total.` (`GOALIE_MISSING_NOTE`) | Trade Lab; goalieReference.tsx:11-12 | U | Rewrite | Third and fourth variant of the goalie note; one sentence says "not projected" twice. Combine with MR-13. |
| MR-15 | `Category Breakdown` (h3) · buttons = category short labels (title = category name; goalie titles `{name} (not projected)` and label suffix `*`) | MatchupResults.tsx:293-300 | E | Keep | |
| MR-16 | Goalie basis line (matchup): `Actual statistics the goalies accumulated on the matchup days already played (through {Mon d}). Not projected: nothing after those days is counted.` | MatchupResults.tsx:307 | U | Keep | |
| MR-17 | Goalie basis line (reference): `Actual statistics under the selected production basis ({words}), for reference: no day of {period} has been played. Not projected.` | MatchupResults.tsx:308 | U | Rewrite (low) | Repeats `Not projected` (the row already shows `Not projected`, MR-18). |
| MR-18 | `Not projected` (right of a goalie category title) | MatchupResults.tsx:313 | E | Keep | Asserted (smoke-test 2914). |
| MR-19 | `Counts only the games each skater is in the selected lineup for {period}.` | MatchupResults.tsx:323 | U | Keep | |
| MR-20 | `No one in the lineup` · `No goalie was in the lineup for a game on the days already played` / `No goalie in the lineup` · `Combined` | MatchupResults.tsx:229, 260, 277 | E | Keep | |
| MR-21 | Calculation text: `{x} per game`, `{a} + {rate} × {n} = {b}`, `n/a`, `Game data unavailable`, `No games in {words}`, `n/a: a statistic is missing`, `Did not play (0 GP)`, `{n} saves ÷ {m} shots against = .xxx`, `{n} goals against × 3,600 ÷ {s} s on ice = x.xx`, `No shots against`, `No time on ice`, `No games played`, `{n} played, {m} to play`, `{x} ÷ {y} GP = {v} per game` | MatchupResults.tsx:182-206 | E | Keep | `s on ice` is cryptic (`seconds on ice`). |
| MR-22 | Screen-reader additions: `(incomplete projection)`, `(actual statistics, not projected)`, `(incomplete)`, aria `Show how {category} is calculated`, `Players` | TradeImpact.tsx:360-385 | E | Keep | |
| MR-23 | Tooltip `Not projected` on the `—` in the delta footer row, and title `{category}: not projected` | TradeImpact.tsx:382, 414 | C | Remove (tooltip on `—`) | The goalie header already carries `*` and the note below; a `—` with a tooltip is a fourth expression of the same state. |

## 9. Trade Lab

Files: `src/ui/Trades.tsx`, `TradeImpact.tsx` (shared with Matchup Projections, section 8.5), `goalieReference.tsx`, `src/domain/{roster,productionRate,statWindow,tradeImpact}.ts`.

Smoke-test blast radius (smoke-test.mjs:2354-2460): buttons `Simulate Trade`, `Update Roster`, `Edit Trade`; `.tl-production`; Search-Players text `already on your roster` (2710). Unit tests: `tradeLabGoalies.test.tsx`, `tradeLabPersistence.test.tsx`, `tradeCapacity.test.tsx`.

### 9.1 Builder

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| TL-01 | `Add your roster to test a trade or pickup` + `Add Players` | Empty roster, Trades.tsx:56-59 | E | Keep | Parallel to LN-01. |
| TL-02 | `Complete your league settings first` + `League Settings` | Incomplete league, Trades.tsx:70-72 | E | Rewrite | `league settings` lower case; see MP-01. |
| TL-03 | `Trade Lab` (h2) | Builder title row, Trades.tsx:186 | R | Keep | Repeats the area button; the row hosts `Update Roster`. |
| TL-04 | `See how a trade or pickup changes your lineup and projected production by category.` | Lead line, Trades.tsx:189 | U | Keep | The only explanation of the tool; fits one line. |
| TL-05 | `Update Roster` (title `Apply the tested adds and drops to your saved roster`) | Button, Trades.tsx:126 | E | Keep | Asserted. The name differs from `Confirm Roster` (PA-02) and `Update Roster` in Guided Add (GA-01, different action). |
| TL-06 | `confirm("Update your saved roster?\n\nAdd: {names}\n\nDrop: {names}")` | Native confirm, Trades.tsx:106-109 | E | Keep | |
| TL-07 | Toast `Roster updated.` | Trades.tsx:112 | E | Keep | |
| TL-08 | `This trade needs room on your roster` + `Your active roster needs room for this trade: it would have {n} active players (limit {m}), and {has no open spot / has room for {k} more}. Send out more players, or drop one first. Incoming players join your active roster, so an open IR slot doesn’t make room; you can move a player to IR after the trade is complete.` | role="alert", Trades.tsx:131-132; roster.ts:117 | U | Rewrite | Four sentences; the first and the third say the same. Proposal: `Your active roster would have {n} players (limit {m}). Add fewer players, or drop another first. Incoming players join your active roster, so an open IR slot doesn’t help; move a player to IR after the trade.` |
| TL-09 | `This trade changes your roster issues` / `The proposed roster doesn’t fit your league settings` + bullets (`With this trade …`, CM-13) | Trades.tsx:140-143 | E | Keep | |
| TL-10 | `Add` (h3) + `Search for players` / `{n} selected` · placeholder `Find a player to add…` · aria `Remove {name}` | Add card, Trades.tsx:197-210 | E | Keep | |
| TL-11 | `Drop` (h3) + `Tap players on your roster` / `{n} selected` | Drop card, Trades.tsx:222-223 | E | Keep | "Tap" (also `Click` in tooltips elsewhere). |
| TL-12 | `Dropping {n} · Adding {n}` / `Add and drop at least one player to simulate a trade.` | CTA text, Trades.tsx:247-250 | E | Keep | The disabled-state reason is shown, good. |
| TL-13 | `Last Results` · `Simulate Trade` | CTA buttons, Trades.tsx:254-259 | E | Keep | `Simulate Trade` asserted. |

### 9.2 Results

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| TL-14 | `Trade Results` (h2) · `Edit Trade` | Trades.tsx:156-159 | E | Keep | `Edit Trade` asserted. |
| TL-15 | `The trade has changed since this simulation. These are the previous results.` + `Simulate Again` | role="status", Trades.tsx:166-168 | E | Keep | |
| TL-16 | Summary labels `Out` / `In` · ` — {n} of {m} games left` / `{n} game(s)` · `IR` badge | `TradeSummary`, TradeImpact.tsx:119-131 | E | Keep | Three vocabularies for the two sides: `Out`/`In` (summary and breakdown), `Giving up`/`Receiving` (category table), `Out`/`In` is also Matchup's `You`/`{Opponent}`. |
| TL-17 | `Games in Your Lineup` (h3) + period name | Trades.tsx:286-287 | E | Keep | |
| TL-18 | `Current` · `Proposed` · `Change` (large stats and table heads) · `Window` | Trades.tsx:291-310 | E | Keep | |
| TL-19 | `Games your optimized daily lineup can use, with your lineup slots and the players on the roster.` | Note under the stats, Trades.tsx:303 | R | Rewrite | Awkward and mostly restates the heading. Proposal: `Games your optimized lineup can use, given your lineup slots.` (or remove). |
| TL-20 | Category-table row labels `Giving up` / `Receiving` · `No players` · ` (G)` | CategorySummary, TradeImpact.tsx:461-463 | E | Keep | |
| TL-21 | Production basis buttons `Season` · `Last season` · `Last X days` · `Custom range` · `Last [n] days` · `From` / `To` · title `A whole number of days, 1 to 365` · aria `Last X days: number of days`, `Custom range: from date` | `ProductionControls`, TradeImpact.tsx:188-227; productionRate.ts:25-30 | E | Keep | `Last season` here vs `Last Season` in comments; labels are sentence case. |
| TL-22 | Window issues: `No completed games yet this season.` · `Enter a whole number of days, 1 to 365.` · `Enter both dates.` · `From is after To.` · `Stats run through {YYYY-MM-DD}; choose an end date on or before it.` · `That date has no completed games.` · `That range ends before the season’s first game.` | statWindow.ts:49-58 (used by Trade Lab, Matchup and the Stats Normalizer) | E | Rewrite (low) | `Stats run through 2026-12-20` prints a raw ISO date; use `Dec 20`. (`matchupWindow`/`Stats run through` is asserted by smoke-test line 1117 `/Stats run through/`: keep that prefix.) |
| TL-23 | `Projection Breakdown` (h3) + basis line `{Season} rate ({detail}) × games remaining in {period}` where detail is e.g. `2026–27`, `not available`, `last 30 days, Nov 22–Dec 21; this season’s games only` | ProjectedProduction, TradeImpact.tsx:327-330 | U | Keep | "rate (…) × games remaining" is dense but is the formula. |
| TL-24 | `Goalies aren’t projected in Trade Lab. Add or drop a skater to see projected production.` | Only goalies in the trade, TradeImpact.tsx:265 | E | Keep | |
| TL-25 | `Confirm your scoring categories in League Settings to see the projected production.` + `League Settings` | TradeImpact.tsx:269-273 | E | Keep | |
| TL-26 | `Player statistics are not available right now.` · `{period} has no games left, so there is nothing to project.` | TradeImpact.tsx:287, 289 | E | Keep | |
| TL-27 | Row heads: category name, net change or `per game only` / `n/a`, side labels `Out` / `In`, per-player `{rate} × {games} = {total}` / `{rate} per game` / `n/a` | TradeImpact.tsx:150-306 | E | Keep | |
| TL-28 | `{names} has/have no games in {this season / last season / the last N days / that range}, so that player’s / those players’ rates are unavailable.` | TradeImpact.tsx:314 | E | Keep | |
| TL-29 | `Each line is a player’s per-game rate × their own remaining games. A side’s total is the sum of its players. Goalies aren’t projected.` | Footer note, TradeImpact.tsx:317 | R | Rewrite | The basis line above the table already states `rate × games remaining`; `Goalies aren’t projected` repeats TL-24 and the goalie notes (MR-14). Keep only `A side’s total is the sum of its players.` or drop the note. |

## 10. Stats Normalizer (My Players, Player Rankings, Player Rater)

Files: `src/ui/Evaluator.tsx` (My Players and Player Rankings share one screen component), `FiltersPanel.tsx`, `evaluatorFormat.ts`, `usePlayerRater.ts`, `domain/statFilters.ts`, `domain/statWindow.ts`. The About page calls this tool "Player Rater" (AB-01 to AB-07); the tabs are `My Players` and `Player Rankings`, and the code and smoke test call the whole thing the Stats Normalizer.

Smoke-test and test blast radius: `.bench-main` text `per game played` / `per 60 minutes` (smoke 416, 434, 462, 526); `+ Add condition` (33); menu button names starting `Sort columns by` and `Stat display`; menu items `Normalized Stats`, `Regular Stats`, `Normalized Stats Only`, `Regular Stats Only`, `Regular + Normalized Stats` (871-882); `No NHL games` in a row (456). Unit tests: `evaluatorRosterMax.test.tsx` (`Roster max unavailable`, `Add your roster to use Roster Max benchmark`), `rankingsPools.test.tsx`, `statFilters.test.ts`, `per60.test.tsx`. Changing any of these strings needs the matching assertion edited.

### 10.1 Loading, errors and page header

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SN-01 | `Loading NHL player stats…` | First load, Evaluator.tsx:98 | E | Keep | Plain status. |
| SN-02 | `**Player stats couldn’t be loaded.** The rest of Playoff Planner still works. {raw message}` + `Try again` | Load error, Evaluator.tsx:102-104 | E | Rewrite | The raw `message` is a URL and HTTP code (`data/load.ts:29` `{url} → HTTP 404`). Keep the reassurance, show the raw text only as muted detail, or replace with `Check your connection and try again.` |
| SN-03 | `My Players` / `Player Rankings` (h2) | Title, Evaluator.tsx:472 | R | Keep | Repeats the tab name, but the h2 is the page anchor. |
| SN-04 | `{pool name}` chip (All Players excluded) | Rankings title row, Evaluator.tsx:474 | U | Keep | Says whose players are ranked. |
| SN-05 | `NHL {2024–25} regular season (final)` | Completed season, Evaluator.tsx:478 | U | Keep | The `(final)` suffix distinguishes completed seasons; asserted only in spirit. |
| SN-06 | `Last {n} day(s): {range}` / `Custom range: {range}` | Window summary, Evaluator.tsx:481 | U | Keep | Confirms the exact dates behind the numbers. `Last 1 day` is correct singular. |
| SN-07 | `Stats from {when}, may be outdated` (title `NHL regular-season stats, fetched {date} UTC`) | Stale badge, Evaluator.tsx:485-486 | E | Keep | Only shown when stale. The title is a raw `YYYY-MM-DD HH:MM UTC` and invisible on touch; acceptable because the badge itself carries the warning. |
| SN-08 | `Loading game data…` / `Loading game logs… {n} of {m}` | Window load, Evaluator.tsx:581 (`role="status"`) | E | Keep | Progress count is useful on the slow fallback path. |
| SN-09 | `Loading {label} NHL player stats…` | Completed-season load, Evaluator.tsx:592 | E | Keep | Matches SN-01. |
| SN-10 | `**{label} stats couldn’t be loaded.** {raw message}` + `Try again` | Completed-season error, Evaluator.tsx:586-589 | E | Rewrite | Same raw-message issue as SN-02. `{label}` is `2024–25`, which reads as `2024–25 stats couldn’t be loaded.`; fine. |

### 10.2 Benchmark bar and season / window controls

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SN-11 | `**Actual Stats**` | Benchmark value when Benchmark = Actuals or completed season totals, Evaluator.tsx:702 | E | Keep | Names the current basis. |
| SN-12 | `Stats **per game played**` / `Stats **per 60 minutes**` / `Normalized to **{n} GP**` | Benchmark value, Evaluator.tsx:706-714 | E | Keep | Asserted by smoke (`per game played`, `per 60 minutes`). `Normalized to 1 GP` was deliberately avoided (code comment 704). |
| SN-13 | `**No benchmark**` / `**Loading…**` | Benchmark value, Evaluator.tsx:717 | E | Keep | |
| SN-14 | `Choose a benchmark to see normalized stats.` | Hint, Evaluator.tsx:720 | U | Keep | Appears only when the benchmark is unavailable (for example, a comparison player was cleared). The same idea reappears as SN-68. |
| SN-15 | `Roster max: most GP on the roster ({name})` | Hint, Evaluator.tsx:722 | U | Keep | Explains where N comes from. |
| SN-16 | `Roster max unavailable, using league max` | Hint, Evaluator.tsx:724 | E | Rewrite | Lower-case `max` while the menu says `Roster max` / `League max` (consistent), but the line has no full stop and says nothing about why. Proposal: `Roster max isn’t available (no rostered player has games), so league max is used.` Asserted in `evaluatorRosterMax.test.tsx`. |
| SN-17 | `Benchmark` (label) | Select label, Evaluator.tsx:731 | U | Keep | Jargon, but defined by the value line beside it. |
| SN-18 | Options: `League max`, `Roster max`, `Per game`, `Per 60`, `Actuals`, `{name} ({n} GP)`, `Comparison player`, `Custom…` | Benchmark select, Evaluator.tsx:742-753 | U | Keep | `Actuals` here vs `Actual Stats` (SN-11) vs `Regular Stats` (SN-30): three words for the unnormalized numbers. See pattern list. |
| SN-19 | Completed-season options: `Actuals`, `Per game`, `Per 60` | Evaluator.tsx:736-738 | U | Keep | |
| SN-20 | `Custom benchmark games played` (aria), `GP`, badge `1–{n}` | Custom benchmark input, Evaluator.tsx:765-775 | U | Keep | The badge is a terse range error; acceptable. |
| SN-21 | `Season` (label) with options `2025–26`, completed seasons, `Last X days`, `Custom range` | Evaluator.tsx:811-825 | U | Keep | `Last X days` keeps the placeholder X in an option name; `Last N days` or `Recent days` reads less like a template. Low priority. |
| SN-22 | `Last` `[n]` `days` + aria `Last X days: number of days` + invalid badge `{1}–{365}` | Window days, Evaluator.tsx:841-858 | U | Keep | |
| SN-23 | `From` `[date]` `To` `[date]` (aria `Custom range: from date` / `to date`) | Window range, Evaluator.tsx:868-873 | U | Keep | |
| SN-24 | `Player Rater columns aren’t shown for a window: they are season figures. Every number here, goalies included, is the sum of games actually played in the window; nothing is estimated.` | Window note, Evaluator.tsx:541 | R | Rewrite | Two ideas, both useful the first time and noise afterwards. Proposal: `Player Rater columns are season figures, so they’re hidden for a window. Every number is the sum of games actually played in it.` (drop `goalies included` and `nothing is estimated`). |
| SN-25 | `The combined season game file isn’t available ({reason}), so each player’s game log is loaded separately. This is slower, and the results are the same.` + `Try again` | Fallback warning, Evaluator.tsx:546-549 | R | Rewrite | Describes a file the user has never heard of and shows a raw reason. Proposal: `Game data is loading player by player, which is slower. Results are the same.` + `Try again`. Not asserted (the smoke test uses a loose regex on `combined season game file isn.t available`: **check `scripts/smoke-test.mjs` before changing**). |
| SN-26 | `{1 player has / n players have} no complete game log, so {that player is / those players are} left out of this window[ and out of League max and the rankings].` + `Try again` | Notice, Evaluator.tsx:554-561 | E | Keep | Honest about omissions. The bracketed clause could be shortened but the information is real. |
| SN-27 | `**Add your roster to use Roster Max benchmark**` + `Add Players` | Empty panel, Evaluator.tsx:570-572 | E | Rewrite | `Roster Max` capitalized here, `Roster max` in the menu and hint (SN-15/16/18). Proposal: `Add your roster to use the Roster max benchmark`. Asserted in `evaluatorRosterMax.test.tsx`. |
| SN-28 | `**{Last X days|Custom range}:** {issue text}` | Window problem notice, Evaluator.tsx:577 | E | Keep | Wrapper for SN-29. |
| SN-29 | Issue texts: `No completed games yet this season.` / `Enter a whole number of days, 1 to 365.` / `Enter both dates.` / `From is after To.` / `Stats run through {YYYY-MM-DD}; choose an end date on or before it.` / `That date has no completed games.` / `That range ends before the season’s first game.` | `windowIssueText`, statWindow.ts:51-56 | E | Rewrite | The `future` text prints a raw ISO date; use the same short date as the rest of the page (`Dec 20`). `From is after To.` is terse but clear. Also reused in Trade Lab (TL-22) so one edit serves both. Smoke asserts `/Stats run through/` (1117). |

### 10.3 Filters panel

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SN-30 | `Filters` (button) + count badge (aria `{n} active`) | FiltersPanel.tsx:50-51 | U | Keep | Smoke asserts the name. |
| SN-31 | `Active filters` (aria), chip text, `×` (aria `Remove filter: {chip}`, title `Remove this filter`) | FiltersPanel.tsx:57-62 | U | Keep | The title duplicates the aria label for pointer users; harmless. |
| SN-32 | `Reset filters` | FiltersPanel.tsx:73 | U | Keep | Sentence case; other resets are Title Case (`Restore Defaults`). |
| SN-33 | `Player pool` / `All Players` / team names | Rankings Filters, Evaluator.tsx:523-529 | U | Keep | |
| SN-34 | `Position` + `All`, `C`, `LW`, `RW`, `D`, `G` | PositionField, Evaluator.tsx:1531-1545 | U | Keep | |
| SN-35 | `Team` / `All teams` (aria `NHL team`) | FiltersPanel.tsx:86-88 | U | Keep | |
| SN-36 | `Stat conditions` (group label) | FiltersPanel.tsx:116 | U | Keep | |
| SN-37 | Condition controls: aria `Condition {n}: statistic / comparison / value`, placeholder `0`, operator titles `greater than / at least / less than / at most / equal to`, groups `General` / `Skater categories` / `Goalie categories`, unit `/GP`, `/60`, `/{n} GP`, `%`, `min` | FiltersPanel.tsx:122-144, statFilters.ts:19-24, 115, 206-211 | U | Keep | Operator titles are tooltip-only, but the symbols are standard. |
| SN-38 | `Remove condition {n}` (aria) with `✕` | FiltersPanel.tsx:144 | U | Keep | |
| SN-39 | `+ Add condition` | FiltersPanel.tsx:152 | U | Keep | Asserted (smoke 33). |
| SN-40 | `Counting stats filter on actual totals.` / `…on regular totals (Sort by: Regular).` / `…on per-game values (Sort by: Normalized).` / `…on per-60-minute values (Sort by: Normalized).` / `…on values normalized to {n} GP (Sort by: Normalized).` / `Counting stats have no normalized values: choose a benchmark.` + ` Every condition must match.` | Condition footer, statFilters.ts:98-106; FiltersPanel.tsx:154 | R | Rewrite | The most technical sentence in the app and it sits permanently under the filter list. The first sentence is useful exactly once (what unit a threshold is in); the unit is also on the input (`/GP`, `/60`). Proposal: show only the unit sentence, shortened (`Thresholds use per-game values.`), and drop `Every condition must match.` or keep it only when there are two or more conditions. The `(Sort by: …)` parentheses repeat the control the user just set. |
| SN-41 | Filter chip texts: `GP ≥ 10`, `G/GP > 0.4`, `G/60 ≥ 1.2`, `G ≥ 30 (82 GP)`, `TOI > 23 min`, `SV% ≥ 91%` | conditionText, statFilters.ts:314-325 | U | Keep | Compact and readable. |
| SN-42 | Toast: `Filter removed: {chips}. {names} {is/are} no longer enabled in League Settings.` | Evaluator.tsx:380 | E | Keep | Says what happened and why. `names` are full statistic names (`Faceoff losses`); fine. |
| SN-43 | Toast: `Filter removed: {chips}. The table now measures stats differently.` | Evaluator.tsx:382 | E | Rewrite | `measures stats differently` is vague. Proposal: `Filter removed: {chips}. It no longer fits the selected benchmark.` |
| SN-44 | Toast: `Pinned players cleared. Benchmark reset to League max.` | Clear pinned, Evaluator.tsx:426 | E | Keep | Appears only when a pinned player was the benchmark. |

### 10.4 Compare, pin, menus and headers

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SN-45 | `Compare a player…` (placeholder; aria `Add a comparison player`) | Search, Evaluator.tsx:1486-1487 | U | Keep | |
| SN-46 | `No {players|skaters with stats} match “{q}”` | Suggestion list, Evaluator.tsx:1509 | E | Keep | Curly quotes. The `skaters with stats` variant (no goalie data) is correct. |
| SN-47 | `Clear pinned players` | Button, Evaluator.tsx:463 | U | Keep | Disabled when nothing is pinned. |
| SN-48 | Pin button: title `Pin to the top` / `Unpin` (aria `Pin {name}` / `Unpin {name}`) | PinButton, Evaluator.tsx:1165 | U | Keep | |
| SN-49 | `Display:` (title `Which values the stat cells show`, aria `Stat display: {value}`) / `Sort by:` (title `Which values the column headers sort by`, aria `Sort columns by: {value}`) | EvalMenus, Evaluator.tsx:1156-1157 | U | Keep | Asserted (`Stat display`, `Sort columns by`). The titles are the only explanation; tooltip-only on touch. |
| SN-50 | Menu items: `Regular Stats Only`, `Normalized Stats Only`, `Regular + Normalized Stats` (Display); `Regular Stats`, `Normalized Stats` (Sort by) | Evaluator.tsx:1074-1083 | U | Keep | Asserted. The pair `Only` (Display) vs no suffix (Sort by) is consistent. |
| SN-51 | Group buttons: `All`, `Scoring`, `Peripherals`, `Rates`, `Research` (aria `Stat group`) | StatGroupToggle, evaluatorFormat.ts:41-47 | U | Keep | `Research` is the name of the Player Rater column group, a term used nowhere else. Consider `Player Rater` (matches the About page) if the owner agrees. |
| SN-52 | Column headers and tooltips: `Games played (actual). Click to sort.`; `{Stat} — normalized, actual below. Click to sort.` / `{Stat} — as reported. Click to sort.`; goalie `{Stat} (goalies). Click to sort.` | Evaluator.tsx:1030, 1046, 1401 | U | Rewrite | `Click` is wrong on touch (cross-site pattern); the tooltips are invisible on phones. Proposal: drop `Click to sort.` (the `aria-sort` and the sort arrow already say it) or use `Sort`. |
| SN-53 | Research column titles: `Player Rater, last 7 days` / `… 15 days` / `… 30 days` / `Player Rater, season` / `ESPN % rostered` / POS RK `Position rank at each of the player's positions, by the season Player Rater; the normalized position rank beneath` + ` — normalized rating over the regular rating` + `Uses your League Settings categories` / `Sorts by the rank at the filtered position, else at the first position listed (1 is best)` | evaluatorFormat.ts:51-58; Evaluator.tsx:898 | R | Rewrite | The longest tooltips in the app, composed from fragments, and `player's` uses a straight apostrophe (evaluatorFormat.ts:56). Proposal: `Player Rater, last 7 days. Normalized, with the regular rating beneath.` for PR columns and `Rank at each of the player’s positions (1 is best).` for POS RK. |
| SN-54 | Cell title `Normalized to {n} games {x} · {regular label} {y}` | Player Rater cell, Evaluator.tsx:956 | C | Remove | Duplicates the two numbers already shown in the cell (bold normalized, small regular), and appears only on hover. |
| SN-55 | Stat cell title `{Stat}: {total} in {gp} GP → {value}[ per 60 min]` / `No ice time recorded` | Evaluator.tsx:1447 | U | Keep | The only place the arithmetic is shown; `→` is fine. |
| SN-56 | `—` | Missing value in cells | E | Keep | The standard empty marker; see pattern on `NP` / `Not projected` / `—`. |
| SN-57 | `#` / `Player` / `GP` / stat abbreviations (`G`, `A`, `P`, `+/-`, `PIM`, `PPP`, `SHP`, `SOG`, `HIT`, `BLK`, `FOW`, `S%`, `FO%`, `TOI`, `PPG`, `PPA`, `SHG`, `SHA`, `STPG`, `STPA`, `STP`, `GWG`, `HAT`, `DEF`, `FOL`; goalie `GS W L OTL SO SV GA GAA SV%`; `PR7 PR15 PR30 PR POS RK %ROST`) | Column headers, evaluatorFormat.ts:10-37, 51-58 | U | Keep | Standard fantasy abbreviations; the full names are in tooltips and in the Filters menus. Not repeated per column in this audit. |
| SN-58 | `Show {n} more` | Pager, Evaluator.tsx:2069 | U | Keep | |
| SN-59 | `Actual {season} regular-season totals` | Footer legend (completed season), Evaluator.tsx:1419 | R | Keep | Repeats SN-05 and SN-11, but sits under the table where the header is out of view. |

### 10.5 Rows, empty states and notes

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| SN-60 | `No roster yet` + `Add your players in [My Team] and they’ll appear here automatically.` | My Players empty, Evaluator.tsx:1381-1386 | E | Keep | Link button goes to the roster. Compare with LN-01 / TL-01 (`Add your roster to …` + button): same situation, three phrasings. |
| SN-61 | `[IR]` suffix after the team | Rows, Evaluator.tsx:1346, 1693, 2008 | U | Keep | Short and consistent with the app. |
| SN-62 | Row reasons: `No NHL games yet this season` / `Not linked to an NHL player, so no stats` / `Not found in the current player data` / `No stats` | REASON, Evaluator.tsx:883-886, 1363 | E | Keep | Each is specific. `Not linked to an NHL player` and `Not found in the current player data` are jargon-adjacent; `No stats for this player yet` would cover both if simplification is wanted. |
| SN-63 | `No NHL games in {2024–25}` / `No games played in {range}` | Evaluator.tsx:620 | E | Keep | Smoke asserts `No NHL games` (456). |
| SN-64 | `No complete game log for this player, so no stats for this window` | Evaluator.tsx:1362 | E | Keep | Pairs with SN-26. |
| SN-65 | `Goalie not in player data` | Unknown goalie name, Evaluator.tsx:443, 1595, 1610 | E | Keep | Internal-sounding but rare. |
| SN-66 | `No players match these filters.` / `No skaters match these filters.` / `No goalies match these filters.` | Empty tables, Evaluator.tsx:1413, 1732, 2063 | E | Keep | Three variants by position; `No players match these filters.` would do for all. Low priority. |
| SN-67 | `No players on this team yet.` | Rankings with an empty team pool, Evaluator.tsx:2063 | E | Keep | |
| SN-68 | `Choose a benchmark above to rank on {stat}.` | Rankings with no benchmark, Evaluator.tsx:2037 | E | Rewrite | Same instruction as SN-14, third phrasing. Proposal: `Choose a benchmark above to rank by {stat}.` (`rank by`, not `rank on`). |
| SN-69 | `Loading Player Rater…` / `Player Rater data isn’t available yet.` | Goalie table, Evaluator.tsx:1682-1683 | E | Keep | The only visible use of the term `Player Rater` in this tool besides column titles. |
| SN-70 | `{names} {isn’t/aren’t} available for {season} (the NHL’s data for that season {doesn’t include it/them}).` | MissingNote, Evaluator.tsx:1432 | E | Rewrite | Honest, but the parenthesis repeats the sentence. Proposal: `{names} {isn’t/aren’t} available for {season}.` |
| SN-71 | `PR leaves out {cats} for now (no season data yet).` / `PR7, PR15 and PR30 leave out {cats} for now (not in the recent game data yet).` | raterNotes, usePlayerRater.ts:120-122 | E | Keep | Appears only when a category is missing; honest. `for now` is slightly redundant with `yet`. |
| SN-72 | `Games played` / goalie titles `Games started`, `Wins`, `Losses`, `Overtime losses`, `Shutouts`, `Saves`, `Goals against`, `Goals-against average`, `Save percentage` | GOALIE_COLS titles, evaluatorFormat.ts:293-305 | U | Keep | Full names for the abbreviations. |

## 11. Domain and state sweep (strings not shown on a page by themselves)

Method: grep of `src/domain`, `src/state` and `src/data/load.ts` for `notice`, `message`, `new Error`, template strings with user-visible nouns, then confirmation of where each string is displayed. Strings already inventoried where they are displayed are not repeated: the `rosterTransactions.ts` issue messages (AC-05 and AC-06, which carry the raw ISO dates and the straight apostrophe in `can't`), `roster.ts` (CM-09 to CM-14), `setupGaps.ts`, `league.ts` and `statWindow.ts` (TL-22, SN-29). `src/domain/insights*.ts` (Insights rules) is **not rendered anywhere in the UI** (no import from `src/ui`), so its copy is out of scope; its pipeline-side straight apostrophes (`hasn't`, `isn't`) are noted only because they would surface if the feature is wired in.

| ID | Current wording | Where | Class | Rec | Reason / proposal |
|---|---|---|---|---|---|
| DS-01 | `Saved data was unreadable and has been reset.` | Toast at start-up, appState.ts:732, 734 (shown via App.tsx:105) | E | Rewrite | Alarming and vague: the user loses data and is not told what. Proposal: `Your saved data couldn’t be read, so the app started fresh.` Tested in `appState.test.ts`. |
| DS-02 | `Some saved {things} couldn't be restored and were reset to defaults.` | Toast at start-up, appState.ts:777 | E | Rewrite | **Straight apostrophe** (`couldn't`) while the rest of the app uses `’`. `{things}` is built from internal list names (`problems`), so the wording can read as `Some saved opponents and lineups couldn’t…`; check the strings in `problems` for user-facing nouns. |
| DS-03 | `Browser storage is unavailable; changes won’t be saved.` | Toast at start-up, appState.ts:788 | E | Keep | Clear. Overlaps SH-07 (`Changes can’t be saved in this browser (storage is blocked or full).`), which appears later during use: two sentences for one condition. Consider the same wording for both. |
| DS-04 | `{Destination} · Playoff Planner` | Browser tab title, pageTitle.ts:5; App.tsx:146 | U | Keep | Tested in `pageTitle.test.ts`. `About · Playoff Planner` uses the About page name. |
| DS-05 | `{url} → HTTP {status}` / `Schedule data failed validation: {first error}` / `Player data failed validation: {first error}` / `game log manifest → HTTP {status}` / `game log {nhlId} → HTTP {status}` | Raw `Error` messages, load.ts:29, 35, 39, 189, 193 | C | Rewrite | These reach the user inside SH-09, SN-02 and SN-10 as the "detail". They are developer text (file paths, ids, arrows). Show a friendly line and keep the technical string only in the console or as a collapsed detail. |
| DS-06 | `Invalid date: …` / `Bad offset …` / `Bad time …` | Thrown errors, dates.ts:20, 97, 101 | C | Keep | Programmer errors; never expected to reach the UI. Listed for completeness. |
| DS-07 | `Player Rater ${p}: faceoff wins (${w}) and losses (${l}) don't balance.` / `${team} schedule lists game ${g.id} it doesn't play in` | Data-validation warnings, data/validate.ts:352; data/pipeline/nhl.ts:89 | C | Keep | Build-time and CI messages only, never shown in the app. Listed so that a straight-apostrophe sweep does not touch them unnecessarily. |
| DS-08 | Insights rule text (`{name} hasn't played in his team's last {n} games (reason unknown). Check his status before acting.`, `…the cause isn't known.`, `…the app can't confirm an injury.`) | insightsRules.ts:108, 143, 295, 327, 401 | C | Keep | Not rendered in the UI today (see section note). If the feature is added later: straight apostrophes, and `his` is a gendered pronoun for any player (the product elsewhere avoids it: use `their`). |


---

# Appendix A: strings asserted by the smoke test or by unit tests

Changing any of these needs the matching assertion edited in the same commit (`scripts/smoke-test.mjs` is the one CLAUDE.md names for the Lineup heading, the Roster tab and the paste label). Smoke-test line numbers are approximate and taken from the audit-date file.

| Area | Asserted text | Smoke-test line(s) / test | Inventory rows |
|---|---|---|---|
| Header | `Playoff Planner` (header), area names, tab order `Schedules`, `Grid`, `Lineup`; `Light-Night Games`; `NHL data` (footer); Grid legend `You have players on this team` | smoke, several | SH-01 to SH-21, SC-01 to SC-19, GR-01 to GR-07 |
| Lineup | headline regex `of \d+ scheduled games fit your lineup` and `games fit your lineup`; buttons `Team Schedule`, `Set Lineup`; `Move to IR`; `What changed` | 824, 843, 1325, 1330 | LN-01 to LN-44 |
| Roster | tabs `Search Players` / `Upload Image` / `Paste Roster`; `Choose Screenshots`; exact line `Screenshots are read on your device and never uploaded.`; labels `Search players` and `Paste player names`; `Collapse player tools`; buttons `Add Players`, `Clear Roster`, `View Lineup`, `Update Roster`; h2 `Roster`; text `already on your roster` | 722-728, 750, 1687, 2388, 2710, 3719 | RO-01 to RO-30, CM-03, CM-05 |
| Clear Roster dialog | exact `Remove all {n} players from your roster? This can’t be undone. Your league settings are kept.`; buttons `Cancel` / `Remove all`; toast `Roster cleared` | 3638-3676 | RO-29, RO-30 |
| Settings | groups `Required` / `Optional`; exact `Still needed: Roster Size, IR Slots, Daily Lineup Slots, Scoring Categories. Press save to confirm.` (note the lower-case `save`); regex `default dates.*actual playoff weeks.*press Save to confirm`; buttons `Save League Settings`, `Discard changes`, `Restore Defaults`; exact `Discard your unsaved league settings changes?`; tooltip regex `League Settings is incomplete: .*Roster Size.*IR Slots.*slot counts.*Scoring Categories` | smoke, several | ST-01 to ST-28, SH-04 |
| Opponent Teams | heading `Opponent Teams`, button `Add Team`; the text `Coming soon` must be absent | smoke | TM-01 to TM-10 |
| Matchup Planner | `Add New Opponent` / `Select Existing Opponent`; label `Saved Opponent Team`; `Matchup Projections`; `Simulate Matchup`; `New Matchup` in `.tl-top-head`; `Not projected` inside `#mp-breakdown`; `Add Players`; unit tests `matchupBreakdown.test.tsx` (NP sentence), `matchupResultsUx.test.tsx`, `matchupWorkingTeams.test.tsx`, `matchupNav.test.tsx` | 2790-2955, 2914 | MP-01 to MP-28, MR-01 to MR-23 |
| Trade Lab | `Simulate Trade`, `Update Roster`, `Edit Trade`; `.tl-production`; `Stats run through` (from `windowIssueText`); unit tests `tradeLabGoalies.test.tsx`, `tradeLabPersistence.test.tsx`, `tradeCapacity.test.tsx` | 1117, 2354-2460 | TL-01 to TL-29, SN-29 |
| Stats Normalizer | `.bench-main` text `per game played` / `per 60 minutes`; `+ Add condition`; menu buttons whose names start `Sort columns by` and `Stat display`; menu items `Normalized Stats`, `Regular Stats`, `Normalized Stats Only`, `Regular Stats Only`, `Regular + Normalized Stats`; `No NHL games`; a regex on `combined season game file isn.t available`; unit tests `evaluatorRosterMax.test.tsx` (`Roster max unavailable`, `Add your roster to use Roster Max benchmark`), `rankingsPools.test.tsx`, `statFilters.test.ts`, `per60.test.tsx` | 33, 416-462, 526, 871-882 | SN-01 to SN-72 |
| Storage notices, titles, contact | `appState.test.ts` (`Saved data was unreadable …`), `pageTitle.test.ts`, `contact.test.ts` | unit | DS-01, DS-04, CT-06 |

# Appendix B: coverage limits

- Source review only: nothing was rendered, so line wrapping, truncation at 360 px, and visual hierarchy are not judged. Tooltip-only text is flagged where its job is more than a convenience.
- 383 rows were inventoried. Rows that group many near-identical strings (stat abbreviations, the five Matchup calculation phrasings, the goalie notes) count once; each variant is quoted inside the row.
- Domain messages are inventoried where they are displayed (for example the planner issue texts under AC-05 and AC-06), not again in section 11.
- Test coverage was spot-checked for the key phrases above, not exhaustively mapped; run the full suite after any copy change.
- `docs/PROJECT_SOURCE_OF_TRUTH.md` was not read, so owner decisions recorded there (for example the exact Matchup Planner tone) are not weighed. Rows marked `(owner decision)` are the ones that touch product positioning.

---

# Summary counts

**383 items inventoried.** Rows are counted once under their primary class and recommendation (see "How to read the tables").

| Class | Keep | Rewrite | Remove | Total |
|---|---:|---:|---:|---:|
| E: Essential feedback | 218 | 40 | 0 | 258 |
| U: Useful instruction | 76 | 20 | 0 | 96 |
| R: Redundant explanation | 7 | 9 | 3 | 19 |
| C: Unnecessary clutter | 3 | 2 | 5 | 10 |
| **Total** | **304** | **71** | **8** | **383** |

In short: **304** keep, **71** rewrite, **8** remove. The wording is mostly sound: 258 of 383 items are essential feedback, and most of the value is in the 71 rewrites (consistency, jargon, raw data) and the 8 removals.

**By area**

| Area | Items | Keep | Rewrite | Remove |
|---|---:|---:|---:|---:|
| 1. App shell, navigation, footer, About, Contact, shared components | 48 | 39 | 9 | 0 |
| 2. Games Optimizer: Lineup | 44 | 38 | 5 | 1 |
| 3. Games Optimizer: Schedules, Grid, Team Schedule grid | 31 | 26 | 2 | 3 |
| 4. Roster entry, import, pending adds, guided add, actions, injury editor | 53 | 37 | 15 | 1 |
| 5. Player Card | 9 | 9 | 0 | 0 |
| 6. Teams / Opponent Teams | 10 | 9 | 1 | 0 |
| 7. Settings / League Settings | 28 | 23 | 4 | 1 |
| 8. Matchup Planner | 51 | 36 | 14 | 1 |
| 9. Trade Lab | 29 | 24 | 5 | 0 |
| 10. Stats Normalizer (My Players, Player Rankings) | 72 | 58 | 13 | 1 |
| 11. Domain and state sweep | 8 | 5 | 3 | 0 |

---

# Cross-site patterns

1. **Four expressions of one state ("not projected / not available").** `Not projected` (MR-18, MR-07, smoke-asserted), `NP` (MR-08), `n/a` (MR-11, MR-21), `—` (CM-11, SN-56, PC-05) and a typo, `Non projected` (MR-07). Pick one word for "left out of the projection" and use it everywhere; keep `—` only for an empty cell.
2. **Goalie notes in four variants.** MR-13, MR-14, MR-17, TL-24 and TL-29 each say that goalie statistics are shown for reference and not projected, with different wording and punctuation. One shared sentence from `goalieReference.tsx` would serve Matchup Planner and Trade Lab.
3. **"Left out, not counted as zero."** Repeated in MR-09, MR-10, MR-12 and the trade equivalents (TL-28); useful once per results page, noise when it appears under every table.
4. **Three "league settings incomplete" messages.** LN-02 (`Complete your league settings to see how many games fit your lineup`), TL-02 (`Complete your league settings first`), MP-01 (`League Settings is incomplete, so there are no lineup slots to plan with.`), plus the roster-mismatch notice (CM-07). Same condition, same fix (`League Settings`); lower-case `league settings` in some, title case in others.
5. **Three phrasings for custom health status.** ST-14 (`Reset Custom Player Health Statuses`), ST-17 (`Reset All Custom Health Statuses`), ST-19 (`Custom health statuses reset`), plus ST-18's confirm. One noun phrase: `custom health statuses`.
6. **The same thing under different names.**
   - The schedules area: `Schedules` / `Team Schedule` / `NHL Team Schedules` / `Schedule Grid` (SH-03, LN-03, SC-06, GR-01).
   - My Team: `My Team` / `Your team` / `You` / `Roster` (RO-01, MR-06).
   - Preferred players: `Preferred` / `Starred` / `stars` / `priority` (CM-06, RO-24, LN-14).
   - Edited days: `Your Changes` / `Custom lineup` / `Edited` against `Optimized` / `Automatic` (LN-12, MP-21).
   - The Stats tool: `Stats Normalizer` (nav) / `Player Rater` (About, AB-04) / `Research` (SN-51).
   - Trade sides: `Out` / `In` (TL-16), `Giving up` / `Receiving` (TL-20), `You` / `Opponent` (MR-06).
   - Add verbs: `Add Players` / `Add Player` / `Add` / `Add Team`; `Update Roster` / `Confirm Roster` / `Confirm` (PA-02, GA-01, TL-05); `Start` / `Add` / `Put in` / `Move to` / `Replace` (LN-26, LN-37, LN-38).
   - Unnormalized numbers: `Actuals` / `Actual Stats` / `Regular Stats` (SN-11, SN-18, SN-50).
7. **Tooltip-only definitions invisible on touch.** PR7 / POS RK / %ROST titles (SN-53), sort-header titles (SC-08, SN-52), "needs" marks, the Display and Sort by menu explanations (SN-49). Where a definition matters, give it a visible line or accept that touch users do not see it.
8. **Click vs tap.** `Click to sort`, `Click to remove`, `Click a count to see them` (SC-08, SC-13, CM-06, SN-52) next to `tap` (LN-17, TL-11). Use neutral verbs (`Select`, `Sort`) or `Tap`, since much of the audience is on phones.
9. **Native `confirm()` vs in-app dialogs.** Clear Roster uses an in-app dialog (the reason is in Roster.tsx:731: some desktop browsers suppress native confirms), but Settings (ST-18, `Discard your unsaved …`), Matchup (MP-05, MP-26), Trade Lab (TL-06) and the Lineup revert (LN-08) still use `confirm()`. Wording is easy to improve; the mechanism is a separate (functional) decision.
10. **Capitalization of buttons and labels.** `Press save to confirm.` (smoke-asserted) vs `Press Save to finish.`; Title Case (`Restore Defaults`, `Add Slot`, `Add Round`) vs sentence case (`Discard changes`, `Go back`, `Reset filters`, `reset`, CM-02). `Roster Max` vs `Roster max` (SN-27 vs SN-15).
11. **Toast punctuation.** Some end with a period (`Lineup saved.`, `Roster updated.`, `New matchup started.`), others do not (`Added {name}`, `Roster cleared`, `Synced from My Team`, `Settings saved`). Choose one: no period for short past-tense toasts is the common convention.
12. **Straight vs curly apostrophes and quotes.** Straight: `can't` (rosterTransactions.ts:523, AC-06), `couldn't` (appState.ts:777, DS-02), `player's` (evaluatorFormat.ts:56, SN-53); curly elsewhere. Also the spaced hyphen used as a dash in the paste hint (RO-20), and the typographic minus `−` (U+2212) vs ASCII `-` in deltas.
13. **Raw internal data shown to users.** ISO dates (`YYYY-MM-DD`) in planner messages (AC-05), in `Stats run through …` (SN-29) and the footer tooltip (SH-12); raw ids in `A rostered player (espn-123) is missing …` (CM-11); raw load errors (`{url} → HTTP 404`, DS-05) in SH-09, SN-02 and SN-10.
14. **Jargon.** `hypothetical changes`, `working roster`, `transaction`, `operation`, `benchmark`, `normalized` (MP-05, MP-26, AC-04, SN-12, SN-43). Plain alternatives are suggested in the rows.
15. **Hard-coded year.** `Restore 2027 Defaults` (ST-23) becomes stale next season.
16. **Tone.** Mostly plain and direct, good. Exceptions: informal `need a look` (RO-14), `Select a category to see how it is calculated.` stacked with `Non projected` (MR-07), alarm-style `Saved data was unreadable and has been reset.` (DS-01).
17. **Coverage gap, not wording.** The About page does not mention the Matchup Planner or Teams / Opponent Teams (AB-06), and uses `Player Rater` for the Stats Normalizer (AB-04). These are owner decisions about positioning.

---

# Prioritized shortlist

**Highest value: remove or merge clutter and duplicates (no behavior change)**

1. **Duplicate tooltip on the screenshot privacy line** (RO-11): the button title repeats the visible line below it (RO-12, smoke-asserted). Remove the title; keep the line.
2. **Duplicate error `Choose at least one skater category.`** (ST-10): the same sentence appears inline (ST-08) and in an error block. Keep one.
3. **Duplicate toast and done-step on IR moves** (LN-31): the toast repeats what the confirmation step has just said.
4. **Repeated explanations under results**: trim ST-18 (confirm text repeats the section), MR-12, TL-08, TL-19, TL-29 (the footer repeats the basis line above it), SN-24, SN-25, SN-40 (permanent technical sentence under the filter list), SN-54 (hover title repeating the cell).
5. **Consolidate the four goalie notes and the incomplete / missing / no-games notes** (MR-10 to MR-17, TL-24, TL-29, SN-62 to SN-71) into a shared set of sentences.

**Highest value: rewrites that fix errors or confusion**

6. **Unify `NP` / `Not projected` / `n/a` / `—`, and fix `Non projected`** (MR-07, MR-08, MR-11, MR-18). `Not projected` is smoke-asserted, so keep it as the one phrase.
7. **Fix raw ISO dates and raw ids**: AC-05, SN-29 (and its twin TL-22), SH-12, CM-11, DS-05; error details in SH-09, SN-02, SN-10.
8. **Unify the "league settings incomplete" wording** (LN-02, TL-02, MP-01, CM-07, SH-04).
9. **Fix the paste hint** (spaced hyphen) **and the empty-state wording that leaves out `Upload Image`** (RO-20), without touching the smoke-asserted tab names.
10. **Unify `Preferred` / `Starred`** (CM-06, RO-24, LN-14) **and `Your Changes` / `Custom lineup` / `Edited`, `Optimized` / `Automatic`** (LN-12, MP-21).
11. **Replace the Lineup confirm `Revert lineup changes?`** with wording that says what is reverted (LN-08).
12. **`Restore 2027 Defaults` → year-free wording** (ST-23); unify the three custom-health-status labels (ST-14, ST-17, ST-19).
13. **Straight apostrophes → curly**: AC-06, DS-02, SN-53.
14. **Add the Matchup Planner (and Teams) to the About page** (AB-06) and align `Player Rater` vs `Stats Normalizer` (AB-04). Owner decision.

**Lower priority polish**: toast punctuation (pattern 11), `Click` → neutral verbs (pattern 8), `Roster Max` vs `Roster max`, `Put in` vs `Start` verbs (LN-38), `Did you mean` question mark (RO-16), `Last X days` placeholder in a menu (SN-21).

---

*End of audit. No files other than this one were created or modified in the repository.*
