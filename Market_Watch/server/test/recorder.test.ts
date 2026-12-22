import { describe, expect, it, vi } from "vitest";
import { createGuardedRecorder, floorToMinute, recordedSymbols, recordOnce } from "../src/recorder.js";
import { ProviderError, type Quote } from "../src/providers/types.js";
import type { TickRow } from "../src/storage/types.js";

const q = (symbol: string, marketState: Quote["marketState"] = "open", price = 100): Quote => ({
  symbol, name: symbol, currency: "USD", price, change: 1, changePercent: 1, dayHigh: 101, dayLow: 99,
  volume: 1000, priceTime: "2026-12-21T15:30:12Z", marketState, delayMinutes: 0,
});

function setup(symbols: string[], quotes: Quote[] | (() => Promise<Quote[]>)) {
  const upserts: { minute: Date; rows: TickRow[] }[] = [];
  const getQuote = vi.fn(typeof quotes === "function" ? quotes : async () => quotes);
  const deps = {
    symbols: async () => symbols,
    provider: { name: "fake", getQuote, validateSymbol: vi.fn() },
    ticks: { upsert: vi.fn(async (minute: Date, rows: TickRow[]) => void upserts.push({ minute, rows })) },
    now: () => new Date("2026-12-21T15:30:42.123Z"),
    sleep: vi.fn(async () => {}),
  };
  return { deps, upserts, getQuote };
}

describe("floorToMinute", () => {
  it("truncates to the start of the UTC minute", () => {
    expect(floorToMinute(new Date("2026-12-21T15:30:59.999Z")).toISOString()).toBe("2026-12-21T15:30:00.000Z");
  });
});

describe("recordOnce", () => {
  it("writes one row per open ticker for the current minute, in one batch", async () => {
    const { deps, upserts, getQuote } = setup(["AAPL", "MSFT", "GONE"], [q("AAPL"), q("MSFT")]);
    const r = await recordOnce(deps);
    expect(getQuote).toHaveBeenCalledTimes(1);
    expect(getQuote).toHaveBeenCalledWith(["AAPL", "MSFT", "GONE"]);
    expect(r).toEqual({ status: "recorded", minute: "2026-12-21T15:30:00.000Z", recorded: ["AAPL", "MSFT"], skipped: [], missing: ["GONE"] });
    expect(upserts).toHaveLength(1);
    expect(upserts[0]!.rows.map((x) => x.symbol)).toEqual(["AAPL", "MSFT"]);
    expect(upserts[0]!.rows[0]).toMatchObject({
      minute_ts: new Date("2026-12-21T15:30:00Z"), price: 100, change_pct: 1, market_state: "open",
      price_time: new Date("2026-12-21T15:30:12Z"),
    });
  });

  it("skips tickers outside the regular session (holiday / pre / post)", async () => {
    const { deps, upserts } = setup(["AAPL", "SHOP.TO"], [q("AAPL"), q("SHOP.TO", "closed")]);
    const r = await recordOnce(deps);
    expect(r).toMatchObject({ recorded: ["AAPL"], skipped: ["SHOP.TO"] });
    expect(upserts[0]!.rows).toHaveLength(1);
  });

  it("writes nothing when every market is closed", async () => {
    const { deps, upserts } = setup(["AAPL"], [q("AAPL", "post")]);
    expect(await recordOnce(deps)).toEqual({ status: "market_closed", symbols: 1 });
    expect(upserts).toHaveLength(0);
  });

  it("does nothing for an empty watchlist", async () => {
    const { deps, getQuote } = setup([], []);
    expect(await recordOnce(deps)).toEqual({ status: "empty_watchlist" });
    expect(getQuote).not.toHaveBeenCalled();
  });

  it("retries retryable provider errors with backoff, keeping the same minute", async () => {
    let calls = 0;
    const { deps, upserts } = setup(["AAPL"], async () => {
      if (++calls < 3) throw new ProviderError("429", true, 429);
      return [q("AAPL")];
    });
    await recordOnce(deps);
    expect(deps.sleep).toHaveBeenCalledTimes(2);
    expect(deps.sleep).toHaveBeenNthCalledWith(1, 2000);
    expect(deps.sleep).toHaveBeenNthCalledWith(2, 4000);
    expect(upserts[0]!.minute.toISOString()).toBe("2026-12-21T15:30:00.000Z");
  });

  it("gives up after the retry budget and rethrows", async () => {
    const { deps, upserts } = setup(["AAPL"], async () => { throw new ProviderError("down", true, 503); });
    await expect(recordOnce(deps)).rejects.toThrow("down");
    expect(upserts).toHaveLength(0);
  });

  it("does not retry non-retryable errors", async () => {
    const { deps } = setup(["AAPL"], async () => { throw new ProviderError("bad", false, 400); });
    await expect(recordOnce(deps)).rejects.toThrow("bad");
    expect(deps.sleep).not.toHaveBeenCalled();
  });
});

