import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { handleAdmin } from "../src/admin.ts";
import { toCsv } from "../src/csv.ts";
import type { Env } from "../src/env.ts";
import { createSession, SESSION_COOKIE } from "../src/session.ts";
import { addDays, utcDay } from "../src/validate.ts";
import { d1, migrate } from "./d1.ts";

const HEADER = ["day", "session_id", "version", "platform", "seq", "key", "t"];

async function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrate(db);
  const base = d1(db);
  const pageLengths: number[] = [];
  const wrap = (stmt: any): any => ({
    ...stmt,
    bind: (...values: any[]) => wrap(stmt.bind(...values)),
    raw: async () => {
      const rows = await stmt.raw();
      pageLengths.push(rows.length);
      return rows;
    },
  });
  const DB = { ...base, prepare: (sql: string) => wrap(base.prepare(sql)) };
  const token = await createSession(DB, Date.now());
  const env = { DB } as unknown as Env;
  const url = new URL("https://example.test/admin/sessions.csv?days=7");
  const request = new Request(url, { headers: { Cookie: `${SESSION_COOKIE}=${token}` } });
  return { db, pageLengths, exportCsv: () => handleAdmin(request, env, url) };
}

test("sessions CSV streams ordered pages with byte-for-byte CSV formatting", async (t) => {
  const { db, pageLengths, exportCsv } = await setup(t);
  const today = utcDay(new Date());
  const yesterday = addDays(today, -1);
  const insertSession = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)");
  const insertEvent = db.prepare("INSERT INTO session_events VALUES (?, ?, ?, ?)");
  const expectedRows = [];
  for (const [day, id, count] of [
    [yesterday, "a", 1001],
    [yesterday, "b", 999],
    [yesterday, "c", 1],
    [today, "a-next-day", 1],
  ] as const) {
    insertSession.run(id, day, "1.0", "win", count, count - 1);
    for (let seq = 0; seq < count; seq++) {
      const key = seq >= 999 ? '=café,"quoted"\r\nnext' : "page";
      insertEvent.run(id, seq, key, seq);
      expectedRows.push([day, id, "1.0", "win", seq, key, seq]);
    }
  }

  const response = await exportCsv();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "text/csv; charset=utf-8");
  assert.match(response.headers.get("Content-Disposition") ?? "", /^attachment; filename="slp-planner-sessions-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.deepEqual(pageLengths, []);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(toCsv(HEADER, expectedRows)));
  assert.deepEqual(pageLengths, [1000, 1000, 2]);
});

test("empty sessions CSV contains the BOM and header only", async (t) => {
  const { pageLengths, exportCsv } = await setup(t);
  const response = await exportCsv();
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(toCsv(HEADER, [])));
  assert.deepEqual(pageLengths, [0]);
});
