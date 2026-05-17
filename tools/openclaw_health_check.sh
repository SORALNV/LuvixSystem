#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${LUVIX_ENV_FILE:-/home/jetson/LuvixSystem/.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

OPENCLAW_BIN="${LUVIX_OPENCLAW_BIN:-openclaw}"

exec "$OPENCLAW_BIN" --profile "${LUVIX_OPENCLAW_PROFILE:-${OPENCLAW_PROFILE:-luvix}}" health \
  --json \
  --timeout "${LUVIX_OPENCLAW_HEALTH_TIMEOUT_MS:-3000}"
