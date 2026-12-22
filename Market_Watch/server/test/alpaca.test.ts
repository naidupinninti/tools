import { describe, expect, it, vi } from "vitest";
import {
  AlpacaProvider,
  cleanName,
  isAlpacaSymbol,
  mapAlpacaQuote,
  mapPhase,
  regularSession,
  toAlpacaSymbol,
} from "../src/providers/alpaca.js";
import { ProviderError } from "../src/providers/types.js";

// Shapes below are trimmed copies of live responses (paper key, 2026-12-22).
const snapAAPL = {
  latestTrade: { c: ["@"], i: 23210, p: 341.92, s: 70, t: "2026-12-21T20:59:59.901315428Z", x: "V", z: "C" },
  dailyBar: { c: 341.92, h: 342.59, l: 336.335, n: 23211, o: 336.47, t: "2026-12-21T05:00:00Z", v: 1444176, vw: 340.77 },
  prevDailyBar: { c: 337.98, h: 338.61, l: 326.41, n: 36012, o: 331.88, t: "2026-12-18T05:00:00Z", v: 1967658, vw: 335.71 },
  minuteBar: { c: 341.92, h: 342.15, l: 341.79, n: 699, o: 342.01, t: "2026-12-21T20:59:00Z", v: 56215, vw: 341.92 },
};
const sipDailyAAPL = [
  { c: 328.73, h: 329.9, l: 324.96, o: 326.05, t: "2026-12-17T05:00:00Z", v: 62720836 },
  { c: 337.76, h: 338.8, l: 326.33, o: 331.72, t: "2026-12-18T05:00:00Z", v: 146214938 },
  { c: 342.01, h: 342.59, l: 336, o: 336.195, t: "2026-12-21T05:00:00Z", v: 39071396 },
];
const daily = (bars: typeof sipDailyAAPL) =>
  bars.map((b) => ({ date: new Date(b.t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));

type Route = (url: URL) => { status?: number; body: unknown } | undefined;

function fakeFetch(route: Route) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const r = route(url) ?? { status: 404, body: { message: "no route" } };
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  });
}

const NOW = new Date("2026-12-21T21:30:00Z"); // 4:30 PM New York, Monday

/** A happy-path Alpaca: snapshots, SIP daily bars, clock, assets. */
function happyRoutes(extra?: Route): Route {
  return (url) => {
    const hit = extra?.(url);
    if (hit) return hit;
    if (url.pathname === "/v2/stocks/snapshots") {
      const syms = url.searchParams.get("symbols")!.split(",");
      const all: Record<string, unknown> = { AAPL: snapAAPL, "BRK.B": { ...snapAAPL, latestTrade: { ...snapAAPL.latestTrade, p: 500 } } };
      return { body: Object.fromEntries(syms.filter((s) => all[s]).map((s) => [s, all[s]])) };
    }
    if (url.pathname === "/v2/stocks/bars" && url.searchParams.get("timeframe") === "1Day") {
      return { body: { bars: { AAPL: sipDailyAAPL }, next_page_token: null } };
    }
    if (url.pathname === "/v3/clock") return { body: { clocks: [{ is_market_day: true, phase: "post" }] } };
    if (url.pathname === "/v2/assets/AAPL") return { body: { symbol: "AAPL", name: "Apple Inc. Common Stock", status: "active", class: "us_equity" } };
    if (url.pathname === "/v2/assets/BRK.B") return { body: { symbol: "BRK.B", name: "BERKSHIRE HATHAWAY Class B", status: "active", class: "us_equity" } };
    if (url.pathname === "/v2/assets/OLDCO") return { body: { symbol: "OLDCO", name: "Old Co", status: "inactive", class: "us_equity" } };
    if (url.pathname.startsWith("/v2/assets/")) return { status: 404, body: { code: 40410000, message: "asset not found" } };
    return undefined;
  };
}

const provider = (route: Route, now = NOW) => {
  const fetch = fakeFetch(route);
  return { p: new AlpacaProvider({ keyId: "k", secretKey: "s", fetch: fetch as unknown as typeof globalThis.fetch, now: () => now }), fetch };
};

describe("Alpaca symbols", () => {
  it("accepts US stock tickers and share classes only", () => {
    for (const s of ["AAPL", "BRK-B", "BRK.B", "F", "GOOGL"]) expect(isAlpacaSymbol(s)).toBe(true);
    for (const s of ["^GSPC", "EURUSD=X", "ES=F", "BTC-USD", "SHOP.TO", "7203.T"]) expect(isAlpacaSymbol(s)).toBe(false);
  });
  it("converts Yahoo's share-class dash to Alpaca's dot", () => {
    expect(toAlpacaSymbol("BRK-B")).toBe("BRK.B");
    expect(toAlpacaSymbol("AAPL")).toBe("AAPL");
  });
});

