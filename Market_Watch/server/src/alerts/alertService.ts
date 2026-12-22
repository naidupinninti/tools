/**
 * The cloud copy of the user's stop/target alerts.
 *
 * - State lives in memory and is written through to the AlertStore (BigQuery).
 *   The Cloud Run service runs as ONE instance, so this memory is the single
 *   source of truth and checks-and-updates below can't race.
 * - Every state change happens synchronously BEFORE any await, so two callers
 *   (the browser every 15 s, the scheduler every minute) can never both fire
 *   the same crossing: whoever arrives first flips armed → triggered.
 * - A level fires only while `armed` (fire once, until re-armed) — the same
 *   rule as the browser.
 */
import { randomUUID } from "node:crypto";
import {
  isLevelHit,
  type AlertEvent,
  type AlertItem,
  type AlertNotifier,
  type AlertStore,
  type Level,
  type LevelKind,
  type Side,
} from "./types.js";

export const EVENT_LIMIT = 50;

export interface AlertServiceOptions {
  store: AlertStore;
  notifier?: AlertNotifier;
  now?: () => Date;
  log?: (msg: string, err?: unknown) => void;
}

export interface FireResult {
  fired: boolean;
  event?: AlertEvent;
}

const KINDS: LevelKind[] = ["stop", "target"];

export class AlertService {
  private items = new Map<string, AlertItem>();
  private events: AlertEvent[] = [];
  private loading: Promise<void> | null = null;
  private readonly now: () => Date;
  private readonly log: (msg: string, err?: unknown) => void;

  constructor(private readonly opts: AlertServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((msg, err) => console.error(msg, err ?? ""));
  }

  /** Loads from the store once; a failed load is retried on the next call. */
  private ready(): Promise<void> {
    this.loading ??= (async () => {
      const [items, events] = await Promise.all([this.opts.store.loadAlerts(), this.opts.store.recentEvents(EVENT_LIMIT)]);
      this.items = new Map(items.map((i) => [i.symbol, i]));
      this.events = events;
    })().catch((err) => {
      this.loading = null;
      throw err;
    });
    return this.loading;
  }

  private writes: Promise<void> = Promise.resolve();

  /**
   * Write-through, one write at a time: BigQuery can abort concurrent updates
   * to one table, and running them in order means the last state always wins.
   * A failed write is logged; the in-memory state stays authoritative.
   */
  private persist(what: string, write: () => Promise<void>): Promise<void> {
    const p = this.writes.then(write).catch((err) => this.log(`alerts: ${what} failed`, err));
    this.writes = p;
    return p;
  }

  async list(): Promise<{ items: AlertItem[]; events: AlertEvent[] }> {
    await this.ready();
    return { items: [...this.items.values()], events: [...this.events] };
  }

  /** Sets a ticker's levels; any level given is (re-)armed. Both null removes the ticker's alerts. */
  async setLevels(symbol: string, side: Side, stop: number | null, target: number | null): Promise<AlertItem | null> {
    await this.ready();
    if (stop === null && target === null) {
      this.items.delete(symbol);
      await this.persist("delete", () => this.opts.store.deleteAlerts([symbol]));
      return null;
    }
    const arm = (v: number | null): Level | null => (v === null ? null : { value: v, state: "armed" });
    const item: AlertItem = { symbol, side, stop: arm(stop), target: arm(target), updatedAt: this.now().toISOString() };
    this.items.set(symbol, item);
    await this.persist("save", () => this.opts.store.saveAlert(item));
    return item;
  }

  /** Arms or disarms one level. Returns null if there's no such level. */
  async setState(symbol: string, kind: LevelKind, state: "armed" | "disarmed"): Promise<AlertItem | null> {
    await this.ready();
    const cur = this.items.get(symbol);
    const level = cur?.[kind];
    if (!cur || !level) return null;
    const item: AlertItem = { ...cur, [kind]: { ...level, state }, updatedAt: this.now().toISOString() };
    this.items.set(symbol, item);
    await this.persist("save", () => this.opts.store.saveAlert(item));
    return item;
  }

  /**
   * One-time migration of alerts that lived only in a browser. Ignored when the
   * server already has alerts, so a second browser can't overwrite them.
   */
  async importItems(items: Omit<AlertItem, "updatedAt">[]): Promise<{ imported: number }> {
    await this.ready();
    if (this.items.size > 0) return { imported: 0 };
    const at = this.now().toISOString();
    for (const i of items) {
      if (!i.stop && !i.target) continue;
      const item: AlertItem = { ...i, updatedAt: at };
      this.items.set(i.symbol, item);
      await this.persist("import", () => this.opts.store.saveAlert(item));
    }
    return { imported: this.items.size };
  }

  /** Drops alerts for tickers no longer in the watchlist. */
  async prune(keep: string[]): Promise<void> {
    await this.ready();
    const gone = [...this.items.keys()].filter((s) => !keep.includes(s));
    if (!gone.length) return;
    for (const s of gone) this.items.delete(s);
    await this.persist("prune", () => this.opts.store.deleteAlerts(gone));
  }

  /**
   * Fires one level if it is armed, has this value, and `price` crosses it.
   * Used by the browser; returns fired:false if someone else fired it first.
   */
  async fire(symbol: string, kind: LevelKind, level: number, price: number, origin: AlertEvent["origin"]): Promise<FireResult> {
    await this.ready();
    const event = this.tryFire(symbol, kind, price, origin, level);
    if (!event) return { fired: false };
    await this.afterFire([event]);
    return { fired: true, event };
  }

  /** Checks every armed level against fresh prices (the scheduler's minute run). */
  async evaluate(quotes: { symbol: string; price: number }[]): Promise<AlertEvent[]> {
    await this.ready();
    const events: AlertEvent[] = [];
    for (const q of quotes) {
      for (const kind of KINDS) {
        const e = this.tryFire(q.symbol, kind, q.price, "server");
        if (e) events.push(e);
      }
    }
    if (events.length) await this.afterFire(events);
    return events;
  }

  async clearEvents(): Promise<void> {
    await this.ready();
    this.events = [];
    await this.persist("clear events", () => this.opts.store.clearEvents());
  }

  /** Synchronous check-and-set: the heart of "fires exactly once". */
  private tryFire(symbol: string, kind: LevelKind, price: number, origin: AlertEvent["origin"], expected?: number): AlertEvent | null {
    const item = this.items.get(symbol);
    const level = item?.[kind];
    if (!item || !level || level.state !== "armed" || !Number.isFinite(price)) return null;
    if (expected !== undefined && level.value !== expected) return null;
    if (!isLevelHit(item.side, kind, level.value, price)) return null;
    const at = this.now().toISOString();
    this.items.set(symbol, { ...item, [kind]: { ...level, state: "triggered" }, updatedAt: at });
    const event: AlertEvent = { id: randomUUID(), symbol, side: item.side, kind, level: level.value, price, at, origin };
    this.events = [event, ...this.events].slice(0, EVENT_LIMIT);
    return event;
  }

  private async afterFire(events: AlertEvent[]) {
    const symbols = new Set(events.map((e) => e.symbol));
    await Promise.all([
      ...[...symbols].map((s) => this.persist("save", async () => {
        const item = this.items.get(s);
        if (item) await this.opts.store.saveAlert(item);
      })),
      ...events.map((e) => this.persist("event", () => this.opts.store.appendEvent(e))),
    ]);
    const notifier = this.opts.notifier;
    if (notifier) {
      // Don't make the caller wait for push delivery.
      for (const e of events) void notifier.notify(e).catch((err) => this.log("alerts: push failed", err));
    }
  }
}
