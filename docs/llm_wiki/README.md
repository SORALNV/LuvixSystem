# Luvix LLM Wiki

This is the Luvix implementation of the LLM Wiki pattern described by Andrej
Karpathy and summarized in the Zenn article about knowledge connection.

The important difference from ordinary RAG is that the wiki is a persistent
Markdown artifact. New sources are summarized once, then concept and entity
pages are updated over time so cross-source observations accumulate.

## Layers

- Raw sources: `life_wiki/raw/`
- Wiki: `life_wiki/wiki/`
- Schema: `docs/llm_wiki/AGENTS.llm-wiki.md`

## Initial Policy

- Raw sources are human-owned.
- Wiki pages are LLM-maintained only during explicit wiki operations.
- `/home/jetson/LIFE` is not read or written by default.
- Obsidian can open `/home/jetson/LuvixMemory` as a vault for graph view.
- The production Discord/OpenClaw route is unchanged.

## Commands

Status:

```bash
node scripts/llm_wiki/wiki_status.mjs
```

Lint:

```bash
node scripts/llm_wiki/wiki_status.mjs lint
```

Hash a raw source for summary frontmatter:

```bash
node scripts/llm_wiki/wiki_status.mjs hash life_wiki/raw/articles/<file>.md
```

Initialize missing directories/index/log:

```bash
node scripts/llm_wiki/wiki_status.mjs init
```

## First Ingest Workflow

1. Put one clipped Markdown article into `life_wiki/raw/articles/`.
2. Ask the agent: `life_wiki/raw/articles/<file>.md を LLM Wiki に ingest して`.
3. Review the generated summary and concept updates in Obsidian.
4. Run `node scripts/llm_wiki/wiki_status.mjs lint`.

Start one source at a time. The value comes from concept pages being updated
repeatedly, not from dumping a huge archive in one pass.
