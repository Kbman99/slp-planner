import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPeriods, evaluate, needsAttention, newErrorKinds, versionTable, type UsageRow } from "../src/attention.ts";
import { digestText } from "../src/email.ts";
import { pctN, SMALL_N } from "../src/html.ts";
import { aggregate, average, compareVersionsDesc, per100, ratio } from "../src/metrics.ts";
import { RULES, type Period } from "../src/targets.ts";

const rule = (id: string) => RULES.find((r) => r.id === id)!;
const period = (rows: [string, number][], sessions = 0): Period => ({ m: aggregate(rows), sessions });

test("rate helpers keep the sample size and return null without samples", () => {
  assert.deepEqual(ratio(3, 4), { value: 0.75, n: 4 });
  assert.deepEqual(ratio(0, 0), { value: null, n: 0 });
  assert.deepEqual(per100(5, 200), { value: 2.5, n: 200 });
  assert.deepEqual(per100(5, 0), { value: null, n: 0 });
  assert.deepEqual(average(new Map([["7", 2], ["4", 1], ["skipped", 5]])), { value: 6, n: 3 });
});

test("percentages show n and are greyed out below the small-sample threshold", () => {
  assert.equal(pctN(5, SMALL_N), `<span>25%</span> <small class="n">n=20</small>`);
  assert.equal(pctN(1, SMALL_N - 1), `<span class="muted">5%</span> <small class="n">n=19</small>`);
});

test("4-segment keys parse with the step / page as before, and 3-segment v1.2 forms still work", () => {
  const m = aggregate([
    ["task:add_goal:open", 4], ["task:add_goal:cancel:partial", 2], ["task:add_goal:cancel:empty", 1], ["task:add_goal:cancel", 1],
    ["friction:rage_click:caseload:table", 3], ["friction:rage_click:caseload", 2],
    ["error:save_failed:caseload", 1], ["error:save_failed", 2],
    ["friction:blocked_save:student_form:last_name", 4], ["friction:search_empty:caseload", 2], ["empty:calendar", 3],
    ["perf:slow_interaction:calendar", 2], ["feature:table_sort:caseload:name", 5], ["ease:log_session:6", 3], ["ease:log_session:skipped", 1],
    ["reach:page:caseload", 7], ["reach:task_open:log_session", 5], ["reach:session_logged", 4], ["activation:session_logged:0d", 2],
  ]);
  const goal = m.tasks.get("add_goal")!;
  assert.deepEqual([...goal.steps], [["open", 4], ["cancel", 4]]);
  assert.deepEqual([...goal.cancelStages], [["partial", 2], ["empty", 1], ["(unknown)", 1]]);
  assert.equal(m.rageClicks.get("caseload"), 5);
  assert.deepEqual([...m.rageSpots], [["caseload:table", 3], ["caseload:(unknown)", 2]]);
  assert.equal(m.errors.get("save_failed"), 3);
  assert.deepEqual([...m.errorPages], [["caseload", 1]]);
  assert.equal(m.blockedSaves.get("student_form:last_name"), 4);
  assert.equal(m.searchEmpty.get("caseload"), 2);
  assert.equal(m.emptyPages.get("calendar"), 3);
  assert.equal(m.slowInteractions.get("calendar"), 2);
  assert.equal(m.features.get("table_sort")?.get("caseload:name"), 5);
  assert.equal(m.ease.get("log_session")?.get("skipped"), 1);
  assert.equal(m.reach.get("page")?.get("caseload"), 7);
  assert.equal(m.reach.get("task_open")?.get("log_session"), 5);
  assert.equal(m.reach.get("session_logged")?.get(""), 4);
  assert.equal(m.activation.get("session_logged")?.get("0d"), 2);
});

test("rules flag target misses, skip small samples and pass items on target", () => {
  const cur = period([
    ["_install_day", 50],
    ["task:log_session:open", 40], ["task:log_session:done", 30], ["task:log_session:save_next", 4], // 85% < 90%
    ["task:add_goal:open", 20], ["task:add_goal:done", 17], // 85% >= 80%
    ["task:import:open", 3], ["task:import:done", 0],
  ]);
  const findings = evaluate(cur, period([]), [rule("task_success")]);
  const by = new Map(findings.map((f) => [f.item.id, f]));
  assert.equal(by.get("log_session")?.status, "flag");
  assert.equal(by.get("log_session")?.target, 0.9);
  assert.match(by.get("log_session")!.reasons[0], /misses target ≥ 90%/);
  assert.equal(by.get("add_goal")?.status, "ok");
  assert.equal(by.get("import")?.status, "low_n");
});

