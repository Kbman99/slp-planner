# SLP Planner server

Cloudflare Worker behind `https://slpplanner.kbdot.dev` that receives anonymous usage counts,
anonymous session event streams, bug reports and feedback from the SLP Planner desktop app, and
serves a small admin dashboard.

- `src/index.ts`: routing and the `/v1` API
- `src/validate.ts`: request validation (pure functions, tested in `test/`)
- `src/admin.ts`: `/admin` sign-in, routes, dashboard layout and report pages
- `src/session.ts`: admin session tokens, cookie and `next` handling (pure parts tested)
- `src/csv.ts`: CSV escaping for the admin exports (tested)
- `src/metrics.ts`: turns usage keys into UX metrics, plus rate / sample-size helpers (pure, tested)
- `src/targets.ts`: the "Needs attention" rules and their targets (edit targets here)
- `src/attention.ts`: evaluates those rules per range and version, for the dashboard and the digest (pure, tested)
- `src/journeys.ts`: turns session event streams into paths, funnels, exit pages (pure, tested)
- `src/ux.ts`: the UX metric sections of the dashboard
- `src/html.ts`: shared HTML helpers (escaping, histograms, page shell)
- `src/identifiers.ts`: removes obvious identifiers from report text (pure, tested)
- `src/retention.ts`: how long reports are kept, and deleting them (tested)
- `src/email.ts`: new-report email notification and the daily "needs attention" digest
- `migrations/`: D1 schema

## Privacy

- No IP addresses, user agents or other request headers are stored. The connecting IP is used only
  as an in-memory rate-limit key. Workers invocation logs are disabled in `wrangler.jsonc` because they
  record request headers; only the Worker's own `console` output is kept.
- Usage data is aggregated counts per day, key, app version and platform. There is no per-install
  identifier. Clients send partial updates periodically and a final update after the day ends;
  active installs are counted from one `_install_day` row per install-day (added on the first upload
  carrying `retention:install_age:*`, or on legacy final sends).
- No location is stored anywhere: not the IP address and not the country.
- Report contact details are stored only when the user typed them into the report form.
- **Reports can contain personal information.** They are free text typed by people who work with students,
  so treat the `reports` table as if it holds student information:
  - The app checks the text against the names, IDs, birthdays and contacts in the user's planner and
    won't send until they are taken out. It can't recognize nicknames, misspellings, names that aren't in
    the planner, or a clinical description that points to a student.
  - The server knows no names. It only removes text with the unmistakable shape of an email address, a
    phone number, a Social Security number, a labelled birth date or a labelled student ID
    (`src/identifiers.ts`). This is a backstop for older clients, not de-identification.
  - Screenshots are no longer accepted: blurring them could miss clinical text. Clients up to v1.5 may
    still attach one; it is dropped unread and the rest of the report is stored.
  - Only the diagnostics fields listed in `src/validate.ts` are kept.
  - Notification emails carry the report id and a link, nothing the user wrote.
- Session tracking (`/v1/session`) shows the order of steps within one sitting without any
  identifier that outlives it:
  - The client makes a random session id per app session and throws it away when the app quits.
    Nothing stored can link two sessions to each other or to an install: no IP, no user agent, no
    country, and no server-side receive time (session rows have no `created` column, and sessions
    are deliberately not written to Analytics Engine, which timestamps every datapoint).
  - Events are fixed keys from the same key catalog as usage (same regex; `_…` keys rejected) with
    whole seconds since the session started. No free text.
  - Raw session data (`sessions`, `session_events`) is kept 90 days and then deleted by a daily cron.
    The aggregated `usage_daily` counts are not affected.

## API

Every `/v1` request must send `X-SLP-Client: desktop/<semver>`; requests without it get 400.

| Endpoint | Body | Success | Rate limit |
| --- | --- | --- | --- |
| `POST /v1/usage` | `{ v: 1, day, app: { version, platform }, counts, partial?, uploadId? }` | 204 | 30/min per IP |
| `POST /v1/session` | `{ v: 1, session, day, app: { version, platform }, seq, events }` | 204 | shares the usage limit |
| `POST /v1/report` | `{ v: 1, kind, app, message, title?, expected?, steps?, category?, rating?, contact?, diagnostics?, screenshot?, page? }` | 200 `{ "id": "..." }` | 5/min per IP |

Validation is strict: unknown fields, wrong types or out-of-range values return 400 with
`{ "error": "..." }`; bodies over 64 KB (usage, session) or 3 MB (report) return 413; rate-limited requests return 429.
See `src/validate.ts` for the exact rules. Notes:

