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

- Everything stays on the computer in a SQLite database in the app's data folder. The first change each day also snapshots it to `backups/`. A restore, import or erase first saves what it replaces there as `slp-before-….json`, which opens with Settings → *Restore from backup*, and is refused if that copy can't be made. The newest 30 of each kind are kept. Erasing the planner doesn't delete any backup.
- **App lock** (Settings): asks for a password on start and after idle time, and encrypts the data on disk (AES-256-GCM, scrypt key). A forgotten password cannot be recovered. Turning the lock on or off, or changing its password, replaces everything in `backups/` with one new copy; exported files aren't touched. Automatic backups in the backup folder are re-encrypted when the lock is turned on or its password changes, and left as they are when it is turned off. Locking waits for unsaved changes: if they can't be saved, **Lock now** asks first, and an idle lock covers the planner with the password screen while it keeps trying.
- **Automatic backups**: pick a folder (e.g. in Google Drive for desktop, OneDrive or iCloud Drive) and a JSON backup is written there daily. With the app lock on, backup files are encrypted with the same password.
- **Anonymous usage data** (off until the user agrees; asked again whenever what's collected changes; one switch in Settings → Privacy covers all of it):
  - Counts of fixed event names (pages opened, tasks started and finished, features used), plus ranges worked out on the computer (minutes per day, days used per week, install age) and app version, Windows/Mac, screen size, theme and language.
  - The order of those events within one sitting, under a random session code that's created fresh each session and never reused, with seconds since the session started rounded to 5.
  - Never names, notes, dates or typed text; no install, device or account ID; the server stores no IP address or location. Settings → Privacy lists everything included and shows exactly what's waiting to be sent. Turning it off deletes anything unsent. `npm test` checks these guarantees.
- **Bug reports & feedback** (🐞 / 💬 at the bottom of the sidebar): sent only when the user sends one. Error messages have a **Report this** button that opens the same dialog with the error filled in.
  - The dialog asks for no student or family details, and won't send while the text holds a name, ID, birthday or contact from the planner (or anything shaped like an email address or phone number). One button replaces them with `[private]`. It can't catch nicknames, misspellings or descriptions, so reports still count as possibly personal.
  - Technical details are optional and can be read before sending: versions, rough record counts and recent errors. There are no screenshots.
  - The dialog says where a report goes: the developer, stored on the Cloudflare server for 90 days. See `server/README.md` for retention and deletion.
- **Error log**: recent errors are kept for 14 days in `error-log.json` in the data folder, so a report can explain a crash from before a restart. Names, IDs and contacts from the planner, quoted text, file paths, links and dates are removed before anything is written (`electron/scrub.cjs`). It never leaves the computer except inside a report the user sends.
- **Import**: Settings → *Import from the Google Sheet planner* takes a link-shared Google Sheet or an `.xlsx` download of a sheet laid out like the original planner.

## Backend (`server/`)

A Cloudflare Worker at `https://slpplanner.kbdot.dev` receives usage counts (D1 + Workers Analytics Engine) and reports (D1, deleted after 90 days, with an email that holds only a link). It doesn't store IP addresses. The dashboard is at `/admin` (password in the `ADMIN_PASSWORD` Worker secret). See `server/README.md`. Deploy with `cd server && npm run deploy`.

## Development

```sh
npm install
npm run dev        # browser preview at http://localhost:5173 (data in localStorage)
npm run app        # build and run inside Electron (real SQLite storage)
npm run app:test   # the same, on a made-up caseload in its own folder (starts fresh each time)
npm run test-data  # write that caseload to .test-data/ as a backup you can restore in Settings
npm run typecheck
```

The made-up caseload has one realistic week behind it: plans and logs match, nothing overlaps, and lunch stays clear. To see double bookings and sessions that run into lunch, add `-- --edge` to either command (`npm run app:test -- --edge`, or `npm run test-data -- --edge`, which writes `edge-caseload.json` instead).

## Releasing an update

```sh
npm run release            # 1.0.0 → 1.0.1 (or: npm run release -- minor)
```

This runs desktop typecheck and tests, bumps the version, pushes `main` and starts one GitHub Actions run (`.github/workflows/build.yml`), then waits for it. That run repeats the server and desktop checks, builds the Windows and Mac installers into a draft GitHub Release, and publishes it (which creates the version tag) once both are uploaded. Installed apps check that release feed every few hours, download the update in the background, and offer **Restart to update** (otherwise it installs on the next quit).

- Windows auto-update works with the installer version.
- **macOS:** the Mac app updates itself the same way. If a Mac finds a release but can't download or install it, the app shows a banner and Settings → About & updates with the download page and the steps below. To sign and notarize the Mac build, add these repository secrets: `MAC_CERT_P12_BASE64` (Developer ID Application certificate, base64 .p12), `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- If a job fails for no good reason, run `gh run rerun <run id> --failed`. If the code needs a fix, commit and push it, then run `npm run release -- --from-head` to release the same version without another bump.
- Running the workflow manually ("Run workflow") with **publish** off runs the same checks and keeps the installers as artifacts for 3 days without publishing.

### Mac update instructions for release notes

1. In SLP Planner, choose **Settings → Export backup (.json)** and save a copy.
2. Download the [latest Mac .dmg](https://github.com/kbman99/slp-planner/releases/latest), then quit SLP Planner.
3. Open the .dmg, drag SLP Planner into Applications and choose **Replace**.
4. Open SLP Planner from Applications. If macOS blocks it, go to **System Settings → Privacy & Security → Open Anyway**.
