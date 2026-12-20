import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuoteService } from "../src/quoteService.js";
import { ProviderError, type MarketDataProvider, type Quote } from "../src/providers/types.js";

const q = (symbol: string, price = 100): Quote => ({
  symbol, name: symbol, currency: "USD", price, change: 0, changePercent: 0,
  dayHigh: null, dayLow: null, volume: null, priceTime: null, marketState: "open", delayMinutes: 0,
});

let now = 0;
let getQuote: ReturnType<typeof vi.fn>;
let service: QuoteService;

beforeEach(() => {
  now = 1_000_000;
  getQuote = vi.fn(async (symbols: string[]) => symbols.filter((s) => s !== "BAD").map((s) => q(s)));
  const provider: MarketDataProvider = { name: "fake", getQuote, validateSymbol: vi.fn() };
  service = new QuoteService(provider, { cacheTtlMs: 10_000, backoffBaseMs: 2_000, backoffMaxMs: 60_000, now: () => now });
});

describe("QuoteService caching & batching", () => {
  it("fetches all symbols in a single upstream call", async () => {
    const r = await service.getQuotes(["AAPL", "MSFT", "BAD"]);
    expect(getQuote).toHaveBeenCalledTimes(1);
    expect(r.quotes.map((x) => x.symbol)).toEqual(["AAPL", "MSFT"]);
    expect(r.notFound).toEqual(["BAD"]);
    expect(r.upstream.ok).toBe(true);
  });

  it("serves from cache within the TTL and refetches after it", async () => {
    await service.getQuotes(["AAPL"]);
    now += 9_999;
    await service.getQuotes(["AAPL"]);
    expect(getQuote).toHaveBeenCalledTimes(1);
    now += 1;
    await service.getQuotes(["AAPL"]);
    expect(getQuote).toHaveBeenCalledTimes(2);
  });

  it("only asks upstream for symbols that are missing or expired", async () => {
    await service.getQuotes(["AAPL"]);
    await service.getQuotes(["AAPL", "MSFT"]);
    expect(getQuote).toHaveBeenLastCalledWith(["MSFT"]);
  });

  it("collapses concurrent requests into one upstream call", async () => {
    await Promise.all([service.getQuotes(["AAPL"]), service.getQuotes(["AAPL"])]);
    expect(getQuote).toHaveBeenCalledTimes(1);
  });
});

describe("QuoteService backoff", () => {
  it("backs off exponentially on 429 and serves stale data meanwhile", async () => {
    await service.getQuotes(["AAPL"]); // warm cache at t0
    getQuote.mockRejectedValue(new ProviderError("429", true, 429));

    now += 10_000;
    let r = await service.getQuotes(["AAPL"]);
    expect(getQuote).toHaveBeenCalledTimes(2);
    expect(r.upstream).toMatchObject({ ok: false, retryInMs: 2_000 });
    expect(r.quotes).toHaveLength(1); // stale but still served
    expect(r.asOf).toBe(new Date(1_000_000).toISOString());

    now += 1_000; // inside the 2s window: no upstream call
    await service.getQuotes(["AAPL"]);
    expect(getQuote).toHaveBeenCalledTimes(2);

    now += 1_000; // window over: retry, fail again -> 4s
    r = await service.getQuotes(["AAPL"]);
    expect(getQuote).toHaveBeenCalledTimes(3);
    expect(r.upstream.retryInMs).toBe(4_000);
  });

  it("caps the delay at backoffMaxMs", () => {
    expect(service.backoffDelay(1)).toBe(2_000);
    expect(service.backoffDelay(3)).toBe(8_000);
    expect(service.backoffDelay(20)).toBe(60_000);
  });

  it("recovers and clears the error after a success", async () => {
    getQuote.mockRejectedValueOnce(new ProviderError("down", true, 503));
    let r = await service.getQuotes(["AAPL"]);
    expect(r.unavailable).toEqual(["AAPL"]);
    now += 2_000;
    r = await service.getQuotes(["AAPL"]);
    expect(r.upstream).toEqual({ ok: true, error: null, retryInMs: 0 });
    expect(r.quotes).toHaveLength(1);
  });
});

describe("QuoteService.validateSymbols", () => {
  it("classifies valid, unknown and malformed symbols with one upstream call", async () => {
    const r = await service.validateSymbols(["AAPL", "BAD", "NOT A TICKER!"]);
    expect(r).toEqual([
      { symbol: "AAPL", valid: true, name: "AAPL" },
      { symbol: "BAD", valid: false, reason: "not_found" },
      { symbol: "NOT A TICKER!", valid: false, reason: "bad_format" },
    ]);
    expect(getQuote).toHaveBeenCalledTimes(1);
  });

  it("throws instead of calling symbols invalid when the provider is down", async () => {
    getQuote.mockRejectedValue(new ProviderError("down", true, 503));
    await expect(service.validateSymbols(["AAPL"])).rejects.toBeInstanceOf(ProviderError);
  });
});
