// Admin sessions: random bearer tokens in a __Host- cookie; D1 stores only SHA-256(token).

export const SESSION_COOKIE = "__Host-slp_admin";
/** Absolute lifetime from sign-in. */
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
/** A session unused for this long is dead. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
/** last_seen is rewritten at most this often, to keep D1 writes down. */
export const SESSION_TOUCH_MS = 5 * 60 * 1000;

const DEFAULT_NEXT = "/admin";
const NEXT_MAX_LENGTH = 2048;
/** 32 random bytes as unpadded base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface SessionRow {
  created: number;
  expires: number;
  last_seen: number;
}

/** "touch" = valid, and last_seen is old enough to be refreshed. */
export type SessionState = "expired" | "valid" | "touch";

export function sessionState(row: SessionRow, now: number): SessionState {
  if (now >= row.expires || now - row.last_seen >= SESSION_IDLE_MS) return "expired";
  return now - row.last_seen >= SESSION_TOUCH_MS ? "touch" : "valid";
}

/**
 * Where to go after signing in: a same-origin path under /admin, else /admin. Rejects absolute and
 * protocol-relative URLs, backslashes (browsers read "\" as "/") and control characters.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || raw.length > NEXT_MAX_LENGTH) return DEFAULT_NEXT;
  if (!/^\/admin(?:[/?#]|$)/.test(raw) || raw.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(raw)) return DEFAULT_NEXT;
  if (raw === "/admin/login" || raw.startsWith("/admin/login?") || raw.startsWith("/admin/login#")) return DEFAULT_NEXT;
  return raw;
}

/** Value of the first cookie called `name` in a Cookie header, or null. */
export function getCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    let value = part.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return value;
  }
  return null;
}

/** The session token from the request cookie, if it is well-formed. */
export function requestToken(request: Request): string | null {
  const token = getCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  return token !== null && TOKEN_PATTERN.test(token) ? token : null;
}

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Lowercase hex SHA-256 of the token; the only form stored in D1. */
export async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_LIFETIME_MS / 1000}; Secure; HttpOnly; SameSite=Strict`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;
}

// ---------------------------------------------------------------------------
// D1

/** Creates a session (and drops dead ones); returns the token for the cookie. */
export async function createSession(db: D1Database, now: number): Promise<string> {
  const token = newToken();
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires <= ?1 OR last_seen <= ?2").bind(now, now - SESSION_IDLE_MS),
    db.prepare("INSERT INTO admin_sessions (token_hash, created, expires, last_seen) VALUES (?1, ?2, ?3, ?2)")
      .bind(await hashToken(token), now, now + SESSION_LIFETIME_MS),
  ]);
  return token;
}

export async function isValidSession(db: D1Database, token: string, now: number): Promise<boolean> {
  const hash = await hashToken(token);
  const row = await db.prepare("SELECT created, expires, last_seen FROM admin_sessions WHERE token_hash = ?")
    .bind(hash)
    .first<SessionRow>();
  if (!row) return false;
  const state = sessionState(row, now);
  if (state === "expired") {
    await db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(hash).run();
    return false;
  }
  if (state === "touch") {
    await db.prepare("UPDATE admin_sessions SET last_seen = ? WHERE token_hash = ?").bind(now, hash).run();
  }
  return true;
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
}

export async function deleteAllSessions(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM admin_sessions").run();
}
