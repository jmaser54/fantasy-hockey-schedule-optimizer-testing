# Playoff Planner: copy decisions for the owner

Status: **decision document, recommendations only. Nothing in the app has been changed.** It condenses `docs/COPY_AUDIT.md` (383 findings) into a short list of decisions. Docs stay out of the deployed site (nothing here is imported, linked or placed in `public/`).

## How this was made

- **Method:** source-code review only (no rendered or device review, so wrapping at 360 px and touch behaviour are inferred). Every quote below was re-checked against the current source in `src/` (grep), not copied from the audit. Where the audit's line number or claim was stale, the current source is used and the difference is noted.
- **Counts (from the audit):** 383 items = **304 keep, 71 rewrite, 8 remove**. By class: 258 essential feedback, 96 useful instruction, 19 redundant, 10 clutter.
- **Checked against `docs/PROJECT_SOURCE_OF_TRUTH.md`** (the audit did not read it). Several "rewrites" turned out to be owner-specified copy; they are moved to Section C or D.
- **Not covered:** visuals, tooltip reachability on touch, the unrendered Insights module, build/CI messages.

## How to answer

Every decision has an ID: **A1-A9** (removals), **B1-B13** (objective fixes), **C1-C17** (taste). Reply in one line, for example: `A all yes, B1-B9 yes, B10 no, C3 option B, C5 A, C7 skip`.

- Section A and B: reply `yes` / `no` per ID (or a range). My recommendation is **yes** unless the entry says otherwise.
- Section C: reply with an option letter; the recommended option is marked **(rec)**. `skip` = leave as is.
- Anything you do not mention stays unchanged. Nothing is implemented until you answer.

---

## 1. Summary tables

### By page / tool (all 383 audit rows)

| Page / tool | Items | Keep | Rewrite | Remove |
|---|---:|---:|---:|---:|
| App shell, nav, footer, About, Contact, shared components | 48 | 39 | 9 | 0 |
| Games Optimizer: Lineup | 44 | 38 | 5 | 1 |
| Games Optimizer: Schedules, Grid, Team Schedule grid | 31 | 26 | 2 | 3 |
| Roster entry, import, pending adds, guided add, actions, injury editor | 53 | 37 | 15 | 1 |
| Player Card | 9 | 9 | 0 | 0 |
| Teams / Opponent Teams | 10 | 9 | 1 | 0 |
| Settings / League Settings | 28 | 23 | 4 | 1 |
| Matchup Planner (shell, lineups, projections) | 51 | 36 | 14 | 1 |
| Trade Lab | 29 | 24 | 5 | 0 |
| Stats Normalizer (My Players, Player Rankings) | 72 | 58 | 13 | 1 |
| Domain and state strings | 8 | 5 | 3 | 0 |
| **Total** | **383** | **304** | **71** | **8** |

### By issue type (the 79 non-keep rows; my grouping, each row counted once)

| Issue type | Rows | Where handled |
|---|---:|---|
| Redundant or clutter copy, removable | 8 | A1-A8 (+A9) |
| Over-long or repeated explanation | 17 | C10-C12 |
| Inconsistent terminology | 14 | B6, B12, C2-C8, C15 |
| Typo, punctuation, case, stale text | 10 | B1, B2, B8-B11 |
| Empty-state, error or message tone / clarity | 10 | B11, B13, C14-C17 |
| Raw internal data shown to users (ISO dates, ids, HTTP text) | 9 | B3-B5 |
| Technical wording / jargon | 6 | B12, C13 |
| Owner-written About copy | 3 | C8, C9 |
| Tooltip says "Click" on a touch UI | 2 (+3 in other groups) | B7 |

Not-quite-a-row patterns that cut across pages: the four expressions of "not projected" (C1), tooltip-only definitions invisible on phones (D, out of scope), native `confirm()` vs in-app dialogs (D, out of scope).

---

## Section A: high-confidence removals (9)

Safe to delete with no loss of information and no handler/condition change. Each is a text or attribute removal only; confirm in the diff that no handler, condition or calculation changes.

