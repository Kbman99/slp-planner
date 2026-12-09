---
name: SLP Planner
description: A calm desktop planner for school speech-language pathologists; the day first, one violet accent, checklists that tick themselves off.
colors:
  violet-accent: "#7c5cfa"
  done-green: "#2fa36b"
  done-green-soft: "#e7f6ee"
  done-green-ink: "#1f7a4e"
  makeup-amber: "#e59a1a"
  makeup-amber-soft: "#fdf3e1"
  makeup-amber-ink: "#8f5600"
  danger-red: "#d9435b"
  danger-red-soft: "#fce9ed"
  danger-red-ink: "#b02a42"
  white-ground: "#ffffff"
  warm-ground: "#fffcfa"
  lavender-sunken: "#f8f3f9"
  hover-wash: "#faf5fa"
  ink: "#2b2838"
  muted-ink: "#6e6a7c"
  faint-ink: "#a7a3b6"
  hairline: "#efe9f3"
  hairline-strong: "#e0d8e8"
  night-ground: "#19151f"
  night-sunken: "#201b28"
  night-surface: "#221d2b"
  night-ink: "#ecebf3"
  night-muted: "#a7a2b9"
  night-hairline: "#2f2a3b"
typography:
  headline:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  title:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "20px"
    fontWeight: 800
    lineHeight: 1.3
    fontFeature: "tnum"
  title-small:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "17px"
    fontWeight: 800
    lineHeight: 1.3
    fontFeature: "tnum"
  name:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.4
    fontFeature: "tnum"
  body:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.5
    fontFeature: "tnum"
  input:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: "Nunito, Segoe UI, system-ui, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: 1.4
    fontFeature: "tnum"
rounded:
  s: "8px"
  m: "12px"
  l: "16px"
  pill: "999px"
  round: "50%"
spacing:
  xs: "4px"
  s: "8px"
  m: "12px"
  l: "16px"
  xl: "20px"
  xxl: "24px"
  section: "36px"
  gutter: "40px"
components:
  button-primary:
    backgroundColor: "{colors.violet-accent}"
    textColor: "{colors.white-ground}"
    rounded: "{rounded.m}"
    padding: "8px 16px"
    typography: "{typography.body}"
  button-secondary:
    backgroundColor: "{colors.white-ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "8px 16px"
  button-secondary-hover:
    backgroundColor: "{colors.hover-wash}"
  button-small:
    rounded: "{rounded.s}"
    padding: "4px 11px"
  input-field:
    backgroundColor: "{colors.white-ground}"
    textColor: "{colors.ink}"
    rounded: "{rounded.s}"
    padding: "7px 11px"
    typography: "{typography.input}"
  segmented-switch:
    backgroundColor: "{colors.lavender-sunken}"
    textColor: "{colors.muted-ink}"
    rounded: "{rounded.m}"
    padding: "3px"
  card:
    backgroundColor: "{colors.white-ground}"
    rounded: "{rounded.l}"
    padding: "12px 20px 18px"
  nav-item:
    textColor: "{colors.ink}"
    rounded: "{rounded.m}"
    padding: "8px 12px"
  nav-item-active:
    backgroundColor: "{colors.white-ground}"
    textColor: "{colors.violet-accent}"
  day-tile:
    backgroundColor: "{colors.white-ground}"
    rounded: "{rounded.l}"
    padding: "12px 16px"
  check-circle:
    backgroundColor: "{colors.white-ground}"
    rounded: "{rounded.round}"
    size: "28px"
  count-pill:
    backgroundColor: "{colors.makeup-amber-soft}"
    textColor: "{colors.makeup-amber-ink}"
    rounded: "{rounded.pill}"
    padding: "1px 9px"
---

# Design System: SLP Planner

## Overview

**Creative North Star: "The Quiet Checklist"**

The app reads like a personal to-do list rather than an administrative database. The first view of the working surface is the school day and the week: a strip of five day tiles and a single checklist of who still needs a session, ticked off by logging. Everything else (tables, reports, filters) sits one switch away. The ground is white, the sidebar and selected states sink into a soft lavender-gray, and hairlines separate things instead of boxes stacked on boxes.

Density is moderate and desk-oriented (desktop, 1280–1920 wide, a 40px page gutter). Type is one rounded humanist sans (Nunito, self-hosted, variable 200–1000) carried at heavy weights for names, numbers and titles, with tabular figures everywhere so counts never jitter. Color is disciplined: one violet accent for the primary action, today, selection and focus; green only for done; amber only for makeups owed; red only for danger and overdue. Small celebration is allowed exactly where work completes: a check pops, four dots burst, the day tile fills.

Both themes are first-class. Dark mode is a set of overrides on the same semantic tokens (night ground, raised plum surfaces, lightened status inks), never a separate design. The accent palette is user-customizable in Settings and is set inline on the app root, so every accent-derived tint is computed with `color-mix` from whatever accent the user chose.

**Key Characteristics:**
- White ground, lavender-gray sunken layer, hairline separation.
- One violet accent; status colors are semantic and never decorative.
- Nunito throughout, weight 800 for titles, names and numbers; tabular figures.
- Generous rounding: 8px controls, 12px buttons and rows, 16px cards and tiles, full circles for checks.
- Flat at rest; one popover shadow; motion only for state change and completion.

