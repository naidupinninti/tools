/**
 * One recording pass: collect the tickers to record (every allowed user's
 * watchlist, combined), fetch all quotes in ONE provider
 * call, and upsert one row per ticker for the current UTC minute.
 * Only quotes whose market is in the regular session are recorded, so
 * holidays, early closes and pre/post-market minutes are skipped even though
 * the scheduler fires on a fixed weekday 9:00–16:00 ET timetable.
 */
import { ProviderError, type MarketDataProvider, type Quote } from "./providers/types.js";
import type { TickRow, TickStore } from "./storage/types.js";

export interface RecorderDeps {
  /** Tickers to record this minute (de-duplicated, capped). */
  symbols: () => Promise<string[]>;
  provider: MarketDataProvider;
  ticks: TickStore;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  retries?: number; // extra attempts after a retryable provider error
  retryBaseMs?: number;
  /** Bucket to record into; defaults to the minute in which the run starts. */
  minute?: Date;
  /**
   * Called with the regular-session quotes of this run (server-side alerts).
   * Returns how many alerts fired. Its failure never stops the recording.
   */
  onOpenQuotes?: (quotes: Quote[]) => Promise<number>;
}

export type RecordResult =
  | { status: "empty_watchlist" }
  | { status: "market_closed"; symbols: number }
  | { status: "recorded"; minute: string; recorded: string[]; skipped: string[]; missing: string[]; alertsFired?: number };

export function floorToMinute(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
}

export function toTickRow(q: Quote, minute: Date, recordedAt: Date): TickRow {
  return {
    symbol: q.symbol,
    minute_ts: minute,
    price: q.price,
    change: q.change,
    change_pct: q.changePercent,
    day_high: q.dayHigh,
    day_low: q.dayLow,
    volume: q.volume,
    market_state: q.marketState,
    price_time: q.priceTime ? new Date(q.priceTime) : null,
    currency: q.currency,
    source: q.source ?? null,
    recorded_at: recordedAt,
  };
}

/**
 * The recorder's tickers: the union of the watchlists of users who may use the
 * app right now, sorted, at most `max` (one provider call has to fetch them all).
 */
export function recordedSymbols(
  rows: { userId: string; symbol: string }[],
  isAllowed: (userId: string) => boolean,
  max: number,
): { symbols: string[]; dropped: number } {
  const all = [...new Set(rows.filter((r) => isAllowed(r.userId)).map((r) => r.symbol))].sort();
  return { symbols: all.slice(0, max), dropped: Math.max(0, all.length - max) };
}

export async function recordOnce(deps: RecorderDeps): Promise<RecordResult> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const retries = deps.retries ?? 2;
  const base = deps.retryBaseMs ?? 2_000;

  // Fix the minute up front so retries inside this run land in the same bucket.
  const minute = deps.minute ?? floorToMinute(now());

  const symbols = await deps.symbols();
  if (symbols.length === 0) return { status: "empty_watchlist" };

  let quotes: Quote[] = [];
  for (let attempt = 0; ; attempt++) {
    try {
      quotes = await deps.provider.getQuote(symbols);
      break;
    } catch (err) {
      const retryable = err instanceof ProviderError ? err.retryable : true;
      if (!retryable || attempt >= retries) throw err;
      await sleep(base * 2 ** attempt);
    }
  }

  const open = quotes.filter((q) => q.marketState === "open");
  if (open.length === 0) return { status: "market_closed", symbols: symbols.length };

  // Alerts first: they matter more than a missed row, and use the same quotes.
  let alertsFired: number | undefined;
  if (deps.onOpenQuotes) {
    try {
      alertsFired = await deps.onOpenQuotes(open);
    } catch (err) {
      console.error(JSON.stringify({ severity: "ERROR", message: "alert check failed", error: err instanceof Error ? err.message : String(err) }));
      alertsFired = 0;
    }
  }

  const recordedAt = now();
  await deps.ticks.upsert(minute, open.map((q) => toTickRow(q, minute, recordedAt)));

  const got = new Set(quotes.map((q) => q.symbol));
  return {
    status: "recorded",
    minute: minute.toISOString(),
    recorded: open.map((q) => q.symbol),
    skipped: quotes.filter((q) => q.marketState !== "open").map((q) => q.symbol),
    missing: symbols.filter((s) => !got.has(s)),
    ...(alertsFired !== undefined ? { alertsFired } : {}),
  };
}

export type GuardedResult = RecordResult | { status: "busy" } | { status: "already_recorded"; minute: string };

/**
 * Wraps recordOnce so that, within one process, only one run is in flight and
 * each UTC minute is recorded at most once (scheduler retries or overlapping
 * calls become no-ops). Deploy with max-instances=1 so this is global.
 */
export function createGuardedRecorder(deps: RecorderDeps) {
  const now = deps.now ?? (() => new Date());
  let running = false;
  let lastMinute: number | null = null;

  return async function record(): Promise<GuardedResult> {
    if (running) return { status: "busy" };
    const minute = floorToMinute(now()).getTime();
    if (lastMinute === minute) return { status: "already_recorded", minute: new Date(minute).toISOString() };
    running = true;
    try {
      const result = await recordOnce({ ...deps, minute: new Date(minute) });
      if (result.status === "recorded") lastMinute = minute;
      return result;
    } finally {
      running = false;
    }
  };
}
