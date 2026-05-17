import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { validateSkillDraftMarkdown } from "./skill_draft_validator_v1.mjs";

function slugify(value) {
  const slug = String(value || "hermes-skill-draft")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "hermes-skill-draft";
}

function escapeFrontmatter(value) {
  return String(value ?? "").replace(/"/g, '\\"');
}

export function buildHermesSkillDraftMarkdown({
  title,
  content,
  source = "hermes",
  createdAt = new Date().toISOString(),
  generator = "hermes_bridge_v1",
} = {}) {
  const normalizedTitle = String(title || "Hermes Skill Draft").trim();
  const normalizedContent = String(content || "").trim();
  const inputHash = createHash("sha256").update(normalizedContent).digest("hex");

  return [
    "---",
    `title: "${escapeFrontmatter(normalizedTitle)}"`,
    "status: draft",
    `source: "${escapeFrontmatter(source)}"`,
    `created_at: "${createdAt}"`,
    "review_required: true",
    `generator: "${escapeFrontmatter(generator)}"`,
    `input_sha256: "${inputHash}"`,
    "---",
    "",
    `# ${normalizedTitle}`,
    "",
    "## Draft",
    "",
    normalizedContent || "_No Hermes draft content was provided._",
    "",
    "## Review Checklist",
    "",
    "- Confirm this draft contains no secrets or private personal data.",
    "- Confirm it does not request shell, network, Calendar, GitHub, or LIFE writes.",
    "- Validate with `node scripts/skills/validate_skill_draft.mjs <path>` before approval.",
    "",
  ].join("\n");
}

export async function exportHermesSkillDraft({
  title,
  content,
  outputDir,
  filename,
  now = new Date(),
} = {}) {
  if (!outputDir) throw new Error("outputDir is required.");

  const markdown = buildHermesSkillDraftMarkdown({
    title,
    content,
    createdAt: now.toISOString(),
  });
  const validation = validateSkillDraftMarkdown(markdown);
  const slug = slugify(filename || title);
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const outputPath = resolve(outputDir, `${stamp}-${basename(slug)}.md`);

  await mkdir(outputDir, { recursive: true });
  await writeFile(outputPath, markdown, { encoding: "utf-8", flag: "wx" });

  return {
    outputPath,
    validation,
  };
}
