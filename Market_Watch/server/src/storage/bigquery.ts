/**
 * BigQuery-backed stores. Tables are created by infra/setup.sh:
 *   <dataset>.watchlist    (symbol, name, position, updated_at)
 *   <dataset>.price_ticks  partitioned by DAY(minute_ts), clustered by symbol,
 *                          no expiration, unique per (symbol, minute_ts) via MERGE.
 * All writes use DML (not streaming inserts) so rows are immediately
 * updatable and the MERGE keeps the table duplicate-free.
 */
import type { TickRow, TickStore, WatchlistEntry, WatchlistStore } from "./types.js";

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

const table = (t: BigQueryTarget, name: string) => `\`${t.projectId}.${t.dataset}.${name}\``;

export class BigQueryWatchlistStore implements WatchlistStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async list(): Promise<WatchlistEntry[]> {
    const [rows] = await this.bq.query({
      query: `SELECT symbol, name FROM ${table(this.target, "watchlist")} ORDER BY position`,
      location: this.target.location,
    });
    return (rows as { symbol: string; name: string | null }[]).map((r) => ({ symbol: r.symbol, name: r.name ?? null }));
  }

  async replace(entries: WatchlistEntry[]): Promise<void> {
    const t = table(this.target, "watchlist");
    await this.bq.query({
      query: `BEGIN TRANSACTION;
DELETE FROM ${t} WHERE TRUE;
INSERT INTO ${t} (symbol, name, position, updated_at)
  SELECT e.symbol, e.name, e.position, CURRENT_TIMESTAMP() FROM UNNEST(@entries) AS e;
COMMIT TRANSACTION;`,
      params: { entries: entries.map((e, position) => ({ symbol: e.symbol, name: e.name, position })) },
      types: { entries: [{ symbol: "STRING", name: "STRING", position: "INT64" }] },
      location: this.target.location,
    });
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
