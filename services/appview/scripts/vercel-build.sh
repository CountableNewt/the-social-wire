#!/usr/bin/env bash
set -euo pipefail

# The standalone Go builder supplies this destination for its IPC server wrapper.
: "${VERCEL_OUTPUT_FILE:?Vercel must provide the Go server output path}"

# Keep the target fixed so stale per-surface deployment configurations fail.
if [[ "$#" != 1 || "$1" != "appview" ]]; then
  echo "Expected the consolidated appview target." >&2
  exit 1
fi
go build -trimpath -buildvcs=false -ldflags='-s -w' -o "$VERCEL_OUTPUT_FILE" ./cmd/appview

# Services has no preDeployCommand. Explicit release initialization runs after
# compilation and before activation, never on a Preview build. Preview stores
# need their own explicit external initialization; serving only checks readiness.
if [[ "${DEPLOY_SCHEMA_INITIALIZATION:-false}" != "true" ]]; then
  exit 0
fi
if [[ "${VERCEL_ENV:-}" != "production" ]]; then
  echo "Schema initialization requires a production-target release build." >&2
  exit 1
fi
case "${APP_ENV:-}:${VERCEL_GIT_COMMIT_REF:-}" in
  dev:dev|prod:main) ;;
  *)
    echo "Schema initialization requires the matching Development or Production source branch." >&2
    exit 1
    ;;
esac
"$VERCEL_OUTPUT_FILE" --initialize-only
