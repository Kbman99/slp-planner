import type { Env } from "./env.ts";
import { toCsv } from "./csv.ts";
import { esc, fmt, htmlResponse, meter, page, SECURITY_HEADERS, type Bucket } from "./html.ts";
import { aggregate } from "./metrics.ts";
import {
  clearedSessionCookie, createSession, deleteAllSessions, deleteSession, isValidSession, requestToken, safeNext, sessionCookie,
} from "./session.ts";
import { adoptionSection, engagementSection, environmentSection, frictionSection, navigationSection, overviewSection, taskSection } from "./ux.ts";
import { addDays, INSTALL_DAY_KEY, utcDay } from "./validate.ts";

const LOGIN_PATH = "/admin/login";
const LOGIN_MAX_BYTES = 8 * 1024;
const PASSWORD_MAX_LENGTH = 1024;

const STATUSES: readonly string[] = ["new", "seen", "done"];
const KINDS: readonly string[] = ["bug", "feedback"];
const RANGES: readonly number[] = [7, 30, 90];
const DEFAULT_RANGE = 30;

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
  has_screenshot: number;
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
  if (parts[1] === "reports" && parts.length >= 3) {
    const id = parts[2];
    if (parts.length === 3 && read) return reportPage(env, id);
    if (parts.length === 4 && parts[3] === "screenshot" && read) return screenshot(env, id);
    if (parts.length === 4 && parts[3] === "status" && post) return setStatus(request, env, id);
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

async function dashboard(env: Env, url: URL): Promise<Response> {
  const params = url.searchParams;
  const range = RANGES.find((r) => String(r) === params.get("range")) ?? DEFAULT_RANGE;
  const { kind, status, where, values: filterValues } = reportFilter(params);
  const today = utcDay(new Date());
  const since = addDays(today, -(range - 1));
  const csvParams = new URLSearchParams();
  if (kind) csvParams.set("kind", kind);
  if (status) csvParams.set("status", status);
  const reportsCsvHref = `/admin/reports.csv${csvParams.size ? `?${csvParams}` : ""}`;

  const db = env.DB;
  const [installs, keys, versions, platforms, reports, reportCounts] = await db.batch([
    db.prepare("SELECT day AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY day")
      .bind(INSTALL_DAY_KEY, since),
    db.prepare("SELECT key AS label, SUM(count) AS n FROM usage_daily WHERE day >= ?1 GROUP BY key ORDER BY n DESC")
      .bind(since),
    db.prepare("SELECT version AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY version ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, since),
    db.prepare("SELECT platform AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY platform ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, since),
    db.prepare(
      `SELECT id, created, kind, status, version, platform, title, substr(message, 1, 160) AS message,
        category, rating, has_screenshot FROM reports ${where} ORDER BY created DESC LIMIT 200`,
    ).bind(...filterValues),
    db.prepare("SELECT kind, status, COUNT(*) AS n FROM reports GROUP BY kind, status"),
  ]);

  const installsByDay = new Map(buckets(installs));
  const days: Bucket[] = [];
  for (let i = range - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    days.push([day, installsByDay.get(day) ?? 0]);
  }
  const keyRows = buckets(keys);
  const metrics = aggregate(keyRows);

  const counts = reportCounts.results as { kind: string; status: string; n: number }[];
  const countWhere = (k: string, s: string) =>
    counts.filter((c) => (!k || c.kind === k) && (!s || c.status === s)).reduce((total, c) => total + c.n, 0);

  const query = (changes: Record<string, string>) => {
    const next = new URLSearchParams({ range: String(range), kind, status, ...changes });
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

${overviewSection(metrics, range)}

<section>
  <h2>Active installs per day <small>from <code>${esc(INSTALL_DAY_KEY)}</code></small></h2>
  ${installSummary(days)}
  ${barChart(days)}
  <details><summary>Daily table</summary>
  <table class="narrow"><thead><tr><th>Day</th><th class="num">Installs</th></tr></thead><tbody>
  ${days.slice().reverse().map(([day, n]) => `<tr><td>${esc(day)}</td><td class="num">${n}</td></tr>`).join("")}
  </tbody></table></details>
</section>

${engagementSection(metrics)}
${taskSection(metrics)}
${navigationSection(metrics)}
${frictionSection(metrics)}
${adoptionSection(metrics)}
${environmentSection(metrics, buckets(versions), buckets(platforms))}

<section>
  <h2>All keys <small>grouped by first segment</small></h2>
  ${keyGroups(keyRows.filter(([key]) => key !== INSTALL_DAY_KEY))}
</section>

<section>
  <h2>Reports <small>${countWhere("", "new")} new &middot; ${countWhere("", "")} total (all time)</small></h2>
  <form method="get" action="/admin" class="filters">
    ${range === DEFAULT_RANGE ? "" : `<input type="hidden" name="range" value="${range}">`}
    <label>Kind <select name="kind">
      <option value="">All (${countWhere("", status)})</option>
      ${KINDS.map((k) => `<option value="${k}"${k === kind ? " selected" : ""}>${k} (${countWhere(k, status)})</option>`).join("")}
    </select></label>
    <label>Status <select name="status">
      <option value="">All (${countWhere(kind, "")})</option>
      ${STATUSES.map((s) => `<option value="${s}"${s === status ? " selected" : ""}>${s} (${countWhere(kind, s)})</option>`).join("")}
    </select></label>
    <button type="submit">Filter</button>
    <a href="${esc(reportsCsvHref)}">Download CSV</a>
  </form>
  ${reportTable(reports.results as unknown as ReportRow[])}
</section>`;
  return htmlResponse(page("SLP Planner admin", body));
}

/** Kind/status filter shared by the reports list and its CSV export. */
function reportFilter(params: URLSearchParams): { kind: string; status: string; where: string; values: string[] } {
  const kind = KINDS.find((k) => k === params.get("kind")) ?? "";
  const status = STATUSES.find((s) => s === params.get("status")) ?? "";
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
  return { kind, status, where: filters.length ? `WHERE ${filters.join(" AND ")}` : "", values };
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

async function reportsCsv(env: Env, url: URL): Promise<Response> {
  const { where, values } = reportFilter(url.searchParams);
  const { results } = await env.DB.prepare(
    `SELECT id, created, kind, status, version, platform, category, rating, title, message, expected, steps, contact
      FROM reports ${where} ORDER BY created DESC`,
  ).bind(...values).all<ReportRow>();
  const rows = results.map((r) => [
    r.id, new Date(r.created).toISOString(), r.kind, r.status, r.version, r.platform, r.category, r.rating,
    r.title, r.message, r.expected, r.steps, r.contact,
  ]);
  const header = ["id", "created", "kind", "status", "version", "platform", "category", "rating", "title", "message", "expected", "steps", "contact"];
  return csvResponse(toCsv(header, rows), `slp-planner-reports-${utcDay(new Date())}.csv`);
}

function csvResponse(body: string, filename: string): Response {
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

function barChart(points: Bucket[]): string {
  const width = 760;
  const height = 200;
  const left = 40;
  const bottom = 22;
  const top = 10;
  const plotHeight = height - top - bottom;
  const max = Math.max(1, ...points.map(([, n]) => n));
  const slot = (width - left) / points.length;
  const barWidth = slot * 0.72;
  const labelEvery = points.length <= 30 ? 5 : 15;
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;

  const grid = [max, Math.round(max / 2), 0]
    .filter((v, i, all) => all.indexOf(v) === i)
    .map((v) => `<line x1="${left}" x2="${width}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${left - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`)
    .join("");
  const bars = points
    .map(([day, n], i) => {
      const x = left + i * slot + (slot - barWidth) / 2;
      const h = (n / max) * plotHeight;
      const fromEnd = points.length - 1 - i;
      const label = fromEnd % labelEvery === 0
        ? `<text x="${fromEnd === 0 ? x + barWidth : x + barWidth / 2}" y="${height - 6}" text-anchor="${fromEnd === 0 ? "end" : "middle"}">${esc(day.slice(5))}</text>`
        : "";
      return `<rect x="${x.toFixed(1)}" y="${(top + plotHeight - h).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${esc(day)}: ${n}</title></rect>${label}`;
    })
    .join("");
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Active installs per day">${grid}${bars}</svg>`;
}

function keyGroups(rows: Bucket[]): string {
  if (!rows.length) return `<p class="empty">No events in this range.</p>`;
  const groups = new Map<string, { total: number; keys: Bucket[] }>();
  for (const row of rows) {
    const prefix = row[0].split(":", 1)[0];
    let group = groups.get(prefix);
    if (!group) {
      group = { total: 0, keys: [] };
      groups.set(prefix, group);
    }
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
        r.category ? esc(r.category) : "",
        r.rating !== null ? `${r.rating}/5` : "",
        r.has_screenshot ? "screenshot" : "",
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
  ${field("Version", `${r.version} (${r.platform})`)}
  ${field("Category", r.category)}
  ${field("Rating", r.rating === null ? null : `${r.rating} / 5`)}
  ${contact ? `<dt>Contact</dt><dd>${contact}</dd>` : ""}
  ${field("Title", r.title)}
  ${field("Message", r.message, true)}
  ${field("Expected", r.expected, true)}
  ${field("Steps", r.steps, true)}
</dl>
${r.has_screenshot ? `<h2>Screenshot</h2><a href="${base}/screenshot"><img class="shot" src="${base}/screenshot" alt="Screenshot attached to the report"></a>` : ""}
${diagnostics ? `<h2>Diagnostics</h2><pre>${esc(diagnostics)}</pre>` : ""}`;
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
    return new Response("Invalid status\n", { status: 400, headers: SECURITY_HEADERS });
  }
  const result = await env.DB.prepare("UPDATE reports SET status = ? WHERE id = ?").bind(status, id).run();
  if (!result.meta.changes) return htmlResponse(page("Not found", "<h1>Report not found</h1>"), 404);
  return new Response(null, {
    status: 303,
    headers: { ...SECURITY_HEADERS, Location: `/admin/reports/${encodeURIComponent(id)}` },
  });
}

function formatTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}
