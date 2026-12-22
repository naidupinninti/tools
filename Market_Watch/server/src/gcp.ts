/** Wires BigQuery stores from environment variables. */
import { BigQuery } from "@google-cloud/bigquery";
import { BigQueryHistoryStore, BigQueryTickStore, BigQueryWatchlistStore, type BigQueryLike, type BigQueryTarget } from "./storage/bigquery.js";
import { BigQueryAlertStore, BigQuerySubscriptionStore } from "./storage/bigqueryAlerts.js";
import { BigQueryUserStore } from "./storage/bigqueryUsers.js";

export function bigQueryTargetFromEnv(): BigQueryTarget {
  const projectId = process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
  if (!projectId) throw new Error("Set GCP_PROJECT to use BigQuery storage");
  return {
    projectId,
    dataset: process.env.BQ_DATASET || "market_watch",
    location: process.env.BQ_LOCATION || "us-central1",
  };
}

export function createBigQueryStores() {
  const target = bigQueryTargetFromEnv();
  // Credentials come from Application Default Credentials (service account on
  // Cloud Run, `gcloud auth application-default login` locally). No key files.
  const bq = new BigQuery({ projectId: target.projectId }) as unknown as BigQueryLike;
  return {
    watchlist: new BigQueryWatchlistStore(bq, target),
    ticks: new BigQueryTickStore(bq, target),
    history: new BigQueryHistoryStore(bq, target),
    alerts: new BigQueryAlertStore(bq, target),
    subscriptions: new BigQuerySubscriptionStore(bq, target),
    users: new BigQueryUserStore(bq, target),
  };
}
