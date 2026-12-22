/** The sign-in → request → approve flow over HTTP, and per-user data through the API. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { QuoteService } from "../src/quoteService.js";
import { MemoryUserStore, UserRegistry } from "../src/auth/users.js";
import { Mailer, type MailMessage } from "../src/mail/mailer.js";
import type { AuthOptions } from "../src/auth/routes.js";
import type { WatchlistEntry, WatchlistStore } from "../src/storage/types.js";

const OWNER = "owner@example.com";
const service = new QuoteService(
  { name: "fake", getQuote: async () => [], validateSymbol: async (s) => ({ symbol: s, valid: true }) },
  { cacheTtlMs: 1, backoffBaseMs: 1, backoffMaxMs: 1 },
);

class MemoryWatchlist implements WatchlistStore {
  lists = new Map<string, WatchlistEntry[]>();
  async list(u: string) { return this.lists.get(u) ?? []; }
  async replace(u: string, e: WatchlistEntry[]) { this.lists.set(u, e); }
  async listAll() { return []; }
}

/** A cookie jar per browser. Credentials are "token:<email>:<name>" in this fake. */
class Browser {
  cookie = "";
  constructor(private readonly base: string) {}
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!.endsWith("=") ? "" : set.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> };
  }
  signIn(email: string, name = email.split("@")[0]!) {
    return this.req("POST", "/api/auth/google", { credential: `token:${email}:${name}` });
  }
}

