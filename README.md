# LuvixSystem

Public-safe system repository for Luvix.

This repository contains the assistant system code, service templates, routing,
tool wrappers, and public-safe configuration examples. Memory, wiki content, raw
sources, and private notes belong in `LuvixMemory`.

## Repository Split

- `LuvixSystem`: system code, templates, scripts, service units, public docs.
- `LuvixMemory`: private Obsidian vault, raw sources, wiki pages, schemas.
- Archived old local checkout: reference only, not a runtime source.

Do not commit `.env`, real Discord IDs, OAuth tokens, API keys, memory pages, raw
sources, model files, or local runtime state.

## Local Setup

1. Create a local environment file:

   ```bash
   cp /home/jetson/LuvixSystem/.env.example /home/jetson/LuvixSystem/.env
   ```

2. Put private Discord policy values in:

   ```text
   configs/discord/discord_policy.local.json
   configs/discord/llm_routing_policy.local.json
   ```

3. Keep `LuvixMemory` checked out separately:

   ```text
   /home/jetson/LuvixMemory
   ```

4. Install/update systemd units from `services/systemd/` after reviewing paths.

## Safety Checks Before Public Push

```bash
rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' \
  '(sk-|nvapi-|ghp_|github_pat_|xox[baprs]-|DISCORD_BOT_TOKEN|OPENAI_API_KEY|NVIDIA_API_KEY|GOOGLE_CALENDAR_CLIENT_SECRET|GOOGLE_CALENDAR_REFRESH_TOKEN|OPENCLAW_GATEWAY_TOKEN|BEGIN .*PRIVATE KEY|password|passwd|secret|token|api[_-]?key|authorization|bearer)' .

rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' \
  '(allowedUserIds|allowedGuildIds|allowedChannelIds|logChannelId|[0-9]{17,20})' .
```
