// Dashboard sections that present usage keys as UX (HEART) metrics.

import {
  formatTarget, formatValue, missesTarget, type Finding, type VersionPeriod, type VersionRow,
} from "./attention.ts";
import { add, average, BUCKETS, entry, ordered, sum, type Counts, type Measure, type UxMetrics } from "./metrics.ts";
import {
  barChart, bucketLabel, distribution, esc, fmt, inlineList, meter, miniBars, pct, pctN, sampled, shareTable, type Bucket,
} from "./html.ts";
import { EVENT_BUCKETS, FIRST_LOGGED_BUCKETS, LENGTH_BUCKETS, median, PATH_LENGTH, PATH_MIN_SESSIONS, type JourneyStats } from "./journeys.ts";
import type { Rule } from "./targets.ts";

const TASK_STEPS: readonly string[] = ["open", "done", "save_next", "cancel"];
const ERROR_KINDS: readonly string[] = ["uncaught", "rejection", "save_failed", "load_failed"];
const ENV_TITLES: Record<string, string> = { width: "Window width", theme: "Theme", lang: "Language", zoom: "Zoom" };
/** Bucket orders for env:* / state:* values that have a natural order. */
const VALUE_ORDERS: Record<string, readonly string[]> = { "env:width": BUCKETS.width, "state:caseload": BUCKETS.size };
const EXIT_PAGES_SHOWN = 10;
const CANCEL_STAGES: readonly string[] = ["empty", "partial", "filled"];
const MILESTONES: readonly string[] = ["session_logged", "student_added", "goal_added", "imported"];
/** Rows shown in per-page / per-field breakdowns before the rest is left out. */
const BREAKDOWN_ROWS = 12;

/** Bug and feedback report counts per `reports.page` (all time). */
export type ReportsByPage = Map<string, { bug: number; feedback: number }>;

/** "2 bugs · 1 feedback" linking to the report list filtered by page; "–" without reports. */
function reportsLink(page: string | undefined, reports: ReportsByPage): string {
  const r = page === undefined ? undefined : reports.get(page);
  if (page === undefined || !r) return `<span class="muted">–</span>`;
  const parts = [r.bug ? `${fmt(r.bug)} bug${r.bug === 1 ? "" : "s"}` : "", r.feedback ? `${fmt(r.feedback)} feedback` : ""].filter(Boolean);
  return `<a href="/admin?${esc(new URLSearchParams({ page }).toString())}#reports">${parts.join(" &middot; ")}</a>`;
}

/** count per 100 of base, or "–". */
function rate100(count: number, base: number): string {
  return base ? fmt((count / base) * 100) : "–";
}

/** "a:b" keys shown as "a · b". */
function pairs(counts: Counts): Bucket[] {
  return ordered(counts).slice(0, BREAKDOWN_ROWS).map(([key, n]) => [key.replace(":", " · "), n]);
}

function measureCell(rule: Rule, measure: Measure | null, miss = false): string {
  if (!measure || measure.value === null) return `<span class="muted">–</span>`;
  return `<span${miss ? ` class="miss"` : ""}>${sampled(esc(formatValue(rule, measure.value)), measure.n)}</span>`;
}

