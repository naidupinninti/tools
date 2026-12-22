import { describe, expect, it, vi } from "vitest";
import { BigQueryAlertStore, BigQuerySubscriptionStore } from "../src/storage/bigqueryAlerts.js";

const target = { projectId: "proj", dataset: "market_watch", location: "us-central1" };
const fakeBq = (rows: unknown[] = []) => ({ query: vi.fn(async () => [rows] as [unknown[]]) });
type Call = { query: string; params?: Record<string, unknown>; types?: Record<string, unknown>; location: string };
const call = (bq: ReturnType<typeof fakeBq>, i = 0) => bq.query.mock.calls[i]![0] as unknown as Call;

describe("BigQueryAlertStore", () => {
  it("upserts one row per ticker with typed (nullable) params", async () => {
    const bq = fakeBq();
    await new BigQueryAlertStore(bq, target).saveAlert("ann@example.com", {
      symbol: "AAPL", side: "long", stop: { value: 90, state: "armed" }, target: null, updatedAt: "2026-12-21T15:31:00Z",
    });
    const c = call(bq);
    expect(c.query).toContain("MERGE `proj.market_watch.alerts` T");
    expect(c.query).toContain("ON T.user_id = S.user_id AND T.symbol = S.symbol");
    expect(c.params).toMatchObject({ user_id: "ann@example.com", symbol: "AAPL", stop_level: 90, stop_state: "armed", target_level: null, target_state: null });
    expect(c.types).toMatchObject({ stop_level: "FLOAT64", target_level: "FLOAT64", updated_at: "TIMESTAMP" });
    expect(c.location).toBe("us-central1");
  });

  it("maps rows back, with missing levels as null", async () => {
    const bq = fakeBq([{ user_id: "ann@example.com", symbol: "AAPL", side: "short", stop_level: 120, stop_state: "triggered", target_level: null, target_state: null, updated_at: { value: "2026-12-21T15:31:00.000Z" } }]);
    expect(await new BigQueryAlertStore(bq, target).loadAlerts()).toEqual([
      { userId: "ann@example.com", symbol: "AAPL", side: "short", stop: { value: 120, state: "triggered" }, target: null, updatedAt: "2026-12-21T15:31:00.000Z" },
    ]);
  });

  it("deletes by symbol list and skips an empty list", async () => {
    const bq = fakeBq();
    const store = new BigQueryAlertStore(bq, target);
    await store.deleteAlerts("ann@example.com", []);
    expect(bq.query).not.toHaveBeenCalled();
    await store.deleteAlerts("ann@example.com", ["AAPL", "MSFT"]);
    expect(call(bq).query).toContain("WHERE user_id = @user_id AND symbol IN UNNEST(@symbols)");
    expect(call(bq).types).toEqual({ user_id: "STRING", symbols: ["STRING"] });
  });

  it("appends events and reads the newest first", async () => {
    const bq = fakeBq();
    const store = new BigQueryAlertStore(bq, target);
    await store.appendEvent("ann@example.com", { id: "1", symbol: "AAPL", side: "long", kind: "stop", level: 90, price: 89, at: "2026-12-21T15:31:00Z", origin: "server" });
    expect(call(bq).query).toContain("INSERT INTO `proj.market_watch.alert_events`");
    expect(call(bq).params!.at).toEqual(new Date("2026-12-21T15:31:00Z"));
    expect(call(bq).params!.user_id).toBe("ann@example.com");
    await store.recentEvents(50);
    expect(call(bq, 1).query).toContain("QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY `at` DESC) <= @limit");
    expect(call(bq).query).toContain("price, `at`, origin");
    expect(call(bq, 1).params).toEqual({ limit: 50 });
  });
});

describe("BigQueryAlertStore: per user", () => {
  it("clears only one user's events and ignores rows without an owner", async () => {
    const bq = fakeBq();
    const store = new BigQueryAlertStore(bq, target);
    await store.clearEvents("ann@example.com");
    expect(call(bq).query).toContain("DELETE FROM `proj.market_watch.alert_events` WHERE user_id = @user_id");
    await store.loadAlerts();
    expect(call(bq, 1).query).toContain("WHERE user_id IS NOT NULL");
  });
});

describe("BigQuerySubscriptionStore", () => {
  it("upserts by endpoint and deletes by endpoint", async () => {
    const bq = fakeBq();
    const store = new BigQuerySubscriptionStore(bq, target);
    await store.save({ userId: "ann@example.com", endpoint: "https://web.push.apple.com/x", keys: { p256dh: "p", auth: "a" }, userAgent: null, createdAt: "2026-12-21T15:31:00Z" });
    expect(call(bq).query).toContain("MERGE `proj.market_watch.push_subscriptions` T");
    expect(call(bq).query).toContain("UPDATE SET user_id = @user_id");
    expect(call(bq).params).toMatchObject({ user_id: "ann@example.com", endpoint: "https://web.push.apple.com/x", p256dh: "p", auth: "a", user_agent: null });
    await store.delete("https://web.push.apple.com/x");
    expect(call(bq, 1).query).toContain("DELETE FROM `proj.market_watch.push_subscriptions` WHERE endpoint = @endpoint");
  });
});
