import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClientHeader, validateReport, validateUsage } from "../src/validate.ts";

const NOW = new Date("2026-12-08T12:00:00Z");
const app = { version: "1.2.3", platform: "win" };
const usage = (over: Record<string, unknown> = {}) => ({ v: 1, day: "2026-12-07", app, counts: { "page_view:caseload": 3 }, ...over });
const report = (over: Record<string, unknown> = {}) => ({ v: 1, kind: "bug", app, message: "It broke", ...over });
// Smallest JPEG-looking payload: SOI marker + padding.
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString("base64")}`;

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

test("report: accepts full feedback and bug with screenshot", () => {
  const fb = validateReport(report({ kind: "feedback", category: "idea", rating: 5, contact: "x@y.z", title: "", diagnostics: { a: 1 } }));
  assert.ok(fb.ok);
  assert.equal(fb.value.title, null);
  assert.equal(fb.value.diagnostics, '{"a":1}');
  const bug = validateReport(report({ screenshot: JPEG }));
  assert.ok(bug.ok);
  assert.equal(bug.value.screenshot?.[0], 0xff);
});

test("report: rejects invalid fields", () => {
  for (const over of [
    { message: "   " },
    { message: "x".repeat(10_001) },
    { title: "x".repeat(201) },
    { category: "rant" },
    { rating: 6 },
    { diagnostics: [1] },
    { screenshot: "data:image/png;base64,iVBORw0KGgo=" },
    { screenshot: "data:image/jpeg;base64,AAAA" },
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
