/**
 * Signed session cookie: base64url(JSON {email, name, exp}) + "." + HMAC-SHA256.
 * The cookie only proves who signed in; whether that person may use the app
 * is checked against the user registry on every request, so approval and
 * revocation take effect immediately.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "mw_session";
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days

export interface SessionData {
  email: string;
  name: string;
}

const mac = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signSession(data: SessionData, secret: string, now = Date.now(), ttlMs = SESSION_TTL_MS): string {
  const payload = Buffer.from(JSON.stringify({ email: data.email, name: data.name, exp: now + ttlMs })).toString("base64url");
  return `${payload}.${mac(payload, secret)}`;
}

/** Returns the session, or null if the value is missing, tampered with or expired. */
export function readSession(value: string | undefined, secret: string, now = Date.now()): SessionData | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot <= 0) return null;
  const payload = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1));
  const expected = Buffer.from(mac(payload, secret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString()) as { email?: unknown; name?: unknown; exp?: unknown };
    if (typeof d.email !== "string" || !d.email || typeof d.exp !== "number" || d.exp <= now) return null;
    return { email: d.email, name: typeof d.name === "string" ? d.name : d.email };
  } catch {
    return null;
  }
}

/** Reads one cookie from a Cookie header. */
export function getCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function sessionCookieHeader(value: string, secure: boolean, maxAgeMs = SESSION_TTL_MS): string {
  const parts = [`${SESSION_COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(secure: boolean): string {
  return sessionCookieHeader("", secure, 0);
}
