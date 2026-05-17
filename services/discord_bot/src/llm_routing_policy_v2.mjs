import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { appConfig } from "./config.mjs";

const DEFAULT_POLICY_PATH = resolve(
  appConfig.repoRoot,
  "configs",
  "discord",
  "llm_routing_policy.json",
);
const LOCAL_POLICY_PATH = resolve(
  appConfig.repoRoot,
  "configs",
  "discord",
  "llm_routing_policy.local.json",
);

function resolvePolicyPath() {
  return process.env.LLM_ROUTING_POLICY_PATH || (
    existsSync(LOCAL_POLICY_PATH) ? LOCAL_POLICY_PATH : DEFAULT_POLICY_PATH
  );
}

const VALID_MODES = new Set(["hybrid", "api_only", "local_only"]);

function normalizeMode(mode, fallback = "hybrid") {
  const value = String(mode || "").trim().toLowerCase();
  return VALID_MODES.has(value) ? value : fallback;
}

function basePolicy() {
  return {
    defaultMode: "hybrid",
    channelModeOverrides: {},
    apiWrapTechnicalPrompt: true,
    localFailureFallbackToApi: true,
    localOnlyFailureMessage: "ローカルLLMの応答生成に失敗しました。しばらく待ってから再実行してください。",
  };
}

function sanitizePolicy(input) {
  const base = basePolicy();
  const source = input && typeof input === "object" ? input : {};
  const channelRaw = source.channelModeOverrides && typeof source.channelModeOverrides === "object"
    ? source.channelModeOverrides
    : {};

  const channelModeOverrides = {};
  for (const [channelId, mode] of Object.entries(channelRaw)) {
    if (!String(channelId).trim()) continue;
    channelModeOverrides[String(channelId)] = normalizeMode(mode, base.defaultMode);
  }

  return {
    defaultMode: normalizeMode(source.defaultMode, base.defaultMode),
    channelModeOverrides,
    apiWrapTechnicalPrompt: source.apiWrapTechnicalPrompt !== false,
    localFailureFallbackToApi: source.localFailureFallbackToApi !== false,
    localOnlyFailureMessage: String(source.localOnlyFailureMessage || base.localOnlyFailureMessage),
  };
}

export function getLlmRoutingPolicyPath() {
  return resolvePolicyPath();
}

export function loadLlmRoutingPolicy() {
  const policyPath = resolvePolicyPath();
  if (!existsSync(policyPath)) {
    return sanitizePolicy({});
  }
  try {
    const raw = readFileSync(policyPath, "utf-8");
    const parsed = JSON.parse(raw);
    return sanitizePolicy(parsed);
  } catch {
    return sanitizePolicy({});
  }
}

export function resolveLlmMode({ channelId }) {
  const policy = loadLlmRoutingPolicy();
  const key = String(channelId || "").trim();
  const mode = key && policy.channelModeOverrides[key]
    ? policy.channelModeOverrides[key]
    : policy.defaultMode;
  return {
    mode: normalizeMode(mode, policy.defaultMode),
    policy,
    source: key && policy.channelModeOverrides[key] ? "channel_override" : "default",
  };
}

export function setLlmMode({ scope, mode, channelId }) {
  const normalizedMode = normalizeMode(mode, "");
  if (!normalizedMode) {
    throw new Error("Invalid llm mode. Use hybrid, api_only, or local_only.");
  }

  const policy = loadLlmRoutingPolicy();
  if (scope === "global") {
    policy.defaultMode = normalizedMode;
  } else if (scope === "channel") {
    const key = String(channelId || "").trim();
    if (!key) {
      throw new Error("Channel mode update requires channelId.");
    }
    policy.channelModeOverrides[key] = normalizedMode;
  } else {
    throw new Error("Invalid scope. Use global or channel.");
  }

  const policyPath = resolvePolicyPath();
  mkdirSync(resolve(policyPath, ".."), { recursive: true });
  writeFileSync(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
  return policy;
}
