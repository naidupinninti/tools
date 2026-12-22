import { describe, expect, it, vi } from "vitest";
import { getCookie, readSession, sessionCookieHeader, signSession } from "../src/auth/session.js";
import { AccessError, MAX_PENDING, MemoryUserStore, UserRegistry, type UserRecord } from "../src/auth/users.js";
import { Mailer, oneLine, type MailMessage } from "../src/mail/mailer.js";
import { BigQueryUserStore } from "../src/storage/bigqueryUsers.js";

const SECRET = "s".repeat(40);

describe("session cookie", () => {
  it("round-trips and rejects tampering, the wrong key and expiry", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const v = signSession({ email: "ann@example.com", name: "Ann" }, SECRET, now, 1000);
    expect(readSession(v, SECRET, now)).toEqual({ email: "ann@example.com", name: "Ann" });
    expect(readSession(v, "x".repeat(40), now)).toBeNull();
    expect(readSession(v, SECRET, now + 1000)).toBeNull();
    const [payload, mac] = v.split(".");
    const forged = Buffer.from(JSON.stringify({ email: "admin@example.com", name: "A", exp: now + 1e9 })).toString("base64url");
    expect(readSession(`${forged}.${mac}`, SECRET, now)).toBeNull();
    expect(readSession(`${payload}.`, SECRET, now)).toBeNull();
    expect(readSession(undefined, SECRET, now)).toBeNull();
    expect(readSession("garbage", SECRET, now)).toBeNull();
  });

  it("cookie header is HttpOnly, SameSite=Lax, and Secure only over https", () => {
    expect(sessionCookieHeader("v", true)).toMatch(/^mw_session=v; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    expect(sessionCookieHeader("v", false)).not.toContain("Secure");
  });

  it("reads one cookie out of a header", () => {
    expect(getCookie("a=1; mw_session=abc.def; b=2", "mw_session")).toBe("abc.def");
    expect(getCookie("a=1", "mw_session")).toBeUndefined();
    expect(getCookie(undefined, "mw_session")).toBeUndefined();
  });
});

describe("UserRegistry", () => {
  const setup = () => {
    const store = new MemoryUserStore();
    const registry = new UserRegistry(store, [" Owner@Example.com "], () => new Date("2026-12-22T12:00:00Z"));
    return { store, registry };
  };

  it("admins are always approved; new people are 'new'", async () => {
    const { registry } = setup();
    expect(registry.isAdmin("owner@example.com")).toBe(true);
    expect(await registry.status("OWNER@example.com")).toBe("approved");
    expect(await registry.status("ann@example.com")).toBe("new");
    expect(await registry.isAllowed("ann@example.com")).toBe(false);
  });

  it("request → pending → approved → revoked → approved", async () => {
    const { registry, store } = setup();
    const r = await registry.request("Ann@Example.com", "Ann", "Tracking my portfolio");
    expect(r).toMatchObject({ email: "ann@example.com", status: "pending", requestedAt: "2026-12-22T12:00:00.000Z" });
    expect(store.records.get("ann@example.com")?.status).toBe("pending");

    expect((await registry.decide("ann@example.com", "approved", "owner@example.com")).decidedBy).toBe("owner@example.com");
    expect(await registry.isAllowed("ann@example.com")).toBe(true);
    expect(await registry.allowedEmails()).toEqual(new Set(["owner@example.com", "ann@example.com"]));

    await registry.decide("ann@example.com", "revoked", "owner@example.com");
    expect(await registry.isAllowed("ann@example.com")).toBe(false);
    await registry.decide("ann@example.com", "approved", "owner@example.com");
    expect(await registry.isAllowed("ann@example.com")).toBe(true);
  });

  it("refuses repeat requests, requests from admins and invalid transitions", async () => {
    const { registry } = setup();
    await registry.request("ann@example.com", "Ann", "x");
    await expect(registry.request("ann@example.com", "Ann", "again")).rejects.toMatchObject({ status: 409 });
    await expect(registry.request("owner@example.com", "Me", "x")).rejects.toBeInstanceOf(AccessError);
    await expect(registry.decide("ann@example.com", "revoked", "owner@example.com")).rejects.toMatchObject({ status: 409 });
    await expect(registry.decide("nobody@example.com", "approved", "owner@example.com")).rejects.toMatchObject({ status: 404 });
    await registry.decide("ann@example.com", "rejected", "owner@example.com");
    await expect(registry.request("ann@example.com", "Ann", "please")).rejects.toMatchObject({ status: 409 });
  });

  it("counts the requests waiting for a decision", async () => {
    const { registry } = setup();
    expect(await registry.pendingCount()).toBe(0);
    await registry.request("a@example.com", "A", "x");
    await registry.request("b@example.com", "B", "x");
    await registry.decide("a@example.com", "approved", "owner@example.com");
    expect(await registry.pendingCount()).toBe(1);
  });

  it("caps unanswered requests", async () => {
    const { registry } = setup();
    for (let i = 0; i < MAX_PENDING; i++) await registry.request(`u${i}@example.com`, "U", "x");
    await expect(registry.request("one-more@example.com", "U", "x")).rejects.toMatchObject({ status: 429 });
  });

  it("doesn't change anything in memory when the store write fails", async () => {
    const { registry, store } = setup();
    await registry.request("ann@example.com", "Ann", "x");
    store.save = async () => {
      throw new Error("bq down");
    };
    await expect(registry.decide("ann@example.com", "approved", "owner@example.com")).rejects.toThrow("bq down");
    expect(await registry.status("ann@example.com")).toBe("pending");
  });

  it("lists pending first, newest first", async () => {
    let t = Date.parse("2026-12-22T12:00:00Z");
    const registry = new UserRegistry(new MemoryUserStore(), [], () => new Date((t += 1000)));
    await registry.request("a@example.com", "A", "x");
    await registry.request("b@example.com", "B", "x");
    await registry.request("c@example.com", "C", "x");
    await registry.decide("c@example.com", "approved", "owner@example.com");
    expect((await registry.list()).map((u) => u.email)).toEqual(["b@example.com", "a@example.com", "c@example.com"]);
  });
});