describe("cleanName", () => {
  it("drops the share type Alpaca appends", () => {
    expect(cleanName("Apple Inc. Common Stock")).toBe("Apple Inc.");
    expect(cleanName("Alphabet Inc. Class A Common Stock")).toBe("Alphabet Inc.");
    expect(cleanName("BERKSHIRE HATHAWAY Class B")).toBe("BERKSHIRE HATHAWAY Class B");
  });
});

describe("mapPhase", () => {
  it("maps the NYSE clock phase to a market state", () => {
    expect(mapPhase({ is_market_day: true, phase: "pre" })).toBe("pre");
    expect(mapPhase({ is_market_day: true, phase: "core" })).toBe("open");
    expect(mapPhase({ is_market_day: true, phase: "post" })).toBe("post");
    expect(mapPhase({ is_market_day: true, phase: "overnight" })).toBe("closed");
    expect(mapPhase({ is_market_day: false, phase: "core" })).toBe("closed");
    expect(mapPhase({ phase: "lunch-ish" })).toBe("unknown");
    expect(mapPhase(null)).toBe("unknown");
  });
});

describe("mapAlpacaQuote", () => {
  it("uses the official (full-market) previous close and full-market volume", () => {
    const q = mapAlpacaQuote("AAPL", snapAAPL, daily(sipDailyAAPL), "post", "Apple Inc. Common Stock")!;
    expect(q.price).toBe(341.92);
    expect(q.change).toBeCloseTo(341.92 - 337.76); // not the IEX prevDailyBar close 337.98
    expect(q.changePercent).toBeCloseTo(((341.92 - 337.76) / 337.76) * 100);
    expect(q.dayHigh).toBe(342.59);
    expect(q.dayLow).toBe(336);
    expect(q.volume).toBe(39071396); // SIP volume, not the IEX 1.4M
    expect(q.priceTime).toBe("2026-12-21T20:59:59.901Z");
    expect(q.marketState).toBe("post");
    expect(q.delayMinutes).toBe(0);
    expect(q.currency).toBe("USD");
  });

  it("falls back to the IEX bars when full-market bars are missing", () => {
    const q = mapAlpacaQuote("AAPL", snapAAPL, null, "open", null)!;
    expect(q.change).toBeCloseTo(341.92 - 337.98);
    expect(q.dayHigh).toBe(342.59);
    expect(q.volume).toBeNull(); // IEX volume would be misleading
  });

  it("compares a pre-market trade with the last session's close", () => {
    const pre = { ...snapAAPL, latestTrade: { ...snapAAPL.latestTrade, p: 345, t: "2026-12-22T12:00:00Z" } };
    const q = mapAlpacaQuote("AAPL", pre, daily(sipDailyAAPL), "pre", null)!;
    expect(q.change).toBeCloseTo(345 - 342.01);
    expect(q.dayHigh).toBeNull(); // no bars for the new day yet
    expect(q.volume).toBeNull();
  });

  it("returns null without a last trade", () => {
    expect(mapAlpacaQuote("AAPL", { dailyBar: snapAAPL.dailyBar }, null, "open", null)).toBeNull();
  });
});

