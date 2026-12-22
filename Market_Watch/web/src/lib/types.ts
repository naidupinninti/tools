/** Mirrors the backend's provider-neutral Quote (server/src/providers/types.ts). */
export type MarketState = "pre" | "open" | "post" | "closed" | "unknown";

export interface Quote {
  symbol: string;
  name: string | null;
  currency: string | null;
  price: number;
  change: number | null;
  changePercent: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  priceTime: string | null;
  marketState: MarketState;
  delayMinutes: number | null;
  /** Provider that supplied this quote ("yahoo", or "alpaca" when Yahoo is down). */
  source?: string;
}

export interface QuotesResponse {
  provider: string;
  serverTime: string;
  quotes: Quote[];
  notFound: string[];
  unavailable: string[];
  asOf: string | null;
  upstream: { ok: boolean; error: string | null; retryInMs: number };
}

export interface SymbolValidation {
  symbol: string;
  valid: boolean;
  name?: string | null;
  reason?: "bad_format" | "not_found" | "no_price";
}

export type Side = "long" | "short";
export type LevelKind = "stop" | "target";
/** armed: watching · triggered: fired, won't fire again until re-armed · disarmed: paused by user */
export type LevelState = "armed" | "triggered" | "disarmed";

export interface Level {
  value: number;
  state: LevelState;
}

export interface WatchItem {
  symbol: string;
  name: string | null;
  side: Side;
  stop: Level | null;
  target: Level | null;
}

export interface AlertEvent {
  id: string;
  symbol: string;
  side: Side;
  kind: LevelKind;
  level: number;
  price: number;
  at: string; // ISO
  /** Cloud mode: who detected the crossing (this or another browser, or the server's minute check). */
  origin?: "browser" | "server";
}
