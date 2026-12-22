#!/usr/bin/env bash
# Build the image with Cloud Build and deploy:
#   - Cloud Run service (web app + API), private (Cloud Run IAM or IAP)
#   - Cloud Scheduler calling POST /internal/record on it every minute
# Usage: PROJECT_ID=my-project ALLOWED_USER=you@example.com infra/deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
source ./config.sh
: "${ALLOWED_USER:?Set ALLOWED_USER to the Google account allowed to open the app}"
TAG="${TAG:-$(date +%Y%m%d-%H%M%S)}"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')"

# SKIP_BUILD=1 TAG=<existing tag> reuses an image that was already built.
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "==> Building ${IMAGE}:${TAG}"
  gcloud builds submit .. --project "$PROJECT_ID" --region "$REGION" --tag "${IMAGE}:${TAG}"
fi

COMMON_ENV="GCP_PROJECT=${PROJECT_ID},BQ_DATASET=${DATASET},BQ_LOCATION=${REGION}"

# ACCESS_MODE=private (default): Cloud Run IAM only; ALLOWED_USER opens it via
#   `gcloud run services proxy` (works in any project).
# ACCESS_MODE=iap: browser sign-in at the service URL via Identity-Aware Proxy.
#   Projects outside a Google Workspace organization need a custom OAuth client
#   configured once in the Console first (see README "Cloud deployment"), and
#   IAP_CLIENT_ID set to that client's ID: the scheduler's OIDC token must be
#   issued for it, because IAP also checks the scheduler's calls.
ACCESS_MODE="${ACCESS_MODE:-private}"
if [[ "$ACCESS_MODE" == "iap" ]]; then
  : "${IAP_CLIENT_ID:?Set IAP_CLIENT_ID to the OAuth client ID attached to IAP}"
  IAP_FLAG=--iap
else
  IAP_FLAG=--no-iap
fi

# Optional Alpaca backup source: used when both secrets exist in Secret Manager
# (create them once, see README "Backup data source (Alpaca)").
SECRETS=()
grant_secret() {
  gcloud secrets add-iam-policy-binding "$1" --project "$PROJECT_ID" \
    --member "serviceAccount:${RUNNER_SA}" --role roles/secretmanager.secretAccessor --condition=None --quiet >/dev/null
}
if gcloud secrets describe alpaca-api-key-id --project "$PROJECT_ID" >/dev/null 2>&1 &&
   gcloud secrets describe alpaca-api-secret-key --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "==> Alpaca backup: let the runner read its secrets"
  grant_secret alpaca-api-key-id
  grant_secret alpaca-api-secret-key
  SECRETS+=("ALPACA_API_KEY_ID=alpaca-api-key-id:latest" "ALPACA_API_SECRET_KEY=alpaca-api-secret-key:latest")
else
  echo "==> Alpaca backup: secrets not found, deploying without a backup source"
fi

# Phone/desktop push alerts: VAPID keys created by setup.sh. The push "subject"
# is the service's own https URL (Apple requires a URL or mailto:).
SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)' 2>/dev/null || true)"
PUSH_ENV=""
if gcloud secrets describe vapid-private-key --project "$PROJECT_ID" >/dev/null 2>&1 &&
   gcloud secrets describe vapid-public-key --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "==> Push alerts: let the runner read the VAPID keys"
  grant_secret vapid-public-key
  grant_secret vapid-private-key
  SECRETS+=("VAPID_PUBLIC_KEY=vapid-public-key:latest" "VAPID_PRIVATE_KEY=vapid-private-key:latest")
  [[ -n "$SERVICE_URL" ]] && PUSH_ENV=",VAPID_SUBJECT=${SERVICE_URL}"
else
  echo "==> Push alerts: VAPID keys not found (run setup.sh), deploying without push"