describe("AlpacaProvider.getQuoteBatch", () => {
  it("quotes the whole batch in one snapshot call and sends the key headers", async () => {
    const { p, fetch } = provider(happyRoutes());
    const r = await p.getQuoteBatch(["AAPL", "BRK-B"]);
    expect(r.quotes.map((q) => [q.symbol, q.price])).toEqual([
      ["AAPL", 341.92],
      ["BRK-B", 500],
    ]);
    expect(r.quotes[0]!.name).toBe("Apple Inc.");
    const snapCalls = fetch.mock.calls.filter(([u]) => String(u).includes("/v2/stocks/snapshots"));
    expect(snapCalls).toHaveLength(1);
    expect(new URL(String(snapCalls[0]![0])).searchParams.get("symbols")).toBe("AAPL,BRK.B");
    expect(new URL(String(snapCalls[0]![0])).searchParams.get("feed")).toBe("iex");
    const headers = (snapCalls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers["APCA-API-KEY-ID"]).toBe("k");
    expect(headers["APCA-API-SECRET-KEY"]).toBe("s");
  });

  it("asks for full-market daily bars ending at least 15 minutes ago", async () => {
    const { p, fetch } = provider(happyRoutes());
    await p.getQuoteBatch(["AAPL"]);
    const bars = fetch.mock.calls.map(([u]) => new URL(String(u))).find((u) => u.pathname === "/v2/stocks/bars")!;
    expect(bars.searchParams.get("feed")).toBe("sip");
    expect(NOW.getTime() - new Date(bars.searchParams.get("end")!).getTime()).toBeGreaterThanOrEqual(15 * 60_000);
  });

  it("leaves unknown symbols out and reports non-US symbols as unavailable", async () => {
    const { p } = provider(happyRoutes());
    const r = await p.getQuoteBatch(["AAPL", "ZZZZQ", "^GSPC", "BTC-USD"]);
    expect(r.quotes.map((q) => q.symbol)).toEqual(["AAPL"]);
    expect(r.unavailable).toEqual(["^GSPC", "BTC-USD"]);
  });

  it("drops a symbol Alpaca calls invalid and retries the rest", async () => {
    let calls = 0;
    const { p } = provider(
      happyRoutes((url) => {
        if (url.pathname !== "/v2/stocks/snapshots") return undefined;
        calls++;
        if (url.searchParams.get("symbols")!.includes("QQQQQQ")) return { status: 400, body: { message: "code=400, message=invalid symbol: QQQQQQ" } };
        return undefined;
      }),
    );
    const r = await p.getQuoteBatch(["AAPL", "QQQQQQ"]);
    expect(r.quotes.map((q) => q.symbol)).toEqual(["AAPL"]);
    expect(calls).toBe(2);
  });

  it("still quotes when the clock, names or daily bars fail", async () => {
    const { p } = provider(
      happyRoutes((url) =>
        url.pathname === "/v3/clock" || url.pathname.startsWith("/v2/assets/") || url.pathname === "/v2/stocks/bars"
          ? { status: 500, body: {} }
          : undefined,
      ),
    );
    const [q] = (await p.getQuoteBatch(["AAPL"])).quotes;
    expect(q!.price).toBe(341.92);
    expect(q!.marketState).toBe("unknown");
    expect(q!.name).toBeNull();
    expect(q!.change).toBeCloseTo(341.92 - 337.98); // IEX fallback
  });

  it("caches the clock, names and daily bars between refreshes", async () => {
    const { p, fetch } = provider(happyRoutes());
    await p.getQuoteBatch(["AAPL"]);
    await p.getQuoteBatch(["AAPL"]);
    const paths = fetch.mock.calls.map(([u]) => new URL(String(u)).pathname);
    expect(paths.filter((x) => x === "/v2/stocks/snapshots")).toHaveLength(2);
    expect(paths.filter((x) => x === "/v3/clock")).toHaveLength(1);
    expect(paths.filter((x) => x === "/v2/assets/AAPL")).toHaveLength(1);
    expect(paths.filter((x) => x === "/v2/stocks/bars")).toHaveLength(1);
  });
});

