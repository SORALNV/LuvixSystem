import { runLuvixPrompt } from "./openclaw_bridge.mjs";
import { resolveLlmMode } from "./llm_routing_policy_v2.mjs";
import { classifyRoute, generateLocalReply } from "../../../routing/router_v2.mjs";

const LOCAL_COMPARE_TIMEOUT_MS = Number.parseInt(
  process.env.LUVIX_LOCAL_COMPARE_TIMEOUT_MS || "20000",
  10,
);

function shouldUseApiJapaneseWrap(prompt) {
  const trimmed = String(prompt || "").trim();
  if (!trimmed) return false;
  return /openclaw|service|systemd|git|github|docker|python|javascript|typescript|node|api|コード|実装|修正|デバッグ|ログ|設定|手順|再起動|エラー|例外|翻訳|和訳|英訳/i.test(trimmed);
}

function buildApiWrappedPrompt(prompt, enabled) {
  if (!enabled) return prompt;
  if (!shouldUseApiJapaneseWrap(prompt)) return prompt;
  return [
    "You may reason in English internally, but answer the user in Japanese.",
    "ユーザーへの最終回答は必ず日本語で返してください。",
    "",
    String(prompt).trim(),
  ].join("\n");
}

async function callLocal(prompt) {
  const text = await generateLocalReply(prompt);
  return {
    text,
    engine: "local",
  };
}

async function callApi(prompt, sessionId, apiWrapEnabled) {
  const wrappedPrompt = buildApiWrappedPrompt(prompt, apiWrapEnabled);
  const result = await runLuvixPrompt({ prompt: wrappedPrompt, sessionId });
  return {
    text: result.text,
    engine: "api",
  };
}

function summarizeError(error) {
  return String(error?.message || error || "unknown error").slice(0, 240);
}

async function withTiming(label, fn) {
  const startedAt = Date.now();
  try {
    const value = await fn();
    return {
      ok: true,
      label,
      durationMs: Date.now() - startedAt,
      value,
    };
  } catch (error) {
    return {
      ok: false,
      label,
      durationMs: Date.now() - startedAt,
      error: summarizeError(error),
    };
  }
}

async function withTimeout(promise, timeoutMs, label) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({
        ok: false,
        label,
        durationMs: timeoutMs,
        error: `${label} timed out after ${timeoutMs}ms`,
      });
    }, timeoutMs);
  });
  const result = await Promise.race([promise, timeout]);
  if (timer) clearTimeout(timer);
  return result;
}

function buildLocalComparison(result) {
  if (!result?.ok) {
    return {
      ok: false,
      durationMs: result?.durationMs ?? null,
      error: result?.error || "local comparison failed",
    };
  }

  const text = String(result.value?.text || "").trim();
  return {
    ok: true,
    durationMs: result.durationMs,
    chars: text.length,
    preview: text.replace(/\s+/g, " ").slice(0, 160),
  };
}

function buildComparisonRecommendation(prompt, localComparison) {
  const text = String(prompt || "");
  if (/添付画像|画像|image|attachment/i.test(text)) return "api_recommended_image";
  if (!localComparison?.ok) return "api_recommended_local_failed";
  if (localComparison.chars > 500) return "api_recommended_local_too_long";
  if (/openclaw|systemd|service|api|コード|実装|修正|デバッグ|翻訳|予定|calendar|google/i.test(text)) {
    return "api_recommended_task_complex";
  }
  return "local_candidate_short_simple";
}

export async function runDualLlmPrompt({
  prompt,
  sessionId,
  channelId,
  forceMode,
  localOnlyNoApiFallback = false,
}) {
  const resolved = resolveLlmMode({ channelId });
  const policy = resolved.policy;
  const mode = String(forceMode || resolved.mode || "hybrid");

  if (mode === "api_only") {
    const apiPromise = withTiming("api", () => callApi(prompt, sessionId, policy.apiWrapTechnicalPrompt));
    const localPromise = withTimeout(
      withTiming("local_compare", () => callLocal(prompt)),
      Number.isFinite(LOCAL_COMPARE_TIMEOUT_MS) ? LOCAL_COMPARE_TIMEOUT_MS : 20000,
      "local_compare",
    );
    const [apiResult, localResult] = await Promise.all([apiPromise, localPromise]);
    if (!apiResult.ok) {
      throw new Error(apiResult.error || "API LLM request failed");
    }
    const localComparison = buildLocalComparison(localResult);
    return {
      ...apiResult.value,
      mode,
      source: "policy",
      route: "api",
      category: "api",
      reason: "mode api_only",
      apiDurationMs: apiResult.durationMs,
      localComparison,
      comparisonRecommendation: buildComparisonRecommendation(prompt, localComparison),
    };
  }

  if (mode === "local_only") {
    try {
      const local = await callLocal(prompt);
      return {
        ...local,
        mode,
        source: "policy",
        route: "local",
        category: "chat",
        reason: "mode local_only",
      };
    } catch (error) {
      if (localOnlyNoApiFallback || !policy.localFailureFallbackToApi) {
        const e = new Error(policy.localOnlyFailureMessage);
        e.cause = error;
        throw e;
      }
      const api = await callApi(prompt, sessionId, policy.apiWrapTechnicalPrompt);
      return {
        ...api,
        mode,
        source: "local_failed_fallback_api",
        route: "api",
        category: "api",
        reason: String(error?.message || "local generation failed"),
      };
    }
  }

  const routing = await classifyRoute(prompt);
  if (routing.route === "local") {
    try {
      const local = await callLocal(prompt);
      return {
        ...local,
        mode,
        source: routing.source,
        route: "local",
        category: routing.category,
        reason: routing.reason,
      };
    } catch (error) {
      const api = await callApi(prompt, sessionId, policy.apiWrapTechnicalPrompt);
      return {
        ...api,
        mode,
        source: "local_failed_fallback_api",
        route: "api",
        category: routing.category,
        reason: String(error?.message || "local generation failed"),
      };
    }
  }

  const api = await callApi(prompt, sessionId, policy.apiWrapTechnicalPrompt);
  return {
    ...api,
    mode,
    source: routing.source,
    route: "api",
    category: routing.category,
    reason: routing.reason,
  };
}