| ID | Audit | Exact current wording | Where | Why remove |
|---|---|---|---|---|
| A1 | RO-11 | `title="Screenshots are read on your device and never uploaded"` on the `Choose Screenshots` / `Add More Screenshots` button | `src/ui/Roster.tsx:370` (Roster, Upload Image tab) | Repeats the always-visible line directly below (`Roster.tsx:386`). That visible line is smoke-asserted (smoke-test.mjs:728) and stays. SOT line 868 records the tooltip was the original, now superseded by the line. |
| A2 | ST-10 | `Choose at least one skater category.` as a red notice (`scoringError`) | `src/ui/Settings.tsx:58` (defined), `:210-212` (shown) | Same sentence already shows inline beside the Scoring Categories heading (`Settings.tsx:180`). The `scoring` gap exists whenever the skater list is empty (`setupGaps.ts:42`), so the inline hint is always present. Remove only the red block; **keep** `scoringError` itself, it still disables Save (`Settings.tsx:64`). |
| A3 | LN-31 | Toast `` `${p.name} moved to IR.` `` / `` `${p.name} moved off IR.` `` | `src/ui/Lineup.tsx:648` (after confirming an IR move in the player sheet) | The sheet shows `{name} moved to IR. {period}: {a} → {b} games fit your lineup.` at the same moment (`Lineup.tsx:664`). No smoke or unit test asserts this toast (the `moved to IR.` toast in `irSwap.test.tsx` is the different Roster toast). |
| A4 | SC-09 | Column title `Team name` on the `Team` header | `src/ui/Rankings.tsx:150` (Schedules tab table) | States the obvious. |
| A5 | SC-16 | `title="None of your players"` on the `–` cell | `src/ui/Rankings.tsx:349` (Schedules tab, `Your Players` column) | A dash with a hover tooltip; the row already says which team. |
| A6 | GR-04 | Identical tooltip on two adjacent header cells: `` `${weekday(d)} ${formatShort(d)} · ${...} NHL games` `` | `src/ui/Rankings.tsx:440` (count row) and `:453` (date row), Grid tab | Keep one (the date row), remove the other. Also says `1 NHL games` for one game, see B9. |
| A7 | SN-54 | Cell title `` `Normalized to ${...} games ${norm.toFixed(2)} · ${what} ${formatRating(regular)}` `` | `src/ui/Evaluator.tsx:956` (Player Rater cell) | Repeats the two numbers already in the cell (bold normalized, small regular); hover only. |
| A8 | MR-23 | `title="Not projected"` on the `—` in the delta footer, and `` title={`${c.title}: not projected`} `` on the goalie header | `src/ui/TradeImpact.tsx:414` and `:382` | The goalie header already carries `*` and the note below, plus the visible `Not projected` label (smoke-asserted, MR-18, stays). A fourth expression of one state. |
| A9 | TL-29 (part) | `Goalies aren’t projected.` (last sentence of the footer note) | `src/ui/TradeImpact.tsx:317` (Trade Lab, Projection Breakdown) | Repeats `Goalies aren’t projected in Trade Lab. Add or drop a skater…` (`TradeImpact.tsx:265`). Smoke line 2651 asserts the phrase inside `.tl-production`; the other sentence carries it, but re-run the smoke test. |

Not in A (audit "remove" rows already listed above are A1-A8; nothing else met the "no information lost" bar). The rest of the TL-29 note is a taste call (C12).

---

## Section B: straightforward improvements (13 patterns)

Objective fixes: typos, wrong or stale text, raw internals, inconsistent casing. "Also" lists the other audit IDs the same fix covers.

**B1. Typo `Non projected`** (MR-07, 1 place). `src/ui/MatchupResults.tsx:114`: `' Non projected categories are marked as NP.'` → `' Non-projected categories are marked as NP.'` Blast: `src/ui/matchupBreakdown.test.tsx:318` asserts the whole sentence; SOT line 1149 quotes it. Edit both in the same commit. (The wider NP vocabulary is C1.)

