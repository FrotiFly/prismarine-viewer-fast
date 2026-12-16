/**
 * The renderer process alone: columns recorded once (work/bench/places.json) are sent to a new process for
 * each place, with no server and no bot whose own pace would be measured with it. Timed: from the columns
 * sent to the first whole picture, a frame while the camera turns, and a block change from sent to settled
 * (light and all). The pictures of fixed directions are hashed: a change for speed alone leaves them alone.
 */
import { createHash } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { saveColumns, type Saved } from "./bench-mesh.js";
import { BENCH_DIR, spread } from "./bench.js";
import { readBiomes, readData, startRenderer } from "./capture-viewer.js";
import type { Manifest } from "./manifest.js";
import { GAME_MODELS } from "./paths.js";
import type { RendererReply } from "./renderer.js";
import { sleep } from "./session.js";

const PLACES = ["village/street", "natural/p01-surface", "natural/p06-over-water", "natural/p11-surface", "natural/p16-cave-back"];
const RADIUS = 5;
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 3);
const FRAMES = 90;
/** minecraft:glowstone's state in 26.1.2 is looked up by name: a block that changes the light around it. */
const LAMP = "glowstone";

type Frame = Extract<RendererReply, { type: "frame" }> & { relightPending?: number };

function memoryMb(child: ChildProcess): number {
  const status = existsSync(`/proc/${child.pid}/status`) ? readFileSync(`/proc/${child.pid}/status`, "utf8") : "";
  return Math.round(Number(/^VmHWM:\s+(\d+) kB/m.exec(status)?.[1] ?? 0) / 1024);
}

export async function benchRender(manifest: Manifest, label: string): Promise<void> {
  const file = join(BENCH_DIR, "places.json");
  if (!existsSync(file)) {
    await saveColumns(manifest, file, PLACES, RADIUS);
  }
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved[];
  const { default: minecraftData } = (await import("minecraft-data")) as unknown as { default: (version: string) => { blocksByName: Record<string, { defaultState: number }> } };
  const lamp = minecraftData(manifest.mcVersion).blocksByName[LAMP]?.defaultState ?? 0;
  const all = { start: [] as number[], load: [] as number[], frame: [] as number[], change: [] as number[], memory: [] as number[] };
  const hashes: string[] = [];
  mkdirSync(join(BENCH_DIR, label), { recursive: true });
  for (const place of PLACES) {
    const view = manifest.views.find((candidate) => candidate.id === place);
    if (view === undefined) {
      throw new Error(`the manifest has no view ${place}`);
    }
    const here = saved.filter((column) => column.place === place);
    const load: number[] = [];
    const frames: number[] = [];
    const changes: number[] = [];
    const hash = createHash("sha256");
    for (let round = 0; round < ROUNDS; round++) {
      const started = performance.now();
      const child = await startRenderer({
        type: "init", version: manifest.mcVersion, width: 640, height: 360, viewDistance: manifest.viewer.viewDistance,
        timeline: readData("timeline/day.json"), dimension: readData("dimension_type/overworld.json"), biomes: readBiomes(), models: existsSync(GAME_MODELS) ? GAME_MODELS : undefined,
      });
      all.start.push(performance.now() - started);
      let id = 0;
      const environment = { ticks: 6000, rain: 0, thunder: 0, gameTime: 0, clouds: false, animationTicks: 0, weatherTicks: 0, flat: view.world !== "natural" };
      const frame = (yaw: number, options: Record<string, unknown> = {}): Promise<Frame> =>
        new Promise((resolve, reject) => {
          const asked = ++id;
          const listen = (reply: RendererReply): void => {
            if (reply.type !== "frame" || reply.id !== asked) {
              return;
            }
            child.off("message", listen);
            if (reply.error === undefined) {
              resolve(reply);
            } else {
              reject(new Error(reply.error));
            }
          };
          child.on("message", listen);
          child.send({
            type: "frame", id: asked, waitForChunks: false, fov: 75, format: "jpeg", marks: [],
            camera: { x: view.x, y: view.y, z: view.z, yaw: Math.PI - (yaw * Math.PI) / 180, pitch: (-view.pitch * Math.PI) / 180 },
            environment,
            ...options,
          });
        });
      const sent = performance.now();
      child.send({ type: "events", events: here.map(({ x, z, chunk }) => ({ name: "loadChunk", data: { x, z, chunk } })), at: Date.now() });
      await frame(view.yaw, { waitForChunks: true });
      load.push(performance.now() - sent);
      // (once round first: what a section costs the first time it is drawn is not the pace of the rest)
      for (let index = 0; index < FRAMES; index += 2) {
        await frame(view.yaw + index * 4);
      }
      for (let index = 0; index < FRAMES; index++) {
        const asked = performance.now();
        await frame(view.yaw + index * 4);
        frames.push(performance.now() - asked);
      }
      if (round === 0) {
        for (const turn of [0, 120, 240]) {
          if (turn === 0) {
            // everything meshed once more with every column there: what a section looks like must not
            // depend on the order its neighbours came in
            for (const smoothLighting of [false, true]) {
              await frame(view.yaw, { waitForChunks: true, environment: { ...environment, smoothLighting } });
            }
          }
          const picture = Buffer.from((await frame(view.yaw + turn, { waitForChunks: true, format: "png" })).jpeg ?? []);
          writeFileSync(join(BENCH_DIR, label, `${place.replace("/", "__")}-${turn}.png`), picture);
          hash.update(picture);
        }
      }
      const spot = { x: Math.floor(view.x), y: Math.floor(view.y) + 2, z: Math.floor(view.z) };
      for (let index = 0; index < 8; index++) {
        const changed = performance.now();
        child.send({ type: "events", events: [{ name: "blockUpdate", data: { pos: spot, stateId: index % 2 === 0 ? lamp : 0 } }], at: Date.now() });
        for (;;) {
          const reply = await frame(view.yaw);
          if (reply.pending === 0 && (reply.relightPending ?? 0) === 0 && (reply.queued ?? 0) === 0) {
            break;
          }
        }
        changes.push(performance.now() - changed);
      }
      all.memory.push(memoryMb(child));
      child.disconnect();
      await sleep(300);
    }
    all.load.push(...load);
    all.frame.push(...frames);
    all.change.push(...changes);
    hashes.push(hash.digest("hex").slice(0, 12));
    console.log(`${place.padEnd(24)} ${here.length} columns: whole picture ${spread(load).median} ms, frame ${spread(frames).median} (p95 ${spread(frames).p95}), block change ${spread(changes).median}, pictures ${hashes.at(-1)}`);
  }
  console.log(`${label}: start ${spread(all.start).median} ms | whole picture ${spread(all.load).median} ms | frame ${spread(all.frame).median} ms, p95 ${spread(all.frame).p95} | block change ${spread(all.change).median} ms | peak memory ${spread(all.memory).median} MB`);
}
