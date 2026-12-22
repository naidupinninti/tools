/**
 * BigQuery persistence for server-side alerts and Web Push devices. Tables are
 * created by infra/setup.sh (schemas in infra/schema/):
 *   <dataset>.alerts              one row per (user, ticker) with alert levels
 *   <dataset>.alert_events        alert history (each user's newest 50 are shown)
 *   <dataset>.push_subscriptions  one row per device with alerts turned on, with its user
 * user_id is the user's lower-case email. Rows without one (from before
 * accounts, if setup.sh hasn't assigned them yet) are ignored.
 * `at` is a reserved word in BigQuery SQL, so it is always quoted.
 * All writes are DML with typed parameters. Reads happen once at startup; the
 * running service keeps the state in memory (see alerts/alertService.ts).
 */
import type { AlertEvent, AlertItem, AlertStore, Level, LevelState, Owned, Side } from "../alerts/types.js";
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

  async loadAlerts(): Promise<Owned<AlertItem>[]> {
    const [rows] = await this.q(
      `SELECT user_id, symbol, side, stop_level, stop_state, target_level, target_state, updated_at FROM ${table(this.target, "alerts")}
WHERE user_id IS NOT NULL`,
    );
    return (rows as Row[]).map((r) => ({
      userId: String(r.user_id),
      symbol: String(r.symbol),
      side: r.side as Side,
      stop: level(r.stop_level, r.stop_state),
      target: level(r.target_level, r.target_state),
      updatedAt: iso(r.updated_at),
    }));
  }

  async saveAlert(userId: string, item: AlertItem): Promise<void> {
    await this.q(
      `MERGE ${table(this.target, "alerts")} T
USING (SELECT @user_id AS user_id, @symbol AS symbol) S ON T.user_id = S.user_id AND T.symbol = S.symbol
WHEN MATCHED THEN UPDATE SET side = @side, stop_level = @stop_level, stop_state = @stop_state,
  target_level = @target_level, target_state = @target_state, updated_at = @updated_at
WHEN NOT MATCHED THEN INSERT (user_id, symbol, side, stop_level, stop_state, target_level, target_state, updated_at)
  VALUES (@user_id, @symbol, @side, @stop_level, @stop_state, @target_level, @target_state, @updated_at)`,
      {
        user_id: userId,
        symbol: item.symbol,
        side: item.side,
        stop_level: item.stop?.value ?? null,
        stop_state: item.stop?.state ?? null,
        target_level: item.target?.value ?? null,
        target_state: item.target?.state ?? null,
        updated_at: new Date(item.updatedAt),
      },
      {
        user_id: "STRING",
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

  async deleteAlerts(userId: string, symbols: string[]): Promise<void> {
    if (!symbols.length) return;
    await this.q(
      `DELETE FROM ${table(this.target, "alerts")} WHERE user_id = @user_id AND symbol IN UNNEST(@symbols)`,
      { user_id: userId, symbols },
      { user_id: "STRING", symbols: ["STRING"] },
    );
  }

  async appendEvent(userId: string, e: AlertEvent): Promise<void> {
    await this.q(
      `INSERT INTO ${table(this.target, "alert_events")} (user_id, id, symbol, side, kind, level, price, \`at\`, origin)
VALUES (@user_id, @id, @symbol, @side, @kind, @level, @price, @at, @origin)`,
      { ...e, user_id: userId, at: new Date(e.at) },
      { user_id: "STRING", id: "STRING", symbol: "STRING", side: "STRING", kind: "STRING", level: "FLOAT64", price: "FLOAT64", at: "TIMESTAMP", origin: "STRING" },
    );
  }

  async recentEvents(limit: number): Promise<Owned<AlertEvent>[]> {
    const [rows] = await this.q(
      `SELECT user_id, id, symbol, side, kind, level, price, \`at\`, origin FROM ${table(this.target, "alert_events")}
WHERE user_id IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY \`at\` DESC) <= @limit
ORDER BY \`at\` DESC`,
      { limit },
      { limit: "INT64" },
    );
    return (rows as Row[]).map((r) => ({
      userId: String(r.user_id),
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

  async clearEvents(userId: string): Promise<void> {
    await this.q(`DELETE FROM ${table(this.target, "alert_events")} WHERE user_id = @user_id`, { user_id: userId }, { user_id: "STRING" });
  }
}

export class BigQuerySubscriptionStore implements SubscriptionStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async list(): Promise<StoredSubscription[]> {
    const [rows] = await this.bq.query({
      query: `SELECT user_id, endpoint, p256dh, auth, user_agent, created_at FROM ${table(this.target, "push_subscriptions")}
WHERE user_id IS NOT NULL`,
      location: this.target.location,
    });
    return (rows as Row[]).map((r) => ({
      userId: String(r.user_id),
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
WHEN MATCHED THEN UPDATE SET user_id = @user_id, p256dh = @p256dh, auth = @auth, user_agent = @user_agent
WHEN NOT MATCHED THEN INSERT (user_id, endpoint, p256dh, auth, user_agent, created_at)
  VALUES (@user_id, @endpoint, @p256dh, @auth, @user_agent, @created_at)`,
      params: { user_id: s.userId, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, user_agent: s.userAgent, created_at: new Date(s.createdAt) },
      types: { user_id: "STRING", endpoint: "STRING", p256dh: "STRING", auth: "STRING", user_agent: "STRING", created_at: "TIMESTAMP" },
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
