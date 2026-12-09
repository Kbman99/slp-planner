import type { Env } from "./env.ts";
import { addDays, INSTALL_DAY_KEY, utcDay } from "./validate.ts";

const SECURITY_HEADERS: Record<string, string> = {
  // No scripts anywhere on admin pages; only same-origin images (screenshots) and inline styles.
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Cache-Control": "no-store",
};

const STATUSES: readonly string[] = ["new", "seen", "done"];
const KINDS: readonly string[] = ["bug", "feedback"];
const RANGES: readonly number[] = [7, 30, 90];
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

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

type LabelCount = { label: string; n: number };

export async function handleAdmin(request: Request, env: Env, url: URL): Promise<Response> {
  if (!(await isAuthorized(request, env))) {
    return new Response("Authentication required\n", {
      status: 401,
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
        "WWW-Authenticate": 'Basic realm="SLP Planner admin", charset="UTF-8"',
      },
    });
  }

  const parts = url.pathname.split("/").filter(Boolean); // ["admin", "reports", id, action?]
  const read = request.method === "GET" || request.method === "HEAD";
  if (parts.length === 1 && read) return dashboard(env, url);
  if (parts[1] === "reports" && parts.length >= 3) {
    const id = parts[2];
    if (parts.length === 3 && read) return reportPage(env, id);
    if (parts.length === 4 && parts[3] === "screenshot" && read) return screenshot(env, id);
    if (parts.length === 4 && parts[3] === "status" && request.method === "POST") return setStatus(request, env, url, id);
  }
  return html(page("Not found", "<h1>Not found</h1>"), 404);
}

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  const header = request.headers.get("Authorization");
  if (!env.ADMIN_PASSWORD || !header?.startsWith("Basic ")) return false;
  let credentials: string;
  try {
    credentials = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6).trim()), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  const colon = credentials.indexOf(":");
  if (colon < 0) return false;
  // Hash both sides so the constant-time comparison always sees equal-length inputs.
  const encoder = new TextEncoder();
  const [given, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(`${credentials.slice(0, colon)}\n${credentials.slice(colon + 1)}`)),
    crypto.subtle.digest("SHA-256", encoder.encode(`admin\n${env.ADMIN_PASSWORD}`)),
  ]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

// ---------------------------------------------------------------------------
// Dashboard