**B2. Straight apostrophes in a curly-apostrophe app** (AC-06, DS-02, SN-53; 3 places).
- `src/domain/rosterTransactions.ts:523`: `` `${name} can't move to IR: only a player with an Out, NHL injured reserve or Suspended designation can.` `` → `can’t`.
- `src/state/appState.ts:777`: `` `Some saved ${problems.join(' and ')} couldn't be restored and were reset to defaults.` `` → `couldn’t`.
- `src/ui/evaluatorFormat.ts:56` (POS RK tooltip): `'Position rank at each of the player\'s positions, …'` → `player’s`.
No test or smoke assertion found for these three. Not touched: `insightsRules.ts` (not rendered), `validate.ts`/`pipeline/nhl.ts` (build/CI only). AC-06 also duplicates the Lineup tooltip `Only a player with an Out, NHL injured reserve or Suspended designation can move to IR.` (`injury.ts:88`); reuse that one string if convenient.

**B3. Raw ISO dates shown to users** (AC-05, SN-29, TL-22, SH-12; 4 places).
- `src/domain/rosterTransactions.ts:367-368`: `The active roster would have {n} players on {YYYY-MM-DD}; the limit is {m}.` → `Mon d` like the rest of the app (`Dec 20`).
- `src/domain/statWindow.ts:55`: `` `Stats run through ${anchor}; choose an end date on or before it.` `` → short date. One edit serves the Stats Normalizer, Matchup and Trade Lab.
- Footer tooltip `Schedule and rosters from the NHL, updated YYYY-MM-DD HH:MM UTC.` (`App.tsx:365`): tooltip-only; leave unless you want it.
Blast: `src/ui/evaluatorWindow.test.tsx:133` asserts `/Stats run through 2026-11-30/` (needs the new format); smoke-test.mjs:1117 asserts only the prefix `Stats run through` (keep it).

