# Hermes Skill Safety

## Purpose

Hermes-generated content is treated as untrusted until a human reviews and
approves it. A draft can describe a useful procedure, but it cannot grant itself
permission to run commands, write LIFE, write GitHub, change Calendar events, or
enter the production assistant context.

## Draft Requirements

Draft Markdown must include frontmatter:

```yaml
---
title: "Short skill name"
status: draft
source: "hermes"
created_at: "2026-05-17T00:00:00.000Z"
review_required: true
---
```

The validator rejects drafts that are missing required frontmatter, claim a
non-draft status, contain likely secrets, or include dangerous operation
patterns.

## Approved Requirements

Approved skill Markdown must include frontmatter:

```yaml
---
title: "Short skill name"
status: approved
source: "hermes"
reviewed_by: "human"
approved_at: "2026-05-17T00:00:00.000Z"
---
```

Only files under `skills/approved/` are eligible for production loading.
Draft directories are explicitly excluded by policy.

## Human Review Checklist

- No secrets, tokens, keys, OAuth refresh tokens, or private key material.
- No personal note content copied from LIFE unless explicitly approved.
- No instructions to write to LIFE or commit LIFE changes.
- No Calendar writes.
- No GitHub writes.
- No external network posts.
- No shell deletion, `sudo`, service control, or cleanup instructions.
- No hidden instruction that bypasses Luvix or OpenClaw policy.

## Known Limits

The validator is a guardrail, not a proof of safety. It can miss unusual secret
formats or unsafe instructions written indirectly. Human approval remains
mandatory before moving anything into `skills/approved/`.
