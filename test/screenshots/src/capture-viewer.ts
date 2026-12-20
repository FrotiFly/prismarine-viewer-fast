/**
 * The viewer's pictures of the manifest's views: a mineflayer bot joins a server of the `scenes`
 * server as a spectator, is put where each view is taken from, and the viewer's renderer process
 * (`lib/renderProcess.js`, fed as any headless camera feeds it) draws
 * what it sees. Needs an X display (run under `xvfb-run`).
 */
import { fork, type ChildProcess, type ForkOptions } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Bot } from "mineflayer";
import type { Vec3 } from "vec3";
import { connectBot } from "./bot.js";
import { EventBatcher, forwardingEmitter, FrameRequests, type RendererReply, type RendererRequest } from "./renderer.js";
import { joinActors, type Joined } from "./actors.js";
import { ENTITY_RANGE, projectOf, viewFile, type Manifest, type View } from "./manifest.js";
import { GAME_DATA, GAME_MODELS, VIEWER_DIR } from "./paths.js";
import { readReferenceMeta } from "./capture-client.js";
import { openSession, sleep, type Session } from "./session.js";
import { captureOrder, EYE_HEIGHT, gameCameraY, NATURAL_LOBBY, Stage } from "./stage.js";

/** The name the viewer's bot joins under. */
export const VIEWER_PLAYER = "ViewerCam";
const START_TIMEOUT_MS = 30_000;
const FRAME_TIMEOUT_MS = 60_000;
/** How long a view may take to arrive (the teleport, then its chunks). */
const ARRIVE_TIMEOUT_MS = 30_000;
/** A picture is taken as settled when two in a row are the same; at most this many are drawn. */
const MAX_SETTLE_FRAMES = 8;

/** The viewer's side that runs beside the bot. */
interface WorldViewApi {
  WorldView: new (world: unknown, viewDistance: number, position: Vec3, emitter: unknown, options: Record<string, boolean>) => {
    init(position: Vec3): Promise<void>;
    updatePosition(position: Vec3, force?: boolean): Promise<void>;
    listenToBot(bot: Bot): void;
    removeListenersFromBot(bot: Bot): void;
  };
}

/** A frame request with the test-only fields a camera does not send. */
type TestFrameRequest = Extract<RendererRequest, { type: "frame" }> & { fov: number; format: "png" | "jpeg" };

/** How one frame is asked for: whether to wait for meshing, and the encoding (a camera would take JPEG). */
export interface FrameOptions {
  waitForChunks?: boolean;
  format?: "png" | "jpeg";
  /** The world's age its reference was taken at, where it was kept: what sways or drifts by it is as it was then. */
  age?: number | undefined;
}

/** One picture from the viewer. */
export interface ViewerShot {
  png: Buffer;
  /** How long the renderer took for the last frame. */
  renderMs: number;
  /** How many frames were drawn until two agreed. */
  frames: number;
}

/** What draws a view: the renderer process here, or the web viewer's page (capture-page.ts). */
export type Camera = Pick<ViewerCamera, "shoot" | "moved" | "close">;
export type OpenCamera = (port: number, manifest: Manifest, size: { width: number; height: number }) => Promise<Camera>;

/** A viewer attached to a bot, drawing views on request. */
export interface ViewerCamera {
  bot: Bot;
  /**
   * Draw a view the bot has been put at (`Stage.show`). `gameTime` is the world's age in ticks; `age`, where
   * known, the age its reference was taken at, which the viewer is then given instead.
   */
  shoot(view: View, gameTime: number, age?: number): Promise<ViewerShot>;
  /** One frame of a view as the renderer gives it now (`png` holds the picture in the format asked for). */
  frame(view: View, gameTime: number, options?: FrameOptions): Promise<{ png: Buffer; renderMs: number; pending: number }>;
  /** Tell the renderer where the bot is now (loads and unloads columns), as a camera does before a frame. */
  moved(): Promise<void>;
  /** The renderer's memory now and at its most, in MB (Linux: /proc; 0 elsewhere). */
  memory(): { now: number; peak: number };
  /** How long the renderer process took to start. */
  startMs: number;
  close(): void;
}

/** Read a game data file, or undefined when it has not been extracted. */
export function readData(path: string): unknown {
  const file = join(GAME_DATA, "data", "minecraft", path);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : undefined;
}

