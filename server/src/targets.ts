// "Needs attention" rules: what the dashboard checks, against which targets. Tweak targets here.
//
// Every rule turns one period (a date range, optionally one app version) into items, each a
// measured value with its sample size n. src/attention.ts evaluates each item for the selected
// range and the range before it, and flags an item when, with at least `minN` samples:
//   - it misses `target` (goal "min": value must be >= target; goal "max": value must be <= target), or
//   - it got worse than the previous range by at least `worsenBy` (0.5 = 50% worse), when the
//     previous range also had at least `minN` samples.
// Units: "pct" values are fractions (0.9 = 90%), "per100" values are counts per 100 install-days
// (or sessions, see `per`), "avg" values are plain averages.

import { average, per100, ratio, sum, type Counts, type Measure, type UxMetrics } from "./metrics.ts";

export interface Period {
  m: UxMetrics;
  /** Sessions in the sessions table (POST /v1/session) for the same days and versions. */
  sessions: number;
}

export interface RuleItem {
  /** Stable within a rule (task, page, ...) so ranges and versions can be compared. */
  id: string;
  label: string;
  measure: Measure;
  /** Page the item is about, for the reports-by-page link. */
  page?: string;
  /** Extra context, e.g. the top page and area of rage clicks. */
  detail?: string;
}

export interface Rule {
  id: string;
  title: string;
  /** id of the dashboard section that explains the metric. */
  anchor: string;
  unit: "pct" | "per100" | "avg";
  /** What per100 counts per: "install-days" or "sessions". */
  per?: string;
  goal: "min" | "max";
  /** Omit for rules that only flag a worsening. */
  target?: number | ((item: RuleItem) => number);
  worsenBy?: number;
  /** Items with fewer samples show "not enough data yet". */
  minN: number;
  /** Include in the version comparison table. */
  compare: boolean;
  items(p: Period): RuleItem[];
}

/** A new error kind in a version is flagged only when the previous version had this many install-days. */
export const NEW_ERROR_MIN_PREVIOUS = 10;
/** Per-page / per-field rules check at most this many items (largest first). */
const TOP = 3;

const SLOW_LOG_BUCKETS = ["1-2m", "2-5m", "5m_plus"];
const SLOW_STARTUP_BUCKETS = ["2-5s", "5s_plus"];

