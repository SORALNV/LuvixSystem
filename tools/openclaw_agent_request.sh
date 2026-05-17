#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${LUVIX_ENV_FILE:-/home/jetson/LuvixSystem/.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

if [[ -z "${NVIDIA_API_KEY:-}" ]]; then
  echo "NVIDIA_API_KEY is not set." >&2
  exit 1
fi

if [[ -z "${LUVIX_OPENCLAW_SESSION_ID:-}" ]]; then
  echo "LUVIX_OPENCLAW_SESSION_ID is not set." >&2
  exit 1
fi

MESSAGE="${1:-}"
if [[ -z "$MESSAGE" ]]; then
  echo "message is required." >&2
  exit 1
fi

OPENCLAW_BIN="${LUVIX_OPENCLAW_BIN:-openclaw}"

exec "$OPENCLAW_BIN" --profile "${LUVIX_OPENCLAW_PROFILE:-${OPENCLAW_PROFILE:-luvix}}" agent \
  --json \
  --session-id "${LUVIX_OPENCLAW_SESSION_ID}" \
  --timeout "${LUVIX_OPENCLAW_AGENT_TIMEOUT_SECONDS:-90}" \
  --message "$MESSAGE"
