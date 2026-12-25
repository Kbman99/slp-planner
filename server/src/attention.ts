// Evaluates the rules in src/targets.ts for the dashboard's "Needs attention" section, the version
// comparison table and the daily digest email. Pure functions so they can be unit-tested under plain Node.

import { fmt } from "./html.ts";
import { add, aggregate, compareVersionsDesc, entry, per100, type Measure } from "./metrics.ts";
import { NEW_ERROR_MIN_PREVIOUS, RULES, type Period, type Rule, type RuleItem } from "./targets.ts";

/** Usage totals per key and version. Binds: ?1 previous range start, ?2 current range start, ?3 inclusive end. */
export const USAGE_PERIODS_SQL =
  "SELECT key, version, day >= ?2 AS cur, SUM(count) AS n FROM usage_daily WHERE day >= ?1 AND day <= ?3 GROUP BY key, version, cur";
/** Session counts per version, same binds and cur flag. */
export const SESSION_PERIODS_SQL =
  "SELECT version, day >= ?2 AS cur, COUNT(*) AS n FROM sessions WHERE day >= ?1 AND day <= ?3 GROUP BY version, cur";

export interface UsageRow { key: string; version: string; cur: number; n: number }
export interface SessionCountRow { version: string; cur: number; n: number }

export interface VersionPeriod {
  version: string;
  installDays: number;
  period: Period;
}

export interface Periods {
  cur: Period;
  prev: Period;
  /** Versions with usage in the selected range, newest first. */
  versions: VersionPeriod[];
  /** Selected range, all versions: key totals, largest first. */
  keys: [string, number][];
}

export type Status = "flag" | "ok" | "low_n";

export interface Finding {
  rule: Rule;
  item: RuleItem;
  target: number | null;
  prev: Measure | null;
  status: Status;
  /** Why it is flagged, e.g. "misses target ≥ 90%", "60% worse than the previous range". */
  reasons: string[];
  /** Miss size (relative, capped at 2) × n; flags are sorted by this. */
  severity: number;
}

const MAX_MISS = 2;

/** Not in targets.ts: flags an error kind that shows up in a version when the version before it had none. */
const NEW_ERROR_RULE: Rule = {
  id: "new_error_kind",
  title: "New error kind in a version",
  anchor: "versions",
  unit: "per100",
  per: "install-days",
  goal: "max",
  minN: 0,
  compare: false,
  items: () => [],
};

export function buildPeriods(usage: readonly UsageRow[], sessions: readonly SessionCountRow[]): Periods {
  const cur: [string, number][] = [];
  const prev: [string, number][] = [];
  const byVersion = new Map<string, [string, number][]>();
  const keys = new Map<string, number>();
  for (const { key, version, cur: isCur, n } of usage) {
    if (isCur) {
      cur.push([key, n]);
      entry(byVersion, version, () => []).push([key, n]);
      add(keys, key, n);
    } else {
      prev.push([key, n]);
    }
  }
  let curSessions = 0;
  let prevSessions = 0;
  const sessionsByVersion = new Map<string, number>();
  for (const { version, cur: isCur, n } of sessions) {
    if (isCur) {
      curSessions += n;
      add(sessionsByVersion, version, n);
    } else {
      prevSessions += n;
    }
  }
  const versions = [...byVersion].map(([version, rows]): VersionPeriod => {
    const m = aggregate(rows);
    return { version, installDays: m.installDays, period: { m, sessions: sessionsByVersion.get(version) ?? 0 } };
  }).sort((a, b) => compareVersionsDesc(a.version, b.version));
  return {
    cur: { m: aggregate(cur), sessions: curSessions },
    prev: { m: aggregate(prev), sessions: prevSessions },
    versions,
    keys: [...keys].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

function targetOf(rule: Rule, item: RuleItem): number | null {
  return typeof rule.target === "function" ? rule.target(item) : rule.target ?? null;
}

/** True when the measure has enough samples and is on the wrong side of the target. */
export function missesTarget(rule: Rule, target: number | null, { value, n }: Measure): boolean {
  if (target === null || value === null || n < rule.minN) return false;
  return rule.goal === "min" ? value < target : value > target;
}

export function evaluate(cur: Period, prev: Period, rules: readonly Rule[] = RULES): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    const before = new Map(rule.items(prev).map((i) => [i.id, i.measure]));
    for (const item of rule.items(cur)) {
      const target = targetOf(rule, item);
      const previous = before.get(item.id) ?? null;
      const { value, n } = item.measure;
      const finding: Finding = { rule, item, target, prev: previous, status: "ok", reasons: [], severity: 0 };
      findings.push(finding);
      if (value === null || n < rule.minN) {
        finding.status = "low_n";
        continue;
      }
      let miss = 0;
      if (target !== null && missesTarget(rule, target, item.measure)) {
        finding.reasons.push(`misses target ${formatTarget(rule, target)}`);
        miss = target === 0 ? 1 : Math.abs(value - target) / Math.abs(target);
      }
      if (rule.worsenBy !== undefined && previous && previous.value !== null && previous.n >= rule.minN) {
        const worse = rule.goal === "max" ? value - previous.value : previous.value - value;
        const change = previous.value === 0 ? (worse > 0 ? Infinity : 0) : worse / previous.value;
        if (change >= rule.worsenBy) {
          finding.reasons.push(Number.isFinite(change) ? `${Math.round(change * 100)}% worse than the previous range` : "was 0 in the previous range");
          miss = Math.max(miss, change);
        }
      }
      if (finding.reasons.length) {
        finding.status = "flag";
        finding.severity = Math.min(miss, MAX_MISS) * n;
      }
    }
  }
  return findings;
}

