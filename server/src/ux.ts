// Dashboard sections that present usage keys as UX (HEART) metrics.

import { BUCKETS, mean, ordered, sum, type Counts, type UxMetrics } from "./metrics.ts";
import { bucketLabel, distribution, esc, fmt, inlineList, miniBars, pct, shareTable, type Bucket } from "./html.ts";

const TASK_STEPS: readonly string[] = ["open", "done", "cancel"];
const ERROR_KINDS: readonly string[] = ["uncaught", "rejection", "save_failed", "load_failed"];
const ENV_TITLES: Record<string, string> = { width: "Window width", theme: "Theme", lang: "Language", zoom: "Zoom" };
/** Bucket orders for env:* / state:* values that have a natural order. */
const VALUE_ORDERS: Record<string, readonly string[]> = { "env:width": BUCKETS.width, "state:caseload": BUCKETS.size };

/** Value per install-day, or "–" when there are none. */
function perInstallDay(value: number, m: UxMetrics): string {
  return m.installDays ? fmt(value / m.installDays) : "–";
}

function tile(value: string, label: string, sub = ""): string {
  return `<div class="tile"><b>${value}</b><span>${label}${sub ? `<br>${sub}` : ""}</span></div>`;
}

function card(title: string, body: string): string {
  return `<div><h3>${title}</h3>${body}</div>`;
}

export function overviewSection(m: UxMetrics, range: number): string {
  const rating = mean(m.ratings);
  return `<section>
  <h2>Overview <small>last ${range} days</small></h2>
  <div class="tiles">
    ${tile(fmt(m.installDays), "install-days", "installs active, summed over days")}
    ${tile(fmt(m.launches), "launches", `${perInstallDay(m.launches, m)} per install-day`)}
    ${tile(fmt(m.activeMinutes), "active minutes", `${perInstallDay(m.activeMinutes, m)} per install-day`)}
    ${tile(fmt(m.bugReports), "bug reports sent")}
    ${tile(fmt(m.feedback), "feedback sent", inlineList([...m.categories], "count", 3))}
    ${tile(rating === null ? "–" : `${rating.toFixed(1)}<small class="muted">/5</small>`, "average rating", `${fmt(sum(m.ratings))} ratings`)}
  </div>
</section>`;
}

export function engagementSection(m: UxMetrics): string {
  const stickiness = mean(m.activeDays7);
  return `<section>
  <h2>Engagement &amp; retention <small>one sample per install-day</small></h2>
  <div class="cards">
    ${card("Active time that day", distribution(ordered(m.dayActive, BUCKETS.dayActive)))}
    ${card(
      `Days used in the last 7 ${stickiness === null ? "" : `<span class="muted">(avg ${stickiness.toFixed(1)}, ${pct(stickiness, 7)} stickiness)</span>`}`,
      distribution(ordered(m.activeDays7, BUCKETS.activeDays7)),
    )}
    ${card("Install age", distribution(ordered(m.installAge, BUCKETS.installAge)))}
  </div>
</section>`;
}

export function taskSection(m: UxMetrics): string {
  const tasks = [...m.tasks].sort(
    ([, a], [, b]) => (b.steps.get("open") ?? 0) - (a.steps.get("open") ?? 0) || (b.steps.get("done") ?? 0) - (a.steps.get("done") ?? 0),
  );
  const rows = tasks.map(([name, t]) => {
    const open = t.steps.get("open") ?? 0;
    const done = t.steps.get("done") ?? 0;
    const other = [...t.steps].filter(([step]) => !TASK_STEPS.includes(step));
    return `<tr><td><code>${esc(name)}</code></td>
      <td class="num">${fmt(open)}</td><td class="num">${fmt(done)}</td><td class="num">${fmt(t.steps.get("cancel") ?? 0)}</td>
      <td class="num"><b>${pct(done, open)}</b></td>
      <td>${inlineList(other, "count")}</td>
      <td>${miniBars(ordered(t.time, BUCKETS.taskTime))}</td>
      <td>${inlineList([...t.sources], "share")}</td></tr>`;
  });
  const table = rows.length
    ? `<table><thead><tr><th>Task</th><th class="num">Opened</th><th class="num">Done</th><th class="num">Cancelled</th>
      <th class="num">Success</th><th>Other steps</th><th>Time to done</th><th>Started from</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="empty">No task events in this range.</p>`;
  return `<section>
  <h2>Task success <small>success = done / opened</small></h2>
  ${table}
  <h3>Sessions logged</h3>
  ${sessionsTable(m.sessionsLogged)}
</section>`;
}

