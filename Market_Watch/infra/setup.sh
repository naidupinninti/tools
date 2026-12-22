#!/usr/bin/env bash
# One-time (idempotent) GCP setup: APIs, BigQuery storage, registry, service accounts.
# Usage: PROJECT_ID=my-project infra/setup.sh
set -euo pipefail
cd "$(dirname "$0")"
source ./config.sh

echo "==> Enabling APIs"
gcloud services enable run.googleapis.com cloudscheduler.googleapis.com bigquery.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com iam.googleapis.com iap.googleapis.com \
  cloudresourcemanager.googleapis.com secretmanager.googleapis.com \
  --project "$PROJECT_ID"

echo "==> BigQuery dataset ${DATASET} (${REGION})"
bq --project_id="$PROJECT_ID" show --dataset "$PROJECT_ID:$DATASET" >/dev/null 2>&1 ||
  bq --project_id="$PROJECT_ID" --location="$REGION" mk --dataset \
    --description "Market Watch: watchlist and 1-minute price snapshots" "$PROJECT_ID:$DATASET"

echo "==> Table price_ticks (daily partitions, clustered by symbol, kept forever)"
bq --project_id="$PROJECT_ID" show "$PROJECT_ID:$DATASET.price_ticks" >/dev/null 2>&1 ||
  bq --project_id="$PROJECT_ID" mk --table \
    --time_partitioning_field minute_ts --time_partitioning_type DAY \
    --clustering_fields symbol \
    --description "One snapshot per ticker per minute during the regular session" \
    "$PROJECT_ID:$DATASET.price_ticks" schema/price_ticks.json

echo "==> price_ticks: source column (added 2026-12-22; nullable, so existing rows stay as they are)"
bq --project_id="$PROJECT_ID" --location="$REGION" query --use_legacy_sql=false --quiet \
  "ALTER TABLE \`${PROJECT_ID}.${DATASET}.price_ticks\` ADD COLUMN IF NOT EXISTS source STRING
   OPTIONS (description = 'Data provider: yahoo, or alpaca when Yahoo was down (null before 2026-12-22)')" >/dev/null

echo "==> View price_ticks_clean (one row per symbol+minute, guards against any duplicate)"
bq --project_id="$PROJECT_ID" --location="$REGION" query --use_legacy_sql=false --quiet \
  "CREATE OR REPLACE VIEW \`${PROJECT_ID}.${DATASET}.price_ticks_clean\` AS
   SELECT * FROM \`${PROJECT_ID}.${DATASET}.price_ticks\`
   WHERE TRUE
   QUALIFY ROW_NUMBER() OVER (PARTITION BY symbol, minute_ts ORDER BY recorded_at DESC) = 1" >/dev/null

echo "==> Table watchlist"
bq --project_id="$PROJECT_ID" show "$PROJECT_ID:$DATASET.watchlist" >/dev/null 2>&1 ||
  bq --project_id="$PROJECT_ID" mk --table --description "Tickers the recorder captures" \
    "$PROJECT_ID:$DATASET.watchlist" schema/watchlist.json

echo "==> Artifact Registry repo ${REPO}"
gcloud artifacts repositories describe "$REPO" --location "$REGION" --project "$PROJECT_ID" >/dev/null 2>&1 ||
  gcloud artifacts repositories create "$REPO" --repository-format docker --location "$REGION" --project "$PROJECT_ID"

echo "==> Service accounts"
for sa in market-watch-runner market-watch-scheduler; do
  gcloud iam service-accounts describe "${sa}@${PROJECT_ID}.iam.gserviceaccount.com" --project "$PROJECT_ID" >/dev/null 2>&1 ||
    gcloud iam service-accounts create "$sa" --project "$PROJECT_ID" --display-name "$sa"
done

# New service accounts can take a few seconds to become usable in IAM policies.
retry() { for i in 1 2 3 4 5 6; do "$@" && return 0; echo "   (retrying in 10s)"; sleep 10; done; return 1; }

echo "==> IAM: runner can run BigQuery jobs and edit only the market_watch dataset"
retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member "serviceAccount:${RUNNER_SA}" \
  --role roles/bigquery.jobUser --condition=None --quiet >/dev/null
# Dataset-level grant via BigQuery DCL (bq add-iam-policy-binding needs allowlisting).
retry bq --project_id="$PROJECT_ID" --location="$REGION" query --use_legacy_sql=false --quiet \
  "GRANT \`roles/bigquery.dataEditor\` ON SCHEMA \`${PROJECT_ID}.${DATASET}\` TO 'serviceAccount:${RUNNER_SA}'" >/dev/null

echo "Setup complete."
