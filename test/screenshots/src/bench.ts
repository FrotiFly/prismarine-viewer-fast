/**
 * The viewer's speed on a fixed set of views of the scene world, to be measured before and after any
 * change to the viewer (`cli.ts bench --label <name>`; `bench-compare` sets two runs side by side):
 *
 *  - frame time: asking the renderer process for a JPEG at 640x360, as a camera would, with
 *    the world still; per view the median and 95th percentile of the round trip and of the renderer's
 *    own time;
 *  - new place: from the bot arriving somewhere it has not been to the first picture with everything
 *    meshed;
 *  - block change: from a `setblock` in view to the first picture that shows it, and to the picture no
 *    longer changing (re-meshing and relighting done), for a block that changes no light (stone) and
 *    one that does (glowstone);
 *  - crowds: the frame time of the views full of entities, apart;
 *  - start: forking the renderer process until it is ready; and its memory after the whole round.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { joinActors, type Joined } from "./actors.js";
import { arrive, openViewerCamera, VIEWER_PLAYER } from "./capture-viewer.js";
import type { Manifest, View } from "./manifest.js";
import { WORK } from "./paths.js";
import { CAMERA_SIZE } from "./scene.js";
import { openSession, sleep } from "./session.js";
import { Stage } from "./stage.js";

/** The views timed: a spread of what a player looks at. */
export const BENCH_VIEWS = [
  "village/around1",
  "village/street",
  "forest-edge/edge",
  "forest-edge/inside",
  "underground/gallery-east",
  "underwater/inside-east",
  "through-glass/outside",
  "mobs-farm/front",
  "block-entities/front",
  "cubes-coloured/front",
  "yard/noon-south",
  "yard/midnight-south",
  // crowds: dressed players, armed mobs
  "wardrobe/still-front",
  "armed-mobs/still-front",
];
/** The views with a crowd in them, summed up apart. */
const CROWDS = new Set(["wardrobe", "armed-mobs", "mobs-farm"]);
const FRAMES = 80;
/** Block changes timed of each kind, placed and removed (`BENCH_BLOCK_CHANGES` for more, to tell small differences apart). */
const BLOCK_CHANGES = Number(process.env.BENCH_BLOCK_CHANGES ?? 6);
export const BENCH_DIR = join(WORK, "bench");

/** Median and 95th percentile of some timings, in ms. */
export function spread(values: number[]): { median: number; p95: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
  return { median: Math.round(at(0.5) * 10) / 10, p95: Math.round(at(0.95) * 10) / 10 };
}

/** One view's timings. */
export interface ViewTiming {
  id: string;
  newPlaceMs: number;
  roundTrip: { median: number; p95: number };
  render: { median: number; p95: number };
}

/** A block change's timings. */
export interface ChangeTiming {
  block: string;
  shownMs: { median: number; p95: number };
  settledMs: { median: number; p95: number };
}

/** A whole benchmark run. */
export interface BenchResult {
  label: string;
  at: string;
  startMs: number;
  views: ViewTiming[];
  frame: { roundTrip: { median: number; p95: number }; render: { median: number; p95: number } };
  crowd?: { median: number; p95: number };
  memory?: { now: number; peak: number };
  newPlace: { median: number; p95: number };
  changes: ChangeTiming[];
}

/** The block four blocks ahead of a view's eye, where a change is certainly in sight. */
function ahead(view: View): [number, number, number] {
  const yaw = (view.yaw * Math.PI) / 180;
  const pitch = (view.pitch * Math.PI) / 180;
  return [Math.floor(view.x - Math.sin(yaw) * Math.cos(pitch) * 4), Math.floor(view.y - Math.sin(pitch) * 4), Math.floor(view.z + Math.cos(yaw) * Math.cos(pitch) * 4)];
}

