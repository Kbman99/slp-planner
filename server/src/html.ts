// Shared HTML helpers for the admin pages. Every value that reaches the page goes through esc().

export const SECURITY_HEADERS: Record<string, string> = {
  // No scripts anywhere on admin pages; only same-origin images (screenshots) and inline styles.
  "Content-Security-Policy":
    "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  // no-transform stops Cloudflare from rewriting the HTML (e.g. injecting the Web Analytics beacon).
  "Cache-Control": "no-store, no-transform",
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export type Bucket = [label: string, n: number];

export function esc(value: string | number): string {
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Number for display: thousands separators, at most one decimal. */
export function fmt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

export function pct(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "–";
}

/** Below this sample size a percentage or rate is shown greyed out. */
export const SMALL_N = 20;

/** An already-escaped value with its sample size, greyed out when n < SMALL_N. */
export function sampled(value: string, n: number): string {
  return `<span${n < SMALL_N ? ` class="muted"` : ""}>${value}</span> <small class="n">n=${fmt(n)}</small>`;
}

/** part / n as a percentage with its sample size. */
export function pctN(part: number, n: number): string {
  return sampled(pct(part, n), n);
}

/** Escaped display label for a bucket: "lt10s" reads as "<10s", "2h_plus" as "2h+". */
export function bucketLabel(bucket: string): string {
  return esc(/^lt\d/.test(bucket) ? `<${bucket.slice(2)}` : bucket.replace(/_plus$/, "+"));
}

export function meter(value: number, max: number): string {
  const width = max ? Math.max(value ? 2 : 0, Math.round((value / max) * 100)) : 0;
  return `<span class="meter"><span style="width:${width}%"></span></span>`;
}

/** Histogram as rows: label, bar, count, share. */
export function distribution(buckets: Bucket[]): string {
  const total = buckets.reduce((s, [, n]) => s + n, 0);
  if (!total) return `<p class="empty">No data.</p>`;
  const max = Math.max(...buckets.map(([, n]) => n));
  return `<table class="dist"><tbody>${buckets
    .map(([label, n]) =>
      `<tr><td>${bucketLabel(label)}</td><td class="meter-cell">${meter(n, max)}</td><td class="num">${fmt(n)}</td><td class="num muted">${pct(n, total)}</td></tr>`)
    .join("")}</tbody></table>`;
}

/** Compact inline column chart (for table cells); hover shows exact counts. */
export function miniBars(buckets: Bucket[]): string {
  const total = buckets.reduce((s, [, n]) => s + n, 0);
  if (!total) return `<span class="muted">–</span>`;
  const slot = 38;
  const barHeight = 24;
  const max = Math.max(...buckets.map(([, n]) => n));
  const parts = buckets.map(([label, n], i) => {
    const h = Math.max(n ? 1 : 0, Math.round((n / max) * barHeight));
    const x = i * slot;
    return `<rect x="${x + 6}" y="${barHeight - h}" width="${slot - 12}" height="${h}" rx="1"><title>${bucketLabel(label)}: ${n} (${pct(n, total)})</title></rect>`
      + `<text x="${x + slot / 2}" y="${barHeight + 11}" text-anchor="middle">${bucketLabel(label)}</text>`;
  });
  return `<svg class="mini" width="${slot * buckets.length}" height="${barHeight + 14}" viewBox="0 0 ${slot * buckets.length} ${barHeight + 14}">${parts.join("")}</svg>`;
}

/** "a 60% · b 30% · +2 more" (share) or "a 6 · b 3" (counts), largest first. */
export function inlineList(buckets: Bucket[], mode: "share" | "count", limit = 5): string {
  const items = buckets.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  if (!items.length) return `<span class="muted">–</span>`;
  const total = items.reduce((s, [, n]) => s + n, 0);
  const shown = items
    .slice(0, limit)
    .map(([label, n]) => `${bucketLabel(label)} <span class="muted">${mode === "share" ? pct(n, total) : fmt(n)}</span>`);
  if (items.length > limit) shown.push(`<span class="muted">+${items.length - limit} more</span>`);
  return shown.join(" &middot; ");
}

/** Label / bar / install-days / share table (versions, platforms). */
export function shareTable(rows: Bucket[], label: string): string {
  if (!rows.length) return `<p class="empty">No data yet.</p>`;
  const total = rows.reduce((s, [, n]) => s + n, 0);
  const max = Math.max(...rows.map(([, n]) => n));
  return `<table><thead><tr><th>${esc(label)}</th><th></th><th class="num">Install-days</th><th class="num">Share</th></tr></thead><tbody>${rows
    .map(([name, n]) => `<tr><td>${esc(name)}</td><td class="meter-cell">${meter(n, max)}</td><td class="num">${fmt(n)}</td><td class="num">${pct(n, total)}</td></tr>`)
    .join("")}</tbody></table>`;
}

/** Daily bar chart (one bar per YYYY-MM-DD bucket, oldest first). */
export function barChart(points: Bucket[], label: string): string {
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
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}">${grid}${bars}</svg>`;
}

export function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

export function page(title: string, body: string): string {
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
main { max-width:1180px; margin:0 auto; padding:24px 20px 60px; }
h1 { font-size:22px; margin:0 0 16px; } h2 { font-size:16px; margin:0 0 12px; }
h3 { font-size:13px; margin:0 0 6px; color:var(--muted); font-weight:600; }
h2 small { font-weight:normal; color:var(--muted); margin-left:6px; font-size:13px; }
section { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin:0 0 16px; }
.split { display:grid; grid-template-columns:1fr 1fr; gap:24px; }
.cards { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:18px 24px; }
.cards + .cards, table + .cards, .cards + table, table + h3 { margin-top:18px; }
@media (max-width:760px) { .split { grid-template-columns:1fr; } }
a { color:var(--accent); text-decoration:none; } a:hover { text-decoration:underline; }
table { width:100%; border-collapse:collapse; } table.narrow { width:auto; min-width:220px; }
th, td { text-align:left; padding:5px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-weight:600; color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.03em; }
table.dist td { padding:3px 6px; } table.dist td:first-child { white-space:nowrap; width:1%; }
.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; } .nowrap { white-space:nowrap; } .muted { color:var(--muted); }
.empty { color:var(--muted); font-style:italic; margin:0; }
.note { color:var(--muted); font-size:13px; margin:8px 0 0; }
.stats { display:flex; flex-wrap:wrap; gap:18px; margin:0 0 8px; color:var(--muted); } .stats b { color:var(--fg); font-size:18px; margin-right:4px; }
.tiles { display:grid; grid-template-columns:repeat(auto-fill, minmax(150px, 1fr)); gap:12px; }
.tile { border:1px solid var(--line); border-radius:8px; padding:10px 12px; }
.tile b { display:block; font-size:22px; font-variant-numeric:tabular-nums; } .tile span { color:var(--muted); font-size:12px; }
svg.chart { width:100%; height:auto; display:block; margin-bottom:8px; }
svg.chart rect, svg.mini rect { fill:var(--accent); } svg.chart text { fill:var(--muted); font-size:11px; } svg.chart .grid { stroke:var(--line); }
svg.mini { display:block; } svg.mini text { fill:var(--muted); font-size:9px; }
details summary { cursor:pointer; color:var(--muted); }
.tabs { display:flex; gap:14px; margin:-8px 0 16px; align-items:baseline; }
.group { border-bottom:1px solid var(--line); padding:4px 0; } .group > summary, .group.single { display:flex; align-items:center; gap:12px; color:var(--fg); }
.group.single { padding-left:16px; } .group table { margin:4px 0 8px 16px; width:calc(100% - 16px); }
.group .key { flex:0 0 260px; overflow:hidden; text-overflow:ellipsis; font-family:ui-monospace, Consolas, monospace; }
.group .num { flex:0 0 90px; }
.meter { flex:1; display:inline-block; height:8px; min-width:60px; width:100%; background:var(--line); border-radius:4px; overflow:hidden; vertical-align:middle; }
.meter span { display:block; height:100%; background:var(--accent); } td.meter-cell { width:45%; }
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
header.top { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:baseline; gap:12px; }
.account { display:flex; gap:8px; } .account form { margin:0; }
section.login { max-width:360px; margin:12vh auto 0; }
.login label { display:block; margin:0 0 6px; color:var(--muted); }
.login input[type=password] { display:block; width:100%; font:inherit; padding:6px 8px; border:1px solid var(--line); border-radius:6px; background:var(--bg); color:var(--fg); margin:0 0 12px; }
.login .error { color:var(--bug); margin:0 0 12px; }
button.primary { background:var(--accent); color:#fff; border-color:var(--accent); padding:6px 16px; }
small.n { color:var(--muted); font-size:11px; font-weight:normal; white-space:nowrap; }
.miss { color:var(--bug); font-weight:600; }
table.attention td { vertical-align:baseline; } .attention .why { color:var(--muted); font-size:12px; }
p.low-n { color:var(--muted); font-size:13px; margin:10px 0 0; }
h2 a.anchor, h3 a.anchor { font-weight:normal; font-size:12px; margin-left:6px; }
`;
