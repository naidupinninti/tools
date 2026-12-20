import { describe, expect, it } from "vitest";
import { evaluateItem, evaluateWatchlist, isLevelHit, setLevelState } from "../src/lib/triggers";
import type { WatchItem } from "../src/lib/types";

const item = (side: "long" | "short", stop: number | null, target: number | null): WatchItem => ({
  symbol: "AAPL",
  name: "Apple",
  side,
  stop: stop === null ? null : { value: stop, state: "armed" },
  target: target === null ? null : { value: target, state: "armed" },
});

describe("isLevelHit — LONG", () => {
  it("stop: fires at or below, not above", () => {
    expect(isLevelHit("long", "stop", 100, 99.99)).toBe(true);
    expect(isLevelHit("long", "stop", 100, 100)).toBe(true); // edge
    expect(isLevelHit("long", "stop", 100, 100.01)).toBe(false);
  });
  it("target: fires at or above, not below", () => {
    expect(isLevelHit("long", "target", 120, 120.01)).toBe(true);
    expect(isLevelHit("long", "target", 120, 120)).toBe(true); // edge
    expect(isLevelHit("long", "target", 120, 119.99)).toBe(false);
  });
});

describe("isLevelHit — SHORT", () => {
  it("stop: fires at or above, not below", () => {
    expect(isLevelHit("short", "stop", 120, 120.01)).toBe(true);
    expect(isLevelHit("short", "stop", 120, 120)).toBe(true); // edge
    expect(isLevelHit("short", "stop", 120, 119.99)).toBe(false);
  });
  it("target: fires at or below, not above", () => {
    expect(isLevelHit("short", "target", 100, 99.99)).toBe(true);
    expect(isLevelHit("short", "target", 100, 100)).toBe(true); // edge
    expect(isLevelHit("short", "target", 100, 100.01)).toBe(false);
  });
});

describe("evaluateItem", () => {
  const at = new Date("2026-12-18T15:00:00Z");

  it("does nothing while price is between the levels", () => {
    const it0 = item("long", 90, 110);
    const r = evaluateItem(it0, 100, at);
    expect(r.events).toEqual([]);
    expect(r.item).toBe(it0);
  });

  it("LONG target just below current price fires exactly once (idempotent)", () => {
    const first = evaluateItem(item("long", null, 99.5), 100, at);
    expect(first.events).toHaveLength(1);
    expect(first.events[0]).toMatchObject({ symbol: "AAPL", kind: "target", side: "long", level: 99.5, price: 100, at: at.toISOString() });
    expect(first.item.target!.state).toBe("triggered");

    // Same price again, a higher price, and many repeated polls: no new events.
    let cur = first.item;
    for (const p of [100, 101, 100, 99, 100.5]) {
      const r = evaluateItem(cur, p, at);
      expect(r.events).toEqual([]);
      cur = r.item;
    }
  });

  it("SHORT stop fires when price rises through it", () => {
    const r = evaluateItem(item("short", 110, 90), 110.2, at);
    expect(r.events.map((e) => e.kind)).toEqual(["stop"]);
    expect(r.item.stop!.state).toBe("triggered");
    expect(r.item.target!.state).toBe("armed");
  });

  it("levels are independent: target can still fire after stop triggered", () => {
    let cur = evaluateItem(item("long", 95, 105), 94, at).item;
    const r = evaluateItem(cur, 106, at);
    expect(r.events.map((e) => e.kind)).toEqual(["target"]);
    cur = r.item;
    expect([cur.stop!.state, cur.target!.state]).toEqual(["triggered", "triggered"]);
  });

  it("disarmed levels never fire; re-arming makes them fire again", () => {
    const disarmed = setLevelState(item("long", 95, null), "stop", "disarmed");
    expect(evaluateItem(disarmed, 90, at).events).toEqual([]);
    const fired = evaluateItem(item("long", 95, null), 90, at).item;
    expect(evaluateItem(fired, 90, at).events).toEqual([]);
    const rearmed = setLevelState(fired, "stop", "armed");
    expect(evaluateItem(rearmed, 90, at).events).toHaveLength(1);
  });

  it("gives every event a unique id", () => {
    const a = evaluateItem(item("long", 95, null), 90, at).events[0]!;
    const b = evaluateItem(item("long", 95, null), 90, at).events[0]!;
    expect(a.id).not.toBe(b.id);
  });

  it("ignores non-finite prices", () => {
    expect(evaluateItem(item("long", 95, 105), Number.NaN, at).events).toEqual([]);
  });
});

describe("evaluateWatchlist", () => {
  it("returns the same array when nothing fires and skips symbols without a price", () => {
    const list = [item("long", 90, 110), { ...item("long", 1, null), symbol: "MSFT" }];
    const r = evaluateWatchlist(list, new Map([["AAPL", 100]]));
    expect(r.items).toBe(list);
    expect(r.events).toEqual([]);
  });

  it("evaluating the same quotes twice yields one notification total", () => {
    const list = [item("long", null, 99.5)];
    const prices = new Map([["AAPL", 100]]);
    const first = evaluateWatchlist(list, prices);
    const second = evaluateWatchlist(first.items, prices);
    expect(first.events.length + second.events.length).toBe(1);
  });
});
