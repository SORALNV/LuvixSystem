#!/usr/bin/env node
import { validateSkillDraftFile } from "../../services/hermes_bridge/skill_draft_validator_v1.mjs";

const path = process.argv[2];
if (!path) {
  console.error("Usage: node scripts/skills/validate_skill_draft.mjs <draft.md>");
  process.exit(2);
}

const result = await validateSkillDraftFile(path);
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
