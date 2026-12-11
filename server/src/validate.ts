// Request validation for the public /v1 API. Pure functions (no Worker APIs beyond
// TextEncoder) so they can be unit-tested under plain Node.

import { removeIdentifiers, removeIdentifiersDeep } from "./identifiers.ts";

export type Platform = "win" | "mac" | "linux";
export type ReportKind = "bug" | "feedback";
export type Category = "idea" | "confusing" | "problem" | "praise" | "other";

export interface AppInfo {
  version: string;
  platform: Platform;
}

export interface UsagePayload {
  day: string;
  app: AppInfo;
  /** Entries in request order; keys are validated and unique. */
  counts: [key: string, count: number][];
  /** true for an hourly in-progress update of today; the final send for a day is not partial and counts the install-day. */
  partial: boolean;
  /** Random per upload, reused only to retry that upload. */
  uploadId?: string;
}

/** One chunk of a session's event stream (POST /v1/session). */
export interface SessionPayload {
  /** Random per-app-session id; never reused, never linked to an install. */
  session: string;
  day: string;
  app: AppInfo;
  /** Index of the first event of this chunk within the session. */
  seq: number;
  /** [key, seconds since session start], t non-decreasing. */
  events: [key: string, t: number][];
}

export interface ReportPayload {
  kind: ReportKind;
  app: AppInfo;
  title: string | null;
  message: string;
  expected: string | null;
  steps: string | null;
  category: Category | null;
  rating: number | null;
  contact: string | null;
  /** The known diagnostics fields, re-serialized as compact JSON. */
  diagnostics: string | null;
  /** App page the report was sent from (code-chosen id), when the client says. */
  page: string | null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const KEY_RE = /^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$/;
export const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const CLIENT_RE = /^desktop\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SESSION_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const UPLOAD_ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
/** App page ids (reports.page, the report list's page filter). */
export const PAGE_RE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * Legacy camelCase page ids sent by v1.3–v1.5 desktop clients in report payloads,
 * mapped to the canonical snake_case keys used by `page_view:<page>` and admin joins.
 */
const LEGACY_PAGES: Record<string, string> = {
  caseloadEvals: "caseload_evals",
  initialEvals: "initial_evals",
  progressReports: "progress_reports",
  caregiverLog: "caregiver_log",
  staffInfo: "staff_info",
  staffLog: "staff_log",
  sessionLogs: "session_logs",
  logSession: "log_session",
  ageCalc: "age_calc",
};

/** Key reserved for the server-side "active install" row; clients may not send keys starting with "_". */
export const INSTALL_DAY_KEY = "_install_day";

const MAX_VERSION_LENGTH = 40;
const MAX_KEYS = 200;
const MAX_COUNT = 100_000;
const DAYS_BACK = 35;
const DAYS_AHEAD = 1;
const MAX_DIAGNOSTICS_BYTES = 300 * 1024;
const PLATFORMS: readonly string[] = ["win", "mac", "linux"];
const KINDS: readonly string[] = ["bug", "feedback"];
const CATEGORIES: readonly string[] = ["idea", "confusing", "problem", "praise", "other"];
const MAX_SEQ = 20_000;
const MAX_SESSION_EVENTS = 300;
/** Two days: longer sessions stop being recorded. */
const MAX_SESSION_SECONDS = 172_800;

type FieldSet = Record<string, true>;

const USAGE_FIELDS: FieldSet = { v: true, day: true, app: true, counts: true, partial: true, uploadId: true };
const SESSION_FIELDS: FieldSet = { v: true, session: true, day: true, app: true, seq: true, events: true };
const APP_FIELDS: FieldSet = { version: true, platform: true };
const REPORT_FIELDS: FieldSet = {
  v: true, kind: true, app: true, title: true, message: true, expected: true, steps: true,
  category: true, rating: true, contact: true, diagnostics: true, screenshot: true, page: true,
};

/** What is kept of a report's diagnostics; older clients also send memory, uptime, locale and full versions. */
const DIAGNOSTIC_FIELDS = ["reportedError", "app", "os", "display", "logs", "page", "settings", "saveError", "data", "recentActivity"];

type Obj = Record<string, unknown>;

class Invalid extends Error {}

function fail(message: string): never {
  throw new Invalid(message);
}

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strictObject(value: unknown, allowed: FieldSet, name: string): Obj {
  if (!isObject(value)) fail(`${name} must be an object`);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(allowed, key)) fail(`unknown field ${name}.${key}`);
  }
  return value;
}