- Usage `day` must be between 35 days ago and tomorrow (UTC). Keys match
  `^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$`; keys starting with `_` are reserved for the server.
  At most 200 keys, each count an integer 1..100000. `counts` may be empty (the install was active
  but sent no events). `partial` is an optional boolean (`true` for in-progress updates during the
  day, omitted/`false` for the final send). `uploadId` is an optional random UUID used to deduplicate
  retries of the same upload.
- Session chunks: `session` is the session's random id, 22 characters `[A-Za-z0-9_-]` (16 random
  bytes, base64url). `day` is the client's local day when the session started, with the same window
  as usage. `seq` (integer 0..20000) is the index of the chunk's first event within the session.
  `events` is 1..300 `[key, t]` pairs: keys as for usage, `t` whole seconds since the session
  started, 0..172800, never decreasing within a chunk. A session arrives as several chunks (about
  every 5 minutes and at quit). Resending a chunk is harmless: events are stored per
  (session, seq) and existing ones are kept, so retries need no deduplication on the client.
- Optional report fields may be omitted, `null` or `""`. `diagnostics` is a JSON object of at most 300 KB.
  `screenshot` is accepted from older clients and ignored. Unknown `diagnostics` fields are dropped.
  `page` is the app page the report was sent from, `^[a-z][a-z0-9_]{0,39}$` (stored in `reports.page`,
  migration 0004); omitted or `null` means unknown.

Cloudflare's rate limiting binding is approximate (counters are per location and eventually
consistent), so a burst can get a few requests past the limit before 429s start.

## Storage

- **D1** `slp-planner`: `usage_daily` (upserted counts), `usage_uploads` (upload receipts from
  `migrations/0006_usage_uploads.sql`, kept 45 days for retry deduplication), `reports`,
  `report_screenshots` (JPEG bytes, only for reports received before screenshots were dropped),
  `admin_sessions` (SHA-256 of admin session tokens with created / expires / last-seen times),
  `sessions` and `session_events` (below).
- **Session tables** (`migrations/0003_sessions.sql`):
  - `sessions(session_id PK, day, version, platform, events, duration)`: one row per session,
    upserted by every chunk with `events = max(events, seq + chunk length)` and
    `duration = max(duration, last t)`. `version` / `platform` / `day` come from the first chunk
    received. Indexed on `day`.
  - `session_events(session_id, seq, key, t)`, primary key `(session_id, seq)`; inserted with
    `ON CONFLICT DO NOTHING`.
  - Retention: the cron `17 3 * * *` (UTC, `triggers.crons` in `wrangler.jsonc`) runs `scheduled()`
    in `src/index.ts`, which deletes sessions and their events with `day` before today (UTC) minus
    90 days. Test it locally with `npx wrangler dev --test-scheduled` and
    `curl "http://localhost:8787/__scheduled?cron=17+3+*+*+*"`.
- **Report retention** (`migrations/0005_report_retention.sql`, `src/retention.ts`):
  - A new report gets `delete_after` = received + `REPORT_RETENTION_DAYS` (a var in `wrangler.jsonc`,
    90 days, whole number 1..3650). The daily cron deletes reports past that date, whatever their status.
  - Reports stored before migration 0005 have no `delete_after` and are **never deleted automatically**.
    The inbox marks them "no delete date". Review them, and any duty to keep them, then delete them by hand.
  - **Hold:** set `REPORT_RETENTION_DAYS` to `"0"` and deploy. The cron then deletes no reports at all. A
    missing or invalid value does the same. Reports received meanwhile get no `delete_after`, so they need
    deleting by hand later. The cron logs "report retention: paused".
    The app's notice only allows for this when the law requires it.
  - Changing the number affects only reports received afterwards. The app tells users the number before
    they send (`REPORT_RETENTION_DAYS` in `src/components/Feedback.tsx`); a desktop test fails when the two
    differ. Versions already installed keep showing their own number, so don't raise it lightly.
  - Deleting isn't instant everywhere: D1 Time Travel can restore the database to any minute of the last
    30 days (7 on the free plan). CSV exports, and notification emails sent before they were cut down to
    an id and a link, are copies this doesn't reach.
- **Analytics Engine** dataset `slp_planner_usage`: one datapoint per usage key plus one for
  `_install_day`. `index1` = key (truncated to 96 bytes), `blob1..4` = day, key, version, platform,
  `double1` = count. Optional: without the `USAGE` binding the Worker writes D1 only.
  Query it with the [SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/), e.g.

  ```sql
  SELECT blob2 AS key, SUM(_sample_interval * double1) AS total
  FROM slp_planner_usage WHERE timestamp > NOW() - INTERVAL '7' DAY
  GROUP BY key ORDER BY total DESC
  ```