async function dashboard(env: Env, url: URL): Promise<Response> {
  const params = url.searchParams;
  const range = RANGES.find((r) => String(r) === params.get("range")) ?? 30;
  const kind = KINDS.find((k) => k === params.get("kind")) ?? "";
  const status = STATUSES.find((s) => s === params.get("status")) ?? "";
  const today = utcDay(new Date());
  const since30 = addDays(today, -29);
  const sinceRange = addDays(today, -(range - 1));

  const filters: string[] = [];
  const filterValues: string[] = [];
  if (kind) {
    filters.push("kind = ?");
    filterValues.push(kind);
  }
  if (status) {
    filters.push("status = ?");
    filterValues.push(status);
  }
  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";

  const db = env.DB;
  const [installs, events, versions, platforms, reports, reportCounts] = await db.batch([
    db.prepare("SELECT day AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY day")
      .bind(INSTALL_DAY_KEY, since30),
    db.prepare("SELECT key AS label, SUM(count) AS n FROM usage_daily WHERE key <> ?1 AND day >= ?2 GROUP BY key ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, sinceRange),
    db.prepare("SELECT version AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY version ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, since30),
    db.prepare("SELECT platform AS label, SUM(count) AS n FROM usage_daily WHERE key = ?1 AND day >= ?2 GROUP BY platform ORDER BY n DESC")
      .bind(INSTALL_DAY_KEY, since30),
    db.prepare(
      `SELECT id, created, kind, status, version, platform, title, substr(message, 1, 160) AS message,
        category, rating, has_screenshot FROM reports ${where} ORDER BY created DESC LIMIT 200`,
    ).bind(...filterValues),
    db.prepare("SELECT kind, status, COUNT(*) AS n FROM reports GROUP BY kind, status"),
  ]);

  const installsByDay = new Map((installs.results as LabelCount[]).map((r) => [r.label, r.n]));
  const days: LabelCount[] = [];
  for (let i = 29; i >= 0; i--) {
    const day = addDays(today, -i);
    days.push({ label: day, n: installsByDay.get(day) ?? 0 });
  }

  const counts = reportCounts.results as { kind: string; status: string; n: number }[];
  const countWhere = (k: string, s: string) =>
    counts.filter((c) => (!k || c.kind === k) && (!s || c.status === s)).reduce((sum, c) => sum + c.n, 0);

  const query = (changes: Record<string, string>) => {
    const next = new URLSearchParams({ range: String(range), kind, status, ...changes });
    for (const [key, value] of [...next]) if (!value || (key === "range" && value === "30")) next.delete(key);
    const qs = next.toString();
    return `/admin${qs ? `?${qs}` : ""}`;
  };

  const body = `
<h1>SLP Planner</h1>
<section>
  <h2>Active installs per day <small>last 30 days (UTC days, from <code>${esc(INSTALL_DAY_KEY)}</code>)</small></h2>
  ${installSummary(days)}
  ${barChart(days)}
  <details><summary>Daily table</summary>
  <table class="narrow"><thead><tr><th>Day</th><th class="num">Installs</th></tr></thead><tbody>
  ${days.slice().reverse().map((d) => `<tr><td>${esc(d.label)}</td><td class="num">${d.n}</td></tr>`).join("")}
  </tbody></table></details>
</section>

<section>
  <h2>Top events <small>last ${range} days</small></h2>
  <nav class="tabs">${RANGES.map((r) =>
    r === range ? `<strong>${r} days</strong>` : `<a href="${esc(query({ range: String(r) }))}">${r} days</a>`).join("")}</nav>
  ${eventGroups(events.results as LabelCount[])}
</section>

<section class="split">
  <div><h2>Versions <small>install-days, last 30 days</small></h2>${shareTable(versions.results as LabelCount[], "Version")}</div>
  <div><h2>Platforms <small>install-days, last 30 days</small></h2>${shareTable(platforms.results as LabelCount[], "Platform")}</div>
</section>

<section>
  <h2>Reports <small>${countWhere("", "new")} new &middot; ${countWhere("", "")} total</small></h2>
  <form method="get" action="/admin" class="filters">
    ${range === 30 ? "" : `<input type="hidden" name="range" value="${range}">`}
    <label>Kind <select name="kind">
      <option value="">All (${countWhere("", status)})</option>
      ${KINDS.map((k) => `<option value="${k}"${k === kind ? " selected" : ""}>${k} (${countWhere(k, status)})</option>`).join("")}
    </select></label>
    <label>Status <select name="status">
      <option value="">All (${countWhere(kind, "")})</option>
      ${STATUSES.map((s) => `<option value="${s}"${s === status ? " selected" : ""}>${s} (${countWhere(kind, s)})</option>`).join("")}
    </select></label>
    <button type="submit">Filter</button>
  </form>
  ${reportTable(reports.results as unknown as ReportRow[])}
</section>`;
  return html(page("SLP Planner admin", body));
}

function installSummary(days: LabelCount[]): string {
  const values = days.map((d) => d.n);
  const active = values.filter((v) => v > 0);
  const avg = active.length ? Math.round(active.reduce((a, b) => a + b, 0) / active.length) : 0;
  return `<p class="stats">
    <span><b>${days[days.length - 2].n}</b> yesterday</span>
    <span><b>${Math.max(...values)}</b> peak</span>
    <span><b>${avg}</b> average (days with data)</span>
    <span><b>${values.reduce((a, b) => a + b, 0)}</b> install-days total</span></p>`;
}

function barChart(points: LabelCount[]): string {
  const width = 760;
  const height = 200;
  const left = 40;
  const bottom = 22;
  const top = 10;
  const plotHeight = height - top - bottom;
  const max = Math.max(1, ...points.map((p) => p.n));
  const slot = (width - left) / points.length;
  const barWidth = slot * 0.72;
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;

  const grid = [max, Math.round(max / 2), 0]
    .filter((v, i, all) => all.indexOf(v) === i)
    .map((v) => `<line x1="${left}" x2="${width}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${left - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`)
    .join("");
  const bars = points
    .map((p, i) => {
      const x = left + i * slot + (slot - barWidth) / 2;
      const h = (p.n / max) * plotHeight;
      const last = i === points.length - 1;
      const label = i % 5 === 4 || last
        ? `<text x="${last ? x + barWidth : x + barWidth / 2}" y="${height - 6}" text-anchor="${last ? "end" : "middle"}">${esc(p.label.slice(5))}</text>`
        : "";
      return `<rect x="${x.toFixed(1)}" y="${(top + plotHeight - h).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${h.toFixed(1)}" rx="2"><title>${esc(p.label)}: ${p.n}</title></rect>${label}`;
    })
    .join("");
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Active installs per day">${grid}${bars}</svg>`;
}

function eventGroups(rows: LabelCount[]): string {
  if (!rows.length) return `<p class="empty">No events in this range.</p>`;
  const groups = new Map<string, { total: number; keys: LabelCount[] }>();
  for (const row of rows) {
    const prefix = row.label.split(":", 1)[0];
    let group = groups.get(prefix);
    if (!group) {
      group = { total: 0, keys: [] };
      groups.set(prefix, group);
    }
    group.total += row.n;
    group.keys.push(row);
  }
  const sorted = [...groups].sort((a, b) => b[1].total - a[1].total);
  const max = sorted[0][1].total;
  return sorted
    .map(([prefix, group]) => {
      const single = group.keys.length === 1 && group.keys[0].label === prefix;
      const name = single ? esc(prefix) : `${esc(prefix)}<span class="muted">:*</span>`;
      const head = `<span class="key">${name}</span>${meter(group.total, max)}<span class="num">${group.total.toLocaleString("en-US")}</span>`;
      if (single) return `<div class="group single">${head}</div>`;
      const rowsHtml = group.keys
        .map((k) => `<tr><td><code>${esc(k.label)}</code></td><td class="num">${k.n.toLocaleString("en-US")}</td></tr>`)
        .join("");
      return `<details class="group"><summary>${head}</summary><table><tbody>${rowsHtml}</tbody></table></details>`;
    })
    .join("");
}

function shareTable(rows: LabelCount[], label: string): string {
  if (!rows.length) return `<p class="empty">No data yet.</p>`;
  const total = rows.reduce((sum, r) => sum + r.n, 0);
  const max = rows[0].n;
  return `<table><thead><tr><th>${label}</th><th></th><th class="num">Install-days</th><th class="num">Share</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${esc(r.label)}</td><td class="meter-cell">${meter(r.n, max)}</td><td class="num">${r.n}</td><td class="num">${Math.round((r.n / total) * 100)}%</td></tr>`)
    .join("")}</tbody></table>`;
}

function meter(value: number, max: number): string {
  return `<span class="meter"><span style="width:${Math.max(2, Math.round((value / max) * 100))}%"></span></span>`;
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
  if (!r) return html(page("Not found", "<h1>Report not found</h1>"), 404);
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
  return html(page(`Report ${r.id}`, body));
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

async function setStatus(request: Request, env: Env, url: URL, id: string): Promise<Response> {
  // Basic-auth credentials are sent automatically by browsers, so refuse cross-site form posts.
  const site = request.headers.get("Sec-Fetch-Site");
  const origin = request.headers.get("Origin");
  if ((site && site !== "same-origin") || (origin && origin !== url.origin)) {
    return new Response("Cross-site request refused\n", { status: 403, headers: SECURITY_HEADERS });
  }
  const status = (await request.formData()).get("status");
  if (typeof status !== "string" || !STATUSES.includes(status)) {
    return new Response("Invalid status\n", { status: 400, headers: SECURITY_HEADERS });
  }
  const result = await env.DB.prepare("UPDATE reports SET status = ? WHERE id = ?").bind(status, id).run();
  if (!result.meta.changes) return html(page("Not found", "<h1>Report not found</h1>"), 404);
  return new Response(null, {
    status: 303,
    headers: { ...SECURITY_HEADERS, Location: `/admin/reports/${encodeURIComponent(id)}` },
  });
}

// ---------------------------------------------------------------------------
// HTML helpers

function esc(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function formatTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title><style>${CSS}</style></head>
<body><main>${body}</main></body></html>`;
}

