import {
  Client,
  Events,
  GatewayIntentBits,
} from "discord.js";
import {
  appConfig,
  assertDiscordConfig,
  checkDiscordAccess,
} from "./config.mjs";
import { getLuvixStatus } from "./openclaw_bridge.mjs";
import { formatSystemUsageJa, getSystemUsageSnapshot } from "./system_usage.mjs";
import { getCalendarDaySummary } from "./google_calendar_v1.mjs";
import {
  extractImplicitMemoryCandidate,
  extractRememberRequest,
  saveRememberRawSources,
} from "./memory_capture_v1.mjs";
import { enqueueRawSourceWikiIngest } from "./memory_wiki_ingest_v1.mjs";
import { runDualLlmPrompt } from "./llm_controller_v2.mjs";
import {
  resolveLlmMode,
  setLlmMode,
} from "./llm_routing_policy_v2.mjs";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    ...(appConfig.discordEnableMessageContentIntent ? [GatewayIntentBits.MessageContent] : []),
  ],
});
const BOT_STARTED_AT = Date.now();
let dailySummaryTimer = null;
let shutdownInProgress = false;

function logEvent(message, details = {}) {
  const suffix = Object.entries(details)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  console.log(`[discord/bot] ${message}${suffix ? ` ${suffix}` : ""}`);
}

function buildSessionId(prefix, messageLike) {
  const guildId = messageLike.guildId || "dm";
  const channelId = messageLike.channelId || "dm";
  const userId = messageLike.user?.id || messageLike.author?.id || "unknown";
  return `discord_${prefix}_guild_${guildId}_channel_${channelId}_user_${userId}`;
}

function stripBotMention(text, userId) {
  return text
    .replaceAll(`<@${userId}>`, "")
    .replaceAll(`<@!${userId}>`, "")
    .trim();
}

function makeStatusReply(status) {
  const agent = Array.isArray(status.agents) ? status.agents[0] : null;
  const sessions = status.sessions?.count ?? 0;
  const heartbeat = agent?.heartbeat?.every ?? "unknown";
  return [
    "Luvix は稼働中です。",
    `- default agent: ${agent?.agentId ?? "unknown"}`,
    `- sessions: ${sessions}`,
    `- heartbeat: ${heartbeat}`,
    `- gateway ok: ${status.ok ? "true" : "false"}`,
  ].join("\n");
}

function unauthorizedMessage(reason) {
  return `この Discord からの利用は許可されていません。(${reason})`;
}

function replyWithoutMention(message, content) {
  const payload = typeof content === "string" ? { content } : content;
  return message.reply({
    ...payload,
    allowedMentions: {
      ...(payload.allowedMentions || {}),
      repliedUser: false,
    },
  });
}

function buildShortErrorReason(error) {
  const message = String(error?.message || "");
  if (message.includes("Invalid session ID")) return "セッション ID が無効です。";
  if (message.includes("NVIDIA_API_KEY is not set")) return "NVIDIA API キーが未設定です。";
  if (message.includes("Google Calendar credentials are not configured")) return "Googleカレンダー認証情報が未設定です。";
  if (message.includes("invalid_grant") || message.includes("Token has been expired or revoked")) return "Googleカレンダーの再認証が必要です。refresh token が失効または取り消されています。";
  if (message.includes("Google OAuth token request failed")) return "Google OAuth トークン取得に失敗しました。";
  if (message.includes("Google Calendar events request failed")) return "Googleカレンダー予定取得に失敗しました。";
  if (message.includes("Google Calendar API has not been used") || message.includes("it is disabled")) return "Google Calendar API がGoogle Cloud側で未有効です。";
  if (message.includes("Google Calendar API request failed (403)")) return "Google Calendar API への権限またはAPI有効化に問題があります。";
  if (message.includes("Google Calendar API request failed (404)")) return "指定カレンダーIDが見つかりません。";
  if (message.includes("Google Calendar API request failed")) return "Google Calendar API リクエストに失敗しました。";
  if (message.includes("Invalid date format")) return "日付形式が不正です。YYYY-MM-DD で指定してください。";
  if (message.includes("timed out")) return "OpenClaw の応答がタイムアウトしました。";
  if (message.includes("gateway closed")) return "OpenClaw gateway への接続が切断されました。";
  if (message.includes("no reply text")) return "モデルの応答が空でした。";
  return "OpenClaw 実行で内部エラーが発生しました。";
}

