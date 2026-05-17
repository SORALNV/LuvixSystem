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

exec openclaw --profile "${OPENCLAW_PROFILE:-luvix}" agent --local \
  --session-id "${OPENCLAW_SMOKE_SESSION:-luvix-nvidia-smoke}" \
  --message "${1:-Reply with OK and your model id.}" \
  --json
