import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DEFAULT_POLICY_PATH = resolve(REPO_ROOT, "configs", "llm_wiki", "llm_wiki_policy_v1.json");

export function loadWikiPolicy(path = DEFAULT_POLICY_PATH) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function toRepoRelative(path) {
  return relative(REPO_ROOT, path).replaceAll("\\", "/");
}

async function ensureDir(path) {
  await mkdir(path, { recursive: true });
}

async function walkMarkdownFiles(root) {
  const files = [];
  const entries = await readdir(root, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    const path = resolve(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...await walkMarkdownFiles(path));
    } else if (entry.isFile() && extname(entry.name).toLowerCase() === ".md") {
      files.push(path);
    }
  }
  return files;
}

export function parseFrontmatter(markdown) {
  if (!markdown.startsWith("---\n")) {
    return { hasFrontmatter: false, frontmatter: {}, body: markdown };
  }
  const end = markdown.indexOf("\n---", 4);
  if (end === -1) return { hasFrontmatter: false, frontmatter: {}, body: markdown };
  const raw = markdown.slice(4, end).trim();
  const frontmatter = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf(":");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    if (key) frontmatter[key] = value;
  }
  return { hasFrontmatter: true, frontmatter, body: markdown.slice(end + 4) };
}

export async function initWiki(policy = loadWikiPolicy()) {
  const dirs = [
    policy.rawDir,
    resolve(policy.rawDir, "articles"),
    resolve(policy.rawDir, "papers"),
    resolve(policy.rawDir, "assets"),
    policy.wikiDir,
    resolve(policy.wikiDir, "articles"),
    resolve(policy.wikiDir, "papers"),
    resolve(policy.wikiDir, "concepts"),
    resolve(policy.wikiDir, "entities"),
    resolve(policy.wikiDir, "queries"),
  ];
  for (const dir of dirs) await ensureDir(dir);

  if (!existsSync(policy.indexPath)) {
    await ensureDir(dirname(policy.indexPath));
    await writeFile(policy.indexPath, [
      "---",
      "title: \"Luvix LLM Wiki Index\"",
      "type: index",
      "status: active",
      `created_at: "${new Date().toISOString()}"`,
      `updated_at: "${new Date().toISOString()}"`,
      "---",
      "",
      "# Luvix LLM Wiki Index",
      "",
    ].join("\n"), "utf-8");
  }

  if (!existsSync(policy.logPath)) {
    await ensureDir(dirname(policy.logPath));
    await writeFile(policy.logPath, [
      "---",
      "title: \"Luvix LLM Wiki Log\"",
      "type: log",
      "status: active",
      `created_at: "${new Date().toISOString()}"`,
      `updated_at: "${new Date().toISOString()}"`,
      "---",
      "",
      "# Luvix LLM Wiki Log",
      "",
    ].join("\n"), "utf-8");
  }

  return { ok: true, rootDir: policy.rootDir };
}

export async function wikiStatus(policy = loadWikiPolicy()) {
  const rawFiles = await walkMarkdownFiles(policy.rawDir);
  const wikiFiles = await walkMarkdownFiles(policy.wikiDir);
  const byType = {};
  for (const path of wikiFiles) {
    const text = await readFile(path, "utf-8");
    const { frontmatter } = parseFrontmatter(text);
    const type = frontmatter.type || "unknown";
    byType[type] = (byType[type] || 0) + 1;
  }
  return {
    rootDir: policy.rootDir,
    rawMarkdownCount: rawFiles.length,
    wikiMarkdownCount: wikiFiles.length,
    wikiPagesByType: byType,
    indexExists: existsSync(policy.indexPath),
    logExists: existsSync(policy.logPath),
  };
}

export async function hashWikiSource(path) {
  const absolutePath = resolve(path);
  const buffer = await readFile(absolutePath);
  return {
    path: toRepoRelative(absolutePath),
    sha256: createHash("sha256").update(buffer).digest("hex"),
    bytes: buffer.byteLength,
  };
}

export async function lintWiki(policy = loadWikiPolicy()) {
  const errors = [];
  const warnings = [];
  const rawFiles = await walkMarkdownFiles(policy.rawDir);
  const wikiFiles = await walkMarkdownFiles(policy.wikiDir);
  const wikiBasenames = new Set(wikiFiles.map((path) => path.split("/").pop().replace(/\.md$/i, "")));
  const summarizedSources = new Set();

  for (const path of wikiFiles) {
    const text = await readFile(path, "utf-8");
    const rel = toRepoRelative(path);
    if (Buffer.byteLength(text, "utf-8") > policy.maxMarkdownBytes) {
      warnings.push({ file: rel, code: "large_markdown_file" });
    }
    const parsed = parseFrontmatter(text);
    if (!parsed.hasFrontmatter) {
      errors.push({ file: rel, code: "missing_frontmatter" });
    }
    for (const key of policy.requiredPageFrontmatter || []) {
      if (!parsed.frontmatter[key]) errors.push({ file: rel, code: `missing_${key}` });
    }
    if (parsed.frontmatter.type && !policy.allowedPageTypes.includes(parsed.frontmatter.type)) {
      errors.push({ file: rel, code: "invalid_page_type" });
    }
    if (parsed.frontmatter.source_path) {
      summarizedSources.add(resolve(REPO_ROOT, parsed.frontmatter.source_path));
      if (parsed.frontmatter.source_sha256 && existsSync(resolve(REPO_ROOT, parsed.frontmatter.source_path))) {
        const sourceText = readFileSync(resolve(REPO_ROOT, parsed.frontmatter.source_path));
        const actualHash = createHash("sha256").update(sourceText).digest("hex");
        if (actualHash !== parsed.frontmatter.source_sha256) {
          warnings.push({ file: rel, code: "source_hash_changed" });
        }
      }
    }
    const links = [...text.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((match) => match[1].trim());
    for (const link of links) {
      if (!wikiBasenames.has(link)) {
        warnings.push({ file: rel, code: "possible_broken_wikilink", link });
      }
    }
  }

  for (const path of rawFiles) {
    if (!summarizedSources.has(path)) {
      warnings.push({ file: toRepoRelative(path), code: "raw_markdown_without_summary" });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    counts: {
      rawMarkdown: rawFiles.length,
      wikiMarkdown: wikiFiles.length,
    },
  };
}
