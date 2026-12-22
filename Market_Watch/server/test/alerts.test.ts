import { describe, expect, it, vi } from "vitest";
import { AlertService } from "../src/alerts/alertService.js";
import { describeAlert, isLevelHit, type AlertEvent, type AlertItem, type AlertStore, type Owned } from "../src/alerts/types.js";
import { TRIGGER_CASES } from "./triggerCases.js";

const U = "ann@example.com";
const V = "bob@example.com";

class MemoryAlertStore implements AlertStore {
  /** key: `${userId}|${symbol}` */
  rows = new Map<string, Owned<AlertItem>>();
  events: Owned<AlertEvent>[] = [];
  fail = false;
  calls: string[] = [];
  private guard(name: string) {
    this.calls.push(name);
    if (this.fail) throw new Error("bq down");
  }
  /** One user's items by symbol (for assertions). */
  items(userId = U) {
    return new Map([...this.rows.values()].filter((r) => r.userId === userId).map(({ userId: _, ...i }) => [i.symbol, i]));
  }
  async loadAlerts() { this.guard("load"); return [...this.rows.values()]; }
  async saveAlert(u: string, i: AlertItem) { this.guard("save"); this.rows.set(`${u}|${i.symbol}`, { ...structuredClone(i), userId: u }); }
  async deleteAlerts(u: string, s: string[]) { this.guard("delete"); for (const x of s) this.rows.delete(`${u}|${x}`); }
  async appendEvent(u: string, e: AlertEvent) { this.guard("event"); this.events.unshift({ ...e, userId: u }); }
  async recentEvents(n: number) {
    this.guard("recent");
    const per = new Map<string, number>();
    return this.events.filter((e) => (per.set(e.userId, (per.get(e.userId) ?? 0) + 1).get(e.userId) ?? 0) <= n);
  }
  async clearEvents(u: string) { this.guard("clear"); this.events = this.events.filter((e) => e.userId !== u); }
}

const setup = () => {
  const store = new MemoryAlertStore();
  const notify = vi.fn(async (_u: string, _e: AlertEvent) => {});
  const svc = new AlertService({ store, notifier: { notify }, now: () => new Date("2026-12-21T15:31:00Z"), log: () => {} });
  return { store, notify, svc };
};

describe("server trigger rules", () => {
  it.each(TRIGGER_CASES)("$side $kind $level at $price → $hit", ({ side, kind, level, price, hit }) => {
    expect(isLevelHit(side, kind, level, price)).toBe(hit);
  });
});