describe("createGuardedRecorder", () => {
  it("records each minute at most once and refuses overlapping runs", async () => {
    let t = new Date("2026-12-21T15:30:05Z");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { deps, upserts } = setup(["AAPL"], async () => {
      await gate;
      return [q("AAPL")];
    });
    const record = createGuardedRecorder({ ...deps, now: () => t });

    const first = record();
    expect(await record()).toEqual({ status: "busy" }); // overlapping call
    release();
    expect(await first).toMatchObject({ status: "recorded", minute: "2026-12-21T15:30:00.000Z" });

    t = new Date("2026-12-21T15:30:40Z"); // scheduler retry in the same minute
    expect(await record()).toEqual({ status: "already_recorded", minute: "2026-12-21T15:30:00.000Z" });

    t = new Date("2026-12-21T15:31:02Z");
    expect(await record()).toMatchObject({ status: "recorded", minute: "2026-12-21T15:31:00.000Z" });
    expect(upserts.map((u) => u.minute.toISOString())).toEqual(["2026-12-21T15:30:00.000Z", "2026-12-21T15:31:00.000Z"]);
  });

  it("keeps the starting minute even if the run crosses into the next minute", async () => {
    let t = new Date("2026-12-21T15:30:59Z");
    const { deps, upserts } = setup(["AAPL"], async () => {
      t = new Date("2026-12-21T15:31:03Z");
      return [q("AAPL")];
    });
    await createGuardedRecorder({ ...deps, now: () => t })();
    expect(upserts[0]!.minute.toISOString()).toBe("2026-12-21T15:30:00.000Z");
    expect(upserts[0]!.rows[0]!.recorded_at.toISOString()).toBe("2026-12-21T15:31:03.000Z");
  });
});

describe("recordOnce: server-side alert hook", () => {
  it("passes only regular-session quotes to the alert check and reports how many fired", async () => {
    const { deps, upserts } = setup(["AAPL", "MSFT"], [q("AAPL", "open", 150), q("MSFT", "post", 400)]);
    const onOpenQuotes = vi.fn(async (quotes: Quote[]) => quotes.length);
    const r = await recordOnce({ ...deps, onOpenQuotes });
    expect(onOpenQuotes.mock.calls[0]![0].map((x) => x.symbol)).toEqual(["AAPL"]);
    expect(r).toMatchObject({ status: "recorded", recorded: ["AAPL"], alertsFired: 1 });
    expect(upserts).toHaveLength(1);
  });

  it("isn't called when the market is closed", async () => {
    const { deps } = setup(["AAPL"], [q("AAPL", "closed")]);
    const onOpenQuotes = vi.fn(async () => 0);
    expect((await recordOnce({ ...deps, onOpenQuotes })).status).toBe("market_closed");
    expect(onOpenQuotes).not.toHaveBeenCalled();
  });

  it("still records when the alert check fails", async () => {
    const { deps, upserts } = setup(["AAPL"], [q("AAPL")]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await recordOnce({ ...deps, onOpenQuotes: async () => { throw new Error("boom"); } });
    expect(r).toMatchObject({ status: "recorded", alertsFired: 0 });
    expect(upserts).toHaveLength(1);
  });
});

describe("recordedSymbols", () => {
  const rows = [
    { userId: "ann@example.com", symbol: "MSFT" },
    { userId: "ann@example.com", symbol: "AAPL" },
    { userId: "bob@example.com", symbol: "AAPL" },
    { userId: "bob@example.com", symbol: "TSLA" },
    { userId: "eve@example.com", symbol: "GME" },
  ];

  it("records the union of allowed users' tickers, once each, sorted", () => {
    expect(recordedSymbols(rows, (u) => u !== "eve@example.com", 10)).toEqual({ symbols: ["AAPL", "MSFT", "TSLA"], dropped: 0 });
  });

  it("caps how many are recorded and says how many were left out", () => {
    expect(recordedSymbols(rows, () => true, 2)).toEqual({ symbols: ["AAPL", "GME"], dropped: 2 });
  });
});
