---
name: SLP Planner
description: A calm desktop planner for school speech-language pathologists; one shared schedule, quiet work surfaces and a playful navigation rail.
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
  warm-ground: "#fcfcfe"
  lavender-sunken: "#f2f3f8"
  hover-wash: "#f3f4f9"
  ink: "#262738"
  muted-ink: "#66697d"
  faint-ink: "#a7a3b6"
  hairline: "#e6e7ef"
  hairline-strong: "#d5d7e2"
  night-ground: "#171820"
  night-sunken: "#1c1d27"
  night-surface: "#20212c"
  night-ink: "#ecebf3"
  night-muted: "#a7a2b9"
  night-hairline: "#2f2a3b"
  primary-fill: "#6f53df"
  scrim-ink: "#120f18"
  accent-ocean: "#2F7BC8"
  accent-berry: "#C2408A"
  accent-coral: "#C9603E"
  accent-plum: "#8E44AD"
  accent-slate: "#56677F"
  category-slate: "#7a879e"
  category-cyan: "#2ea3bd"
  category-blue: "#4c8fd6"
  category-pink: "#e0679f"
  category-taupe: "#a5876d"
  category-plum: "#b35cc2"
  category-navy: "#3d5f95"
  category-mauve: "#9c6b84"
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
    backgroundColor: "{colors.primary-fill}"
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

## Tempo

Use the five-day week as the visual reference. Keep the clock aligned across days, including when Lens expands an interval. Give planned therapy a small pulse for each participant and make completed work visibly distinct. Name meetings and assessments in text. Reserve the separate date lane for deadlines and records without a time. Color alone never communicates status.

Keep the soft accent-to-rose wash on navigation. The compact rail reveals labels and section links over the page, with a pin for a persistent panel. Keep Pip small and preserve the existing artwork. Use quiet neutral surfaces, tabular times, short headings and hairline dividers for daily work. See [the rollout brief](../docs/tempo-rollout.md) and the screen tokens in `src/tempo.css`.

## Overview

**Creative North Star: "Tempo"**

Calendar opens on the school week. Sessions keeps daily documentation and the weekly workbench together. Tables and reports remain available for review.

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
- **Violet Accent** (`violet-accent`): the active page tab underline, today's day name, the selected day tile, ticked checklist circles, focus rings and text links. Derived tints: accent-soft (9% into the ground; 18% in dark) for selected rows and tiles and the input focus halo; accent-line (28%; 40% in dark) for hover borders and text selection; accent-ink (82% toward black; 55% toward white in dark) for accent-colored text so it stays legible.
- **Primary Fill** (`primary-fill`, `--primary`): the one filled button per view. Always `color-mix(in srgb, var(--accent) 88%, var(--scrim-ink))`, the live accent a touch deeper so white text clears 4.5:1 whatever accent the user picked; hover goes another 12% toward scrim-ink. `#6f53df` is its value for the default violet.
- **Accent presets** (`ACCENT_PRESETS` in `src/lib/defaults.ts`): Violet (default), Ocean `accent-ocean`, Berry `accent-berry`, Coral `accent-coral`, Plum `accent-plum`, Slate `accent-slate`; Settings also takes a custom color. A preset is never a green, amber or red, so the accent can never be mistaken for a status.

### Categorical (Availability and Calendar)
- **Category hues** (`category-*`, `CATEGORY_HUES` in `src/components/AvailabilityBrushes.tsx`): Slate, Cyan, Blue, Pink, Taupe, Plum, Navy, Mauve. The one secondary palette, used only to tell availability categories apart (brush swatches, painted grid cells, their legend). They carry no status: no greens, ambers or reds, and they keep clear of the default violet. They are never drawn at full strength: cells mix the hue into the surface (`color-mix(in srgb, var(--cat) var(--av-mix), var(--surface))`, 40% / soft 20% in light, 62% / soft 32% in dark) with a 1px inset edge of the hue mixed 55% toward ink, and labels on them use the hue 25% into ink. The old planner-sheet pastels in saved files are shown as the nearest curated hue. A new category takes the next unused hue.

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
- **Scrim** (`scrim-ink`, `--scrim` = scrim-ink at 48%): the backdrop behind dialogs and drawers. Always dark, in both themes, so the floating layer reads as lifted rather than washed out.

