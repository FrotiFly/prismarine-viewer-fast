/** A plain mineflayer player for the tests: joins a test server offline and resolves once it has spawned. */
import mineflayer, { type Bot } from "mineflayer";

/** Where and as whom to join. */
export interface ConnectOptions {
  host: string;
  port: number;
  username: string;
  /** How long to wait for the first spawn. */
  spawnTimeoutMs?: number;
}

/** Join the server (offline auth) and resolve once the bot has spawned. */
export async function connectBot(options: ConnectOptions): Promise<Bot> {
  const bot = mineflayer.createBot({ host: options.host, port: options.port, username: options.username, auth: "offline" });
  // (the hash of the world's seed, which a viewer draws biome borders by and which only the login brings)
  bot._client.once("login", (packet: { worldState?: { hashedSeed?: unknown } }) => {
    (bot as Bot & { viewerBiomeSeed?: unknown }).viewerBiomeSeed = packet.worldState?.hashedSeed;
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${options.username} did not spawn within ${options.spawnTimeoutMs ?? 60_000} ms`));
    }, options.spawnTimeoutMs ?? 60_000);
    bot.once("spawn", () => {
      clearTimeout(timer);
      resolve();
    });
    bot.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    bot.once("kicked", (reason) => {
      clearTimeout(timer);
      reject(new Error(`${options.username} was kicked: ${JSON.stringify(reason)}`));
    });
  });
  return bot;
}
