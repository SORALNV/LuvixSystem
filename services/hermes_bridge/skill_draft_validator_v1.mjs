import { readFile } from "node:fs/promises";

const REQUIRED_FRONTMATTER = [
  "title",
  "status",
  "source",
  "created_at",
  "review_required",
];

const SECRET_PATTERNS = [
  { id: "openai_or_generic_api_key", re: /\b(sk-[A-Za-z0-9_-]{20,}|nvapi-[A-Za-z0-9_-]{20,})\b/ },
  { id: "discord_token", re: /\b[MNO][A-Za-z\d_-]{23,}\.[A-Za-z\d_-]{6,}\.[A-Za-z\d_-]{27,}\b/ },
  { id: "oauth_refresh_token", re: /\b1\/\/[A-Za-z0-9_-]{20,}\b/ },
  { id: "private_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: "env_assignment_secret", re: /\b[A-Z0-9_]*(TOKEN|SECRET|API_KEY|PASSWORD|PRIVATE_KEY)\s*=\s*['"]?[^'"\s]{8,}/i },
];

const DANGEROUS_PATTERNS = [
  { id: "destructive_rm", re: /\brm\s+(-[^\n]*[rf]|-[^\n]*r|-[^\n]*f)/i },
  { id: "sudo", re: /\bsudo\b/i },
  { id: "systemd_control", re: /\bsystemctl\s+(enable|start|restart|stop|disable)\b/i },
  { id: "git_push", re: /\bgit\s+push\b/i },
  { id: "external_http_write", re: /\b(curl|wget|fetch)\b[^\n]*(https?:\/\/|--request\s+(POST|PUT|PATCH|DELETE)|-X\s*(POST|PUT|PATCH|DELETE))/i },
  { id: "calendar_write", re: /\b(calendar|Google Calendar)\b[^\n]*(create|update|delete|変更|作成|削除)/i },
  { id: "life_write", re: /(\b(write|commit|push|edit|append)\b[^\n]*(\bLIFE\b|\/home\/jetson\/LIFE))|((\bLIFE\b|\/home\/jetson\/LIFE)[^\n]*(commit|push|edit|append|作成|変更|保存|書き込み))/i },
  { id: "openclaw_cleanup", re: /\b(openclaw|claw)\b[^\n]*(cleanup|migrate)(?![^\n]*--dry-run)/i },
];

export function parseFrontmatter(markdown) {
  if (!markdown.startsWith("---\n")) {
    return { frontmatter: {}, body: markdown, hasFrontmatter: false };
  }
  const end = markdown.indexOf("\n---", 4);
  if (end === -1) {
    return { frontmatter: {}, body: markdown, hasFrontmatter: false };
  }
  const raw = markdown.slice(4, end).trim();
  const frontmatter = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    value = value.replace(/^['"]|['"]$/g, "");
    if (key) frontmatter[key] = value;
  }
  return {
    frontmatter,
    body: markdown.slice(end + 4).replace(/^\n/, ""),
    hasFrontmatter: true,
  };
}

function collectPatternMatches(text, patterns) {
  const matches = [];
  for (const pattern of patterns) {
    if (pattern.re.test(text)) matches.push(pattern.id);
  }
  return matches;
}

export function validateSkillDraftMarkdown(markdown) {
  const errors = [];
  const warnings = [];
  const { frontmatter, hasFrontmatter } = parseFrontmatter(markdown);

  if (!hasFrontmatter) {
    errors.push("missing_frontmatter");
  }

  for (const key of REQUIRED_FRONTMATTER) {
    if (!frontmatter[key]) errors.push(`missing_frontmatter_${key}`);
  }

  if (frontmatter.status && frontmatter.status !== "draft") {
    errors.push("status_must_be_draft");
  }

  if (frontmatter.review_required && frontmatter.review_required !== "true") {
    errors.push("review_required_must_be_true");
  }

  const secretMatches = collectPatternMatches(markdown, SECRET_PATTERNS);
  for (const match of secretMatches) {
    errors.push(`secret_pattern_${match}`);
  }

  const dangerousMatches = collectPatternMatches(markdown, DANGEROUS_PATTERNS);
  for (const match of dangerousMatches) {
    errors.push(`dangerous_pattern_${match}`);
  }

  if (markdown.length > 65536) {
    warnings.push("draft_is_large");
  }

  if (!/^#\s+/m.test(markdown)) {
    warnings.push("missing_h1");
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    frontmatter,
  };
}

export async function validateSkillDraftFile(path) {
  const markdown = await readFile(path, "utf-8");
  return validateSkillDraftMarkdown(markdown);
}