export function attentionSection(findings: Finding[], range: number, reports: ReportsByPage): string {
  const flags = findings.filter((f) => f.status === "flag");
  const ok = findings.filter((f) => f.status === "ok");
  const lowN = findings.filter((f) => f.status === "low_n");
  const row = (f: Finding, why: boolean) => `<tr>
    <td><b>${esc(f.rule.title)}</b> <code>${esc(f.item.label)}</code>${f.item.detail ? `<div class="why">${esc(f.item.detail)}</div>` : ""}</td>
    <td class="num">${measureCell(f.rule, f.item.measure, f.status === "flag")}</td>
    <td class="num nowrap">${esc(formatTarget(f.rule, f.target))}</td>
    <td class="num">${measureCell(f.rule, f.prev)}</td>
    ${why ? `<td class="why">${esc(f.reasons.join("; "))}</td>` : ""}
    <td class="nowrap">${reportsLink(f.item.page, reports)}</td>
    <td><a href="#${esc(f.rule.anchor)}">details</a></td></tr>`;
  const head = (why: boolean) => `<thead><tr><th>Metric</th><th class="num">Now</th><th class="num">Target</th><th class="num">Previous ${range} days</th>
    ${why ? "<th>Why</th>" : ""}<th>Reports</th><th></th></tr></thead>`;
  return `<section id="attention">
  <h2>Needs attention <small>last ${range} days vs the ${range} days before; targets in <code>src/targets.ts</code></small></h2>
  ${flags.length
    ? `<table class="attention">${head(true)}<tbody>${flags.map((f) => row(f, true)).join("")}</tbody></table>`
    : `<p class="empty">Nothing needs attention: every metric with enough data is on target.</p>`}
  ${ok.length ? `<details><summary>On target (${ok.length})</summary><table class="attention">${head(false)}<tbody>${ok.map((f) => row(f, false)).join("")}</tbody></table></details>` : ""}
  ${lowN.length
    ? `<p class="low-n">Not enough data yet: ${lowN.map((f) => `${esc(f.rule.title)} <code>${esc(f.item.label)}</code> (n=${fmt(f.item.measure.n)}, needs ${f.rule.minN})`).join(" &middot; ")}</p>`
    : ""}
</section>`;
}

export function versionSection(versions: VersionPeriod[], rows: VersionRow[]): string {
  if (!versions.length) return `<section id="versions"><h2>Version comparison</h2><p class="empty">No usage in this range.</p></section>`;
  const body = rows.map((r) => `<tr><td>${esc(r.rule.title)} <code>${esc(r.item.label)}</code></td>
    <td class="num nowrap">${esc(formatTarget(r.rule, r.target))}</td>
    ${r.cells.map((c) => `<td class="num">${measureCell(r.rule, c, c !== null && missesTarget(r.rule, r.target, c))}</td>`).join("")}</tr>`);
  return `<section id="versions">
  <h2>Version comparison <small>selected range, newest ${versions.length} version${versions.length === 1 ? "" : "s"}; red = misses target</small></h2>
  <table><thead><tr><th>Metric</th><th class="num">Target</th>${versions.map((v) =>
    `<th class="num">${esc(v.version)}<br><small class="n">${fmt(v.installDays)} install-days</small></th>`).join("")}</tr></thead>
  <tbody>${body.join("")}</tbody></table>
</section>`;
}

