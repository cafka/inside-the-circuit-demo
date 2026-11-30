#!/usr/bin/env bash
# Run from the prepared source directory after Cloud Build has published IMAGE.
# Storage/IAM provisioning is intentionally separate and requires explicit authorization.
set -euo pipefail
: "${IMAGE:?Set the already built container image}"
: "${BUILD_SHA:?Set the full source commit}"
PROJECT=itc-nano-lab-20261121
REGION=us-central1
SERVICE=itc-application
export BUILD_SHA
python3 - <<'PY'
import json,os
runtime=json.load(open('runtime-public.json'))
json.dump({'GOOGLE_CLOUD_PROJECT':runtime['firebase']['projectId'],
 'ITC_FIREBASE_APP_ID':runtime['firebase']['appId'],
 'ITC_TRUSTED_PROXY_ORIGIN':'https://itc-nano-lab-20261121.web.app',
 'ITC_BUILD_SHA':os.environ['BUILD_SHA'],
 'ITC_MAX_CLOUD_CALLS_PER_SESSION':os.environ.get('ITC_MAX_CLOUD_CALLS_PER_SESSION','60'),
 'ITC_MAX_CLOUD_CALLS_PER_ONBOARDING':os.environ.get('ITC_MAX_CLOUD_CALLS_PER_ONBOARDING','40'),
 'ITC_BOARD_STORE':'/tmp/itc-catalog-work',
 'ITC_CATALOG_BUCKET':'itc-nano-lab-20261121-catalog'},open('/tmp/itc-application-env.json','w'))
PY
gcloud run deploy "$SERVICE" --project="$PROJECT" --region="$REGION" --image="$IMAGE" \
 --service-account="itc-photo-verifier@$PROJECT.iam.gserviceaccount.com" \
 --env-vars-file=/tmp/itc-application-env.json --execution-environment=gen2 \
 --port=8080 --cpu=1 --memory=4Gi --no-cpu-throttling --min-instances=0 --max-instances=1 \
 --concurrency=40 --timeout=600 --allow-unauthenticated \
 --remove-volume-mount=/catalog --remove-volume=catalog
mkdir -p deployment/application/hosting-public
firebase deploy --project="$PROJECT" --config=deployment/application/firebase.json --only hosting --non-interactive
