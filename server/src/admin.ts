import type { Env } from "./env.ts";
import { CSV_BOM, csvRow, toCsv } from "./csv.ts";
import {
  buildPeriods, needsAttention, SESSION_PERIODS_SQL, USAGE_PERIODS_SQL, versionTable, type SessionCountRow, type UsageRow,
} from "./attention.ts";
import { barChart, esc, fmt, htmlResponse, meter, page, SECURITY_HEADERS, type Bucket } from "./html.ts";
import { analyzeSessions, type SessionEvent, type SessionRow } from "./journeys.ts";
import { entry } from "./metrics.ts";
import { deleteReport, SESSION_RETENTION_DAYS } from "./retention.ts";
import {
  clearedSessionCookie, createSession, deleteAllSessions, deleteSession, isValidSession, requestToken, safeNext, sessionCookie,
} from "./session.ts";
import {
  adoptionSection, attentionSection, engagementSection, environmentSection, firstWeekSection, frictionSection, navigationSection,
  overviewSection, sessionsSection, taskSection, versionSection, type ReportsByPage,
} from "./ux.ts";
import { addDays, INSTALL_DAY_KEY, PAGE_RE, utcDay } from "./validate.ts";

const LOGIN_PATH = "/admin/login";
const LOGIN_MAX_BYTES = 8 * 1024;
const PASSWORD_MAX_LENGTH = 1024;

const STATUSES: readonly string[] = ["new", "seen", "done"];
const KINDS: readonly string[] = ["bug", "feedback"];
const RANGES: readonly number[] = [7, 30, 90];
const DEFAULT_RANGE = 30;
/** Caps on what the Sessions section reads: the most recent sessions in range, until either cap is hit. */
const MAX_SESSIONS = 5_000;
const MAX_SESSION_EVENTS = 200_000;
/** The most recent sessions in the inclusive range ?1 to ?2, stopping at ?3 sessions or ?4 events (sessions.events). */
const SESSION_SAMPLE = `sample AS (SELECT session_id, day, events, duration FROM (
    SELECT session_id, day, events, duration, SUM(events) OVER (ORDER BY day DESC, session_id ROWS UNBOUNDED PRECEDING) AS running
    FROM sessions WHERE day >= ?1 AND day <= ?2 ORDER BY day DESC, session_id LIMIT ?3) WHERE running <= ?4)`;

interface ReportRow {
  id: string;
  created: number;
  kind: string;
  status: string;
  version: string;
  platform: string;
  title: string | null;
  message: string;
  expected: string | null;
  steps: string | null;
  category: string | null;
  rating: number | null;
  contact: string | null;
  diagnostics: string | null;
  /** Only on reports from before screenshots were dropped. */
  has_screenshot: number;
  page: string | null;
  delete_after: number | null;
}

export async function handleAdmin(request: Request, env: Env, url: URL): Promise<Response> {
  const read = request.method === "GET" || request.method === "HEAD";
  const post = request.method === "POST";
  if (!read && !post) return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD, POST" } });
  // CSRF defense: the session cookie is SameSite=Strict, and every POST must come from our own pages.
  if (post && !isSameOrigin(request, url)) return plain("Cross-site request refused\n", 403);

  if (url.pathname === LOGIN_PATH) return read ? loginForm(request, env, url) : login(request, env);
  // Signing out works even when the session already expired, so a stale tab can still clear its cookie.
  if (url.pathname === "/admin/logout" && post) return logout(request, env);

  const token = requestToken(request);
  if (token === null || !(await isValidSession(env.DB, token, Date.now()))) {
    if (!read) return plain("Sign-in required\n", 403);
    // SameSite=Strict cookies are not sent on navigations that start on another site (a link in the
    // notification email). Reload from our own origin once so a signed-in browser gets in directly.
    if (token === null && request.headers.get("Sec-Fetch-Site") === "cross-site") {
      return htmlResponse(page("SLP Planner admin", `<meta http-equiv="refresh" content="0"><p><a href="${esc(url.pathname + url.search)}">Continue</a></p>`));
    }
    return redirect(`${LOGIN_PATH}?next=${encodeURIComponent(url.pathname + url.search)}`);
  }

  if (url.pathname === "/admin/logout-all" && post) {
    await deleteAllSessions(env.DB);
    return redirect(LOGIN_PATH, clearedSessionCookie());
  }
  const parts = url.pathname.split("/").filter(Boolean); // ["admin", "reports", id, action?]
  if (parts.length === 1 && read) return dashboard(env, url);
  if (parts.length === 2 && parts[1] === "export.csv" && read) return usageCsv(env, url);
  if (parts.length === 2 && parts[1] === "reports.csv" && read) return reportsCsv(env, url);
  if (parts.length === 2 && parts[1] === "sessions.csv" && read) return sessionsCsv(env, url);
  if (parts[1] === "reports" && parts.length >= 3) {
    const id = parts[2];
    if (parts.length === 3 && read) return reportPage(env, id);
    if (parts.length === 4 && parts[3] === "screenshot" && read) return screenshot(env, id);
    if (parts.length === 4 && parts[3] === "status" && post) return setStatus(request, env, id);
    if (parts.length === 4 && parts[3] === "delete" && post) return confirmDelete(request, env, id);
  }
  return htmlResponse(page("Not found", "<h1>Not found</h1>"), 404);
}

