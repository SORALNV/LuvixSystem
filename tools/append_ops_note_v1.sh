#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <title> <note>" >&2
  echo "Example: $0 \"router tuning\" \"Forced translation requests to API route.\"" >&2
  exit 1
fi

TITLE="$1"
NOTE="$2"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JOURNAL_DIR="$REPO_ROOT/docs/knowledge/ops_journal"
MONTH_FILE="$JOURNAL_DIR/$(date +%Y-%m).md"
DAY="$(date +%Y-%m-%d)"
TS="$(date +'%Y-%m-%d %H:%M JST')"

mkdir -p "$JOURNAL_DIR"

if [[ ! -f "$MONTH_FILE" ]]; then
  {
    echo "# Ops Journal $(date +%Y-%m)"
    echo
  } > "$MONTH_FILE"
fi

if ! grep -q "^## $DAY$" "$MONTH_FILE"; then
  {
    echo
    echo "## $DAY"
    echo
  } >> "$MONTH_FILE"
fi

{
  echo "- $TS | $TITLE"
  echo "  - $NOTE"
} >> "$MONTH_FILE"

echo "Appended note to: $MONTH_FILE"