describe("sign-in and approval API", () => {
  const sent: MailMessage[] = [];
  const registry = new UserRegistry(new MemoryUserStore(), [OWNER]);
  const watchlist = new MemoryWatchlist();
  const recorder = vi.fn(async () => ({ status: "busy" as const }));
  const onAccessRequest = vi.fn(async (_r: { email: string }) => {});
  const auth: AuthOptions = {
    googleClientId: "client-123.apps.googleusercontent.com",
    sessionSecret: "k".repeat(40),
    registry,
    mailer: new Mailer({ admins: [OWNER], sender: { send: async (m) => void sent.push(m) }, log: () => {} }),
    verifyGoogle: async (credential) => {
      const [kind, email, name] = credential.split(":");
      if (kind !== "token" || !email) throw new Error("bad token");
      return { email: email.toLowerCase(), name: name ?? email };
    },
    verifyScheduler: async (h) => h === "Bearer scheduler-token",
    publicBaseUrl: "https://mw.example",
    onAccessRequest,
  };
  let server: Server;
  let base: string;
  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    server = createApp({ service, providerName: "fake", maxSymbols: 5, watchlistStore: watchlist, auth, recorder }).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it("signed out: /api/me says so and every other API call is refused", async () => {
    const b = new Browser(base);
    expect((await b.req("GET", "/api/me")).body).toEqual({
      authMode: "google",
      googleClientId: "client-123.apps.googleusercontent.com",
      status: "signed_out",
      user: null,
    });
    for (const path of ["/api/watchlist", "/api/quotes?symbols=AAPL", "/api/alerts", "/api/push/key", "/api/admin/users"]) {
      const r = await b.req("GET", path);
      expect(r.status, path).toBe(401);
      expect(r.body.code).toBe("signed_out");
    }
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it("a bad Google credential is refused and sets no cookie", async () => {
    const b = new Browser(base);
    expect((await b.req("POST", "/api/auth/google", { credential: "forged" })).status).toBe(401);
    expect(b.cookie).toBe("");
    expect((await b.req("POST", "/api/auth/google", {})).status).toBe(400);
  });

  it("new user: request access → admin is emailed → approve → user is emailed and gets in", async () => {
    const ann = new Browser(base);
    const signIn = await ann.signIn("Ann@Example.com", "Ann");
    expect(signIn.body).toMatchObject({ status: "new", user: { email: "ann@example.com", isAdmin: false } });
    expect(ann.cookie).toMatch(/^mw_session=/);

    const blocked = await ann.req("GET", "/api/watchlist");
    expect(blocked.status).toBe(403);
    expect(blocked.body).toMatchObject({ code: "not_approved", status: "new" });

    expect((await ann.req("POST", "/api/access-request", { name: "", reason: "x" })).status).toBe(400);
    expect((await ann.req("POST", "/api/access-request", { name: "Ann", reason: "" })).status).toBe(400);
    sent.length = 0;
    const req = await ann.req("POST", "/api/access-request", { name: "Ann Lee", reason: "Tracking my portfolio" });
    expect(req).toMatchObject({ status: 200, body: { status: "pending" } });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: [OWNER] });
    expect(sent[0]!.text).toContain("https://mw.example/admin");
    expect(onAccessRequest).toHaveBeenCalledTimes(1);
    expect(onAccessRequest.mock.calls[0]![0]).toMatchObject({ email: "ann@example.com", status: "pending" });
    expect((await ann.req("POST", "/api/access-request", { name: "Ann", reason: "again" })).status).toBe(409);
    expect(onAccessRequest).toHaveBeenCalledTimes(1);
    expect((await ann.req("GET", "/api/me")).body.status).toBe("pending");

    // Ann can't approve herself.
    expect((await ann.req("GET", "/api/admin/users")).status).toBe(403);

    // The waiting count goes to admins only.
    expect((await ann.req("GET", "/api/me")).body.pendingRequests).toBeUndefined();
    const owner = new Browser(base);
    expect((await owner.signIn(OWNER)).body).toMatchObject({ status: "approved", user: { isAdmin: true }, pendingRequests: 1 });
    const users = await owner.req("GET", "/api/admin/users");
    expect(users.body.users).toEqual([expect.objectContaining({ email: "ann@example.com", status: "pending", reason: "Tracking my portfolio" })]);
    expect(users.body.emailConfigured).toBe(true);

    expect((await owner.req("POST", "/api/admin/users/decision", { email: "ann@example.com", decision: "maybe" })).status).toBe(400);
    sent.length = 0;
    const ok = await owner.req("POST", "/api/admin/users/decision", { email: "ann@example.com", decision: "approved" });
    expect(ok.body).toMatchObject({ emailed: true, user: { status: "approved", decidedBy: OWNER } });
    expect(sent[0]).toMatchObject({ to: ["ann@example.com"], subject: "Your Market Watch access is approved" });
    expect((await owner.req("GET", "/api/me")).body.pendingRequests).toBe(0);

    expect((await ann.req("GET", "/api/watchlist")).status).toBe(200);
  });

  it("each user has their own watchlist", async () => {
    const ann = new Browser(base);
    await ann.signIn("ann@example.com");
    const owner = new Browser(base);
    await owner.signIn(OWNER);
    await ann.req("PUT", "/api/watchlist", { items: [{ symbol: "TSLA" }] });
    await owner.req("PUT", "/api/watchlist", { items: [{ symbol: "AAPL" }] });
    expect((await ann.req("GET", "/api/watchlist")).body.items).toEqual([{ symbol: "TSLA", name: null }]);
    expect((await owner.req("GET", "/api/watchlist")).body.items).toEqual([{ symbol: "AAPL", name: null }]);
  });

  it("revoking access takes effect on the next request, without an email", async () => {
    const ann = new Browser(base);
    await ann.signIn("ann@example.com");
    const owner = new Browser(base);
    await owner.signIn(OWNER);
    sent.length = 0;
    expect((await owner.req("POST", "/api/admin/users/decision", { email: "ann@example.com", decision: "revoked" })).body.emailed).toBe(false);
    expect(sent).toHaveLength(0);
    expect((await ann.req("GET", "/api/watchlist")).body).toMatchObject({ code: "not_approved", status: "revoked" });
  });

  it("sign out clears the cookie", async () => {
    const owner = new Browser(base);
    await owner.signIn(OWNER);
    await owner.req("POST", "/api/auth/logout");
    expect(owner.cookie).toBe("");
    expect((await owner.req("GET", "/api/watchlist")).status).toBe(401);
  });

  it("refuses state changes from another site", async () => {
    const owner = new Browser(base);
    await owner.signIn(OWNER);
    const r = await owner.req("PUT", "/api/watchlist", { items: [] }, { Origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect((await owner.req("PUT", "/api/watchlist", { items: [] }, { Origin: base })).status).toBe(200);
  });

  it("redirect sign-in (Home Screen app): sets the session and goes back to the app", async () => {
    const form = (fields: Record<string, string>, cookie?: string) =>
      fetch(`${base}/auth/google/callback`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://accounts.google.com", ...(cookie ? { Cookie: cookie } : {}) },
        body: new URLSearchParams(fields).toString(),
      });
    const ok = await form({ credential: `token:${OWNER}:Owner`, g_csrf_token: "abc" }, "g_csrf_token=abc");
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/");
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    expect((await fetch(`${base}/api/watchlist`, { headers: { Cookie: cookie } })).status).toBe(200);

    const mismatch = await form({ credential: `token:${OWNER}:Owner`, g_csrf_token: "abc" }, "g_csrf_token=other");
    expect(mismatch.headers.get("location")).toBe("/?signin=failed");
    expect(mismatch.headers.get("set-cookie")).toBeNull();
    expect((await form({ credential: "forged" })).headers.get("location")).toBe("/?signin=failed");
  });

  it("/internal/record needs the scheduler's token", async () => {
    const post = (h?: string) => fetch(`${base}/internal/record`, { method: "POST", headers: h ? { Authorization: h } : {} });
    expect((await post()).status).toBe(403);
    expect((await post("Bearer someone-else")).status).toBe(403);
    expect(recorder).not.toHaveBeenCalled();
    expect((await post("Bearer scheduler-token")).status).toBe(200);
    expect(recorder).toHaveBeenCalledTimes(1);
  });
});

describe("without sign-in (local runs)", () => {
  it("/api/me reports one local user who is always approved", async () => {
    const server = createApp({ service, providerName: "fake", maxSymbols: 5, localUserEmail: "me@example.com" }).listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await (await fetch(`${base}/api/me`)).json()).toEqual({
      authMode: "off",
      status: "approved",
      user: { email: "me@example.com", name: "Local user", isAdmin: false },
    });
    expect((await fetch(`${base}/api/admin/users`)).status).toBe(404);
    server.close();
  });
});
