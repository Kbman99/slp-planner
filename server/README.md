# SLP Planner server

Cloudflare Worker behind `https://slpplanner.kbdot.dev` that receives anonymous usage counts,
bug reports and feedback from the SLP Planner desktop app, and serves a small admin dashboard.

- `src/index.ts`: routing and the `/v1` API
- `src/validate.ts`: request validation (pure functions, tested in `test/`)
- `src/admin.ts`: server-rendered `/admin` dashboard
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
send a CSP that blocks all scripts, and `X-Robots-Tag: noindex`. It shows active installs per day,
top event keys grouped by their first segment (7/30/90 days), versions and platforms, and the
report inbox. Each report page shows all fields, the screenshot and diagnostics, with buttons to
set the status (new, seen, done).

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
