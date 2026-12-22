/**
 * BigQuery persistence for server-side alerts and Web Push devices. Tables are
 * created by infra/setup.sh (schemas in infra/schema/):
 *   <dataset>.alerts              one row per ticker with alert levels
 *   <dataset>.alert_events        alert history (newest 50 are shown)
 *   <dataset>.push_subscriptions  one row per device with alerts turned on
 * `at` is a reserved word in BigQuery SQL, so it is always quoted.
 * All writes are DML with typed parameters. Reads happen once at startup; the
 * running service keeps the state in memory (see alerts/alertService.ts).
 */
import type { AlertEvent, AlertItem, AlertStore, Level, LevelState, Side } from "../alerts/types.js";
import type { StoredSubscription, SubscriptionStore } from "../push/pushService.js";
import { bqTime, table, type BigQueryLike, type BigQueryTarget } from "./bigquery.js";

type Row = Record<string, unknown>;

const level = (value: unknown, state: unknown): Level | null =>
  typeof value === "number" && typeof state === "string" ? { value, state: state as LevelState } : null;

const iso = (v: unknown) => (bqTime(v) ?? new Date(0)).toISOString();

export class BigQueryAlertStore implements AlertStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  private q(query: string, params?: Record<string, unknown>, types?: Record<string, unknown>) {
    return this.bq.query({ query, params, types, location: this.target.location });
  }

  async loadAlerts(): Promise<AlertItem[]> {
    const [rows] = await this.q(
      `SELECT symbol, side, stop_level, stop_state, target_level, target_state, updated_at FROM ${table(this.target, "alerts")}`,
    );
    return (rows as Row[]).map((r) => ({
      symbol: String(r.symbol),
      side: r.side as Side,
      stop: level(r.stop_level, r.stop_state),
      target: level(r.target_level, r.target_state),
      updatedAt: iso(r.updated_at),
    }));
  }

  async saveAlert(item: AlertItem): Promise<void> {
    await this.q(
      `MERGE ${table(this.target, "alerts")} T
USING (SELECT @symbol AS symbol) S ON T.symbol = S.symbol
WHEN MATCHED THEN UPDATE SET side = @side, stop_level = @stop_level, stop_state = @stop_state,
  target_level = @target_level, target_state = @target_state, updated_at = @updated_at
WHEN NOT MATCHED THEN INSERT (symbol, side, stop_level, stop_state, target_level, target_state, updated_at)
  VALUES (@symbol, @side, @stop_level, @stop_state, @target_level, @target_state, @updated_at)`,
      {
        symbol: item.symbol,
        side: item.side,
        stop_level: item.stop?.value ?? null,
        stop_state: item.stop?.state ?? null,
        target_level: item.target?.value ?? null,
        target_state: item.target?.state ?? null,
        updated_at: new Date(item.updatedAt),
      },
      {
        symbol: "STRING",
        side: "STRING",
        stop_level: "FLOAT64",
        stop_state: "STRING",
        target_level: "FLOAT64",
        target_state: "STRING",
        updated_at: "TIMESTAMP",
      },
    );
  }

  async deleteAlerts(symbols: string[]): Promise<void> {
    if (!symbols.length) return;
    await this.q(`DELETE FROM ${table(this.target, "alerts")} WHERE symbol IN UNNEST(@symbols)`, { symbols }, { symbols: ["STRING"] });
  }

  async appendEvent(e: AlertEvent): Promise<void> {
    await this.q(
      `INSERT INTO ${table(this.target, "alert_events")} (id, symbol, side, kind, level, price, \`at\`, origin)
VALUES (@id, @symbol, @side, @kind, @level, @price, @at, @origin)`,
      { ...e, at: new Date(e.at) },
      { id: "STRING", symbol: "STRING", side: "STRING", kind: "STRING", level: "FLOAT64", price: "FLOAT64", at: "TIMESTAMP", origin: "STRING" },
    );
  }

  async recentEvents(limit: number): Promise<AlertEvent[]> {
    const [rows] = await this.q(
      `SELECT id, symbol, side, kind, level, price, \`at\`, origin FROM ${table(this.target, "alert_events")} ORDER BY \`at\` DESC LIMIT @limit`,
      { limit },
      { limit: "INT64" },
    );
    return (rows as Row[]).map((r) => ({
      id: String(r.id),
      symbol: String(r.symbol),
      side: r.side as Side,
      kind: r.kind as AlertEvent["kind"],
      level: Number(r.level),
      price: Number(r.price),
      at: iso(r.at),
      origin: r.origin as AlertEvent["origin"],
    }));
  }

  async clearEvents(): Promise<void> {
    await this.q(`DELETE FROM ${table(this.target, "alert_events")} WHERE TRUE`);
  }
}

export class BigQuerySubscriptionStore implements SubscriptionStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async list(): Promise<StoredSubscription[]> {
    const [rows] = await this.bq.query({
      query: `SELECT endpoint, p256dh, auth, user_agent, created_at FROM ${table(this.target, "push_subscriptions")}`,
      location: this.target.location,
    });
    return (rows as Row[]).map((r) => ({
      endpoint: String(r.endpoint),
      keys: { p256dh: String(r.p256dh), auth: String(r.auth) },
      userAgent: (r.user_agent as string | null) ?? null,
      createdAt: iso(r.created_at),
    }));
  }

  async save(s: StoredSubscription): Promise<void> {
    await this.bq.query({
      query: `MERGE ${table(this.target, "push_subscriptions")} T
USING (SELECT @endpoint AS endpoint) S ON T.endpoint = S.endpoint
WHEN MATCHED THEN UPDATE SET p256dh = @p256dh, auth = @auth, user_agent = @user_agent
WHEN NOT MATCHED THEN INSERT (endpoint, p256dh, auth, user_agent, created_at)
  VALUES (@endpoint, @p256dh, @auth, @user_agent, @created_at)`,
      params: { endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, user_agent: s.userAgent, created_at: new Date(s.createdAt) },
      types: { endpoint: "STRING", p256dh: "STRING", auth: "STRING", user_agent: "STRING", created_at: "TIMESTAMP" },
      location: this.target.location,
    });
  }

  async delete(endpoint: string): Promise<void> {
    await this.bq.query({
      query: `DELETE FROM ${table(this.target, "push_subscriptions")} WHERE endpoint = @endpoint`,
      params: { endpoint },
      types: { endpoint: "STRING" },
      location: this.target.location,
    });
  }
}
