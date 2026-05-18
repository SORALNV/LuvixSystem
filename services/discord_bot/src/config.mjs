import { config as loadDotenv } from "dotenv";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, "..", "..", "..");
const DEFAULT_ENV_PATH = resolve(REPO_ROOT, ".env");
const DEFAULT_OPENCLAW_BIN = resolve(dirname(process.execPath), "openclaw");
const DEFAULT_POLICY_PATH = resolve(REPO_ROOT, "configs", "discord", "discord_policy.json");
const LOCAL_POLICY_PATH = resolve(REPO_ROOT, "configs", "discord", "discord_policy.local.json");

loadDotenv({ path: process.env.LUVIX_ENV_FILE || DEFAULT_ENV_PATH, override: false });

function parseStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((part) => String(part).trim())
    .filter(Boolean);
}

function parseBoolean(value, defaultValue) {
  if (value == null || value.trim() === "") return defaultValue;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseInteger(value, defaultValue) {
  if (value == null || value.trim() === "") return defaultValue;
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return parsed;
}

function parsePolicyInteger(value, defaultValue) {
  if (value == null) return defaultValue;
  const parsed = Number.parseInt(String(value), 10);
  if (Number.isNaN(parsed)) return defaultValue;
  return parsed;
}

function loadDiscordPolicy() {
  const policyPath = process.env.DISCORD_POLICY_PATH || (
    existsSync(LOCAL_POLICY_PATH) ? LOCAL_POLICY_PATH : DEFAULT_POLICY_PATH
  );

  if (!existsSync(policyPath)) {
    return {
      path: policyPath,
      data: {},
    };
  }

  const raw = readFileSync(policyPath, "utf-8");
  const parsed = JSON.parse(raw);
  return {
    path: policyPath,
    data: parsed && typeof parsed === "object" ? parsed : {},
  };
}

const loadedPolicy = loadDiscordPolicy();
const policy = loadedPolicy.data;

export const appConfig = {
  repoRoot: REPO_ROOT,
  envPath: process.env.LUVIX_ENV_FILE || DEFAULT_ENV_PATH,
  discordPolicyPath: loadedPolicy.path,
  discordBotToken: process.env.DISCORD_BOT_TOKEN || "",
  discordPolicy: {
    allowedUserIds: parseStringArray(policy.allowedUserIds),
    allowedGuildIds: parseStringArray(policy.allowedGuildIds),
    allowedChannelIds: parseStringArray(policy.allowedChannelIds),
    commandRegistrationGuildIds: parseStringArray(policy.commandRegistrationGuildIds),
    noMentionChatChannelIds: parseStringArray(policy.noMentionChatChannelIds),
    logChannelId: typeof policy.logChannelId === "string" ? policy.logChannelId.trim() : "",
    dailySummaryEnabled:
      typeof policy.dailySummaryEnabled === "boolean" ? policy.dailySummaryEnabled : true,
    dailySummaryIntervalHours: Math.max(
      1,
      parsePolicyInteger(policy.dailySummaryIntervalHours, 24),
    ),
    allowDirectMessages: Boolean(policy.allowDirectMessages),
    enableMentionReply:
      typeof policy.enableMentionReply === "boolean" ? policy.enableMentionReply : true,
  },
  luvixOpenclawBin: process.env.LUVIX_OPENCLAW_BIN || DEFAULT_OPENCLAW_BIN,
  luvixOpenclawProfile: process.env.LUVIX_OPENCLAW_PROFILE || "luvix",
  luvixOpenclawAgentTimeoutSeconds: parseInteger(
    process.env.LUVIX_OPENCLAW_AGENT_TIMEOUT_SECONDS,
    90,
  ),
  luvixOpenclawHealthTimeoutMs: parseInteger(
    process.env.LUVIX_OPENCLAW_HEALTH_TIMEOUT_MS,
    3000,
  ),
  luvixOpenclawMessagePrefix: process.env.LUVIX_OPENCLAW_MESSAGE_PREFIX || "/no_think",
  discordEnableMessageContentIntent: parseBoolean(
    process.env.DISCORD_ENABLE_MESSAGE_CONTENT_INTENT,
    false,
  ),
  memoryRoot: process.env.LUVIX_MEMORY_ROOT || "/home/jetson/LuvixMemory",
  memoryAutoWikiIngestEnabled: parseBoolean(
    process.env.MEMORY_AUTO_WIKI_INGEST_ENABLED,
    true,
  ),
  memoryImplicitCaptureEnabled: parseBoolean(
    process.env.MEMORY_IMPLICIT_CAPTURE_ENABLED,
    true,
  ),
  googleCalendar: {
    clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET || "",
    refreshToken: process.env.GOOGLE_CALENDAR_REFRESH_TOKEN || "",
    calendarId: process.env.GOOGLE_CALENDAR_ID || "primary",
    timezone: process.env.GOOGLE_CALENDAR_TIMEZONE || "Asia/Tokyo",
    maxEvents: parseInteger(process.env.GOOGLE_CALENDAR_MAX_EVENTS, 20),
  },
};

export function assertDiscordConfig() {
  const missing = [];
  if (!appConfig.discordBotToken) missing.push("DISCORD_BOT_TOKEN");
  if (missing.length > 0) {
    throw new Error(`Missing required Discord environment variables: ${missing.join(", ")}`);
  }
}

export function hasAnyAllowlist() {
  return (
    appConfig.discordPolicy.allowedUserIds.length > 0 ||
    appConfig.discordPolicy.allowedGuildIds.length > 0 ||
    appConfig.discordPolicy.allowedChannelIds.length > 0
  );
}

export function resolveCommandRegistrationGuildIds(knownGuildIds) {
  if (appConfig.discordPolicy.commandRegistrationGuildIds.length > 0) {
    return appConfig.discordPolicy.commandRegistrationGuildIds;
  }

  if (knownGuildIds.length === 1) {
    return knownGuildIds;
  }

  throw new Error(
    `Command registration target is ambiguous. Set commandRegistrationGuildIds in ${appConfig.discordPolicyPath}.`,
  );
}

export function checkDiscordAccess({ userId, guildId, channelId, knownGuildIds = [] }) {
  if (!guildId) {
    if (appConfig.discordPolicy.allowDirectMessages) {
      return { allowed: true };
    }
    return { allowed: false, reason: "direct messages are disabled" };
  }

  if (!hasAnyAllowlist()) {
    if (knownGuildIds.length === 1 && knownGuildIds[0] === guildId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `access policy is not configured; edit ${appConfig.discordPolicyPath}`,
    };
  }

  if (
    appConfig.discordPolicy.allowedUserIds.length > 0 &&
    !appConfig.discordPolicy.allowedUserIds.includes(userId)
  ) {
    return { allowed: false, reason: "user is not allowlisted" };
  }

  if (appConfig.discordPolicy.allowedGuildIds.length > 0) {
    if (!appConfig.discordPolicy.allowedGuildIds.includes(guildId)) {
      return { allowed: false, reason: "guild is not allowlisted" };
    }
  }

  if (
    appConfig.discordPolicy.allowedChannelIds.length > 0 &&
    (!channelId || !appConfig.discordPolicy.allowedChannelIds.includes(channelId))
  ) {
    return { allowed: false, reason: "channel is not allowlisted" };
  }

  return { allowed: true };
}