/** Run the benchmark and write its result under work/bench/. */
export async function bench(manifest: Manifest, label: string): Promise<BenchResult> {
  const views = BENCH_VIEWS.map((id) => {
    const view = manifest.views.find((candidate) => candidate.id === id);
    if (view === undefined) {
      throw new Error(`the manifest has no view ${id}`);
    }
    return view;
  });
  const session = await openSession("vt-bench", "scenes");
  let joined: Joined | null = null;
  try {
    const stage = new Stage(session, manifest, VIEWER_PLAYER);
    await stage.freeze();
    const camera = await openViewerCamera(session.gamePort, manifest, CAMERA_SIZE);
    try {
      const actors = manifest.actors.filter((actor) => views.some((view) => view.scene === actor.scene));
      joined = await joinActors(actors, session.gamePort);
      await stage.placeActors(actors);
      await stage.start();
      const timings: ViewTiming[] = [];
      const roundTrips: number[] = [];
      const renders: number[] = [];
      const crowds: number[] = [];
      for (const view of views) {
        await stage.show(view);
        const arriving = performance.now();
        await arrive(camera.bot, view);
        await camera.moved();
        await camera.frame(view, stage.gameTime, { waitForChunks: true, format: "jpeg" });
        const newPlaceMs = performance.now() - arriving;
        await camera.shoot(view, stage.gameTime);
        const trips: number[] = [];
        const own: number[] = [];
        for (let index = 0; index < FRAMES; index++) {
          const asked = performance.now();
          const frame = await camera.frame(view, stage.gameTime, { waitForChunks: false, format: "jpeg" });
          trips.push(performance.now() - asked);
          own.push(frame.renderMs);
        }
        roundTrips.push(...trips);
        if (CROWDS.has(view.scene)) {
          crowds.push(...trips);
        }
        renders.push(...own);
        timings.push({ id: view.id, newPlaceMs: Math.round(newPlaceMs), roundTrip: spread(trips), render: spread(own) });
        console.log(`${view.id}: frame ${spread(trips).median} ms (p95 ${spread(trips).p95}), new place ${Math.round(newPlaceMs)} ms`);
      }
      // Block changes, in the open at the yard.
      const yard = views.find((view) => view.id === "yard/noon-south") ?? views[0];
      if (yard === undefined) {
        throw new Error("no view to change blocks in");
      }
      await stage.show(yard);
      await arrive(camera.bot, yard);
      await camera.shoot(yard, stage.gameTime);
      const spot = ahead(yard).join(" ");
      const changes: ChangeTiming[] = [];
      for (const block of ["stone", "glowstone"]) {
        const shown: number[] = [];
        const settled: number[] = [];
        for (let round = 0; round < BLOCK_CHANGES * 2; round++) {
          // JPEG frames, as a camera would take them: a PNG takes longer to encode the more there is in the
          // picture, which would count a richer picture as a slower block change
          const before = (await camera.frame(yard, stage.gameTime, { waitForChunks: false, format: "jpeg" })).png;
          const placing = round % 2 === 0;
          const sent = performance.now();
          await session.command(`setblock ${spot} minecraft:${placing ? block : "air"}`);
          let last = before;
          let shownAt = 0;
          let same = 0;
          while (performance.now() - sent < 10_000) {
            const frame = await camera.frame(yard, stage.gameTime, { waitForChunks: false, format: "jpeg" });
            if (shownAt === 0 && !frame.png.equals(before)) {
              shownAt = performance.now() - sent;
            }
            same = shownAt !== 0 && frame.png.equals(last) && frame.pending === 0 ? same + 1 : 0;
            last = frame.png;
            if (same >= 5) {
              break;
            }
          }
          shown.push(shownAt);
          // The picture stopped changing five frames before the loop ended.
          settled.push(performance.now() - sent);
          await sleep(100);
        }
        changes.push({ block, shownMs: spread(shown), settledMs: spread(settled) });
        console.log(`${block}: shown after ${spread(shown).median} ms (p95 ${spread(shown).p95}), settled within ${spread(settled).median} ms`);
      }
      const result: BenchResult = {
        label,
        at: new Date().toISOString(),
        startMs: Math.round(camera.startMs),
        views: timings,
        frame: { roundTrip: spread(roundTrips), render: spread(renders) },
        crowd: spread(crowds),
        memory: camera.memory(),
        newPlace: spread(timings.map((timing) => timing.newPlaceMs)),
        changes,
      };
      mkdirSync(BENCH_DIR, { recursive: true });
      writeFileSync(join(BENCH_DIR, `${label}.json`), `${JSON.stringify(result, null, 1)}\n`);
      return result;
    } finally {
      camera.close();
    }
  } finally {
    joined?.leave();
    await session.close();
  }
}

/** A benchmark result as text. */
export function renderBench(result: BenchResult, baseline?: BenchResult): string {
  const versus = (now: number, then: number | undefined): string => (then === undefined ? "" : `  (${baseline?.label}: ${then})`);
  const lines = [
    `benchmark ${result.label} (${result.at})`,
    `renderer start: ${result.startMs} ms${versus(result.startMs, baseline?.startMs)}`,
    `frame round trip: median ${result.frame.roundTrip.median} ms, p95 ${result.frame.roundTrip.p95} ms${baseline === undefined ? "" : `  (${baseline.label}: ${baseline.frame.roundTrip.median} / ${baseline.frame.roundTrip.p95})`}`,
    `renderer's own time: median ${result.frame.render.median} ms, p95 ${result.frame.render.p95} ms${baseline === undefined ? "" : `  (${baseline.label}: ${baseline.frame.render.median} / ${baseline.frame.render.p95})`}`,
    `frame round trip in a crowd: median ${result.crowd?.median} ms, p95 ${result.crowd?.p95} ms${baseline?.crowd === undefined ? "" : `  (${baseline.label}: ${baseline.crowd.median} / ${baseline.crowd.p95})`}`,
    `renderer's memory: ${result.memory?.now} MB, at most ${result.memory?.peak} MB${baseline?.memory === undefined ? "" : `  (${baseline.label}: ${baseline.memory.now} / ${baseline.memory.peak})`}`,
    `first picture at a new place: median ${result.newPlace.median} ms, p95 ${result.newPlace.p95} ms${baseline === undefined ? "" : `  (${baseline.label}: ${baseline.newPlace.median} / ${baseline.newPlace.p95})`}`,
    ...result.changes.map((change) => {
      const then = baseline?.changes.find((other) => other.block === change.block);
      return `block change (${change.block}): shown after ${change.shownMs.median} ms (p95 ${change.shownMs.p95}), settled within ${change.settledMs.median} ms (p95 ${change.settledMs.p95})${then === undefined ? "" : `  (${baseline?.label}: ${then.shownMs.median} / ${then.shownMs.p95}, ${then.settledMs.median} / ${then.settledMs.p95})`}`;
    }),
    "",
    "view                              frame median  p95   new place",
    ...result.views.map((view) => {
      const then = baseline?.views.find((other) => other.id === view.id);
      return `${view.id.padEnd(32)} ${String(view.roundTrip.median).padStart(8)} ${String(view.roundTrip.p95).padStart(8)} ${String(view.newPlaceMs).padStart(8)}${then === undefined ? "" : `   (${then.roundTrip.median} / ${then.roundTrip.p95} / ${then.newPlaceMs})`}`;
    }),
  ];
  return lines.join("\n");
}
