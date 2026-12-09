# SLP Planner server

Cloudflare Worker behind `https://slpplanner.kbdot.dev` that receives anonymous usage counts,
bug reports and feedback from the SLP Planner desktop app, and serves a small admin dashboard.

- `src/index.ts`: routing and the `/v1` API
- `src/validate.ts`: request validation (pure functions, tested in `test/`)
- `src/admin.ts`: `/admin` auth, routes, dashboard layout and report pages
- `src/metrics.ts`: turns usage keys into UX metrics (pure, tested)
- `src/ux.ts`: the UX metric sections of the dashboard
- `src/html.ts`: shared HTML helpers (escaping, histograms, page shell)
- `src/email.ts`: new-report email notification
- `migrations/`: D1 schema

## Privacy

- No IP addresses, user agents or other request headers are stored. The connecting IP is used only
  as an in-memory rate-limit key. Workers invocation logs are disabled in `wrangler.jsonc` because they
  record request headers; only the Worker's own `console` output is kept.
- Usage data is aggregated counts per day, key, app version and platform. There is no per-install
  identifier. Active installs are counted from one `_install_day` row per usage request (the client
  sends one request per install per finished day).
- Country (`request.cf.country`) is stored only on Analytics Engine usage datapoints.
- Report contact details are stored only when the user typed them into the report form.

## API

Every `/v1` request must send `X-SLP-Client: desktop/<semver>`; requests without it get 400.

| Endpoint | Body | Success | Rate limit |
| --- | --- | --- | --- |
| `POST /v1/usage` | `{ v: 1, day, app: { version, platform }, counts }` | 204 | 30/min per IP |
| `POST /v1/report` | `{ v: 1, kind, app, message, title?, expected?, steps?, category?, rating?, contact?, diagnostics?, screenshot? }` | 200 `{ "id": "..." }` | 5/min per IP |

Validation is strict: unknown fields, wrong types or out-of-range values return 400 with
`{ "error": "..." }`; bodies over 64 KB (usage) or 3 MB (report) return 413; rate-limited requests return 429.
See `src/validate.ts` for the exact rules. Notes:

- Usage `day` must be between 35 days ago and tomorrow (UTC). Keys match
  `^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$`; keys starting with `_` are reserved for the server.
  At most 200 keys, each count an integer 1..100000. `counts` may be empty (the install was active
  but sent no events).
- Optional report fields may be omitted, `null` or `""`. `screenshot` must be a
  `data:image/jpeg;base64,` URL of at most 1.5 MB decoded; `diagnostics` a JSON object of at most 300 KB.

Cloudflare's rate limiting binding is approximate (counters are per location and eventually
consistent), so a burst can get a few requests past the limit before 429s start.

## Storage

- **D1** `slp-planner`: `usage_daily` (upserted counts), `reports`, `report_screenshots` (JPEG bytes).
- **Analytics Engine** dataset `slp_planner_usage`: one datapoint per usage key plus one for
  `_install_day`. `index1` = key (truncated to 96 bytes), `blob1..5` = day, key, version, platform,
  country, `double1` = count. Optional: without the `USAGE` binding the Worker writes D1 only.
  Query it with the [SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/), e.g.

  ```sql
  SELECT blob2 AS key, SUM(_sample_interval * double1) AS total
  FROM slp_planner_usage WHERE timestamp > NOW() - INTERVAL '7' DAY
  GROUP BY key ORDER BY total DESC
  ```

## Admin

`/admin` uses HTTP Basic auth: user `admin`, password = the `ADMIN_PASSWORD` secret. Pages
send a CSP that blocks all scripts, and `X-Robots-Tag: noindex`.

The dashboard has one range selector (7/30/90 UTC days) that applies to every usage section:

1. **Overview**: install-days, launches, active minutes (total and per install-day), bug reports and
   feedback sent, average rating.
2. **Active installs per day**: bar chart and table from `_install_day`.
3. **Engagement & retention**: histograms of active time per install-day, days used in the last 7
   (stickiness), install age.
4. **Task success**: per task, opened / done / cancelled, success rate (done / opened), other steps,
   time-to-done histogram and where the task was started; sessions logged by new/edit, single/group, size.
5. **Navigation**: per page, views, how the user got there and time-on-page histogram.
6. **Friction & errors**: rage clicks by page, errors by kind, confirm dialog accept rates, undo use
   next to accepted danger confirms, startup time.
7. **Feature adoption**: `feature:*` uses grouped by feature, per 100 install-days, with details.
8. **Environment & settings**: versions, platforms, every `env:*` and `state:*` distribution.
9. **All keys**: every key grouped by first segment, for anything the sections above don't cover.
10. **Reports** inbox (all time), filterable by kind and status. Each report page shows all fields,
    the screenshot and diagnostics, with buttons to set the status (new, seen, done).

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
| `task:<task>:<step>` | Task funnel. Tasks: `log_session`, `add_student`, `add_goal`, `dismiss`, `import`, `calendar_export`, `bug_report`, `feedback`. Steps: `open`, `done`, `cancel`, plus `save_next` and `delete` (log_session) and `error_<kind>` (import) |
| `task_time:<task>:<lt10s\|10-30s\|30s-1m\|1-2m\|2-5m\|5m_plus>` | Time from open to done |
| `task_source:<task>:<where>` | Where the task was started (`dashboard`, `sessions`, `student`, `tracker`, `sidebar`, …) |
| `session_logged:<new\|edit>:<single\|group>:<size>` | Sessions saved; size is `0\|1\|2-3\|4-5\|6-10\|11-25\|26-50\|51_plus` |
| `feature:<name>[:<detail>…]` | Feature use, e.g. `feature:undo:keyboard`, `feature:table_sort:<page>`, `feature:view:caseload:sheet`, `feature:export:backup` |
| `confirm:<normal\|danger>:<yes\|no>` | Confirm dialogs accepted vs backed out |
| `friction:rage_click:<page>` | 3+ fast clicks on the same spot |
| `error:<uncaught\|rejection\|save_failed\|load_failed>` | Error counts (no messages) |
| `perf:startup:<lt1s\|1-2s\|2-5s\|5s_plus>` | Startup time |
| `env:width:<lt1280\|1280-1599\|1600-1919\|1920_plus>`, `env:theme:<light\|dark>`, `env:lang:<xx>`, `env:zoom:<percent>` | Environment, one per install-day |
| `state:<setting>:<value>` | Settings snapshot, one per install-day, e.g. `state:auto_lock:15`, `state:caseload:<size>` (same size buckets as above) |
| `report:<bug\|feedback>`, `report:rating:<1-5>`, `report:category:<…>` | Reports sent from the app |

`_install_day` is reserved: the server adds it once per usage request, and clients may not send
keys starting with `_`.

## Email notifications

Each new report is emailed through the Email Routing `send_email` binding `EMAIL` from
`slpplanner@kbdot.dev` to the address in the `NOTIFY_EMAIL` secret. That address must be a
verified destination address in Email Routing for `kbdot.dev`. If the binding or the secret is
missing, notifications are skipped; a failed send is logged and never fails the request.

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

`wrangler.jsonc` pins the account and the D1 database id. The custom domain route creates the
DNS record for `slpplanner.kbdot.dev` on deploy.

For local development, `npx wrangler d1 migrations apply slp-planner --local` and then `npm run dev`.
