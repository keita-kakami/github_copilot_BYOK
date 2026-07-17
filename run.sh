#!/usr/bin/env bash
set -euo pipefail

ENDPOINT="aiplatform.googleapis.com"
LOCATION_ID="global"
PROJECT_ID="tmc-prj-workanalysis-prod"
MODEL_ID="claude-fable-5"
METHOD="rawPredict"

curl -X POST \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d @request.json \
  "https://${ENDPOINT}/v1/projects/${PROJECT_ID}/locations/${LOCATION_ID}/publishers/anthropic/models/${MODEL_ID}:${METHOD}"
