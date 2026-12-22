import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { QuoteService } from "../src/quoteService.js";
import { HistoryService } from "../src/history/historyService.js";
import { ProviderError, type MarketDataProvider } from "../src/providers/types.js";

const provider: MarketDataProvider = {
  name: "fake",
  getQuote: async () => [],
  validateSymbol: async (s) => ({ symbol: s, valid: true }),
  getHistory: async (symbol) => {
    if (symbol === "NOPE") throw new ProviderError("No data found", false, 404);
    if (symbol === "BUSY") throw new ProviderError("Yahoo HTTP 429", true, 429);
    return { bars: [{ t: new Date("2026-12-18T14:30:00Z"), open: 1, high: 2, low: 1, close: 2, volume: 1 }], previousClose: 1, currency: "USD" };
  },
};

describe("GET /api/history", () => {
  let server: Server;
  let base = "";
  beforeAll(async () => {
    const service = new QuoteService(provider, { cacheTtlMs: 1, backoffBaseMs: 1, backoffMaxMs: 1 });
    const history = new HistoryService({ provider, now: () => new Date("2026-12-21T20:00:00Z") });
    server = createApp({ service, providerName: "fake", maxSymbols: 5, history }).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it("returns history for a valid symbol and range", async () => {
    const res = await fetch(`${base}/api/history?symbol=aapl&range=1y`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ symbol: "AAPL", range: "1Y", source: "online" });
    expect(body.points).toHaveLength(1);
  });

  it("validates symbol and range", async () => {
    expect((await fetch(`${base}/api/history?symbol=BAD!X&range=1D`)).status).toBe(400);
    expect((await fetch(`${base}/api/history?symbol=AAPL&range=2W`)).status).toBe(400);
  });

  it("maps unknown symbols to 404 and upstream trouble to 503", async () => {
    expect((await fetch(`${base}/api/history?symbol=NOPE&range=1Y`)).status).toBe(404);
    expect((await fetch(`${base}/api/history?symbol=BUSY&range=1Y`)).status).toBe(503);
  });
});
