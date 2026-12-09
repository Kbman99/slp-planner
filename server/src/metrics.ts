// Turns aggregated usage keys (see README "Key catalog") into UX metrics for the dashboard.
// Pure functions so they can be unit-tested under plain Node.

import { INSTALL_DAY_KEY } from "./validate.ts";

export type Counts = Map<string, number>;

export interface TaskStats {
  steps: Counts;
  time: Counts;
  sources: Counts;
}

export interface PageStats {
  views: number;
  via: Counts;
  time: Counts;
}

export interface UxMetrics {
  installDays: number;
  launches: number;
  activeMinutes: number;
  bugReports: number;
  feedback: number;
  ratings: Counts;
  categories: Counts;
  dayActive: Counts;
  activeDays7: Counts;
  installAge: Counts;
  tasks: Map<string, TaskStats>;
  /** `session_logged:` remainder, e.g. "new:group:3-4" */
  sessionsLogged: Counts;
  pages: Map<string, PageStats>;
  rageClicks: Counts;
  errors: Counts;
  /** "<normal|danger>:<yes|no>" */
  confirms: Counts;
  startup: Counts;
  features: Map<string, Counts>;
  env: Map<string, Counts>;
  state: Map<string, Counts>;
}

/** Canonical bucket orders; buckets not listed here sort after these by count. */
export const BUCKETS = {
  dayActive: ["0-5m", "5-15m", "15-30m", "30-60m", "1-2h", "2h_plus"],
  installAge: ["0d", "1-7d", "8-30d", "31-90d", "91-365d", "365d_plus"],
  activeDays7: ["1", "2", "3", "4", "5", "6", "7"],
  pageTime: ["lt10s", "10-30s", "30s-2m", "2-10m", "10m_plus"],
  taskTime: ["lt10s", "10-30s", "30s-1m", "1-2m", "2-5m", "5m_plus"],
  startup: ["lt1s", "1-2s", "2-5s", "5s_plus"],
  via: ["start", "sidebar", "quick_link", "link"],
  width: ["lt1280", "1280-1599", "1600-1919", "1920_plus"],
  /** Caseload size (state:caseload:*) and session group size (session_logged:*:*:<size>). */
  size: ["0", "1", "2-3", "4-5", "6-10", "11-25", "26-50", "51_plus"],
} as const;

export function add(counts: Counts, key: string, n: number): void {
  counts.set(key, (counts.get(key) ?? 0) + n);
}

export function sum(counts: Counts): number {
  let total = 0;
  for (const n of counts.values()) total += n;
  return total;
}

function entry<V>(map: Map<string, V>, key: string, create: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = create();
    map.set(key, value);
  }
  return value;
}

/**
 * Buckets in display order: every bucket from `order` (0 when absent, so histograms keep their
 * shape), then any other buckets by descending count.
 */
export function ordered(counts: Counts, order: readonly string[] = []): [string, number][] {
  const known = order.map((b): [string, number] => [b, counts.get(b) ?? 0]);
  const rest = [...counts].filter(([b]) => !order.includes(b)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return [...known, ...rest];
}

/** Weighted mean of numeric bucket labels (e.g. ratings 1..5), or null without data. */
export function mean(counts: Counts): number | null {
  let total = 0;
  let weight = 0;
  for (const [label, n] of counts) {
    const value = Number(label);
    if (!Number.isFinite(value)) continue;
    total += value * n;
    weight += n;
  }
  return weight ? total / weight : null;
}

export function aggregate(rows: Iterable<readonly [key: string, n: number]>): UxMetrics {
  const m: UxMetrics = {
    installDays: 0, launches: 0, activeMinutes: 0, bugReports: 0, feedback: 0,
    ratings: new Map(), categories: new Map(), dayActive: new Map(), activeDays7: new Map(),
    installAge: new Map(), tasks: new Map(), sessionsLogged: new Map(), pages: new Map(),
    rageClicks: new Map(), errors: new Map(), confirms: new Map(), startup: new Map(),
    features: new Map(), env: new Map(), state: new Map(),
  };
  const task = (name: string) => entry(m.tasks, name, () => ({ steps: new Map(), time: new Map(), sources: new Map() }));
  const page = (name: string) => entry(m.pages, name, () => ({ views: 0, via: new Map(), time: new Map() }));

  for (const [key, n] of rows) {
    if (key === INSTALL_DAY_KEY) {
      m.installDays += n;
      continue;
    }
    const [head, a, b, ...more] = key.split(":");
    // Everything after the second segment, for keys whose value may itself contain ":".
    const tail = b === undefined ? undefined : [b, ...more].join(":");
    switch (head) {
      case "app":
        if (a === "open") m.launches += n;
        break;
      case "engagement":
        if (a === "active_min" && b === undefined) m.activeMinutes += n;
        else if (a === "day_active" && b !== undefined) add(m.dayActive, b, n);
        break;
      case "retention":
        if (a === "install_age" && b !== undefined) add(m.installAge, b, n);
        else if (a === "active_days_7" && b !== undefined) add(m.activeDays7, b, n);
        break;
      case "page_view":
        if (a !== undefined) {
          const p = page(a);
          p.views += n;
          add(p.via, b ?? "(none)", n);
        }
        break;
      case "page_time":
        if (a !== undefined && b !== undefined) add(page(a).time, b, n);
        break;
      case "task":
        if (a !== undefined && b !== undefined) add(task(a).steps, b, n);
        break;
      case "task_time":
        if (a !== undefined && b !== undefined) add(task(a).time, b, n);
        break;
      case "task_source":
        if (a !== undefined && b !== undefined) add(task(a).sources, b, n);
        break;
      case "session_logged":
        if (a !== undefined) add(m.sessionsLogged, key.slice("session_logged:".length), n);
        break;
      case "feature":
        if (a !== undefined) add(entry(m.features, a, () => new Map()), tail ?? "", n);
        break;
      case "confirm":
        if (a !== undefined && b !== undefined) add(m.confirms, `${a}:${b}`, n);
        break;
      case "friction":
        if (a === "rage_click") add(m.rageClicks, b ?? "(unknown)", n);
        break;
      case "error":
        if (a !== undefined) add(m.errors, a, n);
        break;
      case "perf":
        if (a === "startup" && b !== undefined) add(m.startup, b, n);
        break;
      case "env":
      case "state":
        if (a !== undefined && tail !== undefined) add(entry(m[head], a, () => new Map()), tail, n);
        break;
      case "report":
        if (a === "bug" && b === undefined) m.bugReports += n;
        else if (a === "feedback" && b === undefined) m.feedback += n;
        else if (a === "rating" && b !== undefined) add(m.ratings, b, n);
        else if (a === "category" && b !== undefined) add(m.categories, b, n);
        break;
    }
  }
  return m;
}
