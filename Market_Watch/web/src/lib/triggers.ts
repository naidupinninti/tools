/**
 * Pure stop/target trigger logic (client-side evaluation).
 *
 * Idempotency: a level fires only while `armed`, and firing moves it to
 * `triggered` (FIRE_ONCE_THEN_DISARM). Re-evaluating the same or later
 * prices therefore never produces a second event for the same crossing; the
 * user must explicitly re-arm.
 */
import type { AlertEvent, Level, LevelKind, Side, WatchItem } from "./types";

export function isLevelHit(side: Side, kind: LevelKind, level: number, price: number): boolean {
  if (side === "long") return kind === "stop" ? price <= level : price >= level;
  return kind === "stop" ? price >= level : price <= level;
}

export interface Evaluation {
  item: WatchItem;
  events: AlertEvent[];
}

let seq = 0;
const makeId = (symbol: string, kind: LevelKind, at: string) => `${symbol}:${kind}:${at}:${++seq}`;

export function evaluateItem(item: WatchItem, price: number, at: Date = new Date()): Evaluation {
  if (!Number.isFinite(price)) return { item, events: [] };
  const events: AlertEvent[] = [];
  const iso = at.toISOString();

  const check = (kind: LevelKind, level: Level | null): Level | null => {
    if (!level || level.state !== "armed") return level;
    if (!isLevelHit(item.side, kind, level.value, price)) return level;
    events.push({ id: makeId(item.symbol, kind, iso), symbol: item.symbol, side: item.side, kind, level: level.value, price, at: iso });
    return { ...level, state: "triggered" };
  };

  const stop = check("stop", item.stop);
  const target = check("target", item.target);
  return events.length ? { item: { ...item, stop, target }, events } : { item, events };
}

/** Evaluates a whole watchlist against a price map. Returns the same array if nothing fired. */
export function evaluateWatchlist(
  items: WatchItem[],
  prices: Map<string, number>,
  at: Date = new Date(),
): { items: WatchItem[]; events: AlertEvent[] } {
  const events: AlertEvent[] = [];
  const next = items.map((it) => {
    const p = prices.get(it.symbol);
    if (p === undefined) return it;
    const r = evaluateItem(it, p, at);
    events.push(...r.events);
    return r.item;
  });
  return events.length ? { items: next, events } : { items, events };
}

export function setLevelState(item: WatchItem, kind: LevelKind, state: Level["state"]): WatchItem {
  const level = item[kind];
  return level ? { ...item, [kind]: { ...level, state } } : item;
}