function attempt<T>(fn: () => T): Result<T> {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message };
    throw err;
  }
}

/** Returns the client version from an `X-SLP-Client: desktop/<semver>` header, or null. */
export function parseClientHeader(value: string | null): string | null {
  if (value === null || value.length > MAX_VERSION_LENGTH + 8) return null;
  return CLIENT_RE.exec(value)?.[1] ?? null;
}

export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return utcDay(date);
}

function isRealDay(day: string): boolean {
  if (!DAY_RE.test(day)) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && utcDay(new Date(time)) === day;
}

function parseApp(value: unknown): AppInfo {
  const app = strictObject(value, APP_FIELDS, "app");
  const { version, platform } = app;
  if (typeof version !== "string" || version.length > MAX_VERSION_LENGTH || !VERSION_RE.test(version)) {
    fail("app.version must be a semver string");
  }
  if (typeof platform !== "string" || !PLATFORMS.includes(platform)) {
    fail("app.platform must be win, mac or linux");
  }
  return { version, platform: platform as Platform };
}

function parseDay(value: unknown, now: Date): string {
  if (typeof value !== "string" || !isRealDay(value)) fail("day must be YYYY-MM-DD");
  const today = utcDay(now);
  if (value < addDays(today, -DAYS_BACK) || value > addDays(today, DAYS_AHEAD)) fail("day is out of range");
  return value;
}

export function validateUsage(body: unknown, now: Date): Result<UsagePayload> {
  return attempt(() => {
    const obj = strictObject(body, USAGE_FIELDS, "body");
    if (obj.v !== 1) fail("v must be 1");
    const day = parseDay(obj.day, now);

    const app = parseApp(obj.app);

    if (!isObject(obj.counts)) fail("counts must be an object");
    const counts = Object.entries(obj.counts);
    if (counts.length > MAX_KEYS) fail(`counts has more than ${MAX_KEYS} keys`);
    for (const [key, count] of counts) {
      if (!KEY_RE.test(key) || key.startsWith("_")) fail(`invalid key ${JSON.stringify(key.slice(0, 200))}`);
      if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_COUNT) {
        fail(`count for ${key} must be an integer 1..${MAX_COUNT}`);
      }
    }
    if (obj.partial !== undefined && typeof obj.partial !== "boolean") fail("partial must be a boolean");
    const { uploadId } = obj;
    if (uploadId !== undefined && (typeof uploadId !== "string" || uploadId.length !== 36 || !UPLOAD_ID_RE.test(uploadId))) {
      fail("uploadId must be a lowercase UUID v4");
    }
    return { day, app, counts: counts as [string, number][], partial: obj.partial === true, ...(uploadId === undefined ? {} : { uploadId }) };
  });
}

export function validateSession(body: unknown, now: Date): Result<SessionPayload> {
  return attempt(() => {
    const obj = strictObject(body, SESSION_FIELDS, "body");
    if (obj.v !== 1) fail("v must be 1");
    const { session, seq, events } = obj;
    if (typeof session !== "string" || !SESSION_ID_RE.test(session)) fail("session must be 22 characters [A-Za-z0-9_-]");
    const day = parseDay(obj.day, now);
    const app = parseApp(obj.app);
    if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0 || seq > MAX_SEQ) fail(`seq must be an integer 0..${MAX_SEQ}`);

    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_SESSION_EVENTS) {
      fail(`events must be an array of 1..${MAX_SESSION_EVENTS} entries`);
    }
    let last = 0;
    for (const [i, event] of events.entries()) {
      if (!Array.isArray(event) || event.length !== 2) fail(`events[${i}] must be [key, t]`);
      const [key, t] = event as unknown[];
      if (typeof key !== "string" || !KEY_RE.test(key) || key.startsWith("_")) {
        fail(`events[${i}]: invalid key ${JSON.stringify(String(key).slice(0, 200))}`);
      }
      if (typeof t !== "number" || !Number.isInteger(t) || t < 0 || t > MAX_SESSION_SECONDS) {
        fail(`events[${i}]: t must be an integer 0..${MAX_SESSION_SECONDS}`);
      }
      if (t < last) fail(`events[${i}]: t must not decrease`);
      last = t;
    }
    return { session, day, app, seq, events: events as [string, number][] };
  });
}

