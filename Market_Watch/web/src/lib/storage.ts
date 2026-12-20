/** localStorage persistence (single-user, local). Versioned keys allow future migrations. */
import type { AlertEvent, WatchItem } from "./types";

const KEYS = {
  watchlist: "marketWatch.v1.watchlist",
  history: "marketWatch.v1.alertHistory",
  sound: "marketWatch.v1.sound",
};
export const HISTORY_LIMIT = 50;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: keep working in memory */
  }
}

export const loadWatchlist = () => read<WatchItem[]>(KEYS.watchlist, []);
export const saveWatchlist = (items: WatchItem[]) => write(KEYS.watchlist, items);
export const loadHistory = () => read<AlertEvent[]>(KEYS.history, []);
export const saveHistory = (events: AlertEvent[]) => write(KEYS.history, events.slice(0, HISTORY_LIMIT));
export const loadSound = () => read<boolean>(KEYS.sound, true);
export const saveSound = (on: boolean) => write(KEYS.sound, on);

/** Newest first, capped at HISTORY_LIMIT. */
export function appendHistory(history: AlertEvent[], events: AlertEvent[]): AlertEvent[] {
  return [...[...events].reverse(), ...history].slice(0, HISTORY_LIMIT);
}
