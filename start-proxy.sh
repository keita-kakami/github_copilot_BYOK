#!/usr/bin/env bash
set -euo pipefail

# Local proxy that bridges GitHub Copilot (Anthropic Messages API)
# to Claude on Vertex AI. See copilot-model-config.md for Copilot setup.

export PROJECT_ID="${PROJECT_ID:-tmc-prj-workanalysis-prod}"
export LOCATION="${LOCATION:-global}"
export PORT="${PORT:-8787}"
export DEFAULT_MODEL="${DEFAULT_MODEL:-claude-fable-5}"
export HOST="${HOST:-127.0.0.1}"

# Fail fast with a clear message if gcloud has no valid credentials.
if ! gcloud auth print-access-token >/dev/null 2>&1; then
  echo "ERROR: gcloud has no valid credentials. Run: gcloud auth login" >&2
  exit 1
fi

cd "$(dirname "$0")"
exec node vertex-proxy.mjs