describe("Mailer", () => {
  const record: UserRecord = {
    email: "ann@example.com",
    name: "Ann\r\nBcc: evil@example.com",
    reason: "Tracking my portfolio",
    status: "pending",
    requestedAt: "2026-12-22T12:00:00.000Z",
    decidedAt: null,
    decidedBy: null,
  };
  const setup = () => {
    const sent: MailMessage[] = [];
    const logs: Record<string, unknown>[] = [];
    const mailer = new Mailer({ admins: ["owner@example.com"], sender: { send: async (m) => void sent.push(m) }, log: (e) => logs.push(e) });
    return { sent, logs, mailer };
  };

  it("emails the admins about a request, with a link to the admin page", async () => {
    const { mailer, sent, logs } = setup();
    expect(await mailer.accessRequest(record, "https://mw.example")).toBe(true);
    expect(sent[0]!.to).toEqual(["owner@example.com"]);
    expect(sent[0]!.subject).toBe("Market Watch access request: Ann Bcc: evil@example.com");
    expect(sent[0]!.text).toContain("Email:  ann@example.com");
    expect(sent[0]!.text).toContain("Tracking my portfolio");
    expect(sent[0]!.text).toContain("https://mw.example/admin");
    // Logs never contain addresses.
    expect(JSON.stringify(logs)).not.toContain("@");
  });

  it("emails the person the decision", async () => {
    const { mailer, sent } = setup();
    await mailer.decision({ ...record, name: "Ann", status: "approved" }, "https://mw.example");
    await mailer.decision({ ...record, name: "Ann", status: "rejected" }, "https://mw.example");
    expect(sent.map((m) => [m.to[0], m.subject])).toEqual([
      ["ann@example.com", "Your Market Watch access is approved"],
      ["ann@example.com", "Your Market Watch access request"],
    ]);
    expect(sent[0]!.text).toContain("https://mw.example");
  });

  it("skips without SMTP and never throws when sending fails", async () => {
    const logs: Record<string, unknown>[] = [];
    expect(await new Mailer({ admins: ["o@x.com"], sender: null, log: (e) => logs.push(e) }).accessRequest(record, "https://x")).toBe(false);
    expect(logs[0]).toMatchObject({ message: "email skipped" });
    const failing = new Mailer({ admins: ["o@x.com"], sender: { send: vi.fn(async () => { throw new Error("535 auth"); }) }, log: () => {} });
    expect(await failing.accessRequest(record, "https://x")).toBe(false);
  });

  it("oneLine strips line breaks", () => {
    expect(oneLine("a\r\nb\tc", 10)).toBe("a b c");
  });
});

describe("BigQueryUserStore", () => {
  it("upserts by email with typed nullable params, and maps rows back", async () => {
    const bq = { query: vi.fn(async () => [[{ email: "ann@example.com", name: "Ann", reason: "x", status: "pending", requested_at: { value: "2026-12-22T12:00:00.000Z" }, decided_at: null, decided_by: null }]] as [unknown[]]) };
    const store = new BigQueryUserStore(bq, { projectId: "proj", dataset: "market_watch", location: "us-central1" });
    expect(await store.list()).toEqual([
      { email: "ann@example.com", name: "Ann", reason: "x", status: "pending", requestedAt: "2026-12-22T12:00:00.000Z", decidedAt: null, decidedBy: null },
    ]);
    await store.save({ email: "ann@example.com", name: "Ann", reason: "x", status: "approved", requestedAt: "2026-12-22T12:00:00.000Z", decidedAt: "2026-12-22T13:00:00.000Z", decidedBy: "o@x.com" });
    const call = bq.query.mock.calls[1]![0] as unknown as { query: string; params: Record<string, unknown>; types: Record<string, string> };
    expect(call.query).toContain("MERGE `proj.market_watch.users` T");
    expect(call.params).toMatchObject({ email: "ann@example.com", status: "approved", decided_by: "o@x.com" });
    expect(call.types.decided_at).toBe("TIMESTAMP");
  });
});
