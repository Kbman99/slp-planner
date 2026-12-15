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

Keep the soft accent-to-rose wash on navigation. The compact rail reveals labels and section links over the page, with a pin for a persistent panel. Keep Pip small and preserve the existing artwork. Use quiet neutral surfaces, tabular times, short headings and hairline dividers for daily work. See [the rollout brief](docs/tempo-rollout.md) and the screen tokens in `src/tempo.css`.

<!-- impeccable:design-map -->
Name: SLP Planner
Colors: primary: violet-accent #7c5cfa; secondary: done-green #2fa36b; tertiary: makeup-amber #e59a1a; neutral: lavender-sunken #f2f3f8; tertiary: danger-red #d9435b; neutral: ink #262738 (+6 more in the sidecar)
Fonts: Nunito (headline, title, title-small, name, body, input, label)
Spacing: xs 4px, s 8px, m 12px, l 16px, xl 20px, xxl 24px, section 36px, gutter 40px
Radius: s 8px, m 12px, l 16px, pill 999px, round 50%
North Star: "Tempo"
Rules:
- The One Voice Rule. Violet is the only accent.
- The Status Means Status Rule. Green means done, amber means owed, red means danger.
- The Mix-From-Accent Rule. Accent tints are always `color-mix` of the live accent with the ground, never hard-coded, because the user can change the accent.
- The Words-Plus-Color Rule. Urgency is always written, then tinted: "Overdue · 11/9" or "Overdue · Sun 11/29 · 10 days late" in danger ink, "Due Sat 12/19 · in 10 days" in amber ink when within 14 days, plain "Due Mon 2/8" otherwise.
- The Accents-Are-Not-Statuses Rule. Neither an accent preset nor a category hue may be green, amber or red.
- The Heavy Numbers Rule. Counts and values are set at 800 in ink inside muted 600 sentences ("14 of 22 logged"), always with tabular figures (set globally on the root).
- The One Family Rule. Nunito only.
- The Sunk-Not-Stacked Rule. Separate regions by tone and hairlines, not by shadowed cards.
Elevation:
- Lift: 0 1px 2px rgba(43, 40, 56, 0.06)
- Accent Glow: 0 4px 12px color-mix(in srgb, var(--accent) 24%, transparent)
- Focus Halo: 0 0 0 3px var(--accent-soft)
- Pop: --shadow-pop
Don't:
- Don't use green, amber or red for anything but done, owed and danger.
- Don't add a second accent hue or a second typeface.
- Don't put shadows on cards or tiles at rest; Pop is for floating layers only.
- Don't use emoji as icons; use lucide-react line icons.
- Don't open a working surface on a grid of colored stat cards or a log table; lead with the schedule or the work due today.
- Don't use a category hue outside Availability and timed Calendar events, or at full strength.
- Don't use bounce or elastic easing; ease out.
- Don't celebrate a routine action with confetti.
Map: src/lib/defaults.ts
Map: src/components/AvailabilityBrushes.tsx
Map: src/lib/evals.ts
Full: .impeccable/design-full.md (read a section when you need its detail)
