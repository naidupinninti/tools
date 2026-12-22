/**
 * localStorage persistence. Versioned keys allow future migrations.
 * With accounts, each signed-in user gets their own keys, so two people
 * sharing a device never see each other's watchlist or alerts.
 */
import type { AlertEvent, WatchItem } from "./types";

let prefix = "marketWatch.v1.";

/** Call before the app reads anything: null = no accounts (local run). */
export function setStorageUser(email: string | null) {
  prefix = email ? `marketWatch.v1.user.${email.toLowerCase()}.` : "marketWatch.v1.";
}

const KEYS = {
  watchlist: () => `${prefix}watchlist`,
  history: () => `${prefix}alertHistory`,
  sound: () => `${prefix}sound`,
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

export const loadWatchlist = () => read<WatchItem[]>(KEYS.watchlist(), []);
export const saveWatchlist = (items: WatchItem[]) => write(KEYS.watchlist(), items);
export const loadHistory = () => read<AlertEvent[]>(KEYS.history(), []);
export const saveHistory = (events: AlertEvent[]) => write(KEYS.history(), events.slice(0, HISTORY_LIMIT));
export const loadSound = () => read<boolean>(KEYS.sound(), true);
export const saveSound = (on: boolean) => write(KEYS.sound(), on);

/** Newest first, capped at HISTORY_LIMIT. */
export function appendHistory(history: AlertEvent[], events: AlertEvent[]): AlertEvent[] {
  return [...[...events].reverse(), ...history].slice(0, HISTORY_LIMIT);
}