## Colors

A near-monochrome lavender-gray world with a single saturated violet and three semantic status hues, each shipped as a solid, a soft tint and a readable ink.

### Primary
- **Violet Accent** (`violet-accent`): the one filled button per screen, the active page tab underline, today's day name, the selected day tile, ticked checklist circles, focus rings and text links. Derived tints: accent-soft (9% into the ground; 18% in dark) for selected rows and tiles and the input focus halo; accent-line (28%; 40% in dark) for hover borders and text selection; accent-ink (82% toward black; 55% toward white in dark) for accent-colored text so it stays legible.

### Secondary
- **Done Green** (`done-green`, soft `done-green-soft`, ink `done-green-ink`): completed sessions, the done mark on a full day tile, the "everyone's seen" mark. Never used for buttons or emphasis.

### Tertiary
- **Makeup Amber** (`makeup-amber`, soft, ink): makeups owed and their count pills; warnings. **Danger Red** (`danger-red`, soft, ink): destructive actions, error banners, overdue pills.

### Neutral
- **White Ground** (`white-ground`): page background and card/tile surfaces.
- **Lavender Sunken** (`lavender-sunken`): sidebar, segmented switch track, hints, the missed-session mark.
- **Hover Wash** (`hover-wash`): row and secondary-button hover.
- **Ink** (`ink`): body text and headings. **Muted Ink** (`muted-ink`): secondary lines, field labels, inactive tabs, nav icons. **Faint Ink** (`faint-ink`): placeholders and the dot separators in summary lines.
- **Hairline** (`hairline`): card borders, row dividers, the page-tab baseline. **Hairline Strong** (`hairline-strong`): control borders and unticked check circles.
- **Night set** (`night-ground`, `night-sunken`, `night-surface`, `night-ink`, `night-muted`, `night-hairline`): the dark-theme overrides of the same roles; status softs darken (#16302a, #36290f, #3b1c25) and inks lighten (#72d7a5, #f2c062, #ff9aad).

### Named Rules
**The One Voice Rule.** Violet is the only accent. One filled primary button per view; every other accent use is a thin line, a tint or accent-ink text.

**The Status Means Status Rule.** Green means done, amber means owed, red means danger. None of them is ever used to decorate, categorize or brighten a screen.

**The Mix-From-Accent Rule.** Accent tints are always `color-mix` of the live accent with the ground, never hard-coded, because the user can change the accent.

## Typography

**Display Font:** none (no separate display face)
**Body Font:** Nunito (self-hosted woff2, variable 200–1000; fallback Segoe UI, system-ui, -apple-system, sans-serif)

**Character:** One soft, rounded sans does everything; hierarchy comes from weight and size, not from a second family. Heavy weights (750–800) on short things (titles, names, numbers, active nav) give the friendly, confident tone; body text sits at 600 so muted lines stay readable.

### Hierarchy
- **Headline** (800, 28px, 1.15, -0.01em): the page title in the page header only.
- **Title** (800, 20px): section headings on the working surface ("Today", "Still to see this week") and the Log session panel heading.
- **Title Small** (800, 16–17px): card titles, sub-section heads, dialog sub-heads.
- **Name** (700, 16px): student names in checklist rows.
- **Body** (600, 15px, 1.5): base size on the root; summary sentences and meta text in muted ink. Numbers inside it go to 800 in ink.
- **Input** (500, 14.5px): text inside fields, selects and textareas.
- **Label** (700, 13px): field labels (muted), small buttons, day-tile meta (600), count pills (800).

### Named Rules
**The Heavy Numbers Rule.** Counts and values are set at 800 in ink inside muted 600 sentences ("**14** of **22** logged"), always with tabular figures (set globally on the root).

**The One Family Rule.** Nunito only. Hierarchy is weight and size; no second typeface, no all-caps labels.

## Layout

A fixed 236px sunken sidebar and a scrolling main column. Pages open with page tabs (54px tall band, 40px side padding, 28px between tabs, hairline baseline), then a page header (28px top, 40px sides) that wraps titles and summary on the left and actions pushed right. Content runs full width inside the 40px gutter; there is no centered max-width container.

The Sessions working surface is a five-column day strip (12px gaps, 32px below) over a two-column body: a fluid main checklist and a 340px side column (40px gap) for makeups and recent logs, separated by a hairline. Below 1180px the side column drops under the main column and loses its divider. Card grids use auto-fit columns of at least 280px with 20px gaps; the dashboard collapses to one column below 960px.

Spacing is a loose 4px-based rhythm: 4/8/12/16/20/24 inside components, 32–36px between sections, 40px for the page gutter and column gap.

## Elevation & Depth

Flat by default. Depth is tonal: the sidebar and switch tracks sink into lavender-gray, raised selections return to the white surface. Shadows are small and functional.

### Shadow Vocabulary
- **Lift** (`box-shadow: 0 1px 2px rgba(43, 40, 56, 0.06)`; 0.08 on the segmented switch): the active nav item and the "on" segment, so the selected piece sits on the sunken track. Dropped in dark mode, where selection uses accent-soft instead.
- **Accent Glow** (`box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 24%, transparent)`): only under the primary button.
- **Focus Halo** (`box-shadow: 0 0 0 3px var(--accent-soft)`): inputs on focus, with an accent border.
- **Pop** (`--shadow-pop`: `0 12px 32px rgba(43,40,56,0.14), 0 2px 6px rgba(43,40,56,0.06)`; heavier black in dark): dialogs, menus, toasts and other floating layers only.

### Named Rules
**The Sunk-Not-Stacked Rule.** Separate regions by tone and hairlines, not by shadowed cards. A shadow means "this floats above the page" or "this is the one action".

## Shapes

Soft and round everywhere, scaled to the size of the object: 8px for inputs, small buttons and hints; 12px for buttons, nav items, rows and the segmented track (its segments 10px); 16px for cards, tables, day tiles, dialogs and the pick bar. Pills (999px) for counts and tags; full circles for checks, day marks and avatars. Borders are 1px hairlines; the only thick strokes are the 3px active page-tab underline and the 2px ring of an unticked check.

## Components

### Buttons
Tactile and plain: white with a strong hairline, a 1px press on active.
- **Shape:** gently rounded (12px); small variant 8px.
- **Primary:** accent fill, white text at 800, accent glow; hover darkens the accent 12% toward black. One per view.
- **Secondary (default):** white surface, hairline-strong border, ink at 700; hover washes the background and turns the border accent-line.
- **Quiet:** borderless accent-ink text, accent-soft on hover. **Subtle:** borderless muted text for dismiss-type actions. **Danger:** danger-ink text, danger-soft on hover; solid danger fill only for confirming destruction in dialogs.
- **Disabled:** 50% opacity, no glow. Icons are lucide-react line icons inline before the label.

### Chips
- **Count pill:** pill-shaped, 13px at 800, soft status background with its ink (amber for makeups owed, red for overdue).

### Cards / Containers
- **Corner Style:** 16px.
- **Background:** surface white (night-surface in dark).
- **Shadow Strategy:** none; see Elevation & Depth.
- **Border:** 1px hairline.
- **Internal Padding:** 16px 20px head, 12px 20px 18px body; titles at Title Small.

### Inputs / Fields
- **Style:** white surface, 1px hairline-strong border, 8px radius, 7px 11px padding, 14.5px at 500. Labels stack above at 13px 700 muted with a 5px gap.
- **Hover / Focus:** border turns accent-line on hover; on focus the border becomes accent with the 3px accent-soft halo and no outline.
- **Native checks and radios** take the accent via `accent-color`.

### Navigation
- **Sidebar:** sunken lavender column, brand at 800 16px, nav items 12px-rounded at 650 with muted 18px line icons. Hover lightens toward the surface; active returns to the white surface with accent-ink text at 800, accent icon and the lift shadow (accent-soft and no shadow in dark).
- **Page tabs:** text tabs at 750 in muted ink over a hairline; active is ink with a 3px accent underline.
- **Segmented switch:** sunken track, muted segments; the "on" segment is a white chip with the lift shadow.

### Day Strip (signature)
Five equal tiles (16px radius, hairline border, 12px 16px padding): day name at 800, date and "n of m logged" meta in muted 600. Today's name is accent-ink; the selected tile takes an accent border on accent-soft. A completed day shows a 26px green circle with a white check that pops in.

### Checklist Row (signature)
Large 28px round check (2px hairline-strong ring, accent fill and white tick when checked), name at 700 16px, a muted "sessions left" note, and a quiet Log action revealed on row hover or focus. Rows are separated by hairlines, 12px-rounded on hover, accent-soft when picked. With two or more picked, a pick bar rises in (16px radius, accent-line border) carrying the group action. Logging a row moves it to the done list with a green check that pops (scale 0.6 → 1.12 → 1, 0.5s) and a four-dot burst (green, accent, amber; 0.7s). When everyone is seen, the list becomes a single 40px green check and one quiet sentence.

## Do's and Don'ts

### Do:
- **Do** keep one filled violet button per view and express every other accent use as a line, tint or accent-ink text.
- **Do** derive accent tints with `color-mix` from the live accent so a customized palette stays coherent.
- **Do** set counts at 800 in ink inside muted 600 sentences, with tabular figures.
- **Do** separate regions with the lavender sunken tone and 1px hairlines before reaching for a card or a shadow.
- **Do** round by size: 8px controls, 12px buttons and rows, 16px cards and tiles, circles for checks.
- **Do** reserve motion for state change and completion, ease-out at 0.15s for states, and honor reduced motion.
- **Do** define every new color as a light value plus a dark-theme override on the same token.

### Don't:
- **Don't** use green, amber or red for anything but done, owed and danger.
- **Don't** add a second accent hue or a second typeface.
- **Don't** put shadows on cards or tiles at rest; Pop is for floating layers only.
- **Don't** use emoji as icons; use lucide-react line icons.
- **Don't** open a working surface on a grid of colored stat cards or a log table; the day and the checklist come first.