## Admin

Every admin page sends a CSP that blocks all scripts, `X-Robots-Tag: noindex` and `Cache-Control: no-store`.

### Sign-in

- `GET /admin/login` shows a password form (no JavaScript). `POST /admin/login` checks the password
  against the `ADMIN_PASSWORD` secret (both sides SHA-256 hashed, compared in constant time). It is
  limited to 5 attempts per minute per IP (`LOGIN_LIMIT` binding, in-memory key only); a wrong
  password re-shows the form with 401, too many attempts with 429.
- Success creates a session: 32 random bytes, base64url, in the cookie `__Host-slp_admin`
  (`Path=/; Secure; HttpOnly; SameSite=Strict`, no `Domain`). D1 stores only the token's SHA-256.
  Sessions end after 7 days, or after 12 hours without use; `last_seen` is updated at most every
  5 minutes. Dead rows are deleted when they are next looked up and on every sign-in.
- Afterwards the browser goes to `next` (from the query string of the login page), which must be a
  path under `/admin`; anything else (absolute or `//` URLs, backslashes, other paths) means `/admin`.
- Without a valid session, `GET /admin…` redirects (303) to `/admin/login?next=<path and query>`
  and `POST /admin…` returns 403. Every POST must also come from this origin (`Sec-Fetch-Site`,
  `Origin`, then `Referer` are checked), which with `SameSite=Strict` is the CSRF defense.
- Links from other sites (e.g. the notification email) arrive without the `SameSite=Strict` cookie,
  so such navigations get a page that reloads itself once from this origin before falling back to
  the sign-in redirect.
- The dashboard header has **Sign out** (`POST /admin/logout`: deletes this session, clears the
  cookie) and **Sign out everywhere** (`POST /admin/logout-all`: deletes every session, e.g. after
  a cookie leaked). Changing `ADMIN_PASSWORD` does not end existing sessions; use sign out everywhere.

### CSV exports

Both need a session and download as attachments (UTF-8 with BOM, CRLF):

- `GET /admin/export.csv?days=7|30|90` (default 30): `usage_daily` rows from the last N UTC days
  through today, columns `day,key,version,platform,count`, file `slp-planner-usage-<from>-to-<to>.csv`.
  Linked as **Download CSV** next to the range selector (uses the selected range).
- `GET /admin/reports.csv[?kind=…&status=…&page=…]`: reports with `id, created` (ISO), `kind, status,
  version, platform, page, category, rating, title, message, expected, steps, contact`; no diagnostics or
  screenshots. Linked next to the report filters (uses the selected filters).
- `GET /admin/sessions.csv?days=7|30|90` (default 30): session events of sessions whose day is in
  the last N UTC days through today, columns `day,session_id,version,platform,seq,key,t`, ordered by
  day, session and seq; file `slp-planner-sessions-<from>-to-<to>.csv`. Linked from the Sessions
  section header (uses the selected range).

Cells with commas, quotes or line breaks are quoted; text starting with `=`, `+`, `-`, `@`, tab or
CR gets a leading `'` so spreadsheets don't evaluate it as a formula.

The dashboard has one range selector (7/30/90 UTC days) that applies to every usage section. Rates
are shown per 100 install-days or per 100 sessions rather than as totals, and percentages carry their
sample size (`n=…`); percentages and rates with n < 20 are greyed out.

