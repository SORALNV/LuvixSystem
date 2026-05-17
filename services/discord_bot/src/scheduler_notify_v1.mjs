import { appConfig } from "./config.mjs";
import { getSystemUsageSnapshot } from "./system_usage.mjs";
import { loadSchedulerPolicy } from "./scheduler_policy_v1.mjs";
import {
  loadSchedulerState,
  markAlertSent,
  saveSchedulerState,
  shouldSendAlertNow,
} from "./scheduler_state_v1.mjs";

function parseArgs(argv) {
  const args = {
    mode: "",
    forceAlert: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--mode") {
      args.mode = String(argv[i + 1] || "").trim();
      i += 1;
      continue;
    }
    if (token === "--force-alert") {
      args.forceAlert = true;
      continue;
    }
  }
  return args;
}

function bytesToGiB(bytes) {
  return bytes / (1024 ** 3);
}

function formatNumber(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : "N/A";
}

function statusMark(ok) {
  return ok ? "OK" : "NG";
}

function formatNowJst() {
  const now = new Date();
  const date = now.toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const time = now.toLocaleTimeString("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${date} ${time} JST`;
}

function formatTomorrowJstDate() {
  const now = new Date();
  const tomorrow = new Date(now.getTime() + (24 * 60 * 60 * 1000));
  return tomorrow.toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
}

function buildServiceSummary(usage) {
  return [
    `OpenClaw Gateway: ${statusMark(
      usage.services.openclawGateway.tcpOpen
      && usage.services.openclawGateway.ready
      && usage.services.openclawGateway.live,
    )}`,
    `Discord Bot: ${usage.services.discordBot.state}`,
    `Local Router: ${statusMark(
      usage.services.localRouter.tcpOpen
      && usage.services.localRouter.health
      && usage.services.localRouter.models,
    )}`,
  ].join(" / ");
}

function buildHealthSummary(usage) {
  return [
    `RAM ${formatNumber(usage.ram.usedPct)}%`,
    `SWAP ${formatNumber(usage.swap.usedPct)}%`,
    `SSD ${usage.disk.root ? `${formatNumber(usage.disk.root.usedPct)}%` : "N/A"}`,
    `CPU温度 ${usage.cpu.tempC == null ? "N/A" : `${formatNumber(usage.cpu.tempC)}C`}`,
  ].join(" / ");
}

function evaluateHealthAlerts(usage, thresholds) {
  const alerts = [];
  if (usage.ram.usedPct >= thresholds.ramUsedPct) {
    alerts.push({
      key: "ram_used_pct_high",
      label: `RAM使用率 ${formatNumber(usage.ram.usedPct)}% >= ${formatNumber(thresholds.ramUsedPct)}%`,
    });
  }
  if (usage.swap.usedPct >= thresholds.swapUsedPct) {
    alerts.push({
      key: "swap_used_pct_high",
      label: `SWAP使用率 ${formatNumber(usage.swap.usedPct)}% >= ${formatNumber(thresholds.swapUsedPct)}%`,
    });
  }
  if (usage.disk.root && usage.disk.root.usedPct >= thresholds.diskUsedPct) {
    alerts.push({
      key: "disk_root_used_pct_high",
      label: `SSD(/)使用率 ${formatNumber(usage.disk.root.usedPct)}% >= ${formatNumber(thresholds.diskUsedPct)}%`,
    });
  }
  if (usage.cpu.tempC != null && usage.cpu.tempC >= thresholds.cpuTempC) {
    alerts.push({
      key: "cpu_temp_high",
      label: `CPU温度 ${formatNumber(usage.cpu.tempC)}C >= ${formatNumber(thresholds.cpuTempC)}C`,
    });
  }
  return alerts;
}

async function postDiscordMessage({ token, channelId, content }) {
  const response = await fetch(
    `https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bot ${token}`,
      },
      body: JSON.stringify({
        content,
        allowed_mentions: { parse: [] },
      }),
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Discord API ${response.status}: ${body.slice(0, 240)}`);
  }
}

async function runMorning(policy, usage) {
  if (!policy.morning.enabled) {
    console.log("[scheduler] morning disabled by policy");
    return { sent: false, reason: "disabled" };
  }

  const lines = [
    "🌅 Luvix Morning",
    policy.morning.text,
    `時刻: ${formatNowJst()}`,
    `状態: ${buildServiceSummary(usage)}`,
    `使用率: ${buildHealthSummary(usage)}`,
  ];
  return {
    sent: true,
    content: lines.join("\n"),
  };
}

async function runNight(policy, usage) {
  if (!policy.night.enabled) {
    console.log("[scheduler] night disabled by policy");
    return { sent: false, reason: "disabled" };
  }

  const lines = [
    "🌙 Luvix Night",
    policy.night.text,
    `時刻: ${formatNowJst()}`,
    `明日: ${formatTomorrowJstDate()}`,
    `状態: ${buildServiceSummary(usage)}`,
  ];
  return {
    sent: true,
    content: lines.join("\n"),
  };
}

async function runHealth(policy, usage, forceAlert) {
  if (!policy.health.enabled && !forceAlert) {
    console.log("[scheduler] health alert disabled by policy");
    return { sent: false, reason: "disabled" };
  }

  const alerts = evaluateHealthAlerts(usage, policy.health.thresholds);
  if (alerts.length === 0 && !forceAlert) {
    console.log("[scheduler] no threshold exceeded; alert skipped");
    return { sent: false, reason: "no_threshold_exceeded" };
  }

  const nowMs = Date.now();
  const cooldownMs = policy.health.cooldownMinutes * 60 * 1000;
  const state = loadSchedulerState(policy.stateFile);

  const sendableAlerts = forceAlert
    ? alerts
    : alerts.filter((alert) => shouldSendAlertNow({
      state,
      alertKey: alert.key,
      nowMs,
      cooldownMs,
    }));

  if (!forceAlert && sendableAlerts.length === 0) {
    console.log("[scheduler] all alerts suppressed by cooldown");
    return { sent: false, reason: "cooldown" };
  }

  if (!forceAlert) {
    for (const alert of sendableAlerts) {
      markAlertSent({
        state,
        alertKey: alert.key,
        nowMs,
        detail: alert.label,
      });
    }
    saveSchedulerState(policy.stateFile, state);
  }

  const lines = [
    forceAlert ? "🧪 Luvix Health Alert (forced test)" : "🚨 Luvix Health Alert",
    `時刻: ${formatNowJst()}`,
    `要約: ${buildHealthSummary(usage)}`,
    `サービス: ${buildServiceSummary(usage)}`,
  ];

  if (alerts.length > 0) {
    lines.push("検知:");
    for (const alert of (forceAlert ? alerts : sendableAlerts)) {
      lines.push(`- ${alert.label}`);
    }
  } else {
    lines.push("検知: なし（force-alert による送信）");
  }

  return {
    sent: true,
    content: lines.join("\n"),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.mode;
  if (!["morning", "night", "health"].includes(mode)) {
    throw new Error("Invalid mode. Use --mode morning|night|health");
  }

  if (!appConfig.discordBotToken) {
    throw new Error("DISCORD_BOT_TOKEN is not set");
  }

  const policy = loadSchedulerPolicy();
  if (!policy.enabled) {
    console.log("[scheduler] disabled by policy");
    return;
  }

  const channelId = policy.notifyChannelId;
  if (!channelId) {
    throw new Error("Notification channel is not configured. Set DISCORD_NOTIFY_CHANNEL_ID or logChannelId.");
  }

  const usage = await getSystemUsageSnapshot();
  let result = { sent: false, reason: "unknown" };

  if (mode === "morning") {
    result = await runMorning(policy, usage);
  } else if (mode === "night") {
    result = await runNight(policy, usage);
  } else {
    result = await runHealth(policy, usage, args.forceAlert);
  }

  if (!result.sent) {
    console.log(`[scheduler] ${mode} not sent: ${result.reason}`);
    return;
  }

  await postDiscordMessage({
    token: appConfig.discordBotToken,
    channelId,
    content: result.content,
  });

  console.log(`[scheduler] ${mode} sent to channel=${channelId}`);
}

main().catch((error) => {
  console.error("[scheduler] failed:", error);
  process.exitCode = 1;
});