### Named Rules
**The One Voice Rule.** Violet is the only accent. One filled primary button per view; every other accent use is a thin line, a tint or accent-ink text.

**The Status Means Status Rule.** Green means done, amber means owed, red means danger. None of them is ever used to decorate, categorize or brighten a screen.

**The Mix-From-Accent Rule.** Accent tints are always `color-mix` of the live accent with the ground, never hard-coded, because the user can change the accent.

**The Words-Plus-Color Rule.** Urgency is always written, then tinted: "Overdue · 11/9" or "Overdue · Sun 11/29 · 10 days late" in danger ink, "Due Sat 12/19 · in 10 days" in amber ink when within 14 days, plain "Due Mon 2/8" otherwise. Never color alone, and done items are never toned: once finished, a date reads plain.

**The Accents-Are-Not-Statuses Rule.** Neither an accent preset nor a category hue may be green, amber or red.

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

A 68px navigation rail with a temporary expanded panel and a scrolling main column. Pinning the panel reserves space when the viewport allows it. Pages open with page tabs (54px tall band, 40px side padding, 28px between tabs, hairline baseline), then a page header (28px top, 40px sides) that wraps titles and summary on the left and actions pushed right. Content runs full width inside the 40px gutter; there is no centered max-width container.

The Sessions working surface is a five-column day strip (12px gaps, 32px below) over a two-column body: a fluid main checklist and a 340px side column (40px gap) for makeups and recent logs, separated by a hairline. Week arrows (previous / this week / next) step the whole surface by week. Below 1180px the side column drops under the main column and loses its divider. Card grids use auto-fit columns of at least 280px with 20px gaps; the dashboard collapses to one column below 960px.

**Agenda + drawer pages** (IEP Meetings, Caseload Evals, Initial Evals): the page header carries an Agenda | Table segmented switch (`.seg`). Agenda is the default: hairline-divided rows grouped by when they are due, each with the student, the written due line and a checklist count. Opening a row or "New" slides a right-side drawer (`FormDrawer`) over a scrim instead of navigating away; the drawer holds the full form with its own Save as the one primary. Table is the dense, sortable fallback (`DataTable`).

**Goals progress view:** a fluid list of students' goals with progress bars and the side column (same 340px pattern) for what needs attention; a goal opens in `GoalDrawer`.

**Availability:** one grid of times × days drawn in three layers, each overriding the one below: the grade's schedule, then a student's own exceptions, then the planned sessions on top. A brush bar above the grid (category swatches, a Reset brush that clears back to the layer below, add category) sets what a click or drag paints.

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
- **Sidebar:** a restrained gradient from the accent through rose into the neutral surface, brand at 800 16px, nav items 12px-rounded at 650 with muted 18px line icons. Hover lightens toward the surface; active returns to the white surface with accent-ink text at 800, accent icon and the lift shadow (accent-soft and no shadow in dark).
- **Page tabs:** text tabs at 750 in muted ink over a hairline; active is ink with a 3px accent underline.
- **Segmented switch:** sunken track, muted segments; the "on" segment is a white chip with the lift shadow.

### Day Strip (signature)
Five equal tiles (16px radius, hairline border, 12px 16px padding): day name at 800, date and "n of m logged" meta in muted 600. Today's name is accent-ink; the selected tile takes an accent border on accent-soft. A completed day shows a 26px green circle with a white check that pops in.

