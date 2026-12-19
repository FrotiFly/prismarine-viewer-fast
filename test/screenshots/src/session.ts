/**
 * A test server for the screenshot tests: the game's own (vanilla) server for the version, downloaded
 * from Mojang's version manifest and run with Java in a directory of its own under `work/servers/`, with
 * an RCON connection for the many commands a capture sends. What it serves is one of the worlds below.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { MC_VERSION, NATURAL_WORLD_DIR, SERVERS, WORLD_DIR } from "./paths.js";
import { RconClient } from "./rcon.js";

/** A running server and the ways to reach it. */
export interface Session {
  name: string;
  gamePort: number;
  rcon: RconClient;
  /** The server's directory (its world is `world/` in it). */
  dir: string;
  /** Run a command; throws when the server's answer is an error. */
  command(command: string, timeoutMs?: number): Promise<string>;
  /** Stop the server and remove its directory. */
  close(): Promise<void>;
}

/** The seed of the survival world the `natural/*` views are of (their places were scouted on it). */
export const NATURAL_SEED = "20261127";

/**
 * The seed of the scene world: fixed, so that every build of it is the same world, the end's islands around
 * its scene and the hash of the seed the borders of biomes go by included.
 */
export const SCENES_SEED = "20261219";

/** Everyone joins as a spectator, so the two cameras see each other's world and nothing of each other. */
const PROPERTIES: Record<string, string> = {
  "online-mode": "false",
  // (the scenes' players all join, and the cameras: more than the 20 there are places for by default)
  "max-players": "100",
  "spawn-protection": "0",
  difficulty: "normal",
  gamemode: "spectator",
  "force-gamemode": "true",
  "allow-flight": "true",
  "view-distance": "8",
  "simulation-distance": "4",
  // (a server with no one on it pauses after a minute by default, force-loaded chunks and all)
  "pause-when-empty-seconds": "0",
  motd: "screenshot tests",
};

/**
 * The worlds a server can serve:
 *  - `scenes-build`: a new superflat world the scenes are built on, by commands (build-world.ts); no
 *    structures, since a village generated into it would end up in the scene world.
 *  - `scenes`: the built scene world (a copy of `work/world`): the game client and the viewer are
 *    both served from it, so they see the same bytes.
 *  - `natural-build`: a new survival world on NATURAL_SEED, to generate the places the natural views are of.
 *  - `natural`: that world once generated (a copy of `work/natural-world`).
 */
export type WorldKind = "scenes-build" | "scenes" | "natural-build" | "natural";

/** The server.properties of a world, beyond PROPERTIES. */
function worldProperties(kind: WorldKind): Record<string, string> {
  switch (kind) {
    case "scenes-build":
      return { "level-type": "minecraft:flat", "generate-structures": "false", "level-seed": SCENES_SEED };
    case "natural-build":
      return { "level-seed": NATURAL_SEED };
    default:
      return {};
  }
}

/** The world a kind of server copies in before it starts, or null for one it generates itself. */
function preparedWorld(kind: WorldKind): string | null {
  if (kind === "scenes") {
    return WORLD_DIR;
  }
  if (kind === "natural") {
    return NATURAL_WORLD_DIR;
  }
  return null;
}

/** A JDK 25 to run the game with: `SHOTS_JAVA_HOME`, or the one Gradle provisioned for the client (Minecraft 26.x needs Java 25). */
export function javaHome(): string {
  if (process.env.SHOTS_JAVA_HOME !== undefined) {
    return process.env.SHOTS_JAVA_HOME;
  }
  const jdks = join(homedir(), ".gradle", "jdks");
  const found = existsSync(jdks) ? readdirSync(jdks).find((name) => /-25-/.test(name) && existsSync(join(jdks, name, "bin", "java"))) : undefined;
  if (found === undefined) {
    throw new Error("no JDK 25 found under ~/.gradle/jdks: set SHOTS_JAVA_HOME to one (Minecraft 26.x and Loom 1.19 need Java 25)");
  }
  return join(jdks, found);
}