/** Rejects POSTs whose Sec-Fetch-Site, Origin or Referer show they came from another site. */
function isSameOrigin(request: Request, url: URL): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("Origin");
  if (origin) return origin === url.origin;
  const referer = request.headers.get("Referer");
  if (!referer) return true;
  try {
    return new URL(referer).origin === url.origin;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Sign-in

async function loginForm(request: Request, env: Env, url: URL): Promise<Response> {
  const next = safeNext(url.searchParams.get("next"));
  const token = requestToken(request);
  if (token !== null && (await isValidSession(env.DB, token, Date.now()))) return redirect(next);
  return loginPage(next);
}

async function login(request: Request, env: Env): Promise<Response> {
  // The connecting IP is only used as an in-memory rate-limit key; it is never stored or logged.
  const { success } = await env.LOGIN_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
  if (Number(request.headers.get("Content-Length") ?? 0) > LOGIN_MAX_BYTES) return plain("Request too large\n", 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return loginPage("/admin", "Sign-in failed.", 400);
  }
  const nextField = form.get("next");
  const next = safeNext(typeof nextField === "string" ? nextField : null);
  if (!success) return loginPage(next, "Too many sign-in attempts. Wait a minute and try again.", 429);

  const password = form.get("password");
  if (typeof password !== "string" || !(await passwordMatches(password, env.ADMIN_PASSWORD))) {
    return loginPage(next, "Wrong password.", 401);
  }
  return redirect(next, sessionCookie(await createSession(env.DB, Date.now())));
}

async function passwordMatches(given: string, expected: string | undefined): Promise<boolean> {
  if (!expected || given.length > PASSWORD_MAX_LENGTH) return false;
  // Hash both sides so the constant-time comparison always sees equal-length inputs.
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(given)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function logout(request: Request, env: Env): Promise<Response> {
  const token = requestToken(request);
  if (token !== null) await deleteSession(env.DB, token);
  return redirect(LOGIN_PATH, clearedSessionCookie());
}

function loginPage(next: string, error = "", status = 200): Response {
  const body = `
<section class="login">
  <h1>SLP Planner admin</h1>
  <form method="post" action="${LOGIN_PATH}">
    <input type="hidden" name="next" value="${esc(next)}">
    <label for="password">Password</label>
    <input type="password" id="password" name="password" autocomplete="current-password" required autofocus>
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
    <button type="submit" class="primary">Sign in</button>
  </form>
</section>`;
  return htmlResponse(page("Sign in - SLP Planner admin", body), status);
}

function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ ...SECURITY_HEADERS, Location: location });
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function plain(text: string, status: number): Response {
  return new Response(text, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

// ---------------------------------------------------------------------------
// Dashboard

function buckets(result: D1Result): Bucket[] {
  return (result.results as { label: string; n: number }[]).map((r) => [r.label, r.n]);
}

/** One bucket per UTC day of the range, oldest first, 0 for days without rows. */
function dailyBuckets(result: D1Result, today: string, range: number): Bucket[] {
  const byDay = new Map(buckets(result));
  const days: Bucket[] = [];
  for (let i = range - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    days.push([day, byDay.get(day) ?? 0]);
  }
  return days;
}

async function dashboard(env: Env, url: URL): Promise<Response> {
  const params = url.searchParams;
  const range = RANGES.find((r) => String(r) === params.get("range")) ?? DEFAULT_RANGE;
  const { kind, status, page: reportPage, where, values: filterValues } = reportFilter(params);
  const today = utcDay(new Date());
  const since = addDays(today, -(range - 1));
  const prevSince = addDays(since, -range);
  // Skip previous-period sessions when that period predates raw session retention (e.g. range=90),
  // so per-session comparisons don't divide 90 days of usage counts by ~1 day of surviving sessions.
  const prevSessionSince = prevSince < addDays(today, -SESSION_RETENTION_DAYS) ? since : prevSince;
  const csvParams = new URLSearchParams();
  if (kind) csvParams.set("kind", kind);
  if (status) csvParams.set("status", status);
  if (reportPage) csvParams.set("page", reportPage);
  const reportsCsvHref = `/admin/reports.csv${csvParams.size ? `?${csvParams}` : ""}`;

  const db = env.DB;
  const [installs, usage, sessionCounts, platforms, reports, reportCounts, reportPages, sessionDays, sampleSessions, sampleEvents] = await db.batch([
    db.prepare("SELECT day AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 AND day <= ?3 GROUP BY day")
      .bind(INSTALL_DAY_KEY, since, today),
    db.prepare(USAGE_PERIODS_SQL).bind(prevSince, since, today),
    db.prepare(SESSION_PERIODS_SQL).bind(prevSessionSince, since, today),
    db.prepare("SELECT platform AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 AND day <= ?3 GROUP BY platform ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, since, today),
    db.prepare(
      `SELECT id, created, kind, status, version, platform, title, substr(message, 1, 160) AS message,
        category, rating, has_screenshot, page, delete_after FROM reports ${where} ORDER BY created DESC LIMIT 200`,
    ).bind(...filterValues),
    db.prepare(`SELECT kind, status, COUNT(*) AS n FROM reports ${reportPage ? "WHERE page = ?1" : ""} GROUP BY kind, status`)
      .bind(...(reportPage ? [reportPage] : [])),
    db.prepare("SELECT page, kind, COUNT(*) AS n FROM reports WHERE page IS NOT NULL GROUP BY page, kind"),
    db.prepare("SELECT day AS label, COUNT(*) AS n FROM sessions WHERE day >= ?1 AND day <= ?2 GROUP BY day").bind(since, today),
    db.prepare(`WITH ${SESSION_SAMPLE} SELECT session_id, day, events, duration FROM sample`)
      .bind(since, today, MAX_SESSIONS, MAX_SESSION_EVENTS),
    db.prepare(`WITH ${SESSION_SAMPLE} SELECT e.session_id, e.key, e.t FROM sample JOIN session_events e USING (session_id) ORDER BY e.session_id, e.seq`)
      .bind(since, today, MAX_SESSIONS, MAX_SESSION_EVENTS),
  ]);

  const days = dailyBuckets(installs, today, range);
  const periods = buildPeriods(usage.results as unknown as UsageRow[], sessionCounts.results as unknown as SessionCountRow[]);
  const metrics = periods.cur.m;
  const versions: Bucket[] = periods.versions.map((v): Bucket => [v.version, v.installDays]).sort((a, b) => b[1] - a[1]);
  const comparison = versionTable(periods);

  const reportsByPage: ReportsByPage = new Map();
  for (const { page: p, kind: k, n } of reportPages.results as { page: string; kind: string; n: number }[]) {
    const counts = entry(reportsByPage, p, () => ({ bug: 0, feedback: 0 }));
    if (k === "bug" || k === "feedback") counts[k] += n;
  }

  const eventsBySession = new Map<string, SessionEvent[]>();
  for (const { session_id, key, t } of sampleEvents.results as { session_id: string; key: string; t: number }[]) {
    entry(eventsBySession, session_id, () => []).push([key, t]);
  }
  const lastEndedDay = addDays(today, -2);
  const journeys = analyzeSessions(sampleSessions.results as unknown as SessionRow[], eventsBySession, lastEndedDay);

  const counts = reportCounts.results as { kind: string; status: string; n: number }[];
  const countWhere = (k: string, s: string) =>
    counts.filter((c) => (!k || c.kind === k) && (!s || c.status === s)).reduce((total, c) => total + c.n, 0);

  const query = (changes: Record<string, string>) => {
    const next = new URLSearchParams({ range: String(range), kind, status, page: reportPage, ...changes });
    for (const [key, value] of [...next]) if (!value || (key === "range" && value === String(DEFAULT_RANGE))) next.delete(key);
    const qs = next.toString();
    return `/admin${qs ? `?${qs}` : ""}`;
  };

  const body = `
<header class="top"><h1>SLP Planner</h1>
  <div class="account">
    <form method="post" action="/admin/logout"><button type="submit">Sign out</button></form>
    <form method="post" action="/admin/logout-all"><button type="submit" title="End every admin session on every device, including this one">Sign out everywhere</button></form>
  </div></header>
<nav class="tabs"><span class="muted">Range:</span>${RANGES.map((r) =>
    r === range ? `<strong>${r} days</strong>` : `<a href="${esc(query({ range: String(r) }))}">${r} days</a>`).join("")}
  <span class="muted">(UTC days, through ${esc(today)})</span>
  <a href="/admin/export.csv?days=${range}">Download CSV</a></nav>

${attentionSection(needsAttention(periods), range, reportsByPage)}
${overviewSection(metrics, range)}
${versionSection(comparison.versions, comparison.rows)}

<section id="installs">
  <h2>Active installs per day <small>from <code>${esc(INSTALL_DAY_KEY)}</code></small></h2>
  ${installSummary(days)}
  ${barChart(days, "Active installs per day")}
  <details><summary>Daily table</summary>
  <table class="narrow"><thead><tr><th>Day</th><th class="num">Installs</th></tr></thead><tbody>
  ${days.slice().reverse().map(([day, n]) => `<tr><td>${esc(day)}</td><td class="num">${n}</td></tr>`).join("")}
  </tbody></table></details>
</section>

${engagementSection(metrics)}
${firstWeekSection(metrics)}
${taskSection(metrics)}
${navigationSection(metrics, reportsByPage)}
${frictionSection(metrics, periods.cur.sessions)}
${sessionsSection({
  days: dailyBuckets(sessionDays, today, range), stats: journeys, maxSessions: MAX_SESSIONS, maxEvents: MAX_SESSION_EVENTS,
  lastEndedDay, csvHref: `/admin/sessions.csv?days=${range}`,
})}
${adoptionSection(metrics)}
${environmentSection(metrics, versions, buckets(platforms))}

<section id="keys">
  <h2>All keys <small>grouped by first segment</small></h2>
  ${keyGroups(periods.keys.filter(([key]) => key !== INSTALL_DAY_KEY))}
</section>

<section id="reports">
  <h2>Reports <small>${countWhere("", "new")} new &middot; ${countWhere("", "")} total (all time${reportPage ? `, page <code>${esc(reportPage)}</code>` : ""})</small></h2>
  <form method="get" action="/admin#reports" class="filters">
    ${range === DEFAULT_RANGE ? "" : `<input type="hidden" name="range" value="${range}">`}
    ${reportPage ? `<input type="hidden" name="page" value="${esc(reportPage)}">` : ""}
    <label>Kind <select name="kind">
      <option value="">All (${countWhere("", status)})</option>
      ${KINDS.map((k) => `<option value="${k}"${k === kind ? " selected" : ""}>${k} (${countWhere(k, status)})</option>`).join("")}
    </select></label>
    <label>Status <select name="status">
      <option value="">All (${countWhere(kind, "")})</option>
      ${STATUSES.map((s) => `<option value="${s}"${s === status ? " selected" : ""}>${s} (${countWhere(kind, s)})</option>`).join("")}
    </select></label>
    <button type="submit">Filter</button>
    ${reportPage ? `<span>Page <code>${esc(reportPage)}</code> <a href="${esc(query({ page: "" }))}#reports">show all pages</a></span>` : ""}
    <a href="${esc(reportsCsvHref)}">Download CSV</a>
  </form>
  ${reportTable(reports.results as unknown as ReportRow[])}
</section>`;
  return htmlResponse(page("SLP Planner admin", body));
}

/** Kind/status/page filter shared by the reports list and its CSV export. */
function reportFilter(params: URLSearchParams): { kind: string; status: string; page: string; where: string; values: string[] } {
  const kind = KINDS.find((k) => k === params.get("kind")) ?? "";
  const status = STATUSES.find((s) => s === params.get("status")) ?? "";
  const requestedPage = params.get("page") ?? "";
  const page = PAGE_RE.test(requestedPage) ? requestedPage : "";
  const filters: string[] = [];
  const values: string[] = [];
  if (kind) {
    filters.push("kind = ?");
    values.push(kind);
  }
  if (status) {
    filters.push("status = ?");
    values.push(status);
  }
  if (page) {
    filters.push("page = ?");
    values.push(page);
  }
  return { kind, status, page, where: filters.length ? `WHERE ${filters.join(" AND ")}` : "", values };
}

// ---------------------------------------------------------------------------
// CSV exports

async function usageCsv(env: Env, url: URL): Promise<Response> {
  const days = RANGES.find((r) => String(r) === url.searchParams.get("days")) ?? DEFAULT_RANGE;
  const to = utcDay(new Date());
  const from = addDays(to, -(days - 1));
  const rows = await env.DB.prepare(
    "SELECT day, key, version, platform, count FROM usage_daily WHERE day >= ?1 AND day <= ?2 ORDER BY day, key, version, platform",
  ).bind(from, to).raw<[string, string, string, string, number]>();
  return csvResponse(toCsv(["day", "key", "version", "platform", "count"], rows), `slp-planner-usage-${from}-to-${to}.csv`);
}

const SESSION_CSV_PAGE_SIZE = 1000;
type SessionCsvRow = [string, string, string, string, number, string, number];

function sessionsCsv(env: Env, url: URL): Response {
  const days = RANGES.find((r) => String(r) === url.searchParams.get("days")) ?? DEFAULT_RANGE;
  const to = utcDay(new Date());
  const from = addDays(to, -(days - 1));
  const header = ["day", "session_id", "version", "platform", "seq", "key", "t"];
  const encoder = new TextEncoder();
  let cursor: SessionCsvRow | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(CSV_BOM + csvRow(header)));
    },
    async pull(controller) {
      const rows = await env.DB.prepare(
        `SELECT s.day, s.session_id, s.version, s.platform, e.seq, e.key, e.t
          FROM sessions s JOIN session_events e USING (session_id)
          WHERE s.day >= ? AND s.day <= ?
          ${cursor ? "AND (s.day, s.session_id, e.seq) > (?, ?, ?)" : ""}
          ORDER BY s.day, s.session_id, e.seq LIMIT ?`,
      ).bind(cursor?.[0] ?? from, to, ...(cursor ? [cursor[0], cursor[1], cursor[4]] : []), SESSION_CSV_PAGE_SIZE)
        .raw<SessionCsvRow>();
      cursor = rows.at(-1);
      if (rows.length > 0) controller.enqueue(encoder.encode(rows.map(csvRow).join("")));
      if (rows.length < SESSION_CSV_PAGE_SIZE) controller.close();
    },
  });
  return csvResponse(body, `slp-planner-sessions-${from}-to-${to}.csv`);
}