### Checklist Row (signature)
Large 28px round check (2px hairline-strong ring, accent fill and white tick when checked), name at 700 16px, a muted "sessions left" note, and a quiet Log action revealed on row hover or focus. Rows are separated by hairlines, 12px-rounded on hover, accent-soft when picked. With two or more picked, a pick bar rises in (16px radius, accent-line border) carrying the group action. Logging a row moves it to the done list with a green check that pops (scale 0.6 → 1.12 → 1, 0.5s) and a four-dot burst (green, accent, amber; 0.7s). When everyone is seen, the list becomes a single 40px green check and one quiet sentence.

### Derived status
Evals have no hand-kept status field. Stage is worked out from the record (`src/lib/evals.ts`): Waiting on consent, In progress, Decision needed, Done, and "done" is shown by the checklist count and the date line, never a dropdown the user has to keep in step.

### Moments
Celebration scales with consequence and inversely with frequency: things done many times a day get a beat, rare milestones get the confetti and Pip.
- **Check-off** (many a day): the check pops (scale 0.6 → 1.12 → 1, 0.5s) with a four-dot burst.
- **Logo wave on save** (every session log): the sidebar logo's sound-wave bars hop once, staggered.
- **Add to caseload** (a few times a year): when a qualifying initial eval is put on the caseload, one pass of confetti from that row and Pip celebrating.
- **Goal mastered** (rare): one pass of confetti, a mastered sticker pop and a short Pip status moment ("Nice work, both of you.").
- **Re-eval done**: the checklist count completes and the row leaves the agenda; the last one turns the empty state into Pip celebrating "All re-evals done".
- **Week complete** (weekly): one pass of confetti from "Still to see", Pip in the celebrate pose, the list becomes one green check and a sentence. A streak line ("3 weeks in a row with everyone seen") joins Pip's line from two weeks up.
- **Quarter done** (Progress Reports): Pip celebrating with "<quarter> done".
- **Birthdays**: a lucide cake by the student's name and Pip celebrating on the Dashboard greeting.
- **Pip outfits by school calendar** (`dressFor` in `Mascot.tsx`): backpack in the first school week, party hat in the last, nightcap on dark-theme evenings (7pm–6am); worn wherever Pip appears, never on working rows.
- **Loading**: the app icon, the name and one rotating tip; the tip fades in (ease-out) only if loading passes 0.4s. No looping spinner or dots.
Everything else (saves, adds, edits) gets a toast or the row settling, no confetti. All of it runs once, eases out, and with reduced motion drops to the end state (confetti and the logo hop skipped; Pip's pose still carries the moment).

## Do's and Don'ts

### Do:
- **Do** keep one filled violet button per view and express every other accent use as a line, tint or accent-ink text.
- **Do** derive accent tints with `color-mix` from the live accent so a customized palette stays coherent.
- **Do** set counts at 800 in ink inside muted 600 sentences, with tabular figures.
- **Do** separate regions with the lavender sunken tone and 1px hairlines before reaching for a card or a shadow.
- **Do** round by size: 8px controls, 12px buttons and rows, 16px cards and tiles, circles for checks.
- **Do** reserve motion for state change and completion, ease-out at 0.15s for states, and honor reduced motion.
- **Do** define every new color as a light value plus a dark-theme override on the same token.
- **Do** write urgency in words with the date, then tint it; leave done items plain.
- **Do** derive status from the record instead of adding a status field.
- **Do** edit records in the right-side drawer from an agenda; keep the Table one switch away.

### Don't:
- **Don't** use green, amber or red for anything but done, owed and danger.
- **Don't** add a second accent hue or a second typeface.
- **Don't** put shadows on cards or tiles at rest; Pop is for floating layers only.
- **Don't** use emoji as icons; use lucide-react line icons.
- **Don't** open a working surface on a grid of colored stat cards or a log table; lead with the schedule or the work due today.
- **Don't** use a category hue outside Availability and timed Calendar events, or at full strength.
- **Don't** use bounce or elastic easing; ease out.
- **Don't** celebrate a routine action with confetti.
