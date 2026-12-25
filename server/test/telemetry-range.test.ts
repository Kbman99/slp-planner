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

  const insertUsage = db.prepare("INSERT INTO usage_daily VALUES (?, ?, ?, ?, ?)");
  const insertSession = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)");
  const insertEvent = db.prepare("INSERT INTO session_events VALUES (?, ?, ?, ?)");
  insertUsage.run(today, "_install_day", "1.0.0", "win", 2);
  insertSession.run("today", today, "1.0.0", "win", 1, 0);
  insertEvent.run("today", 0, "page:calendar", 0);
  const throughToday = await readDashboard();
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

test("R03-02: 90-day range skips previous-period sessions that predate session retention, while 30-day keeps them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-06-01T12:00:00Z") });
  const today = utcDay(new Date());
  const { db, DB } = setup(t);
  const token = await createSession(DB, Date.now());
  const env = { DB } as Env;
  const insertUsage = db.prepare("INSERT INTO usage_daily VALUES (?, ?, ?, ?, ?)");
  const insertSession = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)");

  // Current period (within last 30 and 90 days): 20 sessions, 4 rage clicks -> 20 per 100 sessions.
  const curDay = addDays(today, -5);
  insertUsage.run(curDay, "_install_day", "1.7.0", "win", 20);
  insertUsage.run(curDay, "friction:rage_click:caseload:table", "1.7.0", "win", 4);
  for (let i = 0; i < 20; i++) insertSession.run(`cur_${i}`, curDay, "1.7.0", "win", 5, 60);

  // Previous 30-day period (day = today - 40, inside 90-day retention): 20 sessions, 2 rage clicks -> 10 per 100 sessions.
  const prev30Day = addDays(today, -40);
  insertUsage.run(prev30Day, "_install_day", "1.7.0", "win", 20);
  insertUsage.run(prev30Day, "friction:rage_click:caseload:table", "1.7.0", "win", 2);
  for (let i = 0; i < 20; i++) insertSession.run(`prev30_${i}`, prev30Day, "1.7.0", "win", 5, 60);

  // Previous 90-day period (today - 179 .. today - 90): 100 rage clicks across deleted days, plus 10 surviving sessions on today - 90.
  // Without the fix, range=90 would divide 100 clicks by 10 sessions = 1000 per 100 sessions.
  const prev90DeletedDay = addDays(today, -120);
  const prev90BoundaryDay = addDays(today, -90);
  insertUsage.run(prev90DeletedDay, "friction:rage_click:caseload:table", "1.7.0", "win", 100);
  for (let i = 0; i < 10; i++) insertSession.run(`prev90_${i}`, prev90BoundaryDay, "1.7.0", "win", 5, 60);

  const read = async (range: number) => {
    const url = new URL(`https://example.test/admin?range=${range}`);
    const res = await handleAdmin(new Request(url, { headers: { Cookie: `${SESSION_COOKIE}=${token}` } }), env, url);
    assert.equal(res.status, 200);
    return res.text();
  };

  // Range 90: previous rage clicks cell is "–" (not 1,000 per 100 sessions).
  const html90 = await read(90);
  const rageRow90 = /<tr>\s*<td><b>Rage clicks<\/b>[\s\S]*?<\/tr>/.exec(html90)?.[0] ?? "";
  assert.ok(rageRow90, "expected Rage clicks row in range=90");
  assert.doesNotMatch(rageRow90, /1,000 per 100 sessions/);
  assert.match(rageRow90, /<td class="num"><span class="muted">–<\/span><\/td>/);

  // Range 30: previous period is within 90-day retention, so 20 vs 10 (100% worse) IS flagged with previous value shown.
  const html30 = await read(30);
  const rageRow30 = /<tr>\s*<td><b>Rage clicks<\/b>[\s\S]*?<\/tr>/.exec(html30)?.[0] ?? "";
  assert.ok(rageRow30, "expected Rage clicks row in range=30");
  assert.match(rageRow30, /10 per 100 sessions/);
  assert.match(rageRow30, /100% worse than the previous range/);
});
