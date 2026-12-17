/**
 * The mesher alone: columns of both worlds are saved once (work/bench/columns.json), then every section of
 * them is meshed in this process by the viewer under test (VIEWER_DIR), as its workers would. Prints the
 * time, the size of what was made, and a hash of it: a change that is only for speed leaves the hash alone.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { BENCH_DIR } from "./bench.js";
import { arrive, readBiomes, VIEWER_PLAYER } from "./capture-viewer.js";
import { connectBot } from "./bot.js";
import { projectOf, type Manifest } from "./manifest.js";
import { VIEWER_DIR } from "./paths.js";
import { openSession } from "./session.js";
import { NATURAL_LOBBY, Stage } from "./stage.js";

/** Where columns are taken from: a village, trees, water, caves and open land. */
const PLACES = ["village/street", "forest-edge/edge", "underwater/inside-east", "natural/p01-surface", "natural/p06-over-water", "natural/p11-surface", "natural/p16-cave-back"];
/** Chunks around each place. */
const RADIUS = 2;
const ROUNDS = 5;

/** A column of a place, as WorldView sends it. */
export interface Saved {
  place: string;
  x: number;
  z: number;
  chunk: unknown;
}

interface Mesh {
  positions: Float32Array;
  indices: ArrayLike<number>;
  opaqueCount: number;
  [name: string]: unknown;
}

/** Save the columns within `radius` chunks of some views to a file, through a server and a bot. */
export async function saveColumns(manifest: Manifest, file: string, places: string[], radius: number): Promise<void> {
  const columns: Saved[] = [];
  for (const project of ["scenes", "natural"] as const) {
    const session = await openSession(`vt-mesh-${project}`, project);
    try {
      const stage = new Stage(session, manifest, VIEWER_PLAYER, project === "scenes" ? manifest.lobby : NATURAL_LOBBY);
      await stage.freeze();
      const bot = await connectBot({ host: "127.0.0.1", port: session.gamePort, username: VIEWER_PLAYER });
      bot.physicsEnabled = false;
      await stage.start();
      for (const id of places) {
        const view = manifest.views.find((candidate) => candidate.id === id);
        if (view === undefined || projectOf(view) !== project) {
          continue;
        }
        await stage.show(view);
        await arrive(bot, { ...view, entities: 0 });
        for (let dx = -radius; dx <= radius; dx++) {
          for (let dz = -radius; dz <= radius; dz++) {
            const [x, z] = [Math.floor(view.x / 16) + dx, Math.floor(view.z / 16) + dz];
            // (the corners of a wide square can be out of the server's round view)
            const column = bot.world.getColumn(x, z) as unknown as { toJson(): unknown } | undefined;
            if (column !== undefined) {
              columns.push({ place: id, x: x * 16, z: z * 16, chunk: column.toJson() });
            }
          }
        }
      }
      bot.quit();
    } finally {
      await session.close();
    }
  }
  mkdirSync(BENCH_DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(columns));
}

/** What the renderer gives its workers besides the world: biome colours and which textures are blended. */
function meshingExtras(load: NodeJS.Require): { biomeColors: unknown; textureAlpha: unknown } {
  const { decodePng } = load(join(VIEWER_DIR, "viewer/lib/png.js")) as { decodePng: (file: Buffer) => { width: number; height: number; data: Uint8Array } };
  const { biomeTable } = load(join(VIEWER_DIR, "viewer/lib/biomes.js")) as { biomeTable: (biomes: unknown, maps: unknown) => unknown };
  const { loadColorMaps } = load(join(VIEWER_DIR, "lib/colormaps.js")) as { loadColorMaps: (version: string) => unknown };
  const atlas = decodePng(readFileSync(join(VIEWER_DIR, "public/textures/26.1.png")));
  const columns = Math.ceil(atlas.width / 16);
  const cells = new Uint8Array(columns * Math.ceil(atlas.height / 16));
  for (let i = 0; i < atlas.width * atlas.height; i++) {
    const alpha = atlas.data[i * 4 + 3] ?? 0;
    if (alpha > 0 && alpha < 255) {
      cells[Math.floor(i / atlas.width / 16) * columns + Math.floor((i % atlas.width) / 16)] = 1;
    }
  }
  return { biomeColors: biomeTable(readBiomes(), loadColorMaps("26.1")), textureAlpha: { columns, rows: cells.length / columns, cells } };
}

