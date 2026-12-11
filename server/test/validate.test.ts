import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClientHeader, validateReport, validateSession, validateUsage } from "../src/validate.ts";

const NOW = new Date("2026-12-08T12:00:00Z");
const app = { version: "1.2.3", platform: "win" };
const usage = (over: Record<string, unknown> = {}) => ({ v: 1, day: "2026-12-07", app, counts: { "page_view:caseload": 3 }, ...over });
const report = (over: Record<string, unknown> = {}) => ({ v: 1, kind: "bug", app, message: "It broke", ...over });

test("client header requires desktop/<semver>", () => {
  assert.equal(parseClientHeader("desktop/1.2.3"), "1.2.3");
  assert.equal(parseClientHeader("desktop/1.2.3-beta.1"), "1.2.3-beta.1");
  assert.equal(parseClientHeader(null), null);
  assert.equal(parseClientHeader("desktop/1.2"), null);
  assert.equal(parseClientHeader("web/1.2.3"), null);
});

test("usage: accepts a valid payload and empty counts", () => {
  const ok = validateUsage(usage(), NOW);
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.counts, [["page_view:caseload", 3]]);
  assert.ok(validateUsage(usage({ counts: {} }), NOW).ok);
});

test("usage: day window is 35 days back to 1 day ahead (UTC)", () => {
  assert.ok(validateUsage(usage({ day: "2026-11-03" }), NOW).ok);
  assert.ok(validateUsage(usage({ day: "2026-12-09" }), NOW).ok);
  assert.ok(!validateUsage(usage({ day: "2026-11-02" }), NOW).ok);
  assert.ok(!validateUsage(usage({ day: "2026-12-10" }), NOW).ok);
  assert.ok(!validateUsage(usage({ day: "2026-02-30" }), NOW).ok);
});

test("usage: rejects bad keys, reserved keys, bad counts and unknown fields", () => {
  for (const counts of [
    { "Page_View": 1 },
    { "a:b:c:d:e": 1 },
    { _install_day: 1 },
    JSON.parse('{"__proto__": 1}'),
    { ok: 0 },
    { ok: 1.5 },
    { ok: 100_001 },
    { ok: "1" },
  ]) {
    assert.ok(!validateUsage(usage({ counts }), NOW).ok, JSON.stringify(counts));
  }
  const tooMany = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, 1]));
  assert.ok(!validateUsage(usage({ counts: tooMany }), NOW).ok);
  assert.ok(!validateUsage(usage({ extra: true }), NOW).ok);
  assert.ok(!validateUsage(usage({ app: { ...app, platform: "android" } }), NOW).ok);
  assert.ok(!validateUsage(usage({ v: 2 }), NOW).ok);
});

test("report: accepts full feedback", () => {
  const fb = validateReport(report({ kind: "feedback", category: "idea", rating: 5, contact: "x@y.z", title: "", diagnostics: { page: "goals" } }));
  assert.ok(fb.ok);
  assert.equal(fb.value.title, null);
  assert.equal(fb.value.contact, "x@y.z");
  assert.equal(fb.value.diagnostics, '{"page":"goals"}');
});

test("report: a legacy screenshot is dropped, whatever it holds, and the report still gets through", () => {
  for (const screenshot of ["data:image/jpeg;base64,/9j/4AAA", "data:image/png;base64,iVBORw0KGgo=", "junk", 7, null]) {
    const res = validateReport(report({ screenshot }));
    assert.ok(res.ok);
    assert.equal(res.value.message, "It broke");
    assert.ok(!("screenshot" in res.value));
  }
});

test("report: diagnostics keep only the known fields", () => {
  const res = validateReport(report({
    diagnostics: {
      app: { version: "1.5.0" }, versions: { electron: "45", chrome: "1", node: "2" }, memoryMB: 300, uptimeMin: 5, extra: "x",
      os: { platform: "win32", release: "10", arch: "x64", locale: "en-US" }, logs: [{ message: "Mail ana@example.com" }],
    },
  }));
  assert.ok(res.ok);
  assert.deepEqual(JSON.parse(res.value.diagnostics!), {
    app: { version: "1.5.0" }, os: { platform: "win32", release: "10", arch: "x64" }, logs: [{ message: "Mail [email]" }],
    versions: { electron: "45" },
  });
  const none = validateReport(report({ diagnostics: { extra: 1 } }));
  assert.ok(none.ok && none.value.diagnostics === null);
});

test("report: obvious identifiers are removed from every text field", () => {
  const text = "Mom is ana.r+x@mail.example.org, 512-555-0142 or (512) 555-0142. SSN 123-45-6789, DOB: 3/14/2017, born on March 14th, 2017, student ID #A123456";
  const res = validateReport(report({ title: text, message: text, expected: text, steps: text }));
  assert.ok(res.ok);
  for (const value of [res.value.title, res.value.message, res.value.expected, res.value.steps]) {
    assert.equal(value, "Mom is [email], [phone] or [phone]. SSN [ssn], [birth date], [birth date], [student id]");
  }
});

test("report: ordinary bug text is left alone", () => {
  const text = "v1.5.0 on 12/1/2026 at 10:15: 3 students, goal 80%, index-ab12.js:10:2051, build 1734000000000, week 2026-12-07, the student number is wrong";
  const res = validateReport(report({ message: text }));
  assert.ok(res.ok);
  assert.equal(res.value.message, text);
});

