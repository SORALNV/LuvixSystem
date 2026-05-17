# Assistant Memory Schema v1

Purpose: define what assistant-side memory is stored in `Luvix`.

## Entry types

1. `decision`
- `date` (YYYY-MM-DD)
- `title`
- `decision`
- `rationale`
- `impact`

2. `ops_note`
- `timestamp` (JST)
- `context`
- `action`
- `result`
- `reusable_insight`
- `follow_up`

3. `runbook_update`
- `date`
- `component` (gateway / discord / router / systemd / tools)
- `change_summary`
- `verification`

## Data boundary

- Store in `Luvix`:
  - System architecture, tool behavior, operational recipes
- Store in `LIFE`:
  - Personal profile, user preferences beyond system operation, private knowledge corpus

## Security rules

- Never store secrets in memory entries.
- Replace sensitive values with placeholders like `<REDACTED>`.
