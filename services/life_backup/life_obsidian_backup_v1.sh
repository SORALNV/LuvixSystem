#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-run}"
VAULT_PATH="${LIFE_OBSIDIAN_VAULT_PATH:-${LIFE_REPOSITORY_PATH:-/home/jetson/LIFE}}"
BRANCH="${LIFE_BACKUP_BRANCH:-main}"
COMMIT_PREFIX="${LIFE_BACKUP_COMMIT_PREFIX:-Daily LIFE backup}"

log() {
  printf '[life-backup] %s\n' "$*"
}

die() {
  printf '[life-backup] ERROR: %s\n' "$*" >&2
  exit 1
}

if [[ "$MODE" != "run" && "$MODE" != "--dry-run" && "$MODE" != "dry-run" ]]; then
  die "usage: $0 [run|--dry-run]"
fi

[[ -d "$VAULT_PATH" ]] || die "vault path does not exist: $VAULT_PATH"
[[ -d "$VAULT_PATH/.git" ]] || die "vault path is not a Git repository: $VAULT_PATH"

cd "$VAULT_PATH"

remote_url="$(git remote get-url origin 2>/dev/null || true)"
[[ -n "$remote_url" ]] || die "Git remote 'origin' is not configured."

log "vault=$VAULT_PATH"
log "branch=$BRANCH"
log "remote=$remote_url"

if [[ "$MODE" == "--dry-run" || "$MODE" == "dry-run" ]]; then
  log "dry-run: showing pending changes only"
  git status --short
  exit 0
fi

git add -A

if git diff --cached --quiet; then
  log "no changes to back up"
  exit 0
fi

timestamp="$(date '+%Y-%m-%d %H:%M:%S %Z')"
git commit -m "$COMMIT_PREFIX - $timestamp"
git push origin "$BRANCH"
log "backup pushed"
