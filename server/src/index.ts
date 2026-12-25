import { handleAdmin } from "./admin.ts";
import { sendDigest, sendReportEmail } from "./email.ts";
import type { Env } from "./env.ts";
import { deleteAfter, purgeReports, retentionDays, SESSION_RETENTION_DAYS } from "./retention.ts";
import { addDays, INSTALL_DAY_KEY, parseClientHeader, utcDay, validateReport, validateSession, validateUsage } from "./validate.ts";

/** Also the cap for /v1/session: 300 events of the longest possible key stay under it. */
const USAGE_MAX_BYTES = 64 * 1024;
/** Room for the screenshot that clients up to v1.5 may still send (it is dropped, see validateReport). */
const REPORT_MAX_BYTES = 3 * 1024 * 1024;
/** Analytics Engine index values are limited to 96 bytes; keys are ASCII so chars = bytes. */
const AE_INDEX_MAX = 96;

const INSERT_USAGE_RECEIPT = `INSERT INTO usage_uploads (upload_id, attempt_id, received_at) VALUES (?, ?, ?)
  ON CONFLICT (upload_id) DO NOTHING`;
// The attempt ID ties the upserts to the request that won the receipt insert. Use one JSON
// parameter for the rows to stay within D1's bound parameter limit.
const UPSERT_USAGE = `INSERT INTO usage_daily (day, key, version, platform, count)
  SELECT ?, json_extract(value, '$[0]'), ?, ?, json_extract(value, '$[1]') FROM json_each(?)
  WHERE (? IS NULL OR EXISTS (SELECT 1 FROM usage_uploads WHERE upload_id = ? AND attempt_id = ?))
  ON CONFLICT (day, key, version, platform) DO UPDATE SET count = usage_daily.count + excluded.count`;
