import { describe, expect, it, vi } from "vitest";
import { mapMarketState, mapYahooQuote, toProviderError, YahooProvider } from "../src/providers/yahoo.js";
import { ProviderError } from "../src/providers/types.js";
import { yahooAAPL, yahooMSFT } from "./fixtures.js";

const fakeClient = (impl: (symbols: string[]) => unknown) => ({
  quote: vi.fn(async (symbols: string[]) => impl(symbols)),
});

describe("mapYahooQuote", () => {
  it("maps a regular-session quote", () => {
    expect(mapYahooQuote(yahooAAPL)).toEqual({
      symbol: "AAPL",
      name: "Apple Inc.",
      currency: "USD",
      price: 200,
      change: 10,
      changePercent: (10 / 190) * 100,
      dayHigh: 201,
      dayLow: 189.5,
      volume: 1_234_567,
      priceTime: "2026-12-18T15:00:00.000Z",
      marketState: "open",
      delayMinutes: 0,
    });
  });

  it("uses the post-market trade when it is newer than the regular close", () => {
    const q = mapYahooQuote({
      ...yahooMSFT,
      marketState: "POST",
      postMarketPrice: 452,
      postMarketTime: new Date("2026-12-18T22:30:00Z"),
    })!;
    expect(q.price).toBe(452);
    expect(q.priceTime).toBe("2026-12-18T22:30:00.000Z");
    expect(q.change).toBeCloseTo(-3);
    expect(q.marketState).toBe("post");
  });

  it("accepts epoch-seconds timestamps", () => {
    const q = mapYahooQuote({ ...yahooAAPL, regularMarketTime: 1_797_606_000 })!;
    expect(q.priceTime).toBe(new Date(1_797_606_000 * 1000).toISOString());
  });

  it("returns null when there is no price (e.g. delisted shell)", () => {
    expect(mapYahooQuote({ symbol: "DEAD", quoteType: "EQUITY" })).toBeNull();
  });

  it("tolerates missing optional fields", () => {
    const q = mapYahooQuote({ symbol: "x", regularMarketPrice: 1 })!;
    expect(q).toMatchObject({ symbol: "X", name: null, change: null, volume: null, marketState: "unknown" });
  });
});

describe("mapMarketState", () => {
  it.each([
    ["REGULAR", "open"],
    ["PRE", "pre"],
    ["PREPRE", "pre"],
    ["POST", "post"],
    ["POSTPOST", "post"],
    ["CLOSED", "closed"],
    ["SOMETHING_NEW", "unknown"],
  ])("%s -> %s", (raw, expected) => expect(mapMarketState(raw)).toBe(expected));
});

describe("YahooProvider", () => {
  it("batches all symbols into one upstream call and drops unknown ones", async () => {
    const client = fakeClient(() => [yahooAAPL, yahooMSFT]);
    const p = new YahooProvider(client);
    const quotes = await p.getQuote(["AAPL", "MSFT", "NOPE"]);
    expect(client.quote).toHaveBeenCalledTimes(1);
    expect(client.quote.mock.calls[0]![0]).toEqual(["AAPL", "MSFT", "NOPE"]);
    expect(quotes.map((q) => q.symbol)).toEqual(["AAPL", "MSFT"]);
  });

  it("validateSymbol: valid, not found, and no price", async () => {
    const client = fakeClient((s) =>
      s[0] === "AAPL" ? [yahooAAPL] : s[0] === "DEAD" ? [{ symbol: "DEAD" }] : [],
    );
    const p = new YahooProvider(client);
    expect(await p.validateSymbol("aapl")).toEqual({ symbol: "AAPL", valid: true, name: "Apple Inc." });
    expect(await p.validateSymbol("NOPE")).toEqual({ symbol: "NOPE", valid: false, reason: "not_found" });
    expect(await p.validateSymbol("DEAD")).toEqual({ symbol: "DEAD", valid: false, reason: "no_price" });
  });

  it("wraps HTTP 429 as a retryable ProviderError", async () => {
    const err = Object.assign(new Error("Too Many Requests"), { name: "HTTPError", code: 429 });
    const p = new YahooProvider(fakeClient(() => Promise.reject(err)));
    await expect(p.getQuote(["AAPL"])).rejects.toMatchObject({ retryable: true, status: 429 });
  });
});

describe("toProviderError", () => {
  it("5xx retryable, 4xx (non-429) not", () => {
    expect(toProviderError({ code: 503, message: "x" }).retryable).toBe(true);
    expect(toProviderError({ code: 404, message: "x" }).retryable).toBe(false);
  });
  it("network TypeError is retryable", () => {
    const e = toProviderError(new TypeError("fetch failed"));
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.retryable).toBe(true);
  });
});
