import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketLabel, inlineList } from "../src/html.ts";
import { aggregate, average, BUCKETS, ordered } from "../src/metrics.ts";

const rows: [string, number][] = [
  ["_install_day", 4],
  ["app:open", 9],
  ["engagement:active_min", 120],
  ["engagement:day_active:15-30m", 3],
  ["engagement:day_active:2h_plus", 1],
  ["retention:active_days_7:5", 2],
  ["retention:install_age:8-30d", 4],
  ["page_view:caseload:sidebar", 6],
  ["page_view:caseload:start", 2],
  ["page_view:calendar", 1],
  ["page_time:caseload:2-10m", 5],
  ["task:log_session:open", 10],
  ["task:log_session:done", 8],
  ["task:log_session:save_next", 3],
  ["task:import:error_parse", 1],
  ["task_time:log_session:1-2m", 8],
  ["task_source:log_session:dashboard", 7],
  ["task:orphan", 5],
  ["session_logged:new:group:3-4", 2],
  ["feature:undo:keyboard", 2],
  ["feature:undo:button", 1],
  ["feature:view:caseload:sheet", 4],
  ["feature:customize", 1],
  ["confirm:danger:yes", 2],
  ["friction:rage_click:calendar", 1],
  ["error:save_failed", 1],
  ["perf:startup:lt1s", 4],
  ["env:width:1920_plus", 3],
  ["state:auto_lock:15", 4],
  ["report:bug", 1],
  ["report:rating:4", 1],
  ["report:rating:5", 3],
  ["report:category:idea", 2],
];

test("aggregate maps the key catalog onto UX metrics", () => {
  const m = aggregate(rows);
  assert.equal(m.installDays, 4);
  assert.equal(m.launches, 9);
  assert.equal(m.activeMinutes, 120);
  assert.equal(m.dayActive.get("15-30m"), 3);
  assert.equal(m.activeDays7.get("5"), 2);
  assert.equal(m.installAge.get("8-30d"), 4);

  const caseload = m.pages.get("caseload");
  assert.equal(caseload?.views, 8);
  assert.deepEqual([...caseload!.via], [["sidebar", 6], ["start", 2]]);
  assert.equal(caseload?.time.get("2-10m"), 5);
  assert.equal(m.pages.get("calendar")?.via.get("(none)"), 1);

  const log = m.tasks.get("log_session");
  assert.deepEqual([...log!.steps], [["open", 10], ["done", 8], ["save_next", 3]]);
  assert.equal(log?.time.get("1-2m"), 8);
  assert.equal(log?.sources.get("dashboard"), 7);
  assert.equal(m.tasks.get("import")?.steps.get("error_parse"), 1);
  assert.equal(m.tasks.has("orphan"), false, "task keys without a step are ignored");

  assert.equal(m.sessionsLogged.get("new:group:3-4"), 2);
  assert.deepEqual([...m.features.get("undo")!], [["keyboard", 2], ["button", 1]]);
  assert.equal(m.features.get("view")?.get("caseload:sheet"), 4, "detail keeps nested segments");
  assert.equal(m.features.get("customize")?.get(""), 1);
  assert.equal(m.confirms.get("danger:yes"), 2);
  assert.equal(m.rageClicks.get("calendar"), 1);
  assert.equal(m.errors.get("save_failed"), 1);
  assert.equal(m.startup.get("lt1s"), 4);
  assert.equal(m.env.get("width")?.get("1920_plus"), 3);
  assert.equal(m.state.get("auto_lock")?.get("15"), 4);
  assert.equal(m.bugReports, 1);
  assert.equal(m.feedback, 0);
  assert.equal(m.categories.get("idea"), 2);
  assert.equal(average(m.ratings).value, 4.75);
});

test("ordered keeps canonical buckets (with zeros) before unknown ones by count", () => {
  const counts = new Map([["2-10m", 2], ["weird", 1], ["lt10s", 5], ["odd", 3]]);
  assert.deepEqual(ordered(counts, BUCKETS.pageTime), [
    ["lt10s", 5], ["10-30s", 0], ["30s-2m", 0], ["2-10m", 2], ["10m_plus", 0], ["odd", 3], ["weird", 1],
  ]);
});

test("average ignores non-numeric buckets and is null without data", () => {
  assert.deepEqual(average(new Map()), { value: null, n: 0 });
  assert.deepEqual(average(new Map([["2", 1], ["x", 5], ["4", 1]])), { value: 3, n: 2 });
});

test("display helpers escape labels", () => {
  assert.equal(bucketLabel("lt10s"), "&lt;10s");
  assert.equal(bucketLabel("2h_plus"), "2h+");
  assert.equal(bucketLabel("<b>"), "&lt;b&gt;");
  assert.match(inlineList([["a<", 3], ["b", 1]], "share"), /^a&lt; <span class="muted">75%<\/span>/);
  assert.match(inlineList([["a", 1], ["b", 1], ["c", 1]], "count", 2), /\+1 more/);
});