function sessionsTable(sessions: Counts): string {
  if (!sessions.size) return `<p class="empty">No sessions logged in this range.</p>`;
  // new before edit, single before group, then by size bucket.
  const rank = (key: string) => {
    const [mode = "", type = "", size = ""] = key.split(":");
    const sizeIndex = BUCKETS.size.indexOf(size as (typeof BUCKETS.size)[number]);
    return [mode === "new" ? 0 : 1, type === "single" ? 0 : 1, sizeIndex < 0 ? BUCKETS.size.length : sizeIndex];
  };
  const keys = [...sessions.keys()].sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2] || a.localeCompare(b);
  });
  const rows = keys.map((key) => {
    const [mode = "", type = "", size = ""] = key.split(":");
    return `<tr><td>${esc(mode)}</td><td>${esc(type)}</td><td>${bucketLabel(size)}</td><td class="num">${fmt(sessions.get(key) ?? 0)}</td></tr>`;
  });
  return `<table class="narrow"><thead><tr><th>New / edit</th><th>Single / group</th><th>Size</th><th class="num">Count</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function navigationSection(m: UxMetrics): string {
  const pages = [...m.pages].sort(([, a], [, b]) => b.views - a.views);
  const total = pages.reduce((s, [, p]) => s + p.views, 0);
  const rows = pages.map(([name, p]) =>
    `<tr><td><code>${esc(name)}</code></td><td class="num">${fmt(p.views)}</td><td class="num muted">${pct(p.views, total)}</td>
      <td>${inlineList(ordered(p.via, BUCKETS.via), "share")}</td><td>${miniBars(ordered(p.time, BUCKETS.pageTime))}</td></tr>`);
  return `<section>
  <h2>Navigation <small>page views by page</small></h2>
  ${rows.length
    ? `<table><thead><tr><th>Page</th><th class="num">Views</th><th class="num">Share</th><th>Arrived via</th><th>Time on page (per visit)</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="empty">No page views in this range.</p>`}
</section>`;
}

function confirmTable(m: UxMetrics): string {
  const rows = ["normal", "danger"].map((kind) => {
    const yes = m.confirms.get(`${kind}:yes`) ?? 0;
    const no = m.confirms.get(`${kind}:no`) ?? 0;
    return `<tr><td>${kind}</td><td class="num">${fmt(yes + no)}</td><td class="num">${fmt(yes)}</td><td class="num">${fmt(no)}</td><td class="num">${pct(yes, yes + no)}</td></tr>`;
  });
  return `<table><thead><tr><th>Confirm</th><th class="num">Shown</th><th class="num">Yes</th><th class="num">No</th><th class="num">Accepted</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function frictionSection(m: UxMetrics): string {
  const undo = m.features.get("undo") ?? new Map<string, number>();
  const dangerYes = m.confirms.get("danger:yes") ?? 0;
  return `<section>
  <h2>Friction &amp; errors</h2>
  <div class="cards">
    ${card("Rage clicks by page", distribution(ordered(m.rageClicks)))}
    ${card("Errors by kind", distribution(ordered(m.errors, ERROR_KINDS)))}
    ${card("Confirm dialogs", `${confirmTable(m)}
      <p class="note">Danger confirms accepted: <b>${fmt(dangerYes)}</b> &middot; undo used: <b>${fmt(sum(undo))}</b>
      ${undo.size ? `(${inlineList([...undo].filter(([d]) => d), "count")})` : ""}</p>`)}
    ${card("Startup time", distribution(ordered(m.startup, BUCKETS.startup)))}
  </div>
</section>`;
}

export function adoptionSection(m: UxMetrics): string {
  const features = [...m.features].map(([name, details]) => ({ name, details, total: sum(details) })).sort((a, b) => b.total - a.total);
  const rows = features.map((f) =>
    `<tr><td><code>${esc(f.name)}</code></td><td class="num">${fmt(f.total)}</td>
      <td class="num">${m.installDays ? fmt((f.total / m.installDays) * 100) : "–"}</td>
      <td>${inlineList([...f.details].filter(([d]) => d), "count", 6)}</td></tr>`);
  return `<section>
  <h2>Feature adoption <small>feature:* uses</small></h2>
  ${rows.length
    ? `<table><thead><tr><th>Feature</th><th class="num">Uses</th><th class="num">Per 100 install-days</th><th>Details</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="empty">No feature use in this range.</p>`}
</section>`;
}

export function environmentSection(m: UxMetrics, versions: Bucket[], platforms: Bucket[]): string {
  const group = (prefix: string, map: Map<string, Counts>, titles: Record<string, string> = {}) =>
    [...map]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, counts]) => card(
        `${Object.hasOwn(titles, name) ? esc(titles[name]) : ""} <code class="muted">${esc(`${prefix}:${name}`)}</code>`,
        distribution(ordered(counts, Object.hasOwn(VALUE_ORDERS, `${prefix}:${name}`) ? VALUE_ORDERS[`${prefix}:${name}`] : [])),
      ))
      .join("");
  return `<section>
  <h2>Environment &amp; settings <small>one sample per install-day</small></h2>
  <div class="split">
    <div><h3>Versions</h3>${shareTable(versions, "Version")}</div>
    <div><h3>Platforms</h3>${shareTable(platforms, "Platform")}</div>
  </div>
  ${m.env.size ? `<div class="cards">${group("env", m.env, ENV_TITLES)}</div>` : ""}
  ${m.state.size ? `<div class="cards">${group("state", m.state)}</div>` : ""}
  ${m.env.size || m.state.size ? "" : `<p class="note">No env:* or state:* keys in this range.</p>`}
</section>`;
}