fi
SECRET_FLAGS=()
if ((${#SECRETS[@]})); then SECRET_FLAGS=(--set-secrets "$(IFS=,; echo "${SECRETS[*]}")"); fi

echo "==> Deploying service ${SERVICE} (access: ${ACCESS_MODE})"
gcloud run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
  --image "${IMAGE}:${TAG}" --service-account "$RUNNER_SA" \
  --set-env-vars "${COMMON_ENV},WATCHLIST_STORE=bigquery,RECORDER_ENABLED=1${PUSH_ENV}" \
  ${SECRET_FLAGS[@]+"${SECRET_FLAGS[@]}"} \
  --no-allow-unauthenticated "$IAP_FLAG" \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 1 --timeout 60 --quiet
# max-instances=1: the in-process guard then guarantees one write per minute,
# and the alert state held in memory is the only copy (no two instances racing).

# First deploy: the URL only exists now, so set the push subject afterwards.
if [[ -z "$PUSH_ENV" && ${#SECRETS[@]} -gt 0 ]] && printf '%s\n' "${SECRETS[@]}" | grep -q '^VAPID_'; then
  SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)')"
  gcloud run services update "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --update-env-vars "VAPID_SUBJECT=${SERVICE_URL}" --quiet >/dev/null
fi

if [[ "$ACCESS_MODE" == "iap" ]]; then
  echo "==> IAP: allow ${ALLOWED_USER}; let IAP invoke the service"
  gcloud iap web add-iam-policy-binding --project "$PROJECT_ID" --region "$REGION" \
    --resource-type cloud-run --service "$SERVICE" \
    --member "user:${ALLOWED_USER}" --role roles/iap.httpsResourceAccessor --condition=None --quiet >/dev/null
  gcloud run services add-iam-policy-binding "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --member "serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
    --role roles/run.invoker --quiet >/dev/null
  echo "==> IAP: allow the scheduler through IAP"
  gcloud iap web add-iam-policy-binding --project "$PROJECT_ID" --region "$REGION" \
    --resource-type cloud-run --service "$SERVICE" \
    --member "serviceAccount:${SCHEDULER_SA}" --role roles/iap.httpsResourceAccessor --condition=None --quiet >/dev/null
else
  echo "==> Allow ${ALLOWED_USER} to invoke the service"
  gcloud run services add-iam-policy-binding "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --member "user:${ALLOWED_USER}" --role roles/run.invoker --quiet >/dev/null
fi

echo "==> Let the scheduler call the service"
gcloud run services add-iam-policy-binding "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
  --member "serviceAccount:${SCHEDULER_SA}" --role roles/run.invoker --quiet >/dev/null

# Earlier versions used a Cloud Run job per minute (too slow to start); remove it if present.
gcloud run jobs delete "$JOB" --region "$REGION" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 || true

echo "==> Scheduler ${SCHEDULE_NAME}: '${SCHEDULE}' ${SCHEDULE_TZ} -> POST /internal/record"
SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)')"
# Behind IAP the token is checked by IAP, which expects the OAuth client ID as audience.
if [[ "$ACCESS_MODE" == "iap" ]]; then AUDIENCE="$IAP_CLIENT_ID"; else AUDIENCE="$SERVICE_URL"; fi
# Recreate so auth settings always match (the scheduler holds no state).
gcloud scheduler jobs delete "$SCHEDULE_NAME" --location "$REGION" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 || true
gcloud scheduler jobs create http "$SCHEDULE_NAME" --project "$PROJECT_ID" --location "$REGION" \
  --schedule "$SCHEDULE" --time-zone "$SCHEDULE_TZ" \
  --uri "${SERVICE_URL}/internal/record" --http-method POST \
  --oidc-service-account-email "$SCHEDULER_SA" --oidc-token-audience "$AUDIENCE" \
  --attempt-deadline 50s --max-retry-attempts 0 --quiet >/dev/null

if [[ "$ACCESS_MODE" == "iap" ]]; then
  echo "Deployed. Open:"
  gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)'
else
  echo "Deployed. Open it with:"
  echo "  gcloud run services proxy $SERVICE --project $PROJECT_ID --region $REGION --port 8080"
  echo "  then browse to http://localhost:8080"
fi
