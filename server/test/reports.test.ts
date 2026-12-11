// A report from arrival to deletion, through the Worker itself. Invented data; email and rate limits are stand-ins.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import worker from "../src/index.ts";
import { deleteAfter, retentionDays } from "../src/retention.ts";
import { createSession, SESSION_COOKIE } from "../src/session.ts";
import { d1, migrate } from "./d1.ts";

const DAY = 86_400_000;
const ORIGIN = "https://planner.test";
const app = { version: "1.5.0", platform: "win" };
let db: DatabaseSync;
let env: any;
let emails: any[];
let cookie: string;

beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  migrate(db);
  emails = [];
  const limit = { limit: async () => ({ success: true }) };
  env = {
    DB: d1(db), USAGE_LIMIT: limit, REPORT_LIMIT: limit, LOGIN_LIMIT: limit, PUBLIC_URL: ORIGIN, REPORT_RETENTION_DAYS: "90",
    EMAIL: { send: async (m: any) => void emails.push(m) }, EMAIL_FROM: "app@planner.test", NOTIFY_EMAIL: "owner@planner.test",
  };
  cookie = `${SESSION_COOKIE}=${await createSession(env.DB, Date.now())}`;
});

async function send(over: Record<string, unknown> = {}) {
  const waits: Promise<unknown>[] = [];
  const res = await worker.fetch(
    new Request(`${ORIGIN}/v1/report`, {
      method: "POST", headers: { "X-SLP-Client": "desktop/1.5.0" }, body: JSON.stringify({ v: 1, kind: "bug", app, message: "It broke", ...over }),
    }) as any, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as any);
  await Promise.all(waits);
  assert.equal(res.status, 200);
  return ((await res.json()) as { id: string }).id;
}
const admin = (path: string, init: RequestInit = {}) =>
  worker.fetch(new Request(`${ORIGIN}/admin${path}`, { redirect: "manual", ...init, headers: { Cookie: cookie, Origin: ORIGIN, ...init.headers } }) as any, env, {} as any);
const remove = (id: string, confirm: string, headers: Record<string, string> = {}) =>
  admin(`/reports/${id}/delete`, { method: "POST", body: new URLSearchParams({ confirm }), headers });
const row = (id: string) => db.prepare("SELECT * FROM reports WHERE id = ?").get(id) as any;
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as any).n;
const cron = () => worker.scheduled({} as any, env);
/** A report as it was stored before retention dates and with a screenshot. */
function legacy(id: string) {
  db.prepare("INSERT INTO reports (id, created, kind, version, platform, message, has_screenshot) VALUES (?, 1, 'bug', '1.4.0', 'win', 'Old', 1)").run(id);
  db.prepare("INSERT INTO report_screenshots (id, data) VALUES (?, ?)").run(id, new Uint8Array([255, 216, 255, 0]));
}

test("a legacy report with a screenshot is stored without it, with a delete date, and its email says nothing", async () => {
  const before = Date.now();
  const id = await send({ title: "Synthetic title", message: "Synthetic text", contact: "slp@school.test", screenshot: "data:image/jpeg;base64,/9j/4AAA" });
  const r = row(id);
  assert.equal(r.message, "Synthetic text");
  assert.equal(r.has_screenshot, 0);
  assert.equal(count("report_screenshots"), 0);
  assert.ok(r.delete_after >= before + 90 * DAY && r.delete_after <= Date.now() + 90 * DAY);
  assert.deepEqual(emails, [{
    from: { name: "SLP Planner", email: "app@planner.test" }, to: "owner@planner.test",
    subject: `[SLP Planner] New report ${id}`, text: `Report ${id}\n${ORIGIN}/admin/reports/${id}`,
  }]);
});

test("the daily run deletes only reports past their date", async () => {
  legacy("old00000");
  const due = await send();
  const fresh = await send();
  db.prepare("UPDATE reports SET delete_after = ? WHERE id = ?").run(Date.now() - 1, due);
  await cron();
  assert.equal(row(due), undefined);
  assert.ok(row(fresh));
  assert.ok(row("old00000"), "reports without a date stay");
  assert.equal(count("report_screenshots"), 1);
});

test("pausing retention stops deletion, and so does a value that can't be read", async () => {
  const due = await send();
  db.prepare("UPDATE reports SET delete_after = 1 WHERE id = ?").run(due);
  for (const value of ["0", undefined, "", "90 days", "-1", "99999"]) {
    env.REPORT_RETENTION_DAYS = value;
    await cron();
    assert.ok(row(due), String(value));
    assert.equal(row(await send()).delete_after, null);
  }
  assert.equal(retentionDays("1"), 1);
  assert.equal(retentionDays("3651"), null);
  assert.equal(deleteAfter(5, 2), 5 + 2 * DAY);
});

test("the migration leaves reports that were already there without a date", () => {
  const old = new DatabaseSync(":memory:");
  migrate(old, (name) => name < "0005");
  old.prepare("INSERT INTO reports (id, created, kind, version, platform, message) VALUES ('a', 1, 'bug', '1.0.0', 'win', 'Old')").run();
  migrate(old, (name) => name >= "0005");
  assert.equal((old.prepare("SELECT delete_after FROM reports").get() as any).delete_after, null);
});

test("deleting from the admin page takes a session, our own page and the report's id", async () => {
  legacy("old00000");
  const other = await send();
  assert.equal((await remove("old00000", "old00000", { Cookie: "" })).status, 403);
  assert.equal((await remove("old00000", "old00000", { Origin: "https://evil.test" })).status, 403);
  assert.equal((await remove("old00000", "")).status, 400);
  assert.equal((await remove("old00000", other)).status, 400);
  assert.equal((await admin("/reports/old00000/delete")).status, 404, "a link can't delete");
  assert.ok(row("old00000"));

  const done = await remove("old00000", " old00000 ");
  assert.equal(done.status, 303);
  assert.equal(done.headers.get("Location"), "/admin#reports");
  assert.equal(row("old00000"), undefined);
  assert.equal(count("report_screenshots"), 0);
  assert.ok(row(other));
  assert.equal((await remove("old00000", "old00000")).status, 404);
});

test("old reports stay readable, and the pages say when a report goes", async () => {
  legacy("old00000");
  const id = await send();
  const old = await (await admin("/reports/old00000")).text();
  assert.match(old, /Never automatically/);
  assert.match(old, /\/admin\/reports\/old00000\/screenshot/);
  assert.equal((await admin("/reports/old00000/screenshot")).headers.get("Content-Type"), "image/jpeg");
  const fresh = await (await admin(`/reports/${id}`)).text();
  assert.match(fresh, new RegExp(`${new Date(row(id).delete_after).toISOString().slice(0, 10)} \\(or the next daily run\\)`));
  assert.match(fresh, new RegExp(`action="/admin/reports/${id}/delete"`));
  const inbox = await (await admin("")).text();
  assert.equal(inbox.match(/no delete date/g)?.length, 1);
});
