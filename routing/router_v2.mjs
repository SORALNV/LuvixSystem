import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const ROUTER_PROMPT_PATH = resolve(THIS_DIR, "router_prompt_v2.txt");

const ROUTER_PROMPT = readFileSync(ROUTER_PROMPT_PATH, "utf-8").trim();

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (Number.isNaN(parsed)) return fallback;
  return parsed;
}

function envConfig() {
  return {
    baseUrl: process.env.LOCAL_ROUTER_BASE_URL || "http://127.0.0.1:8081/v1",
    apiKey: process.env.LOCAL_ROUTER_API_KEY || "not-needed",
    model: process.env.LOCAL_ROUTER_ALIAS || "nemotron3-nano-4b-router",
    timeoutMs: parseInteger(process.env.LOCAL_ROUTER_TIMEOUT_MS, 30000),
    localReplyMaxTokens: parseInteger(process.env.LOCAL_ROUTER_LOCAL_MAX_TOKENS, 96),
    routeMaxTokens: parseInteger(process.env.LOCAL_ROUTER_ROUTE_MAX_TOKENS, 80),
  };
}

function forceApiByPolicy(prompt) {
  const trimmed = prompt.trim();
  if (!trimmed) return false;

  if (trimmed.length > 24 || trimmed.includes("\n")) {
    return true;
  }

  const translationLike = /翻訳|和訳|英訳|translate|訳して|訳してください|日本語にして|英語にして/i.test(trimmed);
  if (translationLike) return true;

  const technicalLike = /openclaw|service|systemd|git|github|docker|python|javascript|typescript|node|api|コード|実装|修正|デバッグ|ログ|設定|手順|再起動|エラー|例外/i.test(trimmed);
  if (technicalLike) return true;

  const explanationLike = /詳しく|詳細|理由|比較|提案|解説|説明|なぜ|どうして|どうやって|手順/i.test(trimmed);
  if (explanationLike) return true;

  const ambiguousLike = /おすすめ|どれ|どう思う|相談|案|助けて|考えて/i.test(trimmed);
  if (ambiguousLike) return true;

  return false;
}

function allowLocalByPolicy(prompt) {
  const trimmed = prompt.trim();
  if (!trimmed) return true;
  if (forceApiByPolicy(trimmed)) return false;

  const greetingLike = /^(おはよう|こんにちは|こんばんは|やあ|もしもし|hi|hello)([。!！?？])?$/i.test(trimmed);
  if (greetingLike) return true;

  const yesNoLike = /^(はい|いいえ|yes|no|ok|okay|了解|可能|不可|オン|オフ)([。!！?？])?$/i.test(trimmed);
  if (yesNoLike) return true;

  const shortStatusLike = /(状態|稼働|ステータス|status|cpu|ram|swap|ssd|温度)/i.test(trimmed);
  if (shortStatusLike && trimmed.length <= 24) return true;

  return false;
}

function extractJsonObject(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function heuristicFallback(prompt) {
  const route = forceApiByPolicy(prompt) || !allowLocalByPolicy(prompt) ? "api" : "local";
  return {
    category: route === "local" ? "chat" : "api",
    route,
    complexity: route === "local" ? "simple" : "complex",
    reason: "heuristic fallback",
  };
}

async function postChat(messages, maxTokens, temperature = 0.0, jsonMode = false) {
  const cfg = envConfig();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        chat_template_kwargs: {
          enable_thinking: false,
        },
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`local router HTTP ${response.status}`);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("local router empty content");
    }
    return content.trim();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeClassification(parsed) {
  const categorySet = new Set(["chat", "api", "system", "rag", "codex", "calendar"]);
  const routeSet = new Set(["local", "api"]);
  const complexitySet = new Set(["simple", "complex"]);

  const category = String(parsed?.category || "").toLowerCase();
  const route = String(parsed?.route || "").toLowerCase();
  const complexity = String(parsed?.complexity || "").toLowerCase();
  const reason = String(parsed?.reason || "").slice(0, 160);

  if (!categorySet.has(category) || !routeSet.has(route) || !complexitySet.has(complexity)) {
    return null;
  }

  return {
    category,
    route,
    complexity,
    reason: reason || "router model output",
  };
}

function applyRouteGuardrails(prompt, classified) {
  if (!classified) return classified;
  if (forceApiByPolicy(prompt) || (classified.route === "local" && !allowLocalByPolicy(prompt))) {
    return {
      ...classified,
      category: "api",
      route: "api",
      complexity: "complex",
      reason: "guardrail override: conservative policy",
    };
  }
  return classified;
}

export async function classifyRoute(prompt) {
  const trimmed = String(prompt || "").trim();
  if (!trimmed) {
    return {
      category: "chat",
      route: "local",
      complexity: "simple",
      reason: "empty input fallback",
      source: "fallback",
    };
  }

  if (forceApiByPolicy(trimmed)) {
    return {
      category: "api",
      route: "api",
      complexity: "complex",
      reason: "policy: translation/technical/long/ambiguous -> api",
      source: "policy",
    };
  }

  if (!allowLocalByPolicy(trimmed)) {
    return {
      category: "api",
      route: "api",
      complexity: "complex",
      reason: "policy: conservative local gating",
      source: "policy",
    };
  }

  try {
    const content = await postChat([
      { role: "system", content: ROUTER_PROMPT },
      { role: "user", content: trimmed },
    ], envConfig().routeMaxTokens, 0.0, true);

    const parsed = applyRouteGuardrails(trimmed, normalizeClassification(extractJsonObject(content)));
    if (parsed) {
      return {
        ...parsed,
        source: "model",
      };
    }

    const fallback = heuristicFallback(trimmed);
    return {
      ...fallback,
      source: "fallback",
    };
  } catch {
    const fallback = heuristicFallback(trimmed);
    return {
      ...fallback,
      source: "fallback",
    };
  }
}

export async function generateLocalReply(prompt) {
  const trimmed = String(prompt || "").trim();
  if (!trimmed) {
    throw new Error("local reply prompt is empty");
  }

  const cfg = envConfig();
  const content = await postChat([
    {
      role: "system",
      content: "あなたはLuvixの軽量ローカル応答層です。日本語で簡潔に回答してください。長文説明は避けてください。",
    },
    { role: "user", content: trimmed },
  ], cfg.localReplyMaxTokens, 0.2);

  return content;
}