export function firstWeekSection(m: UxMetrics): string {
  const day0 = m.installAge.get("0d") ?? 0;
  const week = m.installAge.get("1-7d") ?? 0;
  const names = [...MILESTONES, ...[...m.activation.keys()].filter((k) => !MILESTONES.includes(k)).sort()];
  const rows = names.map((name) => {
    const counts = m.activation.get(name) ?? new Map<string, number>();
    return `<tr><td><code>${esc(name)}</code></td><td class="num">${pctN(counts.get("0d") ?? 0, day0)}</td><td class="num">${pctN(counts.get("1-7d") ?? 0, week)}</td></tr>`;
  });
  return `<section id="first-week">
  <h2>First week <small>share of install-days at that install age that reached the milestone (from <code>activation:*</code>)</small></h2>
  <table class="narrow"><thead><tr><th>Milestone</th><th class="num">Day 0 (first day)</th><th class="num">Days 1-7</th></tr></thead><tbody>${rows.join("")}</tbody></table>
</section>`;
}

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
  const rating = average(m.ratings).value;
  return `<section id="overview">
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
  const stickiness = average(m.activeDays7).value;
  return `<section id="engagement">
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
    const success = (t.steps.get("done") ?? 0) + (t.steps.get("save_next") ?? 0);
    const other = [...t.steps].filter(([step]) => !TASK_STEPS.includes(step));
    const ease = average(m.ease.get(name) ?? new Map());
    const skipped = m.ease.get(name)?.get("skipped") ?? 0;
    return `<tr><td><code>${esc(name)}</code></td>
      <td class="num">${rate100(open, m.installDays)}</td>
      <td class="num"><b>${pctN(success, open)}</b></td>
      <td class="num">${pctN(t.steps.get("cancel") ?? 0, open)}</td>
      <td>${inlineList(ordered(t.cancelStages, CANCEL_STAGES), "share")}</td>
      <td>${inlineList(other, "count")}</td>
      <td class="num">${ease.value === null ? `<span class="muted">–</span>` : sampled(ease.value.toFixed(1), ease.n)}${skipped ? ` <small class="n">${fmt(skipped)} skipped</small>` : ""}</td>
      <td>${miniBars(ordered(t.time, BUCKETS.taskTime))}</td>
      <td>${inlineList([...t.sources], "share")}</td></tr>`;
  });
  const table = rows.length
    ? `<table><thead><tr><th>Task</th><th class="num">Opened /100 install-days</th><th class="num">Success</th><th class="num">Cancelled</th>
      <th>Cancelled at</th><th>Other steps</th><th class="num">Ease (1-7)</th><th>Time to done</th><th>Started from</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="empty">No task events in this range.</p>`;
  return `<section id="tasks">
  <h2>Task success <small>success = (done + save_next) / opened; cancelled at = form empty / partly / fully filled</small></h2>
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

export function navigationSection(m: UxMetrics, reports: ReportsByPage): string {
  const pages = [...m.pages].sort(([, a], [, b]) => b.views - a.views);
  const rows = pages.map(([name, p]) =>
    `<tr><td><code>${esc(name)}</code></td><td class="num">${rate100(p.views, m.installDays)}</td>
      <td>${inlineList(ordered(p.via, BUCKETS.via), "share")}</td><td>${miniBars(ordered(p.time, BUCKETS.pageTime))}</td>
      <td class="num">${p.views ? pctN(m.emptyPages.get(name) ?? 0, p.views) : `<span class="muted">–</span>`}</td>
      <td class="num">${rate100(m.searchEmpty.get(name) ?? 0, m.installDays)}</td>
      <td class="num">${rate100(m.slowInteractions.get(name) ?? 0, m.installDays)}</td>
      <td class="num">${rate100(m.errorPages.get(name) ?? 0, m.installDays)}</td>
      <td class="nowrap">${reportsLink(name, reports)}</td></tr>`);
  return `<section id="navigation">
  <h2>Navigation <small>per page; rates per 100 install-days (n=${fmt(m.installDays)}); reports are all time</small></h2>
  ${rows.length
    ? `<table><thead><tr><th>Page</th><th class="num">Views</th><th>Arrived via</th><th>Time on page (per visit)</th><th class="num">Empty state</th>
      <th class="num">No-result searches</th><th class="num">Slow interactions</th><th class="num">Errors</th><th>Reports</th></tr></thead><tbody>${rows.join("")}</tbody></table>`
    : `<p class="empty">No page views in this range.</p>`}
</section>`;
}

function confirmTable(m: UxMetrics): string {
  const rows = ["normal", "danger"].map((kind) => {
    const yes = m.confirms.get(`${kind}:yes`) ?? 0;
    const no = m.confirms.get(`${kind}:no`) ?? 0;
    return `<tr><td>${kind}</td><td class="num">${fmt(yes + no)}</td><td class="num">${pctN(yes, yes + no)}</td><td class="num">${pctN(no, yes + no)}</td></tr>`;
  });
  return `<table><thead><tr><th>Confirm</th><th class="num">Shown</th><th class="num">Accepted</th><th class="num">Backed out</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

