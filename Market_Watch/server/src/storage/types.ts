/** Persistence contracts, kept separate so storage can be swapped or mocked. */

export interface WatchlistEntry {
  symbol: string;
  name: string | null;
}

/** Each user has their own watchlist; `userId` is the user's lower-case email. */
export interface WatchlistStore {
  /** One user's ordered watchlist. */
  list(userId: string): Promise<WatchlistEntry[]>;
  /** Replaces one user's whole watchlist atomically. */
  replace(userId: string, entries: WatchlistEntry[]): Promise<void>;
  /** Every user's tickers (the recorder captures their union). */
  listAll(): Promise<{ userId: string; symbol: string }[]>;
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
  /** Provider that supplied the quote (yahoo, or alpaca when Yahoo was down). */
  source: string | null;
  recorded_at: Date;
}

export interface TickStore {
  /** Writes rows for one minute; re-running for the same minute overwrites, never duplicates. */
  upsert(minute: Date, rows: TickRow[]): Promise<void>;
}

/** One chart point aggregated from recorded ticks. `t` is the first recorded minute in the bucket. */
export interface RecordedBar {
  t: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Previous session close implied by the first tick (price − change), if recorded. */
  prevClose: number | null;
}

export type HistoryBucket = { kind: "minutes"; minutes: number } | { kind: "day" } | { kind: "week" } | { kind: "month" };

export interface HistoryStore {
  /** First and last recorded minute for a symbol (nulls if never recorded). */
  coverage(symbol: string): Promise<{ first: Date | null; last: Date | null }>;
  /** Recorded prices in [start, end], one bar per bucket, oldest first. */
  bars(symbol: string, start: Date, end: Date, bucket: HistoryBucket): Promise<RecordedBar[]>;
}
