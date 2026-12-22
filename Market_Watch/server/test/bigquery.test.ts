import { describe, expect, it, vi } from "vitest";
import { BigQueryTickStore, BigQueryWatchlistStore, buildTickMergeSql } from "../src/storage/bigquery.js";
import type { TickRow } from "../src/storage/types.js";

const target = { projectId: "proj", dataset: "market_watch", location: "us-central1" };
const fakeBq = (rows: unknown[] = []) => ({ query: vi.fn(async () => [rows] as [unknown[]]) });

describe("BigQueryTickStore", () => {
  it("MERGE is keyed on (symbol, minute_ts) and prunes to the minute's partition", () => {
    const sql = buildTickMergeSql(target);
    expect(sql).toContain("MERGE `proj.market_watch.price_ticks` T");
    expect(sql).toContain("ON T.minute_ts = @minute AND T.symbol = S.symbol AND T.minute_ts = S.minute_ts");
    expect(sql).toContain("WHEN MATCHED THEN UPDATE SET price = S.price");
    expect(sql).toMatch(/WHEN NOT MATCHED THEN INSERT \(symbol, minute_ts, price,/);
  });

  it("sends typed params (so NULLs work) and rounds volume to INT64", async () => {
    const bq = fakeBq();
    const minute = new Date("2026-12-21T15:30:00Z");
    const row: TickRow = {
      symbol: "AAPL", minute_ts: minute, price: 1, change: null, change_pct: null, day_high: null, day_low: null,
      volume: 10.6, market_state: "open", price_time: null, currency: null, recorded_at: minute,
    };
    await new BigQueryTickStore(bq, target).upsert(minute, [row]);
    const call = bq.query.mock.calls[0]![0] as { params: { rows: TickRow[]; minute: Date }; types: Record<string, unknown>; location: string };
    expect(call.params.minute).toBe(minute);
    expect(call.params.rows[0]!.volume).toBe(11);
    expect(call.types.minute).toBe("TIMESTAMP");
    expect((call.types.rows as Record<string, string>[])[0]).toMatchObject({ volume: "INT64", price_time: "TIMESTAMP" });
    expect(call.location).toBe("us-central1");
  });

  it("skips the query for an empty batch", async () => {
    const bq = fakeBq();
    await new BigQueryTickStore(bq, target).upsert(new Date(), []);
    expect(bq.query).not.toHaveBeenCalled();
  });
});

describe("BigQueryWatchlistStore", () => {
  it("lists one user's tickers in position order", async () => {
    const bq = fakeBq([{ symbol: "MSFT", name: "Microsoft" }, { symbol: "AAPL", name: null }]);
    const list = await new BigQueryWatchlistStore(bq, target).list("ann@example.com");
    expect(list).toEqual([{ symbol: "MSFT", name: "Microsoft" }, { symbol: "AAPL", name: null }]);
    const call = bq.query.mock.calls[0]![0] as { query: string; params: Record<string, unknown> };
    expect(call.query).toContain("WHERE user_id = @user_id ORDER BY position");
    expect(call.params).toEqual({ user_id: "ann@example.com" });
  });

  it("replaces only that user's list, in one transaction, preserving order as position", async () => {
    const bq = fakeBq();
    await new BigQueryWatchlistStore(bq, target).replace("ann@example.com", [{ symbol: "B", name: null }, { symbol: "A", name: "a" }]);
    const call = bq.query.mock.calls[0]![0] as { query: string; params: { user_id: string; entries: unknown[] } };
    expect(call.query).toMatch(/BEGIN TRANSACTION;[\s\S]*DELETE FROM \S+ WHERE user_id = @user_id;[\s\S]*INSERT[\s\S]*COMMIT TRANSACTION;/);
    expect(call.params.user_id).toBe("ann@example.com");
    expect(call.params.entries).toEqual([{ symbol: "B", name: null, position: 0 }, { symbol: "A", name: "a", position: 1 }]);
  });

  it("runs replaces one at a time (concurrent transactions on one table abort)", async () => {
    let running = 0;
    let max = 0;
    const bq = {
      query: vi.fn(async () => {
        max = Math.max(max, ++running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return [[]] as [unknown[]];
      }),
    };
    const store = new BigQueryWatchlistStore(bq, target);
    await Promise.all([store.replace("a@x.com", []), store.replace("b@x.com", []), store.replace("c@x.com", [])]);
    expect(max).toBe(1);
    expect(bq.query).toHaveBeenCalledTimes(3);
  });

  it("listAll returns every user's tickers", async () => {
    const bq = fakeBq([{ user_id: "a@x.com", symbol: "AAPL" }]);
    expect(await new BigQueryWatchlistStore(bq, target).listAll()).toEqual([{ userId: "a@x.com", symbol: "AAPL" }]);
    expect((bq.query.mock.calls[0]![0] as { query: string }).query).toContain("SELECT DISTINCT user_id, symbol");
  });
});
