import { describe, expect, it } from "vitest";
import { applyServerItems, takeUnseen, toImportItems } from "../src/lib/cloudAlerts";
import { isLevelHit } from "../src/lib/triggers";
import type { AlertEvent, WatchItem } from "../src/lib/types";
import { TRIGGER_CASES } from "../../server/test/triggerCases";

const w = (symbol: string, stop: number | null = null): WatchItem => ({
  symbol, name: null, side: "long", stop: stop === null ? null : { value: stop, state: "armed" }, target: null,
});
const ev = (id: string): AlertEvent => ({ id, symbol: "AAPL", side: "long", kind: "stop", level: 1, price: 1, at: "2026-12-21T15:31:00Z" });

describe("browser trigger rules match the server's (shared cases)", () => {
  it.each(TRIGGER_CASES)("$side $kind $level at $price → $hit", ({ side, kind, level, price, hit }) => {
    expect(isLevelHit(side, kind, level, price)).toBe(hit);
  });
});

describe("applyServerItems", () => {
  it("copies server levels and states; tickers without server alerts get none", () => {
    const list = [w("AAPL", 90), w("MSFT", 300)];
    const next = applyServerItems(list, [{ symbol: "AAPL", side: "short", stop: { value: 95, state: "triggered" }, target: null }]);
    expect(next[0]).toMatchObject({ side: "short", stop: { value: 95, state: "triggered" } });
    expect(next[1]!.stop).toBeNull();
  });
  it("returns the same array when nothing changed", () => {
    const list = [w("AAPL", 90)];
    expect(applyServerItems(list, [{ symbol: "AAPL", side: "long", stop: { value: 90, state: "armed" }, target: null }])).toBe(list);
  });
});

describe("toImportItems / takeUnseen", () => {
  it("uploads only tickers with a level", () => {
    expect(toImportItems([w("AAPL", 90), w("MSFT")]).map((i) => i.symbol)).toEqual(["AAPL"]);
  });
  it("returns new events oldest first, once", () => {
    const seen = new Set(["a"]);
    expect(takeUnseen([ev("c"), ev("b"), ev("a")], seen).map((e) => e.id)).toEqual(["b", "c"]);
    expect(takeUnseen([ev("c"), ev("b"), ev("a")], seen)).toEqual([]);
  });
});