function compactLogDetails(details) {
  const pairs = Object.entries(details)
    .filter(([, value]) => value != null && String(value).trim() !== "")
    .map(([key, value]) => `${key}=${String(value).slice(0, 120)}`);
  return pairs.join(" ");
}

function summarizeText(text, maxLen = 80) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function isImageAttachment(attachment) {
  const contentType = String(attachment.contentType || "").toLowerCase();
  const name = String(attachment.name || attachment.filename || "").toLowerCase();
  return contentType.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(name);
}

function collectImageAttachments(message) {
  return [...message.attachments.values()].filter(isImageAttachment).map((attachment) => ({
    name: attachment.name || attachment.filename || "image",
    url: attachment.url,
    contentType: attachment.contentType || "unknown",
    size: attachment.size || 0,
  }));
}

function buildPromptWithImages(text, images) {
  const base = String(text || "").trim() || "添付画像を読み取って、日本語で内容を説明してください。";
  if (!images.length) return base;
  const imageLines = images.map((image, index) => (
    `${index + 1}. name=${image.name} contentType=${image.contentType} size=${image.size} url=${image.url}`
  ));
  return [
    base,
    "",
    "添付画像:",
    ...imageLines,
    "",
    "可能であれば画像内容を読み取り、日本語で回答してください。画像を直接取得できない場合は、その制約を短く説明してください。",
  ].join("\n");
}

