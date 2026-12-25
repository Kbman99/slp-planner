# SLP Planner redesign: shared brief for every page

> **Historical note:** The `redesign` branch is merged into `main`. Keep `DESIGN.md` and `PRODUCT.md` as the current design and product rules.

Repo: C:/Users/kyleb/Documents/Code/slp, branch `redesign` (never touch `main`). Electron + React + Vite, TypeScript. Read `PRODUCT.md` first, then `.impeccable/surfaces/src-pages-sessionlogs-tsx.md` (the direction contract), then `.claude/skills/impeccable/reference/craft-floor.md` and `.claude/skills/impeccable/reference/operate.md`.

## The owner's brief (non-negotiable)
- Calm, not chaotic. Teachers deal with chaos all day; the app must not add to it. Few colors at once, few callout cards, few competing buttons, one clear next action per screen.
- Familiar app conventions at the polish of Things 3, Todoist and Headspace. Playful only through warm color, the rounded Nunito type, and satisfying moments. Never through more cards, colors or buttons.
- Spacious, not dense.

## The world (already built: see the top of `src/styles.css` and the Sessions page)
- Tokens (CSS vars on `:root, .app`, dark theme on `.app[data-theme='dark']`): `--bg --sunken --surface --text --muted --faint --line --line-strong --hover --accent --accent-soft --accent-line --accent-ink --success(-soft/-ink) --warning(-soft/-ink) --danger(-soft/-ink) --radius-s/--radius/--radius-l --shadow-pop --ease-out`. Old names (`--border`, `--tint-*`, `--text-red` ...) are aliases. Palette vars `--purple --pink --green --yellow --red --blue --orange` are the user's Customize colors: use them ONLY for data that genuinely needs categories (chart series, availability categories), never for decoration, card headers or buttons.
- One accent (violet) for the primary action, current selection and "today". Green only for done/success, amber only for "owed / due soon", red only for overdue / destructive. Nothing else colored.
- Nunito everywhere (already loaded), sentence case, no ALL-CAPS labels, no letter-spaced eyebrows, no emoji anywhere in UI text or buttons (replace with `lucide-react` icons at size 16–18, strokeWidth ~2.2, or with nothing). No colored card header bands, no side-stripe borders, no gradient text, no nested cards, no stat-tile walls.
- Shared components (src/components/Page.tsx): `<Page title subtitle stats actions>`; `<Stat value label tone?>` renders an inline summary line ("14 of 22 sessions logged · 3 makeups owed"), tone only when a number needs attention; `<Card title actions className>` is a plain white section with a hairline border and a normal heading. Buttons: `.btn`, `.btn-primary` (one per screen region at most), `.btn-quiet` (text button), `.btn-small`, `.btn-danger`, `.icon-btn`. Segmented switch `.seg` with `button.on`. Inputs `.field`, `.search`, `select.filter`. Tables via `DataTable` (styled centrally).
- Lists over cards: hairline-separated rows (`border-bottom: 1px solid var(--line)`), generous padding (12–16px), hover `var(--hover)`.
- Headings: page title 28px/800; section h2 ~20px/800; small section h3 16px/800; muted notes 14px/600.

## Rules
- Preserve every behavior, handler, `data-area` attribute and `track(...)` telemetry call. Use `useDialogs()` for confirms, never native dialogs.
- CSS: only CSS vars, no hard-coded neutrals. Edit only your own named blocks in `src/styles.css` (`/* ===== Name ===== */ ... /* ===== end Name ===== */`); other agents edit other blocks of the same file at the same time, so re-read the exact range right before every edit and never rewrite the file wholesale. Delete CSS your change makes obsolete.
- Only edit the files your task names. If you need a change in a shared file (Page.tsx, the foundation CSS at the top of styles.css, Sidebar), don't make it: describe it in your final report.
- Verify visually: start your OWN app instance (do not use port 9336, it belongs to the lead):
  `cp -r reference/design-data reference/design-data-<you>` (skip the Cache dirs if slow), then run as a long-lived service: `SLP_DATA_DIR="$PWD/reference/design-data-<you>" VITE_DEV_URL=http://localhost:5174/ npx electron . --remote-debugging-port=<your port>` (the Vite dev server at :5174 is already running; never start or stop it). Connect with the eval browser: `browser.open({ name: '<you>', app: 'http://127.0.0.1:<port>', target: 'SLP Planner' })`. The data is a synthetic caseload (14 students). Screenshot light AND dark theme (Settings > theme) for every page you change; check hover/empty states. Stop your Electron service when done.
- `npx tsc --noEmit` must pass for your files before you report (other agents' in-progress files may error; only your files matter).
- Report: what changed per page, any shared-file changes you need, open issues. Keep it short.
