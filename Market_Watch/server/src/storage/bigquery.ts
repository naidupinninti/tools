/**
 * BigQuery-backed stores. Tables are created by infra/setup.sh:
 *   <dataset>.watchlist    (user_id, symbol, name, position, updated_at), one list per user
 *   <dataset>.price_ticks  partitioned by DAY(minute_ts), clustered by symbol,
 *                          no expiration, unique per (symbol, minute_ts) via MERGE.
 * All writes use DML (not streaming inserts) so rows are immediately
 * updatable and the MERGE keeps the table duplicate-free.
 */
import type { HistoryBucket, HistoryStore, RecordedBar, TickRow, TickStore, WatchlistEntry, WatchlistStore } from "./types.js";

/** The slice of @google-cloud/bigquery we use (lets tests inject a fake). */
export interface BigQueryLike {
  query(options: {
    query: string;
    params?: Record<string, unknown>;
    types?: Record<string, unknown>;
    location?: string;
  }): Promise<[unknown[], ...unknown[]]>;
}

export interface BigQueryTarget {
  projectId: string;
  dataset: string;
  location: string;
}

export const table = (t: BigQueryTarget, name: string) => `\`${t.projectId}.${t.dataset}.${name}\``;

export class BigQueryWatchlistStore implements WatchlistStore {
  // Watchlist writes run one at a time: two users saving at once would be two
  // transactions on one table, and BigQuery aborts one of them.
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async list(userId: string): Promise<WatchlistEntry[]> {
    const [rows] = await this.bq.query({
      query: `SELECT symbol, name FROM ${table(this.target, "watchlist")} WHERE user_id = @user_id ORDER BY position`,
      params: { user_id: userId },
      types: { user_id: "STRING" },
      location: this.target.location,
    });
    return (rows as { symbol: string; name: string | null }[]).map((r) => ({ symbol: r.symbol, name: r.name ?? null }));
  }

  replace(userId: string, entries: WatchlistEntry[]): Promise<void> {
    const t = table(this.target, "watchlist");
    const write = async () => {
      await this.bq.query({
        query: `BEGIN TRANSACTION;
DELETE FROM ${t} WHERE user_id = @user_id;
INSERT INTO ${t} (user_id, symbol, name, position, updated_at)
  SELECT @user_id, e.symbol, e.name, e.position, CURRENT_TIMESTAMP() FROM UNNEST(@entries) AS e;
COMMIT TRANSACTION;`,
        params: { user_id: userId, entries: entries.map((e, position) => ({ symbol: e.symbol, name: e.name, position })) },
        types: { user_id: "STRING", entries: [{ symbol: "STRING", name: "STRING", position: "INT64" }] },
        location: this.target.location,
      });
    };
    const p = this.writes.then(write, write);
    this.writes = p.catch(() => undefined);
    return p;
  }

  async listAll(): Promise<{ userId: string; symbol: string }[]> {
    const [rows] = await this.bq.query({
      query: `SELECT DISTINCT user_id, symbol FROM ${table(this.target, "watchlist")} WHERE user_id IS NOT NULL`,
      location: this.target.location,
    });
    return (rows as { user_id: string; symbol: string }[]).map((r) => ({ userId: r.user_id, symbol: r.symbol }));
  }
}

const TICK_TYPES = {
  symbol: "STRING",
  minute_ts: "TIMESTAMP",
  price: "FLOAT64",
  change: "FLOAT64",
  change_pct: "FLOAT64",
  day_high: "FLOAT64",
  day_low: "FLOAT64",
  volume: "INT64",
  market_state: "STRING",
  price_time: "TIMESTAMP",
  currency: "STRING",
  source: "STRING",
  recorded_at: "TIMESTAMP",
};
const TICK_COLUMNS = Object.keys(TICK_TYPES);

export function buildTickMergeSql(target: BigQueryTarget): string {
  const updates = TICK_COLUMNS.filter((c) => c !== "symbol" && c !== "minute_ts")
    .map((c) => `${c} = S.${c}`)
    .join(", ");
  // `T.minute_ts = @minute` lets BigQuery prune to a single partition.
  return `MERGE ${table(target, "price_ticks")} T
USING (SELECT * FROM UNNEST(@rows)) S
ON T.minute_ts = @minute AND T.symbol = S.symbol AND T.minute_ts = S.minute_ts
WHEN MATCHED THEN UPDATE SET ${updates}
WHEN NOT MATCHED THEN INSERT (${TICK_COLUMNS.join(", ")}) VALUES (${TICK_COLUMNS.map((c) => `S.${c}`).join(", ")})`;
}