/** Error kinds seen in a version (selected range) that the next older version had none of. */
export function newErrorKinds(versions: readonly VersionPeriod[]): Finding[] {
  const findings: Finding[] = [];
  for (let i = 0; i + 1 < versions.length; i++) {
    const { version, installDays, period } = versions[i];
    const older = versions[i + 1];
    if (older.installDays < NEW_ERROR_MIN_PREVIOUS) continue;
    for (const [kind, n] of period.m.errors) {
      if (n <= 0 || (older.period.m.errors.get(kind) ?? 0) > 0) continue;
      findings.push({
        rule: NEW_ERROR_RULE,
        item: { id: `${version}:${kind}`, label: `error:${kind} in ${version}`, measure: per100(n, installDays) },
        target: null,
        prev: per100(0, older.installDays),
        status: "flag",
        reasons: [`new in ${version}: none in ${older.version}`],
        severity: installDays,
      });
    }
  }
  return findings;
}

/** All findings, flags first by severity (largest first), then the rest in rule order. */
export function needsAttention(p: Periods): Finding[] {
  const all = [...evaluate(p.cur, p.prev), ...newErrorKinds(p.versions)];
  const flags = all.filter((f) => f.status === "flag").sort((a, b) => b.severity - a.severity);
  return [...flags, ...all.filter((f) => f.status !== "flag")];
}

export interface VersionRow {
  rule: Rule;
  item: RuleItem;
  target: number | null;
  /** One per version column; null when the version has no such item. */
  cells: (Measure | null)[];
}

const VERSION_COLUMNS = 3;

/** Rows for the version comparison: every compare rule's items (selected range) across the newest versions. */
export function versionTable(p: Periods): { versions: VersionPeriod[]; rows: VersionRow[] } {
  const versions = p.versions.slice(0, VERSION_COLUMNS);
  const rows: VersionRow[] = [];
  for (const rule of RULES.filter((r) => r.compare)) {
    const perVersion = versions.map((v) => new Map(rule.items(v.period).map((i) => [i.id, i.measure])));
    for (const item of rule.items(p.cur)) {
      rows.push({ rule, item, target: targetOf(rule, item), cells: perVersion.map((m) => m.get(item.id) ?? null) });
    }
  }
  return { versions, rows };
}

/** Plain-text value in the rule's unit: "84%", "3.5 per 100 install-days", "5.2". */
export function formatValue(rule: Rule, value: number | null): string {
  if (value === null) return "–";
  if (rule.unit === "pct") return `${Math.round(value * 100)}%`;
  if (rule.unit === "per100") return `${fmt(value)} per 100 ${rule.per ?? ""}`.trimEnd();
  return value.toFixed(1);
}

export function formatTarget(rule: Rule, target: number | null): string {
  if (target !== null) return `${rule.goal === "min" ? "≥" : "≤"} ${formatValue(rule, target)}`;
  if (rule.worsenBy !== undefined) return `not ${Math.round(rule.worsenBy * 100)}% worse than before`;
  return "–";
}
