/** Persistence contracts, kept separate so storage can be swapped or mocked. */

export interface WatchlistEntry {
  symbol: string;
  name: string | null;
}

export interface WatchlistStore {
  /** Ordered watchlist. */
  list(): Promise<WatchlistEntry[]>;
  /** Replaces the whole watchlist atomically. */
  replace(entries: WatchlistEntry[]): Promise<void>;
}

/** One snapshot of a ticker's quote, bucketed to a UTC minute. */
export interface TickRow {
  symbol: string;
  minute_ts: Date; // start of the minute (UTC), part of the unique key with symbol
  price: number;
  change: number | null;
  change_pct: number | null;
  day_high: number | null;
  day_low: number | null;
  volume: number | null;
  market_state: string;
  price_time: Date | null; // provider's timestamp of the trade behind `price`
  currency: string | null;
  recorded_at: Date;
}

export interface TickStore {
  /** Writes rows for one minute; re-running for the same minute overwrites, never duplicates. */
  upsert(minute: Date, rows: TickRow[]): Promise<void>;
}
