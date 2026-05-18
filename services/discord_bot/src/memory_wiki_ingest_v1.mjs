import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, relative, resolve, sep } from "node:path";
import { appConfig } from "./config.mjs";

let ingestQueue = Promise.resolve();

function isUnder(parent, child) {
  const normalizedParent = resolve(parent);
  const normalizedChild = resolve(child);
  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}${sep}`);
}

function jstDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function isoNow(date = new Date()) {
  return date.toISOString();
}

function slugify(value) {
  return String(value || "source")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "source";
}

function escapeFrontmatter(value) {
  return String(value ?? "").replace(/"/g, '\\"');
}

function stripFrontmatter(markdown) {
  return String(markdown || "").replace(/^---\n[\s\S]*?\n---\n?/, "").trim();
}

function extractFrontmatterValue(markdown, key) {
  const match = String(markdown || "").match(new RegExp(`^${key}:\\s*"?([^"\\n]+)"?\\s*$`, "m"));
  return match?.[1]?.trim() || "";
}

function makeExcerpt(markdown, maxChars = 1200) {
  const body = stripFrontmatter(markdown);
  const preferred = body.match(/^## (?:Fetched Text|Content)\s*\n([\s\S]*?)(?:\n## |\n?$)/m)?.[1] || body;
  return preferred
    .replace(/^#+\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxChars);
}

function selectImportantLines(markdown, maxLines = 8) {
  const body = stripFrontmatter(markdown);
  const text = body.match(/^## (?:Fetched Text|Content)\s*\n([\s\S]*?)(?:\n## |\n?$)/m)?.[1] || body;
  const candidates = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*]\s+/, "").trim())
    .filter((line) => line.length >= 20 && !line.startsWith("#"))
    .slice(0, maxLines);
  return candidates.length ? candidates : ["No structured details extracted yet."];
}

function outputDirForSource(memoryRoot, sourcePath) {
  const rawRoot = resolve(memoryRoot, "raw_sources");
  const articlesRoot = resolve(rawRoot, "articles");
  const papersRoot = resolve(rawRoot, "papers");
  const wikiRoot = resolve(memoryRoot, "wiki");
  if (isUnder(papersRoot, sourcePath)) return resolve(wikiRoot, "papers");
  if (isUnder(articlesRoot, sourcePath)) return resolve(wikiRoot, "articles");
  return resolve(wikiRoot, "articles");
}

function sectionNameForOutput(outputPath) {
  return outputPath.includes(`${sep}wiki${sep}papers${sep}`) ? "Papers" : "Articles";
}

async function atomicWrite(path, content) {
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmpPath, content, { encoding: "utf-8", flag: "wx" });
  await rename(tmpPath, path);
}

function buildSourceSummary({ title, sourceRel, sourceHash, rawMarkdown, outputRel, now }) {
  const excerpt = makeExcerpt(rawMarkdown);
  const details = selectImportantLines(rawMarkdown)
    .map((line) => `- ${line}`)
    .join("\n");
  return [
    "---",
    `title: "${escapeFrontmatter(title)}"`,
    "type: source_summary",
    "status: active",
    `created_at: "${isoNow(now)}"`,
    `updated_at: "${isoNow(now)}"`,
    `source_path: "${escapeFrontmatter(sourceRel)}"`,
    `source_sha256: "${sourceHash}"`,
    "tags:",
    "  - auto-ingested",
    "---",
    "",
    `# ${title}`,
    "",
    "## Summary",
    "",
    excerpt || "No text extracted yet.",
    "",
    "## Key Details",
    "",
    details,
    "",
    "## Connections",
    "",
    "- Not synthesized yet.",
    "",
    "## Open Questions",
    "",
    "- None recorded yet.",
    "",
    "## Source Notes",
    "",
    `- Source: ${sourceRel}`,
    `- Wiki page: ${outputRel}`,
    "- Generated automatically from a raw source capture.",
    "",
  ].join("\n");
}

function upsertIndexEntry(indexMarkdown, { sectionName, title, outputRel, sourceRel, now }) {
  let next = String(indexMarkdown || "").trimEnd();
  next = next.replace(/^updated_at:\s*"[^"]*"/m, `updated_at: "${isoNow(now)}"`);
  const heading = `### ${sectionName}`;
  const entry = `- [${title}](${outputRel}) - source: \`${sourceRel}\``;
  const entryRe = new RegExp(`^- \\[[^\\]]+\\]\\(${outputRel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\).*$`, "m");
  if (entryRe.test(next)) {
    return `${next.replace(entryRe, entry)}\n`;
  }
  const headingIndex = next.indexOf(heading);
  if (headingIndex === -1) {
    return `${next}\n\n${heading}\n\n${entry}\n`;
  }
  const insertAt = next.indexOf("\n", headingIndex + heading.length);
  const before = next.slice(0, insertAt + 1);
  let after = next.slice(insertAt + 1);
  after = after.replace(/^- No (?:article|paper) summaries yet\.\n?/m, "");
  return `${before}\n${entry}\n\n${after.replace(/^\n+/, "")}\n`;
}

