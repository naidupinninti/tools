# Shared settings for setup.sh / deploy.sh / teardown.sh.
# Override any of these with environment variables.
: "${PROJECT_ID:?Set PROJECT_ID, e.g. PROJECT_ID=market-watch-fr299}"
REGION="${REGION:-us-central1}"
DATASET="${DATASET:-market_watch}"
REPO="${REPO:-market-watch}"                       # Artifact Registry repo
SERVICE="${SERVICE:-market-watch}"                 # Cloud Run service (web app + API)
JOB="${JOB:-market-watch-recorder}"                # legacy Cloud Run job name (removed by deploy.sh)
SCHEDULE_NAME="${SCHEDULE_NAME:-market-watch-every-minute}"
# Every minute, Mon–Fri, 09:00–15:59 New York time. The recorder itself skips
# minutes when the market isn't in its regular session (9:30–16:00, holidays).
SCHEDULE="${SCHEDULE:-* 9-15 * * 1-5}"
SCHEDULE_TZ="${SCHEDULE_TZ:-America/New_York}"
RUNNER_SA="market-watch-runner@${PROJECT_ID}.iam.gserviceaccount.com"
SCHEDULER_SA="market-watch-scheduler@${PROJECT_ID}.iam.gserviceaccount.com"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/market-watch"
SESSION_SECRET_NAME="${SESSION_SECRET_NAME:-market-watch-session-secret}"  # signs the sign-in cookie
SMTP_SECRET="${SMTP_SECRET:-market-watch-smtp-password}"                    # Gmail App Password for emails
