#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${LUVIX_ENV_FILE:-/home/jetson/LuvixSystem/.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

LOCAL_ROUTER_BASE_URL="${LOCAL_ROUTER_BASE_URL:-http://127.0.0.1:8081/v1}"
LOCAL_ROUTER_ALIAS="${LOCAL_ROUTER_ALIAS:-nemotron3-nano-4b-router}"
LOCAL_ROUTER_API_KEY="${LOCAL_ROUTER_API_KEY:-not-needed}"
PROMPT="${1:-短く「ローカルモデルOK」とだけ返答してください。}"

curl -sS "${LOCAL_ROUTER_BASE_URL}/chat/completions" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${LOCAL_ROUTER_API_KEY}" \
  -d "{
    \"model\": \"${LOCAL_ROUTER_ALIAS}\",
    \"messages\": [
      {\"role\": \"system\", \"content\": \"You are a concise assistant.\"},
      {\"role\": \"user\", \"content\": \"${PROMPT}\"}
    ],
    \"temperature\": 0.1,
    \"max_tokens\": 64,
    \"chat_template_kwargs\": {\"enable_thinking\": false}
  }"