1. **Needs attention**: every rule in `src/targets.ts` evaluated for the selected range and the range
   of the same length before it. An item is flagged when it misses its target or got a lot worse than
   the previous range (only compared when both ranges have the rule's minimum n). Flags are sorted by
   relative miss × n and show now / target / previous with n, why, bug and feedback reports for the
   item's page, and a link to the section that explains it. Items on target are listed collapsed;
   items below their minimum n show "not enough data yet". Also flagged: an error kind that appears in
   a version when the next older version (with at least 10 install-days) had none.
   Rules: task success = (done + save_next) / opened (log_session ≥ 90%, others ≥ 80%); logging a
   session takes ≥ 1 min ≤ 30%; errors per 100 install-days = 0; rage clicks per 100 sessions not up
   ≥ 50%; blocked saves, no-result searches and slow interactions per 100 install-days (top 3 fields /
   pages); empty state ≤ 25% of a page's views; dangerous confirms backed out ≤ 30%; ease ≥ 5.5
   (n ≥ 5, `skipped` excluded); startup ≥ 2 s ≤ 20%; first-day activation (session logged on day 0) ≥ 50%.
2. **Overview**: install-days, launches, active minutes (total and per install-day), bug reports and
   feedback sent, average rating.
3. **Version comparison**: the rule metrics for the 3 newest versions seen in the range, with
   install-days per version; values that miss their target are red.
4. **Active installs per day**: bar chart and table from `_install_day`.
5. **Engagement & retention**: histograms of active time per install-day, days used in the last 7
   (stickiness), install age.
6. **First week**: per activation milestone, the share of day-0 and day-1-7 install-days that reached
   it (`activation:<milestone>:<age>` / `retention:install_age:<age>`).
7. **Task success**: per task, opens per 100 install-days, success and cancel rates, the stage cancels
   happened at, other steps, ease (1-7), time-to-done histogram and where the task was started;
   sessions logged by new/edit, single/group, size.
8. **Navigation**: per page, views per 100 install-days, how the user got there, time on page, share
   of views showing an empty state, no-result searches, slow interactions and errors per 100
   install-days, and bug / feedback reports sent from that page (all time, linking to the filtered list).
9. **Friction & errors**: rage clicks per 100 sessions by page and area, blocked saves by form and
   field, errors by kind and by page, no-result searches and slow interactions by page, confirm
   dialog accept / back-out rates, undo use, startup time.
10. **Sessions** (from `/v1/session`, by session day): sessions per day (all sessions in range), then
   from the most recent sessions in range (at most 5,000 sessions and 200,000 events are read; the
   page says when the cap applies): session length (`<1m … 1h+`) and events-per-session histograms,
   median length and events; **paths**, the first 4 pages visited (`page_view:<page>:…`, repeats
   collapsed), where paths seen in fewer than 3 sessions are grouped into "other"; **task funnels
   within a session**, per task the sessions that opened it and the share of those that reached
   done / cancel / `error_*` after the first open, with the median time from first open to first done;
   **before giving up**, the event right before each `task:<task>:cancel[:<stage>]` (grouped per task)
   and `friction:rage_click:*`; **exit pages**, the last page viewed in sessions from the day before
   yesterday or earlier (top 10); **time to first session logged** (`session_logged:*`).
11. **Adoption**: share of install-days that visited each page, used each feature, opened / finished
   each task and logged a session (`reach:*`); `feature:*` uses per 100 install-days; the most sorted
   table columns per page (`feature:table_sort:<page>:<column>`).
12. **Environment & settings**: versions, platforms, every `env:*` and `state:*` distribution.
13. **All keys**: every key grouped by first segment, for anything the sections above don't cover.
14. **Reports** inbox (all time), filterable by kind, status and page (`/admin?page=<page>`, linked
    from Navigation and Needs attention). Each report page shows all fields including the page, the
    screenshot (old reports only) and diagnostics, with buttons to set the status (new, seen, done), the
    date it will be deleted, and a form to delete it now.

### Deleting a report

At the bottom of the report page, type the report's id and press **Delete report**
(`POST /admin/reports/<id>/delete`, field `confirm`; a wrong id gives 400). It removes the report and its
screenshot and can't be undone. Like every admin POST it needs a session and has to come from this origin.
Users are given the id when they send, so they can ask for theirs to be deleted.

### Known gap: who did what

Everyone signs in with the same password, without a second factor, and nothing records who viewed, exported
or deleted a report (a delete logs only the id). Before more than one person uses the dashboard, put `/admin`
behind named accounts with MFA, e.g. Cloudflare Access with the Worker verifying its token, and log access
per person.

## Key catalog

Keys the desktop client sends in `counts` and how the dashboard reads them. Segments after the
first are code-chosen enums, never user text. Bucket names follow the key regex, so "less than" is
written `lt…` and "or more" `…_plus` (shown as `<10s` and `2h+` on the dashboard). Keys outside this
catalog are still accepted and appear under **All keys**.

| Key | Meaning |
| --- | --- |
| `app:open` | App launches |
| `engagement:active_min` | Minutes with mouse/keyboard activity |
| `engagement:day_active:<0-5m\|5-15m\|15-30m\|30-60m\|1-2h\|2h_plus>` | One per install-day: active time that day |
| `retention:install_age:<0d\|1-7d\|8-30d\|31-90d\|91-365d\|365d_plus>` | One per install-day |
| `retention:active_days_7:<1..7>` | One per install-day: days used in the last 7 (stickiness without IDs) |
| `page_view:<page>:<start\|sidebar\|quick_link\|link>` | Page view and how the user got there |
| `page_time:<page>:<lt10s\|10-30s\|30s-2m\|2-10m\|10m_plus>` | Time on a page per visit |
| `task:<task>:<step>[:<stage>]` | Task funnel. Tasks: `log_session`, `add_student`, `add_goal`, `dismiss`, `import`, `calendar_export`, `bug_report`, `feedback`. Steps: `open`, `done`, `cancel`, plus `save_next` and `delete` (log_session) and `error_<kind>` (import). Cancels carry the form's stage: `cancel:<empty\|partial\|filled>` (v1.2 clients send plain `cancel`) |
| `task_time:<task>:<lt10s\|10-30s\|30s-1m\|1-2m\|2-5m\|5m_plus>` | Time from open to done |
| `task_source:<task>:<where>` | Where the task was started (`dashboard`, `sessions`, `student`, `tracker`, `sidebar`, …) |
| `session_logged:<new\|edit>:<single\|group>:<size>` | Sessions saved; size is `0\|1\|2-3\|4-5\|6-10\|11-25\|26-50\|51_plus` |
| `feature:<name>[:<detail>…]` | Feature use, e.g. `feature:undo:keyboard`, `feature:table_sort:<page>:<column>`, `feature:view:caseload:sheet`, `feature:export:backup` |
| `reach:<page\|feature\|task_open\|task_done>:<name>`, `reach:session_logged` | One per install-day that used it; adoption = sum / install-days |
| `activation:<session_logged\|student_added\|goal_added\|imported>:<install age bucket>` | One per install-day that reached the milestone, bucketed like `retention:install_age` |
| `ease:<task>:<1-7\|skipped>` | Post-task ease rating |
| `confirm:<normal\|danger>:<yes\|no>` | Confirm dialogs accepted vs backed out |
| `friction:rage_click:<page>:<area>` | 3+ fast clicks on the same spot; area is `sidebar`, `sidebar_footer`, `tabs`, `header`, `card`, `table`, `roster`, `log_panel`, `undo`, `confirm_dialog`, `report_dialog`, `calendar_dialog`, `dismiss_dialog`, `ease` or `other` (v1.2 clients send no area) |
| `friction:blocked_save:<form>:<field>` | Save blocked by validation |
| `friction:search_empty:<page>` | Search with no results |
| `empty:<page>` | Page showed its empty state |
| `error:<uncaught\|rejection\|render\|save_failed\|load_failed>:<page>` | Error counts (no messages); v1.2 clients send no page |
| `perf:slow_interaction:<page>` | Slow interaction on a page |
| `perf:startup:<lt1s\|1-2s\|2-5s\|5s_plus>` | Startup time |
| `env:width:<lt1280\|1280-1599\|1600-1919\|1920_plus>`, `env:theme:<light\|dark>`, `env:lang:<xx>`, `env:zoom:<percent>` | Environment, one per install-day |
| `state:<setting>:<value>` | Settings snapshot, one per install-day, e.g. `state:auto_lock:15`, `state:caseload:<size>` (same size buckets as above) |
| `report:<bug\|feedback>`, `report:rating:<1-5>`, `report:category:<…>` | Reports sent from the app |

`_install_day` is reserved: the server adds it once per install-day (on the first upload carrying
`retention:install_age:*`, or on legacy final sends), and clients may not send keys starting with `_`.

## Email notifications

Each new report sends an email with its id and admin link, and nothing else from it, through the Email
Routing `send_email` binding `EMAIL` from `slpplanner@kbdot.dev` to the address in the `NOTIFY_EMAIL` secret.
A reply doesn't go to the reporter: their address, if given, is on the report page. That address must be a
verified destination address in Email Routing for `kbdot.dev`. If the binding or the secret is
missing, notifications are skipped; a failed send is logged and never fails the request.

The daily cron (`17 3 * * *` UTC) also evaluates the "Needs attention" rules for the last 7 days
against the 7 days before. If anything is flagged it emails a short plain-text digest (each flag
with value, n, target, previous value and why) with a link to `/admin?range=7`; nothing is sent when
nothing is flagged or when the binding or `NOTIFY_EMAIL` is missing.

## Setup and deploy

```sh
cd server
npm install
npm run typecheck
npm test
npm run migrate          # wrangler d1 migrations apply slp-planner --remote
npm run deploy           # typecheck, then wrangler deploy
```

Secrets (stored in Cloudflare; the local copies live in the gitignored `server/.dev.vars`, which
`wrangler dev` also reads):

```sh
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put NOTIFY_EMAIL
```

Run `npm run migrate` **before** `npm run deploy` so all D1 migrations (including `0006_usage_uploads.sql`)
are applied before the Worker starts handling requests.

`wrangler.jsonc` pins the account and the D1 database id. The custom domain route creates the
DNS record for `slpplanner.kbdot.dev` on deploy.

For local development, `npx wrangler d1 migrations apply slp-planner --local` and then `npm run dev`.