describe("AlpacaProvider errors", () => {
  const failing = (status: number, body: unknown = { message: "x" }) =>
    provider((url) => (url.pathname === "/v2/stocks/snapshots" ? { status, body } : happyRoutes()(url))).p;

  it("treats 429 and 5xx as retryable", async () => {
    for (const status of [429, 500, 503]) {
      const err = await failing(status).getQuote(["AAPL"]).catch((e) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect(err.retryable).toBe(true);
    }
  });

  it("explains a bad key (401, HTML body) without retrying", async () => {
    const err = await failing(401, "<html>401 Authorization Required</html>").getQuote(["AAPL"]).catch((e) => e);
    expect(err.retryable).toBe(false);
    expect(err.message).toMatch(/API key/);
  });

  it("passes on a plan restriction (403) without retrying", async () => {
    const err = await failing(403, { message: "subscription does not permit querying recent SIP data" }).getQuote(["AAPL"]).catch((e) => e);
    expect(err.retryable).toBe(false);
    expect(err.message).toMatch(/subscription/);
  });

  it("treats a network failure as retryable", async () => {
    const p = new AlpacaProvider({
      keyId: "k",
      secretKey: "s",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
      now: () => NOW,
    });
    const err = await p.getQuote(["AAPL"]).catch((e) => e);
    expect(err.retryable).toBe(true);
    expect(err.message).toMatch(/unreachable/);
  });
});

describe("AlpacaProvider.validateSymbol", () => {
  it("accepts an active US stock with its name", async () => {
    expect(await provider(happyRoutes()).p.validateSymbol("BRK-B")).toEqual({ symbol: "BRK-B", valid: true, name: "BERKSHIRE HATHAWAY Class B" });
  });
  it("rejects unknown, delisted and non-US symbols", async () => {
    const { p } = provider(happyRoutes());
    expect(await p.validateSymbol("ZZZZQ")).toMatchObject({ valid: false, reason: "not_found" });
    expect(await p.validateSymbol("OLDCO")).toMatchObject({ valid: false, reason: "not_found" });
    expect(await p.validateSymbol("^GSPC")).toMatchObject({ valid: false, reason: "not_found" });
  });
  it("throws (does not call the symbol invalid) when Alpaca is down", async () => {
    const { p } = provider(() => ({ status: 503, body: {} }));
    await expect(p.validateSymbol("AAPL")).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("AlpacaProvider.getHistory", () => {
  const minute = (iso: string, c: number) => ({ t: iso, o: c, h: c, l: c, c, v: 100 });

  it("keeps regular hours, adds the last 15 minutes from IEX, and sets the previous close", async () => {
    const now = new Date("2026-12-21T20:00:00Z"); // 3:00 PM New York
    const seen: URL[] = [];
    const { p } = provider(
      happyRoutes((url) => {
        if (url.pathname !== "/v2/stocks/bars" || url.searchParams.get("timeframe") !== "1Min") return undefined;
        seen.push(url);
        if (url.searchParams.get("feed") === "sip")
          return {
            body: {
              bars: { AAPL: [minute("2026-12-21T13:00:00Z", 1), minute("2026-12-21T14:30:00Z", 2), minute("2026-12-21T19:40:00Z", 3)] },
              next_page_token: null,
            },
          };
        return { body: { bars: { AAPL: [minute("2026-12-21T19:40:00Z", 99), minute("2026-12-21T19:50:00Z", 4)] }, next_page_token: null } };
      }),
      now,
    );
    const r = await p.getHistory("AAPL", { from: new Date("2026-12-15T00:00:00Z"), interval: "1m" });
    expect(r.bars.map((b) => b.close)).toEqual([2, 3, 4]); // 8:00 AM pre-market dropped; no duplicate 19:40
    expect(r.previousClose).toBe(337.76);
    expect(r.currency).toBe("USD");
    expect(seen.map((u) => u.searchParams.get("feed"))).toEqual(["sip", "iex"]);
    expect(seen[0]!.searchParams.get("adjustment")).toBe("split");
  });

  it("follows page tokens for long ranges", async () => {
    const { p, fetch } = provider(
      happyRoutes((url) => {
        if (url.pathname !== "/v2/stocks/bars" || url.searchParams.get("timeframe") !== "1Week") return undefined;
        return url.searchParams.get("page_token")
          ? { body: { bars: { AAPL: [minute("2026-12-14T05:00:00Z", 2)] }, next_page_token: null } }
          : { body: { bars: { AAPL: [minute("2026-12-07T05:00:00Z", 1)] }, next_page_token: "abc" } };
      }),
    );
    const r = await p.getHistory("AAPL", { from: new Date("2021-01-01T00:00:00Z"), interval: "1wk" });
    expect(r.bars.map((b) => b.close)).toEqual([1, 2]);
    expect(r.previousClose).toBeNull();
    const pages = fetch.mock.calls.map(([u]) => new URL(String(u))).filter((u) => u.searchParams.get("timeframe") === "1Week");
    expect(pages[1]!.searchParams.get("page_token")).toBe("abc");
  });

  it("reports 404 when there is no history", async () => {
    const { p } = provider(happyRoutes((url) => (url.pathname === "/v2/stocks/bars" ? { body: { bars: {}, next_page_token: null } } : undefined)));
    const err = await p.getHistory("ZZZZQ", { from: new Date("2026-01-01"), interval: "1d" }).catch((e) => e);
    expect(err.status).toBe(404);
    expect((await p.getHistory("^GSPC", { from: new Date("2026-01-01"), interval: "1d" }).catch((e) => e)).status).toBe(404);
  });
});

describe("regularSession", () => {
  it("keeps 9:30–15:59 New York bars only", () => {
    const at = (iso: string) => ({ t: new Date(iso), open: 1, high: 1, low: 1, close: 1, volume: 1 });
    const kept = regularSession([at("2026-12-21T14:29:00Z"), at("2026-12-21T14:30:00Z"), at("2026-12-21T20:59:00Z"), at("2026-12-21T21:00:00Z")]);
    expect(kept.map((b) => b.t.toISOString())).toEqual(["2026-12-21T14:30:00.000Z", "2026-12-21T20:59:00.000Z"]);
  });
});
