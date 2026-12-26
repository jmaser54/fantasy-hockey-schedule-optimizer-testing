# Approved UI Design Patterns

A reference for page-by-page design reviews. Internal only: never linked from or shipped with the website.

Last reviewed: 2026-12-26.

**Status labels**
- **Approved**: the owner said so explicitly. Follow it.
- **Observed**: how the reference page is built today, measured in the browser. A fact, not a site-wide rule. Ask the owner before applying it elsewhere as a requirement.
- **Unreviewed**: built from this reference, not yet reviewed by the owner.

## Approved (owner, 2026-12-24)

1. **The Player Stat Corrections page is the first visual and interaction reference** for new pages of its kind.
2. **Its Back button** is the pattern to keep. Do not replace it with a generic browser-style control or redesign it independently.
3. The Player Stat Corrections page itself is not to be redesigned or otherwise changed as part of using it as a reference. (The owner asked for its staged editing and its own reset on 2026-12-25; Back, page, cards and tiles are as they were.)

Nothing else below is approved as a standard.

## Reference page: Player Stat Corrections (Observed)

- **Component:** `src/ui/MatchupProjections.tsx` (`MatchupProjections`), opened by the pencil on a skater's row in the Category Breakdown (`src/ui/MatchupResults.tsx`, its only consumer). On screen its eyebrow reads "Matchup Projections".
- **Styles:** `src/styles.css`, the `.mpj*` rules. **Dialog:** `src/ui/ConfirmDialog.tsx` with the site's `.confirm-*` rules.
- Measured on the deployed Testing site at 1280, 1024, 820, 390 and 360px (Chromium, emulated devices).

### Back button (`.mpj-back`; the pattern itself is Approved, the figures are what it is today)

