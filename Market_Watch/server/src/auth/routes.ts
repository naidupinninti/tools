/**
 * Sign-in, access requests and the admin's approvals.
 *
 * Public:      GET /api/me, POST /api/auth/google, POST /api/auth/logout,
 *              POST /auth/google/callback (redirect sign-in, used by the iPhone Home Screen app)
 * Signed in:   POST /api/access-request
 * Admins:      GET /api/admin/users, POST /api/admin/users/decision
 * Everything else under /api needs an approved user (or an admin).
 *
 * Without auth options (local runs) everyone is one local user, as before.
 */
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { GoogleVerifier, SchedulerVerifier } from "./google.js";
import { clearSessionCookieHeader, getCookie, readSession, SESSION_COOKIE, sessionCookieHeader, signSession } from "./session.js";
import { AccessError, normalizeEmail, type AccessStatus, type Decision, type UserRecord, type UserRegistry } from "./users.js";
import type { Mailer } from "../mail/mailer.js";

export interface AuthOptions {
  /** OAuth client the browser's "Sign in with Google" button uses. */
  googleClientId: string;
  /** HMAC key for the session cookie (Secret Manager in the cloud). */
  sessionSecret: string;
  registry: UserRegistry;
  verifyGoogle: GoogleVerifier;
  verifyScheduler: SchedulerVerifier;
  mailer: Mailer;
  /** Base for links in emails; defaults to the address the request came in on. */
  publicBaseUrl?: string;
  /** Called after a new access request is stored (push to the admins' devices). Errors are logged, never returned. */
  onAccessRequest?: (record: UserRecord) => Promise<void>;
}

export interface CurrentUser {
  /** Also the user's id in every per-user table. */
  email: string;
  name: string;
  isAdmin: boolean;
}

/** The signed-in, allowed user of this request (set by the gate). */
export const currentUser = (res: Response): CurrentUser => res.locals.user as CurrentUser;

const LIMITS = { name: 100, reason: 1000 };

const baseUrl = (req: Request, configured?: string) => (configured || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

/** Local mode: one user, no sign-in (what Market Watch was before accounts). */
export function installLocalUser(app: Express, email: string) {
  const user: CurrentUser = { email, name: "Local user", isAdmin: false };
  app.get("/api/me", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ authMode: "off", status: "approved", user });
  });
  app.use("/api", (_req, res, next) => {
    res.locals.user = user;
    next();
  });
}

