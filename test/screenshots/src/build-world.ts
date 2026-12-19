/**
 * Builds the scene world: boots a flat world, runs every scene's commands with the ticks frozen and
 * saves the result under work/ (gitignored), where the `scenes` servers boot it as their prepared
 * world. Building twice gives the same world, the scenes being fixed lists of commands, except for the
 * scenes marked `unrepeatable` (trees grown by `place feature`), whose references are retaken with each build.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WORK, WORLD_DIR } from "./paths.js";
import { inDimension, SCENE_REACH, type Dimension } from "./scene.js";
import { buildScene, SCENES } from "./scenes/index.js";
import { isCommandError, openSession, saveWorld, SCENES_SEED, sleep, type Session } from "./session.js";
import { STILL_WORLD_RULES } from "./stage.js";

const SESSION = "vt-build";
const INFO = join(WORK, "world-info.json");

/** A hash of every command of every scene: what the built world was made from. */
export function scenesHash(): string {
  const hash = createHash("sha256");
  // (and the seed it is built on)
  hash.update(SCENES_SEED);
  SCENES.forEach((_, index) => {
    hash.update(buildScene(index).commands.join("\n"));
  });
  return hash.digest("hex").slice(0, 16);
}

/** When the scene world on disk was built (its `builtAt`), or undefined when there is none. */
export function worldBuild(): string | undefined {
  if (!existsSync(INFO)) {
    return undefined;
  }
  return (JSON.parse(readFileSync(INFO, "utf8")) as { builtAt?: string }).builtAt;
}

/** The names of the scenes that come out different from each build of the world (`Scene.unrepeatable`). */
export function unrepeatableScenes(): Set<string> {
  return new Set(SCENES.filter((scene) => scene.unrepeatable === true).map((scene) => scene.name));
}

/** Whether the built world is the one the scenes describe now. */
export function worldIsCurrent(): boolean {
  if (!existsSync(join(WORLD_DIR, "level.dat")) || !existsSync(INFO)) {
    return false;
  }
  return (JSON.parse(readFileSync(INFO, "utf8")) as { scenes: string }).scenes === scenesHash();
}

/** Keep the chunks of a scene loaded, and wait until they are. */
async function loadScene(session: Session, origin: readonly [number, number, number], load: boolean, dimension?: Dimension): Promise<void> {
  const reach = SCENE_REACH + 8;
  const box = `${origin[0] - reach} ${origin[2] - reach} ${origin[0] + reach} ${origin[2] + reach}`;
  await session.rcon.send(inDimension(dimension, `forceload ${load ? "add" : "remove"} ${box}`), { timeoutMs: 60_000 });
  if (!load) {
    return;
  }
  for (let attempt = 0; attempt < 100; attempt++) {
    const corners = [
      [origin[0] - reach, origin[2] - reach],
      [origin[0] + reach, origin[2] + reach],
      [origin[0], origin[2]],
    ];
    const answers = await Promise.all(corners.map(([x, z]) => session.rcon.send(`execute in minecraft:${dimension ?? "overworld"} if loaded ${x} ${origin[1]} ${z}`)));
    if (answers.every((answer) => /passed/i.test(answer))) {
      return;
    }
    await sleep(100);
  }
  throw new Error(`the chunks around ${origin.join(" ")} did not load`);
}

/** Build the world and leave it at WORLD_DIR. */
export async function buildWorld(): Promise<void> {
  mkdirSync(WORK, { recursive: true });
  const session = await openSession(SESSION, "scenes-build");
  const problems: string[] = [];
  try {
    for (const [rule, value] of STILL_WORLD_RULES) {
      await session.command(`gamerule ${rule} ${value}`);
    }
    await session.rcon.send("kill @e[type=!minecraft:player]");
    await session.command("tick freeze");
    await session.command("time set 6000");
    await session.command("weather clear");
    for (let index = 0; index < SCENES.length; index++) {
      const builder = buildScene(index);
      const dimension = builder.scene.dimension;
      await loadScene(session, builder.origin, true, dimension);
      for (const command of builder.commands) {
        const answer = await session.rcon.send(dimension === undefined ? command : inDimension(dimension, command), { timeoutMs: 60_000 });
        if (isCommandError(answer) && !/No blocks were filled/.test(answer)) {
          problems.push(`${builder.scene.name}: ${command}\n    -> ${answer}`);
        }
      }
      await loadScene(session, builder.origin, false, dimension);
      console.log(`built ${builder.scene.name} (${builder.commands.length} commands, ${builder.views.length} views)`);
    }
    if (problems.length > 0) {
      throw new Error(`${problems.length} commands failed:\n${problems.join("\n")}`);
    }
    // Still frozen: nothing that was placed has ticked (water has not flowed) when the world is saved.
    await saveWorld(session, WORLD_DIR);
    writeFileSync(INFO, `${JSON.stringify({ scenes: scenesHash(), builtAt: new Date().toISOString(), sceneCount: SCENES.length }, null, 2)}\n`);
    console.log(`scene world at ${WORLD_DIR}`);
  } finally {
    await session.close();
  }
}
