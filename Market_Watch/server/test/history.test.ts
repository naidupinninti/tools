import { describe, expect, it, vi } from "vitest";
import {
  addMonths,
  latestSessionDate,
  lastWeekdays,
  nyDate,
  nyWallTime,
  rangeSpec,
  recordedCovers,
  sessionOpen,
} from "../src/history/market.js";
import { HistoryService } from "../src/history/historyService.js";
import { mapYahooChart } from "../src/providers/yahoo.js";
import { ProviderError, type HistoryResult, type MarketDataProvider } from "../src/providers/types.js";
import type { HistoryStore, RecordedBar } from "../src/storage/types.js";
import { BigQueryHistoryStore, buildHistorySql } from "../src/storage/bigquery.js";

const at = (iso: string) => new Date(iso);

describe("New York market time", () => {
  it("converts wall-clock times across daylight saving", () => {
    expect(nyWallTime("2026-12-21", 9 * 60 + 30).toISOString()).toBe("2026-12-21T14:30:00.000Z"); // EST
    expect(nyWallTime("2026-07-01", 9 * 60 + 30).toISOString()).toBe("2026-07-01T13:30:00.000Z"); // EDT
    expect(nyDate(at("2026-12-22T03:00:00Z"))).toBe("2026-12-21"); // 10 PM ET
  });

  it("latest session is today once the market opens, else the previous weekday", () => {
    expect(latestSessionDate(at("2026-12-21T14:30:00Z"))).toBe("2026-12-21"); // Mon 9:30
    expect(latestSessionDate(at("2026-12-21T14:29:00Z"))).toBe("2026-12-18"); // Mon 9:29 → Fri
    expect(latestSessionDate(at("2026-12-20T18:00:00Z"))).toBe("2026-12-18"); // Sunday → Fri
    expect(latestSessionDate(at("2026-12-22T02:00:00Z"))).toBe("2026-12-21"); // Mon evening
  });

  it("lists the last N weekdays and clamps month arithmetic", () => {
    expect(lastWeekdays("2026-12-21", 5)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"]);
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-12-21", -12)).toBe("2025-12-21");
  });

  it("builds range windows", () => {
    const now = at("2026-12-21T20:00:00Z"); // Mon 3 PM ET
    const d1 = rangeSpec("1D", now);
    expect(d1.start.toISOString()).toBe("2026-12-21T14:30:00.000Z");
    expect(d1.end.toISOString()).toBe("2026-12-21T21:00:00.000Z");
    expect(rangeSpec("5D", now).start.toISOString()).toBe("2026-12-15T14:30:00.000Z");
    // 1M back from Dec 21 is Nov 21, a Saturday → rolls to Monday Nov 23.
    expect(rangeSpec("1M", now).start.toISOString()).toBe(sessionOpen("2026-11-23").toISOString());
    expect(nyDate(rangeSpec("YTD", now).start)).toBe("2026-01-01");
    expect(rangeSpec("1Y", now).bucket).toEqual({ kind: "day" });
    expect(rangeSpec("5Y", now).online.interval).toBe("1wk");
  });
});

describe("recordedCovers", () => {
  const now = at("2026-12-22T20:00:00Z"); // Tue 3 PM ET
  const spec = rangeSpec("1D", now);
  it("needs recording from the window's open up to recent minutes", () => {
    expect(recordedCovers(spec, { first: at("2026-12-22T14:31:00Z"), last: at("2026-12-22T19:59:00Z") }, now)).toBe(true);
    // Started mid-morning: incomplete.
    expect(recordedCovers(spec, { first: at("2026-12-22T16:27:00Z"), last: at("2026-12-22T19:59:00Z") }, now)).toBe(false);
    // Recorder stopped an hour ago: incomplete.
    expect(recordedCovers(spec, { first: at("2026-12-01T14:30:00Z"), last: at("2026-12-22T19:00:00Z") }, now)).toBe(false);
    expect(recordedCovers(spec, { first: null, last: null }, now)).toBe(false);
  });
  it("after the close, needs the session's last minutes", () => {
    const evening = at("2026-12-23T01:00:00Z");
    const s = rangeSpec("1D", evening);
    expect(recordedCovers(s, { first: at("2026-12-22T14:30:00Z"), last: at("2026-12-22T20:59:00Z") }, evening)).toBe(true);
    expect(recordedCovers(s, { first: at("2026-12-22T14:30:00Z"), last: at("2026-12-22T20:30:00Z") }, evening)).toBe(false);
  });
  it("MAX is never fully recorded", () => {
    expect(recordedCovers(rangeSpec("MAX", now), { first: at("2026-01-01T00:00:00Z"), last: now }, now)).toBe(false);
  });
});

describe("mapYahooChart", () => {
  it("maps bars, drops empty ones, and fills the current bar from the live price", () => {
    const r = mapYahooChart({
      meta: { currency: "USD", previousClose: 337.76, regularMarketPrice: 342.01 },
      quotes: [
        { date: new Date("2026-12-17T14:30:00Z"), open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
        { date: new Date("2026-12-18T14:30:00Z"), open: 1, high: 2, low: 0.5, close: null, volume: 10 },
        { date: new Date("2026-12-21T14:30:00Z"), open: 336.21, high: 342.59, low: 336.11, close: null, volume: 5 },
      ],
    });
    expect(r.bars.map((b) => b.close)).toEqual([1.5, 342.01]);
    expect(r.previousClose).toBe(337.76);
    expect(r.currency).toBe("USD");
  });
  it("copes with a missing or odd payload", () => {
    expect(mapYahooChart(null)).toEqual({ bars: [], previousClose: null, currency: null });
  });
});

describe("BigQuery history SQL", () => {
  const target = { projectId: "p", dataset: "d", location: "us-central1" };
  it("reads the de-duplicated view with a partition-pruning time filter", () => {
    const sql = buildHistorySql(target, { kind: "day" });
    expect(sql).toContain("FROM `p.d.price_ticks_clean`");
    expect(sql).toContain("minute_ts BETWEEN @start AND @end");
    expect(sql).toContain('GROUP BY DATE(minute_ts, "America/New_York")');
  });
  it("passes the minute bucket as a typed parameter and maps BigQuery timestamps", async () => {
    const query = vi.fn(async () => [[{ t: { value: "2026-12-21T16:27:00.000Z" }, open: 1, high: 2, low: 1, close: 2, prev_close: 0.5 }]] as [unknown[]]);
    const store = new BigQueryHistoryStore({ query }, target);
    const bars = await store.bars("AAPL", at("2026-12-21T14:30:00Z"), at("2026-12-21T21:00:00Z"), { kind: "minutes", minutes: 5 });
    expect(bars).toEqual([{ t: at("2026-12-21T16:27:00Z"), open: 1, high: 2, low: 1, close: 2, prevClose: 0.5 }]);
    const call = (query.mock.calls[0] as unknown as [{ params: Record<string, unknown>; types: Record<string, unknown> }])[0];
    expect(call.params.bucket_seconds).toBe(300);
    expect(call.types.bucket_seconds).toBe("INT64");
  });
});

// ---------- HistoryService ----------

const MON_3PM = at("2026-12-21T20:00:00Z");

function provider(result: HistoryResult | Error): MarketDataProvider & { getHistory: ReturnType<typeof vi.fn> } {
  return {
    name: "yahoo",
    getQuote: async () => [],
    validateSymbol: async (s) => ({ symbol: s, valid: true }),
    getHistory: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
}

function store(cov: { first: Date | null; last: Date | null }, bars: RecordedBar[] = []): HistoryStore & { bars: ReturnType<typeof vi.fn> } {
  return { coverage: vi.fn(async () => cov), bars: vi.fn(async () => bars) };
}

const minuteBar = (iso: string, close: number) => ({ t: at(iso), open: close, high: close + 1, low: close - 1, close, volume: 1 });

describe("HistoryService", () => {
  it("uses recorded data when it covers the range", async () => {
    const st = store({ first: at("2026-12-01T14:30:00Z"), last: at("2026-12-21T19:59:00Z") }, [
      { t: at("2026-12-21T14:30:00Z"), open: 10, high: 11, low: 9, close: 10, prevClose: 8 },
      { t: at("2026-12-21T14:31:00Z"), open: 12, high: 12, low: 12, close: 12, prevClose: 8 },
    ]);
    const p = provider({ bars: [], previousClose: null, currency: null });
    const r = await new HistoryService({ provider: p, store: st, now: () => MON_3PM }).get("AAPL", "1D");
    expect(r.source).toBe("recorded");
    expect(r.previousClose).toBe(8);
    expect(r.change).toBe(4);
    expect(r.changePercent).toBe(50);
    expect(r.stats).toEqual({ open: 10, high: 12, low: 9, last: 12 });
    expect(r.session).toEqual({ start: "2026-12-21T14:30:00.000Z", end: "2026-12-21T21:00:00.000Z" });
    expect(p.getHistory).not.toHaveBeenCalled();
  });

  it("falls back online, with a reason, when recording started too late", async () => {
    const st = store({ first: at("2026-12-21T16:27:00Z"), last: at("2026-12-21T19:59:00Z") });
    const p = provider({
      bars: [minuteBar("2026-12-18T20:59:00Z", 338.03), minuteBar("2026-12-21T14:30:00Z", 336), minuteBar("2026-12-21T19:59:00Z", 342)],
      previousClose: 337.76,
      currency: "USD",
    });
    const r = await new HistoryService({ provider: p, store: st, now: () => MON_3PM }).get("AAPL", "1D");
    expect(r.source).toBe("online");
    expect(r.sourceNote).toMatch(/start 2026-12-21/);
    expect(r.points.map((x) => x.p)).toEqual([336, 342]); // only the latest session
    expect(r.previousClose).toBe(337.76); // official close, not the last minute bar
    expect(st.bars).not.toHaveBeenCalled();
  });

  it("on a holiday shows the last session that traded, using the bar before it as previous close", async () => {
    // Pretend Mon Dec 21 is a holiday: the provider only has Thu and Fri.
    const p = provider({
      bars: [minuteBar("2026-12-17T20:59:00Z", 100), minuteBar("2026-12-18T14:30:00Z", 101), minuteBar("2026-12-18T20:59:00Z", 102)],
      previousClose: 999, // refers to the latest real session, so it's still used for Fri
      currency: null,
    });
    const r = await new HistoryService({ provider: p, now: () => MON_3PM }).get("AAPL", "1D");
    expect(r.points.map((x) => x.p)).toEqual([101, 102]);
    expect(r.session?.start).toBe("2026-12-18T14:30:00.000Z");
    expect(r.previousClose).toBe(999);
  });

  it("keeps the last five sessions for 5D and measures change from the first point", async () => {
    const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"];
    const p = provider({ bars: days.map((d, i) => minuteBar(`${d}T15:00:00Z`, 100 + i)), previousClose: null, currency: null });
    const r = await new HistoryService({ provider: p, now: () => MON_3PM }).get("AAPL", "5D");
    expect(r.points.map((x) => x.p)).toEqual([101, 102, 103, 104, 105]);
    expect(r.reference).toBe(101);
    expect(r.previousClose).toBeNull();
  });

  it("falls back online when BigQuery fails, and caches results", async () => {
    const st: HistoryStore = { coverage: vi.fn(async () => { throw new Error("bq down"); }), bars: vi.fn() };
    const p = provider({ bars: [minuteBar("2026-06-22T13:30:00Z", 1), minuteBar("2026-12-21T14:30:00Z", 2)], previousClose: null, currency: null });
    const svc = new HistoryService({ provider: p, store: st, now: () => MON_3PM, log: () => {} });
    const r = await svc.get("AAPL", "6M");
    expect(r.source).toBe("online");
    expect(r.sourceNote).toMatch(/couldn't be read/);
    await svc.get("AAPL", "6M");
    expect(p.getHistory).toHaveBeenCalledTimes(1);
  });

  it("reports unknown symbols as 404", async () => {
    const svc = new HistoryService({ provider: provider(new ProviderError("No data found", false, 404)), now: () => MON_3PM });
    await expect(svc.get("ZZZZ", "1D")).rejects.toMatchObject({ status: 404 });
    const empty = new HistoryService({ provider: provider({ bars: [], previousClose: null, currency: null }), now: () => MON_3PM });
    await expect(empty.get("ZZZZ", "1Y")).rejects.toMatchObject({ status: 404 });
  });
});
