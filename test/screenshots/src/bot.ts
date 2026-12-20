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
  // (and whether the world is frozen, and how fast it ticks, which only the join brings: what particles go by)
  bot._client.on("set_ticking_state", (packet: { tick_rate?: number; is_frozen?: boolean }) => {
    (bot as Bot & { viewerTicking?: unknown }).viewerTicking = { rate: packet.tick_rate ?? 20, frozen: !!packet.is_frozen };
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
