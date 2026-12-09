// Turns aggregated usage keys (see README "Key catalog") into UX metrics for the dashboard.
// Pure functions so they can be unit-tested under plain Node.

import { INSTALL_DAY_KEY } from "./validate.ts";

export type Counts = Map<string, number>;

export interface TaskStats {
  steps: Counts;
  /** Stage of `task:<task>:cancel:<stage>` (empty | partial | filled); "(unknown)" for 3-segment cancels. */
  cancelStages: Counts;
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
  /** Rage clicks by page. */
  rageClicks: Counts;
  /** Rage clicks by "<page>:<area>"; area "(unknown)" for v1.2 clients. */
  rageSpots: Counts;
  /** Errors by kind. */
  errors: Counts;
  /** Errors by page; v1.2 clients send no page. */
  errorPages: Counts;
  /** friction:blocked_save by "<form>:<field>". */
  blockedSaves: Counts;
  /** friction:search_empty by page. */
  searchEmpty: Counts;
  /** empty:<page>: an empty state was shown. */
  emptyPages: Counts;
  /** perf:slow_interaction by page. */
  slowInteractions: Counts;
  /** ease:<task>:<1-7|skipped> by task. */
  ease: Map<string, Counts>;
  /** reach:<kind>[:<name>], one per install-day: kind (page | feature | task_open | task_done | session_logged) → name → install-days. */
  reach: Map<string, Counts>;
  /** activation:<milestone>:<install age bucket>, one per install-day. */
  activation: Map<string, Counts>;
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

/** A rate and the sample size behind it; value is null when n is 0. */
export interface Measure {
  value: number | null;
  n: number;
}

/** part / whole as a fraction (0.25 = 25%), n = whole. */
export function ratio(part: number, whole: number): Measure {
  return { value: whole > 0 ? part / whole : null, n: whole };
}

/** Events per 100 of base (install-days, sessions), n = base. */
export function per100(count: number, base: number): Measure {
  return { value: base > 0 ? (count / base) * 100 : null, n: base };
}

/** Numeric bucket labels with their weight (e.g. ease 1..7 without "skipped") as a mean, n = numeric samples. */
export function average(counts: Counts): Measure {
  let n = 0;
  for (const [label, count] of counts) if (Number.isFinite(Number(label))) n += count;
  return { value: mean(counts), n };
}

/** Semver order, newest first; a prerelease sorts before its release. */
export function compareVersionsDesc(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.split("-", 2);
    return { parts: core.split(".").map(Number), pre };
  };
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x.parts[i] !== y.parts[i]) return (y.parts[i] ?? 0) - (x.parts[i] ?? 0);
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return -1;
  if (y.pre === undefined) return 1;
  return y.pre.localeCompare(x.pre, "en", { numeric: true });
}

export function add(counts: Counts, key: string, n: number): void {
  counts.set(key, (counts.get(key) ?? 0) + n);
}

export function sum(counts: Counts): number {
  let total = 0;
  for (const n of counts.values()) total += n;
  return total;
}

export function entry<V>(map: Map<string, V>, key: string, create: () => V): V {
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
    rageClicks: new Map(), rageSpots: new Map(), errors: new Map(), errorPages: new Map(), blockedSaves: new Map(),
    searchEmpty: new Map(), emptyPages: new Map(), slowInteractions: new Map(), ease: new Map(), reach: new Map(),
    activation: new Map(), confirms: new Map(), startup: new Map(), features: new Map(), env: new Map(), state: new Map(),
  };
  const task = (name: string) => entry(m.tasks, name, () => ({ steps: new Map(), cancelStages: new Map(), time: new Map(), sources: new Map() }));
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
        // task:<task>:<step>[:<stage>]; the step is always the third segment.
        if (a !== undefined && b !== undefined) {
          add(task(a).steps, b, n);
          if (b === "cancel") add(task(a).cancelStages, more[0] ?? "(unknown)", n);
        }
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
        if (a === "rage_click") {
          add(m.rageClicks, b ?? "(unknown)", n);
          add(m.rageSpots, `${b ?? "(unknown)"}:${more[0] ?? "(unknown)"}`, n);
        } else if (a === "blocked_save" && b !== undefined) {
          add(m.blockedSaves, `${b}:${more[0] ?? "(unknown)"}`, n);
        } else if (a === "search_empty" && b !== undefined) {
          add(m.searchEmpty, b, n);
        }
        break;
      case "empty":
        if (a !== undefined) add(m.emptyPages, a, n);
        break;
      case "error":
        // error:<kind>[:<page>]
        if (a !== undefined) add(m.errors, a, n);
        if (b !== undefined) add(m.errorPages, b, n);
        break;
      case "ease":
        if (a !== undefined && b !== undefined) add(entry(m.ease, a, () => new Map()), b, n);
        break;
      case "reach":
        if (a !== undefined) add(entry(m.reach, a, () => new Map()), tail ?? "", n);
        break;
      case "activation":
        if (a !== undefined && b !== undefined) add(entry(m.activation, a, () => new Map()), b, n);
        break;
      case "perf":
        if (a === "startup" && b !== undefined) add(m.startup, b, n);
        else if (a === "slow_interaction" && b !== undefined) add(m.slowInteractions, b, n);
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
