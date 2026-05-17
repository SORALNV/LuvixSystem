# Knowledge Capture Method v1

This method defines how Luvix captures reusable knowledge from ongoing sessions.

## Trigger

Capture when any of these occur:
- routing policy change
- service operation fix
- repeated troubleshooting pattern found
- new runbook command validated
- architecture or boundary clarification

## Write path

1. Append short note to:
- `docs/knowledge/ops_journal/YYYY-MM.md`

2. If durable policy/architecture:
- update `docs/knowledge/decision_log.md`

3. Keep index discoverable:
- update `docs/knowledge/INDEX.md` when needed

## Quality bar

- Keep each entry short, factual, reusable.
- Record command/class/file references when useful.
- Do not include secrets.
- Do not place personal knowledge here; move that to `LIFE` only with explicit approval.