export class BigQueryTickStore implements TickStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async upsert(minute: Date, rows: TickRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.bq.query({
      query: buildTickMergeSql(this.target),
      params: {
        minute,
        rows: rows.map((r) => ({ ...r, volume: r.volume === null ? null : Math.round(r.volume) })),
      },
      types: { minute: "TIMESTAMP", rows: [TICK_TYPES] },
      location: this.target.location,
    });
  }
}

/** BigQuery returns TIMESTAMP as `{ value: string }`; accept that, strings and Dates. */
export function bqTime(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  const raw = typeof v === "object" && "value" in (v as object) ? (v as { value: unknown }).value : v;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Group-key expression per bucket. Built only from fixed strings, never user input. */
export function bucketKeySql(bucket: HistoryBucket): string {
  const nyDay = `DATE(minute_ts, "America/New_York")`;
  switch (bucket.kind) {
    case "minutes":
      return "TIMESTAMP_SECONDS(DIV(UNIX_SECONDS(minute_ts), @bucket_seconds) * @bucket_seconds)";
    case "day":
      return nyDay;
    case "week":
      return `DATE_TRUNC(${nyDay}, WEEK(MONDAY))`;
    case "month":
      return `DATE_TRUNC(${nyDay}, MONTH)`;
  }
}

export function buildHistorySql(target: BigQueryTarget, bucket: HistoryBucket): string {
  // The minute_ts range filter prunes partitions; the view removes any duplicate minute.
  return `SELECT
  MIN(minute_ts) AS t,
  ARRAY_AGG(price ORDER BY minute_ts LIMIT 1)[OFFSET(0)] AS open,
  MAX(price) AS high,
  MIN(price) AS low,
  ARRAY_AGG(price ORDER BY minute_ts DESC LIMIT 1)[OFFSET(0)] AS close,
  ARRAY_AGG(price - change IGNORE NULLS ORDER BY minute_ts LIMIT 1)[SAFE_OFFSET(0)] AS prev_close
FROM ${table(target, "price_ticks_clean")}
WHERE symbol = @symbol AND minute_ts BETWEEN @start AND @end
GROUP BY ${bucketKeySql(bucket)}
ORDER BY t`;
}

export class BigQueryHistoryStore implements HistoryStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async coverage(symbol: string): Promise<{ first: Date | null; last: Date | null }> {
    // Reads only the symbol and minute_ts columns; the table is clustered by symbol.
    const [rows] = await this.bq.query({
      query: `SELECT MIN(minute_ts) AS first, MAX(minute_ts) AS last FROM ${table(this.target, "price_ticks")} WHERE symbol = @symbol`,
      params: { symbol },
      location: this.target.location,
    });
    const r = (rows[0] ?? {}) as { first?: unknown; last?: unknown };
    return { first: bqTime(r.first), last: bqTime(r.last) };
  }

  async bars(symbol: string, start: Date, end: Date, bucket: HistoryBucket): Promise<RecordedBar[]> {
    const params: Record<string, unknown> = { symbol, start, end };
    const types: Record<string, unknown> = { symbol: "STRING", start: "TIMESTAMP", end: "TIMESTAMP" };
    if (bucket.kind === "minutes") {
      params.bucket_seconds = bucket.minutes * 60;
      types.bucket_seconds = "INT64";
    }
    const [rows] = await this.bq.query({ query: buildHistorySql(this.target, bucket), params, types, location: this.target.location });
    const out: RecordedBar[] = [];
    for (const raw of rows as Record<string, unknown>[]) {
      const t = bqTime(raw.t);
      if (!t || typeof raw.close !== "number") continue;
      out.push({
        t,
        open: Number(raw.open),
        high: Number(raw.high),
        low: Number(raw.low),
        close: raw.close,
        prevClose: typeof raw.prev_close === "number" ? raw.prev_close : null,
      });
    }
    return out;
  }
}
