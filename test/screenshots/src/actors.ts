/** The players that stand in a scene: plain mineflayer connections that join, and sneak or use what they hold if they are to. */
import { connectBot } from "./bot.js";
import type { Actor } from "./manifest.js";
import { sleep } from "./session.js";

/** The actors once they have joined. */
export interface Joined {
  /**
   * Have the actors of a scene start on what they do throughout, with the camera there to see it start: the
   * game's client takes no notice of an item being used since before it knew what was in the hand
   * (LivingEntity.onSyncedDataUpdated finds the hand empty). Nothing for a scene where no one does anything.
   */
  act(scene: string, command: (command: string) => Promise<string>): Promise<void>;
  leave(): void;
}

/** How long the camera's client may take to have a scene's players, dressed, after the camera arrived. */
const SEEN_MS = 1500;
/** A bow takes twenty ticks to draw. */
const DRAWN_MS = 1600;

/** Join every actor. */
export async function joinActors(actors: Actor[], port: number): Promise<Joined> {
  const bots = await Promise.all(actors.map(async (actor) => ({ actor, bot: await connectBot({ host: "127.0.0.1", port, username: actor.name }) })));
  return {
    async act(scene, command): Promise<void> {
      const busy = bots.filter(({ actor }) => actor.scene === scene && (actor.sneak === true || actor.use !== undefined));
      if (busy.length === 0) {
        return;
      }
      await sleep(SEEN_MS);
      for (const { actor } of busy.filter(({ actor }) => actor.use !== undefined)) {
        // (out of their hand and back: whatever they were at before is over, and no arrow is loosed)
        await command(`item replace entity ${actor.name} weapon.${actor.use === "off" ? "offhand" : "mainhand"} with minecraft:air`);
      }
      await sleep(400);
      for (const { actor, bot } of busy) {
        bot.setControlState("sneak", actor.sneak === true);
        if (actor.use !== undefined) {
          for (const give of actor.commands ?? []) {
            await command(give);
          }
          await sleep(300);
          bot.activateItem(actor.use === "off");
        }
      }
      await sleep(DRAWN_MS);
    },
    leave(): void {
      for (const { bot } of bots) {
        bot.quit();
      }
    },
  };
}
