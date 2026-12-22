/**
 * Primary + backup MarketDataProvider (Yahoo first, Alpaca when Yahoo fails).
 *
 * Rules:
 *  - Every call goes to the primary. If it fails with an OUTAGE (a retryable
 *    ProviderError — 429, 5xx, network — or any unexpected error), the same
 *    call is retried on the backup straight away.
 *  - After `failuresToStick` outages in a row the backup is used directly for
 *    `stickMs`, so a dead primary isn't waited on every refresh; then the
 *    primary is tried again.
 *  - Non-outage errors (unknown symbol, bad request) are returned as-is: they
 *    would fail on the backup too, and must not trigger a switch.
 *  - If the backup also fails, the primary's error is reported.
 * Quotes and history are tagged with the `source` that actually served them.
 */
import {
  ProviderError,
  type HistoryRequest,
  type HistoryResult,
  type MarketDataProvider,
  type Quote,
  type QuoteBatch,
  type SymbolValidation,
} from "./types.js";

export interface FailoverOptions {
  failuresToStick?: number;
  stickMs?: number;
  now?: () => number;
}

const isOutage = (err: unknown) => !(err instanceof ProviderError) || err.retryable;

const batchOf = async (p: MarketDataProvider, symbols: string[]): Promise<QuoteBatch> =>
  p.getQuoteBatch ? p.getQuoteBatch(symbols) : { quotes: await p.getQuote(symbols), unavailable: [] };

const tag = (quotes: Quote[], source: string) => quotes.map((q) => ({ ...q, source }));

export class FailoverProvider implements MarketDataProvider {
  readonly name: string;
  private failures = 0;
  private backupUntil = 0;
  private readonly failuresToStick: number;
  private readonly stickMs: number;
  private readonly now: () => number;

  constructor(
    private readonly primary: MarketDataProvider,
    private readonly backup: MarketDataProvider,
    opts: FailoverOptions = {},
  ) {
    this.name = primary.name;
    this.failuresToStick = opts.failuresToStick ?? 3;
    this.stickMs = opts.stickMs ?? 5 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** Which source the next call will try first (for status displays/tests). */
  get active(): string {
    return this.now() < this.backupUntil ? this.backup.name : this.primary.name;
  }

  private async run<T>(op: (p: MarketDataProvider) => Promise<T>): Promise<{ value: T; source: string }> {
    if (this.now() < this.backupUntil) {
      try {
        return { value: await op(this.backup), source: this.backup.name };
      } catch (err) {
        if (!isOutage(err)) throw err;
        // Backup is down too: give the primary a chance before giving up.
      }
    }
    try {
      const value = await op(this.primary);
      this.failures = 0;
      this.backupUntil = 0;
      return { value, source: this.primary.name };
    } catch (primaryErr) {
      if (!isOutage(primaryErr)) throw primaryErr;
      this.failures += 1;
      if (this.failures >= this.failuresToStick) this.backupUntil = this.now() + this.stickMs;
      try {
        return { value: await op(this.backup), source: this.backup.name };
      } catch (backupErr) {
        const b = backupErr instanceof Error ? backupErr.message : String(backupErr);
        const p = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        throw new ProviderError(`${p} (backup ${this.backup.name} also failed: ${b})`, true);
      }
    }
  }

  async getQuoteBatch(symbols: string[]): Promise<QuoteBatch> {
    const { value, source } = await this.run((p) => batchOf(p, symbols));
    return { quotes: tag(value.quotes, source), unavailable: value.unavailable };
  }

  async getQuote(symbols: string[]): Promise<Quote[]> {
    return (await this.getQuoteBatch(symbols)).quotes;
  }

  async validateSymbol(symbol: string): Promise<SymbolValidation> {
    return (await this.run((p) => p.validateSymbol(symbol))).value;
  }

  async getHistory(symbol: string, req: HistoryRequest): Promise<HistoryResult> {
    const { value, source } = await this.run((p) => {
      if (!p.getHistory) throw new ProviderError(`${p.name} has no price history`, true);
      return p.getHistory(symbol, req);
    });
    return { ...value, source };
  }
}
