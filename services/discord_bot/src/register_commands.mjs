import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  assertDiscordConfig,
  appConfig,
  resolveCommandRegistrationGuildIds,
} from "./config.mjs";
import { commandDefinitions } from "./discord_commands.mjs";

async function main() {
  assertDiscordConfig();
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  try {
    await new Promise((resolve, reject) => {
      client.once(Events.ClientReady, resolve);
      client.login(appConfig.discordBotToken).catch(reject);
    });

    const knownGuildIds = [...client.guilds.cache.keys()];
    const targetGuildIds = resolveCommandRegistrationGuildIds(knownGuildIds);

    console.log(
      `[discord/register] registering ${commandDefinitions.length} commands to guilds: ${targetGuildIds.join(", ")}`,
    );

    for (const guildId of targetGuildIds) {
      await client.application.commands.set(commandDefinitions, guildId);
    }

    console.log("[discord/register] command registration completed");
  } finally {
    client.destroy();
  }
}

main().catch((error) => {
  console.error("[discord/register] failed:", error);
  process.exitCode = 1;
});