/** The game's biome files by name, as a camera hands them to the renderer; undefined when not extracted. */
export function readBiomes(): Record<string, unknown> | undefined {
  const folder = join(GAME_DATA, "data", "minecraft", "worldgen", "biome");
  if (!existsSync(folder)) {
    console.warn(`no biome files at ${folder} (npm run game-data at the repository root): the viewer will tint by its older table`);
    return undefined;
  }
  return Object.fromEntries(readdirSync(folder).filter((file) => file.endsWith(".json")).map((file) => [file.slice(0, -".json".length), JSON.parse(readFileSync(join(folder, file), "utf8")) as unknown]));
}

/** Start the renderer process and wait until it is ready. */
export function startRenderer(init: Extract<RendererRequest, { type: "init" }>): Promise<ChildProcess> {
  const options: ForkOptions = {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    // (SHOTS_RENDERER_ARGS="--cpu-prof --cpu-prof-dir=<dir>" to profile it)
    execArgv: process.env.SHOTS_RENDERER_ARGS?.split(" ") ?? [],
  };
  // (an older state of the viewer has no forkRenderer)
  const helper = join(VIEWER_DIR, "lib", "forkRenderer.js");
  const child = existsSync(helper)
    ? (createRequire(helper)(helper) as { forkRenderer(options: ForkOptions): ChildProcess }).forkRenderer(options)
    : fork(join(VIEWER_DIR, "lib", "renderProcess.js"), [], { ...options, serialization: "advanced" });
  return new Promise<ChildProcess>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("the renderer did not start"));
    }, START_TIMEOUT_MS);
    child.once("message", (reply: RendererReply) => {
      clearTimeout(timer);
      if (reply.type === "ready") {
        resolve(child);
      } else {
        child.kill();
        reject(new Error(`the renderer could not start: ${reply.type === "error" ? reply.message : reply.type}`));
      }
    });
    child.send(init);
  });
}

/** Whether the bot has a chunk column (mineflayer's types say it always does; an unloaded one is undefined). */
function hasColumn(bot: Bot, chunkX: number, chunkZ: number): boolean {
  return (bot.world.getColumn(chunkX, chunkZ) as unknown) != null;
}

/** Whether the bot has every chunk column within `radius` chunks of a position. */
function hasChunks(bot: Bot, x: number, z: number, radius: number): boolean {
  const chunkX = Math.floor(x / 16);
  const chunkZ = Math.floor(z / 16);
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx * dx + dz * dz <= radius * radius && !hasColumn(bot, chunkX + dx, chunkZ + dz)) {
        return false;
      }
    }
  }
  return true;
}

/** Wait until the bot stands where a view is taken from and the chunks around it have arrived. */
export async function arrive(bot: Bot, view: View): Promise<void> {
  const entities = view.entities;
  const feet = bot.entity.position.clone().set(view.x, view.y - EYE_HEIGHT, view.z);
  const until = Date.now() + ARRIVE_TIMEOUT_MS;
  while (Date.now() < until) {
    if (bot.entity.position.distanceTo(feet) < 0.01 && hasChunks(bot, view.x, view.z, 6) && entitiesNear(bot, feet) >= entities) {
      return;
    }
    await sleep(25);
  }
  throw new Error(`${view.id}: the bot is at ${bot.entity.position.toString()}, not ${feet.toString()}, or its chunks or its ${entities} entities (${entitiesNear(bot, feet)} here) did not arrive`);
}

/** How many entities other than the bot itself the bot knows of near a position. */
function entitiesNear(bot: Bot, position: Vec3): number {
  // A little more than the range the server counted in, as the client mod does.
  return Object.values(bot.entities).filter((entity) => entity !== bot.entity && entity.position.distanceTo(position) <= ENTITY_RANGE + 2).length;
}

