import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getCookie, hashToken, newToken, requestToken, safeNext, SESSION_COOKIE, SESSION_IDLE_MS, SESSION_LIFETIME_MS,
  SESSION_TOUCH_MS, sessionCookie, sessionState,
} from "../src/session.ts";

test("next: keeps same-origin /admin paths", () => {
  assert.equal(safeNext("/admin"), "/admin");
  assert.equal(safeNext("/admin/reports/abc"), "/admin/reports/abc");
  assert.equal(safeNext("/admin?range=7&kind=bug"), "/admin?range=7&kind=bug");
});

test("next: anything else falls back to /admin", () => {
  for (const bad of [
    null, "", "//evil.com", "//evil.com/admin", "https://evil.com", "https://evil.com/admin", "/\\evil.com",
    "/admin\\..\\x", "/administrator", "/v1/report", "admin", "javascript:alert(1)", "/admin\r\nSet-Cookie: x=1",
    "/admin/login", "/admin/login?next=/admin", `/admin/${"a".repeat(3000)}`,
  ]) {
    assert.equal(safeNext(bad), "/admin", String(bad));
  }
});

test("cookies: finds the named cookie among others", () => {
  assert.equal(getCookie("a=1; __Host-slp_admin=tok; b=2", SESSION_COOKIE), "tok");
  assert.equal(getCookie("__Host-slp_admin=\"tok\"", SESSION_COOKIE), "tok");
  assert.equal(getCookie("x__Host-slp_admin=nope; __Host-slp_admin=yes", SESSION_COOKIE), "yes");
  assert.equal(getCookie("__Host-slp_admin=first; __Host-slp_admin=second", SESSION_COOKIE), "first");
  assert.equal(getCookie("a=1;b", SESSION_COOKIE), null);
  assert.equal(getCookie(null, SESSION_COOKIE), null);
});

test("cookies: only well-formed tokens are read from requests", () => {
  const token = newToken();
  const req = (cookie: string) => new Request("https://x.test/admin", { headers: { Cookie: cookie } });
  assert.equal(requestToken(req(`${SESSION_COOKIE}=${token}`)), token);
  assert.equal(requestToken(req(`${SESSION_COOKIE}=${token}x`)), null);
  assert.equal(requestToken(req(`${SESSION_COOKIE}=short`)), null);
  assert.equal(requestToken(req(`other=${token}`)), null);
});

test("tokens: 32 random bytes as base64url; hash is hex SHA-256", async () => {
  const a = newToken();
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a, newToken());
  assert.equal(Buffer.from(a, "base64url").length, 32);
  assert.equal(await hashToken("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("session cookie has the __Host- attributes", () => {
  const cookie = sessionCookie("tok");
  assert.ok(cookie.startsWith("__Host-slp_admin=tok;"));
  for (const attr of ["Path=/", "Secure", "HttpOnly", "SameSite=Strict"]) assert.ok(cookie.split("; ").includes(attr), attr);
  assert.ok(!/domain=/i.test(cookie));
});

test("session state: idle timeout, absolute lifetime and touch interval", () => {
  const created = 1_000_000;
  const row = (lastSeen: number) => ({ created, expires: created + SESSION_LIFETIME_MS, last_seen: lastSeen });
  assert.equal(sessionState(row(created), created + 1000), "valid");
  assert.equal(sessionState(row(created), created + SESSION_TOUCH_MS), "touch");
  assert.equal(sessionState(row(created), created + SESSION_IDLE_MS - 1), "touch");
  assert.equal(sessionState(row(created), created + SESSION_IDLE_MS), "expired");
  // Kept alive by use, but never past the absolute lifetime.
  const end = created + SESSION_LIFETIME_MS;
  assert.equal(sessionState(row(end - 1000), end - 1), "valid");
  assert.equal(sessionState(row(end - 1000), end), "expired");
});