function top(counts: Counts, limit = TOP): [string, number][] {
  return [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

/** "<a>:<b>" → "a · b" for labels. */
function pair(key: string): string {
  return key.replace(":", " · ");
}

export const RULES: readonly Rule[] = [
  {
    id: "task_success",
    title: "Task success",
    anchor: "tasks",
    unit: "pct",
    goal: "min",
    // (done + save_next) / open. Logging a session is the core job, so it has the higher bar.
    target: (item) => (item.id === "log_session" ? 0.9 : 0.8),
    worsenBy: 0.1,
    minN: 10,
    compare: true,
    items: ({ m }) =>
      [...m.tasks].filter(([, t]) => (t.steps.get("open") ?? 0) > 0).map(([task, t]) => ({
        id: task,
        label: task,
        measure: ratio((t.steps.get("done") ?? 0) + (t.steps.get("save_next") ?? 0), t.steps.get("open") ?? 0),
      })),
  },
  {
    id: "log_session_slow",
    title: "Logging a session takes 1 min or more",
    anchor: "tasks",
    unit: "pct",
    goal: "max",
    target: 0.3,
    minN: 10,
    compare: true,
    items: ({ m }) => {
      const time = m.tasks.get("log_session")?.time ?? new Map<string, number>();
      return [{ id: "log_session", label: "log_session", measure: ratio(SLOW_LOG_BUCKETS.reduce((n, b) => n + (time.get(b) ?? 0), 0), sum(time)) }];
    },
  },
  {
    id: "errors",
    title: "Errors",
    anchor: "friction",
    unit: "per100",
    per: "install-days",
    goal: "max",
    target: 0,
    minN: 10,
    compare: true,
    items: ({ m }) => {
      const [page] = top(m.errorPages, 1);
      return [{
        id: "all",
        label: "any error:*",
        measure: per100(sum(m.errors), m.installDays),
        page: page?.[0],
        detail: [top(m.errors).map(([k, n]) => `${k} ${n}`).join(", "), page ? `most on ${page[0]}` : ""].filter(Boolean).join("; "),
      }];
    },
  },
  {
    id: "rage_clicks",
    title: "Rage clicks",
    anchor: "friction",
    unit: "per100",
    per: "sessions",
    goal: "max",
    worsenBy: 0.5,
    minN: 10,
    compare: true,
    items: ({ m, sessions }) => {
      const [spot] = top(m.rageSpots, 1);
      return [{
        id: "all",
        label: "rage clicks",
        measure: per100(sum(m.rageClicks), sessions),
        page: spot?.[0].split(":")[0],
        detail: spot ? `top: ${pair(spot[0])} (${spot[1]})` : undefined,
      }];
    },
  },
  {
    id: "blocked_saves",
    title: "Blocked saves",
    anchor: "friction",
    unit: "per100",
    per: "install-days",
    goal: "max",
    target: 5,
    minN: 10,
    compare: false,
    items: ({ m }) => top(m.blockedSaves).map(([field, n]) => ({ id: field, label: pair(field), measure: per100(n, m.installDays) })),
  },
  {
    id: "search_empty",
    title: "Searches with no results",
    anchor: "friction",
    unit: "per100",
    per: "install-days",
    goal: "max",
    target: 10,
    minN: 10,
    compare: false,
    items: ({ m }) => top(m.searchEmpty).map(([page, n]) => ({ id: page, label: page, page, measure: per100(n, m.installDays) })),
  },
  {
    id: "empty_pages",
    title: "Empty page (share of views)",
    anchor: "navigation",
    unit: "pct",
    goal: "max",
    target: 0.25,
    minN: 10,
    compare: false,
    items: ({ m }) => top(m.emptyPages).map(([page, n]) => ({ id: page, label: page, page, measure: ratio(n, m.pages.get(page)?.views ?? 0) })),
  },
  {
    id: "danger_backout",
    title: "Dangerous confirms backed out",
    anchor: "friction",
    unit: "pct",
    goal: "max",
    target: 0.3,
    minN: 10,
    compare: true,
    items: ({ m }) => {
      const no = m.confirms.get("danger:no") ?? 0;
      return [{ id: "danger", label: "confirm:danger", measure: ratio(no, no + (m.confirms.get("danger:yes") ?? 0)) }];
    },
  },
  {
    id: "ease",
    title: "Ease rating (1-7)",
    anchor: "tasks",
    unit: "avg",
    goal: "min",
    target: 5.5,
    minN: 5,
    compare: true,
    items: ({ m }) => [...m.ease].map(([task, ratings]) => ({ id: task, label: task, measure: average(ratings) })),
  },
  {
    id: "slow_startup",
    title: "Startup takes 2 s or more",
    anchor: "friction",
    unit: "pct",
    goal: "max",
    target: 0.2,
    minN: 10,
    compare: true,
    items: ({ m }) => [{
      id: "startup",
      label: "perf:startup",
      measure: ratio(SLOW_STARTUP_BUCKETS.reduce((n, b) => n + (m.startup.get(b) ?? 0), 0), sum(m.startup)),
    }],
  },
  {
    id: "slow_interactions",
    title: "Slow interactions",
    anchor: "friction",
    unit: "per100",
    per: "install-days",
    goal: "max",
    target: 10,
    minN: 10,
    compare: false,
    items: ({ m }) => top(m.slowInteractions).map(([page, n]) => ({ id: page, label: page, page, measure: per100(n, m.installDays) })),
  },
  {
    id: "activation",
    title: "First-day activation (session logged on day 0)",
    anchor: "first-week",
    unit: "pct",
    goal: "min",
    target: 0.5,
    minN: 10,
    compare: true,
    items: ({ m }) => [{
      id: "session_logged",
      label: "session_logged",
      measure: ratio(m.activation.get("session_logged")?.get("0d") ?? 0, m.installAge.get("0d") ?? 0),
    }],
  },
];
