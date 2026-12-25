import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import worker from "../src/index.ts";
import type { Env } from "../src/env.ts";
import { INSTALL_DAY_KEY, utcDay } from "../src/validate.ts";
import { d1, migrate } from "./d1.ts";

const KEY = "page_view:goals";
const ID = "1c7fe40a-4259-4350-81c3-99ebb6d70b08";
const OTHER_ID = "81c0f18d-422d-40e8-989c-dccb031e5384";
const DAY_MS = 86_400_000;
let db: DatabaseSync;
let env: Env;
let points: AnalyticsEngineDataPoint[];

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  migrate(db);
  points = [];
  env = {
    DB: d1(db),
    USAGE_LIMIT: { limit: async () => ({ success: true }) },
    USAGE: { writeDataPoint: (point: AnalyticsEngineDataPoint) => void points.push(point) },
  } as Env;
});

function send(overrides: Record<string, unknown> = {}) {
  return worker.fetch(new Request("https://planner.test/v1/usage", {
    method: "POST",
    headers: { "X-SLP-Client": "desktop/1.5.0" },
    body: JSON.stringify({
      v: 1, day: utcDay(new Date()), app: { version: "1.5.0", platform: "win" }, counts: { [KEY]: 3 }, ...overrides,
    }),
  }) as Request<unknown, IncomingRequestCfProperties>, env, {} as ExecutionContext);
}

const usageCount = (key: string) => db.prepare("SELECT count FROM usage_daily WHERE key = ?").get(key)?.count;
const receipts = () => db.prepare("SELECT upload_id FROM usage_uploads ORDER BY upload_id").all().map((row) => row.upload_id);

test("concurrent retries of the same final upload count events and the install-day once", async () => {
  const responses = await Promise.all([send({ uploadId: ID }), send({ uploadId: ID })]);
  assert.deepEqual(responses.map(({ status }) => status), [204, 204]);
  assert.equal(usageCount(KEY), 3);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.deepEqual(receipts(), [ID]);
  assert.deepEqual(points.map((point) => point.indexes), [[KEY], [INSTALL_DAY_KEY]]);

  assert.equal((await send({ uploadId: OTHER_ID, partial: true })).status, 204);
  assert.equal(usageCount(KEY), 6);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.equal(points.length, 3);
});

test("legacy uploads without an ID still accept additive updates", async () => {
  assert.equal((await send({ partial: true })).status, 204);
  assert.equal((await send()).status, 204);
  assert.equal(usageCount(KEY), 6);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.deepEqual(receipts(), []);
  assert.equal(points.length, 3);
});

test("invalid upload IDs are rejected without creating receipts or changing totals", async () => {
  for (const uploadId of [null, 7, "", "user-chosen-label", `${ID}\n`]) {
    assert.equal((await send({ uploadId })).status, 400);
  }
  assert.deepEqual(receipts(), []);
  assert.equal(usageCount(KEY), undefined);
  assert.equal(points.length, 0);
});

test("a failed aggregate write rolls back the receipt so the upload remains retryable", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  db.exec(`CREATE TRIGGER fail_usage BEFORE INSERT ON usage_daily
    BEGIN SELECT RAISE(ABORT, 'aggregate write failed'); END;`);
  assert.equal((await send({ uploadId: ID })).status, 500);
  assert.match(String(errors.mock.calls[0].arguments[1]), /aggregate write failed/);
  assert.deepEqual(receipts(), []);
  assert.equal(points.length, 0);
  db.exec("DROP TRIGGER fail_usage");
  assert.equal((await send({ uploadId: ID })).status, 204);
  assert.equal(usageCount(KEY), 3);
  assert.deepEqual(receipts(), [ID]);
});

test("an Analytics Engine error still acknowledges counts committed for a legacy upload", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  env.USAGE = { writeDataPoint: () => { throw new Error("analytics unavailable"); } };
  assert.equal((await send()).status, 204);
  assert.equal(usageCount(KEY), 3);
  assert.match(String(errors.mock.calls[0].arguments[1]), /analytics unavailable/);
});

test("daily cleanup expires old receipts while preserving recent receipts and usage totals", async () => {
  assert.equal((await send({ uploadId: ID })).status, 204);
  assert.equal((await send({ uploadId: OTHER_ID })).status, 204);
  const age = db.prepare("UPDATE usage_uploads SET received_at = ? WHERE upload_id = ?");
  age.run(Date.now() - 46 * DAY_MS, ID);
  age.run(Date.now() - 44 * DAY_MS, OTHER_ID);
  await worker.scheduled({} as ScheduledController, env);

  assert.deepEqual(receipts(), [OTHER_ID]);
  assert.equal(usageCount(KEY), 6);
  assert.equal(usageCount(INSTALL_DAY_KEY), 2);
});

test("R03-01: partial with retention:install_age counts install-day immediately and final upload does not double-count", async () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const id3 = "33333333-3333-4333-8333-333333333333";

  // First partial from a new client carries retention:install_age:* and reach/activation counts.
  const firstPayload = {
    uploadId: id1,
    partial: true,
    counts: { "retention:install_age:0d": 1, "reach:page:caseload": 1, "activation:session_logged:0d": 1 },
  };
  assert.equal((await send(firstPayload)).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.equal(usageCount("retention:install_age:0d"), 1);
  assert.equal(usageCount("reach:page:caseload"), 1);

  // Retry of the same first partial does not double-count.
  assert.equal((await send(firstPayload)).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);

  // Second partial without retention:install_age:* does not add another install-day.
  assert.equal((await send({ uploadId: id2, partial: true, counts: { "reach:page:goals": 1 } })).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);

  // Final upload carrying engagement:day_active:* (and no retention:install_age:*) does not double-count.
  assert.equal((await send({ uploadId: id3, counts: { "engagement:day_active:5-15m": 1 } })).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.equal(usageCount("engagement:day_active:5-15m"), 1);
});

test("R03-01: offline-all-day new client and legacy client both count install-day once on final upload", async () => {
  const id1 = "44444444-4444-4444-8444-444444444444";
  const id2 = "55555555-5555-4555-8555-555555555555";
  const id3 = "66666666-6666-4666-8666-666666666666";

  // Offline-all-day new client: single final upload has both retention:install_age:* and engagement:day_active:*.
  assert.equal((await send({
    uploadId: id1,
    counts: { "retention:install_age:1-7d": 1, "engagement:day_active:0-5m": 1, "reach:page:caseload": 1 },
  })).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);

  // Legacy client: partial without retention:install_age:* does not count; final with both counts once.
  assert.equal((await send({ uploadId: id2, partial: true, counts: { "reach:page:caseload": 1 } })).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 1);
  assert.equal((await send({
    uploadId: id3,
    counts: { "retention:install_age:1-7d": 1, "engagement:day_active:5-15m": 1 },
  })).status, 204);
  assert.equal(usageCount(INSTALL_DAY_KEY), 2);
});