describe("AlertService", () => {
  it("fires an armed LONG target once, then stays triggered", async () => {
    const { svc, notify, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, 110);
    const first = await svc.evaluate([{ symbol: "AAPL", price: 111 }]);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ symbol: "AAPL", kind: "target", level: 110, price: 111, origin: "server" });
    expect(await svc.evaluate([{ symbol: "AAPL", price: 112 }])).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(store.items().get("AAPL")!.target!.state).toBe("triggered");
    expect(store.events).toHaveLength(1);
  });

  it("browser and server racing for one crossing: exactly one fires", async () => {
    const { svc, notify } = setup();
    await svc.setLevels(U, "MSFT", "long", 400, null);
    const [a, b] = await Promise.all([
      svc.fire(U, "MSFT", "stop", 400, 399, "browser"),
      svc.evaluate([{ symbol: "MSFT", price: 398 }]),
    ]);
    expect(Number(a.fired) + b.length).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await svc.list(U)).events).toHaveLength(1);
  });

  it("browser fire is refused when the level changed or isn't crossed", async () => {
    const { svc } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    expect((await svc.fire(U, "AAPL", "stop", 95, 89, "browser")).fired).toBe(false); // stale level
    expect((await svc.fire(U, "AAPL", "stop", 90, 91, "browser")).fired).toBe(false); // not crossed
    expect((await svc.fire(U, "AAPL", "target", 90, 89, "browser")).fired).toBe(false); // no target
    expect((await svc.fire(U, "AAPL", "stop", 90, 89, "browser")).fired).toBe(true);
  });

  it("disarmed levels don't fire; re-arming makes them fire again", async () => {
    const { svc } = setup();
    await svc.setLevels(U, "AAPL", "short", 120, null);
    await svc.setState(U, "AAPL", "stop", "disarmed");
    expect(await svc.evaluate([{ symbol: "AAPL", price: 125 }])).toEqual([]);
    await svc.setState(U, "AAPL", "stop", "armed");
    expect(await svc.evaluate([{ symbol: "AAPL", price: 125 }])).toHaveLength(1);
    expect(await svc.setState(U, "AAPL", "target", "armed")).toBeNull();
  });

  it("stores state across restarts (loads from the store)", async () => {
    const { svc, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, 110);
    await svc.evaluate([{ symbol: "AAPL", price: 85 }]);
    const again = new AlertService({ store, log: () => {} });
    const { items, events } = await again.list(U);
    expect(items[0]!.stop!.state).toBe("triggered");
    expect(items[0]!.target!.state).toBe("armed");
    expect(events).toHaveLength(1);
    expect(await again.evaluate([{ symbol: "AAPL", price: 80 }])).toEqual([]);
  });

  it("clearing both levels removes the ticker", async () => {
    const { svc, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, 110);
    await svc.setLevels(U, "AAPL", "long", null, null);
    expect((await svc.list(U)).items).toEqual([]);
    expect(store.items().size).toBe(0);
  });

  it("imports browser alerts only when the server has none", async () => {
    const { svc } = setup();
    const browser = [{ symbol: "AAPL", side: "long" as const, stop: { value: 90, state: "armed" as const }, target: null }];
    expect(await svc.importItems(U, browser)).toEqual({ imported: 1 });
    expect(await svc.importItems(U, [{ ...browser[0]!, symbol: "MSFT" }])).toEqual({ imported: 0 });
    expect((await svc.list(U)).items.map((i) => i.symbol)).toEqual(["AAPL"]);
  });

  it("prunes tickers removed from the watchlist", async () => {
    const { svc, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    await svc.setLevels(U, "MSFT", "long", 90, null);
    await svc.prune(U, ["MSFT"]);
    expect([...store.items().keys()]).toEqual(["MSFT"]);
  });

  it("keeps working (in memory) when BigQuery writes fail", async () => {
    const { svc, store, notify } = setup();
    await svc.list(U);
    store.fail = true;
    await svc.setLevels(U, "AAPL", "long", 90, null);
    expect(await svc.evaluate([{ symbol: "AAPL", price: 80 }])).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("retries the initial load after a failure", async () => {
    const { svc, store } = setup();
    store.fail = true;
    await expect(svc.list(U)).rejects.toThrow("bq down");
    store.fail = false;
    await expect(svc.list(U)).resolves.toEqual({ items: [], events: [] });
  });

  it("runs store writes one at a time, in order", async () => {
    const store = new MemoryAlertStore();
    let running = 0;
    let maxRunning = 0;
    const save = store.saveAlert.bind(store);
    store.saveAlert = async (u, i) => {
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return save(u, i);
    };
    const svc = new AlertService({ store, log: () => {} });
    await Promise.all([svc.setLevels(U, "A", "long", 1, null), svc.setLevels(U, "B", "long", 1, null), svc.setLevels(U, "A", "long", 2, null)]);
    expect(maxRunning).toBe(1);
    expect(store.items().get("A")!.stop!.value).toBe(2);
  });

  it("keeps only the newest 50 events", async () => {
    const { svc } = setup();
    for (let i = 0; i < 55; i++) {
      await svc.setLevels(U, `S${i}`, "long", 10, null);
      await svc.evaluate([{ symbol: `S${i}`, price: 5 }]);
    }
    const { events } = await svc.list(U);
    expect(events).toHaveLength(50);
    expect(events[0]!.symbol).toBe("S54");
  });
});

describe("AlertService: one user's alerts never touch another's", () => {
  it("keeps levels, events and pruning separate per user", async () => {
    const { svc, notify, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    await svc.setLevels(V, "AAPL", "short", 120, null);
    expect((await svc.list(V)).items).toEqual([expect.objectContaining({ symbol: "AAPL", side: "short" })]);

    // A price of 85 crosses Ann's long stop (90) but not Bob's short stop (120).
    const fired = await svc.evaluate([{ symbol: "AAPL", price: 85 }]);
    expect(fired).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith(U, expect.objectContaining({ symbol: "AAPL", kind: "stop" }));
    expect((await svc.list(U)).events).toHaveLength(1);
    expect((await svc.list(V)).events).toHaveLength(0);

    await svc.prune(U, []);
    expect((await svc.list(U)).items).toEqual([]);
    expect(store.items(V).has("AAPL")).toBe(true);
    await svc.clearEvents(V);
    expect((await svc.list(U)).events).toHaveLength(1);
  });

  it("a browser can't fire another user's level", async () => {
    const { svc } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    expect((await svc.fire(V, "AAPL", "stop", 90, 80, "browser")).fired).toBe(false);
    expect((await svc.fire(U, "AAPL", "stop", 90, 80, "browser")).fired).toBe(true);
  });

  it("evaluate skips users who no longer have access", async () => {
    const { svc, notify } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    await svc.setLevels(V, "AAPL", "long", 90, null);
    const fired = await svc.evaluate([{ symbol: "AAPL", price: 85 }], (u) => u === V);
    expect(fired).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith(V, expect.anything());
    expect((await svc.list(U)).items[0]!.stop!.state).toBe("armed");
  });

  it("import is per user: Bob can import even though Ann has alerts", async () => {
    const { svc } = setup();
    const item = { symbol: "AAPL", side: "long" as const, stop: { value: 90, state: "armed" as const }, target: null };
    expect(await svc.importItems(U, [item])).toEqual({ imported: 1 });
    expect(await svc.importItems(V, [item])).toEqual({ imported: 1 });
  });

  it("loads each user's own items and events after a restart", async () => {
    const { svc, store } = setup();
    await svc.setLevels(U, "AAPL", "long", 90, null);
    await svc.setLevels(V, "MSFT", "long", 400, null);
    await svc.evaluate([{ symbol: "MSFT", price: 399 }]);
    const again = new AlertService({ store, log: () => {} });
    expect((await again.list(U)).items.map((i) => i.symbol)).toEqual(["AAPL"]);
    expect((await again.list(U)).events).toEqual([]);
    expect((await again.list(V)).events.map((e) => e.symbol)).toEqual(["MSFT"]);
  });
});

describe("describeAlert", () => {
  it("formats title and body in New York time", () => {
    const e: AlertEvent = { id: "1", symbol: "AAPL", side: "long", kind: "target", level: 342, price: 342.15, at: "2026-12-21T19:31:05Z", origin: "server" };
    expect(describeAlert(e)).toEqual({ title: "AAPL TARGET hit", body: "LONG TARGET 342.00 · price 342.15 at 2:31:05 PM ET" });
  });
});
