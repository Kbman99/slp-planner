# SLP Planner

Desktop app (Windows + macOS) for a school speech-language pathologist: caseload, student pages, IEP meetings, evaluations, progress reports, session logging (single and group), session tracker, billing notes, contact logs and availability. It recreates the "SLP planner" Google Sheet.

## Download

Get the latest installer from **[Releases](https://github.com/kbman99/slp-planner/releases/latest)**:

- **Windows:** `SLP-Planner-Setup-x.y.z.exe` (installs and updates itself). `SLP-Planner-Portable-x.y.z.exe` runs without installing, but doesn't auto-update.
- **Mac:** `SLP-Planner-x.y.z-mac.dmg` (Intel and Apple Silicon).

Unsigned builds show a warning the first time they open:
- Windows: SmartScreen → **More info → Run anyway**.
- Mac: right-click the app → **Open**, or System Settings → Privacy & Security → **Open Anyway**.

## Data, privacy and backups

- Everything stays on the computer in a SQLite database in the app's data folder. The first change each day also snapshots it to `backups/`, and the last 30 are kept.
- **App lock** (Settings): asks for a password on start and after idle time, and encrypts the data on disk (AES-256-GCM, scrypt key). A forgotten password cannot be recovered.
- **Automatic backups**: pick a folder (e.g. in Google Drive for desktop, OneDrive or iCloud Drive) and a JSON backup is written there daily. With the app lock on, backup files are encrypted with the same password.
- **Anonymous usage counts** (only after the user agrees on first launch; Settings → Privacy): every 15 minutes or so the app sends counts of fixed event names, such as pages opened, sessions logged and features used, plus the app version and Windows/Mac. It never sends names, notes, dates or typed text, and it has no install ID. Settings → Privacy shows exactly what's waiting to be sent.
- **Bug reports & feedback** (🐞 / 💬 at the bottom of the sidebar): the user sees exactly what's included before sending. Technical details are counts and versions only. A screenshot is never included unless the user ticks the box, and the dialog warns that it may show student names.
- **Import**: Settings → *Import from the Google Sheet planner* takes a link-shared Google Sheet or an `.xlsx` download of a sheet laid out like the original planner.

## Backend (`server/`)

A Cloudflare Worker at `https://slpplanner.kbdot.dev` receives usage counts (D1 + Workers Analytics Engine) and reports (D1, with an email notification). It doesn't store IP addresses. The dashboard is at `/admin` (user `admin`, password in the `ADMIN_PASSWORD` Worker secret). See `server/README.md`. Deploy with `cd server && npm run deploy`.

## Development

```sh
npm install
npm run dev        # browser preview at http://localhost:5173 (data in localStorage)
npm run app        # build and run inside Electron (real SQLite storage)
npm run typecheck
```

## Releasing an update

```sh
npm run release            # 1.0.0 → 1.0.1 (or: npm run release -- minor)
```

This bumps the version, tags it and pushes. GitHub Actions (`.github/workflows/build.yml`) then builds the Windows and Mac installers and publishes them as a GitHub Release. Installed apps check that release feed every few hours, download the update in the background, and offer **Restart to update** (otherwise it installs on the next quit).

- Windows auto-update works with the installer version.
- **macOS only auto-updates signed apps.** Add these repository secrets to sign and notarize: `MAC_CERT_P12_BASE64` (Developer ID Application certificate, base64 .p12), `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Until then, Mac users download new versions from Releases.
- Running the workflow manually ("Run workflow") builds installers as artifacts without publishing.
