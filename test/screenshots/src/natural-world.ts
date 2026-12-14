/**
 * The survival world the `natural/*` views are of: the game's own terrain on NATURAL_SEED, generated
 * around every place the views look at and left to settle, then saved under `work/natural-world/` for the
 * `natural` servers to boot from. A world only just generated is still busy (leaves recomputing their
 * distance, water and lava flowing into place), and the game client and the viewer would then each see
 * it at another moment; settled, both see the same.
 *
 * The world is the game's (a world save): it stays under work/ (gitignored). The views' places were found
 * on this seed and version (`scout`), so the terrain they look at is the same wherever it is generated;
 * the animals the generation puts down are the world's own, and references and tests both see this one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadNaturalViews } from "./natural.js";
import { NATURAL_WORLD_DIR, SERVERS, WORK } from "./paths.js";
import { NATURAL_SEED, openSession, saveWorld, sleep, type Session } from "./session.js";

const SESSION = "vt-natural-build";
/** Chunks generated around each place, each way: the views' render distance (6) and a chunk more. */
const PLACE_RADIUS_CHUNKS = 7;
/** The side of the square tiles, in chunks, the world is generated in (forceload takes at most 256 chunks at once). */
const TILE_CHUNKS = 15;
/** How long a tile's chunks are left ticking once generated, for water, lava and leaves to settle. */
const SETTLE_MS = 45_000;
/** How long a tile may take to generate. */
const LOAD_TIMEOUT_MS = 900_000;
const INFO = join(WORK, "natural-world-info.json");

/** The chunk columns the natural views stand in, each once: the places to generate around. */
export function naturalPlaces(views: { x: number; z: number }[]): [number, number][] {
  const seen = new Map<string, [number, number]>();
  for (const view of views) {
    const chunk: [number, number] = [Math.floor(view.x / 16), Math.floor(view.z / 16)];
    seen.set(chunk.join(","), chunk);
  }
  return [...seen.values()];
}

/** Whether the natural world is there: given (`SHOTS_NATURAL_WORLD`), or generated for this seed. */
export function naturalWorldReady(): boolean {
  if (process.env.SHOTS_NATURAL_WORLD !== undefined) {
    return existsSync(join(NATURAL_WORLD_DIR, "level.dat"));
  }
  if (!existsSync(join(NATURAL_WORLD_DIR, "level.dat")) || !existsSync(INFO)) {
    return false;
  }
  return (JSON.parse(readFileSync(INFO, "utf8")) as { seed?: string }).seed === NATURAL_SEED;
}

/**
 * The tiles to generate: the squares of TILE_CHUNKS chunks (on a grid from chunk 0,0) that hold any chunk
 * within PLACE_RADIUS_CHUNKS of a place, each once, as [first chunk x, first chunk z]. Generated one at a
 * time and never twice, a tile is loaded once and released once.
 */
export function naturalTiles(places: [number, number][]): [number, number][] {
  const tiles = new Map<string, [number, number]>();
  const r = PLACE_RADIUS_CHUNKS;
  for (const [cx, cz] of places) {
    for (let x = cx - r; x <= cx + r; x++) {
      for (let z = cz - r; z <= cz + r; z++) {
        const tile: [number, number] = [Math.floor(x / TILE_CHUNKS) * TILE_CHUNKS, Math.floor(z / TILE_CHUNKS) * TILE_CHUNKS];
        tiles.set(tile.join(","), tile);
      }
    }
  }
  return [...tiles.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** Force-load a tile, wait until it is generated, let it tick, release it. */
async function settleTile(session: Session, [tx, tz]: [number, number]): Promise<void> {
  const last = TILE_CHUNKS - 1;
  const box = `${tx * 16} ${tz * 16} ${(tx + last) * 16 + 15} ${(tz + last) * 16 + 15}`;
  await session.rcon.send(`forceload add ${box}`, { timeoutMs: 600_000 });
  // (its four corner chunks and its middle: a tile is generated from wherever the server starts)
  const probes = [
    [tx, tz],
    [tx + last, tz],
    [tx, tz + last],
    [tx + last, tz + last],
    [tx + Math.floor(last / 2), tz + Math.floor(last / 2)],
  ].map(([x, z]) => `execute if loaded ${(x ?? 0) * 16} 0 ${(z ?? 0) * 16}`);
  const until = Date.now() + LOAD_TIMEOUT_MS;
  for (;;) {
    const answers = await Promise.all(probes.map((probe) => session.rcon.send(probe, { timeoutMs: 120_000 })));
    if (answers.every((answer) => /passed/i.test(answer))) {
      break;
    }
    if (Date.now() > until) {
      throw new Error(`the tile at chunk ${tx} ${tz} did not load within ${LOAD_TIMEOUT_MS / 60_000} minutes (${answers.join(" | ")}); see ${join(SERVERS, "run", `${SESSION}.console.log`)}`);
    }
    await sleep(1000);
  }
  // (force-loaded chunks get scheduled and random ticks with no player near, since 1.21.5)
  await sleep(SETTLE_MS);
  await session.rcon.send(`forceload remove ${box}`, { timeoutMs: 120_000 });
}

/** Generate and settle the natural world, and save it at NATURAL_WORLD_DIR. */
export async function buildNaturalWorld(): Promise<void> {
  if (process.env.SHOTS_NATURAL_WORLD !== undefined) {
    throw new Error(`SHOTS_NATURAL_WORLD names the natural world (${NATURAL_WORLD_DIR}): it is not generated here`);
  }
  mkdirSync(WORK, { recursive: true });
  const tiles = naturalTiles(naturalPlaces(loadNaturalViews()));
  const session = await openSession(SESSION, "natural-build");
  try {
    // no monsters wandering in while it settles; the generation's own animals stay
    await session.command("gamerule spawn_mobs false");
    await session.command("time set 6000");
    for (const [index, tile] of tiles.entries()) {
      await settleTile(session, tile);
      console.log(`natural world: tile ${index + 1}/${tiles.length} (from chunk ${tile.join(" ")}) generated and settled`);
    }
    // what fell while it settled (saplings, leaves' drops) is not part of the world
    await session.rcon.send("kill @e[type=minecraft:item]");
    await session.command("weather clear");
    await saveWorld(session, NATURAL_WORLD_DIR);
    writeFileSync(INFO, `${JSON.stringify({ seed: NATURAL_SEED, tiles: tiles.length, builtAt: new Date().toISOString() }, null, 2)}\n`);
    console.log(`natural world at ${NATURAL_WORLD_DIR}`);
  } finally {
    await session.close();
  }
}
