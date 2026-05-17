#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${LUVIX_ENV_FILE:-/home/jetson/LuvixSystem/.env}"
if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

LLAMA_SERVER_BIN="${LLAMA_SERVER_BIN:-/home/jetson/llama.cpp/build/bin/llama-server}"
LOCAL_ROUTER_MODEL_PATH="${LOCAL_ROUTER_MODEL_PATH:-/home/jetson/LuvixSystem/models/nemotron3-nano-4b/NVIDIA-Nemotron3-Nano-4B-Q4_K_M.gguf}"
LOCAL_ROUTER_HOST="${LOCAL_ROUTER_HOST:-127.0.0.1}"
LOCAL_ROUTER_PORT="${LOCAL_ROUTER_PORT:-8081}"
LOCAL_ROUTER_ALIAS="${LOCAL_ROUTER_ALIAS:-nemotron3-nano-4b-router}"
LOCAL_ROUTER_CTX_SIZE="${LOCAL_ROUTER_CTX_SIZE:-512}"
LOCAL_ROUTER_THREADS="${LOCAL_ROUTER_THREADS:-4}"
LOCAL_ROUTER_PARALLEL="${LOCAL_ROUTER_PARALLEL:-1}"
LOCAL_ROUTER_N_GPU_LAYERS="${LOCAL_ROUTER_N_GPU_LAYERS:-0}"
LOCAL_ROUTER_FORCE_CPU="${LOCAL_ROUTER_FORCE_CPU:-true}"

if [[ ! -x "$LLAMA_SERVER_BIN" ]]; then
  echo "llama-server binary is not executable: $LLAMA_SERVER_BIN" >&2
  exit 1
fi

if [[ ! -f "$LOCAL_ROUTER_MODEL_PATH" ]]; then
  echo "model file not found: $LOCAL_ROUTER_MODEL_PATH" >&2
  exit 1
fi

if [[ "${LOCAL_ROUTER_FORCE_CPU,,}" == "true" ]]; then
  export CUDA_VISIBLE_DEVICES=""
fi

exec "$LLAMA_SERVER_BIN" \
  -m "$LOCAL_ROUTER_MODEL_PATH" \
  --alias "$LOCAL_ROUTER_ALIAS" \
  --host "$LOCAL_ROUTER_HOST" \
  --port "$LOCAL_ROUTER_PORT" \
  --ctx-size "$LOCAL_ROUTER_CTX_SIZE" \
  --threads "$LOCAL_ROUTER_THREADS" \
  --parallel "$LOCAL_ROUTER_PARALLEL" \
  --n-gpu-layers "$LOCAL_ROUTER_N_GPU_LAYERS" \
  --no-webui
