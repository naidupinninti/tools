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
}

export type InvalidReason = "bad_format" | "not_found" | "no_price";

export interface SymbolValidation {
  symbol: string;
  valid: boolean;
  name?: string | null;
  reason?: InvalidReason;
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