/** Download a URL to a file (written whole, then renamed into place). */
async function download(url: string, file: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) {
    throw new Error(`${url}: ${response.status}`);
  }
  await pipeline(response.body, createWriteStream(`${file}.part`));
  renameSync(`${file}.part`, file);
}

/** The game's server JAR for a version, downloaded once from Mojang's version manifest. */
export async function serverJar(version: string = MC_VERSION): Promise<string> {
  const jar = join(SERVERS, version, "server.jar");
  if (existsSync(jar)) {
    return jar;
  }
  mkdirSync(join(SERVERS, version), { recursive: true });
  const manifest = (await (await fetch("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")).json()) as { versions: { id: string; url: string }[] };
  const entry = manifest.versions.find((candidate) => candidate.id === version);
  if (entry === undefined) {
    throw new Error(`Mojang's version manifest has no ${version}`);
  }
  const details = (await (await fetch(entry.url)).json()) as { downloads: { server?: { url: string } } };
  if (details.downloads.server === undefined) {
    throw new Error(`${version} has no server download`);
  }
  console.log(`downloading the ${version} server`);
  await download(details.downloads.server.url, jar);
  return jar;
}

/** A free TCP port on the loopback interface. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") {
          reject(new Error("no port"));
        } else {
          resolve(address.port);
        }
      });
    });
  });
}

/** Stop a server process: `stop` by RCON when it is reachable, then a kill if it has not gone within a minute. */
async function stopServer(child: ChildProcess, rcon: RconClient | null): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolve) => child.once("exit", () => {
    resolve();
  }));
  await rcon?.send("stop", { timeoutMs: 10_000 }).catch(() => undefined);
  rcon?.close();
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  await exited;
  clearTimeout(timer);
}

