import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { appConfig } from "./config.mjs";

function parseInteger(value, fallback) {
  if (value == null || String(value).trim() === "") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (Number.isNaN(parsed)) return fallback;
  return parsed;
}

function parseNumber(value, fallback) {
  if (value == null || String(value).trim() === "") return fallback;
  const parsed = Number.parseFloat(String(value));
  if (!Number.isFinite(parsed)) return fallback;
  return parsed;
}

function parseBoolean(value, fallback) {
  if (value == null || String(value).trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function loadJsonIfExists(path, fallback) {
  if (!existsSync(path)) return fallback;
  try {
    const raw = readFileSync(path, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

export function loadSchedulerPolicy() {
  const defaultPolicyPath = resolve(
    appConfig.repoRoot,
    "configs",
    "discord",
    "scheduler_policy.json",
  );

  const fromFile = loadJsonIfExists(defaultPolicyPath, {});
  const policy = {
    path: defaultPolicyPath,
    enabled: parseBoolean(fromFile.enabled, true),
    notifyChannelId: (
      process.env.DISCORD_NOTIFY_CHANNEL_ID
      || String(fromFile.notifyChannelId || "").trim()
      || appConfig.discordPolicy.logChannelId
      || ""
    ),
    timezone: String(fromFile.timezone || "Asia/Tokyo"),
    morning: {
      enabled: parseBoolean(fromFile?.morning?.enabled, true),
      text: String(fromFile?.morning?.text || "おはようございます。Luvix の定期モニタリングです。"),
    },
    night: {
      enabled: parseBoolean(fromFile?.night?.enabled, true),
      text: String(fromFile?.night?.text || "明日の準備リマインドです。予定・重要タスク・通知設定を確認してください。"),
    },
    health: {
      enabled: parseBoolean(fromFile?.health?.enabled, true),
      cooldownMinutes: clamp(
        parseInteger(
          process.env.SCHED_ALERT_COOLDOWN_MINUTES,
          parseInteger(fromFile?.health?.cooldownMinutes, 60),
        ),
        1,
        24 * 60,
      ),
      thresholds: {
        ramUsedPct: clamp(
          parseNumber(process.env.SCHED_HEALTH_RAM_PCT, parseNumber(fromFile?.health?.thresholds?.ramUsedPct, 85)),
          1,
          100,
        ),
        swapUsedPct: clamp(
          parseNumber(process.env.SCHED_HEALTH_SWAP_PCT, parseNumber(fromFile?.health?.thresholds?.swapUsedPct, 40)),
          0,
          100,
        ),
        diskUsedPct: clamp(
          parseNumber(process.env.SCHED_HEALTH_DISK_PCT, parseNumber(fromFile?.health?.thresholds?.diskUsedPct, 90)),
          1,
          100,
        ),
        cpuTempC: clamp(
          parseNumber(process.env.SCHED_HEALTH_CPU_TEMP_C, parseNumber(fromFile?.health?.thresholds?.cpuTempC, 80)),
          20,
          120,
        ),
      },
    },
    stateFile: process.env.SCHED_STATE_FILE
      || String(fromFile.stateFile || "")
      || resolve(homedir(), ".openclaw-luvix", "scheduler_state.json"),
  };

  return policy;
}
