import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { QuoteService } from "../src/quoteService.js";
import { YahooProvider } from "../src/providers/yahoo.js";
import { yahooAAPL, yahooMSFT } from "./fixtures.js";

// End-to-end through Express with the real Yahoo adapter and a mocked client:
// success criterion "AAPL, MSFT + an invalid symbol -> 2 rows and 1 error".
const client = {
  quote: async (symbols: string[]) =>
    [yahooAAPL, yahooMSFT].filter((q) => symbols.includes(q.symbol)),
};
const service = new QuoteService(new YahooProvider(client), {
  cacheTtlMs: 10_000, backoffBaseMs: 1_000, backoffMaxMs: 10_000,
});
let server: Server;
let base = "";

beforeAll(async () => {
  server = createApp({ service, providerName: "yahoo", maxSymbols: 5 }).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("HTTP API", () => {
  it("GET /api/validate -> 2 valid, 1 invalid", async () => {
    const res = await fetch(`${base}/api/validate?symbols=aapl,msft,zzzzinvalid`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results).toEqual([
      { symbol: "AAPL", valid: true, name: "Apple Inc." },
      { symbol: "MSFT", valid: true, name: "Microsoft Corporation" },
      { symbol: "ZZZZINVALID", valid: false, reason: "not_found" },
    ]);
  });

  it("GET /api/quotes returns normalized quotes and freshness info", async () => {
    const body = await (await fetch(`${base}/api/quotes?symbols=AAPL,MSFT`)).json();
    expect(body.quotes.map((q: { symbol: string }) => q.symbol)).toEqual(["AAPL", "MSFT"]);
    expect(body.upstream.ok).toBe(true);
    expect(typeof body.asOf).toBe("string");
  });

  it("rejects missing or too many symbols", async () => {
    expect((await fetch(`${base}/api/quotes`)).status).toBe(400);
    expect((await fetch(`${base}/api/quotes?symbols=A,B,C,D,E,F`)).status).toBe(400);
  });
});