test("report: rejects invalid fields", () => {
  for (const over of [
    { message: "   " },
    { message: "x".repeat(10_001) },
    { title: "x".repeat(201) },
    { category: "rant" },
    { rating: 6 },
    { diagnostics: [1] },
    { kind: "question" },
    { surprise: 1 },
  ]) {
    assert.ok(!validateReport(report(over)).ok, JSON.stringify(over).slice(0, 80));
  }
});

test("usage: partial flag is optional and must be a boolean", () => {
  const full = validateUsage(usage(), NOW);
  assert.ok(full.ok && full.value.partial === false);
  const part = validateUsage(usage({ partial: true }), NOW);
  assert.ok(part.ok && part.value.partial === true);
  assert.ok(!validateUsage(usage({ partial: "yes" }), NOW).ok);
});

const SID = "Ab3_-xYz0123456789abcd";
const chunk = (over: Record<string, unknown> = {}) => ({
  v: 1, session: SID, day: "2026-12-08", app, seq: 0, events: [["page_view:caseload:start", 0], ["task:log_session:open", 4], ["task:log_session:done", 4]], ...over,
});

test("session: accepts a valid chunk", () => {
  const ok = validateSession(chunk({ seq: 20_000 }), NOW);
  assert.ok(ok.ok);
  assert.equal(ok.value.session, SID);
  assert.equal(ok.value.seq, 20_000);
  assert.deepEqual(ok.value.events[2], ["task:log_session:done", 4]);
  assert.ok(validateSession(chunk({ events: Array.from({ length: 300 }, () => ["app:open", 172_800]) }), NOW).ok);
});

test("session: rejects bad session ids", () => {
  for (const session of ["Ab3_-xYz0123456789abc", "Ab3_-xYz0123456789abcde", "Ab3_-xYz0123456789abc=", "Ab3_-xYz0123456789ab c", 12, null]) {
    assert.ok(!validateSession(chunk({ session }), NOW).ok, String(session));
  }
});

test("session: t must be whole seconds 0..172800 and never decrease", () => {
  assert.ok(!validateSession(chunk({ events: [["app:open", 5], ["app:open", 4]] }), NOW).ok);
  assert.ok(validateSession(chunk({ events: [["app:open", 5], ["app:open", 5]] }), NOW).ok);
  for (const t of [-1, 172_801, 1.5, "3", null]) {
    assert.ok(!validateSession(chunk({ events: [["app:open", t]] }), NOW).ok, String(t));
  }
});

test("session: events must be 1..300 [key, t] pairs", () => {
  assert.ok(!validateSession(chunk({ events: [] }), NOW).ok);
  assert.ok(!validateSession(chunk({ events: Array.from({ length: 301 }, () => ["app:open", 0]) }), NOW).ok);
  assert.ok(!validateSession(chunk({ events: { 0: ["app:open", 0] } }), NOW).ok);
  for (const event of [["app:open"], ["app:open", 0, 1], { key: "app:open", t: 0 }, "app:open"]) {
    assert.ok(!validateSession(chunk({ events: [event] }), NOW).ok, JSON.stringify(event));
  }
});

test("session: rejects reserved and invalid keys", () => {
  for (const key of ["_install_day", "_x:y", "Page_View:caseload", "a:b:c:d:e", "page view", "", 7]) {
    assert.ok(!validateSession(chunk({ events: [[key, 0]] }), NOW).ok, String(key));
  }
});

test("session: day window, seq range and unknown fields", () => {
  assert.ok(validateSession(chunk({ day: "2026-11-03" }), NOW).ok);
  assert.ok(validateSession(chunk({ day: "2026-12-09" }), NOW).ok);
  for (const over of [
    { day: "2026-11-02" }, { day: "2026-12-10" }, { day: "2026-02-30" }, { day: "8 Dec" },
    { seq: -1 }, { seq: 20_001 }, { seq: 1.5 }, { seq: "0" },
    { v: 2 }, { counts: {} }, { app: { ...app, platform: "ios" } },
  ]) {
    assert.ok(!validateSession(chunk(over), NOW).ok, JSON.stringify(over));
  }
});

test("report: optional page id", () => {
  const omitted = validateReport(report());
  assert.ok(omitted.ok);
  assert.equal(omitted.value.page, null);
  const ok = validateReport(report({ page: "caseload" }));
  assert.ok(ok.ok);
  assert.equal(ok.value.page, "caseload");
  const snake = validateReport(report({ page: "caseload_evals" }));
  assert.ok(snake.ok);
  assert.equal(snake.value.page, "caseload_evals");
  const none = validateReport(report({ page: null }));
  assert.ok(none.ok);
  assert.equal(none.value.page, null);
  for (const page of ["", "Caseload", "unknownPage", "fooBar", "caseLoadEvals", "toString", "__proto__", "1page", "a".repeat(41), "case-load", 3]) {
    assert.ok(!validateReport(report({ page })).ok, String(page));
  }
});

test("report: canonicalizes known legacy camelCase page ids from installed clients", () => {
  const legacy: [string, string][] = [
    ["caseloadEvals", "caseload_evals"],
    ["initialEvals", "initial_evals"],
    ["progressReports", "progress_reports"],
    ["caregiverLog", "caregiver_log"],
    ["staffInfo", "staff_info"],
    ["staffLog", "staff_log"],
    ["sessionLogs", "session_logs"],
    ["logSession", "log_session"],
    ["ageCalc", "age_calc"],
  ];
  for (const [raw, canonical] of legacy) {
    const res = validateReport(report({ page: raw }));
    assert.ok(res.ok, raw);
    assert.equal(res.value.page, canonical);
  }
});
