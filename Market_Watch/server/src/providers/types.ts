/**
 * Provider-neutral market-data contract. The frontend only ever sees these
 * shapes, so swapping Yahoo for Polygon/Finnhub/Alpaca means writing a new
 * adapter that implements MarketDataProvider — no frontend changes.
 */

export type MarketState = "pre" | "open" | "post" | "closed" | "unknown";

export interface Quote {
  symbol: string;
  name: string | null;
  currency: string | null;
  /** Most recent trade price across regular + extended sessions. Alerts evaluate against this. */
  price: number;
  /** Change vs previous close (computed from `price` when previous close is known). */
  change: number | null;
  changePercent: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  volume: number | null;
  /** ISO timestamp of the trade that produced `price`. */
  priceTime: string | null;
  marketState: MarketState;
  /** Exchange delay in minutes as reported by the provider (0 = real-time). */
  delayMinutes: number | null;
  /** Which provider supplied this quote (set when a backup source is configured). */
  source?: string;
}

export type InvalidReason = "bad_format" | "not_found" | "no_price";

export interface SymbolValidation {
  symbol: string;
  valid: boolean;
  name?: string | null;
  reason?: InvalidReason;
}

/** One OHLC bar of price history; `t` is the bar's start. */
export interface HistoryBar {
  t: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface HistoryRequest {
  from: Date;
  to?: Date;
  /** 1m | 5m | 30m | 1d | 1wk | 1mo */
  interval: string;
}

export interface HistoryResult {
  bars: HistoryBar[];
  /** Close of the session before the latest one, when the provider reports it. */
  previousClose: number | null;
  currency: string | null;
  /** Which provider supplied the bars (set when a backup source is configured). */
  source?: string;
}

/** A quote batch that can also say which symbols could not be served right now. */
export interface QuoteBatch {
  quotes: Quote[];
  /**
   * Symbols the serving provider cannot quote at all (e.g. an index on a
   * US-stocks-only backup). Not "not found": the caller should keep showing
   * older data for them rather than calling them invalid.
   */
  unavailable: string[];
}

export interface MarketDataProvider {
  readonly name: string;
  /**
   * Fetch quotes for all symbols in ONE upstream request.
   * Symbols the provider doesn't know (invalid / delisted) are simply absent
   * from the result. Throws ProviderError on upstream failure.
   */
  getQuote(symbols: string[]): Promise<Quote[]>;
  validateSymbol(symbol: string): Promise<SymbolValidation>;
  /**
   * Regular-session price history (no pre/post market). Optional: providers
   * without it simply have no online history fallback. Throws ProviderError
   * with status 404 for unknown symbols.
   */
  getHistory?(symbol: string, req: HistoryRequest): Promise<HistoryResult>;
  /** Optional richer form of getQuote; QuoteService prefers it when present. */
  getQuoteBatch?(symbols: string[]): Promise<QuoteBatch>;
}

/** Normalized upstream failure so the caching layer can decide on backoff. */
export class ProviderError extends Error {
  constructor(
    message: string,
    /** true for 429, 5xx and network failures — worth retrying later. */
    public readonly retryable: boolean,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
