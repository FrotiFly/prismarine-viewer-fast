/**
 * Reference screenshots from the real game: starts the dev client (client/, Fabric Loom's `runClient`)
 * under Xvfb against a test server of the views' world, and for each view puts the player there and has
 * the client mod save what the game drew. Offline only: no account, and the game's service hosts are
 * pointed at a closed local port (client/build.gradle).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { joinActors, type Joined } from "./actors.js";
import { worldBuild } from "./build-world.js";
import { projectOf, viewFile, type Manifest, type View } from "./manifest.js";
import { CLIENT_PROJECT, CLIENT_RUN, CLIENT_SHOTS, REFERENCES, WORK } from "./paths.js";
import { awaitFreeMemory, javaHome, onInterrupt, openSession, requireFreeMemory, sleep } from "./session.js";
import { captureOrder, NATURAL_LOBBY, Stage } from "./stage.js";

/** The name the dev client joins under (client/build.gradle). */
const PLAYER = "Shot";
const SESSION = "vt-ref";
export const CLIENT_START_MS = 600_000;
const SHOT_TIMEOUT_MS = 120_000;

/** What the client mod answers for a view. */
interface Done {
  id: string;
  ok: boolean;
  error?: string;
  waitingFor?: string;
  camera?: { x: number; y: number; z: number; yaw: number; pitch: number };
  fov?: number;
  width?: number;
  height?: number;
  rain?: number;
  thunder?: number;
  smooth?: boolean;
  /** The game's cloud setting when it drew ("off", "fast", "fancy") and its cloud range in chunks. */
  clouds?: string;
  cloudRange?: number;
  frames?: number;
  waitedMs?: number;
  /** (kept with the reference, not sent by the mod) The build of the scene world it was taken of (`builtAt`). */
  world?: string;
  /** (kept with the reference, not sent by the mod) The world's age in ticks when it was taken (banners sway by it, clouds drift). */
  gameTime?: number;
}

/** What is kept beside the reference pictures: how they were taken. */
export interface ReferenceMeta {
  mcVersion: string;
  capturedAt: string;
  /** The client's own options.txt after the run: every setting it had. */
  clientOptions: Record<string, string>;
  /** The OpenGL renderer and version the client drew with. */
  graphics: string[];
  views: Record<string, Done>;
}

/** Write the client's options.txt from the manifest. */
export function writeOptions(manifest: Manifest): void {
  mkdirSync(CLIENT_RUN, { recursive: true });
  const lines = Object.entries(manifest.clientOptions).map(([key, value]) => `${key}:${value}`);
  writeFileSync(join(CLIENT_RUN, "options.txt"), `${lines.join("\n")}\n`);
}

/** Read an options.txt into a map. */
function readOptions(): Record<string, string> {
  const options: Record<string, string> = {};
  for (const line of readFileSync(join(CLIENT_RUN, "options.txt"), "utf8").split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0 && !line.startsWith("key_")) {
      options[line.slice(0, colon)] = line.slice(colon + 1);
    }
  }
  return options;
}

/** What the client is given as heap (`SHOTS_HEAP`, such as `1536M`; 2G by default), in GB, and a gigabyte beside it for the rest of the JVM. */
export function clientMemoryGb(heap: string = process.env.SHOTS_HEAP ?? "2G"): number {
  const match = /^(\d+(?:\.\d+)?)([GM])$/i.exec(heap);
  const gigabytes = match === null ? 2 : Number(match[1]) / (match[2]?.toUpperCase() === "M" ? 1024 : 1);
  return Math.round((gigabytes + 1) * 10) / 10;
}

