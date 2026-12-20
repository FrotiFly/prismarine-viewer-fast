/**
 * The third capture path: the web viewer as someone sees it. A bot joins the server, `lib/mineflayer.js` serves
 * the page for it, and a browser opens that (drawing in software, as the other paths do). What the page is
 * told of the world, the light, the time and the weather comes to it as it always does; only the moment of
 * every animation is held, as in the other two. `test --page` compares its pictures with the game's.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, statSync, utimesSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Bot } from "mineflayer";
import { connectBot } from "./bot.js";
import { arrive, VIEWER_PLAYER, type Camera, type ViewerShot } from "./capture-viewer.js";
import type { Manifest, View } from "./manifest.js";
import { GAME_DATA, VIEWER_DIR } from "./paths.js";
import { sleep } from "./session.js";
import { gameCameraY } from "./stage.js";

const load = createRequire(join(VIEWER_DIR, "index.js"));
/** How long the page may take to have a view's world meshed, and to come to rest. */
const SETTLE_TIMEOUT_MS = 45_000;
const MAX_SETTLE_FRAMES = 20;
/** Chunks around the camera that must be there (arrive() waits for as many on the bot's side). */
const CHUNKS = 6;

/**
 * OpenGL by Mesa's software renderer, which the other two paths draw with. (Not Chromium's own, SwiftShader: it drew
 * triangles that reach behind the camera, leaves close by or the glow of a sunset, in one flat colour.)
 */
const GRAPHICS = ["--use-gl=angle", "--use-angle=gl", "--ignore-gpu-blocklist"];

/** What is used of puppeteer. */
interface Page {
  setViewport(size: { width: number; height: number }): Promise<void>;
  goto(url: string): Promise<unknown>;
  evaluate<T>(code: string): Promise<T>;
  waitForFunction(code: string, options: { timeout: number }): Promise<unknown>;
  screenshot(): Promise<Uint8Array>;
  on(event: "pageerror", listener: (error: Error) => void): void;
}
interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

/** A Chromium to open the page with: `SHOTS_BROWSER`, Playwright's newest, the system's, or (x64) puppeteer's own. */
function browserPath(): string | undefined {
  if (process.env.SHOTS_BROWSER !== undefined) {
    return process.env.SHOTS_BROWSER;
  }
  const cache = join(homedir(), ".cache", "ms-playwright");
  const revision = (name: string): number => Number(/-(\d+)$/.exec(name)?.[1] ?? 0);
  const cached = (existsSync(cache) ? readdirSync(cache) : [])
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => revision(b) - revision(a))
    .flatMap((name) => ["chrome-linux", "chrome-linux-arm64", "chrome-linux64"].map((folder) => join(cache, name, folder, "chrome")));
  const found = [...cached, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"].find((file) => existsSync(file));
  if (found === undefined && process.arch !== "x64") {
    throw new Error("no Chromium found: name one with SHOTS_BROWSER (puppeteer's own is for x64)");
  }
  return found;
}

/** When the newest file under some paths was written. */
function newest(paths: string[]): number {
  return Math.max(...paths.map((path) => (statSync(path).isDirectory() ? newest(readdirSync(path).map((name) => join(path, name))) : statSync(path).mtimeMs)));
}

/** Build the page's bundles if the sources are newer. */
function buildPage(): void {
  const built = ["index.js", "worker.js"].map((name) => join(VIEWER_DIR, "public", name));
  if (built.every((file) => existsSync(file)) && Math.min(...built.map((file) => statSync(file).mtimeMs)) > newest([join(VIEWER_DIR, "lib"), join(VIEWER_DIR, "viewer", "lib"), join(VIEWER_DIR, "webpack.config.js")])) {
    return;
  }
  if (lstatSync(join(VIEWER_DIR, "public")).isSymbolicLink()) {
    throw new Error(`${VIEWER_DIR} shares its public folder with another checkout: building its page there would replace that one's`);
  }
  console.log("building the page (webpack)");
  execFileSync("npx", ["webpack"], { cwd: VIEWER_DIR, stdio: ["ignore", "ignore", "inherit"] });
  // (webpack leaves a bundle that comes out the same as it was, its date too)
  for (const file of built) {
    utimesSync(file, new Date(), new Date());
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0);
      });
    });
  });
}

/**
 * What a view holds still, for the page's setEnvironment. The rest of what that is given is the server's.
 * `age`: the world's age its reference was taken at, where that was kept.
 */
