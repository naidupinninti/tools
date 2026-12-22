import { describe, expect, it, vi } from "vitest";
import { FailoverProvider } from "../src/providers/failover.js";
import { ProviderError, type MarketDataProvider, type Quote } from "../src/providers/types.js";
import { QuoteService } from "../src/quoteService.js";

const quote = (symbol: string, price: number): Quote => ({
  symbol,
  name: null,
  currency: "USD",
  price,
  change: null,
  changePercent: null,
  dayHigh: null,
  dayLow: null,
  volume: null,
  priceTime: null,
  marketState: "open",
  delayMinutes: 0,
});

function fake(name: string, price: number) {
  let fail: Error | null = null;
  const p = {
    name,
    getQuote: vi.fn(async (symbols: string[]) => {
      if (fail) throw fail;
      return symbols.filter((s) => s !== "ZZZZQ").map((s) => quote(s, price));
    }),
    validateSymbol: vi.fn(async (symbol: string) => {
      if (fail) throw fail;
      return { symbol, valid: true };
    }),
    getHistory: vi.fn(async () => {
      if (fail) throw fail;
      return { bars: [], previousClose: null, currency: "USD" };
    }),
  } satisfies MarketDataProvider;
  return { p, setFail: (e: Error | null) => (fail = e) };
}

const outage = () => new ProviderError("Yahoo 503", true, 503);

describe("FailoverProvider", () => {
  it("uses the primary while it works and never calls the backup", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    const f = new FailoverProvider(y.p, a.p);
    const quotes = await f.getQuote(["AAPL"]);
    expect(quotes).toEqual([{ ...quote("AAPL", 1), source: "yahoo" }]);
    expect(a.p.getQuote).not.toHaveBeenCalled();
  });

  it("answers from the backup when the primary has an outage", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(outage());
    const f = new FailoverProvider(y.p, a.p);
    expect(await f.getQuote(["AAPL"])).toEqual([{ ...quote("AAPL", 2), source: "alpaca" }]);
  });

  it("treats unexpected errors (network) as outages too", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(new TypeError("fetch failed"));
    expect((await new FailoverProvider(y.p, a.p).getQuote(["AAPL"]))[0]!.source).toBe("alpaca");
  });

  it("does not switch for a non-outage error such as an unknown symbol", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(new ProviderError("No data found", false, 404));
    const f = new FailoverProvider(y.p, a.p);
    await expect(f.getHistory("ZZZZQ", { from: new Date(), interval: "1d" })).rejects.toMatchObject({ status: 404 });
    expect(a.p.getHistory).not.toHaveBeenCalled();
  });

  it("reports both errors, as retryable, when the backup fails as well", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(outage());
    a.setFail(new ProviderError("Alpaca rate limit reached", true, 429));
    const err = await new FailoverProvider(y.p, a.p).getQuote(["AAPL"]).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.retryable).toBe(true);
    expect(err.message).toMatch(/Yahoo 503.*backup alpaca also failed: Alpaca rate limit/);
  });

  it("sticks to the backup after 3 outages, then tries the primary again", async () => {
    let now = 0;
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(outage());
    const f = new FailoverProvider(y.p, a.p, { failuresToStick: 3, stickMs: 300_000, now: () => now });
    for (let i = 0; i < 3; i++) await f.getQuote(["AAPL"]);
    expect(y.p.getQuote).toHaveBeenCalledTimes(3);
    expect(f.active).toBe("alpaca");

    y.setFail(null); // Yahoo recovers, but we don't ask it during the hold
    now = 299_000;
    expect((await f.getQuote(["AAPL"]))[0]!.source).toBe("alpaca");
    expect(y.p.getQuote).toHaveBeenCalledTimes(3);

    now = 300_001;
    expect((await f.getQuote(["AAPL"]))[0]!.source).toBe("yahoo");
    expect(f.active).toBe("yahoo");
  });

  it("goes back to the primary during the hold if the backup fails", async () => {
    let now = 0;
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(outage());
    const f = new FailoverProvider(y.p, a.p, { failuresToStick: 1, now: () => now });
    await f.getQuote(["AAPL"]);
    y.setFail(null);
    a.setFail(outage());
    now = 1000;
    expect((await f.getQuote(["AAPL"]))[0]!.source).toBe("yahoo");
  });

  it("tags history with the source that served it", async () => {
    const y = fake("yahoo", 1);
    const a = fake("alpaca", 2);
    y.setFail(outage());
    const r = await new FailoverProvider(y.p, a.p).getHistory("AAPL", { from: new Date(), interval: "1d" });
    expect(r.source).toBe("alpaca");
  });
});

describe("QuoteService with a backup that can't quote every symbol", () => {
  it("keeps the last quote for symbols the backup can't serve instead of calling them not found", async () => {
    let now = 0;
    let yahooDown = false;
    const yahoo: MarketDataProvider = {
      name: "yahoo",
      getQuote: async (s) => {
        if (yahooDown) throw outage();
        return s.map((x) => quote(x, 1));
      },
      validateSymbol: async (symbol) => ({ symbol, valid: true }),
    };
    const alpaca: MarketDataProvider = {
      name: "alpaca",
      getQuote: async () => [],
      getQuoteBatch: async (s) => ({ quotes: s.filter((x) => !x.startsWith("^")).map((x) => quote(x, 2)), unavailable: s.filter((x) => x.startsWith("^")) }),
      validateSymbol: async (symbol) => ({ symbol, valid: true }),
    };
    const svc = new QuoteService(new FailoverProvider(yahoo, alpaca), { cacheTtlMs: 10_000, backoffBaseMs: 1000, backoffMaxMs: 1000, now: () => now });
    await svc.getQuotes(["AAPL", "^GSPC"]);

    yahooDown = true;
    now = 20_000;
    const r = await svc.getQuotes(["AAPL", "^GSPC", "^DJI"]);
    expect(r.quotes.map((q) => [q.symbol, q.price, q.source])).toEqual([
      ["AAPL", 2, "alpaca"],
      ["^GSPC", 1, "yahoo"], // older Yahoo quote kept
    ]);
    expect(r.notFound).toEqual([]);
    expect(r.unavailable).toEqual(["^DJI"]); // never quoted: no data yet, not "invalid"
    expect(r.upstream.ok).toBe(true);
  });
});
