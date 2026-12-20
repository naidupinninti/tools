import { describe, expect, it } from "vitest";
import { freshAtClientTime, isStale } from "../src/lib/staleness";
import { partitionNewSymbols } from "../src/lib/symbols";
import { appendHistory, HISTORY_LIMIT } from "../src/lib/storage";
import type { AlertEvent } from "../src/lib/types";

describe("staleness", () => {
  it("is stale only after 2x the refresh interval", () => {
    expect(isStale(0, 30_000, 15_000)).toBe(false);
    expect(isStale(0, 30_001, 15_000)).toBe(true);
    expect(isStale(null, 0, 15_000)).toBe(true);
  });
  it("translates server data age to the client clock (skew-proof)", () => {
    // server clock is 1h ahead; data is 5s old by the server's clock
    const fresh = freshAtClientTime("2026-01-01T01:00:00Z", "2026-01-01T01:00:05Z", 1_000_000);
    expect(fresh).toBe(1_000_000 - 5_000);
  });
});

describe("partitionNewSymbols", () => {
  it("separates duplicates already in the watchlist", () => {
    expect(partitionNewSymbols("aapl, msft tsla", ["AAPL"])).toEqual({ toCheck: ["MSFT", "TSLA"], duplicates: ["AAPL"] });
  });
});

describe("appendHistory", () => {
  const ev = (i: number): AlertEvent => ({ id: String(i), symbol: "X", side: "long", kind: "stop", level: 1, price: 1, at: "" });
  it("keeps newest first and caps at the limit", () => {
    const old = Array.from({ length: HISTORY_LIMIT }, (_, i) => ev(i));
    const next = appendHistory(old, [ev(100), ev(101)]);
    expect(next).toHaveLength(HISTORY_LIMIT);
    expect(next.slice(0, 2).map((e) => e.id)).toEqual(["101", "100"]);
  });
});