async function reportsCsv(env: Env, url: URL): Promise<Response> {
  const { where, values } = reportFilter(url.searchParams);
  const { results } = await env.DB.prepare(
    `SELECT id, created, kind, status, version, platform, page, category, rating, title, message, expected, steps, contact
      FROM reports ${where} ORDER BY created DESC`,
  ).bind(...values).all<ReportRow>();
  const rows = results.map((r) => [
    r.id, new Date(r.created).toISOString(), r.kind, r.status, r.version, r.platform, r.page, r.category, r.rating,
    r.title, r.message, r.expected, r.steps, r.contact,
  ]);
  const header = ["id", "created", "kind", "status", "version", "platform", "page", "category", "rating", "title", "message", "expected", "steps", "contact"];
  return csvResponse(toCsv(header, rows), `slp-planner-reports-${utcDay(new Date())}.csv`);
}

function csvResponse(body: string | ReadableStream<Uint8Array>, filename: string): Response {
  return new Response(body, {
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

function installSummary(days: Bucket[]): string {
  const values = days.map(([, n]) => n);
  const active = values.filter((v) => v > 0);
  const total = values.reduce((a, b) => a + b, 0);
  return `<p class="stats">
    <span><b>${days[days.length - 2][1]}</b> yesterday</span>
    <span><b>${Math.max(...values)}</b> peak</span>
    <span><b>${active.length ? fmt(total / active.length) : 0}</b> average (days with data)</span>
    <span><b>${total}</b> install-days total</span></p>`;
}

function keyGroups(rows: Bucket[]): string {
  if (!rows.length) return `<p class="empty">No events in this range.</p>`;
  const groups = new Map<string, { total: number; keys: Bucket[] }>();
  for (const row of rows) {
    const prefix = row[0].split(":", 1)[0];
    const group = entry(groups, prefix, () => ({ total: 0, keys: [] }));
    group.total += row[1];
    group.keys.push(row);
  }
  const sorted = [...groups].sort((a, b) => b[1].total - a[1].total);
  const max = sorted[0][1].total;
  return sorted
    .map(([prefix, group]) => {
      const single = group.keys.length === 1 && group.keys[0][0] === prefix;
      const name = single ? esc(prefix) : `${esc(prefix)}<span class="muted">:*</span>`;
      const head = `<span class="key">${name}</span>${meter(group.total, max)}<span class="num">${fmt(group.total)}</span>`;
      if (single) return `<div class="group single">${head}</div>`;
      const rowsHtml = group.keys
        .map(([key, n]) => `<tr><td><code>${esc(key)}</code></td><td class="num">${fmt(n)}</td></tr>`)
        .join("");
      return `<details class="group"><summary>${head}</summary><table><tbody>${rowsHtml}</tbody></table></details>`;
    })
    .join("");
}

function reportTable(rows: ReportRow[]): string {
  if (!rows.length) return `<p class="empty">No reports match.</p>`;
  return `<table class="reports"><thead><tr><th>Created (UTC)</th><th>Kind</th><th>Status</th><th>Summary</th><th>Version</th><th></th></tr></thead><tbody>${rows
    .map((r) => {
      const summary = r.title ? `<b>${esc(r.title)}</b> <span class="muted">${esc(r.message)}</span>` : esc(r.message);
      const extras = [
        r.page ? `page ${esc(r.page)}` : "",
        r.category ? esc(r.category) : "",
        r.rating !== null ? `${r.rating}/5` : "",
        r.has_screenshot ? "screenshot" : "",
        r.delete_after === null ? "no delete date" : "",
      ].filter(Boolean).join(" &middot; ");
      return `<tr class="status-${esc(r.status)}">
        <td class="nowrap">${formatTime(r.created)}</td>
        <td><span class="pill ${esc(r.kind)}">${esc(r.kind)}</span></td>
        <td><span class="pill status">${esc(r.status)}</span></td>
        <td class="summary"><a href="/admin/reports/${esc(encodeURIComponent(r.id))}">${summary}</a></td>
        <td class="nowrap">${esc(r.version)} ${esc(r.platform)}</td>
        <td class="muted nowrap">${extras}</td></tr>`;
    })
    .join("")}</tbody></table>`;
}

// ---------------------------------------------------------------------------
// Single report

async function reportPage(env: Env, id: string): Promise<Response> {
  const r = await env.DB.prepare("SELECT * FROM reports WHERE id = ?").bind(id).first<ReportRow>();
  if (!r) return htmlResponse(page("Not found", "<h1>Report not found</h1>"), 404);
  const base = `/admin/reports/${esc(encodeURIComponent(r.id))}`;

  let diagnostics = r.diagnostics;
  if (diagnostics) {
    try {
      diagnostics = JSON.stringify(JSON.parse(diagnostics), null, 2);
    } catch {
      // Stored as-is; show the raw text.
    }
  }

  const field = (label: string, value: string | number | null, block = false) =>
    value === null || value === ""
      ? ""
      : `<dt>${label}</dt><dd>${block ? `<div class="text">${esc(value)}</div>` : esc(value)}</dd>`;
  const contact = r.contact
    ? /^[^\s@<>"]+@[^\s@<>"]+$/.test(r.contact)
      ? `<a href="mailto:${esc(encodeURIComponent(r.contact).replace("%40", "@"))}">${esc(r.contact)}</a>`
      : esc(r.contact)
    : "";

  const body = `
<p><a href="/admin">&larr; Dashboard</a></p>
<h1><span class="pill ${esc(r.kind)}">${esc(r.kind)}</span> ${esc(r.title ?? r.message.slice(0, 80))}</h1>
<form method="post" action="${base}/status" class="status-form">
  Status: ${STATUSES.map((s) =>
    s === r.status
      ? `<button type="submit" name="status" value="${s}" class="current" disabled>${s}</button>`
      : `<button type="submit" name="status" value="${s}">Mark ${s}</button>`).join(" ")}
</form>
<dl>
  ${field("ID", r.id)}
  ${field("Created", formatTime(r.created))}
  ${field("Deleted on", r.delete_after === null
    ? "Never automatically: received before retention dates were set, or while deletion was paused"
    : `${utcDay(new Date(r.delete_after))} (or the next daily run)`)}
  ${field("Version", `${r.version} (${r.platform})`)}
  ${r.page ? `<dt>Page</dt><dd><a href="/admin?${esc(new URLSearchParams({ page: r.page }).toString())}#reports">${esc(r.page)}</a></dd>` : ""}
  ${field("Category", r.category)}
  ${field("Rating", r.rating === null ? null : `${r.rating} / 5`)}
  ${contact ? `<dt>Contact</dt><dd>${contact}</dd>` : ""}
  ${field("Title", r.title)}
  ${field("Message", r.message, true)}
  ${field("Expected", r.expected, true)}
  ${field("Steps", r.steps, true)}
</dl>
${r.has_screenshot ? `<h2>Screenshot</h2><a href="${base}/screenshot"><img class="shot" src="${base}/screenshot" alt="Screenshot attached to the report"></a>` : ""}
${diagnostics ? `<h2>Diagnostics</h2><pre>${esc(diagnostics)}</pre>` : ""}
<h2>Delete</h2>
<form method="post" action="${base}/delete" class="status-form">
  <label>Deletes this report${r.has_screenshot ? " and its screenshot" : ""} for good. Type <code>${esc(r.id)}</code> to confirm:
    <input type="text" name="confirm" autocomplete="off" spellcheck="false" required></label>
  <button type="submit">Delete report</button>
</form>`;
  return htmlResponse(page(`Report ${r.id}`, body));
}

async function screenshot(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT data FROM report_screenshots WHERE id = ?")
    .bind(id)
    .first<{ data: ArrayBuffer | number[] }>();
  if (!row) return new Response("Not found\n", { status: 404, headers: SECURITY_HEADERS });
  const data = row.data instanceof ArrayBuffer ? row.data : new Uint8Array(row.data);
  return new Response(data, {
    headers: { ...SECURITY_HEADERS, "Content-Type": "image/jpeg", "Content-Disposition": "inline" },
  });
}

async function setStatus(request: Request, env: Env, id: string): Promise<Response> {
  const status = (await request.formData()).get("status");
  if (typeof status !== "string" || !STATUSES.includes(status)) {
    return plain("Invalid status\n", 400);
  }
  const result = await env.DB.prepare("UPDATE reports SET status = ? WHERE id = ?").bind(status, id).run();
  if (!result.meta.changes) return htmlResponse(page("Not found", "<h1>Report not found</h1>"), 404);
  return redirect(`/admin/reports/${encodeURIComponent(id)}`);
}

/** Deleting can't be undone, so the form has to repeat the report's id. */
async function confirmDelete(request: Request, env: Env, id: string): Promise<Response> {
  const confirm = (await request.formData()).get("confirm");
  if (typeof confirm !== "string" || confirm.trim() !== id) {
    return htmlResponse(page("Not deleted", `<h1>Not deleted</h1><p>The report id didn't match. <a href="/admin/reports/${esc(encodeURIComponent(id))}">Back to the report</a></p>`), 400);
  }
  if (!(await deleteReport(env.DB, id))) return htmlResponse(page("Not found", "<h1>Report not found</h1>"), 404);
  // Sign-in is one shared password, so this can say that a report was deleted but not by whom.
  console.log(`admin: deleted report ${id}`);
  return redirect("/admin#reports");
}

function formatTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}
