/** The players that stand in a scene: plain mineflayer connections that join and then do nothing. */
import { connectBot } from "./bot.js";
import type { Actor } from "./manifest.js";

/** Join every actor; resolves with a function that disconnects them. */
export async function joinActors(actors: Actor[], port: number): Promise<() => void> {
  const bots = await Promise.all(actors.map((actor) => connectBot({ host: "127.0.0.1", port, username: actor.name })));
  return () => {
    for (const bot of bots) {
      bot.quit();
    }
  };
}