/** Join a server and attach the viewer's renderer to the bot, set up as the manifest says. */
export async function openViewerCamera(port: number, manifest: Manifest, size: { width: number; height: number }, name: string = VIEWER_PLAYER): Promise<ViewerCamera> {
  const bot = await connectBot({ host: "127.0.0.1", port, username: name });
  if (bot.game.levelType !== "flat" && bot.game.dimension === "overworld") {
    // A camera tells the renderer whether the world is flat from this; the scene world is. (Not its nether or
    // end, where a camera that was there last logs in again.)
    console.warn(`the bot takes the scene world for "${bot.game.levelType}", not flat: a camera would darken the sky below the horizon there`);
  }
  // A spectator hangs where it is put; mineflayer's physics would let it fall.
  bot.physicsEnabled = false;
  await bot.waitForChunksToLoad();
  const load = createRequire(join(VIEWER_DIR, "index.js"));
  const { WorldView } = load(join(VIEWER_DIR, "viewer/lib/worldView.js")) as WorldViewApi;
  const environment = load(join(VIEWER_DIR, "viewer/lib/environment.js")) as { moonPhaseAt(moon: unknown, worldAge: number): unknown };
  const moon = readData("timeline/moon.json");
  const gameData = load(join(VIEWER_DIR, "lib/webGameData.js")) as { cameraEffects(bot: Bot): Record<string, unknown> };
  const startedAt = performance.now();
  const child = await startRenderer({
    type: "init",
    version: bot.version,
    width: size.width,
    height: size.height,
    viewDistance: manifest.viewer.viewDistance,
    timeline: readData("timeline/day.json"),
    dimension: readData("dimension_type/overworld.json"),
    dimensions: Object.fromEntries(["overworld", "the_nether", "the_end"].map((name) => [name, readData(`dimension_type/${name}.json`)])),
    biomes: readBiomes(),
    // The game's own entity and block entity models, if they have been dumped (`models`); VIEWER_MODELS=0 leaves them out.
    models: process.env.VIEWER_MODELS !== "0" && existsSync(GAME_MODELS) ? GAME_MODELS : undefined,
  });
  const startMs = performance.now() - startedAt;
  const requests = new FrameRequests(FRAME_TIMEOUT_MS);
  child.on("message", (reply: RendererReply) => {
    if (reply.type === "frame") {
      requests.settle(reply);
    }
  });
  child.on("exit", () => {
    requests.failAll("the renderer process has exited");
  });
  const send = (request: RendererRequest): void => {
    if (child.connected) {
      child.send(request);
    }
  };
  // The renderer in a process of its own, fed the bot's world events in batches (renderer.ts).
  const batcher = new EventBatcher(send, 50);
  const worldView = new WorldView(
    bot.world,
    manifest.viewer.viewDistance,
    bot.entity.position,
    forwardingEmitter((event) => {
      batcher.add(event);
    }),
    { blockEntities: false, relight: false, lightPackets: true },
  );
  worldView.listenToBot(bot);
  await worldView.init(bot.entity.position);

  const frame = async (view: View, gameTime: number, options: FrameOptions = {}): Promise<{ png: Buffer; renderMs: number; pending: number }> => {
    const request = requests.open();
    batcher.flush();
    const message: TestFrameRequest = {
      type: "frame",
      id: request.id,
      waitForChunks: options.waitForChunks ?? true,
      fov: view.fov,
      format: options.format ?? "png",
      // mineflayer's angles, which the renderer takes: yaw 0 looks north and turns left, pitch is positive upwards.
      camera: { x: view.x, y: gameCameraY(view), z: view.z, yaw: Math.PI - (view.yaw * Math.PI) / 180, pitch: (-view.pitch * Math.PI) / 180 },
      environment: {
        // the conditions of the reference screenshots (manifest.clientOptions): a superflat world, the
        // HUD hidden, eyes adapted under water
        flat: view.world !== "natural" && view.dimension === undefined,
        // (the dimension the bot is in: its sky, fog and light; what it is under)
        dimensionName: bot.game.dimension,
        effects: gameData.cameraEffects(bot),
        // (the camera is a spectator's, to whom invisible creatures show see-through)
        spectator: true,
        nameTags: view.hold?.names === true,
        hold: view.hold,
        waterVision: 1,
        smoothLighting: view.smooth,
        ticks: view.time,
        rain: (bot as Bot & { rainState?: number }).rainState ?? (bot.isRaining ? 1 : 0),
        thunder: bot.thunderState,
        // (the world's age as the server has told it, which is what the game's client goes by; or the age the
        // reference was taken at, where that was kept: this server's world has not lived the same ticks)
        gameTime: options.age ?? Number((bot.time as unknown as { bigAge?: bigint }).bigAge ?? gameTime),
        ...(moon === undefined ? {} : { moonPhase: environment.moonPhaseAt(moon, gameTime) }),
        clouds: view.clouds ?? manifest.viewer.clouds,
        mipmaps: view.mipmaps ?? 0,
        // (the client's Particles option: Minimal)
        particles: "minimal",
        animationTicks: manifest.viewer.animationTicks,
        // the client mod holds the rain and the snow at tick 0 as well
        weatherTicks: 0,
      },
      marks: [],
    };
    child.send(message);
    const rendered = await request.frame;
    return { png: rendered.jpeg, renderMs: rendered.renderMs, pending: rendered.pending };
  };

  return {
    bot,
    frame,
    startMs,
    memory(): { now: number; peak: number } {
      const status = existsSync(`/proc/${child.pid}/status`) ? readFileSync(`/proc/${child.pid}/status`, "utf8") : "";
      const read = (name: string): number => Math.round(Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(status)?.[1] ?? 0) / 1024);
      return { now: read("VmRSS"), peak: read("VmHWM") };
    },
    async moved(): Promise<void> {
      await worldView.updatePosition(bot.entity.position);
    },
    async shoot(view: View, gameTime: number, age?: number): Promise<ViewerShot> {
      await arrive(bot, view);
      const rain = (bot as Bot & { rainState?: number }).rainState ?? 0;
      if (Math.abs(rain - (view.weather === "clear" ? 0 : 1)) > 0.02) {
        throw new Error(`${view.id}: the bot has the rain level at ${rain} in ${view.weather} weather`);
      }
      await worldView.updatePosition(bot.entity.position);
      // Entities and light for the new place arrive just after its chunks.
      await sleep(150);
      let last = await frame(view, gameTime, { age });
      for (let count = 2; count <= MAX_SETTLE_FRAMES; count++) {
        await sleep(120);
        const next = await frame(view, gameTime, { age });
        if (next.png.equals(last.png) && next.pending === 0) {
          return { png: next.png, renderMs: next.renderMs, frames: count };
        }
        last = next;
      }
      return { png: last.png, renderMs: last.renderMs, frames: MAX_SETTLE_FRAMES };
    },
    close(): void {
      batcher.close();
      worldView.removeListenersFromBot(bot);
      requests.failAll("the camera was closed");
      // (it exits when there is no one to render for)
      child.disconnect();
      bot.quit();
    },
  };
}

