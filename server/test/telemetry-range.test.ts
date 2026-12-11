import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { handleAdmin } from "../src/admin.ts";
import { sendDigest } from "../src/email.ts";
import type { Env } from "../src/env.ts";
import { createSession, SESSION_COOKIE } from "../src/session.ts";
import { addDays, utcDay } from "../src/validate.ts";
import { d1, migrate } from "./d1.ts";

function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrate(db);
  return { db, DB: d1(db) };
}

test("dashboard telemetry includes today and excludes tomorrow", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-09-15T12:00:00Z") });
  const today = utcDay(new Date());
  const { db, DB } = setup(t);
  const token = await createSession(DB, Date.now());
  const url = new URL("https://example.test/admin?range=7");
  const request = new Request(url, { headers: { Cookie: `${SESSION_COOKIE}=${token}` } });
  const env = { DB } as Env;
  async function readDashboard() {
    const response = await handleAdmin(request, env, url);
    assert.equal(response.status, 200);
    return response.text();
  }

  const empty = await readDashboard();
  const insertUsage = db.prepare("INSERT INTO usage_daily VALUES (?, ?, ?, ?, ?)");
  const insertSession = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)");
  const insertEvent = db.prepare("INSERT INTO session_events VALUES (?, ?, ?, ?)");
  insertUsage.run(today, "_install_day", "1.0.0", "win", 2);
  insertSession.run("today", today, "1.0.0", "win", 1, 0);
  insertEvent.run("today", 0, "page:calendar", 0);
  const throughToday = await readDashboard();
  assert.notEqual(throughToday, empty);
  assert.match(throughToday, /1\.0\.0/);

  const tomorrow = addDays(today, 1);
  insertUsage.run(tomorrow, "_install_day", "2.0.0", "mac", 100);
  insertUsage.run(tomorrow, "task:log_session:open", "2.0.0", "mac", 100);
  insertSession.run("tomorrow", tomorrow, "2.0.0", "mac", 1, 0);
  insertEvent.run("tomorrow", 0, "page:caseload", 0);
  assert.equal((await readDashboard()) === throughToday, true, "tomorrow's rows changed the dashboard");
});

test("digest flags tomorrow's usage only when that UTC day arrives", async (t) => {
  const { db, DB } = setup(t);
  const messages: { text: string }[] = [];
  const env = {
    DB,
    EMAIL: { send: async (message: { text: string }) => { messages.push(message); } },
    NOTIFY_EMAIL: "owner@example.test",
    EMAIL_FROM: "digest@example.test",
    PUBLIC_URL: "https://example.test",
  } as unknown as Env;
  const today = "2026-09-15";
  const tomorrow = addDays(today, 1);
  const insertUsage = db.prepare("INSERT INTO usage_daily VALUES (?, ?, ?, ?, ?)");
  insertUsage.run(tomorrow, "_install_day", "1.0.0", "win", 100);
  insertUsage.run(tomorrow, "task:log_session:open", "1.0.0", "win", 100);
  insertUsage.run(tomorrow, "task:log_session:done", "1.0.0", "win", 50);

  assert.equal(await sendDigest(env, today), 0);
  assert.equal(messages.length, 0);
  assert.ok((await sendDigest(env, tomorrow))! > 0);
  assert.match(messages[0].text, /50%/);
});