async function appendWikiLog(memoryRoot, { sourceRel, outputRel, sourceHash, status, now }) {
  const logPath = resolve(memoryRoot, "wiki", "log.md");
  const current = await readFile(logPath, "utf-8").catch(() => [
    "---",
    'title: "LuvixMemory Wiki Log"',
    "type: log",
    "status: active",
    `created_at: "${isoNow(now)}"`,
    `updated_at: "${isoNow(now)}"`,
    "---",
    "",
    "# LuvixMemory Wiki Log",
    "",
  ].join("\n"));
  const next = `${current.trimEnd().replace(/^updated_at:\s*"[^"]*"/m, `updated_at: "${isoNow(now)}"`)}\n\n## [${jstDate(now)}] ${status} | Auto raw source ingest\n\n- source: \`${sourceRel}\`\n- wiki: \`${outputRel}\`\n- sha256: \`${sourceHash}\`\n`;
  await atomicWrite(logPath, next);
}

export async function ingestRawSourceToWiki({ sourcePath, now = new Date() } = {}) {
  const memoryRoot = resolve(appConfig.memoryRoot);
  const rawRoot = resolve(memoryRoot, "raw_sources");
  const resolvedSource = resolve(sourcePath || "");
  if (!isUnder(rawRoot, resolvedSource)) {
    throw new Error("Wiki ingest source must be under LuvixMemory/raw_sources.");
  }
  const rawMarkdown = await readFile(resolvedSource, "utf-8");
  const sourceHash = createHash("sha256").update(rawMarkdown).digest("hex");
  const sourceRel = relative(memoryRoot, resolvedSource);
  const outputDir = outputDirForSource(memoryRoot, resolvedSource);
  const wikiRoot = resolve(memoryRoot, "wiki");
  if (!isUnder(wikiRoot, outputDir)) {
    throw new Error("Wiki ingest output directory escaped wiki root.");
  }
  await mkdir(outputDir, { recursive: true });

  const title = extractFrontmatterValue(rawMarkdown, "title") || basename(resolvedSource, ".md");
  const outputPath = resolve(outputDir, `${slugify(basename(resolvedSource, ".md"))}.summary.md`);
  if (!isUnder(outputDir, outputPath)) {
    throw new Error("Wiki ingest output path escaped output directory.");
  }
  const outputRel = relative(resolve(memoryRoot, "wiki"), outputPath);

  const existing = await readFile(outputPath, "utf-8").catch(() => "");
  if (existing && extractFrontmatterValue(existing, "source_sha256") === sourceHash) {
    return {
      status: "skipped",
      reason: "unchanged",
      sourcePath: resolvedSource,
      sourceRel,
      outputPath,
      outputRel,
      sourceHash,
      title,
    };
  }

  const summary = buildSourceSummary({
    title,
    sourceRel,
    sourceHash,
    rawMarkdown,
    outputRel,
    now,
  });
  await atomicWrite(outputPath, summary);

  const indexPath = resolve(memoryRoot, "wiki", "index.md");
  const indexMarkdown = await readFile(indexPath, "utf-8");
  const nextIndex = upsertIndexEntry(indexMarkdown, {
    sectionName: sectionNameForOutput(outputPath),
    title,
    outputRel,
    sourceRel,
    now,
  });
  await atomicWrite(indexPath, nextIndex);
  await appendWikiLog(memoryRoot, {
    sourceRel,
    outputRel,
    sourceHash,
    status: existing ? "updated" : "created",
    now,
  });

  return {
    status: existing ? "updated" : "created",
    sourcePath: resolvedSource,
    sourceRel,
    outputPath,
    outputRel,
    sourceHash,
    title,
  };
}

export function enqueueRawSourceWikiIngest({ savedItems = [], onResult, onError } = {}) {
  if (!appConfig.memoryAutoWikiIngestEnabled) {
    return {
      enqueued: 0,
      disabled: true,
    };
  }
  const safeItems = savedItems
    .filter((item) => item?.outputPath)
    .slice(0, 5);
  for (const item of safeItems) {
    ingestQueue = ingestQueue
      .then(() => ingestRawSourceToWiki({ sourcePath: item.outputPath }))
      .then((result) => {
        if (typeof onResult === "function") onResult(result);
      })
      .catch((error) => {
        if (typeof onError === "function") onError(error, item);
      });
  }
  return {
    enqueued: safeItems.length,
    disabled: false,
  };
}
