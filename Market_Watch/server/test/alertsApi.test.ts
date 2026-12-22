import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { QuoteService } from "../src/quoteService.js";
import { AlertService } from "../src/alerts/alertService.js";
import { PushService, type StoredSubscription } from "../src/push/pushService.js";
import type { AlertEvent, AlertItem, AlertStore, Owned } from "../src/alerts/types.js";
import type { WatchlistEntry } from "../src/storage/types.js";

class MemoryAlertStore implements AlertStore {
  items: Owned<AlertItem>[] = [];
  events: Owned<AlertEvent>[] = [];
  async loadAlerts() { return this.items; }
  async saveAlert() {}
  async deleteAlerts() {}
  async appendEvent() {}
  async recentEvents() { return this.events; }
  async clearEvents() {}
}

const service = new QuoteService(
  { name: "fake", getQuote: async () => [], validateSymbol: async (s) => ({ symbol: s, valid: false }) },
  { cacheTtlMs: 1, backoffBaseMs: 1, backoffMaxMs: 1 },
);
const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u", auth: "tBHItJI5svbpez7KI4CCXg" };
const ENDPOINT = "https://web.push.apple.com/abc";

async function listen(opts: Partial<Parameters<typeof createApp>[0]>) {
  const server = createApp({ service, providerName: "fake", maxSymbols: 5, ...opts }).listen(0);
  await new Promise((r) => server.once("listening", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const send = (base: string, method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

describe("alerts + push API", () => {
  const sender = vi.fn(async () => ({ statusCode: 201 }));
  const subs = new Map<string, StoredSubscription>();
  const push = new PushService(
    { list: async () => [...subs.values()], save: async (s) => void subs.set(s.endpoint, s), delete: async (e) => void subs.delete(e) },
    { publicKey: "PUBKEY", privateKey: "priv", subject: "https://example.run.app" },
    sender,
    () => {},
  );
  const alerts = new AlertService({ store: new MemoryAlertStore(), notifier: push, log: () => {} });
  let watch: WatchlistEntry[] = [];
  let on: { server: Server; base: string };
  let off: { server: Server; base: string };
  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    on = await listen({ alerts, push, watchlistStore: { list: async () => watch, replace: async (_u, e) => void (watch = e), listAll: async () => [] } });
    off = await listen({});
  });
  afterAll(() => {
    on.server.close();
    off.server.close();
  });

  it("reports disabled when the server has no cloud alerts or push", async () => {
    expect(await (await fetch(`${off.base}/api/alerts`)).json()).toEqual({ enabled: false, items: [], events: [] });
    expect(await (await fetch(`${off.base}/api/push/key`)).json()).toEqual({ enabled: false, publicKey: null });
    expect((await send(off.base, "PUT", "/api/alerts/AAPL", { side: "long", stop: 1, target: null })).status).toBe(404);
    expect((await send(off.base, "POST", "/api/push/subscribe", {})).status).toBe(404);
  });

  it("validates alert input", async () => {
    expect((await send(on.base, "PUT", "/api/alerts/AAPL", { side: "sideways", stop: 1 })).status).toBe(400);
    expect((await send(on.base, "PUT", "/api/alerts/AAPL", { side: "long", stop: -5 })).status).toBe(400);
    expect((await send(on.base, "PUT", "/api/alerts/AAPL", { side: "long", stop: "10" })).status).toBe(400);
    expect((await send(on.base, "PUT", "/api/alerts/$$$", { side: "long", stop: 10 })).status).toBe(400);
    expect((await send(on.base, "POST", "/api/alerts/fire", { symbol: "AAPL", kind: "stop" })).status).toBe(400);
    expect((await send(on.base, "POST", "/api/alerts/AAPL/state", { kind: "stop", state: "triggered" })).status).toBe(400);
    expect((await send(on.base, "POST", "/api/alerts/import", { items: [{ symbol: "AAPL", side: "long", stop: { value: 1, state: "bogus" } }] })).status).toBe(400);
  });

  it("set → fire once (browser) → second fire refused → re-arm", async () => {
    const put = await send(on.base, "PUT", "/api/alerts/aapl", { side: "long", stop: 90, target: 110 });
    expect(put.status).toBe(200);
    expect((await put.json()).item).toMatchObject({ symbol: "AAPL", stop: { value: 90, state: "armed" } });

    const fire = () => send(on.base, "POST", "/api/alerts/fire", { symbol: "AAPL", kind: "target", level: 110, price: 111 });
    const first = await (await fire()).json();
    expect(first).toMatchObject({ fired: true, event: { symbol: "AAPL", kind: "target", origin: "browser" } });
    expect(await (await fire()).json()).toEqual({ fired: false });

    const list = await (await fetch(`${on.base}/api/alerts`)).json();
    expect(list.enabled).toBe(true);
    expect(list.items[0].target.state).toBe("triggered");
    expect(list.events).toHaveLength(1);

    expect((await send(on.base, "POST", "/api/alerts/AAPL/state", { kind: "target", state: "armed" })).status).toBe(200);
    expect((await send(on.base, "POST", "/api/alerts/MSFT/state", { kind: "target", state: "armed" })).status).toBe(404);
  });

  it("removing a ticker from the watchlist removes its alerts", async () => {
    await send(on.base, "PUT", "/api/alerts/MSFT", { side: "short", stop: 500, target: null });
    await send(on.base, "PUT", "/api/watchlist", { items: [{ symbol: "AAPL" }] });
    const list = await (await fetch(`${on.base}/api/alerts`)).json();
    expect(list.items.map((i: AlertItem) => i.symbol)).toEqual(["AAPL"]);
  });

  it("clears the history", async () => {
    expect((await send(on.base, "DELETE", "/api/alerts/events")).status).toBe(200);
    expect((await (await fetch(`${on.base}/api/alerts`)).json()).events).toEqual([]);
  });

  it("push: key, subscribe, status, test, unsubscribe", async () => {
    expect(await (await fetch(`${on.base}/api/push/key`)).json()).toEqual({ enabled: true, publicKey: "PUBKEY" });
    expect((await send(on.base, "POST", "/api/push/subscribe", { subscription: { endpoint: "nope", keys: KEYS } })).status).toBe(400);
    expect((await send(on.base, "POST", "/api/push/test", { endpoint: ENDPOINT })).status).toBe(404);

    expect((await send(on.base, "POST", "/api/push/subscribe", { subscription: { endpoint: ENDPOINT, keys: KEYS } })).status).toBe(200);
    expect(await (await send(on.base, "POST", "/api/push/status", { endpoint: ENDPOINT })).json()).toEqual({ subscribed: true });
    sender.mockClear();
    expect(await (await send(on.base, "POST", "/api/push/test", { endpoint: ENDPOINT })).json()).toEqual({ sent: 1, removed: 0, failed: 0 });
    expect(sender).toHaveBeenCalledTimes(1);

    expect((await send(on.base, "POST", "/api/push/unsubscribe", { endpoint: ENDPOINT })).status).toBe(200);
    expect(await (await send(on.base, "POST", "/api/push/status", { endpoint: ENDPOINT })).json()).toEqual({ subscribed: false });
  });

  it("a fired alert is pushed to subscribed devices", async () => {
    await send(on.base, "POST", "/api/push/subscribe", { subscription: { endpoint: ENDPOINT, keys: KEYS } });
    await send(on.base, "PUT", "/api/alerts/AAPL", { side: "long", stop: 90, target: null });
    sender.mockClear();
    await send(on.base, "POST", "/api/alerts/fire", { symbol: "AAPL", kind: "stop", level: 90, price: 89 });
    await vi.waitFor(() => expect(sender).toHaveBeenCalledTimes(1));
    expect(JSON.parse((sender.mock.calls[0] as unknown as [unknown, string])[1]).title).toBe("AAPL STOP hit");
  });
});
