import { describe, expect, it, vi } from "vitest";
import { AlertService } from "../src/alerts/alertService.js";
import { describeAlert, isLevelHit, type AlertEvent, type AlertItem, type AlertStore } from "../src/alerts/types.js";
import { TRIGGER_CASES } from "./triggerCases.js";

class MemoryAlertStore implements AlertStore {
  items = new Map<string, AlertItem>();
  events: AlertEvent[] = [];
  fail = false;
  calls: string[] = [];
  private guard(name: string) {
    this.calls.push(name);
    if (this.fail) throw new Error("bq down");
  }
  async loadAlerts() { this.guard("load"); return [...this.items.values()]; }
  async saveAlert(i: AlertItem) { this.guard("save"); this.items.set(i.symbol, structuredClone(i)); }
  async deleteAlerts(s: string[]) { this.guard("delete"); for (const x of s) this.items.delete(x); }
  async appendEvent(e: AlertEvent) { this.guard("event"); this.events.unshift(e); }
  async recentEvents(n: number) { this.guard("recent"); return this.events.slice(0, n); }
  async clearEvents() { this.guard("clear"); this.events = []; }
}

const setup = () => {
  const store = new MemoryAlertStore();
  const notify = vi.fn(async (_e: AlertEvent) => {});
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
    await svc.setLevels("AAPL", "long", 90, 110);
    const first = await svc.evaluate([{ symbol: "AAPL", price: 111 }]);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ symbol: "AAPL", kind: "target", level: 110, price: 111, origin: "server" });
    expect(await svc.evaluate([{ symbol: "AAPL", price: 112 }])).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(store.items.get("AAPL")!.target!.state).toBe("triggered");
    expect(store.events).toHaveLength(1);
  });

  it("browser and server racing for one crossing: exactly one fires", async () => {
    const { svc, notify } = setup();
    await svc.setLevels("MSFT", "long", 400, null);
    const [a, b] = await Promise.all([
      svc.fire("MSFT", "stop", 400, 399, "browser"),
      svc.evaluate([{ symbol: "MSFT", price: 398 }]),
    ]);
    expect(Number(a.fired) + b.length).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await svc.list()).events).toHaveLength(1);
  });

  it("browser fire is refused when the level changed or isn't crossed", async () => {
    const { svc } = setup();
    await svc.setLevels("AAPL", "long", 90, null);
    expect((await svc.fire("AAPL", "stop", 95, 89, "browser")).fired).toBe(false); // stale level
    expect((await svc.fire("AAPL", "stop", 90, 91, "browser")).fired).toBe(false); // not crossed
    expect((await svc.fire("AAPL", "target", 90, 89, "browser")).fired).toBe(false); // no target
    expect((await svc.fire("AAPL", "stop", 90, 89, "browser")).fired).toBe(true);
  });

  it("disarmed levels don't fire; re-arming makes them fire again", async () => {
    const { svc } = setup();
    await svc.setLevels("AAPL", "short", 120, null);
    await svc.setState("AAPL", "stop", "disarmed");
    expect(await svc.evaluate([{ symbol: "AAPL", price: 125 }])).toEqual([]);
    await svc.setState("AAPL", "stop", "armed");
    expect(await svc.evaluate([{ symbol: "AAPL", price: 125 }])).toHaveLength(1);
    expect(await svc.setState("AAPL", "target", "armed")).toBeNull();
  });

  it("stores state across restarts (loads from the store)", async () => {
    const { svc, store } = setup();
    await svc.setLevels("AAPL", "long", 90, 110);
    await svc.evaluate([{ symbol: "AAPL", price: 85 }]);
    const again = new AlertService({ store, log: () => {} });
    const { items, events } = await again.list();
    expect(items[0]!.stop!.state).toBe("triggered");
    expect(items[0]!.target!.state).toBe("armed");
    expect(events).toHaveLength(1);
    expect(await again.evaluate([{ symbol: "AAPL", price: 80 }])).toEqual([]);
  });

  it("clearing both levels removes the ticker", async () => {
    const { svc, store } = setup();
    await svc.setLevels("AAPL", "long", 90, 110);
    await svc.setLevels("AAPL", "long", null, null);
    expect((await svc.list()).items).toEqual([]);
    expect(store.items.size).toBe(0);
  });

  it("imports browser alerts only when the server has none", async () => {
    const { svc } = setup();
    const browser = [{ symbol: "AAPL", side: "long" as const, stop: { value: 90, state: "armed" as const }, target: null }];
    expect(await svc.importItems(browser)).toEqual({ imported: 1 });
    expect(await svc.importItems([{ ...browser[0]!, symbol: "MSFT" }])).toEqual({ imported: 0 });
    expect((await svc.list()).items.map((i) => i.symbol)).toEqual(["AAPL"]);
  });

  it("prunes tickers removed from the watchlist", async () => {
    const { svc, store } = setup();
    await svc.setLevels("AAPL", "long", 90, null);
    await svc.setLevels("MSFT", "long", 90, null);
    await svc.prune(["MSFT"]);
    expect([...store.items.keys()]).toEqual(["MSFT"]);
  });

  it("keeps working (in memory) when BigQuery writes fail", async () => {
    const { svc, store, notify } = setup();
    await svc.list();
    store.fail = true;
    await svc.setLevels("AAPL", "long", 90, null);
    expect(await svc.evaluate([{ symbol: "AAPL", price: 80 }])).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("retries the initial load after a failure", async () => {
    const { svc, store } = setup();
    store.fail = true;
    await expect(svc.list()).rejects.toThrow("bq down");
    store.fail = false;
    await expect(svc.list()).resolves.toEqual({ items: [], events: [] });
  });

  it("runs store writes one at a time, in order", async () => {
    const store = new MemoryAlertStore();
    let running = 0;
    let maxRunning = 0;
    const save = store.saveAlert.bind(store);
    store.saveAlert = async (i) => {
      maxRunning = Math.max(maxRunning, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return save(i);
    };
    const svc = new AlertService({ store, log: () => {} });
    await Promise.all([svc.setLevels("A", "long", 1, null), svc.setLevels("B", "long", 1, null), svc.setLevels("A", "long", 2, null)]);
    expect(maxRunning).toBe(1);
    expect(store.items.get("A")!.stop!.value).toBe(2);
  });

  it("keeps only the newest 50 events", async () => {
    const { svc } = setup();
    for (let i = 0; i < 55; i++) {
      await svc.setLevels(`S${i}`, "long", 10, null);
      await svc.evaluate([{ symbol: `S${i}`, price: 5 }]);
    }
    const { events } = await svc.list();
    expect(events).toHaveLength(50);
    expect(events[0]!.symbol).toBe("S54");
  });
});

describe("describeAlert", () => {
  it("formats title and body in New York time", () => {
    const e: AlertEvent = { id: "1", symbol: "AAPL", side: "long", kind: "target", level: 342, price: 342.15, at: "2026-12-21T19:31:05Z", origin: "server" };
    expect(describeAlert(e)).toEqual({ title: "AAPL TARGET hit", body: "LONG TARGET 342.00 · price 342.15 at 2:31:05 PM ET" });
  });
});
