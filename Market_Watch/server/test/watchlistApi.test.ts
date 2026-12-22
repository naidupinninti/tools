import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp, parseWatchlistBody } from "../src/app.js";
import { QuoteService } from "../src/quoteService.js";
import type { WatchlistEntry, WatchlistStore } from "../src/storage/types.js";

class MemoryStore implements WatchlistStore {
  lists = new Map<string, WatchlistEntry[]>();
  async list(u: string) { return this.lists.get(u) ?? []; }
  async replace(u: string, e: WatchlistEntry[]) { this.lists.set(u, e); }
  async listAll() { return [...this.lists].flatMap(([userId, l]) => l.map((e) => ({ userId, symbol: e.symbol }))); }
}

const service = new QuoteService(
  { name: "fake", getQuote: async () => [], validateSymbol: async (s) => ({ symbol: s, valid: false }) },
  { cacheTtlMs: 1, backoffBaseMs: 1, backoffMaxMs: 1 },
);

async function listen(store?: WatchlistStore) {
  const server = createApp({ service, providerName: "fake", maxSymbols: 3, watchlistStore: store }).listen(0);
  await new Promise((r) => server.once("listening", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("watchlist sync API", () => {
  const store = new MemoryStore();
  let on: { server: Server; base: string };
  let off: { server: Server; base: string };
  beforeAll(async () => {
    on = await listen(store);
    off = await listen();
  });
  afterAll(() => {
    on.server.close();
    off.server.close();
  });

  const put = (base: string, body: unknown) =>
    fetch(`${base}/api/watchlist`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("round-trips the ordered list", async () => {
    expect((await put(on.base, { items: [{ symbol: "msft", name: "Microsoft" }, { symbol: "AAPL" }] })).status).toBe(200);
    const body = await (await fetch(`${on.base}/api/watchlist`)).json();
    expect(body).toEqual({ enabled: true, items: [{ symbol: "MSFT", name: "Microsoft" }, { symbol: "AAPL", name: null }] });
    // Without sign-in, everything belongs to the one local user.
    expect([...store.lists.keys()]).toEqual(["local"]);
  });

  it("rejects malformed bodies and bad symbols", async () => {
    expect((await put(on.base, { nope: 1 })).status).toBe(400);
    expect((await put(on.base, { items: [{ symbol: "BAD SYMBOL" }] })).status).toBe(400);
    expect((await put(on.base, { items: [{ symbol: "A" }, { symbol: "B" }, { symbol: "C" }, { symbol: "D" }] })).status).toBe(400);
  });

  it("reports disabled when no store is configured", async () => {
    expect(await (await fetch(`${off.base}/api/watchlist`)).json()).toEqual({ enabled: false, items: [] });
    expect((await put(off.base, { items: [] })).status).toBe(404);
  });

  it("parseWatchlistBody de-duplicates", () => {
    expect(parseWatchlistBody({ items: [{ symbol: "A" }, { symbol: "a" }] }, 5)).toEqual([{ symbol: "A", name: null }]);
  });
});

describe("POST /internal/record", () => {
  it("is only mounted when a recorder is configured and returns its result", async () => {
    const withRec = createApp({ service, providerName: "fake", maxSymbols: 3, recorder: async () => ({ status: "busy" }) }).listen(0);
    const without = createApp({ service, providerName: "fake", maxSymbols: 3 }).listen(0);
    await Promise.all([withRec, without].map((s) => new Promise((r) => s.once("listening", r))));
    const url = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}/internal/record`;
    const ok = await fetch(url(withRec), { method: "POST" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "busy" });
    expect((await fetch(url(without), { method: "POST" })).status).toBe(404);
    withRec.close();
    without.close();
  });
});