export function frictionSection(m: UxMetrics, sessions: number): string {
  const undo = m.features.get("undo") ?? new Map<string, number>();
  const dangerYes = m.confirms.get("danger:yes") ?? 0;
  return `<section id="friction">
  <h2>Friction &amp; errors</h2>
  <p class="stats">
    <span><b>${rate100(sum(m.rageClicks), sessions)}</b> rage clicks per 100 sessions <small class="n">n=${fmt(sessions)}</small></span>
    <span><b>${rate100(sum(m.errors), m.installDays)}</b> errors per 100 install-days <small class="n">n=${fmt(m.installDays)}</small></span>
    <span><b>${rate100(sum(m.blockedSaves), m.installDays)}</b> blocked saves per 100 install-days</span>
    <span><b>${rate100(sum(m.slowInteractions), m.installDays)}</b> slow interactions per 100 install-days</span></p>
  <div class="cards">
    ${card("Rage clicks by page &middot; area", distribution(pairs(m.rageSpots)))}
    ${card("Blocked saves by form &middot; field", distribution(pairs(m.blockedSaves)))}
    ${card("Errors by kind", distribution(ordered(m.errors, ERROR_KINDS)))}
    ${card("Errors by page <span class=\"muted\">(v1.3+)</span>", distribution(ordered(m.errorPages).slice(0, BREAKDOWN_ROWS)))}
    ${card("Searches with no results by page", distribution(ordered(m.searchEmpty).slice(0, BREAKDOWN_ROWS)))}
    ${card("Slow interactions by page", distribution(ordered(m.slowInteractions).slice(0, BREAKDOWN_ROWS)))}
    ${card("Confirm dialogs", `${confirmTable(m)}
      <p class="note">Danger confirms accepted: <b>${fmt(dangerYes)}</b> &middot; undo used: <b>${fmt(sum(undo))}</b>
      ${undo.size ? `(${inlineList([...undo].filter(([d]) => d), "count")})` : ""}</p>`)}
    ${card("Startup time", distribution(ordered(m.startup, BUCKETS.startup)))}
  </div>
</section>`;
}

/** name / reached-share table from one reach:<kind> map. */
function reachTable(counts: Counts | undefined, installDays: number, label: string): string {
  if (!counts?.size) return `<p class="empty">No reach:* data in this range.</p>`;
  const rows = ordered(counts);
  const max = rows[0][1];
  return `<table class="dist"><thead><tr><th>${esc(label)}</th><th></th><th class="num">Install-days</th></tr></thead><tbody>${rows
    .map(([name, n]) => `<tr><td><code>${esc(name)}</code></td><td class="meter-cell">${meter(n, max)}</td><td class="num">${pctN(n, installDays)}</td></tr>`)
    .join("")}</tbody></table>`;
}

