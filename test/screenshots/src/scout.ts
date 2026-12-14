/**
 * Finds the natural views (natural.ts): a spectator bot is sent to a grid of places in the prepared
 * survival world, reads the land there, and the views of each place are written to `natural-views.json`.
 */
import { writeFileSync } from "node:fs";
import type { Bot } from "mineflayer";
import type { Vec3 } from "vec3";
import { connectBot } from "./bot.js";
import type { View } from "./manifest.js";
import { NATURAL_VIEWS, viewsAt, type Cave } from "./natural.js";
import { openSession, sleep } from "./session.js";
import { coordinate } from "./stage.js";

/** The places scouted: a grid around the world's middle, inside the 48 chunks that were generated. */
const GRID = [-232, -104, 104, 232];
/** How far below the surface a cave must be, and how far down and around a place one is looked for. */
const CAVE_DEPTH = 8;
const CAVE_REACH = 16;
const CAVE_FLOOR = -48;

/** A position of the bot's own vector type. */
const at = (bot: Bot, x: number, y: number, z: number): Vec3 => bot.entity.position.clone().set(x, y, z);

const AIR = new Set(["air", "cave_air", "void_air"]);
const isAir = (bot: Bot, x: number, y: number, z: number): boolean => AIR.has(bot.blockAt(at(bot, x, y, z))?.name ?? "stone");
const isTree = (name: string): boolean => name.endsWith("_leaves") || name.endsWith("_log");

/** The highest block of a column that is not air: its height and name. */
function topOf(bot: Bot, x: number, z: number): { y: number; name: string } {
  for (let y = 319; y >= -64; y--) {
    const name = bot.blockAt(at(bot, x, y, z))?.name;
    if (name !== undefined && !AIR.has(name)) {
      return { y, name };
    }
  }
  return { y: -64, name: "air" };
}

/** A column near a place whose top is ground or water rather than a tree. */
function openColumn(bot: Bot, x: number, z: number): { x: number; z: number; y: number; name: string } {
  for (const [dx, dz] of [[0, 0], [3, 0], [0, 3], [-3, 0], [0, -3], [5, 5], [-5, 5], [5, -5], [-5, -5], [8, 0], [0, 8], [-8, 0], [0, -8]] as const) {
    const top = topOf(bot, x + dx, z + dz);
    if (!isTree(top.name)) {
      return { x: x + dx, z: z + dz, ...top };
    }
  }
  return { x, z, ...topOf(bot, x, z) };
}

/** How many blocks of air lie ahead of a place along a horizontal direction, at eye and at foot height. */
function openLength(bot: Bot, x: number, y: number, z: number, dx: number, dz: number): number {
  let length = 0;
  while (length < 16 && isAir(bot, x + dx * (length + 1), y, z + dz * (length + 1)) && isAir(bot, x + dx * (length + 1), y + 1, z + dz * (length + 1))) {
    length++;
  }
  return length;
}

/** A place to stand in a cave near a column: two blocks of air on a floor, no sky above, with room to look along. */
function findCave(bot: Bot, x: number, z: number, surface: number): Cave | null {
  let best: (Cave & { length: number }) | null = null;
  for (let cx = x - CAVE_REACH; cx <= x + CAVE_REACH; cx += 2) {
    for (let cz = z - CAVE_REACH; cz <= z + CAVE_REACH; cz += 2) {
      for (let y = surface - CAVE_DEPTH; y >= CAVE_FLOOR; y--) {
        const here = bot.blockAt(at(bot, cx, y, cz));
        if (here === null || !AIR.has(here.name) || here.skyLight > 0 || !isAir(bot, cx, y + 1, cz) || isAir(bot, cx, y - 1, cz)) {
          continue;
        }
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const length = openLength(bot, cx, y, cz, dx, dz);
          if (length >= 5 && (best === null || length > best.length)) {
            best = { x: cx, y, z: cz, dx, dz, light: here.light, length };
          }
        }
      }
    }
  }
  return best;
}

/** Whether the bot has the chunk columns around a place. */
function hasChunksAround(bot: Bot, x: number, z: number, radius: number): boolean {
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if ((bot.world.getColumn(Math.floor(x / 16) + dx, Math.floor(z / 16) + dz) as unknown) == null) {
        return false;
      }
    }
  }
  return true;
}

/** Find the natural views (a server of the natural world and a spectator bot) and write them down. */
export async function scout(): Promise<View[]> {
  const session = await openSession("vt-scout", "natural");
  const views: View[] = [];
  let bot: Bot | null = null;
  try {
    await session.command("tick freeze");
    bot = await connectBot({ host: "127.0.0.1", port: session.gamePort, username: "Scout" });
    bot.physicsEnabled = false;
    await session.command("gamemode spectator Scout");
    let index = 0;
    for (const gx of GRID) {
      for (const gz of GRID) {
        await session.command(`tp Scout ${coordinate(gx + 0.5)} 200.0 ${coordinate(gz + 0.5)} 0 0`);
        const until = Date.now() + 30_000;
        while (Date.now() < until && !(bot.entity.position.distanceTo(at(bot, gx + 0.5, 200, gz + 0.5)) < 1 && hasChunksAround(bot, gx, gz, 2))) {
          await sleep(50);
        }
        const column = openColumn(bot, gx, gz);
        const biome = (bot.blockAt(at(bot, column.x, column.y, column.z))?.biome as { name?: string } | undefined)?.name ?? "unknown";
        const cave = findCave(bot, column.x, column.z, column.y);
        const found = viewsAt(index, { ...column, biome }, cave);
        console.log(`place ${index + 1}: ${column.x} ${column.y} ${column.z} ${column.name} in ${biome}${cave === null ? "" : `, cave at ${cave.x} ${cave.y} ${cave.z} (light ${cave.light})`}: ${found.length} views`);
        views.push(...found);
        index++;
      }
    }
  } finally {
    bot?.quit();
    await session.close();
  }
  writeFileSync(NATURAL_VIEWS, `[\n${views.map((view) => `  ${JSON.stringify(view)}`).join(",\n")}\n]\n`);
  return views;
}
