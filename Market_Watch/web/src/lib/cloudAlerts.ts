/**
 * Helpers for cloud-alerts mode: the server keeps the authoritative copy of
 * the stop/target levels (so it can check them and push to the phone while the
 * app is closed); the browser mirrors it.
 */
import type { ServerAlertItem } from "./api";
import type { AlertEvent, WatchItem } from "./types";

/** Copies the server's levels and states onto the watchlist. Returns the same array if nothing changed. */
export function applyServerItems(list: WatchItem[], server: ServerAlertItem[]): WatchItem[] {
  const bySymbol = new Map(server.map((s) => [s.symbol, s]));
  let changed = false;
  const next = list.map((w) => {
    const s = bySymbol.get(w.symbol);
    const side = s?.side ?? w.side;
    const stop = s?.stop ?? null;
    const target = s?.target ?? null;
    if (side === w.side && sameLevel(stop, w.stop) && sameLevel(target, w.target)) return w;
    changed = true;
    return { ...w, side, stop, target };
  });
  return changed ? next : list;
}

function sameLevel(a: WatchItem["stop"], b: WatchItem["stop"]) {
  return a === b || (!!a && !!b && a.value === b.value && a.state === b.state);
}

/** The browser's alerts in the shape the server imports (only tickers with a level). */
export function toImportItems(list: WatchItem[]): ServerAlertItem[] {
  return list
    .filter((w) => w.stop || w.target)
    .map((w) => ({ symbol: w.symbol, side: w.side, stop: w.stop, target: w.target }));
}

/** Server events this page hasn't shown yet, oldest first. Adds them to `seen`. */
export function takeUnseen(events: AlertEvent[], seen: Set<string>): AlertEvent[] {
  const out = events.filter((e) => !seen.has(e.id));
  for (const e of out) seen.add(e.id);
  return out.reverse();
}
