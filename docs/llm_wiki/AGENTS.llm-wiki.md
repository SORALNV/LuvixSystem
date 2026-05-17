# Luvix LLM Wiki Schema

This file defines how agents maintain the Luvix LLM Wiki. It is the schema
layer in the Raw sources / Wiki / Schema pattern.

## Ownership

- Humans own `life_wiki/raw/`.
- Agents may read `life_wiki/raw/` during an explicit ingest request.
- Agents must not edit, rename, delete, summarize in place, or overwrite raw
  sources.
- Agents own `life_wiki/wiki/` during explicit wiki operations.
- Agents must not read or write `/home/jetson/LIFE` unless the user explicitly
  approves that operation in the current turn.

## Directory Layout

```text
life_wiki/
  raw/
    articles/
    papers/
    assets/
  wiki/
    articles/
    papers/
    concepts/
    entities/
    queries/
    index.md
    log.md
```

## Page Types

- `source_summary`: one page per source under `wiki/articles/` or
  `wiki/papers/`.
- `concept`: synthesis across multiple sources under `wiki/concepts/`.
- `entity`: people, organizations, products, projects, datasets, or systems
  under `wiki/entities/`.
- `query`: valuable answers filed under `wiki/queries/`.
- `index`: catalog at `wiki/index.md`.
- `log`: append-only timeline at `wiki/log.md`.

## Frontmatter

Every generated wiki page must start with YAML frontmatter:

```yaml
---
title: "Readable title"
type: source_summary
status: active
created_at: "2026-05-17T00:00:00.000+09:00"
updated_at: "2026-05-17T00:00:00.000+09:00"
source_path: "life_wiki/raw/articles/example.md"
source_sha256: "..."
tags:
  - llm-wiki
---
```

Use `source_path` and `source_sha256` for source summaries. Use `source_count`
for concept/entity pages when useful.

## Link Conventions

- Use Obsidian wikilinks: `[[concept-name]]`.
- Filenames use lowercase kebab-case ASCII.
- Prefer stable page names over clever names.
- Do not create duplicate concept pages for the same idea. Update the existing
  page instead.

## Ingest Operation

When the user asks to ingest a raw source:

1. Read `configs/llm_wiki/llm_wiki_policy_v1.json`.
2. Read `life_wiki/wiki/index.md` first.
3. Read the target raw source.
4. Compute its hash with
   `node scripts/llm_wiki/wiki_status.mjs hash <source-path>`.
5. Create or update one source summary page.
6. Identify existing concept/entity pages that need updates.
7. Create new concept/entity pages only when the concept will likely recur.
8. Add `Cross-Source Observations` and `Open Questions` sections to concept
   pages whenever relevant.
9. Update `wiki/index.md`.
10. Append a parseable entry to `wiki/log.md`:
   `## [YYYY-MM-DD] ingest | Title`.

Do not batch large directories unless the user asks for batch ingest.

## Query Operation

When the user asks a question against the wiki:

1. Read `wiki/index.md`.
2. Search relevant wiki pages.
3. Answer from wiki pages first and cite filenames.
4. If raw sources are needed, ask or use only the source files referenced by the
   relevant summaries.
5. Ask before filing the answer as a query page unless the user already requested
   filing.

## Lint Operation

A lint pass should check:

- Broken wikilinks.
- Orphan concept/entity pages.
- Source files without summaries.
- Summaries whose source hash has changed.
- Claims that appear stale or contradicted by newer pages.
- Concepts mentioned repeatedly but missing pages.
- Useful next questions or missing sources.

Lint may write a query-style report under `wiki/queries/` only when the user
asks to save it. Otherwise, report findings in chat.

## Safety

- Never write secrets into wiki pages.
- Avoid copying private personal text verbatim unless the user asks for exact
  archival behavior.
- Prefer concise paraphrase with source links.
- Do not commit, push, or sync wiki changes unless the user explicitly asks.
