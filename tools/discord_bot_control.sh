#!/usr/bin/env bash
set -euo pipefail

LUVIX_SYSTEM_ROOT="${LUVIX_SYSTEM_ROOT:-/home/jetson/LuvixSystem}"
BOT_DIR="${LUVIX_SYSTEM_ROOT}/services/discord_bot"
ENV_FILE="${LUVIX_ENV_FILE:-${LUVIX_SYSTEM_ROOT}/.env}"
NODE_BIN="${NODE_BIN:-/home/jetson/.nvm/versions/node/v24.12.0/bin/node}"
PID_FILE="${LUVIX_DISCORD_BOT_PID_FILE:-${LUVIX_SYSTEM_ROOT}/.openclaw/discord_bot.pid}"
LOG_FILE="${LUVIX_DISCORD_BOT_LOG_FILE:-${LUVIX_SYSTEM_ROOT}/logs/discord_bot.log}"

usage() {
  echo "Usage: $0 {start|stop|restart|status|logs}" >&2
}

load_env() {
  if [[ -f "$ENV_FILE" ]]; then
    set -a
    # shellcheck disable=SC1090
    source "$ENV_FILE"
    set +a
  fi
  export LUVIX_ENV_FILE="$ENV_FILE"
}

pid_from_file() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ "$pid" =~ ^[0-9]+$ ]] && is_bot_pid "$pid"; then
      echo "$pid"
      return 0
    fi
  fi
  return 1
}

is_bot_pid() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  [[ -r "/proc/${pid}/cmdline" ]] || return 1
  local cmdline
  cmdline="$(tr '\0' ' ' < "/proc/${pid}/cmdline")"
  [[ "$cmdline" == *"$NODE_BIN"* && ( "$cmdline" == *"src/bot.mjs"* || "$cmdline" == *"${BOT_DIR}/src/bot.mjs"* ) ]]
}

find_bot_pids() {
  pgrep -f "${NODE_BIN} .*src/bot\\.mjs|${NODE_BIN} ${BOT_DIR}/src/bot\\.mjs|node .*${BOT_DIR}/src/bot\\.mjs" || true
}

is_running() {
  if pid_from_file >/dev/null; then
    return 0
  fi
  [[ -n "$(find_bot_pids)" ]]
}

start_bot() {
  if is_running; then
    echo "Luvix Discord bot is already running."
    status_bot
    return 0
  fi
  if [[ ! -x "$NODE_BIN" ]]; then
    echo "node binary is not executable: $NODE_BIN" >&2
    return 1
  fi
  if [[ ! -d "$BOT_DIR" ]]; then
    echo "bot directory not found: $BOT_DIR" >&2
    return 1
  fi

  load_env
  mkdir -p "$(dirname "$PID_FILE")" "$(dirname "$LOG_FILE")"
  cd "$BOT_DIR"
  setsid "$NODE_BIN" src/bot.mjs >> "$LOG_FILE" 2>&1 < /dev/null &
  local pid="$!"
  echo "$pid" > "$PID_FILE"
  sleep 2
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Luvix Discord bot failed to stay running. Recent log:" >&2
    tail -n 80 "$LOG_FILE" >&2 || true
    rm -f "$PID_FILE"
    return 1
  fi
  echo "Started Luvix Discord bot pid=$pid log=$LOG_FILE"
}

stop_bot() {
  local pids=()
  local pid
  if pid="$(pid_from_file 2>/dev/null)"; then
    pids+=("$pid")
  fi
  while IFS= read -r pid; do
    [[ -n "$pid" ]] && pids+=("$pid")
  done < <(find_bot_pids)

  if [[ "${#pids[@]}" -eq 0 ]]; then
    echo "Luvix Discord bot is not running."
    rm -f "$PID_FILE"
    return 0
  fi

  local seen=" "
  for pid in "${pids[@]}"; do
    [[ "$seen" == *" $pid "* ]] && continue
    seen+="$pid "
    is_bot_pid "$pid" && kill "$pid" 2>/dev/null || true
  done

  sleep 2
  for pid in "${pids[@]}"; do
    is_bot_pid "$pid" && kill -9 "$pid" 2>/dev/null || true
  done
  rm -f "$PID_FILE"
  echo "Stopped Luvix Discord bot."
}

status_bot() {
  local pid
  if pid="$(pid_from_file 2>/dev/null)"; then
    echo "running pid=$pid"
    return 0
  fi
  local pids
  pids="$(find_bot_pids | xargs echo || true)"
  if [[ -n "$pids" ]]; then
    echo "running pids=$pids"
    return 0
  fi
  echo "stopped"
  return 3
}

case "${1:-}" in
  start)
    start_bot
    ;;
  stop)
    stop_bot
    ;;
  restart)
    stop_bot
    start_bot
    ;;
  status)
    status_bot
    ;;
  logs)
    tail -n "${2:-80}" "$LOG_FILE"
    ;;
  *)
    usage
    exit 2
    ;;
esac