/** Time the mesher on the saved columns. */
export async function benchMesh(manifest: Manifest): Promise<void> {
  const file = join(BENCH_DIR, "columns.json");
  if (!existsSync(file)) {
    await saveColumns(manifest, file, PLACES, RADIUS);
  }
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved[];
  const load = createRequire(join(VIEWER_DIR, "index.js"));
  const { World } = load(join(VIEWER_DIR, "viewer/lib/world.js")) as { World: new (version: string) => Record<string, unknown> & { addColumn(x: number, z: number, chunk: unknown): { sections: unknown[]; minY?: number } } };
  const mesher = load(join(VIEWER_DIR, "viewer/lib/models.js")) as { getSectionGeometry(x: number, y: number, z: number, world: unknown, states: unknown): Mesh };
  const states = JSON.parse(readFileSync(join(VIEWER_DIR, "public/blocksStates/26.1.json"), "utf8")) as unknown;
  const hash = createHash("sha256");
  let vertices = 0;
  let bytes = 0;
  const times: number[] = [];
  const addTimes: number[] = [];
  let sections = 0;
  const extras = meshingExtras(load);
  for (let round = 0; round < ROUNDS; round++) {
    let meshing = 0;
    let adding = 0;
    sections = 0;
    for (const place of PLACES) {
      // (the last round is hashed as well, without smooth lighting, biome colours or blended textures)
      const plain = round === ROUNDS - 1;
      const world = Object.assign(new World(manifest.mcVersion), plain ? { smoothLighting: false } : extras);
      const here = saved.filter((column) => column.place === place);
      const started = performance.now();
      const columns = here.map(({ x, z, chunk }) => ({ x, z, column: world.addColumn(x, z, chunk) }));
      adding += performance.now() - started;
      // (not those at the rim, whose neighbours are missing)
      const inner = columns.filter(({ x, z }) => [-16, 16].every((d) => here.some((other) => other.x === x + d && other.z === z) && here.some((other) => other.z === z + d && other.x === x)));
      const begun = performance.now();
      const made: Mesh[] = [];
      for (const { x, z, column } of inner) {
        column.sections.forEach((section, index) => {
          if (section) {
            made.push(mesher.getSectionGeometry(x, (column.minY ?? 0) + index * 16, z, world, states));
          }
        });
      }
      meshing += performance.now() - begun;
      sections += made.length;
      if (round === 0 || plain) {
        for (const mesh of made) {
          vertices += mesh.positions.length / 3;
          // (frames, frametime, framestep for each vertex, however they are kept; the count of frames without
          // the atlas cell packed above it, models.js framesInTile)
          const tiles = mesh["tiles"] as Float32Array | undefined;
          const moves = mesh["animations"] as Float32Array | null;
          const animations = tiles === undefined ? Float32Array.from(moves ?? []) : new Float32Array(tiles.length * 3);
          tiles?.forEach((tile, at) => { animations.set([tile % 1024, moves?.[at * 2] ?? 1, moves?.[at * 2 + 1] ?? 0], at * 3); });
          bytes += (tiles?.byteLength ?? 0) + (moves?.byteLength ?? 0);
          for (const name of ["positions", "colors", "lights", "uvs"]) {
            // (whatever they are kept in, as the numbers they stand for)
            hash.update(Float32Array.from(mesh[name] as ArrayLike<number>));
            bytes += (mesh[name] as Float32Array).byteLength;
          }
          hash.update(animations);
          // (the opaque faces in the order of their vertices: which is drawn first of them shows nowhere,
          // but for faces that lie on each other, whose vertices are in order too)
          const triangles = Array.from({ length: mesh.opaqueCount / 3 }, (_, at) => Array.from({ length: 3 }, (__, corner) => mesh.indices[at * 3 + corner] ?? 0));
          triangles.sort((a, b) => Math.floor(Math.min(...a) / 4) - Math.floor(Math.min(...b) / 4));
          hash.update(Uint32Array.from(triangles.flat()));
          hash.update(Uint32Array.from(Array.from(mesh.indices).slice(mesh.opaqueCount)));
          hash.update(String(mesh.opaqueCount));
        }
      }
    }
    times.push(meshing);
    addTimes.push(adding);
  }
  const best = (values: number[]): number => Math.min(...values);
  console.log(`${sections} sections, ${vertices / 2} vertices, ${Math.round(bytes / 2097152)} MB`);
  console.log(`meshing: first round ${((times[0] ?? 0) / sections).toFixed(2)} ms a section, best ${(best(times) / sections).toFixed(2)}`);
  console.log(`adding a column: ${(best(addTimes) / saved.length).toFixed(2)} ms`);
  console.log(`hash ${hash.digest("hex").slice(0, 16)}`);
}
