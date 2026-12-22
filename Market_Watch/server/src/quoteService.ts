/**
 * Sits between the HTTP layer and a MarketDataProvider:
 *  - batches every symbol that needs refreshing into ONE upstream call,
 *  - caches each symbol's quote (or "not found") for CACHE_TTL,
 *  - backs off exponentially after upstream failures (429 / 5xx / network),
 *    serving the last known quotes meanwhile,
 *  - collapses concurrent refreshes into a single in-flight request.
 */
import { isWellFormedSymbol } from "./symbols.js";
import { ProviderError, type MarketDataProvider, type Quote, type SymbolValidation } from "./providers/types.js";

interface CacheEntry {
  quote: Quote | null; // null = provider doesn't know this symbol
  fetchedAt: number;
}

export interface QuoteServiceOptions {
  cacheTtlMs: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  now?: () => number;
}

export interface QuotesResult {
  quotes: Quote[];
  /** Symbols the provider reports as unknown (invalid or delisted). */
  notFound: string[];
  /** Symbols with no data at all yet because upstream is failing. */
  unavailable: string[];
  /** When the OLDEST returned data was fetched from upstream (ISO), or null. */
  asOf: string | null;
  upstream: { ok: boolean; error: string | null; retryInMs: number };
}

export class QuoteService {
  private cache = new Map<string, CacheEntry>();
  private failures = 0;
  private backoffUntil = 0;
  private lastError: string | null = null;
  private inflight: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(
    private readonly provider: MarketDataProvider,
    private readonly opts: QuoteServiceOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  /** Current backoff delay for the Nth consecutive failure (1-based). */
  backoffDelay(failures: number): number {
    return Math.min(this.opts.backoffBaseMs * 2 ** (failures - 1), this.opts.backoffMaxMs);
  }

  private needsRefresh(symbols: string[]): string[] {
    const now = this.now();
    return symbols.filter((s) => {
      const e = this.cache.get(s);
      return !e || now - e.fetchedAt >= this.opts.cacheTtlMs;
    });
  }

  private async refresh(symbols: string[]): Promise<void> {
    try {
      const { quotes, unavailable } = this.provider.getQuoteBatch
        ? await this.provider.getQuoteBatch(symbols)
        : { quotes: await this.provider.getQuote(symbols), unavailable: [] as string[] };
      const fetchedAt = this.now();
      const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
      const skip = new Set(unavailable);
      for (const s of symbols) {
        // A symbol the serving (backup) source can't quote is not "not found":
        // keep its last known quote, or leave it uncached ("unavailable").
        if (skip.has(s) && !bySymbol.has(s)) continue;
        this.cache.set(s, { quote: bySymbol.get(s) ?? null, fetchedAt });
      }
      this.failures = 0;
      this.backoffUntil = 0;
      this.lastError = null;
    } catch (err) {
      const pe = err instanceof ProviderError ? err : new ProviderError(String(err), true);
      this.lastError = pe.message;
      if (pe.retryable) {
        this.failures += 1;
        this.backoffUntil = this.now() + this.backoffDelay(this.failures);
      }
    }
  }

  async getQuotes(symbols: string[]): Promise<QuotesResult> {
    // Wait for a refresh already in flight rather than starting a parallel one.
    if (this.inflight) await this.inflight;

    const stale = this.needsRefresh(symbols);
    if (stale.length > 0 && this.now() >= this.backoffUntil) {
      this.inflight = this.refresh(stale);
      try {
        await this.inflight;
      } finally {
        this.inflight = null;
      }
    }

    const quotes: Quote[] = [];
    const notFound: string[] = [];
    const unavailable: string[] = [];
    let oldest: number | null = null;
    for (const s of symbols) {
      const e = this.cache.get(s);
      if (!e) {
        unavailable.push(s);
        continue;
      }
      oldest = oldest === null ? e.fetchedAt : Math.min(oldest, e.fetchedAt);
      if (e.quote) quotes.push(e.quote);
      else notFound.push(s);
    }

    return {
      quotes,
      notFound,
      unavailable,
      asOf: oldest === null ? null : new Date(oldest).toISOString(),
      upstream: {
        ok: this.lastError === null,
        error: this.lastError,
        retryInMs: Math.max(0, this.backoffUntil - this.now()),
      },
    };
  }

  /**
   * Validates many symbols with a single (cached) upstream call.
   * Throws ProviderError if the provider can't be reached — the caller must
   * NOT report symbols as invalid in that case.
   */
  async validateSymbols(symbols: string[]): Promise<SymbolValidation[]> {
    const wellFormed = symbols.filter(isWellFormedSymbol);
    const result = await this.getQuotes(wellFormed);
    if (result.unavailable.length > 0) {
      throw new ProviderError(result.upstream.error ?? "Market data provider unavailable", true);
    }
    const names = new Map(result.quotes.map((q) => [q.symbol, q.name]));
    return symbols.map((symbol): SymbolValidation => {
      if (!isWellFormedSymbol(symbol)) return { symbol, valid: false, reason: "bad_format" };
      if (names.has(symbol)) return { symbol, valid: true, name: names.get(symbol) ?? null };
      return { symbol, valid: false, reason: "not_found" };
    });
  }
}