function heldBy(view: View, manifest: Manifest, age?: number): Record<string, unknown> {
  return {
    ...(age === undefined ? {} : { gameTime: age }),
    animationTicks: manifest.viewer.animationTicks,
    hold: view.hold ?? null,
    nameTags: view.hold?.names === true,
    smoothLighting: view.smooth,
    clouds: view.clouds ?? manifest.viewer.clouds,
    mipmaps: view.mipmaps ?? 0,
    // (the client's Particles option: Minimal)
    particles: "minimal",
    waterVision: 1,
  };
}

// In the page: the server's environment with what is held over it, the rain at tick 0, the game's eye height
const HOLD_STILL = `(() => {
  const set = viewer.setEnvironment.bind(viewer)
  let last = {}
  let held = {}
  viewer.setEnvironment = (environment) => { last = environment; set({ ...last, ...held }) }
  window.holdStill = (now, eyes) => { held = now; viewer.playerHeight = eyes; set({ ...last, ...held }) }
  Object.defineProperty(viewer, 'weatherTicks', { get: () => 0, set () {} })
})()`;

/** Join a server and open the web viewer on the bot. */
export async function openPageCamera(port: number, manifest: Manifest, size: { width: number; height: number }): Promise<Camera> {
  buildPage();
  const bot = await connectBot({ host: "127.0.0.1", port, username: VIEWER_PLAYER });
  bot.physicsEnabled = false;
  await bot.waitForChunksToLoad();
  const { readGameData } = load(join(VIEWER_DIR, "lib", "gameData.js")) as { readGameData: (dir: string) => Record<string, unknown> };
  const serve = load(join(VIEWER_DIR, "lib", "mineflayer.js")) as (bot: Bot, options: Record<string, unknown>) => void;
  const webPort = await freePort();
  serve(bot, { viewDistance: manifest.viewer.viewDistance, firstPerson: true, host: "127.0.0.1", port: webPort, ...readGameData(GAME_DATA) });
  const puppeteer = load("puppeteer") as { launch(options: Record<string, unknown>): Promise<Browser> };
  const browser = await puppeteer.launch({ executablePath: browserPath(), headless: true, env: { ...process.env, LIBGL_ALWAYS_SOFTWARE: "1" }, args: ["--no-sandbox", ...GRAPHICS] });
  const errors: string[] = [];
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(process.env.SHOTS_PAGE_STACKS ? `${error.message}\n${error.stack ?? ""}` : error.message));
  await page.setViewport(size);
  await page.goto(`http://127.0.0.1:${webPort}/`);
  await page.waitForFunction("window.viewer && viewer.version", { timeout: SETTLE_TIMEOUT_MS });
  await page.evaluate(HOLD_STILL);

  return {
    moved: () => Promise.resolve(),
    async shoot(view: View, _gameTime: number, age?: number): Promise<ViewerShot> {
      const started = performance.now();
      await arrive(bot, view);
      // (mineflayer says nothing of being moved by the server; the time it does)
      bot.emit("move", bot.entity.position);
      (bot as unknown as { emit(event: string): void }).emit("time");
      await page.evaluate(`holdStill(${JSON.stringify(heldBy(view, manifest, age))}, ${gameCameraY(view)} - ${bot.entity.position.y})`);
      const near = JSON.stringify([Math.floor(view.x / 16), Math.floor(view.z / 16)]);
      await page.waitForFunction(
        `(() => {
          const [cx, cz] = ${near}
          for (let x = -${CHUNKS}; x <= ${CHUNKS}; x++) for (let z = -${CHUNKS}; z <= ${CHUNKS}; z++) if (x * x + z * z <= ${CHUNKS * CHUNKS} && !viewer.world.loadedChunks[(cx + x) * 16 + ',' + (cz + z) * 16]) return false
          const at = viewer.camera.position
          return viewer.world.sectionsOutstanding.size === 0 && Math.hypot(at.x - ${view.x}, at.y - ${view.y}, at.z - ${view.z}) < 0.001
        })()`,
        { timeout: SETTLE_TIMEOUT_MS },
      );
      // Entities, their pictures and the light where they stand come after the chunks.
      await sleep(500);
      let last = Buffer.from(await page.screenshot());
      let frames = 1;
      for (; frames < MAX_SETTLE_FRAMES; frames++) {
        await sleep(300);
        const next = Buffer.from(await page.screenshot());
        const same = next.equals(last);
        last = next;
        if (same) {
          break;
        }
      }
      if (errors.length > 0) {
        throw new Error(`${view.id}: the page failed: ${errors.join("; ")}`);
      }
      return { png: last, renderMs: Math.round(performance.now() - started), frames };
    },
    close(): void {
      (bot as unknown as { viewer: { close(): void } }).viewer.close();
      void browser.close();
      bot.quit();
    },
  };
}
