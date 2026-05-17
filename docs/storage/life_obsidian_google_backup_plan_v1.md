# LIFE Obsidian Google Backup Plan v1

This document belongs in Luvix because it defines assistant-side storage
operations and backup rules. Personal notes and knowledge belong in LIFE.

## Target Architecture

- Primary store: Obsidian Vault synced through Google Drive or Google Cloud.
- Daily backup: private GitHub repository for LIFE.
- Luvix role: stores policy, scripts, service templates, RAG rules, and migration
  instructions.
- LIFE role: stores personal knowledge, notes, documents, hobbies, preferences,
  and long-term user context.

## Recommended Flow

```text
Obsidian app
  -> Google Drive / Google Cloud synced LIFE Vault
  -> daily Git commit/push to private GitHub backup
  -> later Luvix RAG reads approved Markdown content
```

## Safety Rules

- LIFE backup repository must be private.
- Do not commit API keys, OAuth tokens, Discord tokens, `.env`, or credentials.
- Do not commit Obsidian workspace state unless intentionally needed.
- Keep large binary assets in Google storage if GitHub backup becomes heavy.
- Luvix may store backup scripts and schemas, but not personal note content.
- Before Luvix writes personal information into LIFE, it must ask for explicit
  approval.

## Suggested LIFE Vault Structure

```text
LIFE/
  00_Inbox/
  10_Profile/
  20_Preferences/
  30_Projects/
  40_Hobbies/
  50_People/
  60_Health/
  70_Daily/
  80_Documents/
  90_Archive/
```

## GitHub Backup Scope

Use GitHub for:

- Markdown notes
- lightweight config templates
- small reference files

Prefer Google storage only for:

- large videos/audio
- large PDFs
- raw image dumps
- exports and temporary files

## Migration Preparation

1. Create or choose the Google-synced Obsidian Vault path.
2. Ensure the LIFE GitHub repository is private.
3. Copy the ignore template from
   `configs/life_obsidian/life_vault_gitignore_template_v1.txt` into the LIFE
   Vault as `.gitignore` after reviewing it.
4. Set `LIFE_OBSIDIAN_VAULT_PATH` in `/home/jetson/LuvixSystem/.env`.
5. Run the backup script in dry-run mode.
6. Only after confirming the target repo and ignore rules, enable the daily
   systemd timer.

## Current Status

This is preparation only. The LIFE repository and personal notes are not modified
by this Luvix change.
