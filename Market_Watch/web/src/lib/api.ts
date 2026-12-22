import type { AlertEvent, Level, LevelKind, QuotesResponse, Side, SymbolValidation } from "./types";

export class ApiError extends Error {}

async function getJson<T>(url: string, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  } catch {
    throw new ApiError("Can't reach the Market Watch server (network offline?)");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `Server error ${res.status}`;
    throw new ApiError(msg);
  }
  return body as T;
}

export const fetchQuotes = (symbols: string[], timeoutMs = 10_000) =>
  getJson<QuotesResponse>(`/api/quotes?symbols=${encodeURIComponent(symbols.join(","))}`, timeoutMs);

export const validateSymbols = async (symbols: string[]) =>
  (await getJson<{ results: SymbolValidation[] }>(`/api/validate?symbols=${encodeURIComponent(symbols.join(","))}`, 15_000)).results;

export interface ServerWatchlist {
  enabled: boolean;
  items: { symbol: string; name: string | null }[];
}

export const getServerWatchlist = () => getJson<ServerWatchlist>("/api/watchlist", 10_000);

export async function putServerWatchlist(items: { symbol: string; name: string | null }[]): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/watchlist", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError("Can't reach the server to sync the watchlist");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? `Watchlist sync failed (${res.status})`);
  }
}

// ---- cloud alerts + push (enabled only on the cloud deployment) ----

async function sendJson<T>(method: string, url: string, body: unknown, what: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(`Can't reach the server to ${what}`);
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new ApiError(json?.error ?? `Couldn't ${what} (${res.status})`);
  return json as T;
}

export interface ServerAlerts {
  enabled: boolean;
  items: ServerAlertItem[];
  events: AlertEvent[];
}
export interface ServerAlertItem {
  symbol: string;
  side: Side;
  stop: Level | null;
  target: Level | null;
  updatedAt?: string;
}

export const getServerAlerts = () => getJson<ServerAlerts>("/api/alerts", 10_000);

export const putServerAlert = (symbol: string, side: Side, stop: number | null, target: number | null) =>
  sendJson<{ item: ServerAlertItem | null }>("PUT", `/api/alerts/${encodeURIComponent(symbol)}`, { side, stop, target }, "save the alert");

export const setServerAlertState = (symbol: string, kind: LevelKind, state: "armed" | "disarmed") =>
  sendJson<{ item: ServerAlertItem }>("POST", `/api/alerts/${encodeURIComponent(symbol)}/state`, { kind, state }, "update the alert");

export const importServerAlerts = (items: ServerAlertItem[]) =>
  sendJson<{ imported: number }>("POST", "/api/alerts/import", { items }, "upload alerts");

export const fireServerAlert = (e: { symbol: string; kind: LevelKind; level: number; price: number }) =>
  sendJson<{ fired: boolean; event?: AlertEvent }>("POST", "/api/alerts/fire", e, "record the alert");

export const clearServerEvents = () => sendJson<{ ok: true }>("DELETE", "/api/alerts/events", undefined, "clear the history");

export const getPushKey = () => getJson<{ enabled: boolean; publicKey: string | null }>("/api/push/key", 10_000);
export const postPushSubscribe = (subscription: PushSubscriptionJSON) =>
  sendJson<{ ok: true }>("POST", "/api/push/subscribe", { subscription }, "turn on alerts");
export const postPushUnsubscribe = (endpoint: string) =>
  sendJson<{ ok: true }>("POST", "/api/push/unsubscribe", { endpoint }, "turn off alerts");
export const postPushStatus = (endpoint: string) =>
  sendJson<{ subscribed: boolean }>("POST", "/api/push/status", { endpoint }, "check alerts");
export const postPushTest = (endpoint: string) =>
  sendJson<{ sent: number; removed: number; failed: number }>("POST", "/api/push/test", { endpoint }, "send a test");