function addDaysToJstDate(days) {
  const now = new Date();
  const jstNow = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Tokyo" }));
  jstNow.setDate(jstNow.getDate() + days);
  const year = jstNow.getFullYear();
  const month = String(jstNow.getMonth() + 1).padStart(2, "0");
  const day = String(jstNow.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function detectCalendarReadRequest(text, images = []) {
  if (images.length > 0) return null;
  const normalized = String(text || "").trim();
  if (!normalized) return null;
  if (!/(予定|スケジュール|カレンダー|calendar)/i.test(normalized)) return null;
  if (/(追加|登録|作成|入れて|消して|削除|変更|移動|リスケ|invite|add|create|delete|update)/i.test(normalized)) {
    return null;
  }

  const explicitDate = normalized.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (explicitDate) {
    return {
      dateText: explicitDate[1],
      source: "explicit_date",
    };
  }
  if (/(明後日|あさって)/.test(normalized)) {
    return {
      dateText: addDaysToJstDate(2),
      source: "day_after_tomorrow",
    };
  }
  if (/(明日|あした|tomorrow)/i.test(normalized)) {
    return {
      dateText: addDaysToJstDate(1),
      source: "tomorrow",
    };
  }
  if (/(今日|本日|today)/i.test(normalized)) {
    return {
      dateText: addDaysToJstDate(0),
      source: "today",
    };
  }
  return {
    dateText: addDaysToJstDate(0),
    source: "default_today",
  };
}

function formatUptime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${days}d${hours}h${mins}m`;
}

function formatLlmReplyText(text, engine) {
  const base = String(text || "").trim();
  if (!base) return base;
  if (engine !== "local") return base;
  if (/by local$/i.test(base)) return base;
  return `${base}\nby local`;
}

function formatLlmModeStatus({ channelId }) {
  const resolved = resolveLlmMode({ channelId });
  const overrideMode = resolved.policy.channelModeOverrides?.[String(channelId || "")] || "none";
  return [
    "LLM モード設定:",
    `- effective: ${resolved.mode}`,
    `- source: ${resolved.source}`,
    `- channel_override: ${overrideMode}`,
    `- default: ${resolved.policy.defaultMode}`,
    `- local_failure_fallback_to_api: ${resolved.policy.localFailureFallbackToApi ? "true" : "false"}`,
  ].join("\n");
}

function sendLlmComparisonLog(promptResult, context) {
  if (!promptResult?.localComparison) return;
  const local = promptResult.localComparison;
  void sendOpsLog("llm_compare", {
    userId: context.userId,
    guildId: context.guildId || "dm",
    channelId: context.channelId || "dm",
    inputType: context.inputType,
    api: "ok",
    apiMs: promptResult.apiDurationMs ?? "unknown",
    local: local.ok ? "ok" : "failed",
    localMs: local.durationMs ?? "unknown",
    localChars: local.chars ?? 0,
    recommendation: promptResult.comparisonRecommendation || "api_recommended",
    localPreview: local.preview || local.error || "",
  });
}

async function maybeHandleCalendarRead({ text, images = [], reply, context }) {
  const request = detectCalendarReadRequest(text, images);
  if (!request) return false;

  void sendOpsLog("calendar_tool_route", {
    userId: context.userId,
    guildId: context.guildId || "dm",
    channelId: context.channelId || "dm",
    inputType: context.inputType,
    date: request.dateText,
    source: request.source,
  });

  const summary = await getCalendarDaySummary({ dateText: request.dateText });
  await reply(summary);
  return true;
}

function enqueueSavedMemoryWiki({ savedItems, message, eventName = "memory_captured" }) {
  const saved = savedItems[0];
  logEvent(eventName, {
    messageId: message.id,
    hash: saved.hash?.slice(0, 12) || "unknown",
    chars: saved.chars,
    count: savedItems.length,
  });
  void sendOpsLog(eventName, {
    messageId: message.id,
    userId: message.author.id,
    guildId: message.guildId || "dm",
    channelId: message.channelId || "dm",
    hash: saved.hash?.slice(0, 12) || "unknown",
    chars: saved.chars,
    count: savedItems.length,
  });
  return enqueueRawSourceWikiIngest({
    savedItems,
    onResult: (result) => {
      logEvent("memory wiki ingest", {
        status: result.status,
        hash: result.sourceHash.slice(0, 12),
      });
      void sendOpsLog("memory_wiki_ingest", {
        messageId: message.id,
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
        status: result.status,
        hash: result.sourceHash.slice(0, 12),
      });
    },
    onError: (error, item) => {
      const shortReason = buildShortErrorReason(error);
      logEvent("memory wiki ingest failed", {
        hash: item?.hash?.slice(0, 12) || "unknown",
        reason: shortReason,
      });
      void sendOpsLog("memory_wiki_ingest_failed", {
        messageId: message.id,
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
        hash: item?.hash?.slice(0, 12) || "unknown",
        reason: shortReason,
      });
    },
  });
}

async function captureImplicitMemory({ candidate, message, images = [] }) {
  try {
    const savedItems = await saveRememberRawSources({
      content: candidate.content,
      message,
      images,
    });
    enqueueSavedMemoryWiki({
      savedItems,
      message,
      eventName: "memory_auto_captured",
    });
  } catch (error) {
    const shortReason = buildShortErrorReason(error);
    logEvent("memory auto capture failed", {
      messageId: message.id,
      reason: shortReason,
    });
    void sendOpsLog("memory_auto_capture_failed", {
      messageId: message.id,
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      reason: shortReason,
    });
  }
}

async function sendOpsLog(eventName, details = {}) {
  const channelId = appConfig.discordPolicy.logChannelId;
  if (!channelId) return;

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased()) return;
    const line = compactLogDetails(details);
    await channel.send(`[LuvixLog] event=${eventName}${line ? ` ${line}` : ""}`);
  } catch (error) {
    console.error("[discord/bot] ops log failed:", error);
  }
}

async function sendDailySummary() {
  const uptime = formatUptime(Date.now() - BOT_STARTED_AT);
  try {
    const status = await getLuvixStatus();
    const agent = Array.isArray(status.agents) ? status.agents[0] : null;
    const usage = await getSystemUsageSnapshot();
    void sendOpsLog("daily_summary", {
      guilds: client.guilds.cache.size,
      sessions: status.sessions?.count ?? 0,
      defaultAgent: agent?.agentId ?? "unknown",
      gatewayOk: status.ok ? "true" : "false",
      cpu: `${usage.cpu.usagePct.toFixed(1)}%`,
      ram: `${usage.ram.usedPct.toFixed(1)}%`,
      swap: `${usage.swap.usedPct.toFixed(1)}%`,
      ssd: usage.disk.root ? `${usage.disk.root.usedPct.toFixed(1)}%` : "N/A",
      uptime,
    });
  } catch (error) {
    const shortReason = buildShortErrorReason(error);
    void sendOpsLog("daily_summary_failed", { reason: shortReason, uptime });
  }
}

function startDailySummaryScheduler() {
  if (!appConfig.discordPolicy.dailySummaryEnabled) {
    logEvent("daily summary disabled");
    void sendOpsLog("daily_summary_disabled");
    return;
  }

  const intervalHours = appConfig.discordPolicy.dailySummaryIntervalHours;
  const intervalMs = intervalHours * 60 * 60 * 1000;
  logEvent("daily summary scheduler started", { intervalHours });
  void sendOpsLog("daily_summary_scheduler_started", { intervalHours });

  dailySummaryTimer = setInterval(() => {
    void sendDailySummary();
  }, intervalMs);
}

async function handleShutdown(signal) {
  if (shutdownInProgress) return;
  shutdownInProgress = true;
  if (dailySummaryTimer) {
    clearInterval(dailySummaryTimer);
  }

  logEvent("shutdown", { signal });
  await sendOpsLog("shutdown", {
    signal,
    uptime: formatUptime(Date.now() - BOT_STARTED_AT),
  });

  client.destroy();
  process.exit(0);
}

client.once(Events.ClientReady, (readyClient) => {
  logEvent("ready", { user: readyClient.user.tag });
  void sendOpsLog("ready", {
    user: readyClient.user.tag,
    guilds: readyClient.guilds.cache.size,
    uptime: formatUptime(Date.now() - BOT_STARTED_AT),
  });
  startDailySummaryScheduler();
  void sendDailySummary();
  if (!appConfig.discordPolicy.enableMentionReply) {
    logEvent("mention replies disabled");
    void sendOpsLog("mention_replies_disabled");
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const access = checkDiscordAccess({
    userId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    knownGuildIds: [...client.guilds.cache.keys()],
  });

  if (!access.allowed) {
    void sendOpsLog("interaction_denied", {
      command: interaction.commandName,
      userId: interaction.user.id,
      guildId: interaction.guildId || "dm",
      channelId: interaction.channelId || "dm",
      reason: access.reason,
    });
    await interaction.reply({
      content: unauthorizedMessage(access.reason),
      ephemeral: true,
    });
    return;
  }

  try {
    if (interaction.commandName === "luvix_status") {
      logEvent("status command", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
      });
      void sendOpsLog("input_received", {
        type: "slash",
        command: "luvix_status",
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
      });
      void sendOpsLog("slash_status", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
      });
      await interaction.deferReply({ ephemeral: true });
      const status = await getLuvixStatus();
      await interaction.editReply(makeStatusReply(status));
      return;
    }

    if (interaction.commandName === "used") {
      logEvent("used command", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
      });
      void sendOpsLog("input_received", {
        type: "slash",
        command: "used",
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
      });
      void sendOpsLog("slash_used", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
      });
      await interaction.deferReply({ ephemeral: true });
      const usage = await getSystemUsageSnapshot();
      await interaction.editReply(formatSystemUsageJa(usage));
      return;
    }

    if (interaction.commandName === "luvix") {
      const prompt = interaction.options.getString("prompt", true);
      const sessionId = buildSessionId("slash", interaction);
      logEvent("slash prompt", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        chars: prompt.length,
      });
      void sendOpsLog("input_received", {
        type: "slash",
        command: "luvix",
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        chars: prompt.length,
        text: summarizeText(prompt),
      });
      await interaction.deferReply();
      const handledCalendar = await maybeHandleCalendarRead({
        text: prompt,
        images: [],
        context: {
          inputType: "slash",
          userId: interaction.user.id,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
        },
        reply: (content) => interaction.editReply(content),
      });
      if (handledCalendar) return;

      const promptResult = await runDualLlmPrompt({
        prompt,
        sessionId,
        channelId: interaction.channelId,
      });
      sendLlmComparisonLog(promptResult, {
        inputType: "slash",
        userId: interaction.user.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
      });
      void sendOpsLog("slash_prompt", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        chars: prompt.length,
        mode: promptResult.mode,
        engine: promptResult.engine,
        route: promptResult.route,
        category: promptResult.category,
        source: promptResult.source,
      });
      await interaction.editReply(formatLlmReplyText(promptResult.text, promptResult.engine));
      return;
    }

    if (interaction.commandName === "calendar") {
      const dateText = interaction.options.getString("date", false) || "";
      logEvent("calendar command", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        date: dateText || "today",
      });
      void sendOpsLog("input_received", {
        type: "slash",
        command: "calendar",
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        date: dateText || "today",
      });
      void sendOpsLog("slash_calendar", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        date: dateText || "today",
      });
      await interaction.deferReply({ ephemeral: true });
      const summary = await getCalendarDaySummary({ dateText });
      await interaction.editReply(summary);
      return;
    }

    if (interaction.commandName === "llm_mode") {
      const action = interaction.options.getString("action", true);
      const mode = interaction.options.getString("mode", false) || "";
      const scope = interaction.options.getString("scope", false) || "channel";

      void sendOpsLog("input_received", {
        type: "slash",
        command: "llm_mode",
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        action,
        mode: mode || "none",
        scope,
      });

      await interaction.deferReply({ ephemeral: true });

      if (action === "show") {
        await interaction.editReply(formatLlmModeStatus({ channelId: interaction.channelId }));
        return;
      }

      if (!mode) {
        await interaction.editReply("mode を指定してください。hybrid / api_only / local_only");
        return;
      }

      const applied = setLlmMode({
        scope,
        mode,
        channelId: interaction.channelId,
      });
      void sendOpsLog("llm_mode_updated", {
        userId: interaction.user.id,
        guildId: interaction.guildId || "dm",
        channelId: interaction.channelId || "dm",
        scope,
        mode,
      });
      const effective = resolveLlmMode({ channelId: interaction.channelId });
      await interaction.editReply([
        "LLM モードを更新しました。",
        `- scope: ${scope}`,
        `- mode: ${mode}`,
        `- effective: ${effective.mode}`,
        `- default: ${applied.defaultMode}`,
      ].join("\n"));
      return;
    }
  } catch (error) {
    console.error("[discord/bot] interaction failed:", error);
    const shortReason = buildShortErrorReason(error);
    void sendOpsLog("interaction_failed", {
      command: interaction.commandName,
      userId: interaction.user.id,
      guildId: interaction.guildId || "dm",
      channelId: interaction.channelId || "dm",
      reason: shortReason,
    });
    const message = `Luvix の処理中にエラーが発生しました。(${shortReason})`;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(message).catch(() => {});
    } else {
      await interaction.reply({ content: message, ephemeral: true }).catch(() => {});
    }
  }
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (!client.user) return;

  const textRaw = (message.content || "").trim();
  const imageAttachments = collectImageAttachments(message);
  const isUsedBang = textRaw.toLowerCase() === "!used";
  const isMention = message.mentions.has(client.user);
  const promptText = isMention ? stripBotMention(message.content, client.user.id) : textRaw;
  const rememberRequest = extractRememberRequest(promptText);
  const implicitMemoryCandidate = extractImplicitMemoryCandidate(promptText, {
    images: imageAttachments,
  });
  logEvent("message received", {
    messageId: message.id,
    userId: message.author.id,
    guildId: message.guildId || "dm",
    channelId: message.channelId || "dm",
    chars: textRaw.length,
    images: imageAttachments.length,
    mention: isMention ? "true" : "false",
  });
  if (appConfig.discordPolicy.logChannelId && message.channelId !== appConfig.discordPolicy.logChannelId) {
    void sendOpsLog("message_received", {
      messageId: message.id,
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      chars: textRaw.length,
      images: imageAttachments.length,
      mention: isMention ? "true" : "false",
    });
  }
  const isNoMentionChatChannel = appConfig.discordPolicy.noMentionChatChannelIds.includes(
    message.channelId || "",
  );
  const hasPromptLikeInput = textRaw.length > 0 || imageAttachments.length > 0;
  const isNoMentionChat = isNoMentionChatChannel && !isMention && !isUsedBang && hasPromptLikeInput;

  if (!appConfig.discordPolicy.enableMentionReply && !isNoMentionChat && !isUsedBang && !rememberRequest) {
    return;
  }
  if (!isMention && !isUsedBang && !isNoMentionChat && !rememberRequest) return;

  const access = checkDiscordAccess({
    userId: message.author.id,
    guildId: message.guildId,
    channelId: message.channelId,
    knownGuildIds: [...client.guilds.cache.keys()],
  });

  if (!access.allowed) {
    void sendOpsLog("mention_denied", {
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      reason: access.reason,
    });
    await replyWithoutMention(message, unauthorizedMessage(access.reason)).catch(() => {});
    return;
  }

  if (rememberRequest) {
    if (!rememberRequest.ok) {
      await replyWithoutMention(message, "保存する内容を `覚えといて` の後に書いてください。").catch(() => {});
      return;
    }
    try {
      const savedItems = await saveRememberRawSources({
        content: rememberRequest.content,
        message,
        images: imageAttachments,
      });
      const saved = savedItems[0];
      const ingestQueue = enqueueSavedMemoryWiki({
        savedItems,
        message,
        eventName: "memory_captured",
      });
      await replyWithoutMention(
        message,
        savedItems.length === 1
          ? `保存しました: ${saved.filename}${ingestQueue.disabled ? "" : " / Wiki化キューに追加しました"}`
          : `保存しました: ${savedItems.length}件${ingestQueue.disabled ? "" : " / Wiki化キューに追加しました"}`,
      );
    } catch (error) {
      console.error("[discord/bot] memory capture failed:", error);
      const shortReason = buildShortErrorReason(error);
      void sendOpsLog("memory_capture_failed", {
        messageId: message.id,
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
        reason: shortReason,
      });
      await replyWithoutMention(message, `保存に失敗しました。(${shortReason})`).catch(() => {});
    }
    return;
  }

  if (isUsedBang) {
    try {
      logEvent("bang used", {
        userId: message.author.id,
        guildId: message.guildId || "dm",
      });
      void sendOpsLog("input_received", {
        type: "message",
        command: "!used",
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
      });
      void sendOpsLog("bang_used", {
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
      });
      const usage = await getSystemUsageSnapshot();
      await replyWithoutMention(message, formatSystemUsageJa(usage));
    } catch (error) {
      console.error("[discord/bot] !used failed:", error);
      const shortReason = buildShortErrorReason(error);
      void sendOpsLog("bang_used_failed", {
        userId: message.author.id,
        guildId: message.guildId || "dm",
        channelId: message.channelId || "dm",
        reason: shortReason,
      });
      await replyWithoutMention(message, `使用状況の取得に失敗しました。(${shortReason})`).catch(() => {});
    }
    return;
  }

  if (implicitMemoryCandidate) {
    void captureImplicitMemory({
      candidate: implicitMemoryCandidate,
      message,
      images: imageAttachments,
    });
  }

  const prompt = buildPromptWithImages(promptText, imageAttachments);
  if (!prompt) {
    await replyWithoutMention(message, "メッセージ本文を付けてメンションしてください。").catch(() => {});
    return;
  }

  try {
    const sessionId = buildSessionId("mention", message);
    logEvent("mention prompt", {
      userId: message.author.id,
      guildId: message.guildId || "dm",
      chars: prompt.length,
      images: imageAttachments.length,
    });
    void sendOpsLog("input_received", {
      type: "message",
      mode: isNoMentionChat ? "no_mention_channel" : "mention",
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      chars: prompt.length,
      images: imageAttachments.length,
      text: summarizeText(prompt),
    });

    const handledCalendar = await maybeHandleCalendarRead({
      text: promptText,
      images: imageAttachments,
      context: {
        inputType: isNoMentionChat ? "no_mention_channel" : "mention",
        userId: message.author.id,
        guildId: message.guildId,
        channelId: message.channelId,
      },
      reply: (content) => replyWithoutMention(message, content),
    });
    if (handledCalendar) return;

    const promptResult = await runDualLlmPrompt({
      prompt,
      sessionId,
      channelId: message.channelId,
    });
    sendLlmComparisonLog(promptResult, {
      inputType: isNoMentionChat ? "no_mention_channel" : "mention",
      userId: message.author.id,
      guildId: message.guildId,
      channelId: message.channelId,
    });
    void sendOpsLog("mention_prompt", {
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      chars: prompt.length,
      images: imageAttachments.length,
      mode: isNoMentionChat ? "no_mention_channel" : "mention",
      llmMode: promptResult.mode,
      engine: promptResult.engine,
      route: promptResult.route,
      category: promptResult.category,
      source: promptResult.source,
    });
    await replyWithoutMention(message, formatLlmReplyText(promptResult.text, promptResult.engine));
  } catch (error) {
    console.error("[discord/bot] mention failed:", error);
    const shortReason = buildShortErrorReason(error);
    void sendOpsLog("mention_failed", {
      userId: message.author.id,
      guildId: message.guildId || "dm",
      channelId: message.channelId || "dm",
      reason: shortReason,
    });
    await replyWithoutMention(message, `Luvix の応答生成に失敗しました。(${shortReason})`).catch(() => {});
  }
});

async function main() {
  assertDiscordConfig();
  logEvent("startup");
  await client.login(appConfig.discordBotToken);
}

process.once("SIGTERM", () => {
  void handleShutdown("SIGTERM");
});
process.once("SIGINT", () => {
  void handleShutdown("SIGINT");
});

main().catch((error) => {
  console.error("[discord/bot] startup failed:", error);
  process.exitCode = 1;
});