test("worsening against the previous range is flagged only when both ranges have enough data", () => {
  const prev = period([["friction:rage_click:caseload:table", 10]], 100);
  const worse = evaluate(period([["friction:rage_click:caseload:table", 16]], 100), prev, [rule("rage_clicks")]);
  assert.equal(worse[0].status, "flag");
  assert.match(worse[0].reasons[0], /60% worse/);
  assert.equal(worse[0].item.page, "caseload");
  const slight = evaluate(period([["friction:rage_click:caseload:table", 14]], 100), prev, [rule("rage_clicks")]);
  assert.equal(slight[0].status, "ok");
  const thinPrev = evaluate(period([["friction:rage_click:x:y", 16]], 100), period([["friction:rage_click:x:y", 1]], 5), [rule("rage_clicks")]);
  assert.equal(thinPrev[0].status, "ok", "previous range below minN is not compared");
});

test("flags are sorted by miss size × n", () => {
  const p = buildPeriods([
    { key: "_install_day", version: "1.4.0", cur: 1, n: 100 },
    { key: "task:log_session:open", version: "1.4.0", cur: 1, n: 10 },
    { key: "task:log_session:done", version: "1.4.0", cur: 1, n: 1 }, // miss 89% × 10 = 8.9
    { key: "task:add_goal:open", version: "1.4.0", cur: 1, n: 100 },
    { key: "task:add_goal:done", version: "1.4.0", cur: 1, n: 70 }, // miss 12.5% × 100 = 12.5
  ], []);
  const flags = needsAttention(p).filter((f) => f.status === "flag");
  assert.deepEqual(flags.map((f) => f.item.id), ["add_goal", "log_session"]);
});

test("periods split ranges and versions; new error kinds per version; version table", () => {
  const usage: UsageRow[] = [
    { key: "_install_day", version: "1.4.0", cur: 1, n: 30 },
    { key: "error:save_failed:caseload", version: "1.4.0", cur: 1, n: 2 },
    { key: "_install_day", version: "1.3.0", cur: 1, n: 20 },
    { key: "error:uncaught", version: "1.3.0", cur: 1, n: 1 },
    { key: "_install_day", version: "1.10.0-beta.1", cur: 1, n: 1 },
    { key: "_install_day", version: "1.3.0", cur: 0, n: 40 },
  ];
  const p = buildPeriods(usage, [{ version: "1.4.0", cur: 1, n: 12 }, { version: "1.3.0", cur: 0, n: 9 }]);
  assert.equal(p.cur.m.installDays, 51);
  assert.equal(p.prev.m.installDays, 40);
  assert.equal(p.cur.sessions, 12);
  assert.equal(p.prev.sessions, 9);
  assert.deepEqual(p.versions.map((v) => v.version), ["1.10.0-beta.1", "1.4.0", "1.3.0"]);
  const fresh = newErrorKinds(p.versions);
  assert.deepEqual(fresh.map((f) => f.item.label), ["error:save_failed in 1.4.0"]);
  assert.ok(needsAttention(p).some((f) => f.rule.id === "new_error_kind"));
  const table = versionTable(p);
  const errors = table.rows.find((r) => r.rule.id === "errors")!;
  assert.deepEqual(errors.cells.map((c) => c?.value), [0, (2 / 30) * 100, 5]);
});

test("semver ordering, newest first", () => {
  assert.deepEqual(["1.2.0", "1.10.0", "1.9.3", "1.10.0-beta.2", "1.10.0-beta.10"].sort(compareVersionsDesc),
    ["1.10.0", "1.10.0-beta.10", "1.10.0-beta.2", "1.9.3", "1.2.0"]);
});

test("digest text lists each flag with value, n, target and reason", () => {
  const cur = period([["_install_day", 20], ["task:log_session:open", 20], ["task:log_session:done", 10]]);
  const flags = evaluate(cur, period([]), [rule("task_success")]).filter((f) => f.status === "flag");
  const text = digestText(flags, "https://example.test/admin?range=7");
  assert.match(text, /^1 usage metric needs attention/);
  assert.match(text, /- Task success, log_session: 50% \(n=20; target ≥ 90%\)\. misses target ≥ 90%\./);
});