export function adoptionSection(m: UxMetrics): string {
  const taskOpen = m.reach.get("task_open") ?? new Map<string, number>();
  const taskDone = m.reach.get("task_done") ?? new Map<string, number>();
  const taskNames = [...new Set([...taskOpen.keys(), ...taskDone.keys()])].sort((a, b) => (taskOpen.get(b) ?? 0) - (taskOpen.get(a) ?? 0));
  const logged = sum(m.reach.get("session_logged") ?? new Map());

  const features = [...m.features].map(([name, details]) => ({ name, details, total: sum(details) })).sort((a, b) => b.total - a.total);
  const featureRows = features.map((f) =>
    `<tr><td><code>${esc(f.name)}</code></td><td class="num">${rate100(f.total, m.installDays)}</td>
      <td>${inlineList([...f.details].filter(([d]) => d), "count", 6)}</td></tr>`);

  // feature:table_sort:<page>:<column> → per page, the most sorted columns.
  const sorts = new Map<string, Counts>();
  for (const [detail, n] of m.features.get("table_sort") ?? []) {
    const [page, column = "(unknown)"] = detail.split(":");
    add(entry(sorts, page, () => new Map()), column, n);
  }
  const sortRows = [...sorts].sort(([, a], [, b]) => sum(b) - sum(a)).map(([page, columns]) =>
    `<tr><td><code>${esc(page)}</code></td><td class="num">${fmt(sum(columns))}</td><td>${inlineList([...columns], "share", 6)}</td></tr>`);

  return `<section id="adoption">
  <h2>Adoption <small>share of install-days that used it (from <code>reach:*</code>, n = ${fmt(m.installDays)} install-days)</small></h2>
  <p class="stats"><span><b>${pctN(logged, m.installDays)}</b> of install-days logged a session</span></p>
  <div class="cards">
    ${card("Pages visited", reachTable(m.reach.get("page"), m.installDays, "Page"))}
    ${card("Features used", reachTable(m.reach.get("feature"), m.installDays, "Feature"))}
    ${card("Tasks", taskNames.length
      ? `<table><thead><tr><th>Task</th><th class="num">Opened</th><th class="num">Done</th></tr></thead><tbody>${taskNames.map((t) =>
        `<tr><td><code>${esc(t)}</code></td><td class="num">${pctN(taskOpen.get(t) ?? 0, m.installDays)}</td><td class="num">${pctN(taskDone.get(t) ?? 0, m.installDays)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="empty">No reach:task_* data in this range.</p>`)}
  </div>
  <h3>Feature uses <span class="muted">feature:* events per 100 install-days</span></h3>
  ${featureRows.length
    ? `<table><thead><tr><th>Feature</th><th class="num">Uses /100 install-days</th><th>Details</th></tr></thead><tbody>${featureRows.join("")}</tbody></table>`
    : `<p class="empty">No feature use in this range.</p>`}
  <h3>Table sorting <span class="muted">most sorted columns per page</span></h3>
  ${sortRows.length
    ? `<table><thead><tr><th>Page</th><th class="num">Sorts</th><th>Columns</th></tr></thead><tbody>${sortRows.join("")}</tbody></table>`
    : `<p class="empty">No table sorting in this range.</p>`}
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
  return `<section id="environment">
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

export interface SessionsView {
  /** Sessions per day over the whole range (not sampled). */
  days: Bucket[];
  /** Metrics from the sampled (most recent) sessions. */
  stats: JourneyStats;
  maxSessions: number;
  maxEvents: number;
  /** Exit pages only count sessions whose day is on or before this. */
  lastEndedDay: string;
  csvHref: string;
}

/** "42s", "4m 12s", "1h 05m"; "–" without data. */
function duration(seconds: number | null): string {
  if (seconds === null) return "–";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export function sessionsSection(v: SessionsView): string {
  const s = v.stats;
  const total = v.days.reduce((n, [, count]) => n + count, 0);
  const labels = (bounds: readonly (readonly [string, number])[]) => bounds.map(([label]) => label);
  const sample = s.sessions < total
    ? `the ${fmt(s.sessions)} most recent of ${fmt(total)} sessions in range`
    : `all ${fmt(total)} sessions in range`;

  const paths = s.paths.map(([path, n]) =>
    `<tr><td>${esc(path)}</td><td class="num">${fmt(n)}</td><td class="num muted">${pct(n, s.pathSessions)}</td></tr>`);
  if (s.pathsOther) {
    paths.push(`<tr><td class="muted">other (${fmt(s.pathsOtherDistinct)} paths seen in fewer than ${PATH_MIN_SESSIONS} sessions each)</td>
      <td class="num">${fmt(s.pathsOther)}</td><td class="num muted">${pct(s.pathsOther, s.pathSessions)}</td></tr>`);
  }

  const tasks = [...s.tasks].sort(([, a], [, b]) => b.opened - a.opened || b.done - a.done).map(([name, f]) =>
    `<tr><td><code>${esc(name)}</code></td><td class="num">${fmt(f.opened)}</td><td class="num">${pctN(f.opened, s.sessions)}</td>
      <td class="num"><b>${pctN(f.done, f.opened)}</b></td>
      <td class="num">${pctN(f.cancelled, f.opened)}</td><td class="num">${pctN(f.errored, f.opened)}</td>
      <td class="num">${duration(median(f.times))}</td></tr>`);

  const giveUps = [...s.beforeGiveUp].sort(([, a], [, b]) => sum(b) - sum(a)).map(([key, before]) =>
    `<tr><td><code>${esc(key)}</code></td><td class="num">${fmt(sum(before))}</td><td>${inlineList([...before], "count")}</td></tr>`);

  const exits = ordered(s.exitPages);
  const exitRows = exits.slice(0, EXIT_PAGES_SHOWN);
  if (exits.length > EXIT_PAGES_SHOWN) {
    exitRows.push([`other pages (${exits.length - EXIT_PAGES_SHOWN})`, exits.slice(EXIT_PAGES_SHOWN).reduce((n, [, c]) => n + c, 0)]);
  }

  return `<section id="sessions">
  <h2>Sessions <small>one app session each, in order; raw data kept 90 days &middot; <a href="${esc(v.csvHref)}">Download CSV</a></small></h2>
  <p class="stats">
    <span><b>${fmt(total)}</b> sessions</span>
    <span><b>${duration(s.medianLength)}</b> median length</span>
    <span><b>${s.medianEvents === null ? "–" : fmt(s.medianEvents)}</b> median events per session</span></p>
  ${barChart(v.days, "Sessions per day")}
  <p class="note">Everything below uses ${sample} (by session day; at most ${fmt(v.maxSessions)} sessions and ${fmt(v.maxEvents)} events are read).</p>
  <div class="cards">
    <div><h3>Session length</h3>${distribution(ordered(s.lengths, labels(LENGTH_BUCKETS)))}</div>
    <div><h3>Events per session</h3>${distribution(ordered(s.eventCounts, labels(EVENT_BUCKETS)))}</div>
    <div><h3>Time to first session logged <span class="muted">(${fmt(s.firstLoggedSessions)} sessions, ${pct(s.firstLoggedSessions, s.sessions)}; median ${duration(s.medianFirstLogged)})</span></h3>
      ${distribution(ordered(s.firstLogged, labels(FIRST_LOGGED_BUCKETS)))}</div>
  </div>

  <h3>Paths <span class="muted">first ${PATH_LENGTH} pages visited (repeats collapsed), ${fmt(s.pathSessions)} sessions with a page view</span></h3>
  ${paths.length
    ? `<table><thead><tr><th>Path</th><th class="num">Sessions</th><th class="num">Share</th></tr></thead><tbody>${paths.join("")}</tbody></table>`
    : `<p class="empty">No page views in these sessions.</p>`}

  <h3>Task funnels within a session <span class="muted">after the first open; time = first open to first done</span></h3>
  ${tasks.length
    ? `<table><thead><tr><th>Task</th><th class="num">Sessions opened</th><th class="num">Of sessions</th><th class="num">Done</th>
      <th class="num">Cancelled</th><th class="num">Error</th><th class="num">Median time to done</th></tr></thead><tbody>${tasks.join("")}</tbody></table>`
    : `<p class="empty">No tasks opened in these sessions.</p>`}

  <h3>Before giving up <span class="muted">the event right before each cancel or rage click</span></h3>
  ${giveUps.length
    ? `<table><thead><tr><th>Event</th><th class="num">Times</th><th>Right before</th></tr></thead><tbody>${giveUps.join("")}</tbody></table>`
    : `<p class="empty">No cancels or rage clicks in these sessions.</p>`}

  <h3>Exit pages <span class="muted">last page viewed, ${fmt(s.endedSessions)} sessions from ${esc(v.lastEndedDay)} or earlier (so they have ended)</span></h3>
  ${exitRows.length
    ? `<table class="dist"><tbody>${exitRows.map(([page, n]) =>
      `<tr><td>${esc(page)}</td><td class="meter-cell">${meter(n, exitRows[0][1])}</td><td class="num">${fmt(n)}</td><td class="num muted">${pct(n, s.endedSessions)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="empty">No ended sessions with a page view.</p>`}
</section>`;
}