**B4. Raw internal ids shown** (CM-11, RO-21; 2 places).
- `src/domain/roster.ts:49`: `` `A rostered player (${issue.playerId}) is missing from the current player data.` `` → `A player on your roster couldn’t be found in the current player data.`
- `src/ui/Roster.tsx:632`: the badge `Missing from Player Data` is followed by the raw id (e.g. `espn-12345`) in `r-missing-id`. Move the id to a tooltip; **keep the badge text**, `src/ui/rosterList.test.tsx:190` asserts it (the audit's proposed new badge text is not recommended).

**B5. Raw load-error text shown** (SH-09, SN-02, SN-10, DS-05; 4 places). `src/ui/App.tsx:291` `Schedule data couldn’t be loaded.` + raw message; `src/ui/Evaluator.tsx:102` `Player stats couldn’t be loaded.` + raw message; `:586` `{label} stats couldn’t be loaded.` + raw message. The raw text is `{url} → HTTP 404` style (`src/data/load.ts:29`). Fix: add `Check your connection and reload.` and show the raw text as muted detail. Smoke/CI can still read the detail.

**B6. `league settings` lower-case in two empty states** (LN-02, TL-02; 2 places; MP-01 is C4).
- `src/ui/Lineup.tsx:111`: `Complete your league settings to see how many games fit your lineup` → `Complete League Settings to …`
- `src/ui/Trades.tsx:69`: `Complete your league settings first` → `Complete League Settings first`
The button next to each reads `League Settings`. SOT line 54 quotes both sentences: update it in the same commit. Smoke asserts only `games fit your lineup` (the rest of the Lineup sentence is not asserted).

**B7. "Click" on a touch UI** (SC-08, SC-13, CM-06, SN-52, SN-53; 5 groups, about 8 strings).
- `src/ui/Rankings.tsx:119`: `` `${title}. Click to sort${isActive ? '; click again to reverse' : ''}.` ``
- `src/ui/Rankings.tsx:156`: `Players on your roster from this team. Click a count to see them`
- `src/ui/common.tsx:168`: `Preferred: gets lineup spots first. Click to remove.`
- `src/ui/Evaluator.tsx:1030`: `Games played (actual). Click to sort.` (also `:1046`, `:898`, `:1401`)
Fix: `Sort by {label}` (the sort state is already in `aria-sort`) or `Tap to …`; the app already says `Tap players on your roster` (`Trades.tsx:223`). Tooltip-only, so low visibility. **Do not touch the `aria-label` that starts `Preferred:`**: smoke-test.mjs:2846-2870 and `lineupEditorScope.test.tsx:41` match `/^Preferred:/`.

**B8. Hard-coded year** (ST-23, 1 place). `src/ui/Settings.tsx:253`: `Restore 2027 Defaults` → `Restore Default Dates`. It will read stale next season. The other button `Restore Defaults` (`Settings.tsx:164`) is smoke-asserted (line 805) and is not a substring of the new label. SOT line 52 quotes the old label.

**B9. Missing full stops and `1 games`** (SC-12, SC-13, SC-04, GR-04; 4 places).
- `src/ui/Rankings.tsx:154`: `…Those games compete with fewer of your other players for lineup spots` has no final period and the tooltip then appends `. Click to sort`. Also hard to parse; proposal: `Games on nights with 8 or fewer NHL games in {period}. On those nights fewer of your other players are playing, so a game is more likely to fit your lineup.`
- Singular: `NHL games` tooltip (`Rankings.tsx:440/453`) and aria `{n} games` (`Rankings.tsx:289`) read `1 NHL games` / `1 games`.
Not changed: `Remove all {n} players` (`Roster.tsx`): asserted verbatim by smoke-test.mjs:3638 and `clearRosterDialog.test.tsx`; see D.

**B10. `0 lines of other text ignored`** (RO-17, 1 place). `src/ui/Roster.tsx:497-500`: the disclosure always prints `{o.ignored} line(s) of other text ignored`, even `0 lines of other text ignored` when only unrecognized names exist. Hide that clause when it is 0.

**B11. Two controls with the wrong casing or verb** (CM-02, CT-02; 2 places).
- `src/ui/common.tsx:72-73`: lowercase `reset` with `title="Data: C/W"` → `Reset` (title: `Reset to {C/W}`). Every other button is Title Case or sentence case with a capital.
- `src/ui/Contact.tsx:30`: button `Back` closes a modal (Esc and backdrop also close) → `Close`. (Contact intro `Have feedback? Send us a message.` is quoted in SOT line 79; leave.)

**B12. Developer-facing wording** (MR-05, AC-04; 2 places, plus ST-07 as a low extra).
- `src/ui/MatchupResults.tsx:110` and `src/ui/TradeImpact.tsx:291`: `No skater scoring categories apply.` → `No skater categories are selected in League Settings.`
- `src/domain/rosterTransactions.ts:223-291`: `transaction`, `operation`, `stored event` and `on that date` appear in planner messages (`A player can have only one operation in a transaction.`, `That change has no stored event and cannot be edited.`). Rarely reachable; simplify only if you want.
- Low extra (ST-07): `{label}: accepts no positions.` → `{label}: choose at least one position.` (matches `setupGaps.ts`).

**B13. Small sentences that are wrong or repeat themselves** (SN-68, SN-70, SN-16; 3 places).
- `src/ui/Evaluator.tsx:2037`: `Choose a benchmark above to rank on {stat}.` → `rank by`.
- `src/ui/Evaluator.tsx:1432`: `{names} {isn’t/aren’t} available for {season} (the NHL’s data for that season {doesn’t include it/them}).` The parenthesis restates the sentence → drop it.
- `src/ui/Evaluator.tsx:724`: `Roster max unavailable, using league max` has no full stop or reason. **Asserted** in `evaluatorRosterMax.test.tsx` and `rankingsPools.test.tsx` and quoted in SOT line 853; change only if you accept editing both.

---

## Section C: subjective decisions (17)

Taste, voice or product wording. Options marked **(rec)** are my recommendation. "Blast" lists the assertions that must be edited with the change.

**C1. How to say "left out of the projection."** Today: `NP` + `{n} NP` (`TradeImpact.tsx:390`), `Not projected` (`MatchupResults.tsx:313`, smoke-asserted at 2914), `n/a` (`MatchupResults.tsx:166, 226`), `—` (`TradeImpact.tsx:414`).
- A **(rec)**: keep all four roles but define them once: the hint reads `NP = not projected`; `Not projected` stays on goalie rows; `n/a` only for a missing value; `—` only for an empty cell.
- B: spell `Not projected` out everywhere (wider cells on phones).
- C: leave.
Blast: `matchupBreakdown.test.tsx:318`, SOT 1149, smoke 2914.

**C2. `Preferred` vs `Starred` vs `stars`** (CM-06, RO-24, LN-14, MP-22). Tooltip: `Preferred: gets lineup spots first. Click to remove.`; Roster footer: `★ Starred players get priority in automatically optimized lineups. Manual lineup changes take precedence. IR players don’t count toward the roster limit.` (`Roster.tsx:684`); Lineup: `This day keeps your saved lineup; starring or unstarring players won’t change it. Choose Reset Day to Optimal to follow current stars.` (`Lineup.tsx:421`). SOT 183-186 records the first two sentences as **exact copy**.
- A **(rec)**: leave the exact-copy sentences; only fix `Click` (B7).
- B: use `Starred` in the tooltip text too (aria `Preferred:` stays, it is asserted).
- C: use `Preferred` in all prose (edits the SOT exact copy).
Blast: SOT 186 and 201; smoke asserts the aria `Preferred:` only.

**C3. Badge for a hand-edited day** (LN-12, MP-21, MP-24). Games Optimizer: `Your Changes` / `Optimized` (`Lineup.tsx:415`, SOT 203, 217). Matchup Planner: `Custom lineup` / `Automatic` (My Team) and `Edited` (opponent) with buttons `Reset to Games Optimizer` / `Reset to automatic` (`matchupScope.ts:181-182`).
- A **(rec)**: use `Your Changes` / `Optimized` everywhere; keep the planner reset buttons (they describe different actions).
- B: use `Custom lineup` / `Automatic` everywhere (changes SOT 203 and a documented badge).
- C: leave.

**C4. One sentence for "League Settings is incomplete."** Today three: `Complete your league settings to see how many games fit your lineup` (Lineup), `Complete your league settings first` (Trade Lab), `League Settings is incomplete, so there are no lineup slots to plan with.` + `Open League Settings` (Matchup, `Matchup.tsx:69-70`).
- A **(rec)**: B6 casing only, keep three different sentences (each says what is blocked).
- B: Matchup becomes `Complete League Settings to plan a matchup.` + button `League Settings`.
- C: one identical sentence on all three.
Blast: SOT 54; button name `Open League Settings` should be checked in `matchupNav.test.tsx`.

**C5. Default team name: `My Team` vs `Your Team`** (TM-01). The Team name field placeholder is `My Team` (`Teams.tsx:58`); everything else falls back to `Your Team` (`Roster.tsx:568`, `PlayerCard.tsx:206`, `GuidedAdd.tsx:22`). SOT 1057 records `Your Team` as the owner-set fallback (2026-12-14); smoke 2252 expects `My Team` as the shown default.
- A **(rec)**: leave (owner-confirmed, and a placeholder is not a fallback).
- B: fallback becomes `My Team`.
- C: placeholder becomes `Your Team`.

**C6. Names for the two sides of a trade** (TL-16, TL-20, MR-06). Summary: `Out` / `In`; category table: `Giving up` / `Receiving` (`TradeImpact.tsx:469`); Matchup rows: `You` / `{Opponent}`.
- A **(rec)**: leave (Matchup is a different concept; Trade Lab's two vocabularies are summary vs table).
- B: `Giving up` / `Receiving` in the Trade Lab summary too.
Blast (B): `categorySummary.test.tsx`, `tradeLabGoalies.test.tsx`.

**C7. Words for unnormalized numbers** (SN-11, SN-18, SN-50): `Actual Stats` (benchmark line), `Actuals` (benchmark option), `Regular Stats` (sort and display menus; smoke-asserted 871-882). SOT 70 confirms `Actuals` as sentence-case stat option copy.
- A **(rec)**: leave; they name different controls.
- B: rename the benchmark line to `Actuals`.

**C8. Name of the Stats tool** (AB-04, SN-51, SN-69). About says `Player Rankings and Player Rater`; nav says `Stats Normalizer`; column group button `Research`; tooltip text `Player Rater`.
- A **(rec)**: leave About (your 2026-11-30 copy); rename the `Research` button to `Player Rater` only.
- B: also change About to the nav names.
- C: leave all.

**C9. About page coverage** (AB-03, AB-06). The About text (`About.tsx:9-20`, SOT 337, your wording) does not mention Matchup Planner or Teams / Opponent Teams, and does not name `Games Optimizer`.
- A **(rec)**: add one short sentence for Matchup Planner (you write or approve it).
- B: add Matchup Planner and Teams.
- C: leave.

**C10. Goalie notes in four variants** (MR-13, MR-14, MR-17; `goalieReference.tsx:9-12`, `MatchupResults.tsx:308`). Two examples: `* Goalie statistics are actual stats shown for reference and are not projected; they are not included in the matchup record.` / `* Goalie statistics are actual accumulated matchup statistics, not projections, and are excluded from the matchup record.`
- A **(rec)**: one shared sentence for reference and Trade Lab (`* Goalie figures are actual statistics (not projected) and are not part of the category record.`); keep the matchup-days sentence (MR-16), which says something different.
- B: leave.
Blast: `matchupResultsUx.test.tsx`, `matchupBreakdown.test.tsx`, `tradeLabGoalies.test.tsx`; SOT 319, 845.

**C11. "Left out, not counted as zero" said 4 times** (MR-09, MR-10, MR-12; `MatchupResults.tsx:140, 163-164`). Example: `Projection is incomplete because one or more rostered players have no statistics for the selected production-rate period. Available player statistics are included; missing statistics are not counted as zero.`
- A **(rec)**: shorten the longest (`** Some players have no statistics for the selected production period. Their numbers are left out, not counted as zero.`), keep the rest.
- B: merge all three into one note.
- C: leave.

**C12. Trim the longer explanatory notes** (ST-18, TL-08, TL-19, TL-29 rest, SN-24, SN-25, SN-40, SN-53). Examples: `Counting stats filter on per-game values (Sort by: Normalized). Every condition must match.` (`statFilters.ts:98-106`, `FiltersPanel.tsx:154`); `Player Rater columns aren’t shown for a window: they are season figures. Every number here, goalies included, is the sum of games actually played in the window; nothing is estimated.` (`Evaluator.tsx:541`).
- A **(rec)**: trim only where the sentence repeats the control beside it: SN-40 (drop the `(Sort by: …)` parentheses and show `Every condition must match.` only with 2+ conditions), ST-18 (confirm repeats the section text), TL-19.
- B: trim all eight as the audit proposes.
- C: leave.
Blast: `filtersPanel.test.tsx`, `statFilters.test.ts` (SN-40, SOT 865); `evaluatorWindow*.test.tsx` assert SN-25 (`combined season game file isn’t available`, and smoke 1080 asserts it is absent); `healthStatusReset.test.tsx` (ST-18).

**C13. Plain wording for native confirm dialogs** (MP-05, MP-26, ST-18, LN-08). `hypothetical changes` and `working roster` are internal terms (`Matchup.tsx:93`, `matchupScope.ts:49`). `Revert lineup changes?` (`Lineup.tsx:289`) is **your wording** (SOT 201, "round 13") and smoke-asserted (smoke-test.mjs:1258); the audit missed that.
- A **(rec)**: rewrite MP-05 and MP-26 in plain words (`edits and lineups`); leave LN-08.
- B: also rewrite LN-08 (edits smoke 1258 and SOT 201).
- C: leave all. (Replacing `confirm()` with an in-app dialog is a functional change: out of scope.)

**C14. Toast grammar and punctuation** (MP-06, AC-02). Period: `Lineup saved.` (`Lineup.tsx:346`), `Roster updated.` (`Trades.tsx:112`), `New matchup started.` (`Matchup.tsx:100`). No period: `Settings saved`, `Roster cleared` (asserted), `Synced from My Team` (owner-confirmed). Grammar: `Moved to IR: {name}` (`cardActions.ts:60`) vs `Added {name}`.
- A **(rec)**: drop the period on the three; `Moved to IR: {name}` → `{name} moved to IR`. No test asserts these toasts.
- B: add periods everywhere.
- C: leave.

**C15. Names for "commit these roster changes"** (PA-02, PA-03, GA-01, TL-05). `Confirm Roster` (`PendingAdds.tsx:82`, asserted by `bulkAddRoom.test.tsx:66`, SOT 23 and 178), `Update Roster` (Guided Add and Trade Lab; smoke 2388), `Confirm`. Also `Don’t Add` / `Keep` (`PendingAdds.tsx:93-94`): `Keep` is ambiguous.
- A **(rec)**: leave the three action names (different steps); change only `Keep` → `Go Back`.
- B: unify to one name.
- C: leave.

**C16. Start-up and error tone** (DS-01, DS-02, DS-03, SH-07). `Saved data was unreadable and has been reset.` (`appState.ts:732`) sounds alarming and says nothing about consequences; `Browser storage is unavailable; changes won’t be saved.` (start-up) and `Changes can’t be saved in this browser (storage is blocked or full).` (SH-07) describe one condition twice.
- A **(rec)**: `Your saved data couldn’t be read, so the app started fresh.`; one wording for the two storage messages. `appState.test.ts:96` matches `/unreadable/`: keep that word or edit the test.
- B: only the apostrophe fix (B2).
- C: leave.

**C17. Roster and import messages: warmth and clarity** (RO-20, RO-14, RO-08, RO-26, PA-01, MP-08).
- `No Players Yet` + `Search above, or paste {your} whole roster from {your league site}.` (`Roster.tsx:262-263`), leaves out `Upload Image`. Proposal: `No players yet` / `Search above, paste your roster, or upload a screenshot from your league site.`
- `{n} need a look` (`Roster.tsx:417`): informal; proposal `{n} to review`.
- Paste hint `Paste {owner} roster page - player names detected automatically` (`Roster.tsx:278`): spaced hyphen. **SOT 141 records it as your wording (2026-11-21)**; proposal `Paste your roster page. Player names are detected automatically.` Not smoke-asserted (the paste *aria-label* `Paste player names` is, and stays).
- `Your upload has {n} player(s) more than fit` (`PendingAdds.tsx:79`) → `{n} player(s) from your upload didn’t fit`.
- A **(rec)**: apply the first, second and fourth; ask-first on the paste hint.
- B: apply all four.
- C: leave.

---

## Section D: keep as is, and blast radius

### Protect (do not change without editing the assertion)

| Text | Where asserted |
|---|---|
| Lineup heading `{n} of {m} scheduled games fit your lineup` (regex `of \d+ scheduled games fit your lineup`), `games fit your lineup`, `What changed` | smoke-test.mjs:824, 843, 1325, 1330 |
| Roster tab `Roster` (h2), tabs `Search Players` / `Upload Image` / `Paste Roster`, aria `Search players`, `Paste player names`, `Collapse player tools`, buttons `Add Players`, `Clear Roster`, `View Lineup` | smoke 722-750, 1687, 3687-3719; **CLAUDE.md names the Lineup heading, Roster tab and paste label** |
| `Screenshots are read on your device and never uploaded.` | smoke 728 (exact) |
| Clear Roster dialog (`Remove all {n} players from your roster? This can’t be undone. Your league settings are kept.`, `Remove all`, `Roster cleared`) | smoke 3638-3676, `clearRosterDialog.test.tsx` (so `Remove all 1 players` stays) |
| Settings: `Still needed: …. Press save to confirm.` (lower-case `save`), `Discard your unsaved league settings changes?`, `Save League Settings`, `Discard changes`, `Restore Defaults`, tooltip `League Settings is incomplete: …` | smoke 770-815; `setupGaps.ts:70` |
| `Reset Custom Player Health Statuses` (heading) and `Reset All Custom Health Statuses` (button) | smoke 3286-3287, `healthStatusReset.test.tsx:20-39`, SOT 1202 |
| `Revert lineup changes?` | smoke 1258, SOT 201 (owner wording) |
| `Not projected` inside `#mp-breakdown`; `Simulate Matchup`, `New Matchup`, `Matchup Projections`, `Saved Opponent Team` | smoke 2790-2955 |
| `Simulate Trade`, `Update Roster`, `Edit Trade`, `Goalies aren’t projected` in `.tl-production` | smoke 2354-2460, 2651 |
| `per game played`, `per 60 minutes`, `Normalized to N GP`, `+ Add condition`, menu items `Regular Stats` / `Normalized Stats` (+ `Only`), `No NHL games` | smoke 33, 416-462, 531, 860, 871-882 |
| `Add your roster to use Roster Max benchmark` (capital `Max`) | `evaluatorRosterMax.test.tsx`; **your verbatim copy, SOT line 70** |
| `Light-Night Games`, `You have players on this team`, `Opponent Teams`, `Add Team`, `Playoff Planner`, `NHL data` footer | smoke 543, 634, 653, 816 |
| `Missing from Player Data` badge text | `rosterList.test.tsx:190` |
| aria `Preferred: …` on the star, `Search players`, `Team name` | smoke 2846-2870, 723, 2237 |

### Keep as is (correct, useful, owner-confirmed)

- Essential feedback in the shipped tone: `Lineup saved.` aside, the confirm/cancel flows, `Roster is full. Drop or move a player to IR.`, `Your roster changed. Please confirm again.`, `Only this day changes.`.
- Owner-written copy: About paragraphs, `No position slots entered` dialog (SOT 2026-12-10), `Roster is already synced with My Team` / `Synced from My Team`, the Contact intro, `Put in at {seat}` (SOT line 223 marks it confirmed; the audit's LN-38 suggestion is dropped).
- All 258 essential-feedback rows and the 44 Lineup / 29 Trade Lab rows marked Keep in the audit.

### Out of scope here (functional or product decisions, not copy)

- Replacing native `confirm()` (Settings, Matchup, Trade Lab, Lineup) with in-app dialogs, as was done for Clear Roster.
- Making tooltip-only definitions (`PR7`, `POS RK`, `%ROST`, sort hints) visible on phones.
- Showing the Insights module's text (not rendered; it uses `hasn't`, `his`).

### Docs to update with any accepted change

`docs/PROJECT_SOURCE_OF_TRUTH.md` quotes many of these strings: lines 23, 52, 54, 79, 141, 178, 186, 201, 203, 319, 337, 853, 865, 1149, 1202. CLAUDE.md requires the SOT edit in the same commit. After any copy change run `npm run typecheck`, `npm test`, `npm run build`, the data check, and the browser check at 390 and 360 px.

### Audit corrections found while verifying

- Smoke asserts `Revert lineup changes?` (LN-08) and the button `Reset All Custom Health Statuses` (ST-17); the audit did not list either.
- `evaluatorWindow.test.tsx:133` asserts the ISO date `Stats run through 2026-11-30` (SN-29/TL-22).
- Paste hint (RO-08), Roster footer (RO-24), the day-editor note (LN-14) and `Roster Max` (SN-27) are owner-specified in the SOT, not plain defects.
- Current line numbers differ slightly from the audit (for example the Trade Lab empty state is `Trades.tsx:69`, not 70-72); the numbers above are current.

---

## Section E: implementation order, by user impact

| Order | Group | IDs | What users notice | Size |
|---|---|---|---|---|
| 1 | Fix raw internals and typos | B1, B2, B3, B4, B5 | Real errors: ISO dates, `espn-123` ids, HTTP text, `Non projected` | Small to medium: ~10 strings, 4 tests (`evaluatorWindow`, `matchupBreakdown`, + SOT lines) |
| 2 | Remove clutter | A1-A9 | Less duplicate text; mostly hover-only | Small: 9 deletions, no test edits expected, re-run smoke for A9 |
| 3 | Consistency fixes with no owner-copy conflict | B6, B8, B9, B10, B11, B12 | `league settings` casing, stale `2027`, `1 games`, `0 lines…` | Small: ~12 strings, SOT lines 52, 54 |
| 4 | Touch wording | B7, B13 | Hover text on phones is invisible anyway; low visibility | Small |
| 5 | Messages that affect trust | C16, C17, C13 (MP-05/MP-26/ST-18) | Start-up and import messages, confirm dialogs | Small to medium: need your wording approval |
| 6 | Vocabulary decisions | C1, C3, C4, C10, C11 | Matchup Projections and Trade Lab read more cleanly | Medium: 5-8 strings, 5 test files, SOT 319, 845, 1149 |
| 7 | Naming polish | C2, C6, C7, C8, C14, C15 | Little: names are already understandable | Small each; C2/C6 touch more tests |
| 8 | About copy | C9 | One new sentence; your copy | Tiny |
| 9 | Optional trims | C12, C5 | Marginal | Small |

**Low value, safe to skip:** C2, C5, C6, C7, B12 (ST-07 and AC-04), `Last X days` placeholder (SN-21), `Did you mean?` (RO-16), `Put in` vs `Start` (LN-38, dropped), toast periods if C14 is not important to you.

If you only decide five things: **A1-A8 (yes/no), B3-B5 (raw data), C1 (NP vocabulary), C16 (start-up message), C13 (confirm wording).**
