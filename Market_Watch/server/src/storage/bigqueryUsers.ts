/**
 * BigQuery persistence for the user list (<dataset>.users, created by
 * infra/setup.sh, schema in infra/schema/users.json): one row per person who
 * asked for access, keyed by lower-case email.
 */
import type { UserRecord, UserStatus, UserStore } from "../auth/users.js";
import { bqTime, table, type BigQueryLike, type BigQueryTarget } from "./bigquery.js";

type Row = Record<string, unknown>;
const iso = (v: unknown) => bqTime(v)?.toISOString() ?? null;

export class BigQueryUserStore implements UserStore {
  constructor(private readonly bq: BigQueryLike, private readonly target: BigQueryTarget) {}

  async list(): Promise<UserRecord[]> {
    const [rows] = await this.bq.query({
      query: `SELECT email, name, reason, status, requested_at, decided_at, decided_by FROM ${table(this.target, "users")}`,
      location: this.target.location,
    });
    return (rows as Row[]).map((r) => ({
      email: String(r.email),
      name: String(r.name ?? ""),
      reason: String(r.reason ?? ""),
      status: r.status as UserStatus,
      requestedAt: iso(r.requested_at) ?? new Date(0).toISOString(),
      decidedAt: iso(r.decided_at),
      decidedBy: (r.decided_by as string | null) ?? null,
    }));
  }

  async save(u: UserRecord): Promise<void> {
    await this.bq.query({
      query: `MERGE ${table(this.target, "users")} T
USING (SELECT @email AS email) S ON T.email = S.email
WHEN MATCHED THEN UPDATE SET name = @name, reason = @reason, status = @status,
  requested_at = @requested_at, decided_at = @decided_at, decided_by = @decided_by
WHEN NOT MATCHED THEN INSERT (email, name, reason, status, requested_at, decided_at, decided_by)
  VALUES (@email, @name, @reason, @status, @requested_at, @decided_at, @decided_by)`,
      params: {
        email: u.email,
        name: u.name,
        reason: u.reason,
        status: u.status,
        requested_at: new Date(u.requestedAt),
        decided_at: u.decidedAt ? new Date(u.decidedAt) : null,
        decided_by: u.decidedBy,
      },
      types: {
        email: "STRING",
        name: "STRING",
        reason: "STRING",
        status: "STRING",
        requested_at: "TIMESTAMP",
        decided_at: "TIMESTAMP",
        decided_by: "STRING",
      },
      location: this.target.location,
    });
  }
}