/** Start the dev client under Xvfb with software OpenGL (Mesa llvmpipe: an Xvfb screen has no GPU). */
export function startClient(port: number): ChildProcess {
  requireFreeMemory(clientMemoryGb(), "the game client");
  rmSync(CLIENT_SHOTS, { recursive: true, force: true });
  mkdirSync(CLIENT_SHOTS, { recursive: true });
  const log = join(WORK, "client.log");
  // SHOTS_GPU=1: the GPU's own EGL on GLFW's null platform (client/ GlxMixin, WindowMixin) instead of Mesa's software OpenGL.
  const gpu = process.env.SHOTS_GPU === "1";
  const gradle = ["./gradlew", "--no-daemon", "-q", "runClient", `-Pshots.port=${port}`, `-Pshots.dir=${CLIENT_SHOTS}`, `-Pshots.run=${CLIENT_RUN}`, `-Pshots.heap=${process.env.SHOTS_HEAP ?? "2G"}`, `-Pshots.gpu=${gpu}`];
  const child = spawn("bash", ["-c", `exec xvfb-run -a -s "-ac -screen 0 1920x1200x24" ${gradle.join(" ")} > "${log}" 2>&1`], {
    cwd: CLIENT_PROJECT,
    detached: true,
    stdio: "ignore",
    env: gpu
      ? { ...process.env, JAVA_HOME: javaHome(), __EGL_VENDOR_LIBRARY_FILENAMES: process.env.SHOTS_EGL_VENDOR ?? "/usr/share/glvnd/egl_vendor.d/10_nvidia.json" }
      : { ...process.env, JAVA_HOME: javaHome(), LIBGL_ALWAYS_SOFTWARE: "1", __GLX_VENDOR_LIBRARY_NAME: "mesa" },
  });
  onInterrupt(() => {
    killClient(child);
  });
  return child;
}

