import { mkdir, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, resolve, sep } from "node:path";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { appConfig } from "./config.mjs";

const REMEMBER_PREFIX_RE = /^(?:覚えといて|覚えておいて|記憶して|メモして|remember this)\s*[:：、,\n\s]*/i;
const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/gi;
const MAX_FETCH_BYTES = 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;
const IMPLICIT_MEMORY_MIN_CHARS = 12;
const IMPLICIT_MEMORY_MAX_CHARS = 1600;
const IMPLICIT_DURABLE_RE = /(目標|達成したい|やりたい|したい|目指|習得|学びたい|勉強したい|作りたい|できるように|時間割|授業|講義|通学|通勤|移動時間|締切|期限|毎週|平日|休日|朝|夜|睡眠|バイト|iPad|PC|家では|大学|学校|外では|電車|バス|制約|できる|できない|得意|苦手|短所|長所|性格|今のレベル|今は|頑張って|優先|優先度|予定背景|背景情報)/i;
const IMPLICIT_SELF_CONTEXT_RE = /(自分|俺|僕|私|うち|こっち|こちら|今後|将来|普段|いつも|基本|最近|今は|後で|あとで)/i;
const IMPLICIT_TRANSIENT_RE = /^(おはよう|こんにちは|こんばんは|ありがとう|了解|ok|OK|はい|うん|なるほど|テスト|test)$/i;

function slugify(value) {
  return String(value || "discord-memory")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "discord-memory";
}

