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

<!-- impeccable:design-map -->
Name: SLP Planner
Colors: primary: violet-accent #7c5cfa; secondary: done-green #2fa36b; tertiary: makeup-amber #e59a1a; neutral: lavender-sunken #f8f3f9; tertiary: danger-red #d9435b; neutral: ink #2b2838 (+6 more in the sidecar)
Fonts: Nunito (headline, title, title-small, name, body, input, label)
Spacing: xs 4px, s 8px, m 12px, l 16px, xl 20px, xxl 24px, section 36px, gutter 40px
Radius: s 8px, m 12px, l 16px, pill 999px, round 50%
North Star: "The Quiet Checklist"
Rules:
- The One Voice Rule. Violet is the only accent.
- The Status Means Status Rule. Green means done, amber means owed, red means danger.
- The Mix-From-Accent Rule. Accent tints are always `color-mix` of the live accent with the ground, never hard-coded, because the user can change the accent.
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
- Don't open a working surface on a grid of colored stat cards or a log table; the day and the checklist come first.
Do:
- Do keep one filled violet button per view and express every other accent use as a line, tint or accent-ink text.
- Do derive accent tints with `color-mix` from the live accent so a customized palette stays coherent.
- Do set counts at 800 in ink inside muted 600 sentences, with tabular figures.
- Do separate regions with the lavender sunken tone and 1px hairlines before reaching for a card or a shadow.
- Do round by size: 8px controls, 12px buttons and rows, 16px cards and tiles, circles for checks.
- Do reserve motion for state change and completion, ease-out at 0.15s for states, and honor reduced motion.
- Do keep Pip (the speech-bubble mascot, `components/Mascot.tsx`) to moments: the Dashboard greeting, week complete, no-school weeks, empty states and done quarters; never as decoration on working rows.
- (+1 more)
Full: .impeccable/design-full.md (read a section when you need its detail)