const CSS = `
:root { color-scheme: light dark; --fg:#1d2530; --muted:#6b7684; --bg:#f6f7f9; --card:#fff; --line:#e3e7ec; --accent:#2f6fde; --bug:#c2410c; --fb:#15803d; }
@media (prefers-color-scheme: dark) { :root { --fg:#e6e9ee; --muted:#9aa4b1; --bg:#14181d; --card:#1c2128; --line:#2c333c; --accent:#6ea0ff; --bug:#fb923c; --fb:#4ade80; } }
* { box-sizing: border-box; }
body { margin:0; font:14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:var(--fg); background:var(--bg); }
main { max-width:1100px; margin:0 auto; padding:24px 20px 60px; }
h1 { font-size:22px; margin:0 0 16px; } h2 { font-size:16px; margin:0 0 12px; }
h2 small { font-weight:normal; color:var(--muted); margin-left:6px; font-size:13px; }
section { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin:0 0 16px; }
section.split { display:grid; grid-template-columns:1fr 1fr; gap:24px; }
@media (max-width:760px) { section.split { grid-template-columns:1fr; } }
a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
table { width:100%; border-collapse:collapse; } table.narrow { width:auto; min-width:220px; }
th, td { text-align:left; padding:5px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-weight:600; color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.03em; }
.num { text-align:right; font-variant-numeric:tabular-nums; } .nowrap { white-space:nowrap; } .muted { color:var(--muted); }
.empty { color:var(--muted); font-style:italic; }
.stats { display:flex; flex-wrap:wrap; gap:18px; margin:0 0 8px; color:var(--muted); } .stats b { color:var(--fg); font-size:18px; margin-right:4px; }
svg.chart { width:100%; height:auto; display:block; margin-bottom:8px; }
svg.chart rect { fill:var(--accent); } svg.chart text { fill:var(--muted); font-size:11px; } svg.chart .grid { stroke:var(--line); }
details summary { cursor:pointer; color:var(--muted); }
.tabs { display:flex; gap:14px; margin:-4px 0 12px; }
.group { border-bottom:1px solid var(--line); padding:4px 0; } .group > summary, .group.single { display:flex; align-items:center; gap:12px; color:var(--fg); }
.group.single { padding-left:16px; } .group table { margin:4px 0 8px 16px; width:calc(100% - 16px); }
.group .key { flex:0 0 260px; overflow:hidden; text-overflow:ellipsis; font-family:ui-monospace, Consolas, monospace; }
.group .num { flex:0 0 90px; }
.meter { flex:1; display:inline-block; height:8px; min-width:60px; width:100%; background:var(--line); border-radius:4px; overflow:hidden; vertical-align:middle; }
.meter span { display:block; height:100%; background:var(--accent); } td.meter-cell { width:40%; }
.filters { display:flex; flex-wrap:wrap; gap:12px; align-items:center; margin:0 0 12px; }
select, button { font:inherit; padding:4px 8px; border:1px solid var(--line); border-radius:6px; background:var(--card); color:var(--fg); }
button { cursor:pointer; } button.current { background:var(--accent); color:#fff; border-color:var(--accent); }
.pill { display:inline-block; padding:0 8px; border-radius:10px; font-size:12px; border:1px solid var(--line); }
.pill.bug { color:var(--bug); border-color:var(--bug); } .pill.feedback { color:var(--fb); border-color:var(--fb); }
tr.status-new .pill.status { background:var(--accent); color:#fff; border-color:var(--accent); }
tr.status-done td { opacity:.65; }
td.summary { max-width:520px; overflow:hidden; text-overflow:ellipsis; }
.status-form { margin:0 0 16px; display:flex; gap:8px; align-items:center; }
dl { display:grid; grid-template-columns:120px 1fr; gap:6px 16px; background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; }
dt { color:var(--muted); } dd { margin:0; } .text { white-space:pre-wrap; overflow-wrap:anywhere; }
pre { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 14px; overflow:auto; max-height:600px; font-size:12px; }
img.shot { max-width:100%; border:1px solid var(--line); border-radius:8px; }
code { font-family:ui-monospace, Consolas, monospace; font-size:12px; }
`;