/** Optional string field: absent, null and "" all mean "not provided". */
function optionalString(obj: Obj, field: string, max: number): string | null {
  const value = obj[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") fail(`${field} must be a string`);
  if (value.length > max) fail(`${field} is longer than ${max} characters`);
  return value;
}

const pick = (obj: Obj, fields: readonly string[]): Obj =>
  Object.fromEntries(fields.filter((f) => Object.hasOwn(obj, f)).map((f) => [f, obj[f]]));

function minimizeDiagnostics(diagnostics: Obj): string | null {
  const kept = pick(diagnostics, DIAGNOSTIC_FIELDS);
  if (isObject(kept.os)) kept.os = pick(kept.os, ["platform", "release", "arch"]);
  if (isObject(diagnostics.versions)) kept.versions = pick(diagnostics.versions, ["electron"]);
  return Object.keys(kept).length ? JSON.stringify(removeIdentifiersDeep(kept)) : null;
}

/** An optional free-text field with obvious identifiers removed. */
function optionalText(obj: Obj, field: string, max: number): string | null {
  const value = optionalString(obj, field, max);
  return value === null ? null : removeIdentifiers(value);
}

/**
 * Clients up to v1.5 may attach a screenshot, whose blurring could miss clinical text. The field is still
 * accepted so their report gets through, but it is never decoded, stored or passed on.
 */
export function validateReport(body: unknown): Result<ReportPayload> {
  return attempt(() => {
    const obj = strictObject(body, REPORT_FIELDS, "body");
    if (obj.v !== 1) fail("v must be 1");
    if (typeof obj.kind !== "string" || !KINDS.includes(obj.kind)) fail("kind must be bug or feedback");
    const app = parseApp(obj.app);

    const message = obj.message;
    if (typeof message !== "string" || message.trim().length === 0) fail("message is required");
    if (message.length > 10_000) fail("message is longer than 10000 characters");

    const category = obj.category ?? null;
    if (category !== null && (typeof category !== "string" || !CATEGORIES.includes(category))) {
      fail(`category must be one of ${CATEGORIES.join(", ")}`);
    }

    const rating = obj.rating ?? null;
    if (rating !== null && (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5)) {
      fail("rating must be an integer 1..5");
    }

    let diagnostics: string | null = null;
    if (obj.diagnostics !== undefined && obj.diagnostics !== null) {
      if (!isObject(obj.diagnostics)) fail("diagnostics must be an object");
      if (new TextEncoder().encode(JSON.stringify(obj.diagnostics)).length > MAX_DIAGNOSTICS_BYTES) fail("diagnostics is too large");
      diagnostics = minimizeDiagnostics(obj.diagnostics);
    }

    const rawPage = obj.page ?? null;
    let page: string | null = null;
    if (rawPage !== null) {
      if (typeof rawPage !== "string") fail("page must match ^[a-z][a-z0-9_]{0,39}$");
      const canonical = Object.hasOwn(LEGACY_PAGES, rawPage) ? LEGACY_PAGES[rawPage] : rawPage;
      if (!PAGE_RE.test(canonical)) fail("page must match ^[a-z][a-z0-9_]{0,39}$");
      page = canonical;
    }

    return {
      kind: obj.kind as ReportKind,
      app,
      title: optionalText(obj, "title", 200),
      message: removeIdentifiers(message),
      expected: optionalText(obj, "expected", 5000),
      steps: optionalText(obj, "steps", 5000),
      category: category as Category | null,
      rating: rating as number | null,
      contact: optionalString(obj, "contact", 200),
      diagnostics,
      page,
    };
  });
}
