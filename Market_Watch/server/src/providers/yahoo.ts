/**
 * Yahoo Finance adapter (via the community `yahoo-finance2` library).
 *
 * Yahoo has NO official public API. Everything Yahoo-specific — field names,
 * market-state codes, error shapes — is isolated in this file.
 *
 * Assumptions about the upstream response (checked against yahoo-finance2
 * v4.0.6 type definitions and a live call on 2026-12-20):
 *  - `quote([...])` returns an array with one entry per KNOWN symbol; unknown
 *    symbols are omitted (no error). Delisted symbols (quoteType "NONE") are
 *    filtered out by the library, so they look the same as unknown symbols.
 *  - `marketState` is one of REGULAR | PRE | PREPRE | POST | POSTPOST | CLOSED.
 *  - Timestamps arrive as Date objects (the library coerces them); we also
 *    accept epoch seconds / ISO strings in case that changes.
 *  - Fields can be missing outside market hours, so everything except
 *    `symbol` is treated as optional.
 * We call with `validateResult: false` so that Yahoo adding/renaming a field
 * does not break every request; the mapping below copes with gaps instead.
 */
import YahooFinance from "yahoo-finance2";
import {
  ProviderError,
  type MarketDataProvider,
  type MarketState,
  type Quote,
  type SymbolValidation,
} from "./types.js";

/** The slice of yahoo-finance2 we use — lets tests inject a fake. */
export interface YahooQuoteClient {
  quote(
    symbols: string[],
    queryOptions?: Record<string, unknown>,
    moduleOptions?: { validateResult?: boolean },
  ): Promise<unknown>;
}

type Raw = Record<string, unknown>;

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function toDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "number" && Number.isFinite(v)) {
    // Yahoo's raw API uses epoch seconds; ms values are > 1e12.
    return new Date(v < 1e12 ? v * 1000 : v);
  }
  if (typeof v === "string") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function mapMarketState(raw: unknown): MarketState {
  switch (raw) {
    case "REGULAR":
      return "open";
    case "PRE":
    case "PREPRE":
      return "pre";
    case "POST":
    case "POSTPOST":
      return "post";
    case "CLOSED":
      return "closed";
    default:
      return "unknown";
  }
}

/**
 * Picks the most recent trade among regular / pre / post sessions so that
 * alerts react to extended-hours trading too. Returns null if no price at all.
 */
function latestTrade(q: Raw): { price: number; time: Date | null } | null {
  const candidates = [
    { price: num(q.regularMarketPrice), time: toDate(q.regularMarketTime) },
    { price: num(q.preMarketPrice), time: toDate(q.preMarketTime) },
    { price: num(q.postMarketPrice), time: toDate(q.postMarketTime) },
  ].filter((c): c is { price: number; time: Date | null } => c.price !== null);
  if (candidates.length === 0) return null;
  // Regular price wins ties / missing timestamps.
  return candidates.reduce((best, c) =>
    c.time && (!best.time || c.time.getTime() > best.time.getTime()) ? c : best,
  );
}

export function mapYahooQuote(q: Raw): Quote | null {
  const symbol = str(q.symbol);
  const trade = latestTrade(q);
  if (!symbol || !trade) return null;

  const prevClose = num(q.regularMarketPreviousClose);
  const change = prevClose !== null ? trade.price - prevClose : num(q.regularMarketChange);
  const changePercent =
    prevClose !== null && prevClose !== 0
      ? (change! / prevClose) * 100
      : num(q.regularMarketChangePercent);

  return {
    symbol: symbol.toUpperCase(),
    name: str(q.longName) ?? str(q.shortName) ?? str(q.displayName),
    currency: str(q.currency),
    price: trade.price,
    change,
    changePercent,
    dayHigh: num(q.regularMarketDayHigh) ?? num(q.dayHigh),
    dayLow: num(q.regularMarketDayLow) ?? num(q.dayLow),
    volume: num(q.regularMarketVolume) ?? num(q.volume),
    priceTime: trade.time ? trade.time.toISOString() : null,
    marketState: mapMarketState(q.marketState),
    delayMinutes: num(q.exchangeDataDelayedBy),
  };
}

/** Converts whatever yahoo-finance2 / fetch threw into a ProviderError. */
export function toProviderError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  const e = err as { name?: string; code?: unknown; message?: string; cause?: unknown };
  const status = typeof e?.code === "number" ? e.code : undefined;
  const message = e?.message ?? String(err);
  if (status !== undefined) {
    return new ProviderError(`Yahoo HTTP ${status}: ${message}`, status === 429 || status >= 500, status);
  }
  // fetch() network failures surface as TypeError ("fetch failed") with a cause.
  if (e?.name === "TypeError" || e?.cause) {
    return new ProviderError(`Network error reaching Yahoo: ${message}`, true);
  }
  // Schema/validation or programming errors: not helped by retrying fast,
  // but still treat as retryable so the UI keeps trying with backoff.
  return new ProviderError(`Yahoo error: ${message}`, true);
}

export class YahooProvider implements MarketDataProvider {
  readonly name = "yahoo";
  private readonly client: YahooQuoteClient;

  constructor(client?: YahooQuoteClient) {
    this.client =
      client ??
      (new YahooFinance({ suppressNotices: ["yahooSurvey"] }) as unknown as YahooQuoteClient);
  }

  async getQuote(symbols: string[]): Promise<Quote[]> {
    if (symbols.length === 0) return [];
    let raw: unknown;
    try {
      raw = await this.client.quote(symbols, { return: "array" }, { validateResult: false });
    } catch (err) {
      throw toProviderError(err);
    }
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list
      .map((q) => (q && typeof q === "object" ? mapYahooQuote(q as Raw) : null))
      .filter((q): q is Quote => q !== null);
  }

  async validateSymbol(symbol: string): Promise<SymbolValidation> {
    const s = symbol.toUpperCase();
    let raw: unknown;
    try {
      raw = await this.client.quote([s], { return: "array" }, { validateResult: false });
    } catch (err) {
      throw toProviderError(err);
    }
    const hit = (Array.isArray(raw) ? raw : []).find(
      (q) => q && typeof q === "object" && str((q as Raw).symbol)?.toUpperCase() === s,
    ) as Raw | undefined;
    if (!hit) return { symbol: s, valid: false, reason: "not_found" };
    const mapped = mapYahooQuote(hit);
    if (!mapped) return { symbol: s, valid: false, reason: "no_price" };
    return { symbol: s, valid: true, name: mapped.name };
  }
}