function escapeFrontmatter(value) {
  return String(value ?? "").replace(/"/g, '\\"');
}

function isUnder(parent, child) {
  const normalizedParent = resolve(parent);
  const normalizedChild = resolve(child);
  return normalizedChild === normalizedParent || normalizedChild.startsWith(`${normalizedParent}${sep}`);
}

function jstStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}-${get("minute")}-${get("second")}+09-00`;
}

export function extractRememberRequest(text) {
  const raw = String(text || "").trim();
  if (!REMEMBER_PREFIX_RE.test(raw)) {
    return null;
  }
  const content = raw.replace(REMEMBER_PREFIX_RE, "").trim();
  if (!content) {
    return {
      ok: false,
      reason: "empty",
      content: "",
    };
  }
  return {
    ok: true,
    content,
  };
}

export function extractImplicitMemoryCandidate(text, { images = [] } = {}) {
  if (!appConfig.memoryImplicitCaptureEnabled) return null;
  if (images.length > 0) return null;

  const raw = String(text || "").trim();
  if (
    raw.length < IMPLICIT_MEMORY_MIN_CHARS ||
    raw.length > IMPLICIT_MEMORY_MAX_CHARS ||
    IMPLICIT_TRANSIENT_RE.test(raw)
  ) {
    return null;
  }
  if (REMEMBER_PREFIX_RE.test(raw)) return null;
  if (/^(!used|\/used)$/i.test(raw)) return null;

  const durable = IMPLICIT_DURABLE_RE.test(raw);
  if (!durable) return null;

  const questionLike = /[?？]$/.test(raw) || /(?:どう|どこ|なに|何|いつ|誰|できますか|できるかな|ですか|かな)$/.test(raw);
  const selfContext = IMPLICIT_SELF_CONTEXT_RE.test(raw);
  const longEnoughStatement = raw.length >= 28 && /[。.!！\n]/.test(raw);
  if (questionLike && !selfContext && !longEnoughStatement) return null;

  return {
    ok: true,
    content: raw,
    reason: selfContext ? "durable_self_context" : "durable_context",
  };
}

export function extractUrls(text) {
  return [...String(text || "").matchAll(URL_RE)]
    .map((match) => match[0].replace(/[)、。，.]+$/g, ""))
    .filter(Boolean);
}

function isPrivateAddress(address) {
  const normalized = String(address || "").toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(normalized);
  if (family === 4) {
    return (
      normalized.startsWith("10.") ||
      normalized.startsWith("127.") ||
      normalized.startsWith("169.254.") ||
      normalized.startsWith("192.168.") ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(normalized) ||
      /^0\./.test(normalized) ||
      /^224\./.test(normalized) ||
      /^255\./.test(normalized)
    );
  }
  if (family === 6) {
    if (normalized.startsWith("::ffff:")) {
      return isPrivateAddress(normalized.slice("::ffff:".length));
    }
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("ff")
    );
  }
  return false;
}

async function assertSafeFetchUrl(urlText) {
  const parsed = new URL(urlText);
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http/https URLs can be captured.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with credentials cannot be captured.");
  }
  if (parsed.port && !["80", "443"].includes(parsed.port)) {
    throw new Error("Only standard http/https ports can be captured.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    isPrivateAddress(host)
  ) {
    throw new Error("Private or local URLs cannot be captured.");
  }

  const records = await lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
    throw new Error("URLs resolving to private or local addresses cannot be captured.");
  }

  return parsed;
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function htmlToText(html) {
  return decodeHtmlEntities(String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|main|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim());
}

function extractHtmlTitle(html) {
  const match = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return decodeHtmlEntities(match?.[1] || "").replace(/\s+/g, " ").trim();
}

async function fetchTextUrl(urlText, redirectsRemaining = MAX_REDIRECTS) {
  const parsed = await assertSafeFetchUrl(urlText);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(parsed.href, {
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "User-Agent": "LuvixMemoryBot/1.0",
        "Accept": "text/html,text/plain,text/markdown,application/xhtml+xml;q=0.9,*/*;q=0.1",
      },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      if (redirectsRemaining <= 0) {
        throw new Error("URL fetch exceeded redirect limit.");
      }
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("URL redirect did not include a location.");
      }
      const nextUrl = new URL(location, parsed.href);
      return fetchTextUrl(nextUrl.href, redirectsRemaining - 1);
    }
    if (!response.ok) {
      throw new Error(`URL fetch failed (${response.status})`);
    }
    const contentLength = Number.parseInt(response.headers.get("content-length") || "", 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_FETCH_BYTES) {
      throw new Error(`URL content exceeds ${MAX_FETCH_BYTES} bytes.`);
    }
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain") &&
      !contentType.includes("text/markdown") &&
      !contentType.includes("application/xhtml")
    ) {
      throw new Error(`Unsupported URL content type: ${contentType}`);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("URL response body is empty.");
    }
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FETCH_BYTES) {
        throw new Error(`URL content exceeds ${MAX_FETCH_BYTES} bytes.`);
      }
      chunks.push(value);
    }
    const raw = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
    const title = contentType.includes("html") || /<html|<body|<title/i.test(raw)
      ? extractHtmlTitle(raw)
      : "";
    const text = contentType.includes("html") || /<html|<body|<title/i.test(raw)
      ? htmlToText(raw)
      : raw.trim();
    if (!text) {
      throw new Error("Fetched URL text is empty.");
    }
    return {
      url: parsed.href,
      title,
      contentType,
      text,
      bytes: total,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function atomicWrite(path, content) {
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmpPath, content, { encoding: "utf-8", flag: "wx" });
  await rename(tmpPath, path);
}

export async function saveDiscordMemoryRawSource({
  content,
  message,
  images = [],
  now = new Date(),
} = {}) {
  const normalizedContent = String(content || "").trim();
  if (!normalizedContent) {
    throw new Error("Memory content is empty.");
  }

  const outputDir = resolve(appConfig.memoryRoot, "raw_sources", "discord");
  await mkdir(outputDir, { recursive: true });

  const stamp = jstStamp(now);
  const hash = createHash("sha256").update(normalizedContent).digest("hex");
  const filename = `${stamp}-${slugify(normalizedContent)}-${hash.slice(0, 8)}.md`;
  const outputPath = resolve(outputDir, filename);
  if (!isUnder(outputDir, outputPath)) {
    throw new Error("Resolved memory output path escaped output directory.");
  }

  const markdown = [
    "---",
    `title: "Discord memory ${stamp}"`,
    "type: discord_memory_raw",
    "status: raw",
    `created_at: "${now.toISOString()}"`,
    `source: "discord"`,
    `message_id: "${escapeFrontmatter(message?.id || "")}"`,
    `guild_id: "${escapeFrontmatter(message?.guildId || "dm")}"`,
    `channel_id: "${escapeFrontmatter(message?.channelId || "dm")}"`,
    `author_id: "${escapeFrontmatter(message?.author?.id || "")}"`,
    `content_sha256: "${hash}"`,
    `image_count: ${images.length}`,
    "tags:",
    "  - discord",
    "  - memory-inbox",
    "---",
    "",
    "# Discord Memory Raw Source",
    "",
    "## Content",
    "",
    normalizedContent,
    "",
    "## Attachments",
    "",
    images.length > 0
      ? images.map((image, index) => (
        `- ${index + 1}. name=${image.name} contentType=${image.contentType} size=${image.size}`
      )).join("\n")
      : "- none",
    "",
  ].join("\n");

  await atomicWrite(outputPath, markdown);

  return {
    outputPath,
    filename,
    chars: normalizedContent.length,
    hash,
  };
}

export async function saveUrlRawSource({
  url,
  context = "",
  message,
  now = new Date(),
} = {}) {
  const fetched = await fetchTextUrl(url);
  const outputDir = resolve(appConfig.memoryRoot, "raw_sources", "articles");
  await mkdir(outputDir, { recursive: true });

  const stamp = jstStamp(now);
  const hash = createHash("sha256").update(fetched.text).digest("hex");
  const title = fetched.title || fetched.url;
  const filename = `${stamp}-${slugify(title)}-${hash.slice(0, 8)}.md`;
  const outputPath = resolve(outputDir, basename(filename));
  if (!isUnder(outputDir, outputPath)) {
    throw new Error("Resolved URL output path escaped output directory.");
  }

  const markdown = [
    "---",
    `title: "${escapeFrontmatter(title)}"`,
    "type: url_raw_source",
    "status: raw",
    `created_at: "${now.toISOString()}"`,
    `source: "discord_url_capture"`,
    `source_url: "${escapeFrontmatter(fetched.url)}"`,
    `source_content_type: "${escapeFrontmatter(fetched.contentType)}"`,
    `source_bytes: ${fetched.bytes}`,
    `message_id: "${escapeFrontmatter(message?.id || "")}"`,
    `guild_id: "${escapeFrontmatter(message?.guildId || "dm")}"`,
    `channel_id: "${escapeFrontmatter(message?.channelId || "dm")}"`,
    `author_id: "${escapeFrontmatter(message?.author?.id || "")}"`,
    `content_sha256: "${hash}"`,
    "tags:",
    "  - url-capture",
    "  - memory-inbox",
    "---",
    "",
    `# ${title}`,
    "",
    "## Source",
    "",
    fetched.url,
    "",
    ...(String(context || "").trim()
      ? ["## Discord Context", "", String(context).trim(), ""]
      : []),
    "## Fetched Text",
    "",
    fetched.text,
    "",
  ].join("\n");

  await atomicWrite(outputPath, markdown);
  return {
    outputPath,
    filename,
    chars: fetched.text.length,
    hash,
    url: fetched.url,
  };
}

export async function saveRememberRawSources({
  content,
  message,
  images = [],
} = {}) {
  const urls = extractUrls(content);
  if (urls.length === 0) {
    return [await saveDiscordMemoryRawSource({ content, message, images })];
  }
  const context = String(content || "").replace(URL_RE, "").trim();
  const saved = [];
  for (const url of urls.slice(0, 3)) {
    saved.push(await saveUrlRawSource({ url, context, message }));
  }
  return saved;
}