/** Stop the client and everything it started (Gradle, the JVM, Xvfb). */
export function killClient(child: ChildProcess): void {
  if (child.pid !== undefined && child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

/** Wait for a file the client mod writes, and read it. */
export async function awaitFile<T>(name: string, timeoutMs: number, child: ChildProcess): Promise<T> {
  const file = join(CLIENT_SHOTS, name);
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (existsSync(file)) {
      return JSON.parse(readFileSync(file, "utf8")) as T;
    }
    if (child.exitCode !== null) {
      throw new Error(`the client exited (code ${child.exitCode}); see ${join(WORK, "client.log")}`);
    }
    await sleep(50);
  }
  throw new Error(`the client did not write ${name} within ${timeoutMs} ms; see ${join(WORK, "client.log")}`);
}

/** Hand the client mod a request (written whole, then renamed into place). */
export function request(body: Record<string, unknown>): void {
  rmSync(join(CLIENT_SHOTS, "done.json"), { force: true });
  writeFileSync(join(CLIENT_SHOTS, "request.part"), JSON.stringify(body));
  renameSync(join(CLIENT_SHOTS, "request.part"), join(CLIENT_SHOTS, "request.json"));
}

/** Whether what the client reports is the view that was asked for. */
export function checkDone(view: View, done: Done): string | null {
  if (!done.ok) {
    return `${done.error ?? "failed"} (waiting for ${done.waitingFor ?? "?"})`;
  }
  if (Math.abs((done.fov ?? 0) - view.fov) > 0.01) {
    return `the field of view was ${done.fov}, not ${view.fov}`;
  }
  if (done.width !== view.width || done.height !== view.height) {
    return `the picture was ${done.width}x${done.height}`;
  }
  if (done.smooth !== view.smooth) {
    return `smooth lighting was ${done.smooth}`;
  }
  if (done.clouds !== undefined && done.clouds !== (view.clouds ?? "off")) {
    return `the clouds were ${done.clouds}, not ${view.clouds ?? "off"}`;
  }
  const rain = view.weather === "clear" ? 0 : 1;
  const thunder = view.weather === "thunder" ? 1 : 0;
  if (Math.abs((done.rain ?? -1) - rain) > 0.02 || Math.abs((done.thunder ?? -1) - thunder) > 0.02) {
    return `the weather was rain ${done.rain}, thunder ${done.thunder}, not ${view.weather}`;
  }
  return null;
}

/** What is kept beside the references (an empty record when none have been taken). */
export function readReferenceMeta(mcVersion: string): ReferenceMeta {
  const metaFile = join(REFERENCES, "meta.json");
  return existsSync(metaFile)
    ? (JSON.parse(readFileSync(metaFile, "utf8")) as ReferenceMeta)
    : { mcVersion, capturedAt: "", clientOptions: {}, graphics: [], views: {} };
}

/**
 * The views of scenes that come out different from each build of the world (`unrepeatable`) whose
 * reference was taken of another build than `build` (or of an unknown one): compared with the world as
 * it is now, they would fail on trees that are not there.
 */
export function staleReferences(views: View[], meta: ReferenceMeta, build: string | undefined, unrepeatable: ReadonlySet<string>): View[] {
  return views.filter((view) => projectOf(view) === "scenes" && unrepeatable.has(view.scene) && meta.views[view.id]?.world !== build);
}

/** Take the reference screenshots of some views (all of the manifest's unless told otherwise). */
export async function captureReferences(manifest: Manifest, views: View[]): Promise<void> {
  mkdirSync(REFERENCES, { recursive: true });
  writeOptions(manifest);
  const metaFile = join(REFERENCES, "meta.json");
  const meta = readReferenceMeta(manifest.mcVersion);
  const failures: string[] = [];
  // Each world's views from a server of that world, with a client of its own.
  for (const project of ["scenes", "natural"] as const) {
    const there = views.filter((view) => projectOf(view) === project);
    if (there.length > 0) {
      await captureReferencesIn(project, manifest, there, meta, failures);
      writeFileSync(metaFile, `${JSON.stringify(meta, null, 1)}\n`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} reference screenshots failed:\n${failures.join("\n")}`);
  }
}

/** Take the reference screenshots of views of one world. */
async function captureReferencesIn(project: "scenes" | "natural", manifest: Manifest, views: View[], meta: ReferenceMeta, failures: string[]): Promise<void> {
  const session = await openSession(project === "scenes" ? SESSION : `${SESSION}-natural`, project);
  const stage = new Stage(session, manifest, PLAYER, project === "scenes" ? manifest.lobby : NATURAL_LOBBY);
  const actors = project === "scenes" ? manifest.actors : [];
  let client: ChildProcess | null = null;
  let joined: Joined | null = null;
  try {
    await stage.freeze();
    await awaitFreeMemory(clientMemoryGb(), "the game client");
    client = startClient(session.gamePort);
    const ready = await awaitFile<{ glRenderer?: string; glVersion?: string }>("ready.json", CLIENT_START_MS, client);
    joined = await joinActors(actors, session.gamePort);
    await stage.placeActors(actors);
    await stage.start();
    const ordered = captureOrder(views);
    for (const [index, asked] of ordered.entries()) {
      const view = await stage.show(asked);
      if (ordered[index - 1]?.scene !== view.scene) {
        await joined.act(view.scene, (command) => session.command(command));
      }
      const gameTime = await stage.queryGameTime();
      const out = join(CLIENT_SHOTS, viewFile(view.id));
      request({ id: view.id, out, width: view.width, height: view.height, x: view.x, y: view.y, z: view.z, yaw: view.yaw, pitch: view.pitch, chunkRadius: 5, smooth: view.smooth, entities: view.entities, clouds: view.clouds ?? "off", ...(view.mipmaps === undefined ? {} : { mipmaps: view.mipmaps }), ...(view.hold === undefined ? {} : { hold: view.hold }) });
      const done = await awaitFile<Done>("done.json", SHOT_TIMEOUT_MS, client);
      const problem = checkDone(view, done);
      if (problem !== null) {
        failures.push(`${view.id}: ${problem}`);
        console.error(`FAILED ${view.id}: ${problem}`);
        continue;
      }
      copyFileSync(out, join(REFERENCES, viewFile(view.id)));
      rmSync(out, { force: true });
      const build = project === "scenes" ? worldBuild() : undefined;
      meta.views[view.id] = build === undefined ? { ...done, gameTime } : { ...done, world: build, gameTime };
      if ((index + 1) % 25 === 0 || index + 1 === ordered.length) {
        console.log(`reference ${index + 1}/${ordered.length} (${view.id}, ${done.waitedMs} ms)`);
      }
    }
    request({ quit: true });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 20_000);
      client?.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    meta.capturedAt = new Date().toISOString();
    meta.clientOptions = readOptions();
    meta.graphics = [`renderer: ${ready.glRenderer ?? "?"}`, `version: ${ready.glVersion ?? "?"}`];
  } finally {
    joined?.leave();
    if (client !== null) {
      killClient(client);
    }
    await session.close();
  }
}