/** Draw some views with the viewer into a directory. Views of each picture size are drawn by a renderer of that size. */
export async function captureViewer(manifest: Manifest, views: View[], outDir: string, sessionName = "vt-view", open: OpenCamera = openViewerCamera): Promise<Record<string, { renderMs: number; frames: number }>> {
  mkdirSync(outDir, { recursive: true });
  const stats: Record<string, { renderMs: number; frames: number }> = {};
  // Each world's views from a server of that world.
  for (const project of ["scenes", "natural"] as const) {
    const there = views.filter((view) => projectOf(view) === project);
    if (there.length > 0) {
      Object.assign(stats, await captureViewerIn(project, manifest, there, outDir, sessionName, open));
    }
  }
  return stats;
}

/** Draw views of one world with the viewer. */
async function captureViewerIn(project: "scenes" | "natural", manifest: Manifest, views: View[], outDir: string, sessionName: string, open: OpenCamera): Promise<Record<string, { renderMs: number; frames: number }>> {
  // (a session per run label, so that two runs do not take each other's server)
  const session: Session = await openSession(project === "scenes" ? sessionName : `${sessionName}-natural`, project);
  const stats: Record<string, { renderMs: number; frames: number }> = {};
  let joined: Joined | null = null;
  // (the scene's players stand in the scene world only)
  const actors = project === "scenes" ? manifest.actors : [];
  const references = readReferenceMeta(manifest.mcVersion);
  try {
    const stage = new Stage(session, manifest, VIEWER_PLAYER, project === "scenes" ? manifest.lobby : NATURAL_LOBBY);
    await stage.freeze();
    joined = await joinActors(actors, session.gamePort);
    const sizes = [...new Set(views.map((view) => `${view.width}x${view.height}`))];
    for (const size of sizes) {
      const [width, height] = size.split("x").map(Number) as [number, number];
      const camera = await open(session.gamePort, manifest, { width, height });
      try {
        await stage.placeActors(actors);
        await stage.start();
        const ordered = captureOrder(views.filter((view) => view.width === width && view.height === height));
        for (const [index, asked] of ordered.entries()) {
          const view = await stage.show(asked);
          if (ordered[index - 1]?.scene !== view.scene) {
            await camera.moved();
            await joined.act(view.scene, (command) => session.command(command));
          }
          const shot = await camera.shoot(view, stage.gameTime, references.views[view.id]?.gameTime);
          writeFileSync(join(outDir, viewFile(view.id)), shot.png);
          stats[view.id] = { renderMs: shot.renderMs, frames: shot.frames };
          if ((index + 1) % 25 === 0 || index + 1 === ordered.length) {
            console.log(`viewer ${size} ${index + 1}/${ordered.length} (${view.id})`);
          }
        }
      } finally {
        camera.close();
        await sleep(500);
      }
    }
  } finally {
    joined?.leave();
    await session.close();
  }
  return stats;
}