| | |
|---|---|
| Content | `‹` (hidden from screen readers) and "Back" |
| Look | Plain text: `--accent` (#0b6bcb), 14px, regular weight as rendered; no border, background or underline |
| Size | 52 x 36px (minimum height 36px); padding 8px 10px 8px 0, so the text starts on the page's left edge |
| Place | First thing on the page, at its left edge, on the action row; 10px above the header |
| Behavior | Replaces the page with the one it was opened from, at the same scroll position, with focus on the control that opened it |
| Focus | 2px `--accent` outline, offset -2px |
| Hover, pressed | No change besides the pointer |

The stylesheet asks for weight 600, but `.mpj button { font: inherit }` wins, so it renders as 400. Left as it is.

### Page and header

- Replaces the whole results view (not a dialog). One centered column, at most 640px wide, 10px between blocks: 640px wide on desktop and tablet, the full width less 12px a side on phones.
- On opening it scrolls to its top, 56px clear of the sticky navigation, and focuses the heading.
- Action row (`.mpj-bar`, since 2026-12-25, as on the page below): Back at the left; **Reset Stat Adjustments** and then Save at the right.
- Header (`.mpj-head`): eyebrow, then the player's name, then two context lines.

| Text | Style |
|---|---|
| Eyebrow (`h2`) | 11.5px, 700, uppercase, letter-spacing .12em, `--accent` |
| Name (`.mpj-player`) | 26px, 700, letter-spacing -.02em, line height 1.15 |
| Context (`.mpj-context`) | 13px, `--muted` |
| Card heading (`.mpj-date`) | 15px, 650 |

### Cards, buttons, inputs

- **Card** (`.mpj-game`): `--surface`, no border, radius 14px, `--shadow`; page background `--bg`. Header at least 48px high, padding 13px 14px, or 13px 18px from 640px.
- **Small button** (`.btn.small.mpj-reset`): 32px high with a mouse, 40px on touch; 13px, `--muted` text, `--border` outline, no fill. Disabled: 50% opacity.
- **Primary button** (`.btn.primary`): `--accent` with white text. **Danger button** (`.btn.danger`): the confirming action of a reset.
- **Inputs:** text controls are 16px on touch devices, so iPhones do not zoom in on focus.
- **Dropdowns:** the page has none. The site's nearest one is `.filters-field select`: 34px high, `--border`, radius 8px, 14px.
- **Edited value:** `--accent` text on `--accent-soft`.

### Confirmation dialog

- Centered over a dimmed page: 18px bold title, 14.5px muted message, buttons at the right (at least 42 x 110px; equal widths on phones).
- Cancel comes first and has the initial focus. Escape and a click outside also cancel. Tab stays on the buttons. Focus returns to the button that opened it.

### Screen sizes

- The layout is one column at every width; only the side padding, touch heights and tiles per row change. No horizontal scrolling at any measured width.

## Validation (2026-12-25, Unreviewed)

The owner specified the behavior and a muted, softened red (`PROJECT_SOURCE_OF_TRUTH.md`, "Staged editing"); these figures await review. Used on Player Stat Corrections only.

- **Colors** (`--fix*` on `.mpj`): text #8f3f3a, outline #cb8f8a, fill #fdf5f4. Not the site's alert color (`--bad`).
- **Field to correct** (`.mpj-tile.invalid`): that outline (1.5px) and fill, with a 14px "!" circle at its top right, so it is not color alone. Size and type do not change.
- **List of problems** (`.mpj-errors`): directly under the header, only while there are any; one line each, "**Statistic**, game: message", 13px, same colors. No message beside a field.

## Pages built from this reference (Unreviewed)

### Individual Player Production Rates (2026-12-24, renamed 2026-12-25)

`src/ui/PlayerAdjustments.tsx`, `.ipa*` in `src/styles.css`. The page's content and behavior follow the owner's specification (`PROJECT_SOURCE_OF_TRUTH.md`, "Player timeframes"); its look awaits review.

- **Reused as they are:** page width and spacing, Back, the small reset button, name and context text styles, cards, the confirmation dialog.
- **Requested by the owner after the first review (2026-12-24, PP-010 to PP-014); this way of doing it awaits review:**
  - **Secondary buttons that need noticing** (`.btn.mp-soft`: Set Player Production Rates and the two resets on the results page, Reset Stat Adjustments on Player Stat Corrections): 1.5px outline and 7% tint of `--accent`, normal text color. Clearly a control, clearly not the primary one.
  - **Row text:** names 15px, dropdown text 13.5px (they were 14px, and 14px or 16px on touch).
  - **Dropdown** (`src/ui/PlayerRateControl.tsx`): 142 x 32px, 40px high on touch. The day count or dates sit inside it, so a row is always one line: 41px high, 49px on touch. With a mouse, Custom Range is 297px wide and shows both date boxes. On touch and phone widths it keeps 142px and shows short dates; tapping one opens the calendar.
  - **Team switch** (`.segmented.ipa-teams`): two equal halves with the teams' names. A long name wraps; it is never cut.
- **Also new, Unreviewed:**
  - One action row: Back at the left; Save (small, primary) at the right.
  - A player with his own timeframe has an `--accent` outline and text on his dropdown; one on Matchup default is muted.
  - An unusable range turns the dropdown red, with the reason in a small note over the next row while the dropdown is in use.
  - Three buttons in the unsaved-changes dialog: Cancel, Discard, Save.
- **The button that opens it** (`.mp-adjust`, under the matchup's timeframe selector): exactly as wide as the selector.

### The matchup's two resets (2026-12-26)

The owner specified the place, order, labels and that they stay side by side (`PROJECT_SOURCE_OF_TRUTH.md`, "The matchup's two resets"); the look awaits review.

- `.mp-resets`, directly above Projected Production Rate: two secondary buttons (`.btn.mp-soft`), 13px, 8px apart, 32px high with a mouse and 40px on touch.
- Up to 480px wide: two equal halves, 44px high, each label on two lines at the same 13px.

### Saved Scenarios sort (2026-12-26)

The owner specified the type sizes, the compact width and a subtle treatment built from existing patterns; the look awaits review. Not a site-wide rule for dropdown widths: that is open for the thematic review.

- `.mp-sc-sort`: "Sort by" (14px) and the dropdown in one strip, only as wide as they need, with the surface, border and 8px radius of the Saved Scenarios bar above it (`--surface-2`, `--border`).
- The dropdown is the one from Individual Player Production Rates (`.ipa-rate`): 13.5px text, 32px high, 40px on touch; 124px wide, which holds the longest option.
