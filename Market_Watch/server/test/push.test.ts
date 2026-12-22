import { describe, expect, it, vi } from "vitest";
import { accessRequestPayload, parseSubscription, PushService, type StoredSubscription, type SubscriptionStore } from "../src/push/pushService.js";
import type { AlertEvent } from "../src/alerts/types.js";

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const sub = (n: number) => ({ endpoint: `https://web.push.apple.com/device${n}`, keys: KEYS });
const U = "ann@example.com";
const V = "bob@example.com";
const vapid = { publicKey: "pub", privateKey: "priv", subject: "https://example.run.app" };

class MemorySubs implements SubscriptionStore {
  subs = new Map<string, StoredSubscription>();
  async list() { return [...this.subs.values()]; }
  async save(s: StoredSubscription) { this.subs.set(s.endpoint, s); }
  async delete(e: string) { this.subs.delete(e); }
}

describe("accessRequestPayload", () => {
  it("opens the admin page, with the name and a short reason on one line", () => {
    const p = accessRequestPayload({ name: "Ann\nLee", reason: "x".repeat(300) });
    expect(p).toMatchObject({ title: "Market Watch access request", tag: "access-request", url: "/admin" });
    expect(p.body.startsWith("Ann Lee asked for access: xxx")).toBe(true);
    expect(p.body.length).toBeLessThan(220);
    expect(p.body.endsWith("…")).toBe(true);
  });
});

describe("parseSubscription", () => {
  it("accepts a browser PushSubscription JSON", () => {
    expect(parseSubscription({ ...sub(1), expirationTime: null })).toEqual(sub(1));
  });
  it.each([
    [null, "URL"],
    [{ endpoint: "http://insecure.example/x", keys: KEYS }, "https"],
    [{ endpoint: "https://x.example/y", keys: { p256dh: "a", auth: "b" } }, "keys"],
    [{ endpoint: "https://x.example/y" }, "keys"],
    [{ endpoint: `https://x.example/${"a".repeat(1001)}`, keys: KEYS }, "https"],
  ])("rejects %j", (raw, msg) => {
    expect(() => parseSubscription(raw)).toThrow(msg);
  });
});

describe("PushService", () => {
  const event: AlertEvent = { id: "e1", symbol: "AAPL", side: "long", kind: "stop", level: 90, price: 89.5, at: "2026-12-21T15:31:00Z", origin: "server" };

  it("sends a visible alert to every device with VAPID, TTL and high urgency", async () => {
    const store = new MemorySubs();
    const sender = vi.fn(async () => ({ statusCode: 201 }));
    const push = new PushService(store, vapid, sender, () => {});
    await push.subscribe(U, sub(1), "iPhone");
    await push.subscribe(U, sub(2), null);
    const r = await push.send({ title: "t", body: "b", tag: "x", url: "/" }, { userId: U });
    expect(r).toEqual({ sent: 2, removed: 0, failed: 0 });
    const [s, payload, opts] = sender.mock.calls[0]! as unknown as [unknown, string, Record<string, unknown>];
    expect(s).toEqual(sub(1));
    expect(JSON.parse(payload)).toEqual({ title: "t", body: "b", tag: "x", url: "/" });
    expect(opts).toEqual({ vapidDetails: vapid, TTL: 3600, urgency: "high" });
  });

  it("notify() uses the alert wording", async () => {
    const store = new MemorySubs();
    const sender = vi.fn(async () => ({ statusCode: 201 }));
    const push = new PushService(store, vapid, sender, () => {});
    await push.subscribe(U, sub(1), null);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await push.notify(U, event);
    const payload = JSON.parse((sender.mock.calls[0] as unknown as [unknown, string])[1]);
    expect(payload).toMatchObject({ title: "AAPL STOP hit", tag: "e1" });
    expect(payload.body).toContain("LONG STOP 90.00 · price 89.50");
  });

  it("drops devices the push service says are gone (404/410), keeps others on errors", async () => {
    const store = new MemorySubs();
    const sender = vi.fn(async (s: { endpoint: string }) => {
      if (s.endpoint.endsWith("1")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      if (s.endpoint.endsWith("2")) throw Object.assign(new Error("server"), { statusCode: 500 });
      return { statusCode: 201 };
    });
    const push = new PushService(store, vapid, sender as never, () => {});
    for (const n of [1, 2, 3]) await push.subscribe(U, sub(n), null);
    expect(await push.send({ title: "t", body: "b", tag: "x", url: "/" }, { userId: U })).toEqual({ sent: 1, removed: 1, failed: 1 });
    expect([...store.subs.keys()]).toEqual([sub(2).endpoint, sub(3).endpoint]);
    expect(await push.isSubscribed(U, sub(1).endpoint)).toBe(false);
  });

  it("sends a test only to the given device; unsubscribe removes it", async () => {
    const store = new MemorySubs();
    const sender = vi.fn(async () => ({ statusCode: 201 }));
    const push = new PushService(store, vapid, sender, () => {});
    await push.subscribe(U, sub(1), null);
    await push.subscribe(U, sub(2), null);
    expect(await push.send({ title: "t", body: "b", tag: "x", url: "/" }, { userId: U, endpoint: sub(2).endpoint })).toMatchObject({ sent: 1 });
    await push.unsubscribe(U, sub(2).endpoint);
    expect(store.subs.has(sub(2).endpoint)).toBe(false);
  });

  it("sends only to the alert owner's devices", async () => {
    const store = new MemorySubs();
    const sender = vi.fn(async () => ({ statusCode: 201 }));
    const push = new PushService(store, vapid, sender, () => {});
    await push.subscribe(U, sub(1), null);
    await push.subscribe(V, sub(2), null);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await push.notify(V, event);
    expect(sender).toHaveBeenCalledTimes(1);
    expect((sender.mock.calls[0] as unknown as [{ endpoint: string }])[0].endpoint).toBe(sub(2).endpoint);
  });

  it("a device moves to whoever turns alerts on with it; others can't see or remove it", async () => {
    const store = new MemorySubs();
    const push = new PushService(store, vapid, vi.fn(async () => ({ statusCode: 201 })), () => {});
    await push.subscribe(U, sub(1), null);
    expect(await push.isSubscribed(V, sub(1).endpoint)).toBe(false);
    await push.unsubscribe(V, sub(1).endpoint); // not Bob's: ignored
    expect(store.subs.get(sub(1).endpoint)?.userId).toBe(U);
    await push.subscribe(V, sub(1), null); // Bob signs in on Ann's old device
    expect(store.subs.get(sub(1).endpoint)?.userId).toBe(V);
    expect(await push.isSubscribed(U, sub(1).endpoint)).toBe(false);
  });
});