export function installAuth(app: Express, opts: AuthOptions) {
  const { registry, mailer } = opts;

  const sessionOf = (req: Request) => readSession(getCookie(req.headers.cookie, SESSION_COOKIE), opts.sessionSecret);

  /** What /api/me reports. Admins also get how many requests are waiting (the badge). */
  const describe = async (email: string | null, name = "") => {
    const base = { authMode: "google" as const, googleClientId: opts.googleClientId };
    if (!email) return { ...base, status: "signed_out" as const, user: null };
    const status: AccessStatus = await registry.status(email);
    const isAdmin = registry.isAdmin(email);
    return {
      ...base,
      status,
      user: { email: normalizeEmail(email), name, isAdmin },
      ...(isAdmin ? { pendingRequests: await registry.pendingCount() } : {}),
    };
  };

  const fail = (res: Response, err: unknown, what: string) => {
    if (err instanceof AccessError) return void res.status(err.status).json({ error: err.message });
    console.error(JSON.stringify({ severity: "ERROR", message: `${what} failed`, error: err instanceof Error ? err.message : String(err) }));
    res.status(503).json({ error: "The user list is unavailable right now. Please try again." });
  };

  // Cross-site request guard for state changes: the cookie is SameSite=Lax and
  // bodies must be JSON, and a browser's Origin must also be this site.
  app.use("/api", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    const origin = req.get("origin");
    if (origin) {
      let host: string | null = null;
      try {
        host = new URL(origin).host;
      } catch {
        /* malformed */
      }
      if (host !== req.get("host")) return void res.status(403).json({ error: "Cross-site request refused" });
    }
    next();
  });

  app.get("/api/me", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const s = sessionOf(req);
      res.json(await describe(s?.email ?? null, s?.name));
    } catch (err) {
      fail(res, err, "me");
    }
  });

  app.post("/api/auth/google", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const credential = (req.body as { credential?: unknown } | null)?.credential;
    if (typeof credential !== "string" || !credential || credential.length > 4096) {
      return void res.status(400).json({ error: "Body must be { credential }" });
    }
    let who;
    try {
      who = await opts.verifyGoogle(credential);
    } catch {
      return void res.status(401).json({ error: "Google sign-in couldn't be verified. Please try again." });
    }
    const name = who.name.slice(0, LIMITS.name);
    res.setHeader("Set-Cookie", sessionCookieHeader(signSession({ email: normalizeEmail(who.email), name }, opts.sessionSecret), req.secure));
    try {
      res.json(await describe(who.email, name));
    } catch (err) {
      fail(res, err, "sign-in");
    }
  });

  // Redirect sign-in: Google posts a form here (credential + g_csrf_token) and
  // we send the browser back to the app. Popups are unreliable in a Home Screen
  // web app, so the app uses this flow there. Google sets the g_csrf_token
  // cookie on our site; when it's sent, it must match the form field.
  app.post("/auth/google/callback", express.urlencoded({ extended: false, limit: "8kb" }), async (req, res) => {
    const body = (req.body ?? {}) as { credential?: unknown; g_csrf_token?: unknown };
    const cookieToken = getCookie(req.headers.cookie, "g_csrf_token");
    const back = (failed: boolean) => res.redirect(303, failed ? "/?signin=failed" : "/");
    if (typeof body.credential !== "string" || body.credential.length > 4096) return back(true);
    if (cookieToken !== undefined && cookieToken !== body.g_csrf_token) return back(true);
    try {
      const who = await opts.verifyGoogle(body.credential);
      const session = signSession({ email: normalizeEmail(who.email), name: who.name.slice(0, LIMITS.name) }, opts.sessionSecret);
      res.setHeader("Set-Cookie", sessionCookieHeader(session, req.secure));
      back(false);
    } catch {
      back(true);
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    res.setHeader("Set-Cookie", clearSessionCookieHeader(req.secure));
    res.set("Cache-Control", "no-store").json({ ok: true });
  });

  app.post("/api/access-request", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const s = sessionOf(req);
    if (!s) return void res.status(401).json({ error: "Please sign in first.", code: "signed_out" });
    const body = (req.body ?? {}) as { name?: unknown; reason?: unknown };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!name || name.length > LIMITS.name) return void res.status(400).json({ error: `Please enter your name (up to ${LIMITS.name} characters).` });
    if (!reason || reason.length > LIMITS.reason) {
      return void res.status(400).json({ error: `Please say briefly why you'd like access (up to ${LIMITS.reason} characters).` });
    }
    try {
      const record = await registry.request(s.email, name, reason);
      const emailed = await mailer.accessRequest(record, baseUrl(req, opts.publicBaseUrl));
      if (opts.onAccessRequest) {
        await opts.onAccessRequest(record).catch((err) =>
          console.error(JSON.stringify({ severity: "ERROR", message: "access request push failed", error: err instanceof Error ? err.message : String(err) })),
        );
      }
      console.log(JSON.stringify({ severity: "INFO", message: "access requested", emailed }));
      res.json({ status: record.status });
    } catch (err) {
      fail(res, err, "access request");
    }
  });

  // ---- the gate: everything below needs an allowed user --------------------
  const gate = async (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "no-store");
    const s = sessionOf(req);
    if (!s) return void res.status(401).json({ error: "Please sign in.", code: "signed_out" });
    try {
      const status = await registry.status(s.email);
      if (status !== "approved") {
        return void res.status(403).json({ error: "You don't have access to Market Watch yet.", code: "not_approved", status });
      }
    } catch (err) {
      return fail(res, err, "access check");
    }
    res.locals.user = { email: normalizeEmail(s.email), name: s.name, isAdmin: registry.isAdmin(s.email) } satisfies CurrentUser;
    next();
  };
  app.use("/api", gate);

  const adminOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!currentUser(res).isAdmin) return void res.status(403).json({ error: "Admins only." });
    next();
  };

  app.get("/api/admin/users", adminOnly, async (_req, res) => {
    try {
      res.json({ users: await registry.list(), admins: [...registry.admins], emailConfigured: mailer.configured });
    } catch (err) {
      fail(res, err, "user list");
    }
  });

  app.post("/api/admin/users/decision", adminOnly, async (req, res) => {
    const body = (req.body ?? {}) as { email?: unknown; decision?: unknown };
    const decision = body.decision;
    if (typeof body.email !== "string" || !body.email || (decision !== "approved" && decision !== "rejected" && decision !== "revoked")) {
      return void res.status(400).json({ error: "Body must be { email, decision: approved|rejected|revoked }" });
    }
    try {
      const user = await registry.decide(body.email, decision as Decision, currentUser(res).email);
      // Removing access is silent; approvals and rejections are emailed.
      const emailed = decision === "revoked" ? false : await mailer.decision(user, baseUrl(req, opts.publicBaseUrl));
      console.log(JSON.stringify({ severity: "INFO", message: "access decided", decision, emailed }));
      res.json({ user, emailed });
    } catch (err) {
      fail(res, err, "decision");
    }
  });
}
