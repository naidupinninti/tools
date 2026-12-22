#!/usr/bin/env bash
# Build the image with Cloud Build and deploy:
#   - Cloud Run service (web app + API) at a public URL. People sign in with
#     Google inside the app and an admin approves who may use it.
#   - Cloud Scheduler calling POST /internal/record on it every minute. The URL
#     is public, so the app itself checks the scheduler's Google token.
# Usage:
#   PROJECT_ID=my-project ADMIN_EMAILS=you@gmail.com \
#   GOOGLE_CLIENT_ID=123-abc.apps.googleusercontent.com SMTP_USERNAME=you@gmail.com infra/deploy.sh
# Required: ADMIN_EMAILS     comma-separated; always allowed, emailed about access requests
#           GOOGLE_CLIENT_ID OAuth "Web application" client (README "Accounts")
# Optional: SMTP_USERNAME    Gmail address that sends the emails; its App Password is
#                            the market-watch-smtp-password secret (see setup.sh)
set -euo pipefail
cd "$(dirname "$0")"
source ./config.sh
: "${ADMIN_EMAILS:?Set ADMIN_EMAILS, e.g. ADMIN_EMAILS=you@gmail.com}"
: "${GOOGLE_CLIENT_ID:?Set GOOGLE_CLIENT_ID to the OAuth web client ID used for Sign in with Google}"
SMTP_USERNAME="${SMTP_USERNAME:-}"
TAG="${TAG:-$(date +%Y%m%d-%H%M%S)}"

# SKIP_BUILD=1 TAG=<existing tag> reuses an image that was already built.
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  echo "==> Building ${IMAGE}:${TAG}"
  gcloud builds submit .. --project "$PROJECT_ID" --region "$REGION" --tag "${IMAGE}:${TAG}"
fi

SECRETS=()
grant_secret() {
  gcloud secrets add-iam-policy-binding "$1" --project "$PROJECT_ID" \
    --member "serviceAccount:${RUNNER_SA}" --role roles/secretmanager.secretAccessor --condition=None --quiet >/dev/null
}
secret_has_value() {
  gcloud secrets versions list "$1" --project "$PROJECT_ID" --filter "state=ENABLED" --limit 1 --format "value(name)" 2>/dev/null | grep -q .
}

echo "==> Sign-in: let the runner read the session key"
if ! secret_has_value "$SESSION_SECRET_NAME"; then
  echo "Secret ${SESSION_SECRET_NAME} is missing: run infra/setup.sh first" >&2
  exit 1
fi
grant_secret "$SESSION_SECRET_NAME"
SECRETS+=("SESSION_SECRET=${SESSION_SECRET_NAME}:latest")

EMAIL_NOTE="off (set SMTP_USERNAME and give ${SMTP_SECRET} a value, see setup.sh)"
if [[ -n "$SMTP_USERNAME" ]] && secret_has_value "$SMTP_SECRET"; then
  echo "==> Email: let the runner read the SMTP password"
  grant_secret "$SMTP_SECRET"
  SECRETS+=("SMTP_PASSWORD=${SMTP_SECRET}:latest")
  EMAIL_NOTE="sent from ${SMTP_USERNAME}"
else
  SMTP_USERNAME=""
fi

# Optional Alpaca backup source: used when both secrets exist in Secret Manager
# (create them once, see README "Backup data source (Alpaca)").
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
if gcloud secrets describe vapid-private-key --project "$PROJECT_ID" >/dev/null 2>&1 &&
   gcloud secrets describe vapid-public-key --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "==> Push alerts: let the runner read the VAPID keys"
  grant_secret vapid-public-key
  grant_secret vapid-private-key
  SECRETS+=("VAPID_PUBLIC_KEY=vapid-public-key:latest" "VAPID_PRIVATE_KEY=vapid-private-key:latest")
else
  echo "==> Push alerts: VAPID keys not found (run setup.sh), deploying without push"
fi

# Settings that need the service's URL: known once the service exists (on a
# first deploy they are set right after it).
SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)' 2>/dev/null || true)"
url_env() { echo "SCHEDULER_AUDIENCE=$1;PUBLIC_BASE_URL=$1;VAPID_SUBJECT=$1"; }

# ";" separates the variables (gcloud's ^;^ syntax), because ADMIN_EMAILS may contain commas.
ENV_VARS="^;^GCP_PROJECT=${PROJECT_ID};BQ_DATASET=${DATASET};BQ_LOCATION=${REGION}"
ENV_VARS+=";WATCHLIST_STORE=bigquery;RECORDER_ENABLED=1"
ENV_VARS+=";AUTH_MODE=google;GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID};ADMIN_EMAILS=${ADMIN_EMAILS}"
ENV_VARS+=";SCHEDULER_SA_EMAIL=${SCHEDULER_SA};SMTP_USERNAME=${SMTP_USERNAME}"
if [[ -n "$SERVICE_URL" ]]; then ENV_VARS+=";$(url_env "$SERVICE_URL")"; fi

echo "==> Deploying service ${SERVICE}: public URL with Google sign-in"
echo "    admins: ${ADMIN_EMAILS}"
echo "    email:  ${EMAIL_NOTE}"
gcloud run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
  --image "${IMAGE}:${TAG}" --service-account "$RUNNER_SA" \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$(IFS=,; echo "${SECRETS[*]}")" \
  --allow-unauthenticated --no-iap \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 1 --timeout 60 --quiet
# max-instances=1: the in-process guard then guarantees one write per minute,
# and the alert and user state held in memory is the only copy (no two instances racing).

if [[ -z "$SERVICE_URL" ]]; then
  SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format 'value(status.url)')"
  gcloud run services update "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --quiet >/dev/null \
    --update-env-vars "^;^$(url_env "$SERVICE_URL")"
fi

# Earlier versions used a Cloud Run job per minute (too slow to start); remove it if present.
gcloud run jobs delete "$JOB" --region "$REGION" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 || true

echo "==> Scheduler ${SCHEDULE_NAME}: '${SCHEDULE}' ${SCHEDULE_TZ} -> POST /internal/record"
# The scheduler's OIDC token is issued for the service URL; the app checks it.
# Recreate so auth settings always match (the scheduler holds no state).
gcloud scheduler jobs delete "$SCHEDULE_NAME" --location "$REGION" --project "$PROJECT_ID" --quiet >/dev/null 2>&1 || true
gcloud scheduler jobs create http "$SCHEDULE_NAME" --project "$PROJECT_ID" --location "$REGION" \
  --schedule "$SCHEDULE" --time-zone "$SCHEDULE_TZ" \
  --uri "${SERVICE_URL}/internal/record" --http-method POST \
  --oidc-service-account-email "$SCHEDULER_SA" --oidc-token-audience "$SERVICE_URL" \
  --attempt-deadline 50s --max-retry-attempts 0 --quiet >/dev/null

echo "Deployed: ${SERVICE_URL}"
echo "  - Admins sign in there; anyone else can sign in and request access."
echo "  - Approve requests at ${SERVICE_URL}/admin"
echo "  - The OAuth client must list ${SERVICE_URL} under Authorized JavaScript origins"
echo "    and ${SERVICE_URL}/auth/google/callback under Authorized redirect URIs (README \"Accounts\")."