const INSERT_REPORT = `INSERT INTO reports
  (id, created, kind, status, version, platform, title, message, expected, steps, category, rating, contact, diagnostics, page, delete_after)
  VALUES (?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // 32 symbols, no i/l/o/u
/** Longer than the 35-day usage validation window, with room for client dates ahead of UTC. */
const USAGE_RECEIPT_RETENTION_MS = 45 * 86_400_000;

const UPSERT_SESSION = `INSERT INTO sessions (session_id, day, version, platform, events, duration) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
  ON CONFLICT (session_id) DO UPDATE SET events = max(sessions.events, excluded.events), duration = max(sessions.duration, excluded.duration)`;
// The whole chunk goes in as one JSON array (D1 caps bound parameters per statement). A resent chunk
// hits existing (session_id, seq) rows and is ignored. "WHERE true" is SQLite's required disambiguation
// for INSERT … SELECT … ON CONFLICT.
const INSERT_SESSION_EVENTS = `INSERT INTO session_events (session_id, seq, key, t)
  SELECT ?1, ?2 + j.key, json_extract(j.value, '$[0]'), json_extract(j.value, '$[1]') FROM json_each(?3) AS j WHERE true
  ON CONFLICT (session_id, seq) DO NOTHING`;

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      console.error("unhandled error", err instanceof Error ? err.stack : String(err));
      return json({ error: "internal error" }, 500);
    }
  },

  /**
   * Daily cron (wrangler.jsonc triggers.crons): drops expired raw session data, usage receipts and reports,
   * and emails the "Needs attention" flags for the last 7 days (only when something is flagged).
   */
  async scheduled(_controller, env) {
    const now = Date.now();
    const today = utcDay(new Date(now));
    const cutoff = addDays(today, -SESSION_RETENTION_DAYS);
    const keepDays = retentionDays(env.REPORT_RETENTION_DAYS);
    const [retention, reports, digest] = await Promise.allSettled([
      env.DB.batch([
        env.DB.prepare("DELETE FROM session_events WHERE session_id IN (SELECT session_id FROM sessions WHERE day < ?1)").bind(cutoff),
        env.DB.prepare("DELETE FROM sessions WHERE day < ?1").bind(cutoff),
        env.DB.prepare("DELETE FROM usage_uploads WHERE received_at < ?").bind(now - USAGE_RECEIPT_RETENTION_MS),
      ]),
      keepDays === null ? null : purgeReports(env.DB, now),
      sendDigest(env, today),
    ]);
    if (retention.status === "fulfilled") {
      const [events, sessions, uploads] = retention.value;
      console.log(`retention: deleted ${sessions.meta.changes} sessions and ${events.meta.changes} session events with day < ${cutoff}`);
      console.log(`retention: deleted ${uploads.meta.changes} expired usage receipts`);
    } else {
      console.error("retention failed:", retention.reason instanceof Error ? retention.reason.stack : String(retention.reason));
    }
    if (reports.status === "fulfilled") {
      console.log(reports.value === null ? "report retention: paused (REPORT_RETENTION_DAYS)" : `report retention: deleted ${reports.value} reports`);
    } else {
      console.error("report retention failed:", reports.reason instanceof Error ? reports.reason.stack : String(reports.reason));
    }
    if (digest.status === "fulfilled") {
      console.log(digest.value === null ? "digest: email not configured" : digest.value ? `digest: emailed ${digest.value} flags` : "digest: nothing flagged");
    } else {
      console.error("digest failed:", digest.reason instanceof Error ? digest.reason.stack : String(digest.reason));
    }
  },
} satisfies ExportedHandler<Env>;

type IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

async function route(request: IncomingRequest, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
  }
  if (path === "/") {
    if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET");
    return new Response("SLP Planner API\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (path === "/admin" || path.startsWith("/admin/")) return handleAdmin(request, env, url);
  if (path === "/v1/usage") return api(request, env.USAGE_LIMIT, USAGE_MAX_BYTES, (body) => handleUsage(env, body));
  if (path === "/v1/session") return api(request, env.USAGE_LIMIT, USAGE_MAX_BYTES, (body) => handleSession(env, body));
  if (path === "/v1/report") return api(request, env.REPORT_LIMIT, REPORT_MAX_BYTES, (body) => handleReport(env, ctx, body));
  return json({ error: "not found" }, 404);
}

/** Shared checks for POST /v1/* endpoints: method, client header, rate limit, size cap, JSON. */
async function api(
  request: IncomingRequest,
  limiter: RateLimit,
  maxBytes: number,
  handle: (body: unknown) => Promise<Response>,
): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (parseClientHeader(request.headers.get("X-SLP-Client")) === null) {
    return json({ error: "missing or invalid X-SLP-Client header" }, 400);
  }
  // The connecting IP is only used as an in-memory rate-limit key; it is never stored or logged.
  const { success } = await limiter.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
  if (!success) return json({ error: "rate limited" }, 429);

  const text = await readText(request, maxBytes);
  if (text === null) return json({ error: "body too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }
  return handle(body);
}

async function handleUsage(env: Env, body: unknown): Promise<Response> {
  const result = validateUsage(body, new Date());
  if (!result.ok) return json({ error: result.error }, 400);
  const { day, app, counts, partial, uploadId } = result.value;
  // Count one install-day on the first upload that carries retention:install_age:* (new clients send it
  // in their first partial; older clients send it in their final upload), while still counting legacy
  // final uploads that predate derived buckets (neither retention:install_age:* nor engagement:day_active:*).
  const hasInstallAge = counts.some(([key]) => key.startsWith("retention:install_age:"));
  const hasDayActive = counts.some(([key]) => key.startsWith("engagement:day_active:"));
  const countInstallDay = partial ? hasInstallAge : (hasInstallAge || !hasDayActive);
  const rows: [string, number][] = countInstallDay ? [...counts, [INSTALL_DAY_KEY, 1]] : counts;
  if (rows.length === 0 && uploadId === undefined) return new Response(null, { status: 204 });

  const attemptId = uploadId === undefined ? null : crypto.randomUUID();
  const upsert = env.DB.prepare(UPSERT_USAGE).bind(day, app.version, app.platform, JSON.stringify(rows), attemptId, uploadId ?? null, attemptId);
  if (uploadId === undefined) {
    await upsert.run();
  } else {
    const [receipt] = await env.DB.batch([
      env.DB.prepare(INSERT_USAGE_RECEIPT).bind(uploadId, attemptId, Date.now()),
      upsert,
    ]);
    if (receipt.meta.changes === 0) return new Response(null, { status: 204 });
  }

  // Emit points only after the database commits and only for the request that applied the counts.
  const analytics = env.USAGE;
  if (analytics) {
    try {
      for (const [key, count] of rows) {
        analytics.writeDataPoint({
          indexes: [key.slice(0, AE_INDEX_MAX)],
          blobs: [day, key, app.version, app.platform],
          doubles: [count],
        });
      }
    } catch (err) {
      console.error("usage analytics write failed:", err instanceof Error ? err.message : String(err));
    }
  }

  return new Response(null, { status: 204 });
}

async function handleSession(env: Env, body: unknown): Promise<Response> {
  const result = validateSession(body, new Date());
  if (!result.ok) return json({ error: result.error }, 400);
  const { session, day, app, seq, events } = result.value;
  // Deliberately no Analytics Engine write and no timestamp: either would let sessions be linked by time.
  await env.DB.batch([
    env.DB.prepare(UPSERT_SESSION).bind(session, day, app.version, app.platform, seq + events.length, events[events.length - 1][1]),
    env.DB.prepare(INSERT_SESSION_EVENTS).bind(session, seq, JSON.stringify(events)),
  ]);
  return new Response(null, { status: 204 });
}

async function handleReport(env: Env, ctx: ExecutionContext, body: unknown): Promise<Response> {
  const result = validateReport(body);
  if (!result.ok) return json({ error: result.error }, 400);
  const report = result.value;
  const id = newId();

  const now = Date.now();
  await env.DB.prepare(INSERT_REPORT).bind(
    id, now, report.kind, report.app.version, report.app.platform,
    report.title, report.message, report.expected, report.steps, report.category,
    report.rating, report.contact, report.diagnostics, report.page, deleteAfter(now, retentionDays(env.REPORT_RETENTION_DAYS)),
  ).run();

  ctx.waitUntil(
    sendReportEmail(env, id).catch((err: unknown) => {
      console.error(`report ${id}: notification email failed:`, err instanceof Error ? err.message : String(err));
    }),
  );
  return json({ id });
}

/** Reads the body as UTF-8, or returns null once it exceeds maxBytes. */
async function readText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let id = "";
  for (const byte of bytes) id += ID_ALPHABET[byte & 31];
  return id;
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function methodNotAllowed(allow: string): Response {
  return new Response(null, { status: 405, headers: { Allow: allow } });
}
