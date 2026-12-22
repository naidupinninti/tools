#!/usr/bin/env bash
# One-time (idempotent) GCP setup: APIs, BigQuery storage, registry, service accounts, secrets.
# Usage: PROJECT_ID=my-project OWNER_EMAIL=you@gmail.com infra/setup.sh
#
# OWNER_EMAIL: data stored before accounts existed (watchlist, alerts, devices)
#   is assigned to this Google account. Needed once, when upgrading.
# Email for access requests (Gmail App Password), stored only if the secret has
# no value yet, piped into Secret Manager and never printed:
#   SMTP_PASSWORD=<app password>                         or
#   SMTP_PASSWORD_FROM=<project>/<secret>  copy an existing secret, e.g. DocMind's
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

for t in alerts alert_events push_subscriptions; do
  echo "==> Table ${t} (server-side alerts and phone push)"
  bq --project_id="$PROJECT_ID" show "$PROJECT_ID:$DATASET.$t" >/dev/null 2>&1 ||
    bq --project_id="$PROJECT_ID" mk --table "$PROJECT_ID:$DATASET.$t" "schema/${t}.json"
done

echo "==> Table users (who asked for access, and the admin's decision)"
bq --project_id="$PROJECT_ID" show "$PROJECT_ID:$DATASET.users" >/dev/null 2>&1 ||
  bq --project_id="$PROJECT_ID" mk --table --description "Market Watch accounts: access requests and approvals" \
    "$PROJECT_ID:$DATASET.users" schema/users.json

bqq() { bq --project_id="$PROJECT_ID" --location="$REGION" query --use_legacy_sql=false --quiet "$@" >/dev/null; }

# Accounts (added 2026-12-22): every per-user table gets a user_id column
# (the owner's lower-case Google account). Nullable, so it can be added in place.
for t in watchlist alerts alert_events push_subscriptions; do
  echo "==> ${t}: user_id column"
  bqq "ALTER TABLE \`${PROJECT_ID}.${DATASET}.${t}\` ADD COLUMN IF NOT EXISTS user_id STRING
       OPTIONS (description = 'Owner: Google account of the user, lower-case')"
done

if [[ -n "${OWNER_EMAIL:-}" ]]; then
  OWNER="$(printf '%s' "$OWNER_EMAIL" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
  echo "==> Assign data from before accounts to ${OWNER}"
  for t in watchlist alerts alert_events push_subscriptions; do
    bqq --parameter="owner:STRING:${OWNER}" \
      "UPDATE \`${PROJECT_ID}.${DATASET}.${t}\` SET user_id = @owner WHERE user_id IS NULL"
  done
else
  echo "==> OWNER_EMAIL not set: rows without an owner (from before accounts) stay unassigned and unused"
fi

echo "==> Web Push keys (VAPID) in Secret Manager"
# Generated once, piped straight into Secret Manager: never printed or written
# to disk. Rotating them means every device must turn alerts on again.
if gcloud secrets describe vapid-private-key --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "   already exist"
else
  KEYS="$(cd ../server && node --input-type=module -e \
    "import { generateVAPIDKeys } from 'web-push'; const k = generateVAPIDKeys(); process.stdout.write(k.publicKey + ' ' + k.privateKey);")"
  printf '%s' "${KEYS%% *}" | gcloud secrets create vapid-public-key --project "$PROJECT_ID" \
    --replication-policy automatic --data-file=- >/dev/null
  printf '%s' "${KEYS#* }" | gcloud secrets create vapid-private-key --project "$PROJECT_ID" \
    --replication-policy automatic --data-file=- >/dev/null
  unset KEYS
  echo "   created vapid-public-key and vapid-private-key"
fi

echo "==> Session cookie key in Secret Manager"
# Random, generated once and piped straight in. Rotating it signs everyone out.
if gcloud secrets describe "$SESSION_SECRET_NAME" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "   already exists"
else
  openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$SESSION_SECRET_NAME" --project "$PROJECT_ID" \
    --replication-policy automatic --data-file=- >/dev/null
  echo "   created ${SESSION_SECRET_NAME}"
fi

echo "==> Email password (Gmail App Password) in Secret Manager"
gcloud secrets describe "$SMTP_SECRET" --project "$PROJECT_ID" >/dev/null 2>&1 ||
  gcloud secrets create "$SMTP_SECRET" --project "$PROJECT_ID" --replication-policy automatic >/dev/null
if gcloud secrets versions list "$SMTP_SECRET" --project "$PROJECT_ID" --filter "state=ENABLED" --limit 1 --format "value(name)" | grep -q .; then
  echo "   already has a value"
elif [[ -n "${SMTP_PASSWORD:-}" ]]; then
  printf '%s' "$SMTP_PASSWORD" | gcloud secrets versions add "$SMTP_SECRET" --project "$PROJECT_ID" --data-file=- >/dev/null
  echo "   stored from SMTP_PASSWORD"
elif [[ -n "${SMTP_PASSWORD_FROM:-}" ]]; then
  gcloud secrets versions access latest --project "${SMTP_PASSWORD_FROM%%/*}" --secret "${SMTP_PASSWORD_FROM#*/}" |
    gcloud secrets versions add "$SMTP_SECRET" --project "$PROJECT_ID" --data-file=- >/dev/null
  echo "   copied from ${SMTP_PASSWORD_FROM}"
else
  echo "   no value yet: set SMTP_PASSWORD or SMTP_PASSWORD_FROM and re-run, or emails are skipped"
fi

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