/** Start a server of a world kind under a name (an older one of the same name is replaced) and connect to its RCON. */
export async function openSession(name: string, kind: WorldKind): Promise<Session> {
  await awaitFreeMemory(2, "a test server");
  const jar = await serverJar();
  const dir = join(SERVERS, "run", name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const prepared = preparedWorld(kind);
  if (prepared !== null) {
    if (!existsSync(join(prepared, "level.dat"))) {
      throw new Error(`no world at ${prepared}: ${kind === "scenes" ? "run the world command" : "run the natural-world command"}`);
    }
    cpSync(prepared, join(dir, "world"), { recursive: true });
  }
  const gamePort = await freePort();
  const rconPort = await freePort();
  const password = randomBytes(12).toString("hex");
  const properties = { ...PROPERTIES, ...worldProperties(kind), "server-port": String(gamePort), "server-ip": "127.0.0.1", "enable-rcon": "true", "rcon.port": String(rconPort), "rcon.password": password, "level-name": "world" };
  writeFileSync(join(dir, "server.properties"), `${Object.entries(properties).map(([key, value]) => `${key}=${value}`).join("\n")}\n`);
  // (the bundler unpacks the server's libraries next to the JAR once, not into every server's directory)
  // (the EULA: https://aka.ms/MinecraftEULA, which whoever runs these tests accepts by running them)
  writeFileSync(join(dir, "eula.txt"), "eula=true\n");
  const log = createWriteStream(join(dir, "console.log"));
  const child = spawn(join(javaHome(), "bin", "java"), [`-Xmx${process.env.SHOTS_SERVER_HEAP ?? "2G"}`, `-DbundlerRepoDir=${dirname(jar)}`, "-jar", jar, "--nogui"], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  let rcon: RconClient | null = null;
  const forget = onInterrupt(() => {
    child.kill("SIGKILL");
  });
  try {
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`the ${name} server did not start within 4 minutes; see ${join(dir, "console.log")}`));
      }, 240_000);
      child.stdout.on("data", (data: Buffer) => {
        // (the server says "Done" before it starts listening for RCON: this line comes after)
        if (/RCON running on/.test(data.toString())) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`the ${name} server exited (code ${code}); see ${join(dir, "console.log")}`));
      });
    });
    await ready;
    for (let attempt = 0; ; attempt++) {
      rcon = new RconClient({ host: "127.0.0.1", port: rconPort, password, timeoutMs: 20_000 });
      try {
        await rcon.connect();
        break;
      } catch (problem) {
        rcon.close();
        if (attempt >= 20) {
          throw problem;
        }
        await sleep(500);
      }
    }
  } catch (problem) {
    await stopServer(child, rcon);
    forget();
    throw problem;
  }
  const connected = rcon;
  return {
    name,
    gamePort,
    rcon: connected,
    dir,
    async command(command: string, timeoutMs?: number): Promise<string> {
      const answer = await connected.send(command, timeoutMs === undefined ? {} : { timeoutMs });
      if (isCommandError(answer)) {
        throw new Error(`"${command}" answered: ${answer}`);
      }
      return answer;
    },
    async close(): Promise<void> {
      await stopServer(child, connected);
      forget();
      // (the console is kept beside the run directories, for whatever went wrong)
      cpSync(join(dir, "console.log"), join(SERVERS, "run", `${name}.console.log`));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Save a running server's world (flushed to disk first) as a copy at `dest` (its level.dat directly in it). */
export async function saveWorld(session: Session, dest: string): Promise<void> {
  await session.rcon.send("save-all flush", { timeoutMs: 120_000 });
  rmSync(dest, { recursive: true, force: true });
  cpSync(join(session.dir, "world"), dest, { recursive: true });
  rmSync(join(dest, "session.lock"), { force: true });
}

/** What a command's answer looks like when the command was refused. */
const COMMAND_ERRORS = [/Unknown /, /Incorrect argument/, /Expected /, /Invalid /, /is not loaded/, /That position is/, /outside of the world/, /Too many blocks/, /Can't find/, /<--\[HERE\]/, /No entity was found/, /Could not /, /Failed to /, /^An unexpected error/];

/** Whether an answer reports a failure (a block already being what was asked for is not one). */
export function isCommandError(answer: string): boolean {
  if (/Could not set the block/.test(answer)) {
    return false;
  }
  return COMMAND_ERRORS.some((pattern) => pattern.test(answer));
}

/**
 * Refuse to start a server or a client when memory is short (Linux: /proc/meminfo; elsewhere nothing is
 * checked). `MemFree` must cover what is started (memory held as file cache counts as available but is
 * slow to come back), and `MemAvailable` must leave 6 GB beyond that.
 */
export function requireFreeMemory(gigabytes: number, what: string): void {
  if (!existsSync("/proc/meminfo")) {
    return;
  }
  const meminfo = readFileSync("/proc/meminfo", "utf8");
  const read = (name: string): number => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(meminfo)?.[1] ?? 0) / 1048576;
  const free = read("MemFree");
  const available = read("MemAvailable");
  if (free < gigabytes || available < gigabytes + 6) {
    throw new Error(`${what} needs ${gigabytes} GB free: MemFree is ${free.toFixed(1)} GB, MemAvailable ${available.toFixed(1)} GB`);
  }
}

/**
 * Wait until there is memory for something (`requireFreeMemory`'s rule), looking every ten seconds: other
 * processes on the machine come and go. Throws what `requireFreeMemory` throws
 * when `waitMs` has passed.
 */
export async function awaitFreeMemory(gigabytes: number, what: string, waitMs = 900_000): Promise<void> {
  const until = Date.now() + waitMs;
  let told = false;
  for (;;) {
    try {
      requireFreeMemory(gigabytes, what);
      return;
    } catch (problem) {
      if (Date.now() >= until) {
        throw problem;
      }
      if (!told) {
        told = true;
        console.log(`${problem instanceof Error ? problem.message : String(problem)}: waiting up to ${Math.round(waitMs / 60_000)} min for it`);
      }
      await sleep(10_000);
    }
  }
}

/** Things to undo if the process is interrupted (servers to stop, a client to kill); each runs at most once. */
const undo = new Set<() => void>();
let hooked = false;

/** Register something to undo on SIGINT or SIGTERM; returns a function that takes it off the list. */
export function onInterrupt(action: () => void): () => void {
  if (!hooked) {
    hooked = true;
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        for (const entry of undo) {
          try {
            entry();
          } catch {
            // keep undoing the rest
          }
        }
        process.exit(130);
      });
    }
  }
  undo.add(action);
  return () => {
    undo.delete(action);
  };
}

/** Wait a while. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
