import { SlashCommandBuilder } from "discord.js";

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("luvix")
    .setDescription("Luvix にメッセージを送って応答を受け取ります")
    .addStringOption((option) =>
      option
        .setName("prompt")
        .setDescription("Luvix に渡す質問・指示の本文")
        .setRequired(true)
        .setMaxLength(1500),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName("luvix_status")
    .setDescription("Luvix の稼働状態を確認します")
    .toJSON(),
  new SlashCommandBuilder()
    .setName("used")
    .setDescription("Jetson の CPU/RAM/SWAP/SSD 使用状況を表示します")
    .toJSON(),
  new SlashCommandBuilder()
    .setName("calendar")
    .setDescription("Googleカレンダーの予定を表示します")
    .addStringOption((option) =>
      option
        .setName("date")
        .setDescription("対象日 (YYYY-MM-DD)。省略時は今日")
        .setRequired(false)
        .setMaxLength(10),
    )
    .toJSON(),
  new SlashCommandBuilder()
    .setName("llm_mode")
    .setDescription("2系統LLMのモードを確認または変更します")
    .addStringOption((option) =>
      option
        .setName("action")
        .setDescription("show:表示 / set:変更")
        .setRequired(true)
        .addChoices(
          { name: "show", value: "show" },
          { name: "set", value: "set" },
        ),
    )
    .addStringOption((option) =>
      option
        .setName("mode")
        .setDescription("set のときのみ指定")
        .setRequired(false)
        .addChoices(
          { name: "hybrid", value: "hybrid" },
          { name: "api_only", value: "api_only" },
          { name: "local_only", value: "local_only" },
        ),
    )
    .addStringOption((option) =>
      option
        .setName("scope")
        .setDescription("set の適用範囲")
        .setRequired(false)
        .addChoices(
          { name: "channel", value: "channel" },
          { name: "global", value: "global" },
        ),
    )
    .toJSON(),
];
