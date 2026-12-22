#!/usr/bin/env bash
# Removes the scheduler, job and service. Recorded data is KEPT unless
# DELETE_DATA=yes is set. Usage: PROJECT_ID=my-project infra/teardown.sh
set -euo pipefail
cd "$(dirname "$0")"
source ./config.sh
gcloud scheduler jobs delete "$SCHEDULE_NAME" --location "$REGION" --project "$PROJECT_ID" --quiet || true
gcloud run jobs delete "$JOB" --region "$REGION" --project "$PROJECT_ID" --quiet || true
gcloud run services delete "$SERVICE" --region "$REGION" --project "$PROJECT_ID" --quiet || true
if [[ "${DELETE_DATA:-no}" == "yes" ]]; then
  bq --project_id="$PROJECT_ID" rm -r -f --dataset "$PROJECT_ID:$DATASET"
fi
echo "Teardown complete (data deleted: ${DELETE_DATA:-no})."
